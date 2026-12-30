/**
 * The gable ends of a roof outline with inside corners: what the Gable preset and `shape: "gable"`
 * of the agent tools leave without a slope, so both make the same roof. Pure; reads the vertices of
 * a closed chain or loop alike.
 */
import { chainSegments, flattenLoop } from '../geometry/sketch/chains'
import { flattenCurve } from '../geometry/sketch/curves'
import { isConvexRing } from '../geometry/slab-soffit'
import { cross, distance, signedArea, sub, unit, type Point2 } from '../geometry/vec2'
import type { SketchVertex } from './sketch'

/** Sine of the turn up to which two edges run on in one line. */
const STRAIGHT_SINE = 1e-6
/** Sides whose lengths differ by less count as equally long (mm). */
const SAME_LENGTH_MM = 1

/** A side of the outline: one edge, or several that run on in one line. */
interface Side {
  /** The start vertices of its edges. */
  ids: string[]
  lengthMm: number
  curved: boolean
  /** The turn at its start, positive at an outside corner. */
  turn: number
}

function sidesOf(vertices: readonly SketchVertex[], ring: readonly Point2[]): Side[] {
  const winding = Math.sign(signedArea(ring))
  const pieces = chainSegments({ vertices: [...vertices], closed: true }).flatMap((segment) => {
    const points: Point2[] = [
      segment.start,
      ...(segment.curve ? flattenCurve(segment) : [segment.end]),
    ]
    const first = unit(sub(points[1], points[0])),
      last = unit(sub(points[points.length - 1], points[points.length - 2]))
    if (!first || !last) return []
    const lengthMm = points.slice(1).reduce((sum, p, i) => sum + distance(points[i], p), 0)
    return [{ id: segment.startVertexId, curved: !!segment.curve, first, last, lengthMm }]
  })
  const sides: Side[] = []
  pieces.forEach(({ id, curved, first, lengthMm }, index) => {
    const before = pieces[(index + pieces.length - 1) % pieces.length]
    const turn = cross(before.last, first) * winding
    const side = sides[sides.length - 1]
    if (side && !side.curved && !curved && Math.abs(turn) < STRAIGHT_SINE) {
      side.ids.push(id)
      side.lengthMm += lengthMm
    } else sides.push({ ids: [id], lengthMm, curved, turn })
  })
  // The first side may run on from the last one.
  const [first, last] = [sides[0], sides[sides.length - 1]]
  if (sides.length > 1 && !first.curved && !last.curved && Math.abs(first.turn) < STRAIGHT_SINE) {
    sides.pop()
    first.ids.push(...last.ids)
    first.lengthMm += last.lengthMm
    first.turn = last.turn
  }
  return sides
}

/**
 * The start vertices of the edges that end a wing of the outline, or null for an outline without
 * inside corners. A wing end lies between two outside corners and is no longer than either side
 * beside it. Where no side is, as with wings wider than they are long, the sides between two outside
 * corners that are shorter than one of their neighbors end the wings. The shortest go first and no
 * two lie beside each other, so every corner keeps a slope. Empty when nothing ends a wing: such a
 * roof slopes on every edge.
 */
export function wingEndEdges(vertices: readonly SketchVertex[]): ReadonlySet<string> | null {
  const ring = flattenLoop(vertices)
  if (ring.length < 3 || isConvexRing(ring)) return null
  const sides = sidesOf(vertices, ring),
    count = sides.length
  const beside = (index: number) => [(index + count - 1) % count, (index + 1) % count]
  const between = sides
    .map((_, index) => index)
    .filter(
      (index) =>
        !sides[index].curved &&
        sides[index].turn > STRAIGHT_SINE &&
        sides[(index + 1) % count].turn > STRAIGHT_SINE,
    )
    .sort((a, b) => sides[a].lengthMm - sides[b].lengthMm)
  const apart = (candidates: number[]) => {
    const taken = new Set<number>()
    for (const index of candidates)
      if (!beside(index).some((other) => taken.has(other))) taken.add(index)
    return [...taken]
  }
  const lengths = (index: number) => beside(index).map((other) => sides[other].lengthMm)
  let ends = apart(
    between.filter((i) => sides[i].lengthMm <= Math.min(...lengths(i)) + SAME_LENGTH_MM),
  )
  if (!ends.length)
    ends = apart(
      between.filter((i) => sides[i].lengthMm < Math.max(...lengths(i)) - SAME_LENGTH_MM),
    )
  return new Set(ends.flatMap((index) => sides[index].ids))
}
