/**
 * Swing doors of a page's linework. Pure, page mm.
 *
 * - **The swing:** an arc of `PDF_ROOM_CLASSES.doorMinSweepDeg` to `doorMaxSweepDeg` (a quarter, or a leaf drawn half open) of a
 *   door's radius at the scale (`doorMinRealMm` to `doorMaxRealMm`): a recognised arc
 *   (`PageLinework.arcs`), or a run of short pieces drawn end to end turning one way whose corners
 *   lie on a circle (Revit prints a swing as a polyline: Block 6 draws each as 11 straight pieces,
 *   sometimes over several paths, never a recognised arc).
 * - **The leaf:** a straight stroke from the arc's centre (the hinge) to one of its ends (the open
 *   leaf's tip), as long as the radius; a leaf drawn as a thin rectangle takes its whole path, or
 *   its other side and ends when drawn as separate strokes. No
 *   leaf, no door (a quarter arc alone is too often something else).
 * - **The jamb line:** from the hinge to the arc's other end (where the leaf closes), across the
 *   wall opening. `PageEdges` carries it on to the walls at both ends and draws it as an edge before
 *   any extension or chord, so a door closes its opening.
 * - **Double doors:** two leaves whose free ends meet, swinging the same way: one door from hinge to
 *   hinge.
 *
 * Arc and leaf are `EDGE_CLASS.door`, no edges.
 */
import { PDF_FILL_AREA, PDF_ROOM_CLASSES } from '../../config/pdf-policy'
import { distance, type Point2 } from '../../geometry/vec2'
import { LINEWORK_CURVE, type PageLinework } from '../../integrations/pdf/linework'
import type { SegmentIndex } from './segment-index'

/** A swing door of a page (`PageEdges.doors`), page mm. */
export interface PageDoor {
  kind: 'single' | 'double'
  /** The hinge (a double door: the first leaf's). */
  hinge: Point2
  /**
   * The jamb line across the opening: hinge to where the leaf closes (a double door: hinge to
   * hinge), carried on to the walls at its ends (`PageEdges`).
   */
  jamb: { a: Point2; b: Point2 }
  /** The opening's width, paper mm (the leaves' radii). */
  widthMm: number
  /** The width at the scale, real mm; null without a scale. */
  widthRealMm: number | null
  /** Unit normal of the jamb line toward the side the door swings into. */
  swing: Point2
  /**
   * Seen from the side it swings into, the hinge on the left or the right; null for a double door.
   */
  hand: 'left' | 'right' | null
  /** Per leaf its hinge, its open tip and where it closes. */
  leaves: { hinge: Point2; tip: Point2; closed: Point2; radiusMm: number }[]
  /** The arcs' and leaves' segments (class `door`). */
  segments: number[]
}

/** A quarter arc found on the page, before its leaf. */
interface SwingArc {
  center: Point2
  radius: number
  ends: [Point2, Point2]
  segments: number[]
}

const C = PDF_ROOM_CLASSES
const deg = (rad: number) => (rad * 180) / Math.PI

/** The circle through three points, or null when they are (nearly) in line. */
export function circleThrough(
  p: Point2,
  q: Point2,
  r: Point2,
): { center: Point2; radius: number } | null {
  const ax = q.x - p.x
  const ay = q.y - p.y
  const bx = r.x - p.x
  const by = r.y - p.y
  const d = 2 * (ax * by - ay * bx)
  if (Math.abs(d) < 1e-9) return null
  const a2 = ax * ax + ay * ay
  const b2 = bx * bx + by * by
  const ux = (by * a2 - ay * b2) / d
  const uy = (ax * b2 - bx * a2) / d
  return { center: { x: p.x + ux, y: p.y + uy }, radius: Math.hypot(ux, uy) }
}

/** The quarter arcs of the page (see the file comment); `usable` says which segments may be one. */
function swingArcs(linework: PageLinework, usable: (s: number) => boolean): SwingArc[] {
  const c = linework.coords
  const out: SwingArc[] = []
  const sweepOk = (sweep: number) => sweep >= C.doorMinSweepDeg && sweep <= C.doorMaxSweepDeg
  // Recognised arcs.
  for (const arc of linework.arcs) {
    const sweep = Math.abs(deg(arc.sweep))
    if (!sweepOk(sweep)) continue
    const segments: number[] = []
    for (let k = 0; k < arc.segmentCount; k++) segments.push(arc.firstSegment + k)
    if (!segments.every(usable)) continue
    const a0 = arc.startAngle
    const a1 = arc.startAngle + arc.sweep
    const at = (a: number) => ({
      x: arc.center.x + arc.radiusMm * Math.cos(a),
      y: arc.center.y + arc.radiusMm * Math.sin(a),
    })
    out.push({ center: arc.center, radius: arc.radiusMm, ends: [at(a0), at(a1)], segments })
  }
  // Polylines: runs of short pieces end to end, turning one way.
  const maxTurn = (C.doorPieceMaxDeg * Math.PI) / 180
  const piece = (s: number) =>
    usable(s) &&
    linework.segmentArcs[s] < 0 &&
    Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1]) <= C.doorPieceMaxMm
  const turn = (s: number, t: number) => {
    const ux = c[4 * s + 2] - c[4 * s]
    const uy = c[4 * s + 3] - c[4 * s + 1]
    const vx = c[4 * t + 2] - c[4 * t]
    const vy = c[4 * t + 3] - c[4 * t + 1]
    return Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
  }
  const joined = (s: number, t: number) =>
    Math.abs(c[4 * s + 2] - c[4 * t]) < 1e-3 && Math.abs(c[4 * s + 3] - c[4 * t + 1]) < 1e-3
  const take = (run: number[]) => {
    if (run.length < 3) return
    const points = [{ x: c[4 * run[0]], y: c[4 * run[0] + 1] }]
    for (const s of run) points.push({ x: c[4 * s + 2], y: c[4 * s + 3] })
    const first = points[0]
    const last = points[points.length - 1]
    const circle = circleThrough(first, points[Math.floor(points.length / 2)], last)
    if (!circle) return
    const tol = Math.max(C.doorArcFit * circle.radius, 0.05)
    if (points.some((p) => Math.abs(distance(p, circle.center) - circle.radius) > tol)) return
    // The sweep: the turning summed (the angle at the centre equals the pieces' turning).
    let sweep = 0
    for (let k = 1; k < run.length; k++) sweep += turn(run[k - 1], run[k])
    // A chord's piece turns half its own angle at each end.
    sweep = Math.abs(sweep) + Math.abs(sweep) / (run.length - 1)
    if (!sweepOk(deg(sweep))) return
    out.push({ center: circle.center, radius: circle.radius, ends: [first, last], segments: run })
  }
  // In drawing order over the whole page: one swing is sometimes printed as several paths.
  let run: number[] = []
  let sign = 0
  for (let s = 0; s < linework.segmentCount; s++) {
    if (!piece(s)) {
      take(run)
      run = []
      sign = 0
      continue
    }
    if (run.length) {
      const prev = run[run.length - 1]
      const a = joined(prev, s) ? turn(prev, s) : Number.NaN
      const ok =
        Number.isFinite(a) &&
        Math.abs(a) <= maxTurn &&
        Math.abs(a) > 1e-3 &&
        (sign === 0 || Math.sign(a) === sign)
      if (!ok) {
        take(run)
        run = []
        sign = 0
      } else sign = Math.sign(a)
    }
    run.push(s)
  }
  take(run)
  return out
}

/**
 * The swing doors of a page (see the file comment). `usable(s)`: whether segment `s` is drawn and
 * may belong to a door (not hatch, white or a recognised other reading); `ratioAt` real mm per paper
 * mm (without it `PDF_FILL_AREA.unscaledRatio`).
 */
export function findDoors(
  linework: PageLinework,
  index: SegmentIndex,
  usable: (s: number) => boolean,
  ratioAt?: (p: Point2) => number | null,
): PageDoor[] {
  const c = linework.coords
  const paths = linework.paths
  const pathOf = new Int32Array(linework.segmentCount).fill(-1)
  if (paths)
    for (let p = 0; p < paths.count; p++)
      for (let k = 0; k < paths.segmentCount[p]; k++) pathOf[paths.firstSegment[p] + k] = p
  const ratioOf = (p: Point2) => {
    const r = ratioAt?.(p)
    return r && r > 0 ? r : null
  }
  type Leaf = PageDoor['leaves'][number] & { segments: number[]; ratio: number | null }
  const leaves: Leaf[] = []
  const used = new Set<number>()
  const cosLeaf = Math.cos((C.doorLeafDeg * Math.PI) / 180)
  for (const arc of swingArcs(linework, usable)) {
    if (arc.segments.some((s) => used.has(s))) continue
    const ratio = ratioOf(arc.center)
    const real = arc.radius * (ratio ?? PDF_FILL_AREA.unscaledRatio)
    if (real < C.doorMinRealMm || real > C.doorMaxRealMm) continue
    const own = new Set(arc.segments)
    const reach = C.doorLeafReach * arc.radius
    let best: { end: number; s: number; off: number } | null = null
    const box = {
      minX: arc.center.x - arc.radius * 1.15,
      minY: arc.center.y - arc.radius * 1.15,
      maxX: arc.center.x + arc.radius * 1.15,
      maxY: arc.center.y + arc.radius * 1.15,
    }
    const near = index.query(box)
    for (let e = 0; e < 2; e++) {
      const end = arc.ends[e]
      const u = { x: (end.x - arc.center.x) / arc.radius, y: (end.y - arc.center.y) / arc.radius }
      for (const s of near) {
        if (own.has(s) || used.has(s) || !usable(s)) continue
        if (linework.segmentFlags[s] & LINEWORK_CURVE) continue
        const a = { x: c[4 * s], y: c[4 * s + 1] }
        const b = { x: c[4 * s + 2], y: c[4 * s + 3] }
        const length = distance(a, b)
        if (length < C.doorLeafMinShare * arc.radius || length > C.doorLeafMaxShare * arc.radius)
          continue
        const cos = ((b.x - a.x) * u.x + (b.y - a.y) * u.y) / length
        if (Math.abs(cos) < cosLeaf) continue
        // Its end near the hinge, and its far end near the arc's end.
        const [h, t] = cos > 0 ? [a, b] : [b, a]
        const off = distance(h, arc.center)
        if (off > reach || distance(t, end) > reach) continue
        if (!best || off < best.off) best = { end: e, s, off }
      }
    }
    if (!best) continue
    // A leaf drawn as a small closed shape (a thin rectangle) takes its path.
    const segments = [...arc.segments]
    const p = pathOf[best.s]
    if (paths && p >= 0 && paths.segmentCount[p] <= 8) {
      let small = true
      for (let k = 0; k < paths.segmentCount[p]; k++) {
        const s = paths.firstSegment[p] + k
        for (const q of [0, 2])
          if (
            c[4 * s + q] < box.minX ||
            c[4 * s + q] > box.maxX ||
            c[4 * s + q + 1] < box.minY ||
            c[4 * s + q + 1] > box.maxY
          )
            small = false
      }
      if (small)
        for (let k = 0; k < paths.segmentCount[p]; k++) segments.push(paths.firstSegment[p] + k)
      else segments.push(best.s)
    } else segments.push(best.s)
    if (segments.length === arc.segments.length + 1) {
      // A thin rectangle drawn as separate strokes: its other side and its ends.
      const s0 = best.s
      const a = { x: c[4 * s0], y: c[4 * s0 + 1] }
      const b = { x: c[4 * s0 + 2], y: c[4 * s0 + 3] }
      const length = distance(a, b)
      const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length }
      const thick = C.doorLeafThickShare * arc.radius
      const sides: number[] = []
      for (const s of near) {
        if (s === s0 || own.has(s) || used.has(s) || !usable(s)) continue
        if (linework.segmentFlags[s] & LINEWORK_CURVE) continue
        const p0 = { x: c[4 * s], y: c[4 * s + 1] }
        const p1 = { x: c[4 * s + 2], y: c[4 * s + 3] }
        const l = distance(p0, p1)
        if (l < 1e-9) continue
        const off = (p: Point2) => Math.abs((p.x - a.x) * u.y - (p.y - a.y) * u.x)
        const at = (p: Point2) => (p.x - a.x) * u.x + (p.y - a.y) * u.y
        if (off(p0) > thick || off(p1) > thick) continue
        const cos = Math.abs(((p1.x - p0.x) * u.x + (p1.y - p0.y) * u.y) / l)
        const t0 = Math.min(at(p0), at(p1))
        const t1 = Math.max(at(p0), at(p1))
        const side =
          cos >= cosLeaf &&
          Math.min(t1, length) - Math.max(t0, 0) >= 0.7 * length &&
          t1 - t0 <= 1.15 * length
        // Its end at the tip only: at the hinge a wall's end can lie as close.
        const tipEnd = distance(a, arc.center) < distance(b, arc.center) ? 1 : 0
        const end =
          l <= thick + 0.1 &&
          (tipEnd ? t0 >= length - thick && t1 <= length + 0.1 : t1 <= thick && t0 >= -0.1)
        if (side || end) sides.push(s)
      }
      segments.push(...sides)
    }
    const hinge = arc.center
    const tip = arc.ends[best.end]
    const free = arc.ends[1 - best.end]
    const closed = {
      x: hinge.x + ((free.x - hinge.x) / distance(free, hinge)) * arc.radius,
      y: hinge.y + ((free.y - hinge.y) / distance(free, hinge)) * arc.radius,
    }
    // The same swing drawn twice is one door.
    if (
      leaves.some(
        (leaf) => distance(leaf.hinge, hinge) < reach && distance(leaf.closed, closed) < reach,
      )
    ) {
      for (const s of segments) used.add(s)
      leaves.find((leaf) => distance(leaf.hinge, hinge) < reach)?.segments.push(...segments)
      continue
    }
    for (const s of segments) used.add(s)
    leaves.push({ hinge, tip, closed, radiusMm: arc.radius, segments, ratio })
  }
  // Pairs: free ends meeting, jambs in line and opposite, both swinging to the same side.
  const pairOf = new Int32Array(leaves.length).fill(-1)
  const swingOf = (leaf: Leaf) => {
    const d = distance(leaf.hinge, leaf.closed)
    const n = { x: -(leaf.closed.y - leaf.hinge.y) / d, y: (leaf.closed.x - leaf.hinge.x) / d }
    const side = (leaf.tip.x - leaf.hinge.x) * n.x + (leaf.tip.y - leaf.hinge.y) * n.y
    return side >= 0 ? n : { x: -n.x, y: -n.y }
  }
  for (let i = 0; i < leaves.length; i++) {
    if (pairOf[i] >= 0) continue
    for (let k = i + 1; k < leaves.length; k++) {
      if (pairOf[k] >= 0) continue
      const a = leaves[i]
      const b = leaves[k]
      if (distance(a.closed, b.closed) > C.doorPairShare * Math.max(a.radiusMm, b.radiusMm))
        continue
      const sa = swingOf(a)
      const sb = swingOf(b)
      if (sa.x * sb.x + sa.y * sb.y < 0.9) continue
      pairOf[i] = k
      pairOf[k] = i
      break
    }
  }
  const out: PageDoor[] = []
  leaves.forEach((leaf, i) => {
    const k = pairOf[i]
    if (k >= 0 && k < i) return
    const swing = swingOf(leaf)
    const realOf = (mm: number) => (leaf.ratio ? Math.round(mm * leaf.ratio) : null)
    if (k >= 0) {
      const other = leaves[k]
      const widthMm = distance(leaf.hinge, other.hinge)
      out.push({
        kind: 'double',
        hinge: leaf.hinge,
        jamb: { a: leaf.hinge, b: other.hinge },
        widthMm,
        widthRealMm: realOf(widthMm),
        swing,
        hand: null,
        leaves: [leaf, other].map(({ hinge, tip, closed, radiusMm }) => ({
          hinge,
          tip,
          closed,
          radiusMm,
        })),
        segments: [...leaf.segments, ...other.segments],
      })
      return
    }
    // Seen from the swing side (facing against `swing`), the closed leaf runs from the hinge to the
    // right when the hinge is on the left.
    const along = { x: leaf.closed.x - leaf.hinge.x, y: leaf.closed.y - leaf.hinge.y }
    const right = { x: -swing.y, y: swing.x }
    const hand = along.x * right.x + along.y * right.y > 0 ? 'left' : 'right'
    out.push({
      kind: 'single',
      hinge: leaf.hinge,
      jamb: { a: leaf.hinge, b: leaf.closed },
      widthMm: leaf.radiusMm,
      widthRealMm: realOf(leaf.radiusMm),
      swing,
      hand,
      leaves: [{ hinge: leaf.hinge, tip: leaf.tip, closed: leaf.closed, radiusMm: leaf.radiusMm }],
      segments: leaf.segments,
    })
  })
  return out
}

/** The flips of a hosted door (schema 117), as `Opening` saves them. */
export interface PageDoorFlips {
  handFlipped?: true
  facingFlipped?: true
  swingSet?: false
}

/**
 * The flips of the door a PDF's detected swing becomes on wall `wall` when the page is converted
 * into a design. Measured against the wall's start and its left of start → end, in the frame of the
 * door's points (page mm, Y up; a caller mapping the page into the design maps `wall` into the same
 * frame, without a reflection):
 * - **Facing:** the starter families swing a door to the wall's right; a swing to its left
 *   (`swing` toward the left normal) is `facingFlipped`.
 * - **Hand:** the starter families put the hinge at the wall's start end of the opening; a hinge
 *   past the middle of the jamb line toward the wall's end is `handFlipped`. A double door has no
 *   hand (both ends are hinges).
 * - **No swing:** without a detected door, or with a swing that has no direction, the door is
 *   saved `swingSet: false` (HD16: the neutral mark and Swing not set) with no flips.
 */
export function pageDoorFlips(
  door: Pick<PageDoor, 'kind' | 'hinge' | 'jamb' | 'swing'> | null | undefined,
  wall: { start: Point2; end: Point2 },
): PageDoorFlips {
  const length = distance(wall.start, wall.end)
  const swingLength = door ? Math.hypot(door.swing.x, door.swing.y) : 0
  if (!door || !(length > 0) || !(swingLength > 0)) return { swingSet: false }
  const along = { x: (wall.end.x - wall.start.x) / length, y: (wall.end.y - wall.start.y) / length }
  const left = { x: -along.y, y: along.x }
  const out: PageDoorFlips = {}
  const across = door.swing.x * left.x + door.swing.y * left.y
  if (Math.abs(across) < 1e-9) return { swingSet: false }
  if (across > 0) out.facingFlipped = true
  if (door.kind === 'single') {
    const station = (p: Point2) => (p.x - wall.start.x) * along.x + (p.y - wall.start.y) * along.y
    const middle = (station(door.jamb.a) + station(door.jamb.b)) / 2
    if (station(door.hinge) > middle) out.handFlipped = true
  }
  return out
}
