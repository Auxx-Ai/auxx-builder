/**
 * The line under the cursor for the session modify tools that pick lines (Align, Trim, Offset,
 * Mirror's pick axis). Moved from `tools.ts` unchanged (TU-MOD-1). A curved segment is hit on its
 * true curve and its pick carries the curve, so the tools can refuse or follow it.
 */
import {
  livePointerType,
  NUMERIC_TOLERANCE_MM as EPS,
  pointerPolicy,
} from '../../../config/editor-policy'
import type { Point2 } from '../../../geometry/vec2'
import type { SketchCurve } from '../../../model/sketch'
import {
  chainSegments,
  closestPointOnCurve,
  type OffsetRun,
  projectPointOnSegment,
  type SketchChain,
} from '../../../geometry/sketch'
import type { SnapSketchPointer } from '../chain-tool'

/** A line picked by Align or Trim: a segment of the working chains or any other visible edge. */
export type SketchModifyPick =
  | {
      kind: 'session'
      chainId: string
      startVertexId: string
      start: Point2
      end: Point2
      /** The picked point on the segment (Trim: on the portion to keep); on the curve if curved. */
      point: Point2
      /** The segment's curve (absent: straight). */
      curve?: SketchCurve
      /** Offset on the selection (SOF7): what a placement acts on, not the segment's chain. */
      runs?: readonly OffsetRun[]
    }
  | { kind: 'edge'; key: string; start: Point2; end: Point2; point: Point2 }

/**
 * The nearest pickable line within the hit radius: session segments first, unless an edge is
 * nearer by more than a pixel (a drawn line under a session segment, a few microns off it, is the
 * same line on screen; picking it would trim to it and leave the segments not quite meeting).
 */
export function pickAt(
  pointer: SnapSketchPointer,
  chains: readonly SketchChain[],
  edges: boolean,
): SketchModifyPick | null {
  const radius = pointerPolicy(livePointerType()).handleHitRadiusPx * pointer.mmPerPixel
  let best: { pick: SketchModifyPick; distance: number } | null = null
  for (const chain of chains)
    for (const segment of chainSegments(chain)) {
      const hit = segment.curve
        ? closestPointOnCurve(segment, pointer.input)
        : projectPointOnSegment(pointer.input, segment.start, segment.end)
      if (hit.distance <= radius && (!best || hit.distance < best.distance - EPS))
        best = {
          distance: hit.distance,
          pick: {
            kind: 'session',
            chainId: chain.id,
            startVertexId: segment.startVertexId,
            start: { x: segment.start.x, y: segment.start.y },
            end: { x: segment.end.x, y: segment.end.y },
            point: hit.point,
            ...(segment.curve ? { curve: { ...segment.curve } } : {}),
          },
        }
    }
  const margin = () => (best?.pick.kind === 'session' ? Math.max(EPS, pointer.mmPerPixel) : EPS)
  if (edges) {
    // 3D face-pick projection: already ray-hit in 3D, so when no session segment is directly under
    // the cursor it wins cleanly without competing with distant edges.
    if (!best) {
      const faceTarget = pointer.targets.segments.find(
        (target) => !target.curve && target.key.startsWith('model-face:'),
      )
      if (faceTarget) {
        const hit = projectPointOnSegment(pointer.input, faceTarget.start, faceTarget.end)
        return {
          kind: 'edge',
          key: faceTarget.key,
          start: { ...faceTarget.start },
          end: { ...faceTarget.end },
          point: hit.point,
        }
      }
    }
    for (const target of pointer.targets.segments) {
      // The session's own chains are already offered as session segments.
      if (target.key.startsWith('session:') || target.key.startsWith('model-face:')) continue
      // A curved edge of another record is not a straight line for Align or Trim (its start/end are the chord).
      if (target.curve) continue
      const hit = projectPointOnSegment(pointer.input, target.start, target.end)
      if (hit.distance <= radius && (!best || hit.distance < best.distance - margin()))
        best = {
          distance: hit.distance,
          pick: {
            kind: 'edge',
            key: target.key,
            start: { ...target.start },
            end: { ...target.end },
            point: hit.point,
          },
        }
    }
  }
  return best?.pick ?? null
}
