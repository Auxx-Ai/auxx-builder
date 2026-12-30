/**
 * What the curve drawing tools (Circle, Arc, Ellipse; sketch curves) share: the pointer inference
 * of one step, the vertices of a drawn shape, the preview they hand to the overlay and their
 * messages. Pure; nothing here is saved.
 */
import type { Point2 } from '../../geometry/vec2'
import type { SketchVertex } from '../../model/sketch'
import {
  type ClosedCurveShape,
  type CurveSegment,
  flattenChain,
  type IdGenerator,
} from '../../geometry/sketch'
import { carriedSnapSettings } from '../snap/settings'
import type { SnapSketchPointer } from './chain-tool'
import {
  inferSketchPoint,
  type SketchPointInference,
  type SketchSnapHold,
  typedSnapHold,
} from './sketch-inference'
import { draftChainTargets, mergeSnapTargets } from './targets'

export const ZERO_RADIUS_MESSAGE = 'The radius must be greater than zero'
export const SAME_POINTS_MESSAGE = 'Pick a point away from the first one'
export const STRAIGHT_ARC_MESSAGE = 'Pick a point off the line through the ends of the arc'
export const SHORT_RADIUS_MESSAGE = 'The radius must be at least half the distance between the ends'
export const ELLIPSE_LIMITS_MESSAGE = 'The ellipse is too narrow; make its second axis longer'

/** The common fields of a curve tool's state (`circle`, `arc`, `ellipse`). */
export interface CurveToolPointerState {
  pointer: SnapSketchPointer | null
  inference: SketchPointInference | null
  hold: SketchSnapHold
  error: string
}

/**
 * The snapped point of one step: `start` is the fixed point the step draws from (directions,
 * tangent points), `placed` the step's own placed points (they attract like a draft chain's).
 * With `typed` the inference keeps no guides or target (the typed values decide the point).
 */
export function inferCurveStep(
  state: CurveToolPointerState,
  pointer: SnapSketchPointer,
  start: Point2 | null,
  placed: readonly Point2[],
  typed: boolean,
): { inference: SketchPointInference; hold: SketchSnapHold } {
  const inference = inferSketchPoint({
    input: pointer.input,
    mmPerPixel: pointer.mmPerPixel,
    start,
    targets: mergeSnapTargets(
      pointer.targets,
      draftChainTargets(
        placed.map((point, index) => ({ id: `p${index}`, x: point.x, y: point.y })),
      ),
    ),
    hold: state.hold,
    acquired: pointer.acquired,
    settings: carriedSnapSettings('sketch', pointer),
  })
  return typed
    ? {
        inference: { ...inference, guides: [], targetKey: null, connection: false },
        hold: typedSnapHold(inference.hold),
      }
    : { inference, hold: inference.hold }
}

/** The two vertices of a circle or ellipse (`circleShape`, `ellipseShape`), with new ids. */
export function closedShapeVertices(shape: ClosedCurveShape, newId: IdGenerator): SketchVertex[] {
  return shape.points.map((point, index) => ({
    id: newId(),
    x: point.x,
    y: point.y,
    curve: { ...shape.curves[index] },
  }))
}

/** The vertices of an open run of curve segments (`arcSegments`), with new ids. */
export function segmentVertices(
  segments: readonly CurveSegment[],
  newId: IdGenerator,
): SketchVertex[] {
  const vertices: SketchVertex[] = segments.map((segment) => ({
    id: newId(),
    x: segment.start.x,
    y: segment.start.y,
    ...(segment.curve ? { curve: { ...segment.curve } } : {}),
  }))
  const last = segments.at(-1)
  if (last) vertices.push({ id: newId(), x: last.end.x, y: last.end.y })
  return vertices
}

/**
 * What the overlay draws while a curve tool runs: the shape the next click would make (`curve`, a
 * flattened polyline in sketch coordinates; null before there is one), the placed points
 * (`markers`) and dashed construction lines (`lines`: a radius, an axis).
 */
export interface SketchCurvePreview {
  curve: Point2[] | null
  markers: Point2[]
  lines: [Point2, Point2][]
}

/** The flattened polyline of preview vertices (a closed shape repeats its first point). */
export function previewPolyline(vertices: readonly SketchVertex[], closed: boolean): Point2[] {
  const points = flattenChain({ vertices, closed }).map((point) => ({ x: point.x, y: point.y }))
  return closed && points.length ? [...points, { ...points[0] }] : points
}

/** Preview vertices: ids are irrelevant there. */
export const previewIds = (): IdGenerator => {
  let n = 0
  return () => `preview${++n}`
}
