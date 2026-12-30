/**
 * Linear Array: one displacement picked by two points (or typed with Move's distance/angle fields),
 * a count and a mode. No polar arrays and no persistent array definition: the copies are ordinary
 * independent items placed by one command (`copySelection`).
 *
 * The exception: in a 3D family editor the bar adds **Group and associate**, on by default, and the
 * row becomes one saved connected array (`FamilyConnectedArray`, `addFamilyConnectedArray`) with
 * the count, the step and Linked by. In a 2D family session (DFE1, DFE12) it gives each selected
 * part its own array instead (`src/app/tools/detail-array.ts`). Off, and everywhere outside a
 * family editor, Array makes plain copies as above.
 */
import type { Point2 } from '../../../geometry/vec2'

/**
 * `spacing`: the picked displacement is the step between neighbours. `fit`: it is the span from the
 * original to the last copy, divided into equal steps.
 */
export type ArrayMode = 'spacing' | 'fit'

/**
 * Linear copies along the picked displacement, or Radial: copies turned about a center, the Angle
 * the step between copies (Spacing) or the whole sweep (Fit).
 */
export type ArrayKind = 'linear' | 'radial'

/** How neighboring copies of a connected array are joined (FM12): none, a fixed or a hinge joint. */
export type ArrayLinkedBy = 'none' | 'fixed' | 'hinge'

export interface ArrayOptions {
  /** Items in the row including the original (so `count − 1` copies). */
  count: number
  mode: ArrayMode
  /**
   * Group and associate (FM12, FM20; DFE12), read in a family editor only: absent or true makes a
   * connected array (3D) or the part's own array (a 2D family session), false plain copies.
   */
  associate?: boolean
  /** Linked by of a connected array (FM12); absent: `none`. */
  linkedBy?: ArrayLinkedBy
  /** Absent: `linear`. */
  kind?: ArrayKind
  /**
   * Radial only: the Angle field in degrees, counterclockwise positive (Spacing: between copies;
   * Fit: the whole sweep). Absent: the angle the two picks make about the center.
   */
  angleDeg?: number
}

/** The array's kind: Linear unless Radial was chosen. */
export const arrayKind = (options: ArrayOptions): ArrayKind => options.kind ?? 'linear'

/** Largest Angle a radial array takes, either way (a full turn). */
export const RADIAL_ARRAY_MAX_DEGREES = 360

/**
 * The turn of each copy of a radial array from the original, nearest first, in degrees: `k · step`
 * for k = 1 … count − 1, where `step` is `angleDeg` (Spacing) or the sweep divided into equal steps
 * (Fit; a full turn is divided by `count`, so the last copy does not land on the original). Throws
 * for an invalid count or an angle that is zero, not finite or beyond a full turn.
 */
export function radialArrayAngles(angleDeg: number, options: ArrayOptions): number[] {
  const { count, mode } = options
  if (!Number.isInteger(count) || count < ARRAY_MIN_COUNT || count > ARRAY_MAX_COUNT)
    throw new Error(ARRAY_COUNT_REASON)
  if (!Number.isFinite(angleDeg) || angleDeg === 0 || Math.abs(angleDeg) > RADIAL_ARRAY_MAX_DEGREES)
    throw new Error(RADIAL_ANGLE_REASON)
  const steps = count - 1
  const fullTurn = Math.abs(angleDeg) === RADIAL_ARRAY_MAX_DEGREES
  const step = mode === 'fit' ? angleDeg / (fullTurn ? count : steps) : angleDeg
  if (mode === 'spacing' && Math.abs(step * steps) > RADIAL_ARRAY_MAX_DEGREES + 1e-9)
    throw new Error(RADIAL_SWEEP_REASON)
  return Array.from({ length: steps }, (_, index) =>
    mode === 'fit' && !fullTurn && index === steps - 1 ? angleDeg : step * (index + 1),
  )
}
export const RADIAL_ANGLE_REASON = 'Enter an angle other than 0, at most 360° either way.'
export const RADIAL_SWEEP_REASON = 'The copies would turn more than a full circle.'

export const ARRAY_MIN_COUNT = 2
export const ARRAY_MAX_COUNT = 100
export const DEFAULT_ARRAY_OPTIONS: ArrayOptions = Object.freeze({ count: 3, mode: 'spacing' })
export const ARRAY_COUNT_REASON = `Enter a whole count from ${ARRAY_MIN_COUNT} to ${ARRAY_MAX_COUNT}.`

/** Group and associate (FM12): on unless switched off. */
export const arrayAssociates = (options: ArrayOptions): boolean => options.associate !== false

/** The count typed in the Array panel, or null when it is not a whole number in range. */
export function parseArrayCount(text: string): number | null {
  const trimmed = text.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const count = Number(trimmed)
  return count >= ARRAY_MIN_COUNT && count <= ARRAY_MAX_COUNT ? count : null
}

/**
 * The displacement of each copy from the original, nearest first: `k · step` for k = 1 … count − 1,
 * where `step` is `delta` (spacing) or `delta / (count − 1)` (fit). Throws for an invalid count or
 * a non-finite displacement.
 */
export function arrayDisplacements(
  delta: Point2,
  options: ArrayOptions = DEFAULT_ARRAY_OPTIONS,
): Point2[] {
  const { count, mode } = options
  if (!Number.isInteger(count) || count < ARRAY_MIN_COUNT || count > ARRAY_MAX_COUNT)
    throw new Error(ARRAY_COUNT_REASON)
  if (!Number.isFinite(delta.x) || !Number.isFinite(delta.y))
    throw new Error('Array needs a finite displacement.')
  const steps = count - 1
  const step = mode === 'fit' ? { x: delta.x / steps, y: delta.y / steps } : delta
  return Array.from({ length: steps }, (_, index) =>
    // The last fitted copy lands exactly on the picked point.
    mode === 'fit' && index === steps - 1
      ? { ...delta }
      : { x: step.x * (index + 1), y: step.y * (index + 1) },
  )
}

type Vec3 = readonly [number, number, number]

/**
 * The count grip of a connected array: it sits one step past the last copy, where the next copy
 * would go, from the template's `anchor` (family coordinates, mm) and the array's `step`.
 */
export const connectedArrayGripPoint = (anchor: Vec3, step: Vec3, count: number): Vec3 => [
  anchor[0] + step[0] * count,
  anchor[1] + step[1] * count,
  anchor[2] + step[2] * count,
]

/**
 * The count a drag of the grip to `pointer` sets (FM12): the pointer projected on the step's line,
 * rounded to the nearest whole step, plus the original; at least 1 (the template alone) and at most
 * `max`. Null for a zero step, which has no direction to drag along.
 */
export function connectedArrayCountAt(
  anchor: Vec3,
  step: Vec3,
  pointer: Vec3,
  max = ARRAY_MAX_COUNT,
): number | null {
  const length2 = step[0] ** 2 + step[1] ** 2 + step[2] ** 2
  if (!(length2 > 0)) return null
  const along =
    ((pointer[0] - anchor[0]) * step[0] +
      (pointer[1] - anchor[1]) * step[1] +
      (pointer[2] - anchor[2]) * step[2]) /
    length2
  // The grip stands one step past the last copy, so a pointer at step k asks for k items.
  return Math.min(max, Math.max(1, Math.round(along)))
}
