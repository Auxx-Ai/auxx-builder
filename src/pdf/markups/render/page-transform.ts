/**
 * Page mm → stack mm of one page as an affine map, so a page's markups are drawn in page mm inside
 * one transformed group. The page's own and the view's rotation are quarter turns, so the map is a
 * rotation and a translation (no scale, no mirror).
 */
import type { Affine2 } from '../../../geometry/affine2'
import { type PageSlot, pageToStack } from '../../view/page-layout'

export function pageToStackAffine(slot: PageSlot): Affine2 {
  const o = pageToStack(slot, { x: 0, y: 0 })
  const ex = pageToStack(slot, { x: 1, y: 0 })
  const ey = pageToStack(slot, { x: 0, y: 1 })
  return [ex.x - o.x, ex.y - o.y, ey.x - o.x, ey.y - o.y, o.x, o.y]
}

/** Column-major 4 × 4 elements of the map at height `z`, for a three.js `Matrix4.fromArray`. */
export function affineMatrixElements(m: Affine2, z: number): number[] {
  return [m[0], m[1], 0, 0, m[2], m[3], 0, 0, 0, 0, 1, 0, m[4], m[5], z, 1]
}
