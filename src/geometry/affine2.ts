/**
 * The one 2×3 affine map of the app (`DB-R`). Pure and renderer-free.
 *
 * `[a, b, c, d, e, f]` maps (x, y) to (a·x + c·y + e, b·x + d·y + f): the order of a canvas
 * `setTransform` and of a PDF `cm`. It carries no axis convention of its own; each caller says
 * whether its spaces are Y up or Y down.
 */
import type { Point2 } from './vec2'

export type Affine2 = readonly [number, number, number, number, number, number]

export const IDENTITY_AFFINE: Affine2 = [1, 0, 0, 1, 0, 0]

export const applyAffine = (m: Affine2, p: Point2): Point2 => ({
  x: m[0] * p.x + m[2] * p.y + m[4],
  y: m[1] * p.x + m[3] * p.y + m[5],
})

/** `m` after `n`: applies `n` first. */
export const multiplyAffine = (m: Affine2, n: Affine2): Affine2 => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
]

/**
 * The inverse of `m`, or null when it collapses the plane: a determinant of zero, not a number, or
 * of magnitude below `minDeterminant`.
 */
export function tryInvertAffine(m: Affine2, minDeterminant = 0): Affine2 | null {
  const det = m[0] * m[3] - m[1] * m[2]
  if (Number.isNaN(det) || det === 0 || Math.abs(det) < minDeterminant) return null
  const a = m[3] / det
  const b = -m[1] / det
  const c = -m[2] / det
  const d = m[0] / det
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])]
}

/** The inverse of `m`; the identity when it has none. */
export const invertAffine = (m: Affine2): Affine2 => tryInvertAffine(m) ?? IDENTITY_AFFINE
