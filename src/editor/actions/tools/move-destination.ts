/**
 * The destination of Move, Copy and Array from the pointer and the held distance and angle
 * (TU-MOD-2): one function for the model and for sketch sessions. What differs per mode is read
 * from the policy: the length a held angle without a held length uses (`typedLengthFrom`) and
 * whether a held negative distance is refused (`typedMoveChecks`); a held value that is not a
 * finite number is refused in every mode (`RF-GATE-5`). The
 * direction is the model's in both modes: exact unit vectors at multiples of 45°.
 */
import type { CursorRay } from '../../cursor-ray'
import { distance, type Point2 } from '../../../geometry/vec2'
import { degToRad, radToNormalizedDeg } from '../../../units/angle'
import { parseLength, type LengthUnit } from '../../../units/length'
import type { ModifyPolicy } from '../modify-policy-types'
import type { SnapCandidateEdge, SnapCandidateKind } from '../../snap/candidates'
import type { InferenceGuide } from '../../snap/inference'

/** A picked Move point: a snap candidate or the free pointer point (`FREE_MOVE_POINT_KEY`). */
export interface MovePoint {
  point: Point2
  z: number
  key: string
  label: string
  /** The reference edge the point lies on; `curve` when it is a curved segment (sketch curves). */
  edge?: SnapCandidateEdge
  /** Candidate family; absent for the free point. */
  kind?: SnapCandidateKind
  /** Screen scale at the free point, for the attracted Move angle; absent on snap candidates. */
  mmPerPixel?: number
  /**
   * Help lines of the point (TU-SNAP-1, `pickPoints`): tracking and construction lines of a
   * tracked point, the attracted direction of a free one. Absent without any.
   */
  guides?: InferenceGuide[]
  /**
   * Vertical picking (levels alone in the Isometric view, `VERTICAL_EDIT_FRAME`): `point` is the
   * view-plane point (u always 0, v the height), and this is where the picked point lies in the
   * model (X, Y, Z), for its marker and the line from the base point (`verticalMoveWorld`).
   * Absent everywhere else.
   */
  world?: readonly [number, number, number]
}

/** Where a Move point pick's cursor is: on the canvas (px), its scale there and its world ray. */
export interface MovePointCursor {
  position: Point2
  mmPerPixel: number
  ray?: CursorRay
}

/**
 * Where a vertically picked Move point (`MovePoint.world`) is drawn: at its height (`point.y`,
 * the held values applied), above or below the base point's model position once there is one,
 * else at its own. Null for a point that is not picked vertically.
 */
export function verticalMoveWorld(
  entry: MovePoint,
  start: MovePoint | null | undefined,
): [number, number, number] | null {
  if (!entry.world) return null
  const base = start?.world ?? entry.world
  return [base[0], base[1], entry.point.y]
}

/**
 * The axis Move, Copy and Array pick along:
 * - `'xy'`: the horizontal plane (the default);
 * - `'x'` / `'y'`: single horizontal axis lock through the base point (off-axis snaps project onto
 *   the locked axis);
 * - `'z'`: straight up or down from the base point in the vertical edit frame (`VERTICAL_EDIT_FRAME`:
 *   a point is `{ x: 0, y: height }`, held distance is the height, its sign may give direction, MZ4);
 * - `'3d'`: true 3D vector `(dx, dy, dz)` from snapped 3D origin to snapped 3D destination.
 */
export type MoveAxis = 'xy' | 'x' | 'y' | 'z' | '3d'

/**
 * `picked` (plan XY at `z`) in the vertical frame of the `Z` toggle: the view-plane point
 * `{ 0, z }` with the model position as `world`, as the scene's `verticalMovePoint` resolves picks.
 * No edge, help lines or screen scale: the direction is always vertical. A point already in the
 * vertical frame is returned as it is.
 */
export function verticalFramePoint(picked: MovePoint): MovePoint {
  if (picked.world) return picked
  const { edge: _edge, guides: _guides, mmPerPixel: _scale, ...rest } = picked
  return {
    ...rest,
    point: { x: 0, y: picked.z },
    world: [picked.point.x, picked.point.y, picked.z],
  }
}

/** A vertically picked point (`verticalFramePoint`) back in plan XY at its height. */
export function planFramePoint(picked: MovePoint): MovePoint {
  if (!picked.world) return picked
  const { world, ...rest } = picked
  return { ...rest, point: { x: world[0], y: world[1] }, z: picked.point.y }
}

/**
 * The destination of a move along Z (`MoveAxis` `'z'`) in the vertical frame: straight up or down
 * from `start`. Nothing held: at the pointer's height. A held distance is the height, its
 * direction the pointer's (above or below the base point; up when level with it), and a negative
 * one flips that direction (MZ4: in Plan the pointer gives no height, so `-300` moves down). The
 * held angle is ignored. A held value that is not a finite number is refused.
 */
export function verticalDestination(start: Point2, pointer: Point2, typed: MoveTyped): Point2 {
  const held = typed.lengthMm
  if (held === undefined) return { x: start.x, y: pointer.y }
  if (!Number.isFinite(held)) throw new Error(TYPED_MOVE_REFUSALS.invalidDistance)
  const up = pointer.y >= start.y ? 1 : -1
  return { x: start.x, y: start.y + up * held }
}

/**
 * The destination of a move locked to the X or Y axis: any off-axis snap projects perpendicularly
 * onto the X line (`y = start.y`) or Y line (`x = start.x`). When `typed.lengthMm` is held, applies
 * it along the pointer's sign on that axis (`>= start` is positive, `< start` is negative). The
 * held angle is ignored.
 */
export function axisLockedDestination(
  start: Point2,
  pointer: Point2,
  axis: 'x' | 'y',
  typed: MoveTyped,
  policy: Pick<ModifyPolicy, 'typedMoveChecks'> = { typedMoveChecks: true },
): Point2 {
  const held = typed.lengthMm
  if (held === undefined) {
    return axis === 'x' ? { x: pointer.x, y: start.y } : { x: start.x, y: pointer.y }
  }
  if (!Number.isFinite(held)) throw new Error(TYPED_MOVE_REFUSALS.invalidDistance)
  if (policy.typedMoveChecks && held < 0) throw new Error(TYPED_MOVE_REFUSALS.negativeDistance)
  if (axis === 'x') {
    const sign = pointer.x >= start.x ? 1 : -1
    return { x: start.x + sign * held, y: start.y }
  }
  const sign = pointer.y >= start.y ? 1 : -1
  return { x: start.x, y: start.y + sign * held }
}

/**
 * Parses a relative 3D coordinate vector (`@dx,dy,dz` or `@dx,dy` with `dz = 0`; spaces around
 * commas, negative values, and length units allowed via `parseLength`). Returns null for plain
 * distances or invalid syntax.
 */
export function parseRelativeVector3(
  input: string,
  defaultUnit: LengthUnit = 'mm',
): { dx: number; dy: number; dz: number } | null {
  const trimmed = input.trim()
  if (!trimmed.startsWith('@')) return null
  const parts = trimmed
    .slice(1)
    .split(',')
    .map((part) => part.trim())
  if (parts.length !== 2 && parts.length !== 3) return null
  const values: number[] = []
  for (const part of parts) {
    if (!part) return null
    const parsed = parseLength(part, defaultUnit)
    if (!parsed.ok) return null
    values.push(parsed.millimeters === 0 ? 0 : parsed.millimeters)
  }
  return { dx: values[0], dy: values[1], dz: values.length === 3 ? values[2] : 0 }
}

/** Key and label of the unsnapped pointer point. */
export const FREE_MOVE_POINT_KEY = 'free'

/** Unit vectors at multiples of 45°, exact, so typed axis and diagonal moves add no stray component. */
const EXACT_45 = [
  [1, 0],
  [Math.SQRT1_2, Math.SQRT1_2],
  [0, 1],
  [-Math.SQRT1_2, Math.SQRT1_2],
  [-1, 0],
  [-Math.SQRT1_2, -Math.SQRT1_2],
  [0, -1],
  [Math.SQRT1_2, -Math.SQRT1_2],
] as const

/** Move's held distance and angle (the viewport badges); absent components follow the pointer. */
export interface MoveTyped {
  lengthMm?: number
  /** Degrees in the drawing frame: 0 along +X (sketch +u in a Section), counterclockwise. */
  angleDegrees?: number
}

/** Whether any Move component is held. */
export const hasMoveTyped = (typed: MoveTyped) =>
  typed.lengthMm !== undefined || typed.angleDegrees !== undefined

/**
 * The refusals of a held value: not a finite number (every mode) and negative (`typedMoveChecks`);
 * `MODEL_TEXTS.move.refusals` lists them.
 */
export const TYPED_MOVE_REFUSALS = {
  invalidDistance: 'Enter a valid positive measurement.',
  negativeDistance: 'Move distance must be zero or greater.',
  invalidAngle: 'Enter a finite angle in degrees.',
} as const

/**
 * The destination from `start`. `pointer` is the snapped point, `directed` the same point after the
 * host's angle attraction (the two differ only on the model, whose attraction is applied after the
 * pick). Nothing held: `directed`. A held angle is exact (any degree); without one the direction is
 * `directed`'s. A held length is used as it is; without one the length is the pointer's distance
 * from the start (`'cursor-distance'`) or `directed`'s projection onto the direction, at least zero
 * (`'projection'`). Throws the refusal of a held value where the mode checks them.
 */
export function typedDestination(
  start: Point2,
  pointer: Point2,
  directed: Point2,
  typed: MoveTyped,
  policy: Pick<ModifyPolicy, 'typedLengthFrom' | 'typedMoveChecks'>,
): Point2 {
  const heldAngle = typed.angleDegrees !== undefined,
    heldLength = typed.lengthMm !== undefined
  if (!heldLength && !heldAngle) return { ...directed }
  let length = distance(pointer, start)
  let radians = Math.atan2(directed.y - start.y, directed.x - start.x)
  if (heldLength) {
    if (!Number.isFinite(typed.lengthMm!)) throw new Error(TYPED_MOVE_REFUSALS.invalidDistance)
    if (policy.typedMoveChecks && typed.lengthMm! < 0)
      throw new Error(TYPED_MOVE_REFUSALS.negativeDistance)
    length = typed.lengthMm!
  }
  if (heldAngle) {
    if (!Number.isFinite(typed.angleDegrees!)) throw new Error(TYPED_MOVE_REFUSALS.invalidAngle)
    radians = degToRad(typed.angleDegrees!)
  }
  const degrees = radToNormalizedDeg(radians)
  const exact = Math.abs(degrees / 45 - Math.round(degrees / 45)) < 1e-12
  const direction = exact
    ? EXACT_45[Math.round(degrees / 45) % 8]
    : [Math.cos(radians), Math.sin(radians)]
  if (!heldLength && policy.typedLengthFrom === 'projection')
    length = Math.max(
      0,
      (directed.x - start.x) * direction[0] + (directed.y - start.y) * direction[1],
    )
  return { x: start.x + direction[0] * length, y: start.y + direction[1] * length }
}
