/**
 * A page as the sketch plane `AnnotationGrips` places its grips on: page mm (origin lower-left of
 * the unrotated page, Y up) to the page view's stack mm at height `z`, and back.
 */
import type { SketchPlane } from '../../editor/sketch/plane-types'
import { pageToStackAffine } from '../markups/render/page-transform'
import { applyAffine } from '../../geometry/affine2'
import { type PageSlot, stackToPageMm } from '../view/page-layout'

export function pageSketchPlane(slot: PageSlot, z: number): SketchPlane {
  const m = pageToStackAffine(slot)
  return {
    kind: 'plan',
    toWorld(point, lift = 0) {
      const stack = applyAffine(m, point)
      return [stack.x, stack.y, z + lift]
    },
    fromWorld: (world) => stackToPageMm(slot, { x: world[0], y: world[1] }),
    normal: [0, 0, 1],
    origin: [0, 0, z],
    axisX: [m[0], m[1], 0],
    axisY: [m[2], m[3], 0],
  }
}
