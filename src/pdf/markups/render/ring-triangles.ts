/** Triangulation of a filled ring with holes for the batch writer's `fill` (earcut). */
// Three's own modules, not the package entry: only the triangulation loads (H10, headless).
import { ShapeUtils } from 'three/src/extras/ShapeUtils.js'
import { Vector2 } from 'three/src/math/Vector2.js'
import type { Point2 } from '../../../geometry/vec2'

/** Triangles of `outer` minus `holes` (earcut), as rings for `fill`. */
export function ringTriangles(
  outer: readonly Point2[],
  holes: readonly (readonly Point2[])[],
): Point2[][] {
  const contour = outer.map((p) => new Vector2(p.x, p.y))
  const holeVectors = holes
    .filter((h) => h.length >= 3)
    .map((h) => h.map((p) => new Vector2(p.x, p.y)))
  const all = [...outer, ...holes.filter((h) => h.length >= 3).flat()]
  return ShapeUtils.triangulateShape(contour, holeVectors).map(([i, j, k]) => [
    all[i],
    all[j],
    all[k],
  ])
}
