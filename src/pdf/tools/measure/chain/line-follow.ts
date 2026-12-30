/**
 * Detect following single drawn lines: the walk along a page's linework from a point on a line, to
 * the next decision point. Pure but for the table kept per linework. The route a sweep makes over
 * the same lines is `line-route.ts`.
 *
 * An **edge** is what the walk goes along: a joined line whole (`PageLinework.lines`: its dashes and
 * touching pieces need no bridge), else one segment. Edges are numbered as the grid's items: a
 * segment by its index, a joined line by `segmentCount + line`.
 *
 * A **look** is what DF6 compares. The stroke's color and width come from the path's style. Dashes
 * come from the joined lines, since dashes drawn as separate strokes all read solid in `dashed`. A
 * shape only filled is a look of its own, so it stops a line as a stroke of another weight would.
 *
 * **What it follows**: the page's option. `line` is the walk above, unchanged. The others also see
 * the lines meeting an edge partway along (DO6, `edgeJunctions`, kept per page and edge): Every
 * junction stops at the first, Between shapes at the first small closed shape or wall pair (DO10),
 * Outline turns where the filled side does (DO1, DO11).
 */
import { PDF_CONTENT_SNAP, PDF_DETECT_FOLLOW } from '../../../../config/pdf-policy'
import {
  cross,
  distance,
  dot,
  type Point2,
  projectPointOnSegment,
  sub,
} from '../../../../geometry/vec2'
import { isSolidObjectFill, type LineworkPathStyle } from '../../../../integrations/pdf/linework'
import type { PdfSnapContent } from '../../../snap/content'
import { SNAP_CLASS } from '../../../snap/snap-class'
import {
  LINEWORK_CURVE,
  LINEWORK_HATCH,
  type LineworkIndex,
  type PageLinework,
} from '../../../view/linework-cache'
import { DEFAULT_DETECT_FOLLOW_OPTION, type DetectFollowOption } from './detect-follow-option'

const STRAIGHT_COS = Math.cos((PDF_DETECT_FOLLOW.straightDeg * Math.PI) / 180)

// ── The look of a segment, per linework ──────────────────────────────────────────────────────

export interface SegmentStyleTable {
  /** Per segment: an index into `PageLinework.paths.styles`, -1 outside any path read. */
  style: Int32Array
  /** Per joined line: 1 when its pieces leave gaps. */
  lineDashed: Uint8Array
  /** Per joined line: one of its segments. */
  lineSegment: Int32Array
}

const tables = new WeakMap<object, SegmentStyleTable>()

function readStyleTable(linework: PageLinework): SegmentStyleTable {
  const n = linework.segmentCount
  const style = new Int32Array(n).fill(-1)
  const paths = linework.paths
  if (paths)
    for (let p = 0; p < paths.count; p++) {
      const first = paths.firstSegment[p]
      style.fill(paths.style[p], first, first + paths.segmentCount[p])
    }
  const covered = new Float64Array(linework.lineCount)
  const lineSegment = new Int32Array(linework.lineCount).fill(-1)
  const c = linework.coords
  for (let s = 0; s < n; s++) {
    const line = linework.segmentLines[s]
    if (line < 0) continue
    lineSegment[line] = s
    const dx = c[4 * s + 2] - c[4 * s]
    const dy = c[4 * s + 3] - c[4 * s + 1]
    covered[line] += Math.sqrt(dx * dx + dy * dy)
  }
  const lineDashed = new Uint8Array(linework.lineCount)
  const l = linework.lines
  for (let i = 0; i < linework.lineCount; i++) {
    const length = Math.hypot(l[4 * i + 2] - l[4 * i], l[4 * i + 3] - l[4 * i + 1])
    lineDashed[i] = covered[i] < length * PDF_DETECT_FOLLOW.dashCover ? 1 : 0
  }
  return { style, lineDashed, lineSegment }
}

/** The page's table, read once per linework: a cursor asks at every move. */
export function segmentStyleTable(linework: PageLinework): SegmentStyleTable {
  let table = tables.get(linework)
  if (!table) {
    table = readStyleTable(linework)
    tables.set(linework, table)
  }
  return table
}

/** What the walk reads of a page. */
export interface LineFollowPage {
  index: LineworkIndex
  table: SegmentStyleTable
  /** The page's snap classes; null before they arrive, and every segment counts then. */
  classes: Uint8Array | null
  /** What the walk follows and where it stops; absent: `line`. */
  option?: DetectFollowOption
}

export type PdfLineFollow = (query: {
  content: PdfSnapContent | undefined
  pageId: string
  /** The Detect option chosen (DO5); absent: `line`, today's walk (DO8). */
  option?: DetectFollowOption
}) => LineFollowPage | null

/** The tab's shown linework; null while the page's is not ready. */
export const followPage: PdfLineFollow = ({ content, pageId, option }) => {
  const state = content?.linework?.(pageId) ?? null
  if (state?.status !== 'ready') return null
  const { index } = state
  const classes = content?.snapClasses?.(pageId) ?? null
  return {
    index,
    table: segmentStyleTable(index.linework),
    classes: classes?.length === index.linework.segmentCount ? classes : null,
    option: option ?? DEFAULT_DETECT_FOLLOW_OPTION,
  }
}

export interface LineLook {
  style: LineworkPathStyle | null
  dashed: boolean
}

const stroked = (style: LineworkPathStyle) => !!style.stroke && style.stroke !== 'none'

/** DF6: one color, one weight, dashed or not. A page read without paths has one look. */
export function sameLook(a: LineLook, b: LineLook): boolean {
  if (!a.style || !b.style) return true
  if (a.dashed !== b.dashed || stroked(a.style) !== stroked(b.style)) return false
  if (!stroked(a.style)) return a.style.fill === b.style.fill
  if (a.style.stroke !== b.style.stroke) return false
  const heavier = Math.max(a.style.widthMm, b.style.widthMm)
  return (
    Math.abs(a.style.widthMm - b.style.widthMm) <=
    Math.max(heavier * PDF_DETECT_FOLLOW.widthShare, PDF_DETECT_FOLLOW.minWidthMm)
  )
}

// ── Edges ────────────────────────────────────────────────────────────────────────────────────

/** The closest point of segment a→b to `p`. */
export const closestOn = (a: Point2, b: Point2, p: Point2): Point2 =>
  projectPointOnSegment(p, a, b).point

/** The edge a segment is part of. */
export function edgeOfSegment(page: LineFollowPage, segment: number): number {
  const { linework, visibleLines } = page.index
  const line = linework.segmentLines[segment]
  return line >= 0 && visibleLines[line] ? linework.segmentCount + line : segment
}

/** A segment of the edge. */
function segmentOf(page: LineFollowPage, edge: number): number {
  const n = page.index.linework.segmentCount
  return edge < n ? edge : page.table.lineSegment[edge - n]
}

export function edgeEnds(page: LineFollowPage, edge: number): [Point2, Point2] {
  const { linework } = page.index
  const n = linework.segmentCount
  const [c, k] = edge < n ? [linework.coords, 4 * edge] : [linework.lines, 4 * (edge - n)]
  return [
    { x: c[k], y: c[k + 1] },
    { x: c[k + 2], y: c[k + 3] },
  ]
}

export function edgeLook(page: LineFollowPage, edge: number): LineLook {
  const { linework } = page.index
  const n = linework.segmentCount
  const segment = segmentOf(page, edge)
  const style = linework.paths?.styles[page.table.style[segment]] ?? null
  const line = edge < n ? linework.segmentLines[segment] : edge - n
  return { style, dashed: !!style?.dashed || (line >= 0 && !!page.table.lineDashed[line]) }
}

/** DF15: drawn lines count; dimensions, annotations, symbols, text, hatch, furniture do not. */
function counts(page: LineFollowPage, segment: number): boolean {
  const { index, classes } = page
  if (segment < 0 || !index.visible[segment]) return false
  if (index.linework.segmentFlags[segment] & LINEWORK_HATCH) return false
  const kind = classes?.[segment] ?? SNAP_CLASS.unknown
  return kind === SNAP_CLASS.unknown || kind === SNAP_CLASS.structure || kind === SNAP_CLASS.line
}

/** DF9: a piece of a curve. */
export function isCurve(page: LineFollowPage, edge: number): boolean {
  const { linework } = page.index
  const segment = segmentOf(page, edge)
  return (
    edge < linework.segmentCount &&
    (!!(linework.segmentFlags[segment] & LINEWORK_CURVE) || linework.segmentArcs[segment] >= 0)
  )
}

/** The edges within `reachMm` of `point`, nearest first, a stroke before a fill copying it. */
export function edgesNear(
  page: LineFollowPage,
  point: Point2,
  reachMm: number,
): { edge: number; point: Point2; distanceMm: number }[] {
  const { index } = page
  const found = new Map<number, { edge: number; point: Point2; distanceMm: number }>()
  const add = (edge: number) => {
    if (found.has(edge)) return
    const [a, b] = edgeEnds(page, edge)
    const on = closestOn(a, b, point)
    found.set(edge, { edge, point: on, distanceMm: distance(on, point) })
  }
  for (const hit of index.nearestSegments(point, reachMm))
    if (counts(page, hit.segment)) add(edgeOfSegment(page, hit.segment))
  for (const hit of index.nearestLines(point, reachMm))
    if (counts(page, page.table.lineSegment[hit.line])) add(index.linework.segmentCount + hit.line)
  const painted = (edge: number) => {
    const { style } = edgeLook(page, edge)
    return !style || stroked(style) ? 0 : 1
  }
  return [...found.values()].sort(
    (a, b) => a.distanceMm - b.distanceMm || painted(a.edge) - painted(b.edge) || a.edge - b.edge,
  )
}

// ── Ways out of a point ──────────────────────────────────────────────────────────────────────

/** A way along an edge from a point: to the edge's far end, in `direction` (a unit vector). */
export interface LineExit {
  edge: number
  at: Point2
  far: Point2
  direction: Point2
  /** The way starts past a gap (DF7). */
  gap?: boolean
}

const unit = (from: Point2, to: Point2): Point2 => {
  const length = distance(from, to)
  return { x: (to.x - from.x) / length, y: (to.y - from.y) / length }
}

/** The ways out of `point`: every edge within `reachMm`, toward each end that is not there. */
export function exitsAt(
  page: LineFollowPage,
  point: Point2,
  reachMm: number = PDF_DETECT_FOLLOW.junctionMm,
): LineExit[] {
  const exits: LineExit[] = []
  for (const near of edgesNear(page, point, reachMm))
    for (const far of edgeEnds(page, near.edge))
      if (distance(near.point, far) > reachMm)
        exits.push({
          edge: near.edge,
          at: near.point,
          far,
          direction: unit(near.point, far),
        })
  return exits
}

/** DF7: the nearest edge carrying straight on past `point` in the same look, within `gapMm`. */
export function gapExit(
  page: LineFollowPage,
  point: Point2,
  direction: Point2,
  look: LineLook,
  from: number,
): LineExit | null {
  const { junctionMm, gapMm } = PDF_DETECT_FOLLOW
  const tip = { x: point.x + direction.x * gapMm, y: point.y + direction.y * gapMm }
  const box = {
    minX: Math.min(point.x, tip.x) - junctionMm,
    minY: Math.min(point.y, tip.y) - junctionMm,
    maxX: Math.max(point.x, tip.x) + junctionMm,
    maxY: Math.max(point.y, tip.y) + junctionMm,
  }
  let best: LineExit | null = null
  let bestAlong = Number.POSITIVE_INFINITY
  const seen = new Set<number>([from])
  for (const segment of page.index.segmentsInBox(box)) {
    const edge = edgeOfSegment(page, segment)
    if (seen.has(edge)) continue
    seen.add(edge)
    if (!counts(page, segment) || isCurve(page, edge)) continue
    if (!sameLook(look, edgeLook(page, edge))) continue
    const [a, b] = edgeEnds(page, edge)
    const [near, far] = dot(a, direction) <= dot(b, direction) ? [a, b] : [b, a]
    const offset = { x: near.x - point.x, y: near.y - point.y }
    const along = dot(offset, direction)
    const across = Math.abs(offset.x * direction.y - offset.y * direction.x)
    if (along <= junctionMm || along > gapMm || across > junctionMm) continue
    if (distance(near, far) === 0 || dot(unit(near, far), direction) < STRAIGHT_COS) continue
    if (along < bestAlong) {
      bestAlong = along
      best = { edge, at: near, far, direction: unit(near, far), gap: true }
    }
  }
  return best
}

// ── Junctions partway along an edge (DO6) ────────────────────────────────────────────────────

const optionOf = (page: LineFollowPage): DetectFollowOption =>
  page.option ?? DEFAULT_DETECT_FOLLOW_OPTION

/**
 * A line meeting an edge partway along (DO6): crossing it, or ending on it (a T into one side). A
 * line lying along it (a fill repeating a stroke, a column's side on a beam line) is none.
 */
export interface EdgeJunction {
  /** Along the edge from its first end (`edgeEnds`), page mm. */
  t: number
  at: Point2
  /** The line meeting it. */
  edge: number
  kind: 'crossing' | 'tee'
  /** A T's side, seen from the edge's first end to its second: 1 left, -1 right; 0 a crossing. */
  side: -1 | 0 | 1
  /** The painted path of the small closed shape the line is a side of (a column), else -1. */
  shape: number
  /** The line is a side of a filled path: a fill's boundary leaving. */
  filled: boolean
}

/** Per painted path and segment, read once per linework (`pathTable`). */
interface PathTable {
  /** Per segment: its painted path, -1 outside any. */
  path: Int32Array
  /** Per path: 1 a small closed shape (`shapeMaxMm`), 0 not, -1 not read yet. */
  small: Int8Array
  /** The filled paths in a grid of `FILL_CELL_MM` cells, and those too large for it. */
  fills: { cells: Map<number, number[]>; large: number[]; boxes: Float64Array } | null
  /** The hatch segments in a grid of `HATCH_CELL_MM` cells. */
  hatch: Map<number, number[]> | null
}

const FILL_CELL_MM = 10
const FILL_MAX_CELLS = 2500
const HATCH_CELL_MM = 5
const cellKey = (cx: number, cy: number) => (cx + 32768) * 65536 + (cy + 32768)

const pathTables = new WeakMap<object, PathTable>()

function pathTable(linework: PageLinework): PathTable {
  let table = pathTables.get(linework)
  if (!table) {
    const path = new Int32Array(linework.segmentCount).fill(-1)
    const paths = linework.paths
    if (paths)
      for (let p = 0; p < paths.count; p++) {
        const first = paths.firstSegment[p]
        path.fill(p, first, first + paths.segmentCount[p])
      }
    table = { path, small: new Int8Array(paths?.count ?? 0).fill(-1), fills: null, hatch: null }
    pathTables.set(linework, table)
  }
  return table
}

/** A fill Outline keeps to (DO5): a solid object color or a pattern (often hatch). */
const fillsSide = (style: LineworkPathStyle | undefined) =>
  !!style?.fill && (style.fill === 'pattern' || isSolidObjectFill(style.fill))

/** The box of path `p`'s segments. */
function pathBox(linework: PageLinework, p: number) {
  const paths = linework.paths!
  const c = linework.coords
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  const first = paths.firstSegment[p]
  for (let s = first; s < first + paths.segmentCount[p]; s++)
    for (const k of [4 * s, 4 * s + 2]) {
      minX = Math.min(minX, c[k])
      maxX = Math.max(maxX, c[k])
      minY = Math.min(minY, c[k + 1])
      maxY = Math.max(maxY, c[k + 1])
    }
  return { minX, minY, maxX, maxY }
}

/** DO6: a path filled, or closing on itself, no larger than `shapeMaxMm`: a column. */
function readSmall(linework: PageLinework, p: number): boolean {
  const paths = linework.paths!
  const count = paths.segmentCount[p]
  if (count < 2) return false
  const box = pathBox(linework, p)
  if (Math.max(box.maxX - box.minX, box.maxY - box.minY) > PDF_DETECT_FOLLOW.shapeMaxMm)
    return false
  if (fillsSide(paths.styles[paths.style[p]])) return true
  const c = linework.coords
  const first = paths.firstSegment[p]
  const last = first + count - 1
  return (
    count >= 3 &&
    Math.hypot(c[4 * last + 2] - c[4 * first], c[4 * last + 3] - c[4 * first + 1]) <=
      PDF_DETECT_FOLLOW.junctionMm
  )
}

/** The small closed shape (its path) the edge is a side of, else -1. A joined line is none. */
function shapeOf(page: LineFollowPage, edge: number): number {
  const { linework } = page.index
  if (edge >= linework.segmentCount || !linework.paths) return -1
  const table = pathTable(linework)
  const p = table.path[edge]
  if (p < 0) return -1
  if (table.small[p] < 0) table.small[p] = readSmall(linework, p) ? 1 : 0
  return table.small[p] ? p : -1
}

/** A stroke, not a fill repeating it (a way Outline takes first). */
const strokedEdge = (page: LineFollowPage, edge: number) => {
  const { style } = edgeLook(page, edge)
  return !style || stroked(style)
}

/** The counted edges with a segment in the grid cells along a→b, `reach` either side. */
function edgesAlong(page: LineFollowPage, a: Point2, b: Point2, reach: number): Set<number> {
  const { index } = page
  const n = index.linework.segmentCount
  const found = new Set<number>()
  const steps = Math.max(1, Math.ceil(distance(a, b) / PDF_CONTENT_SNAP.gridCellMm))
  for (let i = 0; i < steps; i++) {
    const p = { x: a.x + ((b.x - a.x) * i) / steps, y: a.y + ((b.y - a.y) * i) / steps }
    const q = { x: a.x + ((b.x - a.x) * (i + 1)) / steps, y: a.y + ((b.y - a.y) * (i + 1)) / steps }
    const box = {
      minX: Math.min(p.x, q.x) - reach,
      minY: Math.min(p.y, q.y) - reach,
      maxX: Math.max(p.x, q.x) + reach,
      maxY: Math.max(p.y, q.y) + reach,
    }
    for (const s of index.segmentsInBox(box)) if (counts(page, s)) found.add(edgeOfSegment(page, s))
    for (const l of index.linesInBox(box))
      if (index.visibleLines[l] && counts(page, page.table.lineSegment[l])) found.add(n + l)
  }
  return found
}

interface JunctionCache {
  classes: Uint8Array | null
  junctions: Map<number, EdgeJunction[]>
  pairs: Map<number, boolean>
}

/** Per linework index, as the look-ahead's walks: what counts changes with the snap classes. */
const junctionCaches = new WeakMap<object, JunctionCache>()

function junctionCache(page: LineFollowPage): JunctionCache {
  let held = junctionCaches.get(page.index)
  if (!held || held.classes !== page.classes) {
    held = { classes: page.classes, junctions: new Map(), pairs: new Map() }
    junctionCaches.set(page.index, held)
  }
  if (held.junctions.size >= PDF_DETECT_FOLLOW.junctionCacheSize) held.junctions.clear()
  if (held.pairs.size >= PDF_DETECT_FOLLOW.junctionCacheSize) held.pairs.clear()
  return held
}

/**
 * DO6: the counted lines meeting `edge` partway along or at its ends, in order along it from its
 * first end, labelled. Worked out once per page and edge, whatever the option.
 */
export function edgeJunctions(page: LineFollowPage, edge: number): EdgeJunction[] {
  const held = junctionCache(page)
  const kept = held.junctions.get(edge)
  if (kept) return kept
  const reach = PDF_DETECT_FOLLOW.junctionMm
  const [a, b] = edgeEnds(page, edge)
  const length = distance(a, b)
  const found: EdgeJunction[] = []
  if (length > reach) {
    const d = unit(a, b)
    const { linework } = page.index
    for (const other of edgesAlong(page, a, b, reach)) {
      if (other === edge) continue
      const [p, q] = edgeEnds(page, other)
      const dp = cross(d, sub(p, a))
      const dq = cross(d, sub(q, a))
      const onP = Math.abs(dp) <= reach
      const onQ = Math.abs(dq) <= reach
      if (onP && onQ) continue
      let t: number
      let kind: EdgeJunction['kind'] = 'tee'
      let side: EdgeJunction['side'] = 0
      if (onP) {
        t = dot(d, sub(p, a))
        side = dq > 0 ? 1 : -1
      } else if (onQ) {
        t = dot(d, sub(q, a))
        side = dp > 0 ? 1 : -1
      } else if (dp * dq < 0) {
        const tp = dot(d, sub(p, a))
        t = tp + ((dot(d, sub(q, a)) - tp) * dp) / (dp - dq)
        kind = 'crossing'
      } else continue
      if (t < -reach || t > length + reach) continue
      const segment = segmentOf(page, other)
      const style = linework.paths?.styles[page.table.style[segment]]
      found.push({
        t,
        at: { x: a.x + d.x * t, y: a.y + d.y * t },
        edge: other,
        kind,
        side,
        shape: shapeOf(page, other),
        filled: fillsSide(style),
      })
    }
    found.sort((j, k) => j.t - k.t || j.edge - k.edge)
  }
  held.junctions.set(edge, found)
  return found
}

/**
 * DO5, DO11: one of two parallel lines in one look at most `pairMaxMm` apart, side by side along
 * part of their length: a wall. Dashed lines and curves are none.
 */
function pairLine(page: LineFollowPage, edge: number): boolean {
  const held = junctionCache(page)
  const kept = held.pairs.get(edge)
  if (kept !== undefined) return kept
  const { junctionMm, pairMaxMm } = PDF_DETECT_FOLLOW
  const look = edgeLook(page, edge)
  const [a, b] = edgeEnds(page, edge)
  const length = distance(a, b)
  let pair = false
  if (!look.dashed && !isCurve(page, edge) && length > junctionMm) {
    const d = unit(a, b)
    for (const other of edgesAlong(page, a, b, pairMaxMm)) {
      if (other === edge || isCurve(page, other)) continue
      const [p, q] = edgeEnds(page, other)
      if (distance(p, q) <= junctionMm || Math.abs(dot(unit(p, q), d)) < STRAIGHT_COS) continue
      const offset = (cross(d, sub(p, a)) + cross(d, sub(q, a))) / 2
      if (Math.abs(offset) <= 2 * junctionMm || Math.abs(offset) > pairMaxMm) continue
      const tp = dot(d, sub(p, a))
      const tq = dot(d, sub(q, a))
      if (Math.min(length, Math.max(tp, tq)) - Math.max(0, Math.min(tp, tq)) <= junctionMm) continue
      const theirs = edgeLook(page, other)
      if (theirs.dashed || !sameLook(look, theirs)) continue
      pair = true
      break
    }
  }
  held.pairs.set(edge, pair)
  return pair
}

// ── Which side is filled (Outline, DO5, DO11) ────────────────────────────────────────────────

/** Whether `point` is inside a filled path (even-odd over its rings, each closed). */
function inFill(page: LineFollowPage, point: Point2): boolean {
  const { linework } = page.index
  const paths = linework.paths
  if (!paths) return false
  const table = pathTable(linework)
  if (!table.fills) {
    const cells = new Map<number, number[]>()
    const large: number[] = []
    const boxes = new Float64Array(4 * paths.count)
    for (let p = 0; p < paths.count; p++) {
      if (!paths.segmentCount[p] || !fillsSide(paths.styles[paths.style[p]])) continue
      const box = pathBox(linework, p)
      boxes.set([box.minX, box.minY, box.maxX, box.maxY], 4 * p)
      const [x0, y0] = [Math.floor(box.minX / FILL_CELL_MM), Math.floor(box.minY / FILL_CELL_MM)]
      const [x1, y1] = [Math.floor(box.maxX / FILL_CELL_MM), Math.floor(box.maxY / FILL_CELL_MM)]
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > FILL_MAX_CELLS) {
        large.push(p)
        continue
      }
      for (let cx = x0; cx <= x1; cx++)
        for (let cy = y0; cy <= y1; cy++) {
          const key = cellKey(cx, cy)
          const list = cells.get(key)
          if (list) list.push(p)
          else cells.set(key, [p])
        }
    }
    table.fills = { cells, large, boxes }
  }
  const { cells, large, boxes } = table.fills
  const here = cells.get(
    cellKey(Math.floor(point.x / FILL_CELL_MM), Math.floor(point.y / FILL_CELL_MM)),
  )
  const c = linework.coords
  const crosses = (ax: number, ay: number, bx: number, by: number) =>
    ay > point.y !== by > point.y && point.x < ax + ((point.y - ay) * (bx - ax)) / (by - ay)
  for (const p of [...(here ?? []), ...large]) {
    const k = 4 * p
    if (
      point.x < boxes[k] ||
      point.y < boxes[k + 1] ||
      point.x > boxes[k + 2] ||
      point.y > boxes[k + 3]
    )
      continue
    const first = paths.firstSegment[p]
    if (!page.index.visible[first]) continue
    const end = first + paths.segmentCount[p]
    let inside = false
    let ring = first
    for (let s = first; s < end; s++) {
      const [bx, by] = [c[4 * s + 2], c[4 * s + 3]]
      if (crosses(c[4 * s], c[4 * s + 1], bx, by)) inside = !inside
      const closes =
        s + 1 === end ||
        Math.abs(c[4 * (s + 1)] - bx) > PDF_DETECT_FOLLOW.junctionMm ||
        Math.abs(c[4 * (s + 1) + 1] - by) > PDF_DETECT_FOLLOW.junctionMm
      if (!closes) continue
      if (crosses(bx, by, c[4 * ring], c[4 * ring + 1])) inside = !inside
      ring = s + 1
    }
    if (inside) return true
  }
  return false
}

/**
 * Whether a hatch segment (`LINEWORK_HATCH`, shown or not) crosses the strip from `origin` along
 * `u` (a unit vector) from 0 to `length`, and across it along `v` from `v0` to `v1`.
 */
function hatchInStrip(
  page: LineFollowPage,
  origin: Point2,
  u: Point2,
  v: Point2,
  length: number,
  v0: number,
  v1: number,
): boolean {
  const { linework } = page.index
  const table = pathTable(linework)
  if (!table.hatch) {
    const cells = new Map<number, number[]>()
    const c = linework.coords
    for (let s = 0; s < linework.segmentCount; s++) {
      if (!(linework.segmentFlags[s] & LINEWORK_HATCH)) continue
      const [x0, x1] = [c[4 * s], c[4 * s + 2]].sort((m, n) => m - n)
      const [y0, y1] = [c[4 * s + 1], c[4 * s + 3]].sort((m, n) => m - n)
      for (let cx = Math.floor(x0 / HATCH_CELL_MM); cx <= Math.floor(x1 / HATCH_CELL_MM); cx++)
        for (let cy = Math.floor(y0 / HATCH_CELL_MM); cy <= Math.floor(y1 / HATCH_CELL_MM); cy++) {
          const key = cellKey(cx, cy)
          const list = cells.get(key)
          if (list) list.push(s)
          else cells.set(key, [s])
        }
    }
    table.hatch = cells
  }
  if (!table.hatch.size) return false
  const corners = [
    [0, v0],
    [length, v0],
    [0, v1],
    [length, v1],
  ].map(([along, across]) => ({
    x: origin.x + u.x * along + v.x * across,
    y: origin.y + u.y * along + v.y * across,
  }))
  const xs = corners.map((p) => p.x)
  const ys = corners.map((p) => p.y)
  const seen = new Set<number>()
  const c = linework.coords
  for (
    let cx = Math.floor(Math.min(...xs) / HATCH_CELL_MM);
    cx <= Math.floor(Math.max(...xs) / HATCH_CELL_MM);
    cx++
  )
    for (
      let cy = Math.floor(Math.min(...ys) / HATCH_CELL_MM);
      cy <= Math.floor(Math.max(...ys) / HATCH_CELL_MM);
      cy++
    )
      for (const s of table.hatch.get(cellKey(cx, cy)) ?? []) {
        if (seen.has(s)) continue
        seen.add(s)
        // The segment in the strip's frame, clipped to it (Liang-Barsky).
        const p = { x: c[4 * s] - origin.x, y: c[4 * s + 1] - origin.y }
        const q = { x: c[4 * s + 2] - origin.x, y: c[4 * s + 3] - origin.y }
        const [pu, pv, qu, qv] = [dot(p, u), dot(p, v), dot(q, u), dot(q, v)]
        let lo = 0
        let hi = 1
        const clip = (start: number, delta: number, min: number, max: number) => {
          if (delta === 0) return start >= min && start <= max
          const [t0, t1] = [(min - start) / delta, (max - start) / delta].sort((m, n) => m - n)
          lo = Math.max(lo, t0)
          hi = Math.min(hi, t1)
          return lo <= hi
        }
        if (clip(pu, qu - pu, 0, length) && clip(pv, qv - pv, v0, v1)) return true
      }
  return false
}

/**
 * DO11: whether `point` lies between two parallel lines in one look at most `pairMaxMm` apart, both
 * running past it: inside a wall drawn as a pair.
 */
function inPair(page: LineFollowPage, point: Point2): boolean {
  const { junctionMm, pairMaxMm } = PDF_DETECT_FOLLOW
  const near: { d: Point2; offset: number; look: LineLook }[] = []
  for (const edge of edgesAlong(page, point, point, pairMaxMm)) {
    if (isCurve(page, edge)) continue
    const look = edgeLook(page, edge)
    if (look.dashed) continue
    const [p, q] = edgeEnds(page, edge)
    const length = distance(p, q)
    if (length <= junctionMm) continue
    const d = unit(p, q)
    const t = dot(d, sub(point, p))
    const offset = cross(d, sub(point, p))
    if (t < 0 || t > length || Math.abs(offset) > pairMaxMm) continue
    near.push({ d, offset, look })
  }
  for (let i = 0; i < near.length; i++)
    for (let k = i + 1; k < near.length; k++) {
      const turn = dot(near[i].d, near[k].d)
      if (Math.abs(turn) < STRAIGHT_COS) continue
      const other = near[k].offset * Math.sign(turn)
      if (near[i].offset * other >= 0 || Math.abs(near[i].offset - other) > pairMaxMm) continue
      if (sameLook(near[i].look, near[k].look)) return true
    }
  return false
}

/** What Outline keeps to the side of (DO5): a fill or hatch, else a wall pair (DO11). */
export interface OutlineSide {
  mode: 'fill' | 'pair'
  /** 1: the left of the way walked, -1 the right. */
  side: 1 | -1
}

/**
 * Whether the `side` of a line going from `at` along `direction` (a unit vector) is filled: a probe
 * `sideProbeMm` on and `sideProbeMm` off it, in a filled path or a strip of hatch (`fill`), or
 * between the lines of a pair (`pair`).
 */
function sideFilled(
  page: LineFollowPage,
  at: Point2,
  direction: Point2,
  side: 1 | -1,
  mode: OutlineSide['mode'],
): boolean {
  const { sideProbeMm: o, hatchProbeMm } = PDF_DETECT_FOLLOW
  const normal = { x: -direction.y * side, y: direction.x * side }
  const probe = {
    x: at.x + direction.x * o + normal.x * o,
    y: at.y + direction.y * o + normal.y * o,
  }
  if (mode === 'pair') return inPair(page, probe)
  if (inFill(page, probe)) return true
  const origin = { x: at.x + direction.x * o * 0.5, y: at.y + direction.y * o * 0.5 }
  return hatchInStrip(page, origin, direction, normal, hatchProbeMm, o * 0.5, 2 * o)
}

/**
 * The side of a line going from `at` along `direction` that Outline keeps to: the one side filled
 * or hatched, else the one side with the line's pair (DO11, the face away from the pair's other
 * line); null with both or neither.
 */
export function outlineSideAt(
  page: LineFollowPage,
  at: Point2,
  direction: Point2,
): OutlineSide | null {
  for (const mode of ['fill', 'pair'] as const) {
    const left = sideFilled(page, at, direction, 1, mode)
    const right = sideFilled(page, at, direction, -1, mode)
    if (left !== right) return { mode, side: left ? 1 : -1 }
    if (left) return null
  }
  return null
}

/** A way that keeps `outline`'s side filled and the other not, from `at` (DO1). */
const keepsSide = (page: LineFollowPage, at: Point2, way: Point2, outline: OutlineSide) =>
  sideFilled(page, at, way, outline.side, outline.mode) &&
  !sideFilled(page, at, way, -outline.side as 1 | -1, outline.mode)

/** The way among `ways` from `at` that keeps to `outline`'s side, a stroke first; null if none. */
function outlineChoice(
  page: LineFollowPage,
  at: Point2,
  ways: readonly LineExit[],
  outline: OutlineSide,
): LineExit | null {
  let best: LineExit | null = null
  for (const way of ways) {
    if (!keepsSide(page, at, way.direction, outline)) continue
    if (!best || (strokedEdge(page, way.edge) && !strokedEdge(page, best.edge))) best = way
  }
  return best
}

/**
 * The way on at the end of a line that came along `arrival` to `end` that keeps to the side it
 * kept (Outline, DO1, DO11), for the helper on past a stop (`ruleWay`); null when the line keeps to
 * no side or no way does.
 */
export function outlineWay(
  page: LineFollowPage,
  end: Point2,
  arrival: Point2,
  ways: readonly LineExit[],
): LineExit | null {
  const length = Math.hypot(arrival.x, arrival.y)
  if (!length) return null
  const d = { x: arrival.x / length, y: arrival.y / length }
  const back = 2 * PDF_DETECT_FOLLOW.sideProbeMm
  const outline = outlineSideAt(page, { x: end.x - d.x * back, y: end.y - d.y * back }, d)
  return outline ? outlineChoice(page, end, ways, outline) : null
}

/**
 * The cache key of a walk from `point` on `edge` beyond its edge and direction: '' for `line`
 * (every walk from one edge one way goes on alike); else the option and where among the edge's
 * junctions it starts, which decides where it stops.
 */
export function walkStartKey(page: LineFollowPage, edge: number, point: Point2): string {
  const option = optionOf(page)
  if (option === 'line') return ''
  const [a, b] = edgeEnds(page, edge)
  const length = distance(a, b)
  const t = length ? dot(unit(a, b), sub(point, a)) : 0
  const reach = PDF_DETECT_FOLLOW.junctionMm
  let behind = 0
  let on = 0
  for (const junction of edgeJunctions(page, edge))
    if (junction.t < t - reach) behind++
    else if (junction.t <= t + reach) on = 1
  return `${option}#${2 * behind + on}`
}

// ── The walk ─────────────────────────────────────────────────────────────────────────────────

/**
 * Where a walk stopped: the plan's stop reasons. `corner`: a walk of one line (`oneLine`, DF29)
 * stops at the first real corner (DF16) it would turn through. `junction`: Every junction at a line
 * meeting or crossing it; `shape`: Between shapes at a small closed shape's or a wall pair's face.
 * Either goes on past it (`lookAheadPast`).
 */
export type LineWalkStop =
  | 'dead-end'
  | 'fork'
  | 'style'
  | 'curve'
  | 'closed'
  | 'corner'
  | 'junction'
  | 'shape'

export interface LineWalk {
  /** The start, the real corners (DF16) and the end, page mm. */
  points: Point2[]
  stop: LineWalkStop
  corners: number
  gaps: number
  lengthMm: number
  /** The edges gone along, in order. */
  edges: number[]
}

/** The corner where a line arriving along `direction` at `point` turns onto `exit`. */
function cornerOf(point: Point2, direction: Point2, exit: LineExit): Point2 {
  const denominator = direction.x * exit.direction.y - direction.y * exit.direction.x
  if (denominator === 0) return exit.at
  const t =
    ((exit.at.x - point.x) * exit.direction.y - (exit.at.y - point.y) * exit.direction.x) /
    denominator
  const corner = { x: point.x + direction.x * t, y: point.y + direction.y * t }
  return distance(corner, point) <= 2 * PDF_DETECT_FOLLOW.junctionMm ? corner : exit.at
}

/** The ways of `exits` in different directions: copies of a line count once (DF18). */
function byDirection(exits: readonly LineExit[]): LineExit[] {
  const kept: LineExit[] = []
  for (const exit of exits)
    if (!kept.some((other) => dot(other.direction, exit.direction) >= STRAIGHT_COS)) kept.push(exit)
  return kept
}

/**
 * DF4 to DF7, DF9, DF18: on from an edge's end, or why not. Straight on in the same look wins;
 * otherwise one way out in that look turns, two or more stop as a fork, a gap carried straight
 * over comes last.
 */
function nextExit(
  page: LineFollowPage,
  edge: number,
  point: Point2,
  direction: Point2,
  outline: OutlineSide | null = null,
): LineExit | LineWalkStop {
  const look = edgeLook(page, edge)
  const onward = exitsAt(page, point).filter(
    (exit) => exit.edge !== edge && dot(exit.direction, direction) > -STRAIGHT_COS,
  )
  const option = optionOf(page)
  if (option !== 'line') {
    const ways = byDirection(onward)
    // DO10: a column at the end, or a wall pair meeting it where it does not simply turn.
    if (
      option === 'shapes' &&
      (onward.some(
        (exit) => !edgeLook(page, exit.edge).dashed && passesNot(page, edge, exit.edge),
      ) ||
        (ways.length >= 2 &&
          onward.some((exit) => shapeOf(page, exit.edge) < 0 && pairLine(page, exit.edge))))
    )
      return 'shape'
    // DO1: the way that keeps the fill on its side, whatever its look.
    const kept = outline ? outlineChoice(page, point, ways, outline) : null
    if (kept) return isCurve(page, kept.edge) ? 'curve' : kept
  }
  const same = byDirection(onward.filter((exit) => sameLook(look, edgeLook(page, exit.edge))))
  const next =
    same.find((exit) => dot(exit.direction, direction) >= STRAIGHT_COS) ??
    (same.length === 1 ? same[0] : null)
  if (next && isCurve(page, next.edge)) return 'curve'
  // DO5: Every junction stops where another line meets the way on.
  if (next && option === 'junction' && byDirection(onward).length >= 2) return 'junction'
  if (next) return next
  if (same.length) return 'fork'
  const gap = gapExit(page, point, direction, look, edge)
  if (gap) return gap
  if (onward.some((exit) => isCurve(page, exit.edge))) return 'curve'
  return onward.length ? 'style' : 'dead-end'
}

/** A small closed shape `edge` is a side of, other than one `walked` is a side of. */
function passesNot(page: LineFollowPage, walked: number, edge: number): boolean {
  const shape = shapeOf(page, edge)
  return shape >= 0 && shape !== shapeOf(page, walked)
}

/** The ways out of `at` along the lines of `node`, to the `toward` side of `direction`. */
function branchesAt(
  page: LineFollowPage,
  node: readonly EdgeJunction[],
  at: Point2,
  direction: Point2,
  toward: 1 | -1,
): LineExit[] {
  const ways: LineExit[] = []
  for (const junction of node)
    for (const far of edgeEnds(page, junction.edge))
      if (
        distance(far, at) > PDF_DETECT_FOLLOW.junctionMm &&
        Math.sign(cross(direction, sub(far, at))) === toward
      )
        ways.push({ edge: junction.edge, at, far, direction: unit(at, far) })
  return ways
}

/**
 * DO5, DO6: what the option does at the first junction partway along the walker's edge that it
 * acts on, between where it came onto the edge and the edge's far end: a stop, or Outline's turn.
 * Null where none acts (always for `line`).
 */
function partwayNext(w: LineWalker): { at: Point2; next: LineExit | LineWalkStop } | null {
  const { page } = w
  const option = optionOf(page)
  if (option === 'line' || (option === 'outline' && !w.outline)) return null
  const all = edgeJunctions(page, w.edge)
  if (!all.length) return null
  const { junctionMm: reach, pairMaxMm } = PDF_DETECT_FOLLOW
  const [a, b] = edgeEnds(page, w.edge)
  const d = unit(a, b)
  const forward = dot(d, w.direction) >= 0
  const from = dot(d, sub(w.from, a))
  const to = dot(d, sub(w.to, a))
  const ahead = all.filter((j) =>
    forward ? j.t > from + reach && j.t < to - reach : j.t < from - reach && j.t > to + reach,
  )
  if (!ahead.length) return null
  if (!forward) ahead.reverse()
  // DO10: the shape or wall the walk starts on (the last stop's) is passed.
  const start = all.filter((j) => Math.abs(j.t - from) <= reach)
  const passed = new Set(start.map((j) => j.shape).filter((shape) => shape >= 0))
  passed.add(shapeOf(page, w.edge))
  const lineOf = (edge: number) => {
    const [p, q] = edgeEnds(page, edge)
    return unit(p, q)
  }
  let walls: Point2[] | null = null
  const stopsAt = (j: EdgeJunction) => {
    if (edgeLook(page, j.edge).dashed) return false
    if (j.shape >= 0) return !passed.has(j.shape)
    if (!pairLine(page, j.edge)) return false
    if (Math.abs(j.t - from) > pairMaxMm) return true
    walls ??= start.filter((s) => s.shape < 0 && pairLine(page, s.edge)).map((s) => lineOf(s.edge))
    const along = lineOf(j.edge)
    return !walls.some((wall) => Math.abs(dot(wall, along)) >= STRAIGHT_COS)
  }
  for (let i = 0; i < ahead.length; ) {
    let k = i + 1
    while (k < ahead.length && Math.abs(ahead[k].t - ahead[i].t) <= reach) k++
    const node = ahead.slice(i, k)
    i = k
    const at = node[0].at
    if (option === 'junction') return { at, next: 'junction' }
    if (option === 'shapes') {
      if (node.some(stopsAt)) return { at, next: 'shape' }
      continue
    }
    // Outline (DO1): on while its side stays filled and the other not; else onto the line that
    // keeps it so, toward the side gone empty, or away from the side filled too.
    const outline = w.outline!
    const other = -outline.side as 1 | -1
    const keep = sideFilled(page, at, w.direction, outline.side, outline.mode)
    if (keep && !sideFilled(page, at, w.direction, other, outline.mode)) continue
    const ways = branchesAt(page, node, at, w.direction, keep ? other : outline.side)
    const turn = outlineChoice(page, at, ways, outline)
    if (turn) return { at, next: isCurve(page, turn.edge) ? 'curve' : turn }
  }
  return null
}

/** Where a walk starts: a point on an edge, and the way along it (need not be a unit vector). */
export interface LineWalkStart {
  edge: number
  point: Point2
  direction: Point2
}

/**
 * A walk under way, so a caller with a budget can take it in parts (`advanceLineWalk`): the look-ahead
 * goes on with it at the next move instead of stalling one. Mutable; its owner keeps it.
 */
export interface LineWalker {
  readonly page: LineFollowPage
  readonly start: LineWalkStart
  /** One line (DF29): the walk stops at the first corner, as at a fork. */
  readonly oneLine: boolean
  /** The side Outline keeps to (DO1, DO11), read at the start; null for the other options. */
  readonly outline: OutlineSide | null
  /** Off `line`: the ways gone along, by edge, direction and where it came on (`visitKey`). */
  visits: Set<string>
  points: Point2[]
  edges: number[]
  seen: Set<number>
  corners: number
  gaps: number
  edge: number
  from: Point2
  to: Point2
  direction: Point2
  lengthMm: number
  /** The finished walk; null while under way. */
  done: LineWalk | null
}

export function beginLineWalk(
  page: LineFollowPage,
  start: LineWalkStart,
  options: { oneLine?: boolean } = {},
): LineWalker {
  const [a, b] = edgeEnds(page, start.edge)
  const far = dot({ x: b.x - a.x, y: b.y - a.y }, start.direction) >= 0 ? b : a
  const direction = distance(start.point, far) > 0 ? unit(start.point, far) : start.direction
  return {
    page,
    start,
    oneLine: !!options.oneLine,
    outline: optionOf(page) === 'outline' ? outlineSideAt(page, start.point, direction) : null,
    visits: new Set(),
    points: [start.point],
    edges: [start.edge],
    seen: new Set([start.edge]),
    corners: 0,
    gaps: 0,
    edge: start.edge,
    from: start.point,
    to: far,
    direction,
    lengthMm: 0,
    done: null,
  }
}

/**
 * Goes along at most `maxEdges` more edges of the walk; the finished walk, or null while it is
 * still under way. Finished, it returns the same walk again.
 */
export function advanceLineWalk(
  walker: LineWalker,
  maxEdges = Number.POSITIVE_INFINITY,
): LineWalk | null {
  const w = walker
  const { page, start } = w
  const line = optionOf(page) === 'line'
  for (let taken = 0; !w.done && taken < maxEdges; taken++) {
    // DO5, DO6: the option may stop or turn partway along; the edge then ends there.
    const partway = line ? null : partwayNext(w)
    if (partway) w.to = partway.at
    w.lengthMm += distance(w.from, w.to)
    const next = partway?.next ?? nextExit(page, w.edge, w.to, w.direction, w.outline)
    const { points, corners, gaps, edges } = w
    if (typeof next === 'string') {
      points.push(w.to)
      w.done = { points, stop: next, corners, gaps, lengthMm: w.lengthMm, edges }
      break
    }
    const straight = dot(next.direction, w.direction) >= STRAIGHT_COS
    // DF29: one line ends at its corner; the next goes on from there (`lookAheadPast`).
    if (w.oneLine && !straight) {
      points.push(cornerOf(w.to, w.direction, next))
      w.done = { points, stop: 'corner', corners, gaps, lengthMm: w.lengthMm, edges }
      break
    }
    // Off `line` an edge may be come onto partway, so a way is seen again by where it came on.
    const closesHere = !line && closesOnStart(w, next)
    if (line ? w.seen.has(next.edge) : closesHere || w.visits.has(visitKey(next))) {
      const closes = line ? next.edge === start.edge : closesHere
      points.push(closes ? cornerOf(w.to, w.direction, next) : w.to)
      if (closes && distance(points.at(-1)!, start.point) > PDF_DETECT_FOLLOW.junctionMm) {
        w.lengthMm += distance(points.at(-1)!, start.point)
        points.push(start.point)
      }
      w.done = { points, stop: 'closed', corners, gaps, lengthMm: w.lengthMm, edges }
      break
    }
    if (next.gap) {
      w.gaps++
      w.lengthMm += distance(w.to, next.at)
    }
    if (!straight) {
      w.corners++
      points.push(cornerOf(w.to, w.direction, next))
    }
    w.edge = next.edge
    w.seen.add(w.edge)
    if (!line) w.visits.add(visitKey(next))
    edges.push(w.edge)
    w.from = straight ? next.at : points.at(-1)!
    w.to = next.far
    w.direction = next.direction
  }
  return w.done
}

/** A way along an edge by where it starts: off `line` the walk comes onto edges partway. */
const visitKey = (exit: LineExit) =>
  `${exit.edge}>${exit.direction.x.toFixed(3)},${exit.direction.y.toFixed(3)}@${exit.at.x.toFixed(3)},${exit.at.y.toFixed(3)}`

/** Off `line`: the way goes along the start's edge, its way, to the start (a closed loop). */
function closesOnStart(w: LineWalker, next: LineExit): boolean {
  const { start } = w
  return (
    next.edge === start.edge &&
    dot(next.direction, start.direction) > 0 &&
    dot(sub(start.point, next.at), next.direction) >= -PDF_DETECT_FOLLOW.junctionMm
  )
}

/** The walk's points so far: its corners, and the far end of the edge it is on. */
export const lineWalkPoints = (walker: LineWalker): Point2[] =>
  walker.done ? walker.done.points : [...walker.points, walker.to]

/**
 * From `point` on `edge` in `direction` to the next decision point (with `oneLine`, DF29, the next
 * corner first). There is no length limit: every edge is gone along once, and coming back to one is
 * a closed loop.
 */
export function walkLine(
  page: LineFollowPage,
  start: LineWalkStart,
  options: { oneLine?: boolean } = {},
): LineWalk {
  return advanceLineWalk(beginLineWalk(page, start, options))!
}
