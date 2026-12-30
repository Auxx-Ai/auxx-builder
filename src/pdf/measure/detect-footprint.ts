/**
 * Detect from drawing: the smallest closed circle or square-cornered quadrilateral of a page's
 * shown linework that contains a point, as a sized count's center, angle and real size.
 *
 * - **Circles:** the reader's recognized arcs (`PageLinework.arcs`) of one center and radius whose
 *   sweeps add up to a full turn (a circle drawn in one piece or in quarters).
 * - **Quadrilaterals:** straight segments (curve pieces and hatch, `LINEWORK_HATCH`, left out; a
 *   segment in one of the reader's joined lines, taken as its whole line, so a dashed or pieced
 *   side is one edge) whose ends meet within the join tolerance are one corner; from each segment a
 *   ray from the point crosses, a walk turns left by 90° (within
 *   `PDF_SIZED_COUNT.cornerToleranceDeg`) or goes straight on at every corner until it comes back
 *   where it started after four turns. Collinear pieces of a side are joined; an X drawn inside a
 *   column is never taken (its turns are not square), nor is hatching (left out when the reader
 *   recognized it, and its lines do not close otherwise: only closed loops are taken).
 * - **Limits:** an outline with a side or diameter above `PDF_SIZED_COUNT.maxSizeMm` (real mm, at
 *   `scaleAt` under the point) is not detected; a page without a scale there detects nothing.
 *
 * - **Filled shapes**: with a `fill` source (`./detect-fill`), a solid filled circle or rectangle
 *   holding the point competes with the walk (the smaller wins), and one near the point is taken
 *   when no outline holds it.
 *
 * The local corner graph is built once per page index, region tile and join tolerance and kept
 * (`TILE_CACHE`), so the preview can ask on every pointer move. Pure but for that cache; reads the
 * linework through a structural index so it does not depend on the view's cache.
 */
import { PDF_SIZED_COUNT } from '../../config/pdf-policy'
import type { Point2 } from '../../geometry/vec2'
import { LINEWORK_CURVE, LINEWORK_HATCH, type PageLinework } from '../../integrations/pdf/linework'
import type { PdfDocument } from '../model/document'
import type { PdfCountFootprint } from './count-footprint'
import { scaleAt } from './scale'

/** What detection reads of a page's linework index (`LineworkIndex` fits). */
export interface DetectLineworkIndex {
  linework: PageLinework
  /** 1 per segment shown. */
  visible: Uint8Array
  /** Indices into `linework.arcs` of the arcs shown. */
  visibleArcs: readonly number[]
  segmentsInBox(box: { minX: number; minY: number; maxX: number; maxY: number }): number[]
}

/** A closed outline found on the paper (page mm). */
export type DetectedOutline =
  | { shape: 'round'; center: Point2; radiusMm: number }
  | {
      shape: 'rectangular'
      center: Point2
      /** Counterclockwise. */
      corners: [Point2, Point2, Point2, Point2]
      /** The angle of the width, radians in [0, π/2). */
      rotationRad: number
      /** Along `rotationRad`, page mm. */
      widthMm: number
      /** Square to the width, page mm. */
      lengthMm: number
    }

/** An outline under a point as a sized count would take it. */
export interface FootprintDetection {
  /** Page mm. */
  center: Point2
  /** The width's angle, radians in [0, π/2) (0 for a circle). */
  rotationRad: number
  /** The real size (the paper size times the scale's ratio under the point). */
  footprint: PdfCountFootprint
  /** The outline on the paper, page mm (a polygon; a circle in `CIRCLE_SEGMENTS` pieces). */
  outline: Point2[]
}

const QUARTER = Math.PI / 2
const CIRCLE_SEGMENTS = 48
/** Crossings of the ray a walk starts from, nearest first, at most. */
const MAX_STARTS = 96
/** Steps of one walk at most (each corner or straight continuation tried is one). */
const WALK_BUDGET = 400
/** Corners (nodes) of one walk at most. */
const MAX_DEPTH = 32
/** Local graphs kept per page index. */
const TILES_PER_INDEX = 16

interface LocalGraph {
  /** Node positions. */
  nx: Float64Array
  ny: Float64Array
  /** Edge ends (node indices), direction a → b (unit) and length. */
  ea: Int32Array
  eb: Int32Array
  ux: Float64Array
  uy: Float64Array
  /** Edge indices per node. */
  adjacency: number[][]
  circles: { center: Point2; radiusMm: number }[]
}

const TILE_CACHE = new WeakMap<object, Map<string, LocalGraph>>()

/** Builds the corner graph of the straight shown segments and the closed circles in `box`. */
function buildLocalGraph(
  index: DetectLineworkIndex,
  box: { minX: number; minY: number; maxX: number; maxY: number },
  tolerance: number,
): LocalGraph {
  const { linework, visible } = index
  const c = linework.coords
  const nodeX: number[] = []
  const nodeY: number[] = []
  const adjacency: number[][] = []
  const buckets = new Map<string, number[]>()
  const cell = Math.max(tolerance, 1e-6)
  const nodeAt = (x: number, y: number): number => {
    const gx = Math.floor(x / cell)
    const gy = Math.floor(y / cell)
    let best = -1
    let bestDistance = Infinity
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const node of buckets.get(`${gx + dx},${gy + dy}`) ?? []) {
          const distance = Math.hypot(nodeX[node] - x, nodeY[node] - y)
          if (distance <= tolerance && distance < bestDistance) {
            best = node
            bestDistance = distance
          }
        }
    if (best >= 0) return best
    const node = nodeX.length
    nodeX.push(x)
    nodeY.push(y)
    adjacency.push([])
    const key = `${gx},${gy}`
    const bucket = buckets.get(key)
    if (bucket) bucket.push(node)
    else buckets.set(key, [node])
    return node
  }
  const ea: number[] = []
  const eb: number[] = []
  const ux: number[] = []
  const uy: number[] = []
  const joined = new Set<number>()
  for (const s of index.segmentsInBox(box)) {
    const flags = linework.segmentFlags[s]
    if (!visible[s] || flags & (LINEWORK_CURVE | LINEWORK_HATCH) || linework.segmentArcs[s] >= 0)
      continue
    // A segment in a joined line (dashes, touching pieces) adds its whole line once.
    const line = linework.segmentLines[s]
    if (line >= 0 && joined.has(line)) continue
    if (line >= 0) joined.add(line)
    const from = line >= 0 ? linework.lines : c
    const at = line >= 0 ? 4 * line : 4 * s
    const ax = from[at]
    const ay = from[at + 1]
    const bx = from[at + 2]
    const by = from[at + 3]
    const length = Math.hypot(bx - ax, by - ay)
    if (!(length > tolerance)) continue
    const a = nodeAt(ax, ay)
    const b = nodeAt(bx, by)
    if (a === b) continue
    const edge = ea.length
    ea.push(a)
    eb.push(b)
    ux.push((nodeX[b] - nodeX[a]) / Math.hypot(nodeX[b] - nodeX[a], nodeY[b] - nodeY[a]))
    uy.push((nodeY[b] - nodeY[a]) / Math.hypot(nodeX[b] - nodeX[a], nodeY[b] - nodeY[a]))
    adjacency[a].push(edge)
    adjacency[b].push(edge)
  }
  // Circles: arcs of one center and radius sweeping a full turn together.
  const groups: { x: number; y: number; r: number; sweep: number }[] = []
  for (const i of index.visibleArcs) {
    const arc = linework.arcs[i]
    const { x, y } = arc.center
    if (x < box.minX || x > box.maxX || y < box.minY || y > box.maxY) continue
    const group = groups.find(
      (g) => Math.hypot(g.x - x, g.y - y) <= tolerance && Math.abs(g.r - arc.radiusMm) <= tolerance,
    )
    if (group) group.sweep += Math.abs(arc.sweep)
    else groups.push({ x, y, r: arc.radiusMm, sweep: Math.abs(arc.sweep) })
  }
  const fullTurn = 2 * Math.PI - (PDF_SIZED_COUNT.cornerToleranceDeg * Math.PI) / 180
  return {
    nx: Float64Array.from(nodeX),
    ny: Float64Array.from(nodeY),
    ea: Int32Array.from(ea),
    eb: Int32Array.from(eb),
    ux: Float64Array.from(ux),
    uy: Float64Array.from(uy),
    adjacency,
    circles: groups
      .filter((g) => g.sweep >= fullTurn)
      .map((g) => ({ center: { x: g.x, y: g.y }, radiusMm: g.r })),
  }
}

/** The graph around `point` (`reach` each way at least), from the cache or built. */
function localGraph(
  index: DetectLineworkIndex,
  point: Point2,
  reach: number,
  tolerance: number,
): LocalGraph {
  const tx = Math.floor(point.x / reach)
  const ty = Math.floor(point.y / reach)
  const key = `${tx},${ty},${reach.toPrecision(6)},${tolerance.toPrecision(4)}`
  let tiles = TILE_CACHE.get(index)
  if (!tiles) {
    tiles = new Map()
    TILE_CACHE.set(index, tiles)
  }
  const cached = tiles.get(key)
  if (cached) return cached
  const box = {
    minX: (tx - 1) * reach,
    minY: (ty - 1) * reach,
    maxX: (tx + 2) * reach,
    maxY: (ty + 2) * reach,
  }
  const graph = buildLocalGraph(index, box, tolerance)
  if (tiles.size >= TILES_PER_INDEX) tiles.delete(tiles.keys().next().value as string)
  tiles.set(key, graph)
  return graph
}

const turnOf = (dx: number, dy: number, wx: number, wy: number): number =>
  Math.atan2(dx * wy - dy * wx, dx * wx + dy * wy)

/**
 * The square-cornered quadrilateral a walk finds from edge `start` taken from node `from` (the
 * point on its left), or null.
 */
function walkQuad(
  graph: LocalGraph,
  start: number,
  from: number,
  maxSide: number,
): Point2[] | null {
  const corner = (PDF_SIZED_COUNT.cornerToleranceDeg * Math.PI) / 180
  const forward = graph.ea[start] === from
  const to = forward ? graph.eb[start] : graph.ea[start]
  const d0x = forward ? graph.ux[start] : -graph.ux[start]
  const d0y = forward ? graph.uy[start] : -graph.uy[start]
  const used = new Set<number>([start])
  const corners: number[] = []
  let budget = WALK_BUDGET
  const pos = (node: number) => ({ x: graph.nx[node], y: graph.ny[node] })

  const step = (
    node: number,
    dx: number,
    dy: number,
    turns: number,
    sideStart: number,
    depth: number,
  ): boolean => {
    if (--budget < 0 || depth > MAX_DEPTH) return false
    if (
      Math.hypot(graph.nx[node] - graph.nx[sideStart], graph.ny[node] - graph.ny[sideStart]) >
      maxSide
    )
      return false
    if (node === from) {
      const closing = turnOf(dx, dy, d0x, d0y)
      if (turns === 3 && Math.abs(closing - QUARTER) <= corner) {
        corners.push(node)
        return true
      }
      return turns === 4 && Math.abs(closing) <= corner
    }
    for (const left of [true, false]) {
      if (left && turns >= 4) continue
      for (const edge of graph.adjacency[node]) {
        if (used.has(edge)) continue
        const out = graph.ea[edge] === node
        const wx = out ? graph.ux[edge] : -graph.ux[edge]
        const wy = out ? graph.uy[edge] : -graph.uy[edge]
        const turn = turnOf(dx, dy, wx, wy)
        if (left ? Math.abs(turn - QUARTER) > corner : Math.abs(turn) > corner) continue
        const next = out ? graph.eb[edge] : graph.ea[edge]
        used.add(edge)
        if (left) corners.push(node)
        if (step(next, wx, wy, left ? turns + 1 : turns, left ? node : sideStart, depth + 1))
          return true
        if (left) corners.pop()
        used.delete(edge)
      }
    }
    return false
  }
  if (!step(to, d0x, d0y, 0, from, 1) || corners.length !== 4) return null
  return corners.map(pos)
}

/** A walk's four corners as a rectangle (`DetectedOutline`), or null when it does not hold `point`. */
function rectangleOf(corners: Point2[], point: Point2): DetectedOutline | null {
  for (let i = 0; i < 4; i++) {
    const a = corners[i]
    const b = corners[(i + 1) % 4]
    if ((b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x) < 0) return null
  }
  return rectangleFromCorners(corners)
}

/**
 * Four corners of a square-cornered quadrilateral, counterclockwise, as a rectangle
 * (`DetectedOutline`): its center, the width's angle in [0, π/2), width and length. Shared by the
 * corner walk and the filled shapes (`./detect-fill`).
 */
export function rectangleFromCorners(
  corners: readonly Point2[],
): Extract<DetectedOutline, { shape: 'rectangular' }> {
  const [c0, c1, c2, c3] = corners
  const s0 = (Math.hypot(c1.x - c0.x, c1.y - c0.y) + Math.hypot(c3.x - c2.x, c3.y - c2.y)) / 2
  const s1 = (Math.hypot(c2.x - c1.x, c2.y - c1.y) + Math.hypot(c0.x - c3.x, c0.y - c3.y)) / 2
  let theta = Math.atan2(c1.y - c0.y, c1.x - c0.x) % Math.PI
  if (theta < 0) theta += Math.PI
  const turned = theta >= QUARTER
  const rotationRad = turned ? theta - QUARTER : theta
  return {
    shape: 'rectangular',
    center: {
      x: (c0.x + c1.x + c2.x + c3.x) / 4,
      y: (c0.y + c1.y + c2.y + c3.y) / 4,
    },
    corners: [{ ...c0 }, { ...c1 }, { ...c2 }, { ...c3 }],
    rotationRad: rotationRad >= QUARTER - 1e-12 ? 0 : rotationRad,
    widthMm: turned ? s1 : s0,
    lengthMm: turned ? s0 : s1,
  }
}

export const outlineArea = (outline: DetectedOutline): number =>
  outline.shape === 'round'
    ? Math.PI * outline.radiusMm * outline.radiusMm
    : outline.widthMm * outline.lengthMm

/**
 * The smallest closed circle or square-cornered quadrilateral of the shown linework containing
 * `point` (page mm), with each side or the diameter at most `maxSizeMm` (page mm); segment ends
 * within `joinToleranceMm` meet. Null when there is none.
 */
export function detectOutline(input: {
  index: DetectLineworkIndex
  point: Point2
  maxSizeMm: number
  joinToleranceMm: number
}): DetectedOutline | null {
  const { index, point, maxSizeMm } = input
  const tolerance = Math.max(input.joinToleranceMm, 1e-6)
  if (!(maxSizeMm > 0)) return null
  const reach = maxSizeMm * Math.SQRT2 + tolerance
  const graph = localGraph(index, point, reach, tolerance)
  let best: DetectedOutline | null = null
  const consider = (outline: DetectedOutline) => {
    if (!best || outlineArea(outline) < outlineArea(best)) best = outline
  }
  for (const circle of graph.circles) {
    if (2 * circle.radiusMm > maxSizeMm + tolerance) continue
    if (Math.hypot(point.x - circle.center.x, point.y - circle.center.y) >= circle.radiusMm)
      continue
    consider({ shape: 'round', center: circle.center, radiusMm: circle.radiusMm })
  }
  // Edges the ray from the point toward +x crosses within reach, nearest first.
  const crossings: { edge: number; distance: number }[] = []
  for (let e = 0; e < graph.ea.length; e++) {
    const ax = graph.nx[graph.ea[e]]
    const ay = graph.ny[graph.ea[e]]
    const bx = graph.nx[graph.eb[e]]
    const by = graph.ny[graph.eb[e]]
    if (ay > point.y === by > point.y) continue
    const x = ax + ((point.y - ay) / (by - ay)) * (bx - ax)
    if (x <= point.x || x - point.x > reach) continue
    crossings.push({ edge: e, distance: x - point.x })
  }
  crossings.sort((a, b) => a.distance - b.distance)
  const maxSide = maxSizeMm + tolerance
  for (const { edge } of crossings.slice(0, MAX_STARTS)) {
    // Walk with the point on the left (counterclockwise).
    const ax = graph.nx[graph.ea[edge]]
    const ay = graph.ny[graph.ea[edge]]
    const leftOfForward = graph.ux[edge] * (point.y - ay) - graph.uy[edge] * (point.x - ax) > 0
    const from = leftOfForward ? graph.ea[edge] : graph.eb[edge]
    const corners = walkQuad(graph, edge, from, maxSide)
    const rectangle = corners && rectangleOf(corners, point)
    if (
      rectangle?.shape === 'rectangular' &&
      rectangle.widthMm <= maxSide &&
      rectangle.lengthMm <= maxSide &&
      Math.min(rectangle.widthMm, rectangle.lengthMm) > tolerance
    )
      consider(rectangle)
  }
  return best
}

/** An outline's polygon on the paper, page mm. */
export function detectedOutlinePolygon(outline: DetectedOutline): Point2[] {
  if (outline.shape === 'rectangular') return outline.corners.map((c) => ({ ...c }))
  return Array.from({ length: CIRCLE_SEGMENTS }, (_, i) => {
    const angle = (2 * Math.PI * i) / CIRCLE_SEGMENTS
    return {
      x: outline.center.x + outline.radiusMm * Math.cos(angle),
      y: outline.center.y + outline.radiusMm * Math.sin(angle),
    }
  })
}

/**
 * A filled shape for `detectFootprint` (`./detect-fill`'s `filledOutlineAt`): asked with the
 * largest side on the paper and the scale's ratio under the point; `inside` when it holds the point
 * (it then competes with the corner walk by area), else a shape near it (taken only when no outline
 * holds the point).
 */
export type FootprintFillSource = (
  maxSizeMm: number,
  ratio: number,
) => { outline: DetectedOutline; inside: boolean } | null

/** A real footprint of an outline on the paper at `ratio` (real mm per page mm). */
export function outlineFootprint(outline: DetectedOutline, ratio: number): PdfCountFootprint {
  return outline.shape === 'round'
    ? { shape: 'round', diameterMm: 2 * outline.radiusMm * ratio }
    : {
        shape: 'rectangular',
        widthMm: outline.widthMm * ratio,
        lengthMm: outline.lengthMm * ratio,
      }
}

/**
 * Detect from drawing (SC8): the smallest outline of the shown linework under `point` on `pageId`,
 * its center, angle and real size at the scale under the point; null when there is none, the page
 * has no scale there, or the outline is above `PDF_SIZED_COUNT.maxSizeMm`. With `fill` a filled
 * shape holding the point competes with the corner walk (the smaller wins), and a filled shape near
 * the point is taken when nothing holds it.
 */
export function detectFootprint(input: {
  document: PdfDocument
  pageId: string
  index: DetectLineworkIndex
  point: Point2
  /** Segment ends within this meet, page mm. */
  joinToleranceMm: number
  fill?: FootprintFillSource
}): FootprintDetection | null {
  const scale = scaleAt(input.document, input.pageId, input.point)
  if (!scale || !(scale.ratio > 0)) return null
  const ratio = scale.ratio
  const maxSizeMm = PDF_SIZED_COUNT.maxSizeMm / ratio
  const walked = detectOutline({
    index: input.index,
    point: input.point,
    maxSizeMm,
    joinToleranceMm: input.joinToleranceMm,
  })
  const filled = input.fill?.(maxSizeMm, ratio) ?? null
  let outline: DetectedOutline | null = walked
  if (filled?.inside && (!walked || outlineArea(filled.outline) <= outlineArea(walked)))
    outline = filled.outline
  else if (filled && !filled.inside && !walked) outline = filled.outline
  if (!outline) return null
  const footprint = outlineFootprint(outline, ratio)
  const max = PDF_SIZED_COUNT.maxSizeMm + PDF_SIZED_COUNT.matchToleranceMm
  const sizes =
    footprint.shape === 'round' ? [footprint.diameterMm] : [footprint.widthMm, footprint.lengthMm]
  if (sizes.some((size) => size > max)) return null
  return {
    center: { ...outline.center },
    rotationRad: outline.shape === 'rectangular' ? outline.rotationRad : 0,
    footprint,
    outline: detectedOutlinePolygon(outline),
  }
}
