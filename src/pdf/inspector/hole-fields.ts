/**
 * The hole of an area under a right-click.
 */
import { holeLoopIndexes } from '../model/hole-fields'
import type { PdfMarkup } from '../model/markup'
import { flattenVertices, pointInPolygon } from '../model/polygon'
import { regionDepths } from '../model/region'
import type { Point2 } from '../../geometry/vec2'

/**
 * The hole of an area under `point` (page mm, the right-click's point): the innermost hole loop
 * holding it, or null.
 */
export function holeAt(markup: PdfMarkup, point: Point2): number | null {
  if (markup.kind !== 'measure-area') return null
  const loops = markup.geometry.loops
  let found: number | null = null
  let depth = -1
  const depths = regionDepths(loops)
  for (const loop of holeLoopIndexes(loops))
    if (
      depths[loop] > depth &&
      pointInPolygon(point, flattenVertices(loops[loop], true)) !== 'outside'
    ) {
      found = loop
      depth = depths[loop]
    }
  return found
}
