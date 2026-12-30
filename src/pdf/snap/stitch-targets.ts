/**
 * Snaps on the neighbouring sheets of a stitched plan. With Stitch on, the provider offers, beside
 * the active page's targets, those of each neighbour whose cell lies within the snap reach of the
 * cursor: its drawing (read as the active page's is, through the same `PdfSnapContent` with the
 * neighbour's page id) and its markups, each mapped into the active page's mm by the neighbour's
 * fit (`StitchNeighbour.transform`, `viewToView`). A neighbour's targets are clipped to its own
 * cell, so a hidden title block or the part of the sheet the active one covers is never offered;
 * the active page's targets are clipped to its cell likewise while a neighbour is near, since the
 * pane then accepts points on both.
 *
 * Only members near the cursor are read (their linework lazily, cached per page by the linework
 * cache as the active page's is); a member off screen is never near the cursor, so nothing of it is
 * read. A snapped point is in the active page's mm.
 *
 * Pure, no React.
 */
import type { SnapPointTarget, SnapSegmentTarget } from '../../editor/snap/inference'
import { mirrorCurve, type SketchCurve } from '../../geometry/sketch/curves'
import { type Point2, pointInPolygon } from '../../geometry/vec2'
import type { FitTransform } from '../drawing-index/view-fits'
import type { StitchView } from '../overlay/stitch-view'
import { applySheetTransform, invertSheetTransform } from '../project/sheet-links'
import type { PdfSnapReference } from './reference'
import { newSink, type PdfTargetSink } from './sink'

/** A cell: a shell with its holes (the asides taken out), in one page's mm. */
export interface PdfSnapCell {
  polygon: readonly Point2[]
  holes: readonly (readonly Point2[])[]
}

interface Box {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** A neighbour as the snap provider reads it. */
export interface PdfSnapNeighbour {
  pageId: string
  /** Prefix of its target keys, unique among the plan's members (`st<n>:`). */
  keyPrefix: string
  /** Page mm of the neighbour to page mm of the active page. */
  toActive: FitTransform
  /** Page mm of the active page to page mm of the neighbour. */
  fromActive: FitTransform
  /** Active page mm per neighbour page mm. */
  scale: number
  /** Its cell in its own page mm. */
  cell: PdfSnapCell
  /** Its cell in the active page's mm. */
  cellActive: PdfSnapCell
  /** The box of `cellActive`, for the reach test. */
  boxActive: Box
}

/** A stitched pane's snap frame: the active sheet's cell and the neighbours, all on one PDF. */
export interface PdfSnapStitch {
  /** The active sheet's cell, active page mm. */
  cell: PdfSnapCell
  neighbours: readonly PdfSnapNeighbour[]
}

/** Whether `point` lies in `cell` (in its shell, in none of its holes). */
export const inSnapCell = (cell: PdfSnapCell, point: Point2): boolean =>
  pointInPolygon(point, cell.polygon) && !cell.holes.some((hole) => pointInPolygon(point, hole))

const boxOf = (points: readonly Point2[]): Box => {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of points) {
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }
  return { minX, minY, maxX, maxY }
}

const stitches = new WeakMap<StitchView, PdfSnapStitch>()

/**
 * The snap frame of a stitched view (`stitchViewOf`): its neighbours on the active sheet's PDF
 * (a group across separate PDFs keeps its own refusal), one object per view so the provider's
 * clip caches hold.
 */
export function pdfSnapStitchOf(view: StitchView): PdfSnapStitch {
  const cached = stitches.get(view)
  if (cached) return cached
  const neighbours: PdfSnapNeighbour[] = []
  view.neighbours.forEach((each, n) => {
    if (each.member.documentId !== view.member.documentId) return
    const fromActive = invertSheetTransform(each.transform)
    if (!fromActive || !(each.scale > 0)) return
    const map = (point: Point2) => applySheetTransform(each.transform, point)
    const polygon = each.pageMm.map(map)
    neighbours.push({
      pageId: each.member.pageId,
      keyPrefix: `st${n}:`,
      toActive: each.transform,
      fromActive,
      scale: each.scale,
      cell: { polygon: each.pageMm, holes: each.holesPageMm },
      cellActive: { polygon, holes: each.holesPageMm.map((hole) => hole.map(map)) },
      boxActive: boxOf(polygon),
    })
  })
  const stitch: PdfSnapStitch = { cell: { polygon: view.polygon, holes: view.holes }, neighbours }
  stitches.set(view, stitch)
  return stitch
}

/**
 * `PdfSnapContent.stitch` over the pane's stitched view, read at each query (`viewOf`, null while
 * Stitch is off): the frame for the active sheet's page, none for another page.
 */
export function stitchSnapSource(
  viewOf: () => StitchView | null | undefined,
): (pageId: string) => PdfSnapStitch | null {
  return (pageId) => {
    const view = viewOf()
    return view && view.member.pageId === pageId ? pdfSnapStitchOf(view) : null
  }
}

/** The neighbours whose cell comes within `reach` of `point` (active page mm). */
export const snapNeighboursNear = (
  stitch: PdfSnapStitch,
  point: Point2,
  reach: number,
): PdfSnapNeighbour[] =>
  stitch.neighbours.filter(
    ({ boxActive: box }) =>
      point.x >= box.minX - reach &&
      point.x <= box.maxX + reach &&
      point.y >= box.minY - reach &&
      point.y <= box.maxY + reach,
  )

/**
 * The targets of `sink` that can answer at `at` (within `reach`): points within it, segments whose
 * extent (an arc piece's with its bulge) comes within it. A neighbour offers no far tracking lines.
 */
export function sinkNear(sink: PdfTargetSink, at: Point2, reach: number): PdfTargetSink {
  const points = sink.points.filter(
    (target) =>
      Math.abs(target.point.x - at.x) <= reach && Math.abs(target.point.y - at.y) <= reach,
  )
  const segments = sink.segments.filter((segment) => {
    const pad =
      reach +
      (segment.curve
        ? Math.hypot(segment.end.x - segment.start.x, segment.end.y - segment.start.y)
        : 0)
    return (
      segment.infinite ||
      (at.x >= Math.min(segment.start.x, segment.end.x) - pad &&
        at.x <= Math.max(segment.start.x, segment.end.x) + pad &&
        at.y >= Math.min(segment.start.y, segment.end.y) - pad &&
        at.y <= Math.max(segment.start.y, segment.end.y) + pad)
    )
  })
  return { ...sink, points, segments }
}

/** Parameters along `a`→`b` where it crosses an edge of `ring`. */
function crossings(a: Point2, b: Point2, ring: readonly Point2[], out: number[]): void {
  const dx = b.x - a.x
  const dy = b.y - a.y
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const p = ring[j]
    const q = ring[i]
    const ex = q.x - p.x
    const ey = q.y - p.y
    const denom = dx * ey - dy * ex
    if (Math.abs(denom) < 1e-12) continue
    const t = ((p.x - a.x) * ey - (p.y - a.y) * ex) / denom
    const u = ((p.x - a.x) * dy - (p.y - a.y) * dx) / denom
    if (t > 0 && t < 1 && u >= 0 && u <= 1) out.push(t)
  }
}

const lerp = (a: Point2, b: Point2, t: number): Point2 => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
})

/** Pieces shorter than this are dropped, page mm. */
const MIN_PIECE_MM = 1e-6

/** The parts of the straight `a`→`b` inside `cell`, as parameter intervals; null: all of it. */
function insideIntervals(a: Point2, b: Point2, cell: PdfSnapCell): [number, number][] | null {
  const ts: number[] = []
  crossings(a, b, cell.polygon, ts)
  for (const hole of cell.holes) crossings(a, b, hole, ts)
  if (!ts.length) return inSnapCell(cell, lerp(a, b, 0.5)) ? null : []
  ts.sort((x, y) => x - y)
  const cuts = [0, ...ts, 1]
  const length = Math.hypot(b.x - a.x, b.y - a.y)
  const out: [number, number][] = []
  for (let k = 0; k + 1 < cuts.length; k++) {
    const [t0, t1] = [cuts[k], cuts[k + 1]]
    if ((t1 - t0) * length <= MIN_PIECE_MM) continue
    if (!inSnapCell(cell, lerp(a, b, (t0 + t1) / 2))) continue
    const last = out[out.length - 1]
    if (last && Math.abs(last[1] - t0) < 1e-12) last[1] = t1
    else out.push([t0, t1])
  }
  return out.length === 1 && out[0][0] === 0 && out[0][1] === 1 ? null : out
}

/** How a sink is placed: clipped to `cell` (its own page mm), then mapped, keys prefixed. */
interface Placement {
  cell: PdfSnapCell
  transform?: FitTransform
  keyPrefix?: string
}

/** The similarity's scale, whether it mirrors, and a point map (identity without a transform). */
function mapper(transform: FitTransform | undefined) {
  if (!transform) return { map: (p: Point2) => p, scale: 1, mirror: false }
  const [a, b, c, d] = transform
  return {
    map: (p: Point2) => applySheetTransform(transform, p),
    scale: Math.sqrt(Math.abs(a * d - b * c)),
    mirror: a * d - b * c < 0,
  }
}

// PDF markups hold no splines; a spline would mirror across its chord all the same.
const mirroredCurve = (curve: SketchCurve): SketchCurve => mirrorCurve(curve)

/**
 * `sink` clipped to `placement.cell` and mapped by its transform (the active page's own sink is
 * clipped only): points outside the cell go, a straight segment keeps its parts inside (a cut part
 * offers no midpoint nor construction lines, which would stand on its cut ends), a curve piece
 * stays only with both ends inside. References follow the targets.
 */
export function placeSink(sink: PdfTargetSink, placement: Placement): PdfTargetSink {
  const { cell, keyPrefix = '' } = placement
  const { map, scale, mirror } = mapper(placement.transform)
  const out = newSink()
  const key = (k: string) => keyPrefix + k
  const mapped = new Map<PdfSnapReference, PdfSnapReference>()
  const reference = (k: string): PdfSnapReference | undefined => {
    const found = sink.references.get(k)
    if (!found || !placement.transform) return found
    let moved = mapped.get(found)
    if (!moved) {
      const id = key(found.id)
      if (found.kind === 'segment')
        moved = { ...found, id, start: map(found.start), end: map(found.end) }
      else {
        const center = map(found.center)
        const start = map({
          x: found.center.x + found.radiusMm * Math.cos(found.startAngle),
          y: found.center.y + found.radiusMm * Math.sin(found.startAngle),
        })
        moved = {
          ...found,
          id,
          center,
          radiusMm: found.radiusMm * scale,
          startAngle: Math.atan2(start.y - center.y, start.x - center.x),
          sweep: mirror ? -found.sweep : found.sweep,
        }
      }
      mapped.set(found, moved)
    }
    return moved
  }
  const classes = sink.classes?.size ? new Map<string, number>() : null
  const carry = (from: string, to: string) => {
    const ref = reference(from)
    if (ref) out.references.set(to, ref)
    const value = sink.classes?.get(from)
    if (classes && value !== undefined) classes.set(to, value)
  }
  for (const target of sink.points) {
    if (!inSnapCell(cell, target.point)) continue
    const point: SnapPointTarget = { ...target, key: key(target.key), point: map(target.point) }
    out.points.push(point)
    carry(target.key, point.key)
  }
  for (const segment of sink.segments) {
    const moved = (
      start: Point2,
      end: Point2,
      extra: Partial<SnapSegmentTarget>,
      k = segment.key,
    ) => {
      const target: SnapSegmentTarget = {
        ...segment,
        ...extra,
        key: key(k),
        sourceId: keyPrefix + (k === segment.key ? segment.sourceId : k),
        start: map(start),
        end: map(end),
        ...(segment.curve && mirror ? { curve: mirroredCurve(segment.curve) } : {}),
      }
      out.segments.push(target)
      carry(segment.key, target.key)
    }
    if (segment.infinite) {
      moved(segment.start, segment.end, {})
      continue
    }
    if (segment.curve) {
      if (inSnapCell(cell, segment.start) && inSnapCell(cell, segment.end))
        moved(segment.start, segment.end, {})
      continue
    }
    const parts = insideIntervals(segment.start, segment.end, cell)
    if (!parts) {
      moved(segment.start, segment.end, {})
      continue
    }
    parts.forEach(([t0, t1], n) =>
      moved(
        lerp(segment.start, segment.end, t0),
        lerp(segment.start, segment.end, t1),
        { midpoint: false, projections: false, equalSpan: false },
        `${segment.key}~p${n}`,
      ),
    )
  }
  if (classes?.size) out.classes = classes
  return out
}

const clipped = new WeakMap<PdfTargetSink, WeakMap<PdfSnapCell, PdfTargetSink>>()

/** `placeSink` of the active page's own sink, clipped only; cached per sink and cell. */
export function clipSinkToCell(sink: PdfTargetSink, cell: PdfSnapCell): PdfTargetSink {
  let byCell = clipped.get(sink)
  if (!byCell) {
    byCell = new WeakMap()
    clipped.set(sink, byCell)
  }
  let out = byCell.get(cell)
  if (!out) {
    out = placeSink(sink, { cell })
    byCell.set(cell, out)
  }
  return out
}
