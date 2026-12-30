/** Reading a `jsts` overlay result for its polygons, shared by the zone split and the seam cut. */
import type { Polygon as JstsPolygon } from 'jsts/org/locationtech/jts/geom/GeometryFactory.js'

/** A `jsts` overlay result, read for its polygons. */
export interface OverlayGeometry extends JstsPolygon {
  getNumGeometries(): number
  getGeometryN(index: number): OverlayGeometry
  getGeometryType(): string
  isEmpty(): boolean
  getLength(): number
}

/** The polygons of an overlay result (lines and points where inputs only touch are dropped). */
export function polygonsOf(value: unknown): OverlayGeometry[] {
  const out: OverlayGeometry[] = []
  const visit = (geometry: OverlayGeometry) => {
    if (geometry.isEmpty()) return
    const type = geometry.getGeometryType()
    if (type === 'Polygon') {
      if (geometry.getArea() > 0) out.push(geometry)
    } else if (type === 'MultiPolygon' || type === 'GeometryCollection')
      for (let i = 0; i < geometry.getNumGeometries(); i++) visit(geometry.getGeometryN(i))
  }
  visit(value as OverlayGeometry)
  return out
}
