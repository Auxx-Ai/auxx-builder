declare module 'jsts/org/locationtech/jts/operation/overlay/OverlayOp.js' {
  export default class OverlayOp {
    static union(a: unknown, b: unknown): unknown
    static intersection(a: unknown, b: unknown): unknown
    static difference(a: unknown, b: unknown): unknown
    static symDifference(a: unknown, b: unknown): unknown
  }
}
declare module 'jsts/org/locationtech/jts/geom/Coordinate.js' {
  export default class Coordinate {
    constructor(x: number, y: number)
    x: number
    y: number
  }
}
declare module 'jsts/org/locationtech/jts/geom/GeometryFactory.js' {
  import Coordinate from 'jsts/org/locationtech/jts/geom/Coordinate.js'
  export interface Ring {
    getCoordinates(): Coordinate[]
  }
  export interface Polygon {
    getExteriorRing(): Ring
    getNumInteriorRing(): number
    getInteriorRingN(i: number): Ring
    getArea(): number
  }
  export default class GeometryFactory {
    createLineString(points: Coordinate[]): unknown
    createLinearRing(points: Coordinate[]): Ring
    createPolygon(shell: Ring, holes: Ring[]): Polygon
    createMultiPolygon(polygons: Polygon[]): unknown
    createPoint(point: Coordinate): unknown
  }
}
declare module 'jsts/org/locationtech/jts/operation/polygonize/Polygonizer.js' {
  import { Polygon } from 'jsts/org/locationtech/jts/geom/GeometryFactory.js'
  interface Collection<T> {
    toArray(): T[]
    size(): number
  }
  export default class Polygonizer {
    add(line: unknown): void
    getPolygons(): Collection<Polygon>
    getDangles(): Collection<unknown>
    getCutEdges(): Collection<unknown>
    getInvalidRingLines(): Collection<unknown>
  }
}
declare module 'jsts/org/locationtech/jts/operation/valid/IsValidOp.js' {
  export default class IsValidOp {
    static isValid(geometry: unknown): boolean
  }
}
declare module 'jsts/org/locationtech/jts/operation/relate/RelateOp.js' {
  export default class RelateOp {
    static covers(a: unknown, b: unknown): boolean
  }
}
declare module 'jsts/org/locationtech/jts/operation/distance/DistanceOp.js' {
  export default class DistanceOp {
    static distance(a: unknown, b: unknown): number
  }
}
declare module 'jsts/org/locationtech/jts/algorithm/InteriorPointArea.js' {
  export default class InteriorPointArea {
    static getInteriorPoint(geometry: unknown): unknown
  }
}
declare module 'jsts/org/locationtech/jts/operation/buffer/BufferParameters.js' {
  export default class BufferParameters {
    constructor(
      quadrantSegments: number,
      endCapStyle: number,
      joinStyle: number,
      mitreLimit: number,
    )
    static CAP_FLAT: number
    static JOIN_MITRE: number
  }
}
declare module 'jsts/org/locationtech/jts/operation/buffer/BufferOp.js' {
  export default class BufferOp {
    static bufferOp(geometry: unknown, distance: number, params?: unknown): unknown
  }
}
