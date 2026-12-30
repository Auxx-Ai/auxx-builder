/**
 * Align inside a sketch edit session: the edit. The tool itself is the shared pair tool, hosted by
 * `line.ts` (TU-MOD-4).
 */
import { sub, unit } from '../../../geometry/vec2'
import { degToRad } from '../../../units/angle'
import { NUMERIC_TOLERANCE_MM as EPS } from '../../../config/editor-policy'
import {
  chainSegments,
  SketchEditError,
  translateSegmentWithCleanup,
  type SketchChain,
} from '../../../geometry/sketch'
import {
  ALIGN_CURVE_MESSAGE,
  ALIGN_PARALLEL_MESSAGE,
  ALIGN_SAME_LINE_MESSAGE,
  ALIGN_SKETCH_LINE_MESSAGE,
  ALIGNED_MESSAGE,
} from './messages'
import type { SketchModifyPick } from './pick'
import { replaceChain } from './shared'

/** Sine of the largest angle between two lines Align still treats as parallel (0.01°). */
const ALIGN_PARALLEL_SINE = Math.sin(degToRad(0.01))

/**
 * Align: the session segment `target` moved perpendicular onto the line of `reference`. A curved
 * segment as either pick is refused (sketch curves, phase 1: `ALIGN_CURVE_MESSAGE`).
 */
export function alignSegment(
  chains: readonly SketchChain[],
  reference: Pick<SketchModifyPick, 'start' | 'end'> &
    Partial<
      Pick<Extract<SketchModifyPick, { kind: 'session' }>, 'chainId' | 'startVertexId' | 'curve'>
    >,
  target: { chainId: string; startVertexId: string },
): SketchChain[] {
  if (reference.chainId === target.chainId && reference.startVertexId === target.startVertexId)
    throw new SketchEditError(ALIGN_SAME_LINE_MESSAGE)
  const chain = chains.find((c) => c.id === target.chainId)
  const segment =
    chain && chainSegments(chain).find((s) => s.startVertexId === target.startVertexId)
  if (!chain || !segment) throw new SketchEditError(ALIGN_SKETCH_LINE_MESSAGE)
  // The reference's curve is read from the working chains when it is a session segment.
  const referenceCurve =
    reference.curve ??
    (reference.chainId !== undefined
      ? chainSegments(
          chains.find((c) => c.id === reference.chainId) ?? { vertices: [], closed: false },
        ).find((s) => s.startVertexId === reference.startVertexId)?.curve
      : undefined)
  if (segment.curve || referenceCurve) throw new SketchEditError(ALIGN_CURVE_MESSAGE)
  const along = unit(sub(reference.end, reference.start), EPS),
    own = unit(sub(segment.end, segment.start), EPS)
  if (!along || !own) throw new SketchEditError(ALIGN_PARALLEL_MESSAGE)
  if (Math.abs(along.x * own.y - along.y * own.x) > ALIGN_PARALLEL_SINE)
    throw new SketchEditError(ALIGN_PARALLEL_MESSAGE)
  const normal = { x: -along.y, y: along.x }
  const offset =
    (reference.start.x - segment.start.x) * normal.x +
    (reference.start.y - segment.start.y) * normal.y
  if (Math.abs(offset) <= EPS) throw new SketchEditError(ALIGNED_MESSAGE)
  return replaceChain(
    chains,
    translateSegmentWithCleanup(chain, target.startVertexId, {
      x: normal.x * offset,
      y: normal.y * offset,
    }),
  )
}
