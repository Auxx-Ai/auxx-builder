/**
 * Freehand strokes (pen and highlighter): the drawing tool samples pointer moves, drops points that
 * change nothing visible (`simplifyStroke`); the signature pad rounds off the corners of its
 * sampling (`smoothStroke`). `smoothInk` is the pen's smoothing by its Smoothing slider: a markup
 * saves its strokes as drawn with the slider's value (`PdfInkDrawn`, PS13) and the strokes it shows
 * and exports are `smoothInk` of them (`inkGeometry`), so a new value re-smooths from the drawn
 * points.
 */
import { PDF_FREEHAND } from '../../../config/pdf-policy'
import type { Point2 } from '../../../geometry/vec2'
import { distance, pointSegmentDistance } from '../../../geometry/vec2'
import { CSS_PX_PER_PAPER_MM } from '../../../units/paper'
import type { PdfInkDrawn, PdfInkGeometry } from '../../model/markup'
import { MARKUP_GEOMETRY } from './policy'

/**
 * The mm of one CSS px at 100 % zoom (the same for every page: page mm are paper mm): the scale of
 * strokes drawn without a pointer (the agent's) and of strokes saved before their zoom was (PS19).
 */
export const INK_MM_PER_PIXEL = 1 / CSS_PX_PER_PAPER_MM

/**
 * Ramer–Douglas–Peucker: the fewest points of `points` within `toleranceMm` of the stroke. The
 * first and last points are kept; a stroke of two points or fewer comes back as a copy.
 */
export function simplifyStroke(points: readonly Point2[], toleranceMm: number): Point2[] {
  if (points.length <= 2 || !(toleranceMm > 0)) return points.map((p) => ({ x: p.x, y: p.y }))
  const keep = new Uint8Array(points.length)
  keep[0] = keep[points.length - 1] = 1
  const stack: [number, number][] = [[0, points.length - 1]]
  while (stack.length) {
    const [first, last] = stack.pop()!
    let worst = -1
    let index = -1
    for (let i = first + 1; i < last; i++) {
      const d = pointSegmentDistance(points[i], points[first], points[last])
      if (d > worst) {
        worst = d
        index = i
      }
    }
    if (index >= 0 && worst > toleranceMm) {
      keep[index] = 1
      stack.push([first, index], [index, last])
    }
  }
  return points.filter((_, i) => keep[i]).map((p) => ({ x: p.x, y: p.y }))
}

/**
 * Chaikin corner cutting, `iterations` times; the stroke keeps its first and last points. Each
 * pass roughly doubles the points, so simplify afterwards.
 */
export function smoothStroke(points: readonly Point2[], iterations = 1): Point2[] {
  let current = points.map((p) => ({ x: p.x, y: p.y }))
  for (let pass = 0; pass < iterations && current.length > 2; pass++)
    current = chaikinPass(current, 0.25)
  return current
}

/**
 * One Chaikin pass cutting each segment at `cut` from both ends (0.25 is Chaikin's own; less is a
 * part of a pass: its points lie that far towards where the full pass puts them, PS5). The first
 * and last points stay.
 */
function chaikinPass(points: readonly Point2[], cut: number): Point2[] {
  if (points.length <= 2) return points.map((p) => ({ x: p.x, y: p.y }))
  const next: Point2[] = [{ x: points[0].x, y: points[0].y }]
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]
    const b = points[i + 1]
    if (i > 0) next.push({ x: a.x + (b.x - a.x) * cut, y: a.y + (b.y - a.y) * cut })
    if (i + 2 < points.length) next.push({ x: b.x + (a.x - b.x) * cut, y: b.y + (a.y - b.y) * cut })
  }
  const last = points[points.length - 1]
  next.push({ x: last.x, y: last.y })
  return next
}

/**
 * The indices of the stroke's kept corners (PS6): points where the direction from the point
 * `spanMm` back along the stroke to the one `spanMm` ahead turns by more than `keepRad`, the
 * sharpest of each run of such points.
 */
function cornerIndices(points: readonly Point2[], keepRad: number, spanMm: number): number[] {
  const n = points.length
  const along = new Float64Array(n)
  for (let i = 1; i < n; i++) along[i] = along[i - 1] + distance(points[i - 1], points[i])
  const corners: { index: number; turn: number }[] = []
  let back = 0
  let ahead = 0
  for (let i = 1; i + 1 < n; i++) {
    while (back + 1 < i && along[i] - along[back + 1] >= spanMm) back++
    if (ahead <= i) ahead = i + 1
    while (ahead + 1 < n && along[ahead] - along[i] < spanMm) ahead++
    const p = points[i]
    const ax = p.x - points[back].x
    const ay = p.y - points[back].y
    const bx = points[ahead].x - p.x
    const by = points[ahead].y - p.y
    if ((ax === 0 && ay === 0) || (bx === 0 && by === 0)) continue
    const turn = Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by))
    if (turn <= keepRad) continue
    const last = corners.at(-1)
    if (last && along[i] - along[last.index] < spanMm) {
      if (turn > last.turn) corners[corners.length - 1] = { index: i, turn }
    } else corners.push({ index: i, turn })
  }
  return corners.map((corner) => corner.index)
}

/** The slider value clamped to 0 to 100; anything not finite is 0. */
const clampSmoothing = (smoothing: number): number =>
  Number.isFinite(smoothing) ? Math.min(100, Math.max(0, smoothing)) : 0

/**
 * `points` resampled at an even `spacingMm` along the stroke, the first and last points kept: the
 * last interval is the remainder, at most `spacingMm`.
 */
export function resampleStroke(points: readonly Point2[], spacingMm: number): Point2[] {
  const first = points[0]
  const out: Point2[] = [{ x: first.x, y: first.y }]
  let carried = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    const length = distance(a, b)
    if (!(length > 0)) continue
    let at = spacingMm - carried
    while (at < length) {
      const t = at / length
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
      at += spacingMm
    }
    carried = length - (at - spacingMm)
  }
  const last = points[points.length - 1]
  if (out.length === 1 || distance(out[out.length - 1], last) > spacingMm * 1e-6)
    out.push({ x: last.x, y: last.y })
  else out[out.length - 1] = { x: last.x, y: last.y }
  return out
}

/**
 * One pass of a moving average over evenly spaced points: each point the mean of the `half` points
 * on each side, fewer near the ends (as many as there are on the shorter side), so the ends stay
 * where they are and the window never leans to one side.
 */
function averagePass(points: readonly Point2[], half: number): Point2[] {
  const n = points.length
  const sumX = new Float64Array(n + 1)
  const sumY = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) {
    sumX[i + 1] = sumX[i] + points[i].x
    sumY[i + 1] = sumY[i] + points[i].y
  }
  return points.map((p, i) => {
    const k = Math.min(half, i, n - 1 - i)
    if (k <= 0) return { x: p.x, y: p.y }
    const count = 2 * k + 1
    return {
      x: (sumX[i + k + 1] - sumX[i - k]) / count,
      y: (sumY[i + k + 1] - sumY[i - k]) / count,
    }
  })
}

/**
 * Distance-based averaging of one piece between pinned points (PS14): simplified as at 0, resampled
 * every `PDF_FREEHAND.resamplePx`, then two moving-average passes whose windows together reach
 * `radiusMm` along the stroke on each side (a triangle-weighted mean, smoother than one box). The
 * first and last points stay.
 */
function averagedPiece(points: readonly Point2[], radiusMm: number, mmPerPixel: number): Point2[] {
  const spacing = PDF_FREEHAND.resamplePx * mmPerPixel
  const half = Math.round(radiusMm / spacing / 2)
  if (half < 1 || points.length < 2) return points.map((p) => ({ x: p.x, y: p.y }))
  // The pixel staircase of mouse samples taken out first (today's simplify), so the distance along
  // the stroke is the line's and not the staircase's, which is longer and would shrink the radius.
  const even = resampleStroke(
    simplifyStroke(points, MARKUP_GEOMETRY.inkSimplifyPx * mmPerPixel),
    spacing,
  )
  return averagePass(averagePass(even, half), half)
}

/**
 * The pen's smoothing of a drawn stroke by the Smoothing slider, shared by the pen and highlighter
 * on release, the Smoothing slider of selected strokes and the agent. `smoothing` 0 is the plain
 * simplify at `MARKUP_GEOMETRY.inkSimplifyPx` the pen always did. Above it the stroke is cut at its
 * pinned points (the ends, its straight segments' ends and its kept corners, turns over
 * `PDF_FREEHAND.cornerKeepDeg`), each free piece averaged along the stroke within a radius growing
 * with the slider to `maxRadiusPx` at 100 (`averagedPiece`), and the result simplified at
 * `smoothSimplifyPx`, fine enough that curves stay round. Straight segments (`straight`: indices
 * `i` of segments from point `i` to `i + 1`, Shift, PS16 to PS18) are kept as they are at every
 * value. `mmPerPixel`: page mm per CSS px the stroke was drawn at, so the radius is screen px at
 * that zoom (PS19).
 */
export function smoothInk(
  points: readonly Point2[],
  smoothing: number,
  mmPerPixel: number,
  straight: readonly number[] = [],
): Point2[] {
  const amount = clampSmoothing(smoothing)
  const radiusMm = ((PDF_FREEHAND.maxRadiusPx * amount) / 100) * mmPerPixel
  const keepRad = (PDF_FREEHAND.cornerKeepDeg * Math.PI) / 180
  const spanMm = PDF_FREEHAND.cornerSpanPx * mmPerPixel
  const free = (piece: readonly Point2[]): Point2[] => {
    if (amount <= 0 || piece.length <= 2)
      return simplifyStroke(piece, MARKUP_GEOMETRY.inkSimplifyPx * mmPerPixel)
    const joined: Point2[] = []
    let from = 0
    for (const to of [...cornerIndices(piece, keepRad, spanMm), piece.length - 1]) {
      const part = averagedPiece(piece.slice(from, to + 1), radiusMm, mmPerPixel)
      joined.push(...(joined.length ? part.slice(1) : part))
      from = to
    }
    return simplifyStroke(joined, PDF_FREEHAND.smoothSimplifyPx * mmPerPixel)
  }
  const segments = [...new Set(straight)]
    .filter((i) => Number.isInteger(i) && i >= 0 && i + 1 < points.length)
    .sort((a, b) => a - b)
  const out: Point2[] = []
  const add = (piece: readonly Point2[]) => out.push(...(out.length ? piece.slice(1) : piece))
  let from = 0
  for (const i of segments) {
    if (i > from) add(free(points.slice(from, i + 1)))
    add([points[i], points[i + 1]].map((p) => ({ x: p.x, y: p.y })))
    from = i + 1
  }
  if (from < points.length - 1 || !out.length) add(free(points.slice(from)))
  return out
}

/**
 * `points` with their straight segments (`straight`, as `smoothInk` takes them) simplified within
 * `toleranceMm` between the straight segments, which stay; the indices of the segments in the
 * result. For the strokes as drawn, kept a little lighter than the raw samples.
 */
export function simplifyDrawnStroke(
  points: readonly Point2[],
  straight: readonly number[],
  toleranceMm: number,
): { points: Point2[]; straight: number[] } {
  const out: Point2[] = []
  const kept: number[] = []
  const add = (piece: readonly Point2[]) => out.push(...(out.length ? piece.slice(1) : piece))
  let from = 0
  for (const i of straight) {
    if (i < from || i + 1 >= points.length) continue
    if (i > from) add(simplifyStroke(points.slice(from, i + 1), toleranceMm))
    else if (!out.length) out.push({ x: points[i].x, y: points[i].y })
    kept.push(out.length - 1)
    out.push({ x: points[i + 1].x, y: points[i + 1].y })
    from = i + 1
  }
  if (from < points.length - 1) add(simplifyStroke(points.slice(from), toleranceMm))
  return { points: out, straight: kept }
}

/**
 * A pen or highlighter markup's strokes as drawn (PS13): its `drawn`, or for strokes without them
 * (saved before schema 44, imported `Ink`, the agent's points) the strokes themselves at smoothing 0
 * and 100 % zoom (PS19). A `drawn` whose stroke count no longer matches is read the same way.
 */
export function inkDrawn(geometry: PdfInkGeometry): PdfInkDrawn {
  const drawn = geometry.drawn
  if (drawn && drawn.strokes.length === geometry.strokes.length) return drawn
  return {
    strokes: geometry.strokes,
    straight: geometry.strokes.map(() => []),
    smoothing: 0,
    mmPerPixel: INK_MM_PER_PIXEL,
  }
}

/**
 * The geometry of strokes as drawn: `strokes` derived by `smoothInk` at the drawn smoothing (a
 * stroke that would come back with fewer than two points keeps its drawn points), `drawn` kept.
 */
export function inkGeometry(drawn: PdfInkDrawn): PdfInkGeometry {
  return {
    strokes: drawn.strokes.map((stroke, i) => {
      const smoothed = smoothInk(stroke, drawn.smoothing, drawn.mmPerPixel, drawn.straight[i])
      return smoothed.length >= 2 ? smoothed : stroke.map((p) => ({ x: p.x, y: p.y }))
    }),
    drawn: structuredClone(drawn),
  }
}

/**
 * The geometry with a new Smoothing (PS13): `strokes` derived again from the strokes as drawn
 * (never from the smoothed ones).
 */
export const inkGeometryWithSmoothing = (
  geometry: PdfInkGeometry,
  smoothing: number,
): PdfInkGeometry => inkGeometry({ ...inkDrawn(geometry), smoothing: clampSmoothing(smoothing) })

/**
 * The geometry with every point (shown and drawn) through `map` (Move, Rotate, Scale, Mirror and
 * paste), the drawn mm per px scaled by `factor` so the smoothing radius keeps its size against the
 * stroke (PS19).
 */
export function mappedInkGeometry(
  geometry: PdfInkGeometry,
  map: (point: Point2) => Point2,
  factor = 1,
): PdfInkGeometry {
  const strokes = geometry.strokes.map((stroke) => stroke.map(map))
  if (!geometry.drawn) return { ...geometry, strokes }
  const drawn = geometry.drawn
  return {
    ...geometry,
    strokes,
    drawn: {
      ...drawn,
      strokes: drawn.strokes.map((stroke) => stroke.map(map)),
      straight: drawn.straight.map((indices) => [...indices]),
      mmPerPixel:
        factor > 0 && Number.isFinite(factor) ? drawn.mmPerPixel * factor : drawn.mmPerPixel,
    },
  }
}

/**
 * The stabilizer's string length for the Smoothing slider, CSS px (PS4, PS7, PS10): none up to
 * `PDF_FREEHAND.stabilizerFrom`, growing to `maxStringPx` at 100; halved for a stylus or finger
 * (`pointerType` `pen` or `touch`).
 */
export function freehandStringPx(smoothing: number, pointerType?: string | null): number {
  const amount = clampSmoothing(smoothing)
  const from = PDF_FREEHAND.stabilizerFrom
  if (amount <= from) return 0
  const px = (PDF_FREEHAND.maxStringPx * (amount - from)) / (100 - from)
  return pointerType === 'pen' || pointerType === 'touch' ? px / 2 : px
}
