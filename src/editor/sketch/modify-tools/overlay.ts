/**
 * What an overlay draws for a running session modify tool, shared by the builder's sketch overlay
 * (`src/app/use-sketch-tool.ts`) and the PDF's Edit sketch preview
 * (`src/pdf/measure/sketch/sketch-session.ts`). Pure; sketch coordinates.
 */
import type { CurveSegment, SketchChain } from '../../../geometry/sketch'
import { distance, type Point2 } from '../../../geometry/vec2'
import { changedSegments } from './changed-segments'
import type { SketchModifyPick } from './pick'
import { modifyScaleLines } from './scale'
import type { SketchModifyState } from './shared'

/**
 * The overlay of a modify tool: the base point or origin (`markers`), the dashed lines (`lines`:
 * base to the live point, Mirror's drawn axis, Rotate's reference ray, Scale's reference line),
 * the solid lines (`solid`: Scale's factor line), Align's or Trim's first pick (`picked`), a first
 * pick that never changes (`reference`) and what a click would produce (`result`: Align's or Trim's
 * hovered second pick, Offset's preview).
 */
export interface SketchModifyOverlay {
  markers: Point2[]
  lines: [Point2, Point2][]
  solid?: [Point2, Point2][]
  picked: CurveSegment[]
  reference?: CurveSegment[]
  result?: CurveSegment[]
}

/** A modify tool's pick as the overlay draws it: along its curve when it is a curved session segment. */
export function modifyPickSegment(pick: SketchModifyPick): CurveSegment {
  return {
    start: pick.start,
    end: pick.end,
    ...(pick.kind === 'session' && pick.curve ? { curve: pick.curve } : {}),
  }
}

/**
 * What the overlay draws for a modify tool: the base point or origin, the line to the live point,
 * Rotate's reference ray, Scale's reference line (dashed) and factor line (solid), and Align's or
 * Trim's first pick and hovered result. A first pick that never changes is the `reference` (Align's
 * line to align to, the boundary of Trim's Single mode: solid, and dashed along its line); Trim to
 * Corner's first pick is a part to keep and stays in `picked`. `result` is what the click on the
 * hovered second pick would produce (`state.result`), dashed over the unchanged working chains;
 * for Offset, what its preview adds or moves against those `chains` (TG8).
 */
export function modifyOverlay(
  state: SketchModifyState,
  chains: readonly SketchChain[],
): SketchModifyOverlay {
  const markers: Point2[] = [],
    lines: [Point2, Point2][] = [],
    solid: [Point2, Point2][] = [],
    picked: CurveSegment[] = []
  if (state.base) markers.push(state.base)
  // Scale, once its reference length is set: the dashed line ends on the reference point and the
  // factor line follows the pointer (or shows the held factor). Before that the line below.
  const scale = modifyScaleLines(state)
  if (state.base && scale) {
    lines.push([state.base, scale.reference])
    if (scale.factorEnd) solid.push([state.base, scale.factorEnd])
  } else if (state.base && state.live && state.phase !== 'base' && state.phase !== 'origin')
    lines.push([state.base, state.live])
  if (state.base && state.reference) {
    const reach = state.live ? Math.max(distance(state.live, state.base), 1) : 1000
    lines.push([
      state.base,
      {
        x: state.base.x + state.reference.x * reach,
        y: state.base.y + state.reference.y * reach,
      },
    ])
  }
  const pair = state.tool === 'align' || state.tool === 'trim'
  const fixed = state.tool === 'align' || (state.tool === 'trim' && state.single === true)
  // Offset on the selection: every selected segment where it lies now, beside the preview (SOF7).
  const first = state.offsetRuns
    ? [...state.offsetRuns.segments]
    : state.first
      ? [modifyPickSegment(state.first)]
      : []
  if (!fixed) picked.push(...first)
  const result = pair
    ? state.result
    : state.tool === 'offset' && state.preview
      ? changedSegments(chains, state.preview)
      : null
  return {
    markers,
    lines,
    solid,
    picked,
    ...(fixed && first.length ? { reference: first } : {}),
    ...(result?.length ? { result } : {}),
  }
}
