/**
 * Shared 3D vector primitives on coordinate tuples `[x, y, z]`. Pure and renderer-free; the 2D
 * counterpart is `vec2`. Arguments are read-only tuples, results are fresh tuples, so the helpers
 * accept and feed every tuple-shaped point type in the code (`Point3`, `Vec3`).
 */
export type Vec3 = readonly [number, number, number]
type Result = [number, number, number]

export const sub = (a: Vec3, b: Vec3): Result => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const add = (a: Vec3, b: Vec3): Result => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const scale = (a: Vec3, factor: number): Result => [
  a[0] * factor,
  a[1] * factor,
  a[2] * factor,
]
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: Vec3, b: Vec3): Result => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2])
/** Point at parameter `t` from `a` (t = 0) to `b` (t = 1): `a + (b − a) · t`, not clamped. */
export const lerp = (a: Vec3, b: Vec3, t: number): Result => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
]
/** Unit vector along `a`; the zero vector (length 0) is divided by 1 and comes back unchanged. */
export const normalize = (a: Vec3): Result => {
  const size = Math.hypot(a[0], a[1], a[2]) || 1
  return [a[0] / size, a[1] / size, a[2] / size]
}
/** The point halfway between `a` and `b`. */
export const midpoint = (a: Vec3, b: Vec3): Result => [
  (a[0] + b[0]) / 2,
  (a[1] + b[1]) / 2,
  (a[2] + b[2]) / 2,
]
/**
 * Unit vector along `a`, or null when `a` has no usable direction: its length is not finite or not
 * above `minLength` (0 by default, so only the zero vector is refused).
 */
export const unit = (a: Vec3, minLength = 0): Result | null => {
  const size = Math.hypot(a[0], a[1], a[2])
  return Number.isFinite(size) && size > minLength ? scale(a, 1 / size) : null
}
