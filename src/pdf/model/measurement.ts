/**
 * Measurement markups (schema 3). Every coordinate is page millimeters, as for every markup. A
 * measurement saves only its page geometry, its type and what it changes from the type: its value
 * is never saved; it is computed from the scale at its first point (`scaleAt`, plan M2/M4) on every
 * draw.
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfFieldValues } from './field'
import type { PdfOwnScale } from './calibration'
import type { PdfLabelReference } from './label-text'
import type {
  PdfBandJustification,
  PdfMeasurementOverrides,
  PdfMeasurementQuantities,
} from './measurement-type'

/** Every measurement kind; also part of `PDF_MARKUP_KINDS`. */
export const PDF_MEASUREMENT_KINDS = [
  'measure-length',
  'measure-polylength',
  'measure-area',
  'measure-perimeter',
  'measure-count',
  'measure-angle',
  'measure-radius',
  'measure-diameter',
  'measure-arc-length',
] as const
export type PdfMeasurementKind = (typeof PDF_MEASUREMENT_KINDS)[number]

export const isMeasurementKind = (kind: string): kind is PdfMeasurementKind =>
  (PDF_MEASUREMENT_KINDS as readonly string[]).includes(kind)

/** The kinds drawn as the builder's `DI` (Measure tool with a Kind field); they take end marks. */
export const PDF_DIMENSION_MEASUREMENT_KINDS = [
  'measure-length',
  'measure-angle',
  'measure-radius',
  'measure-diameter',
  'measure-arc-length',
] as const satisfies readonly PdfMeasurementKind[]

/** Kinds whose geometry is a chain or loop of vertices with bulges (sketch tools, Edit sketch). */
export const PDF_CHAIN_MEASUREMENT_KINDS = [
  'measure-polylength',
  'measure-area',
  'measure-perimeter',
] as const satisfies readonly PdfMeasurementKind[]

/**
 * A vertex of a chain or loop. `bulge` (DXF convention) bends the segment from this vertex to the
 * next one into a circular arc: `tan(sweep / 4)`, positive counterclockwise; absent or 0 is a
 * straight segment. The last vertex of an open chain has no bulge.
 */
/**
 * A Linear's segment values: object fields overridden on a stretch. The same id within a Linear
 * means the same values, and one row per id per zone.
 */
export interface PdfLinearSegment {
  id: string
  /** By field id, as a count item's. Normalizing removes a segment left with none. */
  fields?: PdfFieldValues
}

export interface PdfMeasureVertex {
  x: number
  y: number
  bulge?: number
  /**
   * A Linear (`measure-polylength`) only: the band justification of the segment from this vertex to
   * the next one, as `bulge` is that segment's. Absent = the measurement's
   * (`overrides.justification`, else its type's). Ignored on the last vertex.
   */
  justification?: PdfBandJustification
  /**
   * Area, Perimeter and Linear (schema 30): the edge tags of the segment from this vertex to the
   * next one (a loop's last vertex holds the closing segment's), as value names by the id of a
   * category set that applies to edges, several per set, each once (`categoryKey`). Absent:
   * untagged. Never on the last vertex of an open chain.
   *
   * @deprecated Since schema 75: an edge's tags are the values of tags fields in `fields`; the
   * fields upgrade (`upgrade-v74.ts`) reads it and removes it. Not saved any more.
   */
  edgeTags?: PdfEdgeTags
  /**
   * Area, Perimeter and Linear (schema 75): the field values of the edge from this vertex to the
   * next one, by field id, for fields that apply to edges; F5 with the edge first. A field with
   * several values holds the names (`string[]`, today's `edgeTags`). Stream F writes them. Absent:
   * none; never empty. Never on the last vertex of an open chain.
   */
  fields?: PdfFieldValues
  /**
   * A Linear only (schema 79): the segment values of the segment from this vertex to the next one,
   * stronger than the Linear's own (F5, as a count item). Unlike edge `fields` they split
   * quantities and rows. Absent: the Linear's own. Never on the last vertex.
   */
  segment?: PdfLinearSegment
  /**
   * Area only (schema 80): this point's values of the fields that vary across the area
   * (`PdfMeasureAreaGeometry.varyingFieldIds`), by field id, real mm. Saved on the point, so loop
   * edits carry them. Setting an edge sets both its points. No entry: unset, the point takes the
   * plane of those that have one (`varyingSurfaceInputs`). Absent: none; never empty.
   */
  varying?: Record<string, PdfVaryingValue>
  /**
   * Area and Perimeter pieces of a linked item (schema 61): the segment from this vertex to the
   * next one is the cut along a seam, not a real edge of the shape, so no perimeter counts it. Only
   * `true`.
   */
  seamEdge?: true
  /**
   * Area and Perimeter pieces of a linked item (schema 61): the segment from this vertex to the
   * next one is part of a hole the cut opened into a notch of this piece, so it stays a hole's edge
   * and the piece reads that part of the hole (`seamNotchesOf`).
   */
  seamHole?: PdfSeamHole
}

/** A hole cut open by a seam (`PdfMeasureVertex.seamHole`). */
export interface PdfSeamHole {
  /** This run's share of the whole hole's area: the runs of one hole sum to 1. */
  share: number
  /** The whole hole's own values of holes fields. Absent: none. */
  fields?: PdfFieldValues
}

/** Edge tags (ET5): value names by category set id (helpers in `src/pdf/model/edge-tags.ts`). */
export type PdfEdgeTags = Record<string, string[]>

/** Count symbols (brief decision 5); circle is the default. */
export const PDF_COUNT_SYMBOLS = [
  'circle',
  'square',
  'check',
  'cross',
  'triangle',
  'diamond',
] as const
export type PdfCountSymbol = (typeof PDF_COUNT_SYMBOLS)[number]

/** End marks of the dimension kinds: the builder's dimension terminators. */
export const PDF_MEASURE_END_MARKS = ['tick', 'arrow', 'dot', 'none'] as const
export type PdfMeasureEndMark = (typeof PDF_MEASURE_END_MARKS)[number]

/**
 * Length: `DI` Linear. A string is several segments that share a witness point on one dimension
 * line, found from the geometry alone.
 */
export interface PdfMeasureLengthGeometry {
  a: Point2
  b: Point2
  /** Signed distance of the dimension line from `ab`, mm; positive to the left of a → b. */
  offsetMm: number
  /**
   * Where the witness lines start (DS9): the signed distance from `a` and from `b` across the
   * direction, on the axis of `offsetMm`. Absent: 0, at `a` or `b` itself. `a` and `b` stay on the
   * measured line, so the value is still their distance.
   */
  witnessAMm?: number
  witnessBMm?: number
  /** Written before schema 77; read and ignored (DS7). */
  stringId?: string
}
/** Polylength: an open chain of at least two vertices. */
export interface PdfMeasurePolylengthGeometry {
  points: PdfMeasureVertex[]
}
/**
 * Area and perimeter as a filled region (schema 16): any number of closed loops (each closed
 * implicitly, bulges allowed). Nesting is derived, not saved: a loop's depth is the number of loops
 * around it; even depths bound filled parts, odd depths holes (even-odd), so neither the loops'
 * order nor their winding matters. Loops may not cross, overlap, share a segment or touch
 * (`regionIssues`, `src/pdf/model/region.ts`).
 */
export interface PdfMeasureRegionGeometry {
  loops: PdfMeasureVertex[][]
}

/**
 * A point's value of a varying field (VF10): a number typed, or a neighbouring object's constant
 * value picked (VF30), which stays linked and follows it. `valueMm` is the value it last read, kept
 * in step by the link's reconcile, so a deleted neighbour leaves it as a number.
 */
export type PdfVaryingValue = number | { markupId: string; valueMm: number }

/**
 * Where a varying surface folds (VF4; schema 80), page mm: what the triangulation keeps as an edge
 * (`SlabShapeInput.lines`), so its ends are points of the loops or interior points.
 */
export interface PdfFoldLine {
  a: Point2
  b: Point2
}

/**
 * A slope arrow on a varying field (schema 81), page mm at its ends: the whole object is one plane
 * along it and level across it, over the whole outline wherever it lies. Saved on the object, not
 * on its points, so an outline edit stays on the plane.
 */
export interface PdfVaryingArrow {
  tail: Point2
  head: Point2
  specify: 'values' | 'slope'
  /** Real mm, a number or a link to a neighbour's constant value. Absent: blank and flagged (VF29). */
  tailValue?: PdfVaryingValue
  /** Specify `values`: as `tailValue`, at the head. */
  headValue?: PdfVaryingValue
  /** Specify `slope`: rise per real run along tail to head, radians; negative falls. */
  slopeRadians?: number
  /**
   * Specify `slope`: real mm per page mm of the object's scale, as last read, kept in step by the
   * funnel as a link's `valueMm` is (`reconcileVaryingLinks`). It lets every reader work from the
   * geometry alone. Absent: no scale yet, so the field is blank and flagged.
   */
  runRatio?: number
}

/** An area's region (A5) with its holes' values. */
export interface PdfMeasureAreaGeometry extends PdfMeasureRegionGeometry {
  /**
   * The holes' own values of holes fields, one entry per loop, index-aligned with `loops`: `null`
   * for a hole with none and for a loop that bounds a filled part. Absent: no hole holds a value.
   * Loop edits carry an entry with its loop (`model/hole-fields.ts`).
   */
  holeFields?: (PdfFieldValues | null)[]
  /**
   * The length fields that vary across this area (VF1; schema 80), by field id: the row reads Varies,
   * its values are on the points (`PdfMeasureVertex.varying`). An id no field has reads as nothing.
   * Absent: none; never empty.
   */
  varyingFieldIds?: string[]
  /** Fold lines of its varying surfaces (VF4; schema 80). Absent: none; never empty. */
  folds?: PdfFoldLine[]
  /**
   * Slope arrows, one per varying field, by field id (VF32; schema 81). A field with one reads the
   * arrow's plane and not its points. Absent: none; never empty.
   */
  varyingArrows?: Record<string, PdfVaryingArrow>
}
/**
 * Values some items of a count hold over the count's own (schema 70). Items with the same values
 * share a group, which nobody sees or manages: the interface is per item.
 */
export interface PdfCountItemGroup {
  /** Unique within the count; part of the rows of these items (CI11). */
  id: string
  /**
   * Same shape as `overrides.quantities`, Height only (CI12): what a group saved before F17 may still
   * hold (`countItemOwnHeightMm`). An item's Height is written to `fields` now.
   */
  quantities?: Pick<PdfMeasurementQuantities, 'heightMm'>
  /**
   * takeoff-fields.md F17 (schema 75): the items' own field values, by field id, F5 level 1, over
   * the count's `fields`; as a markup's. Measures and fields the drawing reads (W × L) stay per
   * count. Stream F writes them. Absent: none; never empty.
   */
  fields?: PdfFieldValues
}
/**
 * Count (M7): one markup, at least one point; symbol, shape and size come from the type chain.
 * Per-point values are index-aligned with `points`.
 */
export interface PdfMeasureCountGeometry {
  points: Point2[]
  /**
   * Radians in [0, 2π) counterclockwise from +X, one per point (a Rectangular footprint's width
   * runs along it, SC13); absent: 0 for every point. Kept, and ignored, under another shape.
   */
  rotations?: number[]
  /** A mark per point; '' for none; absent: no marks. */
  marks?: string[]
  /** A group id per point, index-aligned; '' = the count's own values; absent = none (CI7). */
  itemGroupIds?: string[]
  /** The groups in use; absent = none. */
  itemGroups?: PdfCountItemGroup[]
}
/** Angle: `DI` Angular between the rays vertex → a and vertex → b. */
export interface PdfMeasureAngleGeometry {
  vertex: Point2
  a: Point2
  b: Point2
  /** Radius of the dimension arc, mm (> 0). */
  radiusMm: number
}
/** Radius and diameter: `DI` Radius / Diameter. */
export interface PdfMeasureRadiusGeometry {
  center: Point2
  radiusMm: number
  /** Direction of the leader, degrees counterclockwise from +X, in [0, 360). */
  angleDeg: number
}
/** Arc length: `DI` Arc length. */
export interface PdfMeasureArcLengthGeometry {
  center: Point2
  radiusMm: number
  /** Degrees counterclockwise from +X, in [0, 360). */
  startDeg: number
  /** Degrees, nonzero, within (-360, 360); positive counterclockwise. */
  sweepDeg: number
  /** Distance of the dimension arc from the measured arc, mm (signed, outward positive). */
  offsetMm: number
}

/** The geometry each measurement kind saves. */
export interface PdfMeasurementGeometryMap {
  'measure-length': PdfMeasureLengthGeometry
  'measure-polylength': PdfMeasurePolylengthGeometry
  'measure-area': PdfMeasureAreaGeometry
  'measure-perimeter': PdfMeasureRegionGeometry
  'measure-count': PdfMeasureCountGeometry
  'measure-angle': PdfMeasureAngleGeometry
  'measure-radius': PdfMeasureRadiusGeometry
  'measure-diameter': PdfMeasureRadiusGeometry
  'measure-arc-length': PdfMeasureArcLengthGeometry
}

/**
 * What a measurement markup adds to every markup (plan, "Measurement markups"): its type and only
 * what it changes from the type. Its own label is the markup's `labelText` (absent, the type's).
 *
 * The markup's `subject` and `style` (shared with every markup kind) hold the values in force, the
 * chain system defaults → type → `overrides` resolved when the markup or its type was last written,
 * so PDF-2 code (batching, hits, export) reads them unchanged; the type commands keep them in step.
 * `overrides` says which of them are the measurement's own.
 */
export interface PdfMeasurementFields {
  /** A `records.measurementTypes` id of the same kind. */
  typeId: string
  overrides: PdfMeasurementOverrides
  /**
   * Why a Volume was typed by hand: encouraged, not required, and gone with the typed value.
   * Absent: none.
   */
  volumeNote?: string
  /**
   * Dimension kinds only (schema 48): the value its own label was written at, when that label has
   * no `[value]` (the stale guard). Absent: none (the label shows the value, or follows its type).
   */
  labelReference?: PdfLabelReference
  /** A scale of its own from an imported file; absent: the scale at its first point. */
  ownScale?: PdfOwnScale
  /**
   * Takeoff kinds only (schema 68): the condition this one belongs to over its condition's
   * `hostConditionId`, so one blockout condition serves every thickness. Absent: its condition's.
   */
  hostConditionId?: string
  /**
   * Takeoff kinds only (takeoff-fields.md F5 level 2; schema 75): the object's values set by hand,
   * by field id (a field of `records.fields` that applies to objects, or Repeat): the whole object's,
   * over zone, view and defaults. A field with several values (F11) holds the names, `string[]`.
   * Replaces `categories`, `moreCategories` and `inputValues` (`upgrade-v74.ts`). Never on a zone: a
   * zone's values are `PdfZoneFields.zoneFields`. Absent: none; never empty.
   */
  fields?: PdfFieldValues
  /**
   * Counts only (schema 42): the saved Visual Search whose Count as wrote it
   * (`records.visualSearches`); absent: counted by hand.
   */
  searchId?: string
}

/** The geometry of one measurement kind with its kind, for functions over every measurement. */
export type PdfMeasurementGeometryOf = {
  [K in PdfMeasurementKind]: { kind: K; geometry: PdfMeasurementGeometryMap[K] }
}[PdfMeasurementKind]

const circleExtent = (center: Point2, radiusMm: number): Point2[] => [
  { x: center.x - radiusMm, y: center.y - radiusMm },
  { x: center.x + radiusMm, y: center.y + radiusMm },
]

/**
 * The points that span a measurement (its extent; it may reach past its page's edge, decision 22):
 * every saved point, and for the arc kinds the box of their full circle (a safe bound). Bulges and dimension-line offsets are not counted.
 */
export function measurementExtentPoints(measurement: PdfMeasurementGeometryOf): Point2[] {
  switch (measurement.kind) {
    case 'measure-length':
      return [measurement.geometry.a, measurement.geometry.b]
    case 'measure-polylength':
      return measurement.geometry.points
    case 'measure-area':
    case 'measure-perimeter':
      return measurement.geometry.loops.flat()
    case 'measure-count':
      return measurement.geometry.points
    case 'measure-angle':
      return [measurement.geometry.vertex, measurement.geometry.a, measurement.geometry.b]
    case 'measure-radius':
    case 'measure-diameter':
    case 'measure-arc-length':
      return circleExtent(measurement.geometry.center, measurement.geometry.radiusMm)
  }
}
