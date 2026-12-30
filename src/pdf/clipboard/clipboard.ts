/**
 * The PDF markup clipboard (PDF-2 brief, P2-j; plan audit: a narrower copy of the design
 * clipboard, listed for merging): cut, copy and paste of markups, at the cursor or in place, across
 * the PDF documents of this browser.
 *
 * - What is copied is the markups as saved (page mm), with the pages they came from (id, label and
 *   size) and a base point: the centre of their extent for ⌘/Ctrl C and X (Q2), or a picked point
 *   for Copy and Cut with Base Point.
 * - It lives in memory and in `localStorage` (`auxx-pdf-markup-clipboard`, version 3), so another
 *   tab or another PDF of this browser can paste it. A version 2 clipboard is read with its anchor
 *   as the base point on its page. A clipboard that cannot be read is empty.
 * - Pasted markups get new ids (and their comments new ids), new times, and are unlocked; they keep
 *   their author, comments, subject and style (the current author applies to comments added later).
 *   A status or layer the target document does not have falls back to the defaults. Measurements
 *   carry the types they use, so another document takes them (`adoptMeasurementTypes`).
 * - Groups: the groups the copied markups hold whole travel with them and are pasted as new groups;
 *   a copied markup of a group not copied whole joins that group again when pasted on its page of
 *   the same document, else is pasted ungrouped. Pasted markups are new annotations (never
 *   `imported`).
 * - At the cursor the base point lands on the cursor; in place the markups keep their page position
 *   on the target page; Paste Special places them on several pages through a transform per page
 *   (`pastedMarkupsOnPage`, `./paste-special`). A paste may reach past the page edge (decision 22).
 * - Every copy has its own `copyId`, written as a marker into the system clipboard beside it
 *   (`./system-clipboard`), so a paste knows an image there is this copy's own picture (a
 *   snapshot's) and not a newer one from another program.
 * - Guide lines travel beside the markups (`guideLines`, optional: no version step) and are placed
 *   by `../guide-lines/clipboard`.
 * - Copy on a text selection puts a text box here (`textSelectionClipboard`), marked `paperSized`:
 *   text has no real size, so Place at cursor and Paste in place keep its paper size between pages
 *   of different scales.
 * - A copy made on a plan view of a project records that view, the base point's grid point and the
 *   scale there (`sourceView`, version 6), so a paste to levels in another tab or after a re-index
 *   needs no read of the source's index (`./paste-views`).
 * - Field values by hand go with the markups as saved, with the project fields they are of
 *   (`fields`), which another document takes (`./clipboard-fields`).
 * - A copy made with Stitch on holds a linked item whole, with each page's map to grid mm and the
 *   plan (`stitch`); a paste in that plan places each piece through its sheet
 *   (`./stitch-clipboard`), any other paste one sheet's pieces (choice 15).
 */
import { adoptMarkupTypes, usedMarkupTypes } from '../commands/markup-types'
import type { SeamCopy } from '../model/seam-item'
import type { PdfMarkupType } from '../model/markup-type'
import type { Point2 } from '../../geometry/vec2'
import { IDENTITY_TRANSFORM, type Transform2D, translation } from '../../editor/actions/transform'
import type { HistoryMutation } from '../../shell/history/document-history'
import { createPdfGroupIndex, wholeGroupsOf } from '../commands/group-rules'
import {
  addMarkupCopiesMutation,
  copiedMarkup,
  type MarkupCommandOptions,
  markupCommandId,
  markupExtent,
  transformedMarkup,
} from '../commands/markups'
import { setScaleMutation, type PdfScaleInput } from '../commands/calibrations'
import { ensureZonesLayer } from '../commands/layers'
import { adoptMeasurementTypes, usedMeasurementTypes } from '../commands/measurement-types'
import { adoptPastedZoneFields } from '../commands/zones'
import { isZoneMarkup, ZONES_LAYER_ID } from '../model/zone'
import { renameCopiedZones } from '../takeoff/zones'
import { adoptPastedFieldsMutation, copiedFields } from './clipboard-fields'
import type { PdfField } from '../model/field'
import { newPdfId, type PdfDocument } from '../model/document'
import type { PdfMarkupGroup } from '../model/group'
import type { PdfMeasurementType } from '../model/measurement-type'
import type { PdfGuideLine } from '../model/guide-line'
import { pageScaleOf } from '../measure/regions'
import {
  DEFAULT_MARKUP_LAYER_ID,
  DEFAULT_MARKUP_STATUS_ID,
  PDF_MARKUP_KINDS,
  type PdfMarkup,
} from '../model/markup'

export const PDF_MARKUP_CLIPBOARD_KEY = 'auxx-pdf-markup-clipboard'
/**
 * 3 since `PCL-1`: a base point with its page in place of the anchor, and the source pages. 4 since
 * `LDR-1` (PDF schema 32): text boxes and callouts hold `leaders`. 5 since PDF schema 34: links
 * hold their look. 6 since `PL-1`: the source view (`sourceView`), absent where the copy was made
 * on no plan view of a project. Only the current version is read, its markups as current PDF data;
 * an older or newer clipboard is ignored.
 */
export const PDF_MARKUP_CLIPBOARD_VERSION = 6

/** A page the markups were copied from (`PdfMarkupClipboard.pages`). */
export interface PdfClipboardPage {
  id: string
  label: string
  /** Size of the unrotated page, mm. */
  widthMm: number
  heightMm: number
}

/**
 * The plan view a copy was made on (version 6): the view holding the base point, as the drawing
 * index names it, with the base point in the project grid and the scale at the base point.
 */
export interface PdfClipboardSourceView {
  /** The view's real document (a sheet file's on a project's sheets tab, `pageDocumentOf`). */
  documentId: string
  /** The view's entry id (`view:…`). */
  viewId: string
  /** The base point in the project grid's real mm; absent where the view was unaligned. */
  gridPoint?: Point2
  /** Real mm per paper mm at the base point (its calibration); absent where uncalibrated. */
  scale?: number
}

/**
 * What a copy made with Stitch on holds of the plan (`PdfMarkupClipboard.stitch`,
 * `./stitch-clipboard`).
 */
export interface PdfClipboardStitch {
  /** The stitched plan (`SeamFrame.groupId`). */
  groupId: string
  /** Each page held (the markups', the guide lines', the base point's): page mm to grid mm. */
  pages: { pageId: string; toGrid: Transform2D }[]
}

const isTransform = (value: unknown): value is Transform2D =>
  !!value &&
  typeof value === 'object' &&
  (['a', 'b', 'c', 'd', 'tx', 'ty'] as const).every((key) =>
    Number.isFinite((value as Transform2D)[key]),
  )

/** Whether `value` is a `PdfClipboardStitch` (a stored clipboard's is dropped when not). */
export const isClipboardStitch = (value: unknown): value is PdfClipboardStitch =>
  !!value &&
  typeof value === 'object' &&
  typeof (value as PdfClipboardStitch).groupId === 'string' &&
  Array.isArray((value as PdfClipboardStitch).pages) &&
  (value as PdfClipboardStitch).pages.every(
    (page) => !!page && typeof page.pageId === 'string' && isTransform(page.toGrid),
  )

/** The point of the copy that lands on the cursor, in the mm of the page it was picked on. */
export interface PdfClipboardBasePoint {
  pageId: string
  point: Point2
}

export interface PdfMarkupClipboard {
  version: typeof PDF_MARKUP_CLIPBOARD_VERSION
  /** The document the markups were copied from. */
  documentId: string
  /** The page of the first markup (in place keeps their position on the target page). */
  pageId: string
  /**
   * The point that lands on the cursor: the centre of the markups' extent (⌘/Ctrl C and X), or the
   * point picked by Copy or Cut with Base Point.
   */
  basePoint: PdfClipboardBasePoint
  /**
   * The pages the markups were on, in document order (Aligned to same pages finds them by id in
   * the same document, else by label); absent in a clipboard read from version 2.
   */
  pages?: PdfClipboardPage[]
  markups: PdfMarkup[]
  /** The measurement types the copied measurements use (absent in older clipboards). */
  measurementTypes?: PdfMeasurementType[]
  /**
   * The markup types the copied plain markups follow (absent: none). A build before them ignores
   * it: its paste leaves the markups untyped with their look.
   */
  markupTypes?: PdfMarkupType[]
  /** The groups the markups hold whole, nested as saved (absent: none). */
  groups?: PdfMarkupGroup[]
  /**
   * The project fields the copied markups hold values of (a zone's `zoneFields` too;
   * `./clipboard-fields`; absent: none). A build before them ignores it; an older clipboard's
   * `zoneSets` are ignored here.
   */
  fields?: PdfField[]
  /** This copy's id, the marker in the system clipboard (absent in older clipboards). */
  copyId?: string
  /** The plan view the base point is in (version 6; absent: none known, found at paste time). */
  sourceView?: PdfClipboardSourceView
  /**
   * The copied guide lines (absent: none). `markups` may then be empty; a build before them reads
   * such a clipboard as empty.
   */
  guideLines?: PdfGuideLine[]
  /**
   * The copy is the PDF's own text as a text box (Copy on a text selection): sized on paper with no
   * real size to keep, so it pastes at paper size (`PL-3`'s scaling is not asked). Absent: a copy
   * of markups. A build before it scales the box as any.
   */
  paperSized?: true
  /**
   * The text box was copied before anyone gave an author (Copy on a text selection asks nobody:
   * only a paste makes a markup): `clipboardWithAuthor` writes the author when one is pasted.
   * Absent: the markups keep theirs. A build before it pastes the placeholder name they hold.
   */
  authorAtPaste?: true
  /**
   * The copy was made with Stitch on: every markup held, a linked item whole, with each page's map
   * to grid mm and the plan's group (`./stitch-clipboard`). Absent: a plain copy. Not a version
   * step: a build before it pastes every piece on one page.
   */
  stitch?: PdfClipboardStitch
}

/** Where a paste goes: the cursor's page and point, or in place on a page. */
export type PdfPasteTarget =
  | { mode: 'cursor'; pageId: string; point: Point2 }
  | { mode: 'in-place'; pageId: string }

export const CLIPBOARD_REFUSALS = Object.freeze({
  nothingSelected: 'Select markups or guide lines to copy.',
  empty: 'The clipboard holds no markups.',
  noPage: 'Paste on a page.',
  linkedCut:
    'A linked item runs across sheets, so it cannot be cut to the clipboard with Stitch off. Turn on Stitch to cut it whole. Copy takes the piece on this sheet, Delete removes the whole item.',
})

/** Storage the clipboard is written to (tests pass a map). */
export interface ClipboardStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

let memory: PdfMarkupClipboard | null = null

const browserStorage = (): ClipboardStorage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** The centre of the markups' extent, page mm (the default base point, Q2). */
export function markupsCentre(markups: readonly PdfMarkup[]): Point2 {
  const extents = markups.map(markupExtent)
  const minX = Math.min(...extents.map((e) => e.minX))
  const minY = Math.min(...extents.map((e) => e.minY))
  const maxX = Math.max(...extents.map((e) => e.maxX))
  const maxY = Math.max(...extents.map((e) => e.maxY))
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }
}

/** The pages of `markups` in the document's order (`PdfMarkupClipboard.pages`). */
function clipboardPages(
  pages: readonly PdfDocument['pages'][number][],
  markups: readonly { pageId: string }[],
): PdfClipboardPage[] {
  const used = new Set(markups.map((markup) => markup.pageId))
  return pages
    .filter((page) => used.has(page.id))
    .map((page) => ({
      id: page.id,
      label: page.label,
      widthMm: page.widthMm,
      heightMm: page.heightMm,
    }))
}

/**
 * The clipboard of `markups` (all copied as they are; their pages may differ). `basePoint`: the
 * picked base point (Copy or Cut with Base Point); absent, the centre of their extent on the first
 * markup's page (Q2).
 */
export function markupClipboard(
  document: Pick<PdfDocument, 'documentId'> & Partial<Pick<PdfDocument, 'records' | 'pages'>>,
  markups: readonly PdfMarkup[],
  basePoint?: PdfClipboardBasePoint,
  /** The plan view the base point is in (`clipboardSourceView`, `./paste-views`), when known. */
  sourceView?: PdfClipboardSourceView | null,
  /** Guide lines copied with them, with their default base point. */
  guides?: { lines: readonly PdfGuideLine[]; centre: Point2 },
): PdfMarkupClipboard | null {
  const lines = guides?.lines ?? []
  if (!markups.length && !lines.length) return null
  const pageId = markups[0]?.pageId ?? lines[0].pageId
  return {
    version: PDF_MARKUP_CLIPBOARD_VERSION,
    documentId: document.documentId,
    pageId,
    basePoint: basePoint
      ? { pageId: basePoint.pageId, point: { x: basePoint.point.x, y: basePoint.point.y } }
      : { pageId, point: markups.length ? markupsCentre(markups) : guides!.centre },
    ...(document.pages ? { pages: clipboardPages(document.pages, [...markups, ...lines]) } : {}),
    markups: structuredClone([...markups]),
    ...(document.records
      ? { measurementTypes: usedMeasurementTypes({ records: document.records }, markups) }
      : {}),
    ...(document.records && markups.some((markup) => markup.markupTypeId)
      ? { markupTypes: usedMarkupTypes({ records: document.records }, markups) }
      : {}),
    ...(document.records?.groups?.length
      ? { groups: wholeGroupTrees(document.records, markups) }
      : {}),
    ...(document.records ? copiedFields({ records: document.records }, markups) : {}),
    copyId: newPdfId(),
    ...(sourceView ? { sourceView: structuredClone(sourceView) } : {}),
    ...(lines.length ? { guideLines: structuredClone([...lines]) } : {}),
  }
}

/**
 * The clipboard of Copy on a text selection: the selection's text box (`textSelectionTextBoxDraft`,
 * made a markup) with the page it lies over as its copy origin, so Paste in place puts it over the
 * source text, under `copyId` and marked `paperSized`.
 */
export function textSelectionClipboard(
  document: Pick<PdfDocument, 'documentId'> & Partial<Pick<PdfDocument, 'records' | 'pages'>>,
  textBox: PdfMarkup,
  copyId: string,
  options: { authorAtPaste?: boolean } = {},
): PdfMarkupClipboard {
  return {
    ...markupClipboard(document, [textBox])!,
    copyId,
    paperSized: true,
    ...(options.authorAtPaste ? { authorAtPaste: true as const } : {}),
  }
}

/** `clipboard` with its markups by `author`, no longer waiting for one (`authorAtPaste`). */
export function clipboardWithAuthor(
  clipboard: PdfMarkupClipboard,
  author: string,
): PdfMarkupClipboard {
  const { authorAtPaste: _authorAtPaste, ...rest } = clipboard
  return { ...rest, markups: clipboard.markups.map((markup) => ({ ...markup, author })) }
}

/** The groups `markups` hold whole, with every group nested in them (`PdfMarkupClipboard.groups`). */
function wholeGroupTrees(
  records: Pick<PdfDocument['records'], 'groups' | 'markups'>,
  markups: readonly PdfMarkup[],
): PdfMarkupGroup[] {
  const index = createPdfGroupIndex(records)
  const { groupIds } = wholeGroupsOf(
    records,
    markups.map((markup) => markup.id),
    index,
  )
  if (!groupIds.length) return []
  const tops = new Set(groupIds)
  return structuredClone(
    records.groups.filter((group) => index.ancestry(group.id).some((id) => tops.has(id))),
  )
}

/** Writes the clipboard (memory, and `localStorage` when there is one). */
export function writeMarkupClipboard(
  clipboard: PdfMarkupClipboard,
  storage: ClipboardStorage | null = browserStorage(),
): void {
  memory = structuredClone(clipboard)
  try {
    storage?.setItem(PDF_MARKUP_CLIPBOARD_KEY, JSON.stringify(clipboard))
  } catch {
    // Quota or a private window: the clipboard stays in this tab's memory.
  }
}

const isPoint = (value: unknown): value is Point2 =>
  !!value &&
  typeof value === 'object' &&
  Number.isFinite((value as Point2).x) &&
  Number.isFinite((value as Point2).y)

const isSourceView = (value: unknown): value is PdfClipboardSourceView => {
  if (!value || typeof value !== 'object') return false
  const view = value as PdfClipboardSourceView
  return (
    typeof view.documentId === 'string' &&
    typeof view.viewId === 'string' &&
    (view.gridPoint === undefined || isPoint(view.gridPoint)) &&
    (view.scale === undefined || (Number.isFinite(view.scale) && view.scale > 0))
  )
}

const isClipboardPage = (value: unknown): value is PdfClipboardPage =>
  !!value &&
  typeof value === 'object' &&
  typeof (value as PdfClipboardPage).id === 'string' &&
  typeof (value as PdfClipboardPage).label === 'string' &&
  Number.isFinite((value as PdfClipboardPage).widthMm) &&
  Number.isFinite((value as PdfClipboardPage).heightMm)

/**
 * A parsed clipboard, or null when the value is not one this build reads (another version than
 * `PDF_MARKUP_CLIPBOARD_VERSION`, or invalid).
 */
export function parseMarkupClipboard(value: unknown): PdfMarkupClipboard | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Partial<PdfMarkupClipboard>
  if (v.version !== PDF_MARKUP_CLIPBOARD_VERSION) return null
  if (typeof v.documentId !== 'string' || typeof v.pageId !== 'string') return null
  const base = v.basePoint
  if (!base || typeof base !== 'object' || typeof base.pageId !== 'string') return null
  if (!isPoint(base.point)) return null
  if (v.guideLines !== undefined && !Array.isArray(v.guideLines)) return null
  if (!Array.isArray(v.markups) || (!v.markups.length && !v.guideLines?.length)) return null
  if (v.pages !== undefined && !(Array.isArray(v.pages) && v.pages.every(isClipboardPage)))
    return null
  if (v.measurementTypes !== undefined && !Array.isArray(v.measurementTypes)) return null
  if (v.markupTypes !== undefined && !Array.isArray(v.markupTypes)) return null
  if (v.groups !== undefined && !Array.isArray(v.groups)) return null
  if (v.fields !== undefined && !Array.isArray(v.fields)) return null
  if (v.copyId !== undefined && typeof v.copyId !== 'string') return null
  if (v.paperSized !== undefined && v.paperSized !== true) return null
  // A copy made on no plan view has no source view (`./paste-views`).
  if (v.sourceView !== undefined && !isSourceView(v.sourceView)) return null
  const known = new Set<string>(PDF_MARKUP_KINDS)
  if (
    !v.markups.every(
      (m) => m && typeof m === 'object' && typeof m.id === 'string' && known.has(m.kind),
    )
  )
    return null
  // A stitch that cannot be read leaves a plain copy.
  if (v.stitch !== undefined && !isClipboardStitch(v.stitch)) {
    const { stitch: _stitch, ...plain } = v
    return plain as PdfMarkupClipboard
  }
  return v as PdfMarkupClipboard
}

/** The clipboard: `localStorage` first (another tab may have copied), then this tab's memory. */
export function readMarkupClipboard(
  storage: ClipboardStorage | null = browserStorage(),
): PdfMarkupClipboard | null {
  try {
    const text = storage?.getItem(PDF_MARKUP_CLIPBOARD_KEY)
    if (text) {
      const parsed = parseMarkupClipboard(JSON.parse(text))
      if (parsed) return parsed
    }
  } catch {
    // Unreadable: fall back to memory.
  }
  return memory ? structuredClone(memory) : null
}

/** Forgets this tab's memory copy (tests). */
export function resetMarkupClipboardMemory(): void {
  memory = null
}

/** One page a paste lands on (Paste Special). */
export interface PdfPastePlacement {
  /** The page the copies go on. */
  pageId: string
  /** From the source page's mm to the target page's mm. */
  transform: Transform2D
  /** Only the markups of these source pages (Aligned to same pages); absent: every markup. */
  sourcePageIds?: readonly string[]
  /** Only the markups with these ids; absent: every markup taken by `sourcePageIds`. */
  markupIds?: readonly string[]
  /**
   * `kept`: boxes sized on paper keep their size and text their turn (`transformedMarkup`'s
   * option), as a paste across views or scales asks; absent: scaled.
   */
  paperSize?: 'kept'
  /** Custom columns whose values are not copied (those tying a markup to a source entry). */
  dropColumnIds?: readonly string[]
  /**
   * The page scale `pageId` is given in the same step when it has none at the paste (a target with
   * no calibration takes the source's through the transform's scale; `placementScaleMutation`).
   */
  setPageScale?: PdfScaleInput
  /** The target view (`LevelView.key`) of a paste to levels (`pasteToViewsPlan`), for its Review. */
  viewKey?: string
}

/** The placement of a plain paste: at the cursor or in place, every markup onto one page. */
export function pastePlacementOf(
  clipboard: Pick<PdfMarkupClipboard, 'basePoint'>,
  target: PdfPasteTarget,
): PdfPastePlacement {
  const transform =
    target.mode === 'cursor'
      ? translation({
          x: target.point.x - clipboard.basePoint.point.x,
          y: target.point.y - clipboard.basePoint.point.y,
        })
      : IDENTITY_TRANSFORM
  return { pageId: target.pageId, transform }
}

/**
 * The markups a paste of `clipboard` into `document` adds (not yet added): new ids and times,
 * unlocked, on the target page, moved so the base point lands on the cursor (or kept in place).
 * Statuses and layers the document lacks fall back to the defaults. Null when the page is unknown.
 */
export function pastedMarkups(
  document: PdfDocument,
  clipboard: PdfMarkupClipboard,
  target: PdfPasteTarget,
  options?: MarkupCommandOptions,
): PdfMarkup[] | null {
  return pastedMarkupsOnPage(document, clipboard, pastePlacementOf(clipboard, target), options)
}

/**
 * The clipboard's markups a placement takes, in clipboard order (`pasteMarkupsMutation` pairs them
 * with the copies to rebuild groups).
 */
export function placementSources(
  clipboard: Pick<PdfMarkupClipboard, 'markups'>,
  placement: Pick<PdfPastePlacement, 'sourcePageIds' | 'markupIds'>,
): PdfMarkup[] {
  const pages = placement.sourcePageIds ? new Set(placement.sourcePageIds) : null
  const ids = placement.markupIds ? new Set(placement.markupIds) : null
  return clipboard.markups.filter(
    (markup) => (!pages || pages.has(markup.pageId)) && (!ids || ids.has(markup.id)),
  )
}

/**
 * The markups one placement adds (`pastedMarkups` for any transform): the clipboard's markups (of
 * `placement.sourcePageIds` and `placement.markupIds` when given) copied onto `placement.pageId`
 * and moved by `placement.transform`. Null when the page is unknown.
 */
export function pastedMarkupsOnPage(
  document: PdfDocument,
  clipboard: Pick<PdfMarkupClipboard, 'markups'>,
  placement: PdfPastePlacement,
  options?: MarkupCommandOptions & { seam?: SeamCopy },
): PdfMarkup[] | null {
  if (!document.pages.some((page) => page.id === placement.pageId)) return null
  const statuses = new Set(document.markupStatuses.map((status) => status.id))
  const layers = new Set(document.layers.map((layer) => layer.id))
  const dropped = placement.dropColumnIds?.length ? new Set(placement.dropColumnIds) : null
  return placementSources(clipboard, placement).map((markup) => {
    const copy = transformedMarkup(
      copiedMarkup(markup, { ...options, pageId: placement.pageId }),
      placement.transform,
      undefined,
      placement.paperSize ? { paperSize: placement.paperSize } : {},
    )
    if (dropped && copy.customValues) {
      const values = Object.fromEntries(
        Object.entries(copy.customValues).filter(([id]) => !dropped.has(id)),
      )
      if (Object.keys(values).length) copy.customValues = values
      else delete copy.customValues
    }
    if (!statuses.has(copy.statusId)) copy.statusId = DEFAULT_MARKUP_STATUS_ID
    // A zone keeps the Zones layer, which the paste seeds (`pasteMarkupsMutation`).
    if (!layers.has(copy.layerId))
      copy.layerId = isZoneMarkup(copy) ? ZONES_LAYER_ID : DEFAULT_MARKUP_LAYER_ID
    return copy
  })
}

/**
 * The page scale a placement gives its page (`PdfPastePlacement.setPageScale`), run in the paste's
 * step before its markups; null when the placement sets none. The page keeps a scale it has by the
 * time the step runs.
 */
export function placementScaleMutation(
  placement: Pick<PdfPastePlacement, 'pageId' | 'setPageScale'>,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> | null {
  const scale = placement.setPageScale
  if (!scale) return null
  const set = setScaleMutation({ kind: 'page' }, [placement.pageId], scale, options)
  return (candidate, base) => {
    if (!pageScaleOf(candidate, placement.pageId)) set(candidate, base)
  }
}

/**
 * Adds pasted markups (`pastedMarkups`) in one step, with the measurement types they need: the
 * clipboard's carried types, or the kind's Default (`adoptMeasurementTypes`).
 */
export function pasteMarkupsMutation(
  markups: readonly PdfMarkup[],
  clipboard: Pick<PdfMarkupClipboard, 'measurementTypes'> &
    Partial<Pick<PdfMarkupClipboard, 'markups' | 'groups' | 'markupTypes' | 'fields'>>,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const copies = structuredClone([...markups])
    adoptMeasurementTypes(candidate, copies, clipboard.measurementTypes)
    // The fields their values are of: the target's, else added (F).
    adoptPastedFieldsMutation(copies, clipboard.fields ?? [])(candidate, base)
    // Markup types by kind and name, the PDF's own winning (MT2; the template's Keep existing).
    adoptMarkupTypes(candidate, copies, clipboard.markupTypes ?? [])
    // `markups` are `pastedMarkups(…, clipboard, …)`: the clipboard's markups, in order.
    const originals =
      clipboard.markups?.length === copies.length
        ? clipboard.markups
        : copies.map((copy) => ({ id: copy.id }))
    // Zones (A7, F12): the Zones layer seeded, their fields adopted as the other markups' (above),
    // choices the target field lacks added with their swatch, a name taken on the page the next.
    if (copies.some((copy) => copy.layerId === ZONES_LAYER_ID)) ensureZonesLayer(candidate)
    addMarkupCopiesMutation(originals, copies, {
      ...options,
      sourceGroups: clipboard.groups ?? [],
    })(candidate, base)
    const zoneIds = new Set(copies.filter(isZoneMarkup).map((copy) => copy.id))
    if (zoneIds.size) {
      adoptPastedZoneFields(candidate, zoneIds, clipboard.fields ?? [], () =>
        markupCommandId(options),
      )
      renameCopiedZones(candidate, zoneIds)
    }
  }
}
