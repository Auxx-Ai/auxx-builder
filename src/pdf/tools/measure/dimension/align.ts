/**
 * Dimension line alignment: while a Linear string is placed or its line is dragged, its dimension
 * line snaps onto the line of a parallel dimension already on the page, so strings line up at one
 * height as in Revit, or one row (the type's Snap distance) beside it.
 *
 * - **Your dimensions:** the dimension line of every Length measurement on the page, on shown
 *   layers and not hidden by the tab, except the string being placed (it has no saved segment yet)
 *   or dragged (`exceptIds`).
 * - **Printed dimensions:** the PDF's dimension lines (`SNAP_CLASS.dimension`), at every zoom and
 *   under every Snap to annotation choice: placing a dimension is the one step where the drawing's
 *   dimensions are what the user aims at (the placement override). Strokes shorter than
 *   `shortStrokePx` on screen (ticks) are left out.
 *
 * Only parallel lines count (`parallelDirections`). Each is converted to the string's frame (its
 * offset as `offsetOf`, its span from its ends projected on the line) and the shared core
 * (`dimensionLineSnap`) picks: the same line along its infinite line (R17), or a row at
 * `rowSpacingMm` (page mm are paper mm) where the spans overlap (DLS8). Point snaps never move the
 * line. Alt keeps the line free (the callers skip this).
 *
 * Pure. A gesture reads its candidates once (`dimensionLineCandidates`, DLS10) and each move calls
 * `snapDimensionLine`; `alignDimensionLine` does both, for the Measure tool's `moved` and click.
 */
import { PDF_SNAP_RELEVANCE } from '../../../../config/pdf-policy'
import {
  DIMENSION_LINE_SNAP_LABEL,
  DIMENSION_ROW_SNAP_LABEL,
  type DimensionLineCandidate,
  dimensionLineSnap,
} from '../../../../geometry/dimension-line-snap'
import { addScaled, cross, dot, perpendicular, type Point2, sub } from '../../../../geometry/vec2'
import type { PdfDocument } from '../../../model/document'
import { pdfDimensionSnapDistanceMm } from '../../../model/dimension-snap-distance'
import type { PdfSnapContent } from '../../../snap/content'
import { SNAP_CLASS } from '../../../snap/snap-class'
import type { LineworkIndex } from '../../../view/linework-cache'
import { lengthLinePoint, type MeasureStringLine, parallelDirections } from './geometry'

export { DIMENSION_LINE_SNAP_LABEL, DIMENSION_ROW_SNAP_LABEL }
/** R17's name of the same-line label, kept for its importers. */
export const DIMENSION_ALIGNED_LABEL = DIMENSION_LINE_SNAP_LABEL

/** Where the candidates come from: the page, its shown layers and the tab's content. */
export interface DimensionLineSourceQuery {
  document: PdfDocument
  pageId: string
  hiddenLayerIds?: ReadonlySet<string>
  content?: PdfSnapContent
  mmPerPixel: number
}

export interface DimensionAlignQuery extends DimensionLineSourceQuery {
  /** The string's line (witness positions from `origin` along `direction`). */
  line: MeasureStringLine
  /** The string's witness positions along the line. */
  positions: readonly number[]
  /** The offset the cursor gives, mm (`lengthOffsetAt`). */
  offsetMm: number
  /** Within this distance of the cursor's offset a line is taken, mm (the snap radius). */
  toleranceMm: number
  /** The string's measurement type: its Snap distance spaces the rows. */
  typeId?: string
  /** The row spacing, page mm; absent: the type's Snap distance (`pdfDimensionSnapDistanceMm`). */
  rowSpacingMm?: number
  /** Length measurements left out (the string being dragged). */
  exceptIds?: ReadonlySet<string>
}

/** A parallel dimension line in the string's frame (`dimensionLineSnap`'s candidate). */
export interface DimensionAlignCandidate extends DimensionLineCandidate {
  span: readonly [number, number]
  source: 'measurement' | 'linework'
}

export interface DimensionAlignment {
  offsetMm: number
  /** `line`: onto the other dimension's line; `row`: one Snap distance beside it. */
  kind: 'line' | 'row'
  /** A guide along the snapped line over the other dimension and the string, page mm. */
  guide: { start: Point2; end: Point2 }
  /** A row: a short tie across from the other dimension's line to the snapped line, page mm. */
  tie: { start: Point2; end: Point2 } | null
  source: DimensionAlignCandidate['source']
}

/** The status bar's label of a snapped line (DLS9). */
export const dimensionAlignmentLabel = (alignment: Pick<DimensionAlignment, 'kind'>): string =>
  alignment.kind === 'row' ? DIMENSION_ROW_SNAP_LABEL : DIMENSION_LINE_SNAP_LABEL

/** The aligned offset of the string's dimension line, or null when no parallel line is near. */
export function alignDimensionLine(query: DimensionAlignQuery): DimensionAlignment | null {
  return snapDimensionLine({
    ...query,
    rowSpacingMm: query.rowSpacingMm ?? pdfDimensionSnapDistanceMm(query.document, query.typeId),
    candidates: dimensionLineCandidates(query, query.line, query.exceptIds),
  })
}

/**
 * The parallel dimension lines of the page in the frame of `line`, measurements first, then the
 * printed ones (the order R17 breaks ties by). Read once per gesture.
 */
export function dimensionLineCandidates(
  query: DimensionLineSourceQuery,
  line: MeasureStringLine,
  exceptIds?: ReadonlySet<string>,
): DimensionAlignCandidate[] {
  const out: DimensionAlignCandidate[] = []
  const along = (point: Point2) => dot(sub(point, line.origin), line.direction)
  const add = (
    start: Point2,
    end: Point2,
    source: DimensionAlignCandidate['source'],
    id?: string,
  ) => {
    const d = sub(end, start)
    const length = Math.hypot(d.x, d.y)
    if (!(length > 0)) return
    if (!parallelDirections(line.direction, { x: d.x / length, y: d.y / length })) return
    const s = along(start),
      e = along(end)
    out.push({
      offset: offsetOf(line, start),
      span: [Math.min(s, e), Math.max(s, e)],
      source,
      ...(id !== undefined ? { id } : {}),
    })
  }
  for (const c of measurementLines(query, exceptIds)) add(c.start, c.end, 'measurement', c.id)
  for (const c of printedDimensionLines(query)) add(c.start, c.end, 'linework')
  return out
}

export interface DimensionLineSnapInput {
  line: MeasureStringLine
  positions: readonly number[]
  offsetMm: number
  toleranceMm: number
  rowSpacingMm: number
  candidates: readonly DimensionAlignCandidate[]
  /** Candidates of these ids are skipped (the segments a drag moves). */
  exceptIds?: ReadonlySet<string>
}

/** The snapped offset among candidates read before (`dimensionLineCandidates`); null: none near. */
export function snapDimensionLine(input: DimensionLineSnapInput): DimensionAlignment | null {
  const { line, positions, exceptIds } = input
  if (!positions.length) return null
  const span: readonly [number, number] = [Math.min(...positions), Math.max(...positions)]
  const candidates = exceptIds?.size
    ? input.candidates.filter((c) => c.id === undefined || !exceptIds.has(c.id))
    : input.candidates
  const snap = dimensionLineSnap({
    offset: input.offsetMm,
    span,
    tolerance: input.toleranceMm,
    rowSpacing: input.rowSpacingMm,
    candidates,
  })
  if (!snap) return null
  const target = snap.candidate as DimensionAlignCandidate
  const across = perpendicular(line.direction)
  const at = (offset: number, t: number) =>
    addScaled(addScaled(line.origin, across, offset), line.direction, t)
  // The tie stands in the middle of where the two spans overlap.
  const lo = Math.max(span[0], target.span[0]),
    hi = Math.min(span[1], target.span[1])
  const t = lo <= hi ? (lo + hi) / 2 : (span[0] + span[1]) / 2
  return {
    offsetMm: snap.offset,
    kind: snap.kind,
    guide: { start: at(snap.offset, snap.guideSpan[0]), end: at(snap.offset, snap.guideSpan[1]) },
    tie: snap.kind === 'row' ? { start: at(target.offset, t), end: at(snap.offset, t) } : null,
    source: target.source,
  }
}

/** The signed offset of `point` from the string's line (positive to the left of its direction). */
const offsetOf = (line: MeasureStringLine, point: Point2): number =>
  cross(line.direction, sub(point, line.origin))

interface Segment {
  start: Point2
  end: Point2
  id?: string
}

/** The dimension lines of the page's Length measurements. */
function measurementLines(
  query: DimensionLineSourceQuery,
  exceptIds?: ReadonlySet<string>,
): Segment[] {
  const hidden = query.hiddenLayerIds
  const concealed = query.content?.concealedIds?.() ?? null
  const out: Segment[] = []
  for (const markup of query.document.records.markups) {
    if (markup.kind !== 'measure-length' || markup.pageId !== query.pageId) continue
    if (hidden?.has(markup.layerId) || concealed?.has(markup.id) || exceptIds?.has(markup.id))
      continue
    const { a, b, offsetMm } = markup.geometry
    const start = lengthLinePoint(a, b, offsetMm)
    out.push({ start, end: addScaled(start, sub(b, a), 1), id: markup.id })
  }
  return out
}

/** The shown dimension-class segments of a page's linework, per index and classes. */
const dimensionSegments = new WeakMap<LineworkIndex, WeakMap<Uint8Array, Int32Array>>()

function dimensionSegmentsOf(index: LineworkIndex, classes: Uint8Array): Int32Array {
  let byClasses = dimensionSegments.get(index)
  if (!byClasses) {
    byClasses = new WeakMap()
    dimensionSegments.set(index, byClasses)
  }
  let found = byClasses.get(classes)
  if (!found) {
    const ids: number[] = []
    const n = Math.min(classes.length, index.linework.segmentCount)
    for (let i = 0; i < n; i++)
      if (classes[i] === SNAP_CLASS.dimension && index.visible[i]) ids.push(i)
    found = Int32Array.from(ids)
    byClasses.set(classes, found)
  }
  return found
}

/** The PDF's dimension lines on the page, without strokes too short on screen (ticks). */
function printedDimensionLines(query: DimensionLineSourceQuery): Segment[] {
  const state = query.content?.linework?.(query.pageId)
  const classes = query.content?.snapClasses?.(query.pageId)
  if (state?.status !== 'ready' || !classes) return []
  const { coords } = state.index.linework
  const minimumMm = PDF_SNAP_RELEVANCE.shortStrokePx * query.mmPerPixel
  const out: Segment[] = []
  for (const i of dimensionSegmentsOf(state.index, classes)) {
    const start = { x: coords[4 * i], y: coords[4 * i + 1] }
    const end = { x: coords[4 * i + 2], y: coords[4 * i + 3] }
    if (Math.hypot(end.x - start.x, end.y - start.y) < minimumMm) continue
    out.push({ start, end })
  }
  return out
}
