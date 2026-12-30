/**
 * Draw offset (docs/tasks/done/draw-offset): with the bar's Offset switch on, what a drawing tool
 * creates lies parallel to what the user clicks or picks, at the distance. One function offsets a
 * tool output where the controller takes it (`machineToolEvent`), so sessions, DL drawing and every
 * consumer policy behave the same; one more gives the overlay the clicked path and the result.
 *
 * Sides: an open chain (Line, Arc) left of its drawing direction; a closed one (closed Line,
 * Rectangle, Circle) outward by its winding; Pick lines and Pick walls the cursor's side of the
 * edge at the chain's first pick (`SketchToolOutput.side`). `flipped` (Space) and a negative
 * distance take the other side. Ellipse and the axis tools are never offset. Pure; refusals throw
 * `SketchEditError` (`OFFSET_SHARP_REASON`, `OFFSET_COLLAPSE_REASON`, …).
 *
 * A spline (the Spline tool) offsets as a chain of arcs within 0.1 mm (`offsetChain` through
 * `splineChainAsArcs`), so the result has more vertices than the output (new ids from `newId`);
 * where the offset is tighter than the curve it refuses.
 */
import type { SketchVertex } from '../../model/sketch'
import {
  flattenChain,
  type IdGenerator,
  OFFSET_ELLIPSE_REASON,
  offsetChain,
  rectangleFromCorners,
  SketchEditError,
} from '../../geometry/sketch'
import { distance, signedArea, type Point2 } from '../../geometry/vec2'
import { NUMERIC_TOLERANCE_MM as EPS } from '../../config/editor-policy'
import type { ChainToolState } from './chain-tool'
import { previewIds, previewPolyline } from './curve-tool-common'
import type { PickToolState } from './pick-tool'
import type { SketchToolKind } from './policy'
import type { RectangleToolState } from './rectangle-tool'
import { splineToolPendingOutput, type SplineToolState } from './spline-tool'
import type { SketchToolOutput } from './tool-types'
import {
  isCurveToolState,
  sketchCurvePreview,
  sketchToolReducer,
  type SketchCurveToolState,
} from './tools'

/** Draw offset: never saved. `distanceMm` signed (negative: the other side); `flipped` is Space. */
export interface DrawOffsetOptions {
  on: boolean
  distanceMm: number
  flipped: boolean
}

/** The switch off at 0 mm, not flipped: the initial value of an editor session. */
export const DRAW_OFFSET_OFF: DrawOffsetOptions = Object.freeze({
  on: false,
  distanceMm: 0,
  flipped: false,
})

/** Why the Offset switch is disabled for `tool`, or null when it can offset (Ellipse only). */
export const drawOffsetUnavailableReason = (tool: string | null | undefined): string | null =>
  tool === 'ellipse' ? OFFSET_ELLIPSE_REASON : null

/**
 * Whether `options` offset what `tool` creates: the switch on with a finite, non-zero distance,
 * and a tool that can be offset (not Ellipse). Otherwise output and preview are exactly as today.
 */
export function drawOffsetActive(
  options: DrawOffsetOptions | null | undefined,
  tool?: SketchToolKind | string,
): options is DrawOffsetOptions {
  return (
    !!options &&
    options.on &&
    Number.isFinite(options.distanceMm) &&
    Math.abs(options.distanceMm) > EPS &&
    drawOffsetUnavailableReason(tool) === null
  )
}

/**
 * The side `output` is offset to before `flipped` and the distance's sign: 1 left of its
 * direction, −1 right. Picks take the cursor's side recorded at the chain's first pick; other
 * closed loops go outward (left is inside a counterclockwise loop), open chains left.
 */
export function drawOffsetSide(
  output: Pick<SketchToolOutput, 'tool' | 'vertices' | 'closed' | 'side'>,
): 1 | -1 {
  if (output.tool === 'pick') return output.side ?? 1
  if (!output.closed) return 1
  return signedArea(flattenChain(output)) > 0 ? -1 : 1
}

/**
 * `output` offset by `options` (`offsetChain` with `keepIds`, mitred corners, curves concentric):
 * the same output with moved vertices, an offset Pick walls output without its lock intents
 * (owner decision 1: the copy is not locked) and an Arc without `joins` (its start left the chain
 * end it was drawn from). Unchanged when the options are inactive for the tool or the output is
 * an axis. A spline offsets as arcs (see the module comment), new vertices from `newId` (else
 * `<start id>~<n>`, `splineChainAsArcs`). Throws `SketchEditError` when the offset is refused.
 */
export function drawOffsetOutput(
  output: SketchToolOutput,
  options: DrawOffsetOptions | null | undefined,
  newId?: IdGenerator,
): SketchToolOutput {
  if (output.axis || !drawOffsetActive(options, output.tool)) return output
  const side = (drawOffsetSide(output) * (options.flipped ? -1 : 1)) as 1 | -1
  const offset = offsetChain(
    { id: 'draw-offset', vertices: output.vertices, closed: output.closed },
    options.distanceMm,
    side,
    newId ? { newVertexId: newId } : {},
    { keepIds: true },
  )
  const { locks: _locks, joins: _joins, ...rest } = output
  return { ...rest, vertices: offset.vertices }
}

/**
 * What the overlay draws while draw offset is active (owner decision 3): `dashed` is the clicked
 * or picked path (the chain draft with its live point, the rectangle, the curve tool's shape, the
 * pick candidate with the Pick chain it would join), `solid` the result of the next click or
 * finish, or null when there is nothing to offset yet or the offset is refused, with the reason in
 * `error`. Polylines in sketch millimeters, curves flattened, a closed one repeating its first point.
 */
export interface DrawOffsetPreview {
  dashed: Point2[][]
  solid: Point2[][] | null
  error?: string
}

/** A drawing tool's state as far as the preview reads it (the machine's `toolState`). */
type PreviewToolState = { tool: string } | null | undefined

/** The output the running tool would hand over at its next click or finish, or null. */
function pendingOutput(state: PreviewToolState): {
  output: SketchToolOutput | null
  dashed: Point2[][]
} {
  if (!state) return { output: null, dashed: [] }
  if (state.tool === 'chain') {
    const chain = state as ChainToolState
    if (chain.axis) return { output: null, dashed: [] }
    const points: SketchVertex[] = chain.vertices.map((vertex) => ({ ...vertex }))
    const first = points[0],
      last = points.at(-1)
    const live = chain.live
    let closed = false
    if (live && last && distance(live, last) > EPS) {
      if (points.length >= 3 && distance(live, first) <= EPS) closed = true
      else points.push({ id: 'draw-offset-live', x: live.x, y: live.y })
    }
    const dashed = points.length >= 2 ? [previewPolyline(points, closed)] : []
    return {
      output: points.length >= 2 ? { tool: 'chain', vertices: points, closed } : null,
      dashed,
    }
  }
  if (state.tool === 'rectangle') {
    const rectangle = state as RectangleToolState
    if (!rectangle.first || !rectangle.live) return { output: null, dashed: [] }
    try {
      const vertices = rectangleFromCorners(rectangle.first, rectangle.live, previewIds())
      return {
        output: { tool: 'rectangle', vertices, closed: true },
        dashed: [previewPolyline(vertices, true)],
      }
    } catch (error) {
      if (!(error instanceof SketchEditError)) throw error
      return { output: null, dashed: [] }
    }
  }
  if (state.tool === 'spline') {
    // The spline through the placed points and the cursor, as Enter would finish it now.
    const output = splineToolPendingOutput(state as SplineToolState, { newId: previewIds() })
    return {
      output,
      dashed: output ? [previewPolyline(output.vertices, output.closed)] : [],
    }
  }
  if (isCurveToolState(state)) {
    const curve = state as SketchCurveToolState
    if (curve.tool === 'ellipse') return { output: null, dashed: [] }
    const step = curve.pointer
      ? sketchToolReducer(curve, { type: 'click', pointer: curve.pointer }, { newId: previewIds() })
      : null
    if (step?.output)
      return {
        output: step.output,
        dashed: [previewPolyline(step.output.vertices, step.output.closed)],
      }
    const shape = sketchCurvePreview(curve)?.curve
    return { output: null, dashed: shape ? [shape] : [] }
  }
  if (state.tool === 'pick') {
    const pick = state as PickToolState
    if (pick.axis) return { output: null, dashed: [] }
    // The click the cursor would make now (side from the pointer, joined to the chain so far).
    const step = pick.pointer
      ? sketchToolReducer(pick, { type: 'click', pointer: pick.pointer }, { newId: previewIds() })
      : null
    if (step?.output)
      return {
        output: step.output,
        dashed: [previewPolyline(step.output.vertices, step.output.closed)],
      }
    return {
      output: null,
      dashed: pick.chain ? [previewPolyline(pick.chain.vertices, false)] : [],
    }
  }
  return { output: null, dashed: [] }
}

/**
 * The draw offset preview of the running drawing tool, or null when draw offset does not apply
 * (switch off, 0 mm, Ellipse, the axis tools, no drawing tool): then the overlay draws as today.
 */
export function drawOffsetPreview(
  toolState: PreviewToolState,
  options: DrawOffsetOptions | null | undefined,
): DrawOffsetPreview | null {
  if (!toolState || !drawOffsetActive(options, toolState.tool)) return null
  if ((toolState as { axis?: boolean }).axis) return null
  if (!['chain', 'rectangle', 'circle', 'arc', 'spline', 'pick'].includes(toolState.tool))
    return null
  const { output, dashed } = pendingOutput(toolState)
  if (!output) return { dashed, solid: null }
  try {
    const offset = drawOffsetOutput(output, options, previewIds())
    return { dashed, solid: [previewPolyline(offset.vertices, offset.closed)] }
  } catch (error) {
    if (!(error instanceof SketchEditError)) throw error
    return { dashed, solid: null, error: error.message }
  }
}
