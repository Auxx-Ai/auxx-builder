/**
 * Filled shapes of a page's linework near a point (improvement log IL-76 and IL-79): the paths the
 * reader marked as filled with a solid object color (`LINEWORK_FILLED`, a column's gray poché, a
 * pad; never white masks, transparent fills or patterns), read from the same snapping linework
 * Detect from drawing walks, so no second reading of the page is needed.
 *
 * - **A path:** its segments run from a `LINEWORK_FILL_START` segment to the next one (segments
 *   are kept in drawing order). Its rings break where a segment does not start at the previous
 *   one's end; the ring of the largest area is its outline (holes are not taken out: a point in a
 *   hollow section is on the shape).
 * - **Forms:** a path whose pieces are all of recognized arcs of one circle sweeping a full turn is
 *   round; an outline with four square corners (within `PDF_SIZED_COUNT.cornerToleranceDeg`) is a
 *   rectangle at its angle (`rectangleFromCorners`, as the corner walk); anything else is a shape
 *   with no footprint (it still counts as a shape under a count point).
 * - **Limits:** paths with a side above `maxSizeMm` (page mm: the mat, a wall's poché) and paths
 *   farther than `reachMm` from the point are left out; a path of more than `MAX_PATH_SEGMENTS`
 *   segments is no tagged object.
 *
 * Pure. Coordinates in page mm (origin at the lower-left corner of the unrotated page, Y up).
 */
import { PDF_SIZED_COUNT } from '../../config/pdf-policy'
import {
  type Point2,
  pointInPolygon,
  pointRingDistance,
  polygonArea,
  signedArea,
} from '../../geometry/vec2'
import { LINEWORK_FILL_START, LINEWORK_FILLED } from '../../integrations/pdf/linework'
import {
  type DetectedOutline,
  type DetectLineworkIndex,
  outlineArea,
  rectangleFromCorners,
} from './detect-footprint'

/** A filled shape near a point. */
export interface FilledShape {
  /** The index of its first segment (`LINEWORK_FILL_START`): the shape's identity on the page. */
  start: number
  /** Its outline (the largest ring), page mm. */
  points: Point2[]
  box: { minX: number; minY: number; maxX: number; maxY: number }
  /** The outline's area, page mm². */
  areaMm2: number
  /** A circle or a square-cornered quadrilateral as Detect takes it; null for any other form. */
  outline: DetectedOutline | null
  /** 0 when the point lies inside the outline, else its distance to the outline, page mm. */
  distanceMm: number
}

/** Segments of one filled path at most (a dense outline is no column). */
export const MAX_PATH_SEGMENTS = 512
/** Ends closer than this continue a ring, page mm. */
const RING_JOIN_MM = 0.01

/** The points where a closed ring turns by more than `minTurnRad` (straight runs dropped). */
function ringCorners(ring: readonly Point2[], minTurnRad: number): Point2[] {
  const out: Point2[] = []
  const n = ring.length
  for (let i = 0; i < n; i++) {
    const prev = ring[(i + n - 1) % n]
    const p = ring[i]
    const next = ring[(i + 1) % n]
    const ax = p.x - prev.x
    const ay = p.y - prev.y
    const bx = next.x - p.x
    const by = next.y - p.y
    if (Math.hypot(ax, ay) < RING_JOIN_MM || Math.hypot(bx, by) < RING_JOIN_MM) continue
    const turn = Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by))
    if (turn > minTurnRad) out.push(p)
  }
  return out
}

/** A ring's four corners as a rectangle when every corner is square, else null. */
function rectangleOfRing(ring: readonly Point2[]): DetectedOutline | null {
  const tolerance = (PDF_SIZED_COUNT.cornerToleranceDeg * Math.PI) / 180
  const corners = ringCorners(ring, Math.max(tolerance, 0.02))
  if (corners.length !== 4) return null
  for (let i = 0; i < 4; i++) {
    const a = corners[i]
    const b = corners[(i + 1) % 4]
    const c = corners[(i + 2) % 4]
    const turn = Math.abs(
      Math.atan2(
        (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x),
        (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y),
      ),
    )
    if (Math.abs(turn - Math.PI / 2) > tolerance) return null
  }
  // Counterclockwise, as the walk gives them.
  const ccw = signedArea(corners) >= 0 ? corners : [...corners].reverse()
  return rectangleFromCorners(ccw)
}

/** The circle a path draws when all of its pieces are of arcs of one circle sweeping a full turn. */
function circleOfPath(
  index: DetectLineworkIndex,
  first: number,
  last: number,
): DetectedOutline | null {
  const { linework } = index
  const arcs = new Set<number>()
  for (let s = first; s <= last; s++) {
    const arc = linework.segmentArcs[s]
    if (arc < 0) return null
    arcs.add(arc)
  }
  const [head, ...rest] = [...arcs].map((i) => linework.arcs[i])
  if (!head) return null
  const tolerance = Math.max(RING_JOIN_MM, head.radiusMm * 0.01)
  let sweep = Math.abs(head.sweep)
  for (const arc of rest) {
    if (
      Math.hypot(arc.center.x - head.center.x, arc.center.y - head.center.y) > tolerance ||
      Math.abs(arc.radiusMm - head.radiusMm) > tolerance
    )
      return null
    sweep += Math.abs(arc.sweep)
  }
  const fullTurn = 2 * Math.PI - (PDF_SIZED_COUNT.cornerToleranceDeg * Math.PI) / 180
  return sweep >= fullTurn
    ? { shape: 'round', center: { ...head.center }, radiusMm: head.radiusMm }
    : null
}

/** The rings of the segments `first` to `last`, each a list of points (closing point dropped). */
function ringsOf(coords: Float64Array, first: number, last: number): Point2[][] {
  const rings: Point2[][] = []
  let ring: Point2[] = []
  for (let s = first; s <= last; s++) {
    const ax = coords[4 * s]
    const ay = coords[4 * s + 1]
    const end = ring[ring.length - 1]
    if (!end || Math.hypot(end.x - ax, end.y - ay) > RING_JOIN_MM) {
      if (ring.length) rings.push(ring)
      ring = [{ x: ax, y: ay }]
    }
    ring.push({ x: coords[4 * s + 2], y: coords[4 * s + 3] })
  }
  if (ring.length) rings.push(ring)
  return rings.map((points) => {
    const a = points[0]
    const b = points[points.length - 1]
    return points.length > 1 && Math.hypot(a.x - b.x, a.y - b.y) <= RING_JOIN_MM
      ? points.slice(0, -1)
      : points
  })
}

/**
 * The shown filled shapes within `reachMm` of `point` (inside counts as 0), each side at most
 * `maxSizeMm`: those holding the point first, smallest first, then the others nearest first.
 */
export function filledShapesNear(
  index: DetectLineworkIndex,
  point: Point2,
  reachMm: number,
  maxSizeMm: number,
): FilledShape[] {
  const { linework, visible } = index
  if (!(maxSizeMm > 0) || !linework.segmentCount) return []
  const flags = linework.segmentFlags
  const c = linework.coords
  const grow = Math.max(0, reachMm) + maxSizeMm
  const box = {
    minX: point.x - grow,
    minY: point.y - grow,
    maxX: point.x + grow,
    maxY: point.y + grow,
  }
  const seen = new Set<number>()
  const found: FilledShape[] = []
  for (const s of index.segmentsInBox(box)) {
    if (!visible[s] || !(flags[s] & LINEWORK_FILLED)) continue
    // Back to the path's first segment.
    let first = s
    while (first > 0 && !(flags[first] & LINEWORK_FILL_START) && s - first < MAX_PATH_SEGMENTS)
      first--
    if (!(flags[first] & LINEWORK_FILL_START) || seen.has(first)) continue
    seen.add(first)
    let last = first
    while (
      last + 1 < linework.segmentCount &&
      flags[last + 1] & LINEWORK_FILLED &&
      !(flags[last + 1] & LINEWORK_FILL_START) &&
      last - first < MAX_PATH_SEGMENTS
    )
      last++
    if (last - first >= MAX_PATH_SEGMENTS) continue
    let minX = Number.POSITIVE_INFINITY
    let minY = Number.POSITIVE_INFINITY
    let maxX = Number.NEGATIVE_INFINITY
    let maxY = Number.NEGATIVE_INFINITY
    for (let k = first; k <= last; k++)
      for (const at of [4 * k, 4 * k + 2]) {
        minX = Math.min(minX, c[at])
        maxX = Math.max(maxX, c[at])
        minY = Math.min(minY, c[at + 1])
        maxY = Math.max(maxY, c[at + 1])
      }
    if (Math.max(maxX - minX, maxY - minY) > maxSizeMm) continue
    const dx = Math.max(minX - point.x, 0, point.x - maxX)
    const dy = Math.max(minY - point.y, 0, point.y - maxY)
    if (Math.hypot(dx, dy) > reachMm) continue
    let outer: Point2[] | null = null
    let outerArea = 0
    for (const ring of ringsOf(c, first, last)) {
      if (ring.length < 3) continue
      const area = polygonArea(ring)
      if (area > outerArea) {
        outer = ring
        outerArea = area
      }
    }
    if (!outer || !(outerArea > 0)) continue
    const distanceMm = pointInPolygon(point, outer) ? 0 : pointRingDistance(point, outer)
    if (distanceMm > reachMm) continue
    found.push({
      start: first,
      points: outer,
      box: { minX, minY, maxX, maxY },
      areaMm2: outerArea,
      outline: circleOfPath(index, first, last) ?? rectangleOfRing(outer),
      distanceMm,
    })
  }
  return found.sort((a, b) =>
    a.distanceMm === 0 && b.distanceMm === 0
      ? a.areaMm2 - b.areaMm2
      : a.distanceMm - b.distanceMm || a.areaMm2 - b.areaMm2,
  )
}

/**
 * The smallest filled circle or rectangle holding `point`, or else (with `reachMm` above 0) the
 * nearest within `reachMm` that `accept` takes (default any); null when there is none.
 */
export function filledOutlineAt(
  index: DetectLineworkIndex,
  point: Point2,
  options: {
    maxSizeMm: number
    reachMm?: number
    accept?: (outline: DetectedOutline) => boolean
  },
): { outline: DetectedOutline; inside: boolean } | null {
  const shapes = filledShapesNear(index, point, options.reachMm ?? 0, options.maxSizeMm)
  let best: DetectedOutline | null = null
  for (const shape of shapes) {
    if (shape.distanceMm > 0 || !shape.outline) continue
    if (!best || outlineArea(shape.outline) < outlineArea(best)) best = shape.outline
  }
  if (best) return { outline: best, inside: true }
  for (const shape of shapes)
    if (shape.outline && (!options.accept || options.accept(shape.outline)))
      return { outline: shape.outline, inside: false }
  return null
}

/** Whether a filled shape (any form) lies under `point` or within `marginMm` of it. */
export const onFilledShape = (
  index: DetectLineworkIndex,
  point: Point2,
  marginMm: number,
  maxSizeMm: number,
): boolean => filledShapesNear(index, point, marginMm, maxSizeMm).length > 0
