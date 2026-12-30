/**
 * Page and document furniture tools of a PDF: insert, delete, move and rotate pages, page labels,
 * headers and footers, images, stamps and links. Each wraps the app's own command
 * (`../commands/pages.ts`, `./page-rotation.ts`, `header-footers.ts`, the stamp and image drafts,
 * `../links/commands.ts`) as one undo step "Agent: …". Signatures are never placed by an agent
 * (decision 4).
 */
import { z } from 'zod'
import { agentOk, agentRefusal } from '../../agent/core/define'
import { AGENT_LIMITS } from '../../config/agent-policy'
import { deletePagesMutation, movePagesMutation } from '../commands/pages'
import { rotatePagesMutation, type PdfPageTurn } from '../commands/page-rotation'
import { renamePageMutation } from '../commands/rename'
import { setHeaderFootersMutation } from '../commands/header-footers'
import { addMarkupsMutation, markupExtent } from '../commands/markups'
import { addLinkMutation, newLinkMarkup } from '../links/commands'
import { safeLinkUrl } from '../links/targets'
import { standardStampSizeMm } from '../markups/geometry/stamp'
import { boxFromCorners } from '../markups/geometry/box'
import { newPdfId, type PdfDocument } from '../model/document'
import {
  createHeaderFooter,
  headerFooterPageIds,
  PDF_DATE_FORMATS,
  PDF_FIELDS,
  PDF_HEADER_FOOTER_PARITIES,
  PDF_HEADER_FOOTER_SLOTS,
  type PdfField,
  type PdfFieldRun,
  type PdfHeaderFooter,
  type PdfHeaderFooterSlot,
} from '../model/header-footer'
import type { PdfLinkAction } from '../model/link'
import { defaultMarkupStyle, PDF_FONT_FAMILIES, type PdfMarkupBox } from '../model/markup'
import {
  PDF_STANDARD_STAMP_IDS,
  PDF_STANDARD_STAMPS,
  type PdfStandardStampId,
} from '../model/stamp'
import { createImagesPdf } from '../session/image-pdf'
import type { PdfPageAddition } from '../session/page-files'
import { PAGE_SIZES } from '../session/page-sizes'
import { markupFromDraft } from '../tools/common'
import { imagePixelSize } from '../tools/image/image-file'
import { storedImageSizeMm } from '../tools/image/import-image'
import { cascadedBoxes } from '../tools/stamp/placement'
import { stampDraft } from '../tools/stamp/stamp-tool'
import {
  definePdfEditTool,
  definePdfTool,
  pointToMm,
  ptPoint,
  ptToMm,
  type PdfEditTool,
  resultWithEndedTool,
} from './define'
import { pdfAgentStepLabel, type PdfAgentHost } from './host'
import { markupSummary, pageSummaries } from './summaries'
import { fileSheetQuery } from '../store/file-query'
import { PAGE_LIST_CAPABILITIES } from '../store/types'
import {
  base64Bytes,
  colorInput,
  definePdfAsyncEditTool,
  markupBoxOf,
  pageRef,
  pageRefs,
  ptBox,
  resolvePage,
  resolvePages,
  servicesOf,
} from './tool-helpers'
import { shownSizeMm } from '../../integrations/pdf/page-geometry'

/** The pages `ids` of an edited document (page edits are the file store's). */
const pagesOf = (document: PdfDocument, ids: readonly string[]) =>
  pageSummaries(fileSheetQuery(document), document, ids)

// ── insert_pages ───────────────────────────────────────────────────────────────────────────────

const MM_PER_INCH = 25.4
const PAGE_SIZE_IDS = PAGE_SIZES.map((size) => size.id) as [string, ...string[]]

const insertFrom = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('blank'),
    count: z.number().int().min(1).max(100).default(1),
    size: z
      .enum(PAGE_SIZE_IDS)
      .optional()
      .describe('A standard size; absent: widthPt/heightPt, else the size of the page before'),
    widthPt: z.number().min(72).max(14_400).optional(),
    heightPt: z.number().min(72).max(14_400).optional(),
    orientation: z.enum(['portrait', 'landscape']).optional(),
  }),
  z.strictObject({
    kind: z.literal('pdf'),
    documentId: z.string().describe('A PDF of the library (list_library_pdfs)'),
    pages: z
      .array(z.number().int().min(1))
      .max(AGENT_LIMITS.maxRecordsPerEdit)
      .optional()
      .describe('Its page numbers from 1; absent: every page'),
  }),
  z.strictObject({
    kind: z.literal('image'),
    data: z
      .union([z.string(), z.array(z.string()).min(1).max(50)])
      .describe('Base64 PNG or JPEG, one page per image'),
    size: z
      .enum(['image', ...PAGE_SIZE_IDS])
      .default('image')
      .describe('"image": the page is the picture’s paper size; else a standard page'),
    placement: z.enum(['fit', 'fill']).default('fit'),
    marginMm: z.number().min(0).max(100).default(10),
  }),
])

type InsertFrom = z.output<typeof insertFrom>

/** The additions and labels of a blank insert. */
function blankAdditions(
  document: PdfDocument,
  index: number,
  from: Extract<InsertFrom, { kind: 'blank' }>,
): PdfPageAddition[] | string {
  let widthMm: number
  let heightMm: number
  if (from.size) {
    const size = PAGE_SIZES.find((item) => item.id === from.size)!
    const factor = size.unit === 'in' ? MM_PER_INCH : 1
    widthMm = size.width * factor
    heightMm = size.height * factor
  } else if (from.widthPt !== undefined || from.heightPt !== undefined) {
    if (from.widthPt === undefined || from.heightPt === undefined)
      return 'Give both widthPt and heightPt, or a size.'
    widthMm = ptToMm(from.widthPt)
    heightMm = ptToMm(from.heightPt)
  } else {
    // As Insert blank page after: the size of the page before, as it shows; Letter in none.
    const like = document.pages[Math.max(0, index - 1)]
    const shown = like ? shownSizeMm(like, like.rotation) : { widthMm: 215.9, heightMm: 279.4 }
    widthMm = shown.widthMm
    heightMm = shown.heightMm
  }
  if (from.orientation) {
    const [short, long] = [Math.min(widthMm, heightMm), Math.max(widthMm, heightMm)]
    ;[widthMm, heightMm] = from.orientation === 'portrait' ? [short, long] : [long, short]
  }
  return Array.from({ length: from.count }, () => ({ kind: 'blank' as const, widthMm, heightMm }))
}

const insertPages = definePdfAsyncEditTool({
  name: 'insert_pages',
  // Refused up front by a store that cannot (a project's sheets).
  capability: { needs: 'insertPages', what: 'Inserting pages' },
  title: 'Insert pages',
  description:
    'Inserts pages, as the Pages section’s Insert does: blank pages (a standard size, widthPt/heightPt, or the size of the page before; orientation), pages of another PDF of the library (documentId and its page numbers), or images (base64 PNG or JPEG) as pages. `after` names the page they follow (a page id, or 0 for before the first page); absent: at the end. One undo step. Returns the new pages.',
  input: z.strictObject({
    after: z
      .union([pageRef, z.literal(0)])
      .optional()
      .describe('The page the new pages follow; 0: before the first page; absent: at the end'),
    from: insertFrom,
  }),
  async prepare(host, input, { dryRun }) {
    const services = servicesOf(host)
    if ('refusal' in services) return agentRefusal(services.refusal)
    const document = host.document()
    let index = document.pages.length
    if (input.after === 0) index = 0
    else if (input.after !== undefined) {
      const id = resolvePage(document, input.after)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      index = document.pages.findIndex((page) => page.id === id) + 1
    }
    const { from } = input
    let additions: PdfPageAddition[]
    let labels: (string | null)[]
    if (from.kind === 'blank') {
      const made = blankAdditions(document, index, from)
      if (typeof made === 'string') return agentRefusal(made)
      additions = made
      labels = made.map(() => null)
    } else if (from.kind === 'pdf') {
      const read = await services.libraryPdf(from.documentId)
      if ('refusal' in read) return agentRefusal(read.refusal)
      const numbers = from.pages ?? read.document.pages.map((_, i) => i + 1)
      const missing = numbers.find((n) => !read.document.pages[n - 1])
      if (missing !== undefined)
        return agentRefusal(
          `"${read.document.name}" has no page ${missing}; it has ${read.document.pages.length}.`,
        )
      const pages = numbers.map((n) => read.document.pages[n - 1])
      additions = pages.map((page) => ({
        kind: 'copy' as const,
        from: read.bytes,
        sourceIndex: page.sourceIndex,
      }))
      labels = pages.map((page) => page.label)
    } else {
      const list = Array.isArray(from.data) ? from.data : [from.data]
      const images = []
      for (const [i, data] of list.entries()) {
        const bytes = base64Bytes(data)
        const pixels = bytes && imagePixelSize(bytes)
        if (!bytes || !pixels) return agentRefusal(`Image ${i} is not base64 PNG or JPEG.`)
        images.push({
          bytes,
          mediaType: pixels.mediaType,
          sizeMm: storedImageSizeMm(bytes, pixels),
        })
      }
      if (dryRun) {
        additions = images.map((_, sourceIndex) => ({
          kind: 'copy' as const,
          from: new Uint8Array(),
          sourceIndex,
        }))
      } else {
        const bytes = await createImagesPdf(
          images,
          { size: from.size, placement: from.placement, marginMm: from.marginMm },
          'Images',
        )
        additions = images.map((_, sourceIndex) => ({
          kind: 'copy' as const,
          from: bytes,
          sourceIndex,
        }))
      }
      labels = images.map(() => null)
    }
    const cleared = host.endActiveTool(dryRun)
    if (!cleared.ok) return agentRefusal(cleared.reason)
    if (dryRun)
      return resultWithEndedTool(
        agentOk({ changed: true, dryRun: true, wouldInsert: additions.length, at: index }),
        cleared.endedTool,
        true,
      )
    const label = pdfAgentStepLabel(
      additions.length === 1 ? 'Insert page' : `Insert ${additions.length} pages`,
    )
    const outcome = await services.addPages({ additions, labels, index, label })
    if (!outcome.ok) return agentRefusal(outcome.reason)
    const after = host.document()
    return resultWithEndedTool(
      agentOk(
        {
          changed: true,
          pageIds: outcome.pageIds,
          pages: pagesOf(after, outcome.pageIds),
          changes: { created: { pages: outcome.pageIds.length }, total: outcome.pageIds.length },
        },
        label,
      ),
      cleared.endedTool,
    )
  },
})

// ── delete_pages, move_pages, rotate_pages ─────────────────────────────────────────────────────

/** C1: several pages are `pageIds`; `pages` is their old name (AT2: for one release). */
const PAGES_ALIAS = { pages: 'pageIds' } as const

const deletePages = definePdfEditTool({
  name: 'delete_pages',
  // Refused up front by a store that cannot (a project's sheets).
  capability: { needs: 'deletePages', what: 'Deleting pages' },
  title: 'Delete pages',
  description:
    'Deletes pages with every markup, zone and scale on them, in one undo step. A PDF keeps at least one page.',
  aliases: PAGES_ALIAS,
  input: z.strictObject({ pageIds: pageRefs }),
  plan(host, input) {
    const ids = resolvePages(host.document(), input.pageIds)
    if (!Array.isArray(ids)) return ids.refusal
    return {
      label: ids.length === 1 ? 'Delete page' : `Delete ${ids.length} pages`,
      mutate: deletePagesMutation(ids),
      result: (after) => ({ deletedPageIds: ids, pageCount: after.pages.length }),
    }
  },
})

const movePages = definePdfEditTool({
  name: 'move_pages',
  // Refused up front by a store that cannot (a project's sheets).
  capability: { needs: 'reorderPages', what: 'Moving pages' },
  title: 'Move pages',
  description:
    'Moves pages together, in their document order, to before the page `before` (null or absent: to the end), as dragging them in the Pages section. Markups move with their pages.',
  aliases: PAGES_ALIAS,
  input: z.strictObject({ pageIds: pageRefs, before: pageRef.nullable().optional() }),
  plan(host, input) {
    const document = host.document()
    const ids = resolvePages(document, input.pageIds)
    if (!Array.isArray(ids)) return ids.refusal
    let before: string | null = null
    if (input.before !== undefined && input.before !== null) {
      const id = resolvePage(document, input.before)
      if (typeof id !== 'string') return id.refusal
      if (ids.includes(id)) return 'Move pages before a page that is not moving.'
      before = id
    }
    return {
      label: ids.length === 1 ? 'Move page' : `Move ${ids.length} pages`,
      mutate: movePagesMutation(ids, before),
      result: (after) => ({ order: after.pages.map((page) => page.id) }),
    }
  },
})

const rotatePages = definePdfEditTool({
  name: 'rotate_pages',
  // Refused up front by a store that cannot (a project's sheets).
  capability: { needs: PAGE_LIST_CAPABILITIES, what: 'Rotating pages' },
  title: 'Rotate pages',
  description:
    'Turns pages clockwise by 90, 180 or 270 degrees (-90 is counterclockwise), as Rotate clockwise and counterclockwise in the page menu: the page’s /Rotate, its markups turning with it. Coordinates stay those of the unrotated page.',
  aliases: PAGES_ALIAS,
  input: z.strictObject({
    pageIds: pageRefs,
    by: z.union([z.literal(90), z.literal(180), z.literal(270), z.literal(-90)]),
  }),
  plan(host, input) {
    const ids = resolvePages(host.document(), input.pageIds)
    if (!Array.isArray(ids)) return ids.refusal
    const by = (input.by === -90 ? 270 : input.by) as PdfPageTurn
    return {
      label: ids.length === 1 ? 'Rotate page' : `Rotate ${ids.length} pages`,
      mutate: rotatePagesMutation(ids, by),
      result: (after) => ({ pages: pagesOf(after, ids) }),
    }
  },
})

// ── set_page_labels ────────────────────────────────────────────────────────────────────────────

const setPageLabels = definePdfEditTool({
  name: 'set_page_labels',
  // Refused up front by a store that cannot (a project's sheets).
  capability: { needs: PAGE_LIST_CAPABILITIES, what: 'Changing page labels' },
  title: 'Set page labels',
  description:
    'Renames page labels (the names in the Pages section and Go to page; unique, case aside): `labels` as page and label pairs, or `numbering` of pages as prefix plus a number from `start` (A-101, A-102…). One undo step.',
  input: z.strictObject({
    labels: z
      .array(z.strictObject({ page: pageRef, label: z.string().min(1).max(200) }))
      .min(1)
      .max(AGENT_LIMITS.maxRecordsPerEdit)
      .optional(),
    numbering: z
      .strictObject({
        pages: pageRefs.optional().describe('Absent: every page'),
        prefix: z.string().max(100).default(''),
        start: z.number().int().min(0).default(1),
        digits: z.number().int().min(1).max(6).default(1).describe('Zero-padded to this many'),
      })
      .optional(),
  }),
  plan(host, input) {
    const document = host.document()
    if (!input.labels === !input.numbering) return 'Give either labels or numbering.'
    const wanted: { id: string; label: string }[] = []
    if (input.labels) {
      for (const entry of input.labels) {
        const id = resolvePage(document, entry.page)
        if (typeof id !== 'string') return id.refusal
        wanted.push({ id, label: entry.label })
      }
    } else if (input.numbering) {
      const { prefix, start, digits } = input.numbering
      const ids = input.numbering.pages
        ? resolvePages(document, input.numbering.pages)
        : document.pages.map((page) => page.id)
      if (!Array.isArray(ids)) return ids.refusal
      ids.forEach((id, i) =>
        wanted.push({ id, label: `${prefix}${String(start + i).padStart(digits, '0')}` }),
      )
    }
    return {
      label: wanted.length === 1 ? 'Rename page' : `Rename ${wanted.length} pages`,
      mutate: (candidate, base) => {
        // Unique placeholders first, so labels can be swapped among the pages renamed.
        for (const { id } of wanted) renamePageMutation(id, `\u0000${id}`)(candidate, base)
        for (const { id, label } of wanted) renamePageMutation(id, label)(candidate, base)
      },
      result: (after) => ({
        pages: pagesOf(
          after,
          wanted.map((entry) => entry.id),
        ),
      }),
    }
  },
})

// ── set_headers_footers ────────────────────────────────────────────────────────────────────────

const fieldRun = z.union([
  z.strictObject({ text: z.string() }),
  z.strictObject({
    field: z.enum(PDF_FIELDS),
    date: z.enum(PDF_DATE_FORMATS).optional().describe('A date field’s format'),
    fixed: z.boolean().optional().describe('A date field: the setup’s fixedDate, not the export’s'),
  }),
])

const slotText = z
  .union([z.string(), z.array(fieldRun)])
  .describe(
    'Text with fields as {page-number}, {page-count}, {page-label}, {document-name}, {date}, {author}, {bates}; or runs [{ text } | { field, date?, fixed? }]. "" empties the slot.',
  )

const FIELD_TOKEN = new RegExp(`\\{(${PDF_FIELDS.join('|')})\\}`, 'g')

/** A slot's field text from the tool's input. */
function fieldText(value: z.output<typeof slotText>): PdfFieldRun[] {
  if (typeof value !== 'string')
    return value.map((run) =>
      'text' in run
        ? { kind: 'literal', text: run.text }
        : {
            kind: 'field',
            field: run.field,
            ...(run.date || run.fixed !== undefined
              ? {
                  format: {
                    ...(run.date ? { date: run.date } : {}),
                    ...(run.fixed !== undefined
                      ? { dateSource: run.fixed ? ('fixed' as const) : ('export' as const) }
                      : {}),
                  },
                }
              : {}),
          },
    )
  const runs: PdfFieldRun[] = []
  let at = 0
  for (const match of value.matchAll(FIELD_TOKEN)) {
    if (match.index > at) runs.push({ kind: 'literal', text: value.slice(at, match.index) })
    runs.push({ kind: 'field', field: match[1] as PdfField })
    at = match.index + match[0].length
  }
  if (at < value.length) runs.push({ kind: 'literal', text: value.slice(at) })
  return runs
}

const setupInput = z.strictObject({
  name: z.string().min(1).max(100).describe('The setup’s name; an existing one is changed'),
  enabled: z.boolean().optional(),
  pages: z
    .union([z.literal('all'), z.strictObject({ range: z.string() }), pageRefs])
    .optional()
    .describe('"all", { range: "1-3, 5" }, or a list of pages'),
  skipFirst: z.boolean().optional(),
  parity: z.enum(PDF_HEADER_FOOTER_PARITIES).optional(),
  slots: z
    .partialRecord(z.enum(PDF_HEADER_FOOTER_SLOTS), slotText)
    .optional()
    .describe('headerLeft, headerCenter, headerRight, footerLeft, footerCenter, footerRight'),
  font: z
    .strictObject({
      family: z.enum(PDF_FONT_FAMILIES).optional(),
      sizePt: z.number().min(4).max(72).optional(),
      color: colorInput.optional(),
      bold: z.boolean().optional(),
    })
    .optional(),
  marginsPt: z
    .strictObject({
      top: z.number().min(0).optional(),
      bottom: z.number().min(0).optional(),
      left: z.number().min(0).optional(),
      right: z.number().min(0).optional(),
    })
    .optional(),
  bates: z
    .strictObject({
      prefix: z.string().max(50).default(''),
      start: z.number().int().min(0).default(1),
      digits: z.number().int().min(1).max(12).default(6),
      suffix: z.string().max(50).default(''),
    })
    .optional(),
  fixedDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
})

/** `setup` with the input's fields written over it, or the refusal. */
function patchedSetup(
  document: PdfDocument,
  setup: PdfHeaderFooter,
  input: z.output<typeof setupInput>,
): PdfHeaderFooter | string {
  const next = structuredClone(setup)
  next.name = input.name.trim()
  if (input.enabled !== undefined) next.enabled = input.enabled
  if (input.pages !== undefined) {
    delete next.pageIds
    if (input.pages === 'all') next.pages = { kind: 'all' }
    else if (!Array.isArray(input.pages)) next.pages = { kind: 'range', text: input.pages.range }
    else {
      const ids = resolvePages(document, input.pages)
      if (!Array.isArray(ids)) return ids.refusal
      next.pages = { kind: 'selected' }
      next.pageIds = ids
    }
  }
  if (input.skipFirst !== undefined) next.skipFirst = input.skipFirst
  if (input.parity !== undefined) next.parity = input.parity
  for (const [slot, text] of Object.entries(input.slots ?? {}))
    if (text !== undefined) next.slots[slot as PdfHeaderFooterSlot] = fieldText(text)
  if (input.font) next.font = { ...next.font, ...input.font }
  if (input.marginsPt)
    for (const [side, value] of Object.entries(input.marginsPt))
      if (value !== undefined) next.marginsMm[side as keyof typeof next.marginsMm] = ptToMm(value)
  if (input.bates) next.bates = { ...input.bates }
  if (input.fixedDate !== undefined) next.fixedDate = input.fixedDate
  return next
}

const setupSummary = (document: PdfDocument, setup: PdfHeaderFooter) => ({
  id: setup.id,
  name: setup.name,
  enabled: setup.enabled,
  pageIds: headerFooterPageIds(document, setup),
  slots: Object.fromEntries(
    Object.entries(setup.slots)
      .filter(([, runs]) => runs.length)
      .map(([slot, runs]) => [
        slot,
        runs.map((run) => (run.kind === 'literal' ? run.text : `{${run.field}}`)).join(''),
      ]),
  ),
})

const setHeadersFooters = definePdfEditTool({
  name: 'set_headers_footers',
  // Refused up front by a store that cannot (a project's sheets).
  capability: { needs: 'headerFooters', what: 'Headers and footers' },
  title: 'Set headers and footers',
  description:
    'Adds or changes header and footer setups (Document › Headers and footers…), matched by name: six slots (headerLeft … footerRight) of text with fields ({page-number} of {page-count}, {date}, {document-name}, {page-label}, {author}, {bates}), the pages they apply to, font (' +
    PDF_FONT_FAMILIES.join(', ') +
    '; sizePt; color; bold) and margins in points. `remove` deletes setups by name. They are drawn on the pages and written into exports. One undo step.',
  input: z.strictObject({
    setups: z.array(setupInput).max(20).default([]),
    remove: z.array(z.string()).max(20).optional(),
  }),
  plan(host, input) {
    const document = host.document()
    const key = (name: string) => name.trim().toLowerCase()
    const removed = new Set((input.remove ?? []).map(key))
    const missing = [...removed].find(
      (name) => !document.records.headerFooters.some((setup) => key(setup.name) === name),
    )
    if (missing) return `There is no header and footer setup named "${missing}".`
    const list = document.records.headerFooters.filter((setup) => !removed.has(key(setup.name)))
    for (const entry of input.setups) {
      const at = list.findIndex((setup) => key(setup.name) === key(entry.name))
      const base = at >= 0 ? list[at] : createHeaderFooter(newPdfId(), entry.name.trim())
      const next = patchedSetup(document, base, entry)
      if (typeof next === 'string') return next
      if (at >= 0) list[at] = next
      else list.push(next)
    }
    if (!input.setups.length && !removed.size) return 'Give setups to add or change, or remove.'
    const names = input.setups.map((entry) => key(entry.name))
    return {
      label: 'Edit headers and footers',
      mutate: setHeaderFootersMutation(list),
      result: (after) => ({
        setups: after.records.headerFooters
          .filter((setup) => names.includes(key(setup.name)))
          .map((setup) => setupSummary(after, setup)),
        removed: [...removed],
      }),
    }
  },
})

// ── place_image and place_stamp ────────────────────────────────────────────────────────────────

/** A picture's box: `box`, else its natural size (scaled to `widthPt`) centered on `at`. */
export function pictureBox(
  page: { widthMm: number; heightMm: number },
  natural: { widthMm: number; heightMm: number },
  input: { box?: z.output<typeof ptBox>; at?: { x: number; y: number }; widthPt?: number },
): PdfMarkupBox {
  if (input.box) return markupBoxOf(input.box)
  const scale = input.widthPt ? ptToMm(input.widthPt) / natural.widthMm : 1
  const size = { widthMm: natural.widthMm * scale, heightMm: natural.heightMm * scale }
  const at = input.at ? pointToMm(input.at) : { x: page.widthMm / 2, y: page.heightMm / 2 }
  // Fitted to the page as a drop is (`cascadedBoxes`); a given width is kept as asked.
  return input.widthPt
    ? { center: at, ...size, rotationDeg: 0 }
    : cascadedBoxes([size], page, at, 0)[0]
}

export const placeInput = {
  pageId: pageRef,
  box: ptBox.optional().describe('Where it goes; absent: its natural size at `at`'),
  at: ptPoint.optional().describe('Its center; absent: the page’s center'),
  widthPt: z.number().positive().optional().describe('Width with the aspect kept'),
}

export const placed = (document: PdfDocument, id: string) => {
  const markup = document.records.markups.find((item) => item.id === id)
  return markup ? { id, markup: markupSummary(document, markup) } : { id }
}

const placeStamp = definePdfEditTool({
  name: 'place_stamp',
  title: 'Place stamp',
  description:
    'Places a standard stamp (approved, reviewed, rejected, draft, for-construction, not-for-construction) on a page, at its natural size centered on `at` (default the page center), `widthPt` wide, or in `box`. Signatures cannot be placed by an agent.',
  input: z.strictObject({ ...placeInput, stamp: z.enum(PDF_STANDARD_STAMP_IDS) }),
  plan(host, input) {
    const document = host.document()
    const pageId = resolvePage(document, input.pageId)
    if (typeof pageId !== 'string') return pageId.refusal
    const page = document.pages.find((item) => item.id === pageId)!
    const standardId: PdfStandardStampId = input.stamp
    const box = pictureBox(page, standardStampSizeMm(standardId), input)
    const style = {
      ...defaultMarkupStyle('stamp'),
      strokeColor: PDF_STANDARD_STAMPS[standardId].color,
    }
    const markup = markupFromDraft(
      stampDraft({ source: { kind: 'standard', standardId }, style }, pageId, box),
      { id: newPdfId(), author: host.author(), now: new Date().toISOString() },
    )
    return {
      label: 'Place stamp',
      mutate: addMarkupsMutation([markup]),
      result: (after) => placed(after, markup.id),
    }
  },
})

// ── create_link ────────────────────────────────────────────────────────────────────────────────

const createLink = definePdfEditTool({
  name: 'create_link',
  title: 'Create link',
  description:
    'Adds a link (on the Links layer) over `box` or over the bounds of markup `markupId`: to a page of this PDF (`page`, optionally a view: center point and zoom, 1 = 100 %) or to a web or mail address (`url`: http, https, mailto). Returns the link markup.',
  input: z.strictObject({
    pageId: pageRef.optional().describe('The page the link is on; absent with markupId: its page'),
    box: ptBox.optional(),
    markupId: z.string().optional(),
    target: z.discriminatedUnion('kind', [
      z.strictObject({
        kind: z.literal('page'),
        page: pageRef,
        view: z
          .strictObject({ x: z.number(), y: z.number(), zoom: z.number().positive().max(64) })
          .optional(),
      }),
      z.strictObject({ kind: z.literal('url'), url: z.string().min(1) }),
    ]),
  }),
  plan(host, input) {
    const document = host.document()
    if (!input.box === !input.markupId) return 'Give either box or markupId.'
    let pageId: string
    let box: PdfMarkupBox
    if (input.markupId) {
      const markup = document.records.markups.find((item) => item.id === input.markupId)
      if (!markup) return `There is no markup "${input.markupId}".`
      const extent = markupExtent(markup)
      pageId = markup.pageId
      box = boxFromCorners({ x: extent.minX, y: extent.minY }, { x: extent.maxX, y: extent.maxY })
    } else {
      if (input.pageId === undefined) return 'Name the page the link is on (pageId).'
      const id = resolvePage(document, input.pageId)
      if (typeof id !== 'string') return id.refusal
      pageId = id
      box = markupBoxOf(input.box!)
    }
    let action: PdfLinkAction
    if (input.target.kind === 'url') {
      const url = safeLinkUrl(input.target.url)
      if (!url) return 'Give a web address (http or https) or an email address (mailto:).'
      action = { kind: 'url', url }
    } else {
      const target = resolvePage(document, input.target.page)
      if (typeof target !== 'string') return target.refusal
      const view = input.target.view
      action = {
        kind: 'page',
        pageId: target,
        ...(view ? { view: { centerMm: pointToMm(view), zoom: view.zoom } } : {}),
      }
    }
    const link = newLinkMarkup(pageId, { shape: 'rectangle', box }, action, {
      id: newPdfId(),
      author: host.author(),
      now: new Date().toISOString(),
    })
    return {
      label: 'Create link',
      mutate: addLinkMutation(link),
      result: (after) => placed(after, link.id),
    }
  },
})

// ── list_library_pdfs ──────────────────────────────────────────────────────────────────────────

const listLibraryPdfs = definePdfTool({
  name: 'list_library_pdfs',
  title: 'List library PDFs',
  description: 'The PDF documents of the library (not in Trash): id and name, for insert_pages.',
  effect: 'read',
  input: z.strictObject({}),
  async run(host: PdfAgentHost) {
    const services = servicesOf(host)
    if ('refusal' in services) return agentRefusal(services.refusal)
    return agentOk({ documents: await services.libraryPdfs() })
  },
})

/** Read tools of P3. */
export const PDF_PAGE_READ_TOOLS = [listLibraryPdfs]

/** Edit tools of P3 that `apply_batch` runs. */
export const PDF_PAGE_EDIT_TOOLS: readonly PdfEditTool[] = [
  deletePages,
  movePages,
  rotatePages,
  setPageLabels,
  setHeadersFooters,
  placeStamp,
  createLink,
] as unknown as PdfEditTool[]

/** Edit tools of P3 that need asynchronous work first (not in `apply_batch`). */
export const PDF_PAGE_ASYNC_TOOLS = [insertPages]
