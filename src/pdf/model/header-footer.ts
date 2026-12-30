/**
 * Headers and footers: setups on the document, not markups. Each setup names its pages (the page
 * picker's All pages, Selected pages or Pages…, then Skip first page and Odd/Even), six slots of
 * text with field runs (never `{Page}` tokens, as the builder's parameter text) and one font and
 * margins.
 *
 * - **Fields:** page number and page count count the document's pages in order; the page label,
 *   the document name, the date (the export instant or a fixed date), the author, and Bates
 *   numbers, which run over the pages the setup applies to, in page order, from `bates.start`.
 * - **Layout** (`headerFooterLayout`): in the page as it is displayed (a turned page gets its
 *   footer along its displayed bottom edge, as Acrobat), mapped back to unrotated page mm. Left
 *   slots align left at the left margin, center slots centered, right slots right at the right
 *   margin; header lines hang from the top margin, footer lines stand on the bottom margin. Text is
 *   laid out by the rich text layout (`markups/geometry/text.ts`), so screen and export break and
 *   place lines identically.
 * - **Drawing and export** read `headerFooterMarkups`: each slot as a text box that is not in the
 *   document (no border, no fill, no padding), drawn under the markups and written into the page
 *   content on Export. Never picked, snapped to or listed.
 */
import { isFiniteNumber, isOneOf, isPlainObject, isSafeId, keysOf } from '../../model/validation'
import type { Point2 } from '../../geometry/vec2'
import { shownMmToPageMm, shownSizeMm } from '../../integrations/pdf/page-geometry'
import { parsePageTargetRange } from '../commands/page-target'
import { boxRichTextPlacement, richTextToPage } from '../markups/geometry/text'
import type { PdfDocument, PdfPage } from './document'
import {
  DEFAULT_MARKUP_LAYER_ID,
  DEFAULT_MARKUP_STATUS_ID,
  DEFAULT_TEXT_LINE_SPACING,
  PDF_FONT_FAMILIES,
  type PdfFontFamily,
  type PdfMarkupBox,
  type PdfMarkupFont,
  type PdfMarkupOfKind,
  type PdfParagraph,
  type PdfTextAlign,
  oneOpacity,
} from './markup'
import { isMarkupColor } from './markup-validation'

export const PDF_HEADER_FOOTER_SLOTS = [
  'headerLeft',
  'headerCenter',
  'headerRight',
  'footerLeft',
  'footerCenter',
  'footerRight',
] as const
export type PdfHeaderFooterSlot = (typeof PDF_HEADER_FOOTER_SLOTS)[number]

/** The slots' names in the dialog and in messages. */
export const HEADER_FOOTER_SLOT_LABELS: Readonly<Record<PdfHeaderFooterSlot, string>> =
  Object.freeze({
    headerLeft: 'Header left',
    headerCenter: 'Header center',
    headerRight: 'Header right',
    footerLeft: 'Footer left',
    footerCenter: 'Footer center',
    footerRight: 'Footer right',
  })

export const PDF_FIELDS = [
  'page-number',
  'page-count',
  'page-label',
  'document-name',
  'date',
  'author',
  'bates',
] as const
export type PdfField = (typeof PDF_FIELDS)[number]

export const PDF_DATE_FORMATS = ['iso', 'short', 'long'] as const
export type PdfDateFormat = (typeof PDF_DATE_FORMATS)[number]
export const PDF_DATE_SOURCES = ['export', 'fixed'] as const
export type PdfDateSource = (typeof PDF_DATE_SOURCES)[number]

export interface PdfFieldFormat {
  /** A date's format; default `short`. */
  date?: PdfDateFormat
  /** Where a date comes from; default `export` (the export instant, today in the viewer). */
  dateSource?: PdfDateSource
}

export type PdfFieldRun =
  | { kind: 'literal'; text: string }
  | { kind: 'field'; field: PdfField; format?: PdfFieldFormat }

/** A slot's text: literal runs (which may hold `\n`) and field runs. */
export type PdfFieldText = PdfFieldRun[]

/** Which pages a setup applies to: the page picker's choices without This page. */
export type PdfHeaderFooterPages =
  | { kind: 'all' }
  | { kind: 'selected' }
  | { kind: 'range'; text: string }

export const PDF_HEADER_FOOTER_PARITIES = ['all', 'odd', 'even'] as const
export type PdfHeaderFooterParity = (typeof PDF_HEADER_FOOTER_PARITIES)[number]

export interface PdfHeaderFooterFont {
  family: PdfFontFamily
  sizePt: number
  /** `#rrggbb`, lowercase. */
  color: string
  bold: boolean
}

export interface PdfHeaderFooterMargins {
  top: number
  bottom: number
  left: number
  right: number
}

export interface PdfBatesNumbering {
  prefix: string
  start: number
  /** Zero-padded to this many digits (1 to 12). */
  digits: number
  suffix: string
}

export interface PdfHeaderFooter {
  id: string
  /** Unique in the document. */
  name: string
  /** Off keeps the setup without drawing or exporting it. */
  enabled: boolean
  pages: PdfHeaderFooterPages
  /** Only for `selected`: the page ids it resolved to (ids no longer in the document match none). */
  pageIds?: string[]
  skipFirst: boolean
  parity: PdfHeaderFooterParity
  slots: Record<PdfHeaderFooterSlot, PdfFieldText>
  font: PdfHeaderFooterFont
  marginsMm: PdfHeaderFooterMargins
  /** The numbering a Bates field writes. */
  bates?: PdfBatesNumbering
  /** `YYYY-MM-DD`: the date of a Date field set to Fixed date. */
  fixedDate?: string
}

export const HEADER_FOOTER_LIMITS = Object.freeze({
  /** Characters of a slot (literal text and each field's name count). */
  slotChars: 500,
  /** Lines of a slot. */
  slotLines: 3,
  minSizePt: 4,
  maxSizePt: 72,
  minDigits: 1,
  maxDigits: 12,
  nameChars: 100,
  /** How strongly the viewer and thumbnails dim headers and footers. */
  viewerOpacity: 0.7,
})

/** The default margins: half an inch (12.7 mm) on every side. */
export const DEFAULT_HEADER_FOOTER_MARGIN_MM = 12.7

export const emptySlots = (): Record<PdfHeaderFooterSlot, PdfFieldText> => ({
  headerLeft: [],
  headerCenter: [],
  headerRight: [],
  footerLeft: [],
  footerCenter: [],
  footerRight: [],
})

/** A new setup: every page, empty slots, Inter 9 pt black, half-inch margins. */
export function createHeaderFooter(id: string, name: string): PdfHeaderFooter {
  const m = DEFAULT_HEADER_FOOTER_MARGIN_MM
  return {
    id,
    name,
    enabled: true,
    pages: { kind: 'all' },
    skipFirst: false,
    parity: 'all',
    slots: emptySlots(),
    font: { family: 'inter', sizePt: 9, color: '#000000', bold: false },
    marginsMm: { top: m, bottom: m, left: m, right: m },
  }
}

/** The default Bates numbering when a Bates field is inserted. */
export const DEFAULT_BATES: Readonly<PdfBatesNumbering> = Object.freeze({
  prefix: '',
  start: 1,
  digits: 6,
  suffix: '',
})

// ── Fields ───────────────────────────────────────────────────────────────────────────────────

/** A field's name in the dialog (its chip). */
export const FIELD_LABELS: Readonly<Record<PdfField, string>> = Object.freeze({
  'page-number': 'Page number',
  'page-count': 'Page count',
  'page-label': 'Page label',
  'document-name': 'Document name',
  date: 'Date',
  author: 'Author',
  bates: 'Bates number',
})

/** What a field resolves against on one page. */
export interface PdfFieldContext {
  /** The page's place in the document, from 0. */
  pageIndex: number
  pageCount: number
  pageLabel: string
  documentName: string
  author: string
  /** The export instant (the viewer's: now). */
  now: Date
  fixedDate?: string
  /** The page's place among the setup's pages, from 0 (Bates). */
  batesIndex: number
  bates?: PdfBatesNumbering
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

/** A calendar date in a format: ISO `2026-10-12`, short `10/12/2026`, long `October 12, 2026`. */
export function formatFieldDate(
  date: { year: number; month: number; day: number },
  format: PdfDateFormat = 'short',
): string {
  const { year, month, day } = date
  if (format === 'iso')
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  if (format === 'long') return `${MONTHS[month - 1]} ${day}, ${year}`
  return `${month}/${day}/${year}`
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

/** A `YYYY-MM-DD` date's parts, or null when it is not a real date. */
export function parseIsoDate(text: string): { year: number; month: number; day: number } | null {
  const match = ISO_DATE.exec(text)
  if (!match) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const check = new Date(Date.UTC(year, month - 1, day))
  return check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
    ? { year, month, day }
    : null
}

/** A Bates number: prefix, the number zero-padded to `digits`, suffix. */
export const batesNumber = (bates: PdfBatesNumbering, index: number): string =>
  `${bates.prefix}${String(bates.start + index).padStart(bates.digits, '0')}${bates.suffix}`

/** One field's text on a page. */
export function resolveField(
  run: Extract<PdfFieldRun, { kind: 'field' }>,
  context: PdfFieldContext,
): string {
  switch (run.field) {
    case 'page-number':
      return String(context.pageIndex + 1)
    case 'page-count':
      return String(context.pageCount)
    case 'page-label':
      return context.pageLabel
    case 'document-name':
      return context.documentName
    case 'author':
      return context.author
    case 'bates':
      return batesNumber(context.bates ?? DEFAULT_BATES, context.batesIndex)
    case 'date': {
      const fixed =
        run.format?.dateSource === 'fixed' && context.fixedDate
          ? parseIsoDate(context.fixedDate)
          : null
      const now = context.now
      const date = fixed ?? {
        year: now.getFullYear(),
        month: now.getMonth() + 1,
        day: now.getDate(),
      }
      return formatFieldDate(date, run.format?.date)
    }
  }
}

/** A slot's text on a page: literals as typed, fields resolved. */
export const resolveFieldText = (text: readonly PdfFieldRun[], context: PdfFieldContext): string =>
  text.map((run) => (run.kind === 'literal' ? run.text : resolveField(run, context))).join('')

/** The slot as typed, a field as `[Page number]` (lists, previews). */
export const fieldTextPreview = (text: readonly PdfFieldRun[]): string =>
  text.map((run) => (run.kind === 'literal' ? run.text : `[${FIELD_LABELS[run.field]}]`)).join('')

/** Whether any slot holds `field`. */
export const setupUsesField = (setup: Pick<PdfHeaderFooter, 'slots'>, field: PdfField): boolean =>
  PDF_HEADER_FOOTER_SLOTS.some((slot) =>
    setup.slots[slot].some((run) => run.kind === 'field' && run.field === field),
  )

/** Whether a slot has anything to draw. */
export const slotHasContent = (text: readonly PdfFieldRun[]): boolean =>
  text.some((run) => run.kind === 'field' || run.text.trim().length > 0)

// ── Pages ────────────────────────────────────────────────────────────────────────────────────

/**
 * The ids of the pages a setup applies to, in document order: its pages (All, the saved
 * selection, or the typed range; a range that no longer reads names none), less the first of them
 * with Skip first page, then the odd or even page numbers.
 */
export function headerFooterPageIds(
  document: Pick<PdfDocument, 'pages'>,
  setup: Pick<PdfHeaderFooter, 'pages' | 'pageIds' | 'skipFirst' | 'parity'>,
): string[] {
  const pages = document.pages
  let indexes: number[]
  if (setup.pages.kind === 'all') indexes = pages.map((_, index) => index)
  else if (setup.pages.kind === 'selected') {
    const chosen = new Set(setup.pageIds ?? [])
    indexes = pages.flatMap((page, index) => (chosen.has(page.id) ? [index] : []))
  } else {
    const parsed = parsePageTargetRange(setup.pages.text, pages)
    indexes = parsed.ok ? parsed.indexes : []
  }
  if (setup.skipFirst) indexes = indexes.slice(1)
  if (setup.parity !== 'all') {
    const remainder = setup.parity === 'odd' ? 0 : 1
    indexes = indexes.filter((index) => index % 2 === remainder)
  }
  return indexes.map((index) => pages[index].id)
}

// ── Layout ───────────────────────────────────────────────────────────────────────────────────

/** One slot laid out on one page. */
export interface HeaderFooterSlotLayout {
  slot: PdfHeaderFooterSlot
  /** The resolved text, `\n` between lines. */
  text: string
  /** The slot's text box on the page (unrotated page mm, turned with the page's display). */
  box: PdfMarkupBox
  font: PdfMarkupFont
  /** Each line's baseline start (its left end) on the page, and its width. */
  lines: { text: string; start: Point2; widthMm: number }[]
  /** The text's extent across the displayed page, mm from its left edge. */
  across: { minX: number; maxX: number }
}

export interface HeaderFooterLayout {
  setupId: string
  pageId: string
  slots: HeaderFooterSlotLayout[]
  /** Slots whose text overlaps its neighbor's on the same row (each pair once, left first). */
  overlaps: { slot: PdfHeaderFooterSlot; neighbor: PdfHeaderFooterSlot }[]
}

/** What the layout reads besides the document, the setup and the page. */
export interface HeaderFooterLayoutOptions {
  /** The author field's text; default empty. */
  author?: string
}

const ALIGN_OF: Readonly<Record<PdfHeaderFooterSlot, PdfTextAlign>> = Object.freeze({
  headerLeft: 'left',
  headerCenter: 'center',
  headerRight: 'right',
  footerLeft: 'left',
  footerCenter: 'center',
  footerRight: 'right',
})

const isHeader = (slot: PdfHeaderFooterSlot) => slot.startsWith('header')

/** The whole-text font of a setup's slots. */
export const headerFooterFont = (
  font: PdfHeaderFooterFont,
  align: PdfTextAlign = 'left',
): PdfMarkupFont => ({
  family: font.family,
  sizePt: font.sizePt,
  bold: font.bold,
  italic: false,
  underline: false,
  strike: false,
  color: font.color,
  align,
  lineSpacing: DEFAULT_TEXT_LINE_SPACING,
})

const paragraphsOf = (text: string): PdfParagraph[] =>
  text
    .split('\n')
    .slice(0, HEADER_FOOTER_LIMITS.slotLines)
    .map((line) => ({ runs: line ? [{ text: line }] : [] }))

/**
 * The setup's slots on `page`, or null when the setup is off or does not apply to the page.
 * `now` is the export instant (frozen once per export) or the viewer's now.
 */
export function headerFooterLayout(
  document: Pick<PdfDocument, 'pages' | 'name'>,
  setup: PdfHeaderFooter,
  page: PdfPage,
  now: Date,
  options: HeaderFooterLayoutOptions = {},
): HeaderFooterLayout | null {
  if (!setup.enabled) return null
  const applied = headerFooterPageIds(document, setup)
  const batesIndex = applied.indexOf(page.id)
  if (batesIndex < 0) return null
  const context: PdfFieldContext = {
    pageIndex: document.pages.findIndex((candidate) => candidate.id === page.id),
    pageCount: document.pages.length,
    pageLabel: page.label,
    documentName: document.name,
    author: options.author ?? '',
    now,
    batesIndex,
    ...(setup.fixedDate ? { fixedDate: setup.fixedDate } : {}),
    ...(setup.bates ? { bates: setup.bates } : {}),
  }
  const size = { widthMm: page.widthMm, heightMm: page.heightMm }
  const shown = shownSizeMm(size, page.rotation)
  const margins = setup.marginsMm
  const widthMm = Math.max(1, shown.widthMm - margins.left - margins.right)
  const slots: HeaderFooterSlotLayout[] = []
  for (const slot of PDF_HEADER_FOOTER_SLOTS) {
    const runs = setup.slots[slot]
    if (!slotHasContent(runs)) continue
    const text = paragraphsOf(resolveFieldText(runs, context))
      .map((p) => p.runs[0]?.text ?? '')
      .join('\n')
    const font = headerFooterFont(setup.font, ALIGN_OF[slot])
    const frame = {
      content: { paragraphs: paragraphsOf(text) },
      fit: 'grow' as const,
      verticalAlign: 'top' as const,
      paddingMm: 0,
    }
    // Lay out once at the slot's width to learn its height; the box then sits on its margin.
    const probe = boxRichTextPlacement(
      { ...frame, box: { center: { x: 0, y: 0 }, widthMm, heightMm: 1, rotationDeg: 0 } },
      font,
    ).layout
    const heightMm = probe.fitHeightMm
    // Displayed frame: origin top-left, y down (`shownMmToPageMm`).
    const centerShown = {
      x: margins.left + widthMm / 2,
      y: isHeader(slot)
        ? margins.top + heightMm / 2
        : shown.heightMm - margins.bottom - heightMm / 2,
    }
    const box: PdfMarkupBox = {
      center: shownMmToPageMm(size, page.rotation, centerShown),
      widthMm,
      heightMm,
      rotationDeg: page.rotation,
    }
    const placement = boxRichTextPlacement({ ...frame, box }, font)
    const lines = placement.layout.lines.map((line, index) => ({
      text: text.split('\n')[line.paragraph] ?? '',
      start: richTextToPage(placement, { x: line.x, y: line.baselineY }),
      widthMm: line.widthMm,
      index,
    }))
    const xs = placement.layout.lines.filter((line) => line.widthMm > 0)
    const across = xs.length
      ? {
          minX: margins.left + Math.min(...xs.map((line) => line.x)),
          maxX: margins.left + Math.max(...xs.map((line) => line.x + line.widthMm)),
        }
      : { minX: margins.left, maxX: margins.left }
    slots.push({
      slot,
      text,
      box,
      font,
      lines: lines.map(({ text: lineText, start, widthMm: w }) => ({
        text: lineText,
        start,
        widthMm: w,
      })),
      across,
    })
  }
  const overlaps: HeaderFooterLayout['overlaps'] = []
  for (const row of [PDF_HEADER_FOOTER_SLOTS.slice(0, 3), PDF_HEADER_FOOTER_SLOTS.slice(3)]) {
    const laid = row
      .map((slot) => slots.find((item) => item.slot === slot))
      .filter(
        (item): item is HeaderFooterSlotLayout => !!item && item.across.maxX > item.across.minX,
      )
    for (let i = 0; i < laid.length; i++)
      for (let j = i + 1; j < laid.length; j++)
        if (laid[i].across.maxX > laid[j].across.minX && laid[j].across.maxX > laid[i].across.minX)
          overlaps.push({ slot: laid[i].slot, neighbor: laid[j].slot })
  }
  return { setupId: setup.id, pageId: page.id, slots, overlaps }
}

/** The id of the text box a slot draws as (never a markup of the document). */
export const headerFooterMarkupId = (setupId: string, pageId: string, slot: PdfHeaderFooterSlot) =>
  `header-footer:${setupId}:${pageId}:${slot}`

const EPOCH = '1970-01-01T00:00:00.000Z'

/**
 * The text boxes the enabled setups draw on `page`, in setup order (the viewer and thumbnails at
 * `opacity` 0.7, export at 1). They are never in the document: not listed, picked or snapped to.
 */
export function headerFooterMarkups(
  document: Pick<PdfDocument, 'pages' | 'name' | 'records'>,
  page: PdfPage,
  now: Date,
  options: HeaderFooterLayoutOptions & { opacity?: number } = {},
): PdfMarkupOfKind<'text-box'>[] {
  const out: PdfMarkupOfKind<'text-box'>[] = []
  for (const setup of document.records.headerFooters ?? []) {
    const layout = headerFooterLayout(document, setup, page, now, options)
    if (!layout) continue
    for (const slot of layout.slots)
      out.push({
        id: headerFooterMarkupId(setup.id, page.id, slot.slot),
        pageId: page.id,
        kind: 'text-box',
        geometry: {
          box: slot.box,
          content: { paragraphs: paragraphsOf(slot.text) },
          fit: 'grow',
          verticalAlign: 'top',
          paddingMm: 0,
          leaders: [],
        },
        subject: setup.name,
        author: '',
        statusId: DEFAULT_MARKUP_STATUS_ID,
        layerId: DEFAULT_MARKUP_LAYER_ID,
        comments: [],
        createdAt: EPOCH,
        modifiedAt: EPOCH,
        locked: true,
        style: {
          strokeColor: null,
          fillColor: null,
          ...oneOpacity(options.opacity ?? 1),
          lineWidthMm: 0,
          linePattern: 'solid',
          font: slot.font,
        },
      })
  }
  return out
}

/**
 * The first page of `pageIds` where `slot` overlaps a neighbor: "Overlaps the center text on
 * page 3." (the dialog's warning), or null.
 */
export function slotOverlapWarning(
  document: Pick<PdfDocument, 'pages' | 'name'>,
  setup: PdfHeaderFooter,
  slot: PdfHeaderFooterSlot,
  options: HeaderFooterLayoutOptions & { now?: Date; limit?: number } = {},
): string | null {
  const now = options.now ?? new Date()
  const ids = headerFooterPageIds(document, setup).slice(0, options.limit ?? 500)
  const byId = new Map(document.pages.map((page, index) => [page.id, { page, index }]))
  for (const id of ids) {
    const entry = byId.get(id)
    if (!entry) continue
    const layout = headerFooterLayout(
      document,
      { ...setup, enabled: true },
      entry.page,
      now,
      options,
    )
    const hit = layout?.overlaps.find((pair) => pair.slot === slot || pair.neighbor === slot)
    if (!hit) continue
    const other = hit.slot === slot ? hit.neighbor : hit.slot
    const position = other.endsWith('Left') ? 'left' : other.endsWith('Center') ? 'center' : 'right'
    return `Overlaps the ${position} text on page ${entry.index + 1}.`
  }
  return null
}

// ── Validation ───────────────────────────────────────────────────────────────────────────────

const SETUP_KEYS = keysOf<PdfHeaderFooter>()([
  'id',
  'name',
  'enabled',
  'pages',
  'pageIds',
  'skipFirst',
  'parity',
  'slots',
  'font',
  'marginsMm',
  'bates',
  'fixedDate',
])

/** A slot's length: literal characters, and each field's name. */
export const fieldTextLength = (text: readonly PdfFieldRun[]): number =>
  text.reduce(
    (sum, run) => sum + (run.kind === 'literal' ? run.text.length : FIELD_LABELS[run.field].length),
    0,
  )

function fieldTextErrors(text: unknown, where: string): string[] {
  if (!Array.isArray(text)) return [`${where} needs its text.`]
  const errors: string[] = []
  let lines = 1
  for (const run of text) {
    if (!isPlainObject(run)) {
      errors.push(`${where} has a run that is not an object.`)
      continue
    }
    if (run.kind === 'literal') {
      if (
        typeof run.text !== 'string' ||
        Object.keys(run).some((k) => k !== 'kind' && k !== 'text')
      )
        errors.push(`${where} has an invalid text run.`)
      else lines += (run.text.match(/\n/g) ?? []).length
    } else if (run.kind === 'field') {
      if (!isOneOf(PDF_FIELDS, run.field)) errors.push(`${where} has an unknown field.`)
      if (Object.keys(run).some((k) => k !== 'kind' && k !== 'field' && k !== 'format'))
        errors.push(`${where} has a field run with an unsupported key.`)
      if (run.format !== undefined) {
        const format = run.format
        if (
          !isPlainObject(format) ||
          (format.date !== undefined && !isOneOf(PDF_DATE_FORMATS, format.date)) ||
          (format.dateSource !== undefined && !isOneOf(PDF_DATE_SOURCES, format.dateSource)) ||
          Object.keys(format).some((k) => k !== 'date' && k !== 'dateSource')
        )
          errors.push(`${where} has an invalid field format.`)
      }
    } else errors.push(`${where} has a run of an unknown kind.`)
  }
  if (!errors.length) {
    if (fieldTextLength(text as PdfFieldRun[]) > HEADER_FOOTER_LIMITS.slotChars)
      errors.push(`${where} is longer than ${HEADER_FOOTER_LIMITS.slotChars} characters.`)
    if (lines > HEADER_FOOTER_LIMITS.slotLines)
      errors.push(`${where} has more than ${HEADER_FOOTER_LIMITS.slotLines} lines.`)
  }
  return errors
}

/** The largest margin the document's pages allow: half the smallest page side, mm. */
export const maxHeaderFooterMarginMm = (pages: readonly Pick<PdfPage, 'widthMm' | 'heightMm'>[]) =>
  pages.length ? Math.min(...pages.map((page) => Math.min(page.widthMm, page.heightMm))) / 2 : 0

/** The errors of `records.headerFooters`; `pages` bound the margins. */
export function headerFooterListErrors(
  list: unknown,
  pages: readonly Pick<PdfPage, 'widthMm' | 'heightMm'>[],
): string[] {
  if (!Array.isArray(list)) return ['A PDF document needs its header and footer list.']
  const errors: string[] = []
  const ids = new Set<string>()
  const names = new Set<string>()
  const maxMargin = maxHeaderFooterMarginMm(pages)
  for (const setup of list) {
    if (!isPlainObject(setup)) {
      errors.push('A header and footer setup must be an object.')
      continue
    }
    const where = `Header and footer "${typeof setup.name === 'string' ? setup.name : '?'}"`
    for (const key of Object.keys(setup))
      if (!SETUP_KEYS.includes(key as never))
        errors.push(`${where} has an unsupported field "${key}".`)
    if (!isSafeId(setup.id)) errors.push(`${where} needs an id.`)
    else if (ids.has(setup.id)) errors.push(`${where} repeats an id.`)
    else ids.add(setup.id)
    if (typeof setup.name !== 'string' || !setup.name.trim())
      errors.push('A header and footer setup needs a name.')
    else if (setup.name.length > HEADER_FOOTER_LIMITS.nameChars)
      errors.push(`${where} has a name longer than ${HEADER_FOOTER_LIMITS.nameChars} characters.`)
    else {
      const key = setup.name.trim().toLowerCase()
      if (names.has(key)) errors.push(`${where}: another setup has this name.`)
      names.add(key)
    }
    if (typeof setup.enabled !== 'boolean') errors.push(`${where} needs its on/off switch.`)
    if (typeof setup.skipFirst !== 'boolean') errors.push(`${where} needs Skip first page.`)
    if (!isOneOf(PDF_HEADER_FOOTER_PARITIES, setup.parity)) errors.push(`${where} needs Odd/Even.`)
    const pagesValue = setup.pages
    if (
      !isPlainObject(pagesValue) ||
      !(
        (pagesValue.kind === 'all' && Object.keys(pagesValue).length === 1) ||
        (pagesValue.kind === 'selected' && Object.keys(pagesValue).length === 1) ||
        (pagesValue.kind === 'range' &&
          typeof pagesValue.text === 'string' &&
          Object.keys(pagesValue).length === 2)
      )
    )
      errors.push(`${where} needs its pages (All, Selected or a range).`)
    if (isPlainObject(pagesValue) && pagesValue.kind === 'selected') {
      if (!Array.isArray(setup.pageIds) || !setup.pageIds.every((id) => typeof id === 'string'))
        errors.push(`${where} needs the ids of its selected pages.`)
    } else if (setup.pageIds !== undefined)
      errors.push(`${where} saves page ids only for selected pages.`)
    if (!isPlainObject(setup.slots)) errors.push(`${where} needs its slots.`)
    else {
      for (const key of Object.keys(setup.slots))
        if (!isOneOf(PDF_HEADER_FOOTER_SLOTS, key))
          errors.push(`${where} has an unknown slot "${key}".`)
      for (const slot of PDF_HEADER_FOOTER_SLOTS)
        errors.push(
          ...fieldTextErrors(setup.slots[slot], `${where}, ${HEADER_FOOTER_SLOT_LABELS[slot]},`),
        )
    }
    const font = setup.font
    if (
      !isPlainObject(font) ||
      !isOneOf(PDF_FONT_FAMILIES, font.family) ||
      !isFiniteNumber(font.sizePt) ||
      !isMarkupColor(font.color) ||
      typeof font.bold !== 'boolean' ||
      Object.keys(font).some((k) => !['family', 'sizePt', 'color', 'bold'].includes(k))
    )
      errors.push(`${where} needs its font (family, size, color, bold).`)
    else if (
      font.sizePt < HEADER_FOOTER_LIMITS.minSizePt ||
      font.sizePt > HEADER_FOOTER_LIMITS.maxSizePt
    )
      errors.push(
        `${where}: the size runs from ${HEADER_FOOTER_LIMITS.minSizePt} to ${HEADER_FOOTER_LIMITS.maxSizePt} pt.`,
      )
    const margins = setup.marginsMm
    const sides = ['top', 'bottom', 'left', 'right'] as const
    if (
      !isPlainObject(margins) ||
      !sides.every((side) => isFiniteNumber(margins[side])) ||
      Object.keys(margins).some((k) => !sides.includes(k as never))
    )
      errors.push(`${where} needs its four margins.`)
    else if (
      sides.some(
        (side) => (margins[side] as number) < 0 || (margins[side] as number) > maxMargin + 1e-9,
      )
    )
      errors.push(`${where}: margins run from 0 to half the smallest page side.`)
    if (setup.bates !== undefined) {
      const bates = setup.bates
      if (
        !isPlainObject(bates) ||
        typeof bates.prefix !== 'string' ||
        typeof bates.suffix !== 'string' ||
        !Number.isSafeInteger(bates.start) ||
        (bates.start as number) < 0 ||
        !Number.isSafeInteger(bates.digits) ||
        Object.keys(bates).some((k) => !['prefix', 'start', 'digits', 'suffix'].includes(k))
      )
        errors.push(`${where} has invalid Bates numbering.`)
      else if (
        (bates.digits as number) < HEADER_FOOTER_LIMITS.minDigits ||
        (bates.digits as number) > HEADER_FOOTER_LIMITS.maxDigits
      )
        errors.push(
          `${where}: Bates digits run from ${HEADER_FOOTER_LIMITS.minDigits} to ${HEADER_FOOTER_LIMITS.maxDigits}.`,
        )
      else if ((bates.prefix as string).length > 50 || (bates.suffix as string).length > 50)
        errors.push(`${where}: the Bates prefix and suffix are at most 50 characters.`)
    }
    if (
      setup.fixedDate !== undefined &&
      (typeof setup.fixedDate !== 'string' || !parseIsoDate(setup.fixedDate))
    )
      errors.push(`${where} has a fixed date that is not a date (YYYY-MM-DD).`)
  }
  return errors
}
