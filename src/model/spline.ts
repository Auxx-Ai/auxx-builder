/**
 * The saved spline: a clamped, non-rational cubic B-spline between two end points that the owner
 * supplies (a sketch segment's two vertices, a pipe's start and end).
 *
 * **Chord frame.** Control and fit points are saved in the frame of the chord from the start point
 * to the end point, scaled by the chord's length: `x` along the chord (start 0, end 1), `y` along its
 * left normal. So, exactly as an arc's bulge, a spline follows every move, rotation and uniform
 * scale of its two end points with no change to its data; a reflection negates every `y`; a
 * reversal maps each point to `(1 - x, -y)` in reverse order and reverses the knots.
 *
 * - `knots`: clamped (the first and last value repeated 4 times), non-decreasing, from 0 to 1,
 *   `controlPoints.length + 4` values.
 * - `controlPoints`: the whole control polygon, at least 4; the first is `(0, 0)` and the last
 *   `(1, 0)` (the curve starts and ends at the owner's points).
 * - `fitPoints`: the interior points the curve was fitted through (SPL3, Spline Through Points),
 *   in order; absent when there are none or when control points were edited directly. They are edit
 *   handles: a load never refits (SPL4).
 * - `startTangent` / `endTangent`: the end is tangent to the neighboring segment (SPL5).
 *
 * A module with no design imports, so the sketch model, pipes and the geometry kernel share it.
 */
import { isFiniteNumber, isPlainObject, keysOf, unsupportedKeys } from './validation'

/** A point in the chord frame (see the module comment). */
export interface SplineFramePoint {
  x: number
  y: number
}

export interface SplineData {
  knots: number[]
  controlPoints: SplineFramePoint[]
  fitPoints?: SplineFramePoint[]
  startTangent?: boolean
  endTangent?: boolean
}
export const SPLINE_DATA_KEYS = keysOf<SplineData>()([
  'knots',
  'controlPoints',
  'fitPoints',
  'startTangent',
  'endTangent',
])

/** The degree of every saved spline (SPL2). */
export const SPLINE_DEGREE = 3
/** Limits on a saved spline: control points and fit points per curve. */
export const SPLINE_LIMITS = { maxControlPoints: 1000, maxFitPoints: 998 } as const
/** End control points must equal (0, 0) and (1, 0) within this (chord fraction). */
const END_TOLERANCE = 1e-9
const FRAME_POINT_KEYS = ['x', 'y'] as const

const framePoint = (value: unknown): value is SplineFramePoint =>
  isPlainObject(value) &&
  isFiniteNumber(value.x) &&
  isFiniteNumber(value.y) &&
  unsupportedKeys(value, FRAME_POINT_KEYS).length === 0

/** Errors of saved spline fields (`label` names the owner in the messages). */
export function splineDataErrors(value: Record<string, unknown>, label: string): string[] {
  const errors: string[] = []
  const { knots, controlPoints, fitPoints } = value
  if (
    !Array.isArray(controlPoints) ||
    controlPoints.length < SPLINE_DEGREE + 1 ||
    controlPoints.length > SPLINE_LIMITS.maxControlPoints ||
    !controlPoints.every(framePoint)
  )
    return [`Invalid ${label} spline control points`]
  const first = controlPoints[0],
    last = controlPoints.at(-1)!
  if (
    Math.abs(first.x) > END_TOLERANCE ||
    Math.abs(first.y) > END_TOLERANCE ||
    Math.abs(last.x - 1) > END_TOLERANCE ||
    Math.abs(last.y) > END_TOLERANCE
  )
    errors.push(`Invalid ${label} spline ends`)
  const order = SPLINE_DEGREE + 1
  if (
    !Array.isArray(knots) ||
    knots.length !== controlPoints.length + order ||
    !knots.every(isFiniteNumber) ||
    knots.some((k, i) => i > 0 && k < knots[i - 1]) ||
    knots.slice(0, order).some((k) => k !== 0) ||
    knots.slice(-order).some((k) => k !== 1) ||
    // Interior knots strictly inside (0, 1), so every span is real and the ends stay clamped.
    knots.slice(order, -order).some((k) => !(k > 0 && k < 1))
  )
    errors.push(`Invalid ${label} spline knots`)
  if (
    fitPoints !== undefined &&
    (!Array.isArray(fitPoints) ||
      fitPoints.length === 0 ||
      fitPoints.length > SPLINE_LIMITS.maxFitPoints ||
      !fitPoints.every(framePoint))
  )
    errors.push(`Invalid ${label} spline fit points`)
  for (const key of ['startTangent', 'endTangent'] as const)
    if (value[key] !== undefined && value[key] !== true)
      errors.push(`Invalid ${label} spline ${key}`)
  return errors
}

/** Whether a saved spline's fields are valid (`splineDataErrors` is empty). */
export const isSplineData = (value: unknown): value is SplineData =>
  isPlainObject(value) &&
  unsupportedKeys(value, [...SPLINE_DATA_KEYS, 'kind']).length === 0 &&
  splineDataErrors(value, 'spline').length === 0

/** The spline mirrored across its chord: every `y` negated (SPL6). */
export function mirrorSplineData<T extends SplineData>(data: T): T {
  const flip = (p: SplineFramePoint) => ({ x: p.x, y: p.y === 0 ? 0 : -p.y })
  return {
    ...data,
    controlPoints: data.controlPoints.map(flip),
    ...(data.fitPoints ? { fitPoints: data.fitPoints.map(flip) } : {}),
  }
}

/** The spline run from its end to its start (SPL6): points `(1 - x, -y)` reversed, knots `1 - k` reversed, tangent flags swapped. */
export function reverseSplineData<T extends SplineData>(data: T): T {
  const back = (p: SplineFramePoint) => ({ x: 1 - p.x, y: p.y === 0 ? 0 : -p.y })
  const { startTangent, endTangent, ...rest } = data
  return {
    ...rest,
    knots: data.knots.map((k) => 1 - k).reverse(),
    controlPoints: data.controlPoints.map(back).reverse(),
    ...(data.fitPoints ? { fitPoints: data.fitPoints.map(back).reverse() } : {}),
    ...(endTangent ? { startTangent: true } : {}),
    ...(startTangent ? { endTangent: true } : {}),
  } as T
}
