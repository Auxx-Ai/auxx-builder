/**
 * The PDF read tools that work on any library PDF from any route (improvement plan IM-5, IL-8 steps
 * 1 and 2): `list_pages`, `get_page_text`, `find_text`, `render_page`, `detect_page_labels` and
 * `apply_page_labels`. They are `documentKind: 'any'`, listed with the design tools as with the PDF
 * tools, so reading a PDF never changes the tool list. Each takes `documentId` (a library PDF, or a
 * cloud PDF this app has a copy of); without it, the PDF on screen. Which PDF and how it is read is
 * the background reader's (`./document-reader.ts`): the open document and the screen are untouched.
 * `apply_page_labels` is the one edit, and only on the PDF on screen.
 *
 * Registered app-wide (`./read-entry.ts`, from the router) as the group `PDF_READ_TOOL_GROUP`.
 */
import { z } from 'zod'
import {
  type AgentInputAliases,
  agentOk,
  agentRefusal,
  defineAgentTool,
} from '../../agent/core/define'
import { capList, listPage, PAGED_DESCRIPTION, pagingInput } from '../../agent/core/paging'
import { aliasReleaseRefused } from '../../agent/core/tool-aliases'
import { compactInput, fieldsInput, shapeItems } from '../../agent/core/rows'
import type { AgentHostBase, AgentResult, AnyAgentTool } from '../../agent/core/types'
import { AGENT_LIMITS } from '../../config/agent-policy'
import {
  pageSearchText,
  type PdfPageText,
  searchRegex,
  searchText,
} from '../../integrations/pdf/text'
import { setPageLabelsMutation } from '../commands/rename'
import { pageLabelChanges, pageLabelRows } from '../labels/labels-from-region'
import type { PdfDocument } from '../model/document'
import { mmToPt, PDF_OPEN_TO_EDIT, pointToMm, ptPoint, round } from './define'
import type { SheetRegister } from '../project/sheet-file-source'
import type { PdfDocumentReader, PdfReadTarget } from './document-reader-core'
import { base64Of } from './read-tools'
import {
  type PagePictureLayout,
  pagePictureLayout,
  pictureTransform,
  shownRegionToPageMm,
} from './page-picture'
import type { PdfAgentHost } from './host'
import { pageSummaries } from './summaries'
import { partialField } from './query-coverage'
import { targetQuery } from './target-query'
import { drawingPageInput, drawingSource, pageOf } from './drawing-source'
import { withPageFieldAliases } from './page-resolver'
import { sheetHiddenStore } from '../project/sheet-hidden'

/** The registry group of the PDF read tools (registered app-wide). */
export const PDF_READ_TOOL_GROUP = 'pdf-read'

/** The `documentId` field of every PDF read tool. */
export const documentIdField = z
  .string()
  .min(1)
  .optional()
  .describe(
    "A PDF of the library (list_documents). Absent: the PDF on screen. A project with a drawing register: its id, with `pageId` naming a sheet of the register (its number or id), reads that sheet's current revision.",
  )

type Box = { minX: number; minY: number; maxX: number; maxY: number }
const ptBoxOf = (box: Box) => ({
  x: mmToPt(box.minX),
  y: mmToPt(box.minY),
  width: mmToPt(box.maxX - box.minX),
  height: mmToPt(box.maxY - box.minY),
})

/** The page's number from 1 and its label. */
function pageNumbering(document: PdfDocument, pageId: string) {
  const index = document.pages.findIndex((page) => page.id === pageId)
  return { number: index + 1, label: document.pages[index]?.label ?? '' }
}

/** A list of pages, each by id, number from 1 or sheet number. */
const pagesInput = z.array(drawingPageInput).min(1).max(AGENT_LIMITS.maxRecordsPerEdit)

/**
 * The id of the page `ref` names (an id, a number from 1 or a sheet number, as every drawing
 * reader takes it), else the page on screen, else the first; or the refusal.
 */
async function pageOrDefault(
  target: PdfReadTarget,
  ref: string | number | undefined,
): Promise<string | { refusal: string }> {
  const page = await pageOf(drawingSource(target), ref)
  return typeof page === 'string' ? { refusal: page } : page.id
}

/** The ids of the pages `refs` name (once each, as named), or the first refusal. */
async function pagesOf(
  target: PdfReadTarget,
  refs: readonly (string | number)[],
): Promise<string[] | { refusal: string }> {
  const source = drawingSource(target)
  const ids: string[] = []
  for (const ref of refs) {
    const page = await pageOf(source, ref)
    if (typeof page === 'string') return { refusal: page }
    if (!ids.includes(page.id)) ids.push(page.id)
  }
  return ids
}

/** A read tool over the background reader's target (a sibling file's readers use it too). */
export function defineReadTool<S extends z.ZodObject, O>(
  reader: PdfDocumentReader,
  tool: {
    name: string
    title: string
    description: string
    effect?: 'read' | 'edit'
    input: S
    /** Old input names the tool still takes; `page` and `pages` always (C1, AT2). */
    aliases?: AgentInputAliases
    run(
      target: PdfReadTarget,
      input: z.output<S>,
      host: AgentHostBase | null,
    ): AgentResult<O> | Promise<AgentResult<O>>
    /**
     * A project's id without a page (`PdfDocumentReader.projectRegister`): the tool answers for the
     * register instead of refusing. Absent: such a call is refused, naming a sheet to give.
     */
    project?(
      register: SheetRegister,
      input: z.output<S>,
    ): AgentResult<unknown> | Promise<AgentResult<unknown>>
    /**
     * An answer that needs no PDF (RY17: `get_index_status { jobIds }`), given before any target is
     * resolved; null: resolve the target and `run` as usual.
     */
    untargeted?(input: z.output<S>): AgentResult<O> | null | Promise<AgentResult<O> | null>
  },
) {
  const aliases = withPageFieldAliases(tool.input, tool.aliases)
  return defineAgentTool<AgentHostBase | null, S, O>({
    name: tool.name,
    title: tool.title,
    description: tool.description,
    documentKind: 'any',
    requiresDocument: false,
    effect: tool.effect ?? 'read',
    input: tool.input,
    ...(aliases ? { aliases } : {}),
    async run(host, input) {
      const answered = tool.untargeted ? await tool.untargeted(input) : null
      if (answered) return answered
      const named = input as { documentId?: string; pageId?: string | number }
      if (tool.project && named.pageId === undefined && reader.projectRegister) {
        const register = await reader.projectRegister(named.documentId, host)
        if (register) return (await tool.project(register, input)) as AgentResult<O>
      }
      const found = await pageTargetOf(reader, host, named.documentId, named.pageId)
      if ('refusal' in found) return agentRefusal(found.refusal)
      const read = found.sheet
        ? { ...input, documentId: found.target.documentId, pageId: found.pageId }
        : input
      return tool.run(found.target, read, host)
    },
  })
}

/**
 * The PDF a reader reads and the `pageId` it reads there: with a project's id as `documentId` and a
 * register sheet as `pageId`, the sheet's current revision (`sheet: true`, `pageId` that revision's
 * page id); else `documentId`'s PDF and `pageId` as given. Tools outside `defineReadTool` (the set
 * tools reading a page, `read_walls`) call it to take the same pages.
 */
export async function pageTargetOf(
  reader: PdfDocumentReader,
  host: AgentHostBase | null,
  documentId: string | undefined,
  pageId: string | number | undefined,
): Promise<
  | { target: PdfReadTarget; pageId: string | number | undefined; sheet: boolean }
  | { refusal: string }
> {
  const sheet = (await reader.sheetPage?.(host, documentId, pageId)) ?? null
  if (sheet && 'refusal' in sheet) return sheet
  const target = await reader.target(host, sheet ? sheet.documentId : documentId)
  if ('refusal' in target) return target
  return sheet ? { target, pageId: sheet.pageId, sheet: true } : { target, pageId, sheet: false }
}

/** One text run with its box, and with `geometry` its baseline, angle, size and font. */
/** A run's angle, degrees counterclockwise in [0, 360): the reader's, else from its baseline. */
function runAngle(run: PdfPageText['runs'][number]): number {
  if (run.angleDeg !== undefined) return round(run.angleDeg, 1)
  const dx = run.endMm.x - run.startMm.x
  const dy = run.endMm.y - run.startMm.y
  // A run with no length reads its direction from its up vector (a quarter turn clockwise).
  const along = Math.hypot(dx, dy) > 1e-9 ? Math.atan2(dy, dx) : Math.atan2(-run.upMm.x, run.upMm.y)
  const degrees = (((along * 180) / Math.PI) % 360) + 360
  return round(degrees % 360, 1)
}

/** The fields of a run `get_page_text { fields }` may name. */
const RUN_FIELDS = ['text', 'box', 'angle', 'start', 'end', 'size', 'font'] as const

/** Run fields only the geometry gives: naming one reads the runs with it. */
const GEOMETRY_RUN_FIELDS: ReadonlySet<string> = new Set(['start', 'end', 'size', 'font'])

/** Lines of `get_page_text { summary: true }`'s preview. */
const PAGE_TEXT_PREVIEW_LINES = 10

function runSummary(run: PdfPageText['runs'][number], geometry: boolean) {
  const box = ptBoxOf(run.boxMm)
  const angle = runAngle(run)
  // The angle always: a turned run's box alone does not say which way it reads.
  if (!geometry) return { text: run.text, box, angle }
  return {
    text: run.text,
    box,
    start: { x: mmToPt(run.startMm.x), y: mmToPt(run.startMm.y) },
    end: { x: mmToPt(run.endMm.x), y: mmToPt(run.endMm.y) },
    angle,
    size: mmToPt(Math.hypot(run.upMm.x, run.upMm.y)),
    ...(run.fontFamily ? { font: run.fontFamily } : {}),
  }
}

/**
 * `find_text` on a project's Sheets tab (`SG-21` follow-up): the store query's `searchText` over
 * `pageIds` (null: every sheet, from the stored text only, the sheets not stored yet named as
 * partial in the shared wording), hits as the per-page path gives them.
 */
async function projectFindText(
  target: PdfReadTarget,
  input: { query: string; wholeWord: boolean; limit: number },
  pageIds: readonly string[] | null,
): Promise<AgentResult<unknown>> {
  const query = targetQuery(target)
  let notStored: readonly string[] = []
  const hits = []
  let truncated = false
  try {
    for await (const hit of query.searchText(input.query, {
      // One more than asked: `truncated` says whether more were there.
      limit: input.limit + 1,
      withMatch: true,
      ...(input.wholeWord ? { wholeWord: true } : {}),
      ...(pageIds ? { pageIds } : { storedOnly: true }),
      onNotStored: (ids) => {
        notStored = ids
      },
    })) {
      if (input.wholeWord && hit.match && !hit.match.wholeWord) continue
      if (hits.length >= input.limit) {
        truncated = true
        break
      }
      hits.push({
        pageId: hit.pageId,
        ...pageNumbering(target.document, hit.pageId),
        text: hit.match?.text ?? input.query,
        context: hit.context,
        boxes: hit.boxesMm.map(ptBoxOf),
      })
    }
  } catch (error) {
    return agentRefusal(error instanceof Error ? error.message : 'The text could not be searched.')
  }
  const sheets = target.document.pages.length
  const missing = notStored.length
  const partial =
    missing > 0
      ? {
          partial: {
            sheets,
            loaded: 0,
            uncovered: missing,
            covered: sheets - missing,
            message: `Partial: ${missing} ${missing === 1 ? 'sheet' : 'sheets'} not indexed yet. These hits cover ${sheets - missing} of the project's ${sheets} sheets; name pages to search the others through their files.`,
          },
        }
      : {}
  return agentOk({
    documentId: target.documentId,
    hits,
    count: hits.length,
    truncated,
    ...partial,
  })
}

const WORD_CHARACTER = /[\p{L}\p{N}]/u

/** Whether `text[start, end)` has no letter or digit just before or after it. */
export function isWholeWord(text: string, start: number, end: number): boolean {
  return (
    (start === 0 || !WORD_CHARACTER.test(text[start - 1])) &&
    (end >= text.length || !WORD_CHARACTER.test(text[end]))
  )
}

/** The PDF read tools over `reader`. */
/**
 * `render_page`'s picture size when the call names no width (agent token budget): the side of the
 * square a whole page (an overview) or a region (a close look) fits.
 */
export function defaultRenderWidth(region: boolean): number {
  return region ? AGENT_LIMITS.regionRenderPx : AGENT_LIMITS.pageOverviewPx
}

/** `list_pages` with a project's id: the register's form, retired. */
const LIST_PAGES_REGISTER_RETIRED =
  'list_pages lists the pages of a PDF; a project’s sheets are list_sheets { documentId } (title blocks, views) and list_register (the register).'

export function createPdfReadTools(reader: PdfDocumentReader): AnyAgentTool[] {
  const listPages = defineReadTool(reader, {
    name: 'list_pages',
    title: 'List pages',
    description: `The pages of a PDF in order: id, number (from 1), label, markup count, the page scale (ratio = real mm per paper mm, and its name such as 1/4″ = 1′-0″; null: none) and scale regions (outlines in PDF points). "pageSize" is the size in PDF points most pages share; a page of another size gives its widthPt and heightPt, a turned page its rotation (degrees clockwise, display only). Any library PDF by documentId, without opening it. A project's sheets: list_sheets (title blocks, views) or list_register (the register). ${PAGED_DESCRIPTION}`,
    input: z.strictObject({
      documentId: documentIdField,
      ...pagingInput(AGENT_LIMITS.maxListedRecords, AGENT_LIMITS.maxListedRecords),
    }),
    run(target, input) {
      const d = target.document
      const query = targetQuery(target)
      // C2: paged; the common page size is still of every page.
      const all = pageSummaries(query, d)
      const paged = listPage(all, input, 'list_pages')
      if (typeof paged === 'string') return agentRefusal(paged)
      const pages = paged.rows
      // Each page only where it differs (the agent token budget): a 169-page set repeated one
      // size, rotation 0, no regions and each scale's calibration id on every page.
      const sizes = new Map<string, number>()
      for (const page of all) {
        const key = `${page.widthPt}x${page.heightPt}`
        sizes.set(key, (sizes.get(key) ?? 0) + 1)
      }
      const common = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0]
      return agentOk({
        documentId: d.documentId,
        name: d.name,
        ...(common
          ? {
              pageSize: {
                widthPt: Number(common.split('x')[0]),
                heightPt: Number(common.split('x')[1]),
              },
            }
          : {}),
        pages: pages.map(({ widthPt, heightPt, rotation, scale, scaleRegions, ...page }) => ({
          ...page,
          ...(`${widthPt}x${heightPt}` !== common ? { widthPt, heightPt } : {}),
          ...(rotation ? { rotation } : {}),
          scale: scale ? { ratio: scale.ratio, name: scale.name } : null,
          ...(scaleRegions.length ? { scaleRegions } : {}),
        })),
        ...paged.page,
        // The markup counts of a project while some sheets are not loaded.
        ...partialField(query, 'The markup counts'),
      })
    },
    // A project's id: its drawing register, each sheet with its current revision (read a sheet's
    // pages with documentId the project's and pageId its number or id). AT-5 (E5) retired this
    // form: kept for one release with a note (AT2), refused once `AT-5`'s aliases are.
    project(register, input) {
      if (aliasReleaseRefused('AT-5')) return agentRefusal(LIST_PAGES_REGISTER_RETIRED)
      // HS5: the sheets the user hid for their own view.
      const hidden = sheetHiddenStore().hidden(register.projectId)
      // C2: the register paged (was cut at 1000 with only `total` saying so).
      const paged = listPage(register.sheets, input, 'list_pages')
      if (typeof paged === 'string') return agentRefusal(paged)
      const sheets = paged.rows.map((sheet) => {
        const current = sheet.revisions[sheet.revisions.length - 1]
        return {
          sheetId: sheet.id,
          number: sheet.number,
          title: sheet.title ?? null,
          discipline: sheet.discipline ?? null,
          kind: sheet.kind ?? 'drawing',
          revisions: sheet.revisions.length,
          current: current
            ? {
                documentId: current.documentId,
                pageId: current.pageId,
                revision: current.revision ?? null,
              }
            : null,
          ...(hidden.has(sheet.id) ? { hiddenByUser: true } : {}),
        }
      })
      return agentOk({
        projectId: register.projectId,
        sheets,
        ...paged.page,
        notes: [`${LIST_PAGES_REGISTER_RETIRED} This form is refused after this release.`],
      })
    },
  })

  const getPageText = defineReadTool(reader, {
    name: 'get_page_text',
    title: 'Get page text',
    description:
      'The text of a page as the PDF holds it (no OCR), lines joined with newlines. With includeRuns, each text run with its box in PDF points (x, y lower-left) and its angle (degrees counterclockwise, 90 = reads upwards; the box follows the turn); with runGeometry also its baseline start and end (PDF points), angle (degrees counterclockwise from the page x axis, 90 = reads upwards), size (font height, points) and font. `pageId` is a page id, its number from 1 or its sheet number (S2.09; "3" is page 3 unless a sheet is numbered exactly 3); without it the page on screen (else the first). Any library PDF by documentId. Shorter results (IL-78): `summary: true` leaves out the text and gives its lineCount, charCount and the first lines as `preview`; `fields` (text, box, angle, start, end, size, font) keeps only those fields of each run and implies includeRuns; `compact: true` writes the runs as { columns, rows } under `runs`.',
    input: z.strictObject({
      documentId: documentIdField,
      pageId: drawingPageInput.optional(),
      includeRuns: z.boolean().default(false),
      runGeometry: z.boolean().default(false).describe('Runs with baseline, angle, size and font'),
      summary: z
        .boolean()
        .default(false)
        .describe('Counts and the first lines instead of the whole text'),
      fields: fieldsInput(RUN_FIELDS),
      compact: compactInput,
    }),
    async run(target, { pageId, includeRuns, runGeometry, summary, fields, compact }) {
      const id = await pageOrDefault(target, pageId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      const text = await target.pageText(id)
      let joined = ''
      for (const run of text.runs) {
        joined += run.text
        joined += run.endsLine ? '\n' : ' '
      }
      const geometry = runGeometry || !!fields?.some((field) => GEOMETRY_RUN_FIELDS.has(field))
      const runs =
        includeRuns || runGeometry || fields || compact
          ? capList(text.runs, AGENT_LIMITS.maxListedRecords).rows.map((run) =>
              runSummary(run, geometry),
            )
          : undefined
      const shapedRuns = runs
        ? fields || compact
          ? shapeItems('runs', runs, { fields, compact })
          : { runs }
        : undefined
      const pageText = joined.replace(/ +\n/g, '\n').trim()
      const lines = pageText ? pageText.split('\n') : []
      return agentOk({
        documentId: target.documentId,
        pageId: id,
        ...pageNumbering(target.document, id),
        ...(summary
          ? {
              lineCount: lines.length,
              charCount: pageText.length,
              preview: lines.slice(0, PAGE_TEXT_PREVIEW_LINES).join('\n'),
            }
          : { text: pageText }),
        runCount: text.runs.length,
        ...(runs && shapedRuns
          ? {
              runs: 'runs' in shapedRuns ? shapedRuns.runs : shapedRuns,
              truncated: text.runs.length > runs.length,
            }
          : {}),
      })
    },
  })

  const findText = defineReadTool(reader, {
    name: 'find_text',
    title: 'Find text',
    description:
      'Finds text on the pages of a PDF (its own text, no OCR), as the search box does: case and spacing ignored, a match may span runs; `regex` for a JavaScript regular expression (case-insensitive, multiline: the page\'s text runs are joined with a line break between them, so ^ and $ match at the start and end of each run, and \\s matches that break); for a mark standing alone use `wholeWord` rather than ^ and $: it keeps only matches with no letter or digit just before or after them ("C1" then misses C17 and C172), with or without regex. Each hit gives its page (id, number, label), `text` (the matched text itself, not its whole run), `context` (the text around it) and its boxes in PDF points, ready for create_markup (a cloud or highlight) or create_link. Any library PDF by documentId.',
    input: z.strictObject({
      documentId: documentIdField,
      query: z.string().min(1).max(500),
      regex: z.boolean().default(false),
      wholeWord: z
        .boolean()
        .default(false)
        .describe('Only matches with no letter or digit just before or after (IL-73)'),
      pageIds: pagesInput.optional().describe('Ids, numbers or sheet numbers; absent: every page'),
      limit: z.number().int().min(1).max(AGENT_LIMITS.maxListedRecords).default(100),
    }),
    async run(target, input) {
      const { document } = target
      const ids = input.pageIds
        ? await pagesOf(target, input.pageIds)
        : document.pages.map((page) => page.id)
      if (!Array.isArray(ids)) return agentRefusal(ids.refusal)
      // A project's Sheets tab: through the store's text search (the stored text pass), never a
      // sheet file opened per page; the whole project from the stored text only.
      if (target.store?.capabilities.sheets && target.sheets?.query()) {
        if (input.regex && !input.pageIds)
          return agentRefusal(
            `regex reads each sheet's text: name the pages (at most ${AGENT_LIMITS.maxRecordsPerEdit}) to search with it, or search the whole project without regex.`,
          )
        if (!input.regex) return projectFindText(target, input, input.pageIds ? ids : null)
      }
      let pattern: RegExp | null = null
      if (input.regex)
        try {
          // RY19: `searchRegex` matches it per run (`m`: ^ and $ at each run's start and end).
          pattern = new RegExp(input.query, 'gim')
        } catch (error) {
          return agentRefusal(`The regular expression is not valid: ${(error as Error).message}`)
        }
      const hits = []
      let truncated = false
      for (const pageId of ids) {
        const page = { ...(await target.pageText(pageId)), pageIndex: 0 }
        const searchable = pageSearchText(page)
        const found = pattern
          ? searchRegex([page], pattern, { limit: AGENT_LIMITS.maxListedRecords })
          : searchText([page], input.query, {
              limit: input.wholeWord ? AGENT_LIMITS.maxListedRecords : input.limit,
            })
        for (const hit of found) {
          if (input.wholeWord && !isWholeWord(searchable, hit.start, hit.end)) continue
          if (hits.length >= input.limit) {
            truncated = true
            break
          }
          const text = searchable.slice(hit.start, hit.end)
          hits.push({
            pageId,
            ...pageNumbering(document, pageId),
            text,
            context: hit.context,
            boxes: hit.boxesMm.map(ptBoxOf),
          })
        }
        if (truncated) break
      }
      return agentOk({ documentId: target.documentId, hits, count: hits.length, truncated })
    },
  })

  const renderPage = defineReadTool(reader, {
    name: 'render_page',
    title: 'Render page',
    description: `A PNG picture of a PDF page as the app shows it: the PDF's own drawing turned by the page's rotation, with the markups on shown layers and the headers and footers drawn over it (markups: false for the page alone). "region" (PDF points of the unrotated page, from its lower-left corner; regionFrame: "screen" reads it on the page as shown, turned by its rotation, from the top-left corner with y down, as the picture) draws only that part, for a close look; "width" is the picture's width in pixels, of the region when there is one; without it a whole page fits ${AGENT_LIMITS.pageOverviewPx} px (an overview to find where to look) and a region ${AGENT_LIMITS.regionRenderPx} px: ask a region, or a width up to ${AGENT_LIMITS.maxRenderWidthPx}, for detail. \`pageId\` is a page id, its number from 1 or its sheet number (S2.09; "3" is page 3 unless a sheet is numbered exactly 3); without it the page on screen (else the first). Any library PDF by documentId. Returns base64 PNG data with the size produced and "transform": pixelToPage maps a pixel (x right, y down from the top-left corner) to PDF points of the unrotated page (x = a·px + c·py + e, y = b·px + d·py + f), pageToPixel the other way, and pageRotation the turn the picture was drawn with (on a turned page the picture's rows follow page x).`,
    input: z.strictObject({
      documentId: documentIdField,
      pageId: drawingPageInput.optional(),
      width: z
        .number()
        .int()
        .min(64)
        .max(AGENT_LIMITS.maxRenderWidthPx)
        .optional()
        .describe(
          `Pixels; absent: a whole page fits ${AGENT_LIMITS.pageOverviewPx}, a region ${AGENT_LIMITS.regionRenderPx}`,
        ),
      markups: z.boolean().default(true).describe('Draw the markups over the page (default true).'),
      region: z
        .strictObject({ min: ptPoint, max: ptPoint })
        .optional()
        .describe('Two opposite corners of the part to draw, in PDF points.'),
      regionFrame: z
        .enum(['page', 'screen'])
        .default('page')
        .describe(
          'page: region in PDF points of the unrotated page, lower-left origin, y up; screen: on the page as shown (turned), top-left origin, y down (IL-71).',
        ),
    }),
    async run(target, { pageId, width, markups, region, regionFrame }) {
      const id = await pageOrDefault(target, pageId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      const pageRecord = target.document.pages.find((item) => item.id === id)
      let regionMm: Box | undefined
      if (region) {
        const a = pointToMm(region.min),
          b = pointToMm(region.max)
        regionMm = {
          minX: Math.min(a.x, b.x),
          minY: Math.min(a.y, b.y),
          maxX: Math.max(a.x, b.x),
          maxY: Math.max(a.y, b.y),
        }
        if (regionMm.maxX - regionMm.minX < 1e-3 || regionMm.maxY - regionMm.minY < 1e-3)
          return agentRefusal('The region has no area.')
        if (regionFrame === 'screen' && pageRecord)
          regionMm = shownRegionToPageMm(pageRecord, regionMm)
      }
      // Without a width, the picture fits a square (a page's overview, a region's close look).
      let pictureWidth = width ?? defaultRenderWidth(!!regionMm)
      // The layout the picture is drawn with, for its pixel-to-page transform.
      let layout: PagePictureLayout | null = null
      if (pageRecord)
        try {
          if (width === undefined) {
            const fitted = pagePictureLayout(pageRecord, pictureWidth, pictureWidth, regionMm)
            pictureWidth = fitted.regionPx.width
          }
          layout = pagePictureLayout(
            pageRecord,
            pictureWidth,
            AGENT_LIMITS.maxRenderWidthPx,
            regionMm,
          )
        } catch (error) {
          return agentRefusal(error instanceof Error ? error.message : String(error))
        }
      const picture = await target.renderPage(id, {
        width: pictureWidth,
        markups,
        ...(regionMm ? { regionMm } : {}),
      })
      return agentOk({
        mimeType: 'image/png',
        data: base64Of(picture.png),
        width: picture.width,
        height: picture.height,
        documentId: target.documentId,
        pageId: id,
        ...pageNumbering(target.document, id),
        markups,
        ...(region ? { region, regionFrame } : {}),
        // The photos drawn, and a note when some files were not available here.
        ...(picture.images
          ? {
              images: {
                ...picture.images,
                ...(picture.images.notLoaded
                  ? {
                      note: `${picture.images.notLoaded} image${picture.images.notLoaded === 1 ? ' was' : 's were'} not loaded (the files are not available here): drawn as gray boxes with their file names.`,
                    }
                  : {}),
              },
            }
          : {}),
        ...(layout && pageRecord
          ? {
              transform: pictureTransform(layout, pageRecord.rotation),
            }
          : {}),
      })
    },
  })

  // The read (detect_page_labels) and the edit (apply_page_labels) apart; `apply` on
  // detect_page_labels is the old form of apply_page_labels for one release (tool-aliases.ts).
  const pageLabelsTool = (apply: boolean) =>
    defineReadTool(reader, {
      name: apply ? 'apply_page_labels' : 'detect_page_labels',
      title: apply ? 'Apply page labels' : 'Detect page labels',
      description: apply
        ? "Sets each page's label (the sheet number, such as A2.20) read from a rectangle drawn once, as Page labels from region › Apply does, as one undo step on the PDF on screen: the rows detect_page_labels reads with status ready. Same input as detect_page_labels. Returns the rows and applied (how many were set)."
        : "Reads each page's label (the sheet number, such as A2.20) from a rectangle drawn once, as Page labels from region does: region is the rectangle on one page in PDF points (the title block's sheet number box); pages of the same size read the same rectangle (scaleToPage: pages of another size read it scaled). Returns one row per page: number, current label, the label read and its status (ready, unchanged, duplicate, empty, no-text, different-size). Changes nothing: apply_page_labels sets the ready ones. Any library PDF by documentId.",
      effect: apply ? 'edit' : 'read',
      input: z.strictObject({
        documentId: documentIdField,
        region: z
          .strictObject({ page: drawingPageInput, min: ptPoint, max: ptPoint })
          .describe('The rectangle the label is read from: its page and two opposite corners.'),
        pageIds: pagesInput
          .optional()
          .describe('Ids, numbers or sheet numbers; absent: every page'),
        prefix: z.string().max(100).default('').describe('Put before every label read'),
        scaleToPage: z.boolean().default(false),
      }),
      async run(target, input, host) {
        if (apply && target.source !== 'screen') return agentRefusal(PDF_OPEN_TO_EDIT)
        const { document } = target
        const regionPage = await pageOrDefault(target, input.region.page)
        if (typeof regionPage !== 'string') return agentRefusal(regionPage.refusal)
        const a = pointToMm(input.region.min),
          b = pointToMm(input.region.max)
        const region = {
          pageId: regionPage,
          x: Math.min(a.x, b.x),
          y: Math.min(a.y, b.y),
          widthMm: Math.abs(b.x - a.x),
          heightMm: Math.abs(b.y - a.y),
        }
        if (region.widthMm < 1e-3 || region.heightMm < 1e-3)
          return agentRefusal('The region has no area.')
        const ids = input.pageIds
          ? await pagesOf(target, input.pageIds)
          : document.pages.map((page) => page.id)
        if (!Array.isArray(ids)) return agentRefusal(ids.refusal)
        const range = input.pageIds
          ? ids.map((id) => document.pages.findIndex((page) => page.id === id) + 1).join(', ')
          : ''
        // By page id: in a project view two pages of different files may share a sourceIndex.
        const texts = new Map<string, PdfPageText>()
        for (const id of ids) texts.set(id, await target.pageText(id))
        // The file's pages are every page (the agent's sheet target comes with PS-1 step 4).
        const result = pageLabelRows(document, document.pages, texts, region, {
          prefix: input.prefix,
          range,
          scaleToPage: input.scaleToPage,
        })
        if ('error' in result) return agentRefusal(result.error)
        const rows = result.rows.map(({ pageId, number, current, label, status }) => ({
          pageId,
          number,
          current,
          ...(label ? { label } : {}),
          status,
        }))
        const counts: Record<string, number> = {}
        for (const row of result.rows) counts[row.status] = (counts[row.status] ?? 0) + 1
        const value = { documentId: target.documentId, rows, counts }
        if (!apply) return agentOk(value)
        const changes = pageLabelChanges(result.rows, (row) => row.checkedByDefault)
        if (!changes.length) return agentOk({ ...value, applied: 0 })
        const outcome = (host as PdfAgentHost).edit(
          changes.length === 1 ? 'Page label from region' : 'Page labels from region',
          setPageLabelsMutation(changes),
        )
        if (!outcome.ok) return agentRefusal(outcome.reason)
        if (!outcome.changed) return agentOk({ ...value, applied: 0 })
        return agentOk({ ...value, applied: changes.length }, outcome.label)
      },
    })

  return [
    listPages,
    getPageText,
    findText,
    renderPage,
    pageLabelsTool(false),
    pageLabelsTool(true),
  ] as AnyAgentTool[]
}
