/**
 * The passes of the drawing index: their names, order and versions, the shapes of the entries they
 * keep in the derived store (`src/persistence/drawing-index-store.ts`), stable entry ids, and the
 * small readings the index adds to the readers' (discipline, view kind and level, tags, callouts).
 * Pure.
 *
 * An entry is one page's reading of one pass. Everything in it is of the file (the page's text
 * and linework), never of a document (its calibrations, page ids or order): page ids and numbers
 * are added again when an entry is read. A pass's version is bumped deliberately when what it
 * computes changes; entries of an older version read as stale and are computed again.
 */
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import type { PageLinework } from '../../integrations/pdf/linework'
import {
  type SetDiscipline,
  sheetNumberDiscipline,
  udsDisciplineOf,
} from '../../persistence/set-disciplines'
import { sheetFileOfDocument } from '../../persistence/sheet-file-ref'
import { cleanText } from '../drawing/frame'
import { foldMark } from '../drawing/schedule'
import { readSpotElevations } from '../drawing/spot-elevations'
import { readTagObjects, TAG_SEARCH } from '../drawing/tag-objects'
import { DEFAULT_MARK_PATTERN, markPattern, type TagStack, tagStackOf } from '../drawing/marks'
import type { DrawingTable } from '../drawing/table'
import type { TextSpanBox } from '../drawing/text-span-box'
import { textPhrases } from '../drawing/text-phrases'
import { type SheetIndex, type SheetRead, type TitleBlockLayout } from '../drawing/title-block'
import type { DrawingView } from '../drawing/views'

/** The cheap passes, in the order a page runs them (D2: indexed in the background on open). */
export const INDEX_PASSES = [
  'sheet',
  'views',
  'grids',
  'levels',
  'tables',
  'tags',
  'callouts',
] as const

/**
 * The expensive passes, run only when asked: filled shapes with the tags they carry, spot
 * elevations with slab steps, and slab regions and openings from callouts (`./regions-pass.ts`).
 * All read the page's painted paths.
 */
export const REQUEST_PASSES = ['shapes', 'spots', 'regions'] as const

/**
 * Whether a sheet's pages run the `spots` pass with their `levels` without being asked (RY11): a
 * structural plan (a framing or foundation plan by its title, or a plan on a structural sheet), so
 * its slab's spot elevations give its level an elevation. Only those sheets: the pass reads the
 * painted paths, which a set's other sheets need not.
 */
export function spotsByDefault(
  sheet: Pick<SheetRead, 'sheetNumber' | 'title'> | null | undefined,
): boolean {
  const title = sheet?.title?.text ?? null
  const kind = viewKindOf(title)
  const type = planTypeOf(title, kind)
  if (type === 'framing' || type === 'foundation') return true
  return (
    kind === 'plan' && type !== 'key' && setDisciplineOf(sheet?.sheetNumber?.text) === 'structural'
  )
}

/** Every pass: the cheap ones in order, then the ones run on request. */
export const ALL_PASSES = [...INDEX_PASSES, ...REQUEST_PASSES] as const

/**
 * The passes stored for project sheet files only, never run by the analysis (project sheets review
 * "Jump and project search"): `text`, each page's words with their boxes (`./text-pass.ts`),
 * written at intake from the text intake reads, by the background queue for sheet files taken in
 * before it (`QUEUED_PASSES`), and by a project search that read a page through its file. Not an
 * `INDEX_PASSES` pass: a library PDF's search reads its open reader, so Analyze does not store its
 * text, and the index's completeness (Indexed, `get_index_status`) does not wait for it.
 */
export const STORED_PASSES = ['text', 'ocr'] as const

export type IndexPass = (typeof ALL_PASSES)[number] | (typeof STORED_PASSES)[number]

/** The version of each pass; bump one when its reading changes, so its entries go stale. */
export const PASS_VERSIONS: Readonly<Record<IndexPass, number>> = Object.freeze({
  // 2 (RY14): the title block's issue line ("ISSUE 1 10/20/26 100% DD").
  // 3 (garbled hyphens): control characters in the page's text read as hyphens or spaces, in every
  // pass that reads text; a scale whose hyphen is mapped to a digit (`1'80"`) reads as `1'-0"`.
  sheet: 3,
  // 2: a title's bubble with the detail number over the sheet number ("1" over "A405") gives the
  // detail number. 3: boxes leave out lines across another title of the row, under the title, on
  // the page's edge or into the title block, take the drawing reaching back past its title, and are
  // not bounded by an underline under the title's text alone. 4 (room detection): a title of the
  // usual text size counts when it has both its bubble's number and a scale under it (TOWER1 garage
  // plans). 5: the page content only, no annotation appearances (PDFium reader plan). 6: a title's
  // underline shorter than its drawing no longer bounds the view. 7 (rooms overhaul): an area in a
  // room ("615 SF") is no view title. 8 (garbled hyphens): as `sheet` 3; a title underline over
  // half the page wide is no sheet border, so the scale under it is read.
  views: 8,
  // 2: gridlines and families in order, numbers then letters, each family by position. 3: the page
  // content only, no annotation appearances (PDFium reader plan). 4: read again in the views'
  // boxes: entries of 3 can hold the boxes of views since re-read with a new title block (`sheet`
  // 2), which left their views without grids, so unaligned. 5, 6: read again in the views' boxes
  // (`views` 6, then 7). 7: as `sheet` 3, read again in the views' boxes (`views` 8).
  grids: 7,
  // 2: the elevation prefixes T.O.S., TOS=, T/SLAB, FFL, SSL and RL. 3: the page content only, no
  // annotation appearances (PDFium reader plan). 4: no levels from a note's sentence ("SLAB STEPS
  // DOWN +4' MIN.", "+4 FEET"). 5 (RY11): a level table's row only under a LEVEL or ELEV header;
  // else a level word's row a tag. 6: as `sheet` 3, read again in the views' boxes and scales
  // (`views` 8).
  levels: 6,
  // 2: a table's title read above its frame too (its entry id names the title). 3: tables of turned
  // text read in their text's frame; schedules without rules found under their titles. 4: the page
  // content only, no annotation appearances (PDFium reader plan). 5: as `sheet` 3.
  tables: 5,
  // 2: weak tags (short words with a digit: door and room numbers) beside the marks. 3: grid bubble
  // labels, sheet numbers and level names left out (`TagExclusions`). 4 (RY7): a footing tag
  // stacked over its top of footing elevation (and under its column type) keeps both (`TagStack`).
  // 5: as `sheet` 3.
  tags: 5,
  // 2: any whole word naming a sheet number exactly is a callout (Q1), matched against the set's
  // sheet numbers and the page labels of pages without one (LK3, LK4), with the reference's own box
  // (LK5) and the documents it resolved to. 3: a section or callout bubble (a detail number stacked
  // over or under a sheet number alone) read as one callout with its detail, its hotspot over both
  // lines. 4: a sheet number with a space between its letters and digits ("SEE SHEET A 223", a
  // bubble's "A 400") names the sheet (A223, A400). 5: the raw pass: the page's candidate lines
  // (`CalloutCandidates`, of the page alone), resolved against the set's sheets when read
  // (`resolveCallouts`). 6: spec section numbers ("SEE SPEC 09 21 16", "092116") with their boxes,
  // resolved against the register's spec sections only. 7: as `sheet` 3.
  callouts: 7,
  // 2: sizes at the view's scale, weak tags' symbols, shapes like the tagged ones by form as well
  // as fill, near-white fills as masks. 3: a shape's turn as its long side's direction, 0° to 180°.
  // 4: the page content only, no annotation appearances (PDFium reader plan). 5: as `sheet` 3 (the
  // tags they carry), sizes at the scales of `views` 8.
  shapes: 5,
  // 2: the new elevation prefixes, and metres written to the millimetre (`+12.500`). 3: a slab
  // step's least length at the view's scale. 4: the page content only, no annotation appearances
  // (PDFium reader plan). 5: no spots from a note's sentence ("SLAB STEPS DOWN +4' MIN.", "+4
  // FEET"). 6: as `sheet` 3, at the scales of `views` 8.
  spots: 6,
  // 1: region callouts with their candidates, X'd openings. 2 (region detection stage 1): match
  // lines as edges and their continuations, halftone strokes no edges, looser callouts, a growing
  // window. 3: traced outlines straightened along a drawn edge (no zigzag of cells on a diagonal).
  // 4: edge classes (label frames, hatch patches, floating and repeated symbols, heavy dashed floor
  // plates, page-relative widths), extensions before strict chords. 5: slab steps as edges of their
  // own kind, thickness passed across steps. 6: dimension lines read past the white mask behind
  // their text, heavy slanted ticks taken with them, and a line of the structure weight only when
  // its length checks at the scale; dashes drawn twice still leave a dashed line (`lineCover`), no
  // stop ends inside a match line. 7: swing doors (class `door`, their jamb lines drawn as edges
  // before any chord), furniture-sized closed clusters on pages with doors as symbols, symbol
  // kinds. 8 (100 Main A2.04): hatch fields of any size and wall ticks as hatch, fixture-sized
  // closed clusters as marks, strokes at the structure weight never arrow shafts, heavy wall faces
  // with door gaps solid on pages with doors, a leaf's rectangle drawn as separate strokes the
  // door's. 9: the page content only, no annotation appearances (PDFium reader plan). 10 (RY9,
  // RY10): text in the page's tables is no callout; a thickness not first sits right at SLAB or
  // MAT; slab type tags (ST1, MAT 1) with their slab schedule rows' thicknesses. 11: as `sheet` 3,
  // at the scales of `views` 8.
  regions: 11,
  // 1: the page's search text, its runs' spans and baselines (`TextEntry`). 2: as `sheet` 3 (one
  // character for one character, so spans are unchanged).
  text: 2,
  // 1: local PaddleOCR ONNX runs cached per file SHA-256 and page (`OcrEntry`).
  ocr: 1,
})

// ── Entry values ─────────────────────────────────────────────────────────────────────────────

/** A page's sheet reading without its page id and number (the document's, added when read). */
export type StoredSheetRead = Omit<SheetRead, 'pageId' | 'number'>

/**
 * `sheet`: the page's sheet reading and the title block of its size. The sheet index is read over
 * every page of a document (the title block is the text repeated on most pages), so the entry is
 * current only for the same pages in the same order: `context` (`sheetContext`).
 */
export interface SheetEntry {
  context: string
  sheet: StoredSheetRead
  layout: TitleBlockLayout | null
}

/** `views`: the page's views, found with its sheet's title block, title and scale (`basis`). */
export interface ViewsEntry {
  basis: string
  views: DrawingView[]
}

/** `tables`: the page's ruled tables outside the title block (`basis`), with their entry ids. */
export interface TablesEntry {
  basis: string
  tables: DrawingTable[]
  ids: string[]
}

/**
 * `grids` and `levels`: the readings of areas of the page (a view, the whole page), by the area,
 * scale and options they were read with (`areaVariant`), so a reader asking the same finds it.
 */
export interface AreaEntry<R> {
  variants: Record<string, R>
}

/** At most this many areas are kept per page and pass (the oldest go first). */
export const MAX_AREA_VARIANTS = 24

/** Whether a reading's area is a view's box (they round-trip through points: within 0.5 mm). */
export const sameArea = (area: PdfBox | null, box: PdfBox) =>
  !!area &&
  Math.abs(area.minX - box.minX) < 0.5 &&
  Math.abs(area.minY - box.minY) < 0.5 &&
  Math.abs(area.maxX - box.maxX) < 0.5 &&
  Math.abs(area.maxY - box.maxY) < 0.5

/**
 * Whether an area entry's variants (`areaVariant`) hold a reading in each view's box: re-read views
 * can have moved, and a reading in an old box answers no view (`sameArea`). A view with no size is
 * never read (`sheetFileAreas`).
 */
export function areasCoverViews(
  variants: Readonly<Record<string, unknown>> | undefined,
  views: readonly Pick<DrawingView, 'boxMm'>[],
): boolean {
  const areas = Object.keys(variants ?? {}).flatMap((variant) => {
    try {
      const parsed: unknown = JSON.parse(variant)
      return Array.isArray(parsed) && parsed[0] ? [parsed[0] as PdfBox] : []
    } catch {
      return []
    }
  })
  return views.every(
    ({ boxMm }) =>
      boxMm.maxX - boxMm.minX < 1e-3 ||
      boxMm.maxY - boxMm.minY < 1e-3 ||
      areas.some((area) => sameArea(area, boxMm)),
  )
}

/**
 * A text tag (D2: tags as text): a phrase matching the mark pattern, outside the title block. A
 * **weak** tag is a short word with a digit the pattern does not take ("101A", "12"): kept so a
 * schedule's marks are found on the plans (door and room numbers), never drawn or checked alone.
 */
export interface IndexedTag {
  id: string
  text: string
  boxMm: PdfBox
  weak?: true
  /** The reading direction, degrees counterclockwise, when not 0 (a turned beam tag). */
  angleDeg?: number
  /** RY7: a tag stacked over an elevation (and under a column type), read as one tag. */
  stack?: TagStack
}
export interface TagsEntry {
  pattern: string
  /** The set's sheet numbers and titles the tags were read against (`tagsBasis`). */
  basis?: string
  tags: IndexedTag[]
}

/**
 * A sheet number a callout can name besides the document's own read ones: a page label of the
 * document's own pages whose sheet number was not read, and the sheet numbers (or such labels) of
 * the other PDF members of the document's set.
 */
export interface CalloutKey {
  /** The sheet number, or the page label. */
  sheet: string
  /** The set member it is in; absent: this document. */
  documentId?: string
  /** A page label, not a sheet number read from a title block. */
  label?: true
  /**
   * A key of the project's drawing register (`registerCalloutKeys`): the sheet (`ProjectSheet.id`)
   * and its current revision's page (`documentId` is the revision's), so a callout names the sheet,
   * not a page found again by number. Absent: a key read from a member's index.
   */
  sheetId?: string
  pageId?: string
  /**
   * A spec section of the register (`kind: 'spec'`): `sheet` its number as stored ("092116",
   * "092116.13"), `pageId` its current revision's first page. Named only by a spec candidate (a
   * section number), never by a drawing callout.
   */
  spec?: true
  /** The spec section's title ("Gypsum Board"), for the label of its link target. */
  title?: string
}

/** A sheet a callout resolved to: its number (or label) and the document it is in. */
export type CalloutTarget = CalloutKey

/** A callout naming a sheet of the document or of its set. */
export interface IndexedCallout {
  id: string
  /** The whole line it is in. */
  text: string
  detail: string | null
  /** The sheet as written. */
  sheet: string
  /** The whole line's box. */
  boxMm: PdfBox
  /** The reference's characters in the line, as written ("S2.09" of "SEE S2.09"). */
  reference: string
  /** The box over the reference's characters (LK5), page mm. */
  hotspot: TextSpanBox
  /** Every sheet it names (several: ambiguous, "2.09" with S2.09 and A2.09). */
  targets: CalloutTarget[]
}

// ── Hashes and ids ───────────────────────────────────────────────────────────────────────────

/** A 64-bit FNV-1a of `text` in hex (two 32-bit halves of different seeds). */
export function hashText(text: string): string {
  let a = 0x811c9dc5
  let b = 0x01000193 ^ 0x5bd1e995
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    a = Math.imul(a ^ code, 0x01000193)
    b = Math.imul(b ^ code, 0x01000193) ^ (b >>> 13)
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0')
}

const tenth = (value: number) => Math.round(value * 10) / 10

/** A box as text at 0.1 mm, for hashing. */
export const boxText = (box: PdfBox | null | undefined) =>
  box ? [box.minX, box.minY, box.maxX, box.maxY].map(tenth).join(',') : '-'

/**
 * A derived entry's id: its kind, the page of the file (from 0) and a hash of its geometry and text
 * at 0.1 mm. The same pass version reads the same id again on every run, so findings can point at
 * it.
 */
export const entryId = (kind: string, sourceIndex: number, geometry: string) =>
  `${kind}:${sourceIndex}:${hashText(geometry).slice(0, 12)}`

export const viewEntryId = (sourceIndex: number, view: DrawingView) =>
  entryId('view', sourceIndex, `${boxText(view.boxMm)}|${view.number ?? ''}|${view.title ?? ''}`)

export const tableEntryId = (sourceIndex: number, table: DrawingTable) =>
  entryId('table', sourceIndex, `${boxText(table.boxMm)}|${table.title ?? ''}`)

export const sheetEntryId = (sourceIndex: number) => `sheet:${sourceIndex}`

/**
 * An entry's key across pages: an entry id is unique on its file only (it is built from the page's
 * `sourceIndex`, and every page of a project's sheet files is `sourceIndex` 0, so twin floors on
 * two sheets read the same `view:0:…` or `region:0:…`). Code that keys entries of several pages or
 * documents together (a project's view, findings of a set) keys them by page.
 */
export const pageEntryKey = (pageId: string, entryId: string) => `${pageId}|${entryId}`

/**
 * What a document's sheet index depends on: the file and its pages in order with their sizes.
 * Equal for every document showing the same pages of the same file in the same order.
 */
export const sheetContext = (
  assetId: string,
  pages: readonly { sourceIndex: number; widthMm: number; heightMm: number }[],
) =>
  hashText(
    `${assetId}|${pages.map((page) => `${page.sourceIndex}:${tenth(page.widthMm)}x${tenth(page.heightMm)}`).join(';')}`,
  )

/**
 * The context `document`'s stored sheet entries (`stored`, by page in order) must carry to be its
 * own: `sheetContext` of its file and pages. A project sheet file (`documentId` `sf-<sha256>` of
 * its own asset) is content-addressed and always read whole, so every entry of it was written for
 * its one reading: the context they share is taken, whatever page sizes the document was made with
 * (the Drawing index's project source makes it without opening the file, SR18).
 */
export function documentSheetContext(
  document: {
    documentId: string
    pages: readonly { sourceIndex: number; widthMm: number; heightMm: number }[]
  },
  assetId: string,
  stored: readonly ({ context?: unknown } | null | undefined)[],
): string {
  if (sheetFileOfDocument(document.documentId) === assetId) {
    const first = stored[0]?.context
    if (typeof first === 'string' && stored.every((entry) => entry?.context === first)) return first
  }
  return sheetContext(assetId, document.pages)
}

/** What a page's views and tables depend on besides the page: its sheet's reading. */
export const viewsBasis = (sheet: SheetRead) =>
  JSON.stringify([sheet.titleBlockMm, sheet.title?.text ?? null, sheet.scale])

export const tablesBasis = (sheet: SheetRead) => JSON.stringify(sheet.titleBlockMm)

/** A hash of callout keys: equal for the same keys in the same order (`CalloutTargets.basis`). */
export const calloutKeysBasis = (keys: readonly CalloutKey[]) =>
  hashText(
    keys
      .map(
        (key) =>
          `${key.documentId ?? ''}\u0000${key.label ? 'l' : 's'}\u0000${key.sheet}${
            key.sheetId === undefined ? '' : `\u0000${key.sheetId}\u0000${key.pageId ?? ''}`
          }${key.spec ? `\u0000spec\u0000${key.title ?? ''}` : ''}`,
      )
      .join('|'),
  )

/** Page labels a callout never names on their own: digits only (the page numbers of a PDF). */
export const BARE_LABEL = /^\d+$/

/**
 * The keys of one PDF besides read sheet numbers: the labels of its pages whose sheet number was
 * not read (`labels` in page order; `index` null: none was read), digits-only labels left out.
 * With `documentId`, a set member's keys: its read sheet numbers too.
 */
export function documentCalloutKeys(
  index: SheetIndex | null,
  labels: readonly string[],
  documentId?: string,
): CalloutKey[] {
  const keys: CalloutKey[] = []
  const seen = new Set<string>()
  const add = (key: CalloutKey) => {
    const id = `${key.label ? 'l' : 's'}|${key.sheet}`
    if (seen.has(id)) return
    seen.add(id)
    keys.push(key)
  }
  labels.forEach((raw, i) => {
    const number = index?.sheets[i]?.sheetNumber?.text.trim()
    const of = documentId ? { documentId } : {}
    if (number) {
      if (documentId) add({ sheet: number, ...of })
      return
    }
    const label = raw.trim()
    if (label && !BARE_LABEL.test(label)) add({ sheet: label, ...of, label: true })
  })
  return keys
}

/** An area reading's variant: the area (page mm, null for the page), the scale and options. */
export const areaVariant = (area: PdfBox | null, scale: unknown, options: unknown = null) =>
  JSON.stringify([area, scale ?? null, options])

/** `variants` with `key` set, the oldest left out past `MAX_AREA_VARIANTS`. */
export function withVariant<R>(
  variants: Record<string, R> | undefined,
  key: string,
  value: R,
): Record<string, R> {
  const next: Record<string, R> = { ...variants }
  delete next[key]
  next[key] = value
  const keys = Object.keys(next)
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_AREA_VARIANTS))) delete next[old]
  return next
}

// ── Sheet index from entries ─────────────────────────────────────────────────────────────────

/** The entry of one page's sheet reading. */
export function sheetEntryOf(
  context: string,
  sheet: SheetRead,
  layouts: readonly TitleBlockLayout[],
): SheetEntry {
  const { pageId: _pageId, number: _number, ...stored } = sheet
  const layout =
    sheet.titleBlockMm === null
      ? null
      : (layouts.find(
          (item) =>
            item.boxMm.minX === sheet.titleBlockMm!.minX &&
            item.boxMm.minY === sheet.titleBlockMm!.minY &&
            item.boxMm.maxX === sheet.titleBlockMm!.maxX &&
            item.boxMm.maxY === sheet.titleBlockMm!.maxY,
        ) ?? null)
  return { context, sheet: stored, layout }
}

/**
 * The sheet index assembled from every page's entry, as `listSheets` gives it: the layouts in the
 * order of their first page, each page's reading with its id and number.
 */
export function sheetIndexOf(
  pages: readonly { id: string; number: number }[],
  entries: readonly SheetEntry[],
): SheetIndex {
  const layouts: TitleBlockLayout[] = []
  const seen = new Set<string>()
  entries.forEach((entry) => {
    if (!entry.layout) return
    const key = JSON.stringify([
      entry.layout.widthMm,
      entry.layout.heightMm,
      entry.layout.boxMm,
      entry.layout.source,
    ])
    if (seen.has(key)) return
    seen.add(key)
    layouts.push(entry.layout)
  })
  return {
    layouts,
    sheets: entries.map((entry, i) => ({
      pageId: pages[i].id,
      number: pages[i].number,
      ...entry.sheet,
    })),
  }
}

/** A page has a text layer when its text runs hold at least this many letters and digits. */
export const TEXT_LAYER_MIN_CHARACTERS = 20

/**
 * Whether pages have a text layer: most of them have some text (`TEXT_LAYER_MIN_CHARACTERS`). A
 * set whose text was outlined (SHX fonts), flattened or scanned has none, and reads nothing.
 */
export function hasTextLayer(pages: readonly { runs: readonly PdfTextRun[] }[]): boolean {
  if (!pages.length) return false
  const withText = pages.filter((page) => {
    let count = 0
    for (const run of page.runs) {
      count += run.text.replace(/[^\p{L}\p{N}]/gu, '').length
      if (count >= TEXT_LAYER_MIN_CHARACTERS) return true
    }
    return false
  }).length
  return withText > pages.length / 2
}

/**
 * Q3: a PDF is a drawing set when its title blocks are found on most pages: a sheet number read
 * inside a title block on more than half of them. A spec book or a letter is not indexed on open.
 */
export function isDrawingSet(index: SheetIndex): boolean {
  if (!index.sheets.length) return false
  const found = index.sheets.filter((sheet) => sheet.titleBlockMm && sheet.sheetNumber).length
  return found > index.sheets.length / 2
}

// ── Readings the index adds ──────────────────────────────────────────────────────────────────

/**
 * The discipline a sheet number's designator names, by its UDS name ("S2.09" structural, "FP-101"
 * fire protection, "SK-1" sketch; the table is `UDS_DESIGNATORS` in `set-disciplines.ts`, shared
 * with members' disciplines).
 */
export function disciplineOf(sheetNumber: string | null | undefined): string | null {
  return udsDisciplineOf(sheetNumber)
}

/**
 * A sheet number's discipline on the one list (`SET_DISCIPLINES`: one discipline list): the UDS
 * designator's (`disciplineOf`) with hyphens for spaces (`fire protection` → `fire-protection`; the
 * full UDS list since project schema 19, VS11), `other` for a sketch, `X` or a letter prefix
 * outside the UDS table; null for a number without letters.
 */
export function setDisciplineOf(sheetNumber: string | null | undefined): SetDiscipline | null {
  // The members' rule (`sheetNumberDiscipline`): a prefix outside the UDS table is Other.
  return sheetNumber ? sheetNumberDiscipline(sheetNumber) : null
}

/** Disciplines whose plans tag each other's elements (a door schedule's doors on interiors plans). */
const KINDRED_DISCIPLINES: readonly (readonly string[])[] = [['architectural', 'interiors']]

/**
 * Whether tags on a sheet of discipline `tagged` can be of a schedule on a sheet of `scheduled`:
 * yes when either is unknown or general (a cover sheet's schedule), the same, or kindred.
 */
export function disciplinesMeet(scheduled: string | null, tagged: string | null): boolean {
  if (!scheduled || !tagged || scheduled === tagged) return true
  if (scheduled === 'general' || tagged === 'general') return true
  return KINDRED_DISCIPLINES.some((group) => group.includes(scheduled) && group.includes(tagged))
}

export type ViewKind =
  | 'plan'
  | 'rcp'
  | 'elevation'
  | 'section'
  | 'detail'
  | 'schedule'
  | 'legend'
  | 'other'

/** A view's kind from its title ("LEVEL 1 FRAMING PLAN" plan, "WALL SECTION" section). */
export function viewKindOf(title: string | null): ViewKind {
  const text = (title ?? '').toUpperCase()
  if (!text) return 'other'
  if (/\bREFLECTED CEILING\b|\bRCP\b/.test(text)) return 'rcp'
  if (/\bSCHEDULES?\b/.test(text)) return 'schedule'
  if (/\bLEGENDS?\b|\bKEY\b(?! PLAN)/.test(text)) return 'legend'
  if (/\bSECTIONS?\b/.test(text)) return 'section'
  if (/\bELEVATIONS?\b/.test(text)) return 'elevation'
  if (/\bDETAILS?\b/.test(text)) return 'detail'
  if (/\bPLANS?\b/.test(text)) return 'plan'
  return 'other'
}

/**
 * What a plan shows: a floor plan, a framing plan (structural, "LEVEL 2 FRAMING PLAN" is LEVEL 2,
 * LG4), a foundation plan, a reflected ceiling plan, a finish plan, a roof plan, an enlarged plan,
 * or a key plan (the small plan marking which part of the level a sheet shows).
 */
export const PLAN_TYPES = [
  'floor',
  'framing',
  'foundation',
  'rcp',
  'finish',
  'roof',
  'enlarged',
  'key',
] as const
export type PlanType = (typeof PLAN_TYPES)[number]

/**
 * A plan's type from its title, for views of kind `plan` or `rcp` (null for the others): a key
 * plan, an enlarged plan, then foundation, framing (and structural slab plans), ceiling, finish
 * and roof plans; any other plan is a floor plan.
 */
export function planTypeOf(title: string | null, kind: ViewKind): PlanType | null {
  if (kind === 'rcp') return 'rcp'
  if (kind !== 'plan') return null
  const text = cleanText(title ?? '').toUpperCase()
  if (/\bKEY\s*PLAN\b/.test(text)) return 'key'
  if (/\bENLARGED\b|\bENLARGEMENT\b/.test(text)) return 'enlarged'
  if (/\bFOUNDATIONS?\b|\bFOOTINGS?\b|\bPILE CAP/.test(text)) return 'foundation'
  if (/\bFRAMING\b|\bSTRUCTURAL PLAN\b|\bSLAB PLAN\b/.test(text)) return 'framing'
  if (/\bCEILING\b/.test(text)) return 'rcp'
  if (/\bFINISH(?:ES)?\b/.test(text)) return 'finish'
  if (/\bROOF\b/.test(text)) return 'roof'
  return 'floor'
}

/**
 * A plan's coverage as its title says it (LG5): `partial` for a part of the level ("AREA A",
 * "PART PLAN", "PARTIAL", "ENLARGED", "NORTH HALF", "ZONE 2", "WEST WING"), `overall` for "OVERALL"
 * (or "COMPOSITE"), with the words that said it; null when the title says neither.
 */
export function coverageOfTitle(
  title: string | null,
): { coverage: 'overall' | 'partial'; words: string } | null {
  const text = cleanText(title ?? '').toUpperCase()
  if (!text) return null
  const partial =
    /\b(?:AREA|ZONE|SECTOR|PHASE|PART)\s+[A-Z0-9]{1,2}\b|\bPART(?:IAL)?\s+(?:FLOOR\s+|FRAMING\s+|FOUNDATION\s+|ROOF\s+)?PLAN\b|\bPARTIAL\b|\bENLARGED\b|\b(?:NORTH|SOUTH|EAST|WEST)(?:EAST|WEST)?\s+(?:HALF|PART|WING|SIDE|PORTION|END)\b|\b(?:NORTH|SOUTH|EAST|WEST)\s*$/.exec(
      text,
    )
  if (partial) return { coverage: 'partial', words: partial[0].trim() }
  const overall = /\bOVERALL\b|\bCOMPOSITE\b/.exec(text)
  return overall ? { coverage: 'overall', words: overall[0] } : null
}

const ORDINALS: readonly string[] = [
  'FIRST',
  'SECOND',
  'THIRD',
  'FOURTH',
  'FIFTH',
  'SIXTH',
  'SEVENTH',
  'EIGHTH',
  'NINTH',
  'TENTH',
  'ELEVENTH',
  'TWELFTH',
  'THIRTEENTH',
  'FOURTEENTH',
  'FIFTEENTH',
  'SIXTEENTH',
  'SEVENTEENTH',
  'EIGHTEENTH',
  'NINETEENTH',
  'TWENTIETH',
]
const ORDINAL_WORD = new RegExp(`\\b(${ORDINALS.join('|')})\\s+(?:FLOOR|LEVEL|STOREY|STORY)\\b`)

/** A level's name in a range: a number, or a letter or two and a number (P1, B2, 2M). */
const RANGE_LEVEL = '([A-Z]{0,2}\\d{1,3}[A-Z]?)'
/** The words joining a range's two ends. */
const RANGE_JOIN = '\\s*(?:-|–|—|\\bTO\\b|\\bTHRU\\b|\\bTHROUGH\\b)\\s*'
/** "LEVEL 20-35", "LEVELS 20 TO 35", "LVL 20 THRU LVL 35", "FLOORS 20–35", "L20-L35". */
const LEVEL_RANGE = new RegExp(
  `(?:\\bLEVELS?\\s+|\\bLVLS?\\.?\\s*|\\bFLOORS?\\s+|\\bL(?=\\d))${RANGE_LEVEL}${RANGE_JOIN}(?:LEVEL\\s+|LVL\\.?\\s*|FLOOR\\s+|L(?=\\d))?${RANGE_LEVEL}\\b`,
)
/** "20TH-35TH FLOOR PLAN", "20TH THRU 35TH FLOORS". */
const ORDINAL_RANGE = new RegExp(
  `\\b(\\d{1,3})(?:ST|ND|RD|TH)${RANGE_JOIN}(\\d{1,3})(?:ST|ND|RD|TH)\\s+(?:FLOOR|LEVEL|STOREY|STORY)S?\\b`,
)

/** The number of a range end ("20", "P2" → 2), for its order. */
const rangeNumber = (name: string) => Number(/\d+/.exec(name)?.[0] ?? Number.NaN)

/** The range of levels upper-case `text` names, or null (see `viewLevelRangeOf`). */
function levelRangeIn(text: string): { from: string; to: string } | null {
  const level = LEVEL_RANGE.exec(text)
  const ordinal = level ? null : ORDINAL_RANGE.exec(text)
  const found = level ?? ordinal
  if (!found) return null
  let [from, to] = [found[1], found[2]]
  // "L20-35": the second end takes the first's letters.
  const letters = /^[A-Z]*/.exec(from)?.[0] ?? ''
  if (letters && /^\d/.test(to)) to = `${letters}${to}`
  if (ordinal) [from, to] = [String(Number(from)), String(Number(to))]
  const [a, b] = [rangeNumber(from), rangeNumber(to)]
  if (!Number.isFinite(a) || !Number.isFinite(b) || a === b) return null
  return a < b
    ? { from: `LEVEL ${from}`, to: `LEVEL ${to}` }
    : { from: `LEVEL ${to}`, to: `LEVEL ${from}` }
}

/**
 * The range of levels a view's title names, for a typical floor drawn once for several levels:
 * "LEVEL 20-35 FRAMING PLAN", "TYPICAL FLOOR PLAN (LEVELS 20 TO 35)", "L20–L35", "20TH–35TH FLOOR
 * PLAN" → { from: "LEVEL 20", to: "LEVEL 35" }, lowest first; null for one level. `viewLevelOf`
 * reads its lowest level.
 */
export function viewLevelRangeOf(title: string | null): { from: string; to: string } | null {
  return levelRangeIn(cleanText(title ?? '').toUpperCase())
}

/**
 * The level names of a typical floor's range, lowest first (LG19): "LEVEL 20" to "LEVEL 35" gives
 * each of LEVEL 20, 21, … 35 when both ends are numbers with the same letters ("P1" to "P3"),
 * else the two ends.
 */
export function rangeLevelNames(range: { from: string; to: string }): string[] {
  const shape = /^LEVEL ([A-Z]{0,2})(\d+)$/
  const [a, b] = [shape.exec(range.from), shape.exec(range.to)]
  if (!a || !b || a[1] !== b[1]) return [range.from, range.to]
  const [low, high] = [Number(a[2]), Number(b[2])]
  if (high <= low || high - low > MAX_RANGE_LEVELS) return [range.from, range.to]
  return Array.from({ length: high - low + 1 }, (_, i) => `LEVEL ${a[1]}${low + i}`)
}

/** A range longer than this proposes only its two ends (a misread, not a building). */
export const MAX_RANGE_LEVELS = 120

/**
 * The level a view's title names ("LEVEL 1 FRAMING PLAN" → "LEVEL 1", "SECOND FLOOR PLAN" and
 * "2ND FLOOR PLAN" → "LEVEL 2", "ROOF PLAN" → "ROOF"). A level's name is a number, a letter and a
 * number (P1, 2M) or one or two letters, no word: "LEVEL OF SLAB" names none. A range ("LEVEL
 * 20-35") names its lowest level (`viewLevelRangeOf`).
 */
export function viewLevelOf(title: string | null): string | null {
  const text = cleanText(title ?? '').toUpperCase()
  const range = levelRangeIn(text)
  if (range) return range.from
  const level =
    /\b(?:LEVEL|LVL\.?|FLOOR)\s+([A-Z]{0,2}\d+[A-Z]?|(?!(?:OF|TO|AT|IN|ON|BY|OR|AS|AN|IS|IT)\b)[A-Z]{1,2})\b/.exec(
      text,
    )
  if (level) return `LEVEL ${level[1]}`
  const ordinal = ORDINAL_WORD.exec(text)
  if (ordinal) return `LEVEL ${ORDINALS.indexOf(ordinal[1]) + 1}`
  const numbered = /\b(\d{1,3})(?:ST|ND|RD|TH)\s+(?:FLOOR|LEVEL|STOREY|STORY)\b/.exec(text)
  if (numbered) return `LEVEL ${Number(numbered[1])}`
  const named = /\b(ROOF|BASEMENT|GROUND|PODIUM|MEZZANINE|PENTHOUSE|FOUNDATION)\b/.exec(text)
  return named ? named[1] : null
}

const outside = (box: PdfBox, excluded: PdfBox | null) =>
  !excluded ||
  box.maxX < excluded.minX ||
  box.minX > excluded.maxX ||
  box.maxY < excluded.minY ||
  box.minY > excluded.maxY

/** A weak tag's text: up to 8 letters, digits, dots and dashes with a digit, no length marks. */
const WEAK_TAG = /^(?=.*\d)[A-Z0-9][A-Z0-9.-]{0,7}$/i

/**
 * What a page's text is read against besides the mark pattern: phrases that are no element tags
 * though they look like one.
 *
 * - **Grid bubbles:** a bubble's label is its gridline's name ("1", "A1"), from the page's grids.
 * - **Sheet numbers:** a phrase equal to a sheet number of the set, or written as the set writes
 *   them ("A-501" in a set of A-101 and S-101): a reference, not a tag. Only sheet numbers with a
 *   designator and three digits or more, so a column C1 is never taken for a sheet C1.
 * - **Level names:** "L1", "LVL 2" when the set's sheet or view titles name that level.
 */
export interface TagExclusions {
  bubbles: readonly { center: { x: number; y: number }; radiusMm: number }[]
  sheetNumbers: ReadonlySet<string>
  sheetShapes: readonly RegExp[]
  levelNames: ReadonlySet<string>
}

/** A tag folded as a mark is (`foldMark`), and without underscores too. */
const foldTag = (text: string) => foldMark(text).replace(/_/g, '')

const regexQuote = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A sheet number with a designator and three digits or more, as the set writes it; else null. */
function sheetShape(number: string): string | null {
  const text = number.trim().toUpperCase()
  const match = /^([A-Z]{1,3})([\s.\-_]?)(\d[\d.\-]*[A-Z]?)$/.exec(text)
  if (!match || (match[3].match(/\d/g)?.length ?? 0) < 3) return null
  const rest = [...match[3]].map((c) => (/\d/.test(c) ? '\\d' : regexQuote(c))).join('')
  return `^${match[1]}${regexQuote(match[2])}${rest}$`
}

/** The forms a level's name is written in alone ("LEVEL 1" → L1, LVL1, LEVEL1), folded. */
function levelForms(level: string): string[] {
  const name = /^LEVEL (.+)$/.exec(level)?.[1]
  if (!name || !/\d/.test(name)) return []
  return [`L${name}`, `LV${name}`, `LVL${name}`, `LEVEL${name}`].map(foldTag)
}

/**
 * The set's part of a page's tag exclusions: its sheet numbers and their shapes, and the levels its
 * sheet titles and the page's view titles name. `bubbles` are the page's grid bubbles.
 */
export function tagExclusionsOf(
  index: SheetIndex,
  viewTitles: readonly (string | null)[],
  bubbles: TagExclusions['bubbles'] = [],
): TagExclusions {
  const sheetNumbers = new Set<string>()
  const shapes = new Set<string>()
  const levelNames = new Set<string>()
  for (const sheet of index.sheets) {
    const number = sheet.sheetNumber?.text
    const shape = number ? sheetShape(number) : null
    if (number && shape) {
      sheetNumbers.add(foldTag(number))
      shapes.add(shape)
    }
    const level = viewLevelOf(sheet.title?.text ?? null)
    if (level) for (const form of levelForms(level)) levelNames.add(form)
  }
  for (const title of viewTitles) {
    const level = viewLevelOf(title)
    if (level) for (const form of levelForms(level)) levelNames.add(form)
  }
  return {
    bubbles,
    sheetNumbers,
    sheetShapes: [...shapes].map((shape) => new RegExp(shape)),
    levelNames,
  }
}

/** What the tags pass depends on besides the page: the set's sheet numbers and titles. */
export const tagsBasis = (index: SheetIndex) =>
  hashText(
    index.sheets
      .map((sheet) => `${sheet.sheetNumber?.text ?? ''}\u0000${sheet.title?.text ?? ''}`)
      .join('|'),
  )

/** Whether `text` at `box` is excluded as no tag (see `TagExclusions`). */
function excludedTag(text: string, box: PdfBox, exclusions: TagExclusions | undefined): boolean {
  if (!exclusions) return false
  const folded = foldTag(text)
  if (exclusions.levelNames.has(folded)) return true
  if (exclusions.sheetNumbers.has(folded)) return true
  const upper = text.toUpperCase()
  if (exclusions.sheetShapes.some((shape) => shape.test(upper))) return true
  const c = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }
  return exclusions.bubbles.some(
    (bubble) => Math.hypot(bubble.center.x - c.x, bubble.center.y - c.y) < bubble.radiusMm,
  )
}

/**
 * The page's text tags: phrases matching `pattern` whole (default the mark pattern), and with
 * `weak` (the tags pass) also the weak ones, without what `exclusions` names no tag.
 */
export function readTags(
  runs: readonly PdfTextRun[],
  sourceIndex: number,
  titleBlockMm: PdfBox | null,
  pattern: string = DEFAULT_MARK_PATTERN,
  weak = false,
  exclusions?: TagExclusions,
): IndexedTag[] {
  const regex = markPattern(pattern)
  if (!regex) return []
  const tags: IndexedTag[] = []
  const phrases = textPhrases(runs)
  for (const phrase of phrases) {
    const text = phrase.text.trim()
    if (!outside(phrase.box, titleBlockMm)) continue
    const strong = regex.test(text)
    if (!strong && !(weak && WEAK_TAG.test(text))) continue
    if (excludedTag(text, phrase.box, exclusions)) continue
    const stack = strong ? tagStackOf(phrase, phrases) : null
    tags.push({
      id: entryId('tag', sourceIndex, `${boxText(phrase.box)}|${text}`),
      text,
      boxMm: phrase.box,
      ...(strong ? {} : { weak: true as const }),
      ...(phrase.angleDeg ? { angleDeg: phrase.angleDeg } : {}),
      ...(stack ? { stack } : {}),
    })
  }
  return tags
}

// ── Shapes and spot elevations (on request) ────────────────────────────────────────────

/** A filled shape of a page, paper mm. */
export interface IndexedShape {
  id: string
  fill: string
  boxMm: PdfBox
  /**
   * Its sides (a rectangle's, else its box's) and turn in degrees: its long side's direction, [0,
   * 180) (a square's turn, [0, 90)).
   */
  widthMm: number
  lengthMm: number
  rotationDeg: number
  areaMm2: number
}

/** A tag's symbol and the shape it tags. */
export interface IndexedTagObject {
  tagId: string
  symbol: string
  shapeId: string | null
  distanceMm: number | null
  ambiguous?: true
}

/**
 * `shapes`: the page's filled shapes small enough to be tagged objects (columns, pads, not walls),
 * the tags of the mark pattern with their symbols and shapes, and the shapes like the claimed ones
 * no tag claims (the untagged C3).
 */
export interface ShapesEntry {
  shapes: IndexedShape[]
  tags: IndexedTagObject[]
  unclaimed: string[]
  /** Filled paths left out, by reason (`get_page_geometry`'s `skipped`). */
  skipped: { reason: string; count: number }[]
  /** More shapes than `MAX_INDEXED_SHAPES`: the smallest were kept. */
  truncated?: true
  /** The page was too dense to read its drawing: nothing was found. */
  tooDense?: true
}

/** At most this many shapes are kept per page. */
export const MAX_INDEXED_SHAPES = 4000

export const shapeEntryId = (sourceIndex: number, fill: string, box: PdfBox) =>
  entryId('shape', sourceIndex, `${boxText(box)}|${fill}`)

/** A spot elevation of a page: value, box and the point it is for, paper mm. */
export interface IndexedSpot {
  id: string
  text: string
  valueMm: number
  boxMm: PdfBox
  target: { x: number; y: number }
  dot: boolean
  confidence: 'high' | 'medium' | 'low'
}

/**
 * `spots`: the page's spot elevations and slab step lines (a bare number only as metres written to
 * the millimetre, `+12.500`).
 */
export interface SpotsEntry {
  spots: IndexedSpot[]
  steps: { a: { x: number; y: number }; b: { x: number; y: number }; ticks: number }[]
  tooDense?: true
}

export const spotEntryId = (sourceIndex: number, text: string, box: PdfBox) =>
  entryId('spot', sourceIndex, `${boxText(box)}|${text}`)

const round1 = (value: number) => Math.round(value * 10) / 10

/**
 * A page's scales by area: the views' (the smallest view holding a point wins), else the sheet's.
 * Real mm per paper mm, or null where the drawing names no scale.
 */
export interface PageScales {
  views: readonly { boxMm: PdfBox; ratio: number | null }[]
  sheet: number | null
}

/** The scale (real mm per paper mm) at `p`, or null. */
export function ratioAt(
  scales: PageScales | undefined,
  p: { x: number; y: number },
): number | null {
  if (!scales) return null
  let best: { area: number; ratio: number } | null = null
  for (const view of scales.views) {
    if (!view.ratio) continue
    const b = view.boxMm
    if (p.x < b.minX || p.x > b.maxX || p.y < b.minY || p.y > b.maxY) continue
    const area = (b.maxX - b.minX) * (b.maxY - b.minY)
    if (!best || area < best.area) best = { area, ratio: view.ratio }
  }
  return best?.ratio ?? scales.sheet ?? null
}

/** The scales of a page from its views and its sheet (`DrawingView.scale`, `SheetRead.scale`). */
export const pageScalesOf = (
  views: readonly DrawingView[],
  sheet: Pick<SheetRead, 'scale'> | null,
): PageScales => ({
  views: views.map((view) => ({ boxMm: view.boxMm, ratio: view.scale?.ratio ?? null })),
  sheet: sheet?.scale?.ratio ?? null,
})

/**
 * The longest side of a tagged object on paper at `p`: `TAG_SEARCH.maxRealSideMm` at the scale
 * there, else `TAG_SEARCH.maxSideMm` (a 2.4 m pad is 48 mm at 1:50 and 12 mm at 1:200).
 */
export function maxSideAt(scales: PageScales | undefined, p: { x: number; y: number }): number {
  const ratio = ratioAt(scales, p)
  return ratio && ratio > 0 ? TAG_SEARCH.maxRealSideMm / ratio : TAG_SEARCH.maxSideMm
}

/**
 * The `shapes` entry of a page from its painted paths and its tags (the tags pass's reading; see
 * `ShapesEntry`). Strong tags claim the shape they tag; weak tags (door and room numbers) get their
 * symbol only, so an element is told from a room number by its symbol. Sizes follow the scale of
 * the view each shape is in (`scales`).
 */
export function shapesEntryOf(
  linework: PageLinework,
  tags: readonly IndexedTag[],
  sourceIndex: number,
  titleBlockMm: PdfBox | null,
  scales?: PageScales,
): ShapesEntry {
  if (linework.tooDense) return { shapes: [], tags: [], unclaimed: [], skipped: [], tooDense: true }
  const centreOf = (box: PdfBox) => ({ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 })
  const maxSide = (box: PdfBox) => maxSideAt(scales, centreOf(box))
  const read = readTagObjects(linework, tags, {
    maxSideMm: maxSide,
    claims: tags.map((tag) => !tag.weak),
  })
  const ids = read.shapes.map((shape) => shapeEntryId(sourceIndex, shape.fill, shape.polygon.box))
  // Taggable shapes only (columns, pads; not walls), the smallest kept past the cap.
  const taggable = read.shapes
    .map((shape, index) => ({ shape, index }))
    .filter(({ shape }) => {
      const box = shape.polygon.box
      return Math.max(box.maxX - box.minX, box.maxY - box.minY) <= maxSide(box)
    })
    .filter(({ shape }) => !titleBlockMm || outside(shape.polygon.box, titleBlockMm))
  taggable.sort((a, b) => a.shape.polygon.areaMm2 - b.shape.polygon.areaMm2)
  const kept = taggable.slice(0, MAX_INDEXED_SHAPES)
  const keptIds = new Set(kept.map(({ index }) => ids[index]))
  return {
    shapes: kept.map(({ shape, index }) => {
      const p = shape.polygon
      const width =
        p.rectangle?.widthMm ?? Math.min(p.box.maxX - p.box.minX, p.box.maxY - p.box.minY)
      const length =
        p.rectangle?.lengthMm ?? Math.max(p.box.maxX - p.box.minX, p.box.maxY - p.box.minY)
      return {
        id: ids[index],
        fill: shape.fill,
        boxMm: p.box,
        widthMm: Math.round(width * 1000) / 1000,
        lengthMm: Math.round(length * 1000) / 1000,
        // The long side's direction, [0, 180).
        rotationDeg: round1((((p.rectangle?.directionRad ?? 0) * 180) / Math.PI) % 180) % 180,
        areaMm2: Math.round(p.areaMm2 * 1000) / 1000,
      }
    }),
    tags: read.tags.map((tag, t) => ({
      tagId: tags[t].id,
      symbol: tag.symbol,
      shapeId: tag.shape >= 0 && keptIds.has(ids[tag.shape]) ? ids[tag.shape] : null,
      distanceMm: tag.distanceMm === null ? null : round1(tag.distanceMm),
      ...(tag.ambiguous ? { ambiguous: true as const } : {}),
    })),
    unclaimed: read.unclaimed.map((index) => ids[index]).filter((id) => keptIds.has(id)),
    skipped: read.skipped,
    ...(taggable.length > kept.length ? { truncated: true as const } : {}),
  }
}

/** The `spots` entry of a page from its linework and text (see `SpotsEntry`). */
export function spotsEntryOf(
  linework: PageLinework,
  runs: readonly PdfTextRun[],
  sourceIndex: number,
  titleBlockMm: PdfBox | null,
  scales?: PageScales,
): SpotsEntry {
  if (linework.tooDense) return { spots: [], steps: [], tooDense: true }
  // The page's unit is not known here: metres only when written to the millimetre (`+12.500`).
  const read = readSpotElevations({
    runs,
    linework,
    bare: 'metres-to-mm',
    ...(scales ? { ratioAt: (p: { x: number; y: number }) => ratioAt(scales, p) } : {}),
  })
  return {
    spots: read.spots
      .filter((spot) => outside(spot.boxMm, titleBlockMm))
      .map((spot) => ({
        id: spotEntryId(sourceIndex, spot.text, spot.boxMm),
        text: spot.text,
        valueMm: spot.valueMm,
        boxMm: spot.boxMm,
        target: spot.target,
        dot: spot.dot,
        confidence: spot.confidence,
      })),
    steps: read.steps.map((step) => ({ a: step.a, b: step.b, ticks: step.ticks })),
  }
}
