/**
 * Pure session helpers for edges constrained to walls in floor, roof and joist-system sketch
 * sessions (before wave E: wall locks). An intent rides on the segment starting at a vertex (start
 * vertex id → wall id) while the user edits; Accept writes the intents as `aligned` relations. What
 * a step does to the intents (keep, split, refuse, release) is `./edge-intents.ts`; Pick walls
 * produces a segment on a wall's exterior face carrying the intent.
 *
 * Sketch curves: a straight segment carries an intent on its wall's face line; an arc segment on an
 * arc wall's face circle (`arcSegmentAt`, `segmentOnCircle`). No other curve carries one.
 */
import { EDGE_LOCK_TOLERANCE_MM } from '../../config/editor-policy'
import type { SketchChain } from '../../geometry/sketch'
import { arcGeometry } from '../../geometry/sketch/curves'
import type { Point2 } from '../../geometry/vec2'

/** The line a locked edge lies on: a wall's exterior face (`building/edge-locks` `wallLockLine`). */
export interface WallCenterline {
  start: Point2
  end: Point2
}

/** Start vertex id → wall id of each locked segment in a session. */
export type LockIntents = Readonly<Record<string, string>>

/**
 * The straight segment of `chains` starting at `vertexId`: its end vertex, or null when there is
 * none or the segment is curved (a curved segment cannot be locked).
 */
function segmentAt(chains: readonly SketchChain[], vertexId: string) {
  for (const chain of chains) {
    const index = chain.vertices.findIndex((v) => v.id === vertexId)
    if (index < 0) continue
    if (index === chain.vertices.length - 1 && !chain.closed) return null
    if (chain.vertices[index].curve) return null
    return {
      chain,
      start: chain.vertices[index],
      end: chain.vertices[(index + 1) % chain.vertices.length],
    }
  }
  return null
}

/** Sets (wall id) or clears (null) the intent of the segment starting at `vertexId`. */
export function withLockIntent(
  intents: LockIntents,
  vertexId: string,
  wallId: string | null,
): LockIntents {
  const { [vertexId]: _old, ...rest } = intents
  return wallId === null ? rest : { ...rest, [vertexId]: wallId }
}

/**
 * Pick walls: an open two-vertex chain on wall `wallId`'s exterior face `line` (the engine knows no
 * wall records; callers pass the picked `wallLockSegment`) with the intent on its segment.
 */
export function pickWallSegment(
  wallId: string,
  line: WallCenterline,
  ids: { chainId: string; startVertexId: string; endVertexId: string },
): { chain: SketchChain; intents: LockIntents } {
  return {
    chain: {
      id: ids.chainId,
      closed: false,
      vertices: [
        { id: ids.startVertexId, x: line.start.x, y: line.start.y },
        { id: ids.endVertexId, x: line.end.x, y: line.end.y },
      ],
    },
    intents: { [ids.startVertexId]: wallId },
  }
}

/**
 * Whether the segment starting at `vertexId` lies on the wall's lock line `line` (both ends within
 * `EDGE_LOCK_TOLERANCE_MM` of its infinite line): lock marker when true, warning colour in sessions
 * when a locked segment is not.
 */
export function segmentOnCenterline(
  chains: readonly SketchChain[],
  vertexId: string,
  line: WallCenterline,
): boolean {
  const segment = segmentAt(chains, vertexId)
  return !!segment && endsOnCenterline(segment, line)
}

/** Same test with endpoints already resolved for a wall search. */
export function endsOnCenterline(segment: WallCenterline, line: WallCenterline): boolean {
  const dx = line.end.x - line.start.x,
    dy = line.end.y - line.start.y,
    length = Math.hypot(dx, dy)
  if (!length) return false
  const distance = (p: Point2) =>
    Math.abs((p.x - line.start.x) * dy - (p.y - line.start.y) * dx) / length
  return (
    distance(segment.start) <= EDGE_LOCK_TOLERANCE_MM &&
    distance(segment.end) <= EDGE_LOCK_TOLERANCE_MM
  )
}

/** The circle a locked arc edge lies on: an arc wall's face; `turn` +1 counterclockwise. */
export interface WallFaceCircle {
  center: Point2
  radius: number
  turn: 1 | -1
}

/** The circle of the arc from `start` to `end` with `bulge`, or null when it does not resolve. */
export function arcCircle(start: Point2, end: Point2, bulge: number): WallFaceCircle | null {
  const geometry = arcGeometry(start, end, bulge)
  return geometry
    ? { center: geometry.center, radius: geometry.radius, turn: geometry.sweep > 0 ? 1 : -1 }
    : null
}

/**
 * The arc segment of `chains` starting at `vertexId`: its chain, ends and circle, or null when
 * there is none, it is straight or another curve, or its arc does not resolve.
 */
export function arcSegmentAt(chains: readonly SketchChain[], vertexId: string) {
  for (const chain of chains) {
    const index = chain.vertices.findIndex((v) => v.id === vertexId)
    if (index < 0) continue
    if (index === chain.vertices.length - 1 && !chain.closed) return null
    const start = chain.vertices[index]
    if (start.curve?.kind !== 'arc') return null
    const end = chain.vertices[(index + 1) % chain.vertices.length]
    const circle = arcCircle(start, end, start.curve.bulge)
    return circle ? { chain, start, end, circle } : null
  }
  return null
}

/**
 * Whether the arc segment starting at `vertexId` lies on `circle`: the same centre and radius
 * within `EDGE_LOCK_TOLERANCE_MM`, walked either way (`segmentOnCenterline` for arcs).
 */
export function segmentOnCircle(
  chains: readonly SketchChain[],
  vertexId: string,
  circle: Pick<WallFaceCircle, 'center' | 'radius'>,
): boolean {
  const segment = arcSegmentAt(chains, vertexId)
  return !!segment && sameLockCircle(segment.circle, circle)
}

/** Compare already resolved face circles without searching the sketch again. */
export function sameLockCircle(
  { center, radius }: Pick<WallFaceCircle, 'center' | 'radius'>,
  circle: Pick<WallFaceCircle, 'center' | 'radius'>,
): boolean {
  return (
    Math.hypot(center.x - circle.center.x, center.y - circle.center.y) <= EDGE_LOCK_TOLERANCE_MM &&
    Math.abs(radius - circle.radius) <= EDGE_LOCK_TOLERANCE_MM
  )
}
