/**
 * Slopes of floors and roofs in the saved model (schema 46): the design's slope format, what a
 * slope-defining edge is, and the rules a record's `edges` keep. A slope is saved as radians from
 * horizontal; `src/units/slope.ts` reads and writes it as text, and `src/geometry/slab-surface.ts`
 * builds the surface.
 */
import { SKETCH_CURVE_CHORD_TOLERANCE_MM } from '../config/editor-policy'
import { chainSegments, flattenLoop } from '../geometry/sketch/chains'
import {
  arcGeometry,
  flattenCurve,
  flattenPieceCount,
  type ArcGeometry,
  type CurveSegment,
} from '../geometry/sketch/curves'
import { analyzeLoops } from '../geometry/sketch/loops'
import { insideCornerMessage } from '../geometry/slab-inside-corners'
import { slabLayersProblem } from '../geometry/slab-layer-inputs'
import { isConvexRing } from '../geometry/slab-soffit'
import { ABOVE_MARK, type SlabEdgeInput, type SlabSurfaceInput } from '../geometry/slab-surface'
import type { Region } from '../geometry/topology'
import { signedArea, type Point2 } from '../geometry/vec2'
import type { LengthUnits } from '../units/length'
import { defaultSlopeFormat, type SlopeFormat } from '../units/slope'
import type { SketchLoop } from './sketch'
import type { RoofBreak, SlopeEdge, SlopeEdges } from './slab-shape'
import { isFiniteNumber } from './validation'

/**
 * How a design writes a slope: rise in 12 (`6/12`), a ratio (`1: 2`), degrees or percent. The type
 * and the default per unit family are declared once, in `src/units/slope.ts` (the model reads
 * units, never the reverse); this list is the saved values validation accepts.
 */
export type { SlopeFormat }
export { defaultSlopeFormat }
export { isConvexRing }
export const SLOPE_FORMATS = [
  'rise-12',
  'ratio',
  'degrees',
  'percent',
] as const satisfies readonly SlopeFormat[]

/**
 * The slope format in force in a design: its saved preference, else its unit family's default.
 * Floors and roofs both write their slopes in it (owner decision 8: the fixed percent of floors is
 * gone).
 */
export const designSlopeFormat = (doc: {
  preferences: { displayUnits: LengthUnits; slopeFormat?: SlopeFormat }
}): SlopeFormat => doc.preferences.slopeFormat ?? defaultSlopeFormat(doc.preferences.displayUnits)

/** A saved slope: radians from horizontal, strictly between flat and vertical. */
export const isSlopeRadians = (value: unknown): value is number =>
  isFiniteNumber(value) && value > 0 && value < Math.PI / 2

/** The two collections that share the edge shape. */
export type SlopedRecordKind = 'floor' | 'roof'

/** Whether an edge defines a slope: it saves `slopeRadians`. */
export const definesSlope = (
  edge: SlopeEdge | undefined,
): edge is SlopeEdge & {
  slopeRadians: number
} => edge?.slopeRadians !== undefined

/** The ids of the start vertices of a record's slope-defining edges, in saved order. */
export function slopeDefiningEdgeIds(record: { edges?: SlopeEdges }): string[] {
  const edges = record.edges ?? {}
  return Object.keys(edges).filter((vertexId) => definesSlope(edges[vertexId]))
}

/** Whether a record's surface is anything but flat: at least one edge defines a slope. */
export const isSloped = (record: { edges?: SlopeEdges }): boolean =>
  slopeDefiningEdgeIds(record).length > 0

/** Whether a floor or roof that slopes has an edge cut square to its slope (`SlopeEdge.cut`). */
export const hasSquareCutEdge = (record: { edges?: SlopeEdges; slopeArrow?: unknown }): boolean =>
  (isSloped(record) || record.slopeArrow !== undefined) &&
  Object.values(record.edges ?? {}).some((edge) => edge.cut !== undefined)

/** Minimum and maximum flat-sides count for a full-circle round eave (RSL11). */
export const ROUND_EAVE_MIN_SIDES = 3
export const ROUND_EAVE_MAX_SIDES = 64

/** Whether `value` is a valid flat-sides count (integer 3..64). */
export const isValidRoundSides = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= ROUND_EAVE_MIN_SIDES &&
  value <= ROUND_EAVE_MAX_SIDES

/** The messages of the rules below that a user reads (a session's Accept shows them). */
export const SLOPE_EDGE_MESSAGES = Object.freeze({
  notAnEdge: 'slope edge does not start an edge',
  range: 'slope must be greater than 0° and less than 90°',
  curved: 'slope is on a curved edge',
  inwardArc: 'An eave that curves inward cannot slope.',
  unsupportedCurve: 'Only circular arcs can define a slope.',
  arcNeighborMismatch:
    'A sloped arc must match the slope and offset of any adjacent straight eave.',
  invalidSides: 'Flat sides must be a whole number from 3 to 64.',
  hole: 'slope is on the edge of a hole',
  floorOverhang: 'a floor edge has no overhang',
  holeOverhang: 'overhang is on the edge of a hole',
  concaveFloor: 'A floor with several sloped edges needs a convex outline.',
  holes: 'Several sloped edges need an outline without holes.',
  curvedAbove: 'A curved edge needs a slope below the break to slope above it.',
  curvedCut: 'Only straight edges can be cut square to the slope.',
  holeCut: 'The edges of a hole are always plumb.',
})

/** The slope a roof goes on with above its break. */
export interface SecondSlope {
  /** The break's height over the roof's reference. */
  heightMm: number
  slopeRadians: number
}

/** The second slope of a saved or drafted roof; undefined without a break, or with a flat top. */
export const secondSlopeOf = (roof: { break?: RoofBreak | null }): SecondSlope | undefined =>
  roof.break?.above === 'slope' && isSlopeRadians(roof.break.slopeRadians)
    ? { heightMm: roof.break.heightMm, slopeRadians: roof.break.slopeRadians }
    : undefined

/** The second slope a break starts with: half the rise of the flattest sloped edge (RSS3). */
export function defaultSecondSlopeRadians(edges: SlopeEdges | undefined): number {
  const slopes = Object.values(edges ?? {}).flatMap((edge) =>
    definesSlope(edge) ? [Math.tan(edge.slopeRadians)] : [],
  )
  return Math.atan((slopes.length ? Math.min(...slopes) : 1) / 2)
}

/**
 * `roofBreak` with `change`, its fields kept in step: a second slope has an angle (the default when
 * none is known), a flat top has none. Every place that edits a break goes through this.
 */
export function roofBreakWith(
  roofBreak: RoofBreak,
  change: Partial<RoofBreak>,
  edges: SlopeEdges | undefined,
): RoofBreak {
  const { slopeRadians, coveringMaterialId, heightMm, above } = { ...roofBreak, ...change }
  return {
    heightMm,
    above,
    ...(above === 'slope'
      ? { slopeRadians: slopeRadians ?? defaultSecondSlopeRadians(edges) }
      : {}),
    ...(coveringMaterialId ? { coveringMaterialId } : {}),
  }
}

/** Slopes closer than this per unit of run are one: no line is drawn at the break. */
const SAME_RISE = 1e-6

/**
 * The slope `edge` has above the break: its own, else the roof's on a sloped edge. Undefined where it
 * stays upright, or goes on as it is below.
 */
export function slopeAboveBreak(
  edge: SlopeEdge | undefined,
  second: SecondSlope | undefined,
): number | undefined {
  if (!second || !edge) return undefined
  const own = isSlopeRadians(edge.aboveSlopeRadians) ? edge.aboveSlopeRadians : undefined
  if (!definesSlope(edge)) return own
  const above = own ?? second.slopeRadians
  return Math.abs(Math.tan(above) - Math.tan(edge.slopeRadians)) <= SAME_RISE ? undefined : above
}

/** A saved edge as the surface reads it, its slope above the break included. */
function slabEdgeInput(saved: SlopeEdge, second: SecondSlope | undefined): SlabEdgeInput {
  const edge: SlabEdgeInput = {}
  if (isSlopeRadians(saved.slopeRadians)) edge.slopeRadians = saved.slopeRadians
  if (saved.offsetMm !== undefined) edge.offsetMm = saved.offsetMm
  if (saved.overhangMm !== undefined) edge.overhangMm = saved.overhangMm
  const above = slopeAboveBreak(saved, second)
  if (above !== undefined) edge.above = { slopeRadians: above, atMm: second!.heightMm }
  if (saved.cut) edge.cut = saved.cut
  return edge
}

/** The outer loop of a valid loop set (the one at depth 0), or undefined. */
export function outerLoopOf(loops: readonly SketchLoop[]): SketchLoop | undefined {
  if (loops.length === 1) return loops[0]
  const id = analyzeLoops([...loops]).loops.find((loop) => loop.depth === 0)?.loop.id
  return loops.find((loop) => loop.id === id)
}

/**
 * Number of flat facets a sloped circular arc flattens into (RSL11):
 * - Flat sides (`sides` in 3..64): proportional to sweep angle, at least 1.
 * - Smooth (`sides === undefined`): from chord tolerance, capped at 64 for a full circle.
 */
export function slopedArcPieceCount(segment: CurveSegment, sides?: number): number {
  if (segment.curve?.kind !== 'arc') return 1
  const arc = arcGeometry(segment.start, segment.end, segment.curve.bulge)
  if (!arc) return 1
  const fraction = Math.abs(arc.sweep) / (2 * Math.PI)
  if (sides !== undefined) return Math.max(1, Math.round(sides * fraction))
  const maxForArc = Math.max(1, Math.round(ROUND_EAVE_MAX_SIDES * fraction))
  const minSmooth = Math.max(1, Math.ceil(Math.abs(arc.sweep) / (Math.PI / 6)))
  const chordPieces = flattenPieceCount(segment, SKETCH_CURVE_CHORD_TOLERANCE_MM, maxForArc)
  return Math.min(maxForArc, Math.max(minSmooth, chordPieces))
}

/**
 * Flattens one segment of a roof loop into its end points (excluding `segment.start`, including
 * `segment.end`), using `slopedArcPieceCount` when `segment` is a sloped circular arc.
 */
export function flattenSlopedSegment(segment: CurveSegment, edge?: SlopeEdge): Point2[] {
  if (!segment.curve) return [{ x: segment.end.x, y: segment.end.y }]
  if (segment.curve.kind === 'arc' && definesSlope(edge)) {
    const arc = arcGeometry(segment.start, segment.end, segment.curve.bulge)
    if (arc) {
      const pieces = slopedArcPieceCount(segment, edge.sides)
      const points: Point2[] = []
      for (let i = 1; i < pieces; i++) {
        const angle = arc.startAngle + (arc.sweep * i) / pieces
        points.push({
          x: arc.center.x + arc.radius * Math.cos(angle),
          y: arc.center.y + arc.radius * Math.sin(angle),
        })
      }
      points.push({ x: segment.end.x, y: segment.end.y })
      return points
    }
  }
  return flattenCurve(segment)
}

/** Whether any loop in `loops` has a sloped circular arc in `edges`. */
export function hasSlopedArc(loops: readonly SketchLoop[], edges?: SlopeEdges): boolean {
  if (!edges) return false
  for (const loop of loops)
    for (const vertex of loop.vertices)
      if (vertex.curve?.kind === 'arc' && definesSlope(edges[vertex.id])) return true
  return false
}

/** Flattens a closed loop using `flattenSlopedSegment` so sloped arcs match `slabEdges`. */
export function flattenSlopedLoop(loop: SketchLoop, edges?: SlopeEdges): Point2[] {
  const ring: Point2[] = []
  for (const segment of chainSegments({ vertices: loop.vertices, closed: true })) {
    ring.push({ x: segment.start.x, y: segment.start.y })
    if (segment.curve) {
      const pts = flattenSlopedSegment(segment, edges?.[segment.startVertexId])
      ring.push(...pts.slice(0, -1))
    }
  }
  return ring
}

/** The filled region of `loops` with sloped circular arcs flattened to their Smooth or Flat sides. */
export function slopedLoopsRegion(loops: readonly SketchLoop[], edges?: SlopeEdges): Region {
  const analysis = analyzeLoops([...loops])
  const outer = analysis.loops.find((loop) => loop.depth === 0)
  if (!analysis.valid || !outer) throw new Error('The roof outline is not a valid loop set')
  const shell = flattenSlopedLoop(outer.loop, edges)
  const holes = analysis.loops
    .filter((loop) => loop.depth === 1)
    .map((hole) => flattenSlopedLoop(hole.loop, edges))
  const area =
    Math.abs(signedArea(shell)) - holes.reduce((sum, hole) => sum + Math.abs(signedArea(hole)), 0)
  return { shell, holes, areaMm2: area }
}

/** The edges of a loop with the index of the flattened edge each starts at. */
function* flattenedEdges(loop: SketchLoop, edges?: SlopeEdges) {
  let index = 0
  for (const segment of chainSegments({ vertices: loop.vertices, closed: true })) {
    const saved =
      edges && Object.hasOwn(edges, segment.startVertexId)
        ? edges[segment.startVertexId]
        : undefined
    const pieces = segment.curve
      ? segment.curve.kind === 'arc' && definesSlope(saved)
        ? slopedArcPieceCount(segment, saved.sides)
        : flattenCurve(segment).length
      : 1
    yield { segment, index, pieces }
    index += pieces
  }
}

/** Normalized key for an unordered pair of face ids (e.g. `e0|e1`). */
const facePairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`)

/** Whether the crease between `faceA` and `faceB` is a smooth round-eave seam. */
export const isSmoothFacePair = (
  pairs: ReadonlySet<string> | undefined,
  faceA: string,
  faceB: string,
): boolean => Boolean(pairs?.size && pairs.has(facePairKey(faceA, faceB)))

const SAME_CIRCLE_TOL_MM = 1

/** Whether two circular arcs (`arcGeometry`) lie on one circle and sweep the same way: one round eave. */
export const onSameCircle = (
  a: Pick<ArcGeometry, 'center' | 'radius' | 'sweep'>,
  b: Pick<ArcGeometry, 'center' | 'radius' | 'sweep'>,
): boolean =>
  Math.hypot(a.center.x - b.center.x, a.center.y - b.center.y) <= SAME_CIRCLE_TOL_MM &&
  Math.abs(a.radius - b.radius) <= SAME_CIRCLE_TOL_MM &&
  Math.sign(a.sweep) === Math.sign(b.sweep)

/** Whether two sloped edges go on alike above the break. */
const sameAbove = (a: SlopeEdge, b: SlopeEdge, second: SecondSlope | undefined): boolean =>
  Math.abs((slopeAboveBreak(a, second) ?? 0) - (slopeAboveBreak(b, second) ?? 0)) <= 1e-6

const TANGENT_COS_MIN = Math.cos((5 * Math.PI) / 180)

/** Unit tangent vector of a segment at its start (`at = 'start'`) or end (`at = 'end'`). */
function segmentTangent(segment: CurveSegment, at: 'start' | 'end'): Point2 | null {
  if (segment.curve?.kind === 'arc') {
    const arc = arcGeometry(segment.start, segment.end, segment.curve.bulge)
    if (!arc) return null
    const angle = at === 'start' ? arc.startAngle : arc.endAngle
    const dir = Math.sign(arc.sweep)
    return { x: -Math.sin(angle) * dir, y: Math.cos(angle) * dir }
  }
  const dx = segment.end.x - segment.start.x
  const dy = segment.end.y - segment.start.y
  const len = Math.hypot(dx, dy)
  return len > 1e-9 ? { x: dx / len, y: dy / len } : null
}

/**
 * Computes which internal face seams on `loops` are smooth round-eave seams (hidden in linework,
 * excluded from ridge caps, and shaded smoothly in 3D). Flat-sides arcs (`sides !== undefined`)
 * produce no smooth seams so all their hips remain crisp and take ridge caps. With a second slope
 * the seams above the break (`second`) are smooth too.
 */
export function smoothFacePairs(
  loops: readonly SketchLoop[],
  edges: SlopeEdges | undefined,
  second?: SecondSlope,
): ReadonlySet<string> {
  const outer = edges && outerLoopOf(loops)
  if (!outer || !hasSlopedArc([outer], edges)) return new Set()
  const items = [...flattenedEdges(outer, edges)].map(({ segment, index, pieces }) => {
    const edge = Object.hasOwn(edges, segment.startVertexId)
      ? edges[segment.startVertexId]
      : undefined
    const sloped = definesSlope(edge)
    const arc =
      segment.curve?.kind === 'arc'
        ? arcGeometry(segment.start, segment.end, segment.curve.bulge)
        : null
    const smoothArc = sloped && arc !== null && edge.sides === undefined
    return {
      segment,
      startIdx: index,
      endIdx: index + pieces - 1,
      pieces,
      edge,
      sloped,
      arc,
      smoothArc,
    }
  })

  const pairs = new Set<string>()
  const addPair = (a: number, b: number): void => {
    pairs.add(facePairKey(`e${a}`, `e${b}`))
    if (second) pairs.add(facePairKey(`e${a}${ABOVE_MARK}`, `e${b}${ABOVE_MARK}`))
  }

  for (const item of items) {
    if (!item.smoothArc || !item.arc || item.pieces < 2) continue
    // Every pair of facets within the same smooth arc (including near the apex, e.g. RSL-A7) is smooth.
    for (let a = 0; a < item.pieces; a++) {
      for (let b = a + 1; b < item.pieces; b++) {
        addPair(item.startIdx + a, item.startIdx + b)
      }
    }
  }

  for (let i = 0; i < items.length; i++) {
    const curr = items[i]!
    const next = items[(i + 1) % items.length]!
    if (!curr.sloped || !next.sloped || !curr.edge || !next.edge) continue
    if (!curr.smoothArc && !next.smoothArc) continue
    const sameSlope =
      Math.abs((curr.edge.slopeRadians ?? 0) - (next.edge.slopeRadians ?? 0)) <= 1e-6 &&
      Math.abs((curr.edge.offsetMm ?? 0) - (next.edge.offsetMm ?? 0)) <= 1e-3 &&
      sameAbove(curr.edge, next.edge, second)
    if (!sameSlope) continue

    if (curr.smoothArc && next.smoothArc && curr.arc && next.arc) {
      if (onSameCircle(curr.arc, next.arc)) addPair(curr.endIdx, next.startIdx)
    } else if (!curr.segment.curve || !next.segment.curve) {
      // Smooth arc meeting a straight eave of the same slope and offset: smooth when tangent.
      const tEnd = segmentTangent(curr.segment, 'end')
      const tStart = segmentTangent(next.segment, 'start')
      if (tEnd && tStart && tEnd.x * tStart.x + tEnd.y * tStart.y >= TANGENT_COS_MIN) {
        addPair(curr.endIdx, next.startIdx)
      }
    }
  }

  return pairs
}

/**
 * The saved edges as one entry per edge of the flattened outer loop: the straight edge starting at
 * vertex `k` is the flattened edge at the index of that vertex's point; a sloped circular arc
 * copies its edge input onto each of its flattened facets; non-sloped curved segments get none.
 */
export function slabEdges(
  loops: readonly SketchLoop[],
  edges: SlopeEdges | undefined,
  second?: SecondSlope,
): (SlabEdgeInput | undefined)[] | undefined {
  const outer = edges && outerLoopOf(loops)
  if (!outer) return undefined
  const result: (SlabEdgeInput | undefined)[] = []
  for (const { segment, index, pieces } of flattenedEdges(outer, edges)) {
    if (!Object.hasOwn(edges, segment.startVertexId)) continue
    const saved = edges[segment.startVertexId]
    if (segment.curve && !(segment.curve.kind === 'arc' && definesSlope(saved))) continue
    const edge = slabEdgeInput(saved, second)
    for (let k = 0; k < pieces; k++) result[index + k] = edge
  }
  return result.length ? result : undefined
}

/**
 * The saved edges of each inner loop, in the order the non-outer loops appear in `loops`, as one
 * entry per edge of each flattened hole loop.
 */
export function slabHoleEdges(
  loops: readonly SketchLoop[],
  edges: SlopeEdges | undefined,
  second?: SecondSlope,
): ((SlabEdgeInput | undefined)[] | undefined)[] | undefined {
  const outer = edges && outerLoopOf(loops)
  if (!outer) return undefined
  let any = false
  const holes = loops.flatMap((loop) => {
    if (loop === outer) return []
    const result: (SlabEdgeInput | undefined)[] = []
    for (const { segment, index, pieces } of flattenedEdges(loop, edges)) {
      if (!Object.hasOwn(edges, segment.startVertexId)) continue
      const saved = edges[segment.startVertexId]
      if (segment.curve && !(segment.curve.kind === 'arc' && definesSlope(saved))) continue
      const edge = slabEdgeInput(saved, second)
      for (let k = 0; k < pieces; k++) result[index + k] = edge
      any = true
    }
    return [result.length ? result : undefined]
  })
  return any ? holes : undefined
}

/** A record whose outline and edge values name the faces of its surface. */
export interface SlopedLoops {
  loops: readonly SketchLoop[]
  edges?: SlopeEdges
}

function loopEdgeVertexIds(loop: SketchLoop, edges: SlopeEdges | undefined): Map<number, string> {
  const ids = new Map<number, string>()
  for (const { segment, index, pieces } of flattenedEdges(loop, edges)) {
    const id = segment.startVertexId
    if (!segment.curve) ids.set(index, id)
    else if (
      segment.curve.kind === 'arc' &&
      edges &&
      Object.hasOwn(edges, id) &&
      definesSlope(edges[id])
    )
      for (let k = 0; k < pieces; k++) ids.set(index + k, id)
  }
  return ids
}

/**
 * The start vertex of each straight edge and of each facet of a sloped arc of the flattened outer
 * loop, or with `hole` of that inner loop (`SlabFace.hole`), by its edge index there (a face's or
 * line's `edge`, `slabFaces`): the key of the saved edge. Never index `loop.vertices` with such an
 * edge index: a round eave has more edges than vertices.
 */
export function slabEdgeVertexIds(
  { loops, edges }: SlopedLoops,
  hole?: number,
): Map<number, string> {
  const outer = outerLoopOf(loops),
    loop = hole === undefined ? outer : loops.filter((entry) => entry !== outer)[hole]
  return loop ? loopEdgeVertexIds(loop, edges) : new Map()
}

/** `slabEdgeVertexIds` for one edge; null for a piece of an unsloped curved segment and outside the loop. */
export const slabEdgeVertexId = (record: SlopedLoops, index: number): string | null =>
  slabEdgeVertexIds(record).get(index) ?? null

/**
 * The start vertex of the edge that defines `face` (`SlabFace`), on the outer loop or, with `hole`,
 * on that courtyard's: null for a face no edge defines (flat, a shape, an arrow).
 */
export function slabFaceVertexId(
  record: SlopedLoops,
  face: { edge: number | string; hole?: number },
): string | null {
  if (typeof face.edge !== 'number') return null
  return slabEdgeVertexIds(record, face.hole).get(face.edge) ?? null
}

/**
 * The key of a face for what is saved or kept per face (framing planes): its edge's vertex id, marked
 * on the face above the roof's break, so the two slopes of one edge never share an entry.
 */
export function slabFaceKey(
  record: SlopedLoops,
  face: { edge: number | string; hole?: number; above?: true },
): string | null {
  const vertexId = slabFaceVertexId(record, face)
  return vertexId === null || !face.above ? vertexId : `${vertexId}${ABOVE_MARK}`
}

/** What a roof's surface depends on besides its outline and edges (`slopeEdgeRuleErrors`). */
export interface RoofSlopeFacts {
  flatAboveMm?: number
  second?: SecondSlope
  /** The thicknesses of its type's layers, top to bottom; absent: only the underside is checked. */
  layersMm?: readonly number[]
}

/** The facts of a saved or drafted roof with the layers of its type. */
export const roofSlopeFacts = (
  roof: { break?: RoofBreak },
  layers: readonly { thicknessMm: number }[] | undefined,
): RoofSlopeFacts => {
  const second = secondSlopeOf(roof)
  return {
    ...(roof.break?.above === 'flat' ? { flatAboveMm: roof.break.heightMm } : {}),
    ...(second ? { second } : {}),
    ...(layers ? { layersMm: layers.map((layer) => layer.thicknessMm) } : {}),
  }
}

/** The last answers of `insideCornerError`: a command, validation and the scene ask the same. */
const answers = new Map<string, string | null>()
const ANSWERS_KEPT = 64

/** Why the slopes of a roof with inside corners or courtyards make no roof, naming the edge, or null. */
function insideCornerError(
  loops: readonly SketchLoop[],
  outer: SketchLoop,
  edges: SlopeEdges,
  { flatAboveMm, second, layersMm = [] }: RoofSlopeFacts,
): string | null {
  const holeLoops = loops.filter((loop) => loop !== outer)
  const holeEdges = slabHoleEdges(loops, edges, second)
  const hasHoleEdges = (holeEdges ?? []).some((loop) =>
    (loop ?? []).some((edge) => edge?.slopeRadians !== undefined || (edge?.overhangMm ?? 0) > 0),
  )
  const ring = flattenSlopedLoop(outer, edges)
  const outerEdges = slabEdges(loops, edges, second)
  const hasAbove = [outerEdges, ...(holeEdges ?? [])].some((loop) =>
    loop?.some((edge) => edge?.above),
  )
  if (isConvexRing(ring) && !hasHoleEdges && !hasAbove) return null
  const input: SlabSurfaceInput = {
    outer: ring.map(({ x, y }) => ({ x, y })),
    holes: holeLoops.map((loop) => flattenSlopedLoop(loop, edges).map(({ x, y }) => ({ x, y }))),
    edges: outerEdges,
    ...(holeEdges ? { holeEdges } : {}),
    referenceMm: 0,
    thicknessMm: layersMm.reduce((sum, mm) => sum + mm, 0),
    layers: 'above',
    ...(flatAboveMm === undefined ? {} : { flatAboveMm }),
  }
  const key = JSON.stringify([input, layersMm])
  let answer = answers.get(key)
  if (answer === undefined) {
    const problem = slabLayersProblem(input, layersMm)
    const ownerLoop = problem?.hole !== undefined ? (holeLoops[problem.hole] ?? outer) : outer
    const at = problem
      ? [...flattenedEdges(ownerLoop, edges)].findIndex(
          ({ index, pieces }) => problem.edge < index + pieces,
        )
      : -1
    answer = problem && insideCornerMessage(problem.reason, at + 1, problem.hole)
  } else answers.delete(key)
  answers.set(key, answer)
  if (answers.size > ANSWERS_KEPT) answers.delete(answers.keys().next().value as string)
  return answer
}

/**
 * Whether circular arc `bulge` on `loop` bulges outward from the roof interior (RSL11).
 * On an outer loop (roof inside), outward bulge matches the loop's winding sign; on a hole loop
 * (roof outside), outward from the roof is opposite the hole's winding sign.
 */
export function isOutwardArcBulge(loop: SketchLoop, bulge: number, onHole = false): boolean {
  const area = signedArea(flattenLoop(loop.vertices))
  if (Math.abs(area) <= 1e-9 || !Number.isFinite(bulge) || bulge === 0) return false
  const outward = bulge * Math.sign(area) > 0
  return onHole ? !outward : outward
}

/**
 * Why the well-formed `edges` of a floor or roof do not fit its valid `loops`, as messages, or none
 * (Validation):
 * - every key is a vertex of a loop (the vertex starting the edge);
 * - on floors, a slope-defining edge is straight and on the outer loop, with no overhang;
 * - on roofs, a slope-defining edge may be straight or an outward-bulging circular arc (ellipses,
 *   splines, inward arcs, and arcs touching a straight sloped eave of a different slope or offset
 *   are refused);
 * - two or more slope-defining edges of a floor need a convex outer loop and no holes; those of a
 *   roof (and any courtyard inner loop with slopes or overhangs) must make one roof around its
 *   inside corners, in every layer when `facts` brings them.
 * - a square cut (`SlopeEdge.cut`) is on a straight edge of the outer loop; where the slab does not
 *   slope across the edge it changes nothing, so removing a slope never invalidates one.
 * Value ranges (the slope, a negative overhang) are checked where the values are read
 * (`validate/slope-edges.ts`).
 */
export function slopeEdgeRuleErrors(
  loops: readonly SketchLoop[],
  edges: SlopeEdges,
  kind: SlopedRecordKind,
  facts: RoofSlopeFacts = {},
): string[] {
  const outer = outerLoopOf(loops)
  const errors: string[] = []
  let defining = 0
  let hasHoleEdge = false
  let hasSlopedArcEdge = false
  let hasAbove = false
  const loopAreaSign = new Map<string, number>()
  const areaSignOf = (loop: SketchLoop): number => {
    let sign = loopAreaSign.get(loop.id)
    if (sign === undefined) {
      sign = Math.sign(signedArea(flattenLoop(loop.vertices)))
      loopAreaSign.set(loop.id, sign)
    }
    return sign
  }
  for (const [vertexId, edge] of Object.entries(edges)) {
    const loop = loops.find((candidate) => candidate.vertices.some((v) => v.id === vertexId))
    if (!loop) {
      errors.push(SLOPE_EDGE_MESSAGES.notAnEdge)
      continue
    }
    if (kind === 'floor' && edge.overhangMm !== undefined)
      errors.push(SLOPE_EDGE_MESSAGES.floorOverhang)
    if (edge.sides !== undefined && !isValidRoundSides(edge.sides))
      errors.push(SLOPE_EDGE_MESSAGES.invalidSides)
    const onHole = loop.id !== outer?.id
    if (edge.cut !== undefined) {
      if (onHole) errors.push(SLOPE_EDGE_MESSAGES.holeCut)
      else if (loop.vertices.some((v) => v.id === vertexId && v.curve))
        errors.push(SLOPE_EDGE_MESSAGES.curvedCut)
    }
    if (slopeAboveBreak(edge, facts.second) !== undefined) hasAbove = true
    if (!definesSlope(edge)) {
      if (kind === 'roof' && edge.overhangMm && onHole) hasHoleEdge = true
      if (
        edge.aboveSlopeRadians !== undefined &&
        loop.vertices.find((v) => v.id === vertexId)?.curve
      )
        errors.push(SLOPE_EDGE_MESSAGES.curvedAbove)
      continue
    }
    defining++
    const vertexIndex = loop.vertices.findIndex((v) => v.id === vertexId)
    const curve = loop.vertices[vertexIndex]?.curve
    if (kind === 'floor') {
      if (onHole) errors.push(SLOPE_EDGE_MESSAGES.hole)
      else if (curve !== undefined) errors.push(SLOPE_EDGE_MESSAGES.curved)
      continue
    }
    if (onHole) hasHoleEdge = true
    if (curve === undefined) continue
    if (curve.kind !== 'arc') {
      errors.push(SLOPE_EDGE_MESSAGES.unsupportedCurve)
      continue
    }
    const sign = areaSignOf(loop)
    const outward = sign !== 0 && curve.bulge * sign > 0
    if (onHole ? outward : !outward) {
      errors.push(SLOPE_EDGE_MESSAGES.inwardArc)
      continue
    }
    hasSlopedArcEdge = true
    // RSL11: a sloped arc touching a straight sloped eave of another slope or offset is refused.
    const n = loop.vertices.length
    const neighbors = [
      loop.vertices[(vertexIndex + n - 1) % n],
      loop.vertices[(vertexIndex + 1) % n],
    ]
    for (const neighbor of neighbors) {
      if (!neighbor || neighbor.curve !== undefined) continue
      const adj = Object.hasOwn(edges, neighbor.id) ? edges[neighbor.id] : undefined
      if (!definesSlope(adj)) continue
      const sameSlope = Math.abs(adj.slopeRadians - edge.slopeRadians) <= 1e-6
      const sameOffset = Math.abs((adj.offsetMm ?? 0) - (edge.offsetMm ?? 0)) <= 1e-3
      if (!sameSlope || !sameOffset || !sameAbove(adj, edge, facts.second)) {
        errors.push(SLOPE_EDGE_MESSAGES.arcNeighborMismatch)
        break
      }
    }
  }
  if (!outer) return errors
  if (kind === 'roof') {
    if (defining < 2 && !hasHoleEdge && !hasSlopedArcEdge && !hasAbove) return errors
    const error = errors.length ? null : insideCornerError(loops, outer, edges, facts)
    return error ? [error] : errors
  }
  if (defining < 2) return errors
  if (loops.length > 1) errors.push(SLOPE_EDGE_MESSAGES.holes)
  if (!isConvexRing(flattenLoop(outer.vertices))) errors.push(SLOPE_EDGE_MESSAGES.concaveFloor)
  return errors
}
