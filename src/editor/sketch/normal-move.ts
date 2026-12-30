/**
 * The normal move of one straight sketch line: the line moves parallel to itself, and the lines
 * joined to its ends keep their directions and stretch or shorten to meet it, through the edge
 * grips' `offsetLoopEdge`. Crossings are allowed, as in every sketch drag (the live check colors
 * them); a joined line never vanishes or reverses, so the move stops before that.
 *
 * Joined means joined in the chain, or drawn separately: an open end of the line on which exactly
 * one other vertex lies, the straight end of an open chain, counts as a corner. Anything else that
 * lies on a moved end (several lines, a curve, the middle of another chain) follows the end.
 */
import { NUMERIC_TOLERANCE_MM as EPS } from '../../config/editor-policy'
import { edgeGripState, offsetLoopEdge } from '../../geometry/edge-loop'
import {
  chainSegments,
  moveVerticesWithCleanup,
  type SketchChain,
  zeroLengthSegments,
} from '../../geometry/sketch'
import { distance, perpendicular, unit, type Point2 } from '../../geometry/vec2'
import type { SketchVertex } from '../../model/sketch'

/** Why Normal cannot be chosen (the axis chip's tooltip). */
export const NORMAL_MOVE_REASONS = {
  notALine: 'Only a straight line moves along its normal',
  parallel: 'A joined line runs parallel to this one',
  curve: 'A joined curve cannot stretch to meet this line',
  closed: 'The curve joined to both ends cannot stretch to meet this line',
} as const

export interface NormalMovePlan {
  chainId: string
  start: SketchVertex
  end: SketchVertex
  /** Unit left normal of start → end: positive distances move this way. */
  normal: Point2
  /** The line with its joined neighbors as one open chain; the line is its edge `edge`. */
  vertices: SketchVertex[]
  edge: number
  /** The chain's own neighbors, whose curves the move may change. */
  ownPrevious: boolean
  ownNext: boolean
}

const plain = ({ id, x, y }: SketchVertex): SketchVertex => ({ id, x, y })

/** The far end of the one separately drawn straight line joined at `vertex`, or null. */
function joinedFarEnd(
  chains: readonly SketchChain[],
  chainId: string,
  vertex: SketchVertex,
): SketchVertex | null {
  const found: (SketchVertex | null)[] = []
  for (const chain of chains)
    chain.vertices.forEach((other, index) => {
      if (chain.id === chainId && other.id === vertex.id) return
      if (distance(other, vertex) > EPS) return
      const last = chain.vertices.length - 1
      if (chain.closed || last < 1 || (index !== 0 && index !== last)) found.push(null)
      else if (index === 0) found.push(other.curve ? null : plain(chain.vertices[1]))
      else found.push(chain.vertices[last - 1].curve ? null : plain(chain.vertices[last - 1]))
    })
  return found.length === 1 ? found[0] : null
}

/** The normal move of the line at `startVertexId`, or why it has none. */
export function normalMovePlan(
  chains: readonly SketchChain[],
  chainId: string,
  startVertexId: string,
): NormalMovePlan | { disabled: string } {
  const chain = chains.find((entry) => entry.id === chainId)
  const segment =
    chain && chainSegments(chain).find((entry) => entry.startVertexId === startVertexId)
  const normal = segment && unit(perpendicular(directionOf(segment.start, segment.end)), EPS)
  if (!chain || !segment || segment.curve || !normal)
    return { disabled: NORMAL_MOVE_REASONS.notALine }
  const count = chain.vertices.length
  if (chain.closed && count < 3) return { disabled: NORMAL_MOVE_REASONS.closed }
  const ownPrevious = chain.closed || segment.index > 0
  const ownNext = chain.closed || segment.index + 2 < count
  const previous = ownPrevious
    ? chain.vertices[(segment.index + count - 1) % count]
    : joinedFarEnd(chains, chain.id, segment.start)
  const next = ownNext
    ? chain.vertices[(segment.index + 2) % count]
    : joinedFarEnd(chains, chain.id, segment.end)
  const vertices = [
    ...(previous ? [previous] : []),
    segment.start,
    // An open chain's last vertex starts no segment: a stale curve on it must not be read.
    ownNext ? segment.end : plain(segment.end),
    ...(next ? [next] : []),
  ]
  const edge = previous ? 1 : 0
  if (edgeGripState([{ id: chain.id, vertices }], 0, edge, true).kind !== 'ok') {
    const curves = [
      ownPrevious ? previous?.curve : undefined,
      ownNext ? segment.end.curve : undefined,
    ]
    return {
      disabled: curves.some((curve) => curve && curve.kind !== 'arc')
        ? NORMAL_MOVE_REASONS.curve
        : NORMAL_MOVE_REASONS.parallel,
    }
  }
  return {
    chainId,
    start: segment.start,
    end: segment.end,
    normal,
    vertices,
    edge,
    ownPrevious,
    ownNext,
  }
}

const directionOf = (a: Point2, b: Point2): Point2 => ({
  x: b.x - a.x,
  y: b.y - a.y,
})

/**
 * `chains` with the planned line moved by `distanceMm` along its normal, stopped where a joined line
 * would vanish (`clamped`). `on`: a point the moved line runs through (a snap target), whose
 * coordinate a horizontal or vertical line takes exactly.
 */
export function applyNormalMove(
  chains: readonly SketchChain[],
  plan: NormalMovePlan,
  distanceMm: number,
  on?: Point2 | null,
): { chains: SketchChain[]; applied: number; clamped: boolean } {
  const result = offsetLoopEdge(
    [{ id: plan.chainId, vertices: plan.vertices }],
    0,
    plan.edge,
    distanceMm,
    { open: true, valid: () => true },
  )
  const applied = result.applied as number
  if (!applied) return { chains: [...chains], applied: 0, clamped: result.clamped }
  const moved = result.loops[0].vertices
  const { start, end, normal } = plan
  const horizontal = start.y === end.y,
    vertical = start.x === end.x
  // Rounding left out: a horizontal or vertical line, and such joined lines, stay exactly so.
  const exact = (
    point: Point2,
    old: SketchVertex,
    far: SketchVertex | undefined,
    curved: boolean,
  ) => {
    let { x, y } = point
    if (far && !curved) {
      if (far.x === old.x) x = old.x
      if (far.y === old.y) y = old.y
    } else if (!far) {
      if (horizontal) x = old.x
      if (vertical) y = old.y
    }
    if (horizontal) y = on && !result.clamped ? on.y : old.y + normal.y * applied
    if (vertical) x = on && !result.clamped ? on.x : old.x + normal.x * applied
    return { x, y }
  }
  const previous = plan.edge ? plan.vertices[0] : undefined
  const newStart = exact(moved[plan.edge], start, previous, !!previous?.curve)
  const newEnd = exact(
    moved[plan.edge + 1],
    end,
    plan.vertices[plan.edge + 2],
    !!plan.vertices[plan.edge + 1].curve,
  )
  return {
    applied,
    clamped: result.clamped,
    chains: chains.map((chain) => {
      const own = chain.id === plan.chainId
      let changed = false
      const vertices = chain.vertices.map((vertex) => {
        const to =
          distance(vertex, start) <= EPS ? newStart : distance(vertex, end) <= EPS ? newEnd : null
        let next = to ? { ...vertex, ...to } : vertex
        if (own && plan.ownPrevious && vertex.id === previous?.id && vertex.curve)
          next = { ...next, curve: moved[0].curve }
        if (own && plan.ownNext && vertex.id === end.id && vertex.curve)
          next = { ...next, curve: moved[plan.edge + 1].curve }
        changed ||= next !== vertex
        return next
      })
      if (!changed) return chain
      const next = { ...chain, vertices }
      // What only follows an end may collapse; the line's own corners never do.
      return zeroLengthSegments(next).length ? moveVerticesWithCleanup(next, {}) : next
    }),
  }
}
