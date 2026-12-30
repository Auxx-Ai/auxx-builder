/**
 * A link's look on the page: the hotspot's ring (its outline and highlight) and the line under it
 * (Underline), in page mm. `drawing.ts` draws them; export writes the same pieces into the link's
 * appearance stream.
 */
import type { Point2 } from '../../../geometry/vec2'
import type { PdfLinkHotspot } from '../../model/link'
import { boxCorners, ellipseRing } from './box'

/** The hotspot's closed ring (no repeated first point): the box, its ellipse, or the polygon. */
export function linkHotspotRing(hotspot: PdfLinkHotspot): Point2[] {
  if (hotspot.shape === 'polygon') return hotspot.points.map((p) => ({ x: p.x, y: p.y }))
  return hotspot.shape === 'ellipse' ? ellipseRing(hotspot.box) : boxCorners(hotspot.box)
}

/**
 * Underline's line: a box's (or an ellipse's box's) lower edge, turned with the box, left to
 * right in the box; a polygon's lowest extent on the page, across its width (a polygon has no
 * sides of its own to read text along).
 */
export function linkUnderline(hotspot: PdfLinkHotspot): [Point2, Point2] {
  if (hotspot.shape !== 'polygon') {
    const [bottomLeft, bottomRight] = boxCorners(hotspot.box)
    return [bottomLeft, bottomRight]
  }
  const xs = hotspot.points.map((p) => p.x)
  const y = Math.min(...hotspot.points.map((p) => p.y))
  return [
    { x: Math.min(...xs), y },
    { x: Math.max(...xs), y },
  ]
}
