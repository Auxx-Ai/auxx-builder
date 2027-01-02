/**
 * Slope and shape data shared by floors and roofs: slope edges, the slope arrow and shape edits
 * (moved out of types.ts, which re-exports everything here).
 */
import { keysOf } from './validation'
import type { Point2 } from '../geometry/vec2'

/**
 * Per-edge bearing notch at a sloped roof eave:
 * - `'seat'`: horizontal bearing width on the wall plate (mm, > 0).
 * - `'hap'`: Height Above Plate — vertical height from top of plate to top of rafter at the heel line (mm, > 0).
 */
export type EdgeBirdsmouth = { mode: 'seat'; mm: number } | { mode: 'hap'; mm: number }
export const EDGE_BIRDSMOUTH_KEYS = keysOf<EdgeBirdsmouth>()(['mode', 'mm'])

/** Which end(s) of a gable end carry returns. */
export const SLOPE_EDGE_RETURN_ATS = ['both', 'start', 'end', 'full'] as const
export type SlopeEdgeReturnAt = (typeof SLOPE_EDGE_RETURN_ATS)[number]

/** Gable return parameters on an unsloped gable end. */
export interface SlopeEdgeReturns {
  at: SlopeEdgeReturnAt
  lengthMm: number
  depthMm: number
  slopeRadians: number
}
export const SLOPE_EDGE_RETURNS_KEYS = keysOf<SlopeEdgeReturns>()([
  'at',
  'lengthMm',
  'depthMm',
  'slopeRadians',
])

/**
 * What an edge of a floor or a roof says about the surface (schema 46), keyed by the vertex
 * starting the edge. The surface itself is derived (`src/geometry/slab-surface.ts`).
 */
export interface SlopeEdge {
  /**
   * Present = the edge defines a slope: its plane rises inward at this angle from horizontal,
   * strictly between 0 and a quarter turn. Straight edges of the outer loop only.
   */
  slopeRadians?: number
  /** Height of this edge's line above the record's reference elevation; absent = 0. */
  offsetMm?: number
  /**
   * Roofs only, straight edges of the outer loop, with or without a slope: horizontal overhang
   * beyond the edge; absent = 0. On a slope-defining edge (an eave) its plane falls on to it; on any
   * other (a gable, a shed's high edge, a flat roof's edge) the roof's planes carry on over it.
   */
  overhangMm?: number
  /**
   * Roofs only, slope-defining edges (eaves): explicit seat-cut width or HAP. Absent = none (0
   * seat-drop, no birdsmouth notch).
   */
  birdsmouth?: EdgeBirdsmouth
  /** Round eaves: flat sides of a full circle (3..64); absent = smooth. */
  sides?: number
  /** Gable ends only. */
  returns?: SlopeEdgeReturns
  /**
   * Roofs only (step `roof-second-slope`): this edge's own slope above the roof's break, read only
   * while the break has a second slope (`RoofBreak.above` 'slope'). Absent: a sloped edge takes the
   * break's, an edge without a slope stays upright. An edge with only this one is upright up to the
   * break and slopes above it (a half-hip).
   */
  aboveSlopeRadians?: number
  /**
   * Design step `square-slab-edges`, roofs and floors: this edge's face stands square to the sloped
   * surface instead of plumb. The edge line is the top one. Absent: the roof's rafter cut at an
   * eave, else plumb.
   */
  cut?: 'square'
}
export type SlopeEdges = Record<string, SlopeEdge>
export const SLOPE_EDGE_KEYS = keysOf<SlopeEdge>()([
  'slopeRadians',
  'offsetMm',
  'overhangMm',
  'birdsmouth',
  'sides',
  'returns',
  'aboveSlopeRadians',
  'cut',
])
/**
 * A floor's slope arrow (schema 83): drawn in Edit boundary from tail to head, it tilts the whole
 * floor as one plane rising along it and level across it. Exclusive with slope-defining edges, a
 * shape and a ramp role.
 */
export interface SlopeArrow {
  tail: Point2
  head: Point2
  /** 'heights': the tail and head heights; 'slope': the tail height and the slope (Revit's Specify). */
  specify: 'heights' | 'slope'
  /** Height at the tail above the floor's reference elevation. */
  tailOffsetMm: number
  /** `specify` 'heights': the height at the head above the reference elevation. */
  headOffsetMm?: number
  /** `specify` 'slope': rise along tail → head, in (−π/2, π/2); negative falls toward the head. */
  slopeRadians?: number
}
export const SLOPE_ARROW_KEYS = keysOf<SlopeArrow>()([
  'tail',
  'head',
  'specify',
  'tailOffsetMm',
  'headOffsetMm',
  'slopeRadians',
])
/**
 * A height control inside a floor's outline (schema 79): a plan point with its height above the
 * floor's reference elevation (negative = below).
 */
export interface ShapePoint {
  id: string
  x: number
  y: number
  offsetMm: number
  /** Schema 82: this point is a drain (a gully); its plan symbol is a circle. */
  drain?: PointDrain
}
export const SHAPE_POINT_KEYS = keysOf<ShapePoint>()(['id', 'x', 'y', 'offsetMm', 'drain'])
/** A point drain (schema 82): its grate diameter, and optionally a family type for its symbol. */
export interface PointDrain {
  diameterMm: number
  familyTypeId?: string
}
export const POINT_DRAIN_KEYS = keysOf<PointDrain>()(['diameterMm', 'familyTypeId'])
/** A channel (linear) drain along a slope line (schema 82); its plan symbol is a double line. */
export interface ChannelDrain {
  widthMm: number
  familyTypeId?: string
}
export const CHANNEL_DRAIN_KEYS = keysOf<ChannelDrain>()(['widthMm', 'familyTypeId'])
/**
 * A slope line (schema 79): a crease between two shape points or outline vertices, kept as an edge
 * of the floor's triangulation; a valley or a ridge.
 */
export interface ShapeLine {
  id: string
  /** A shape point id or an outline vertex id. */
  fromId: string
  toId: string
  /** Schema 82: a channel drain runs along this line. */
  drain?: ChannelDrain
}
export const SHAPE_LINE_KEYS = keysOf<ShapeLine>()(['id', 'fromId', 'toId', 'drain'])
/**
 * A shape-edited floor top (schema 79): heights at outline vertices and interior points, and slope
 * lines; the top is the triangulated surface through them (`src/geometry/slab-surface.ts`).
 * Exclusive with slope-defining `edges`.
 */
export interface FloorShape {
  /** Height per outline vertex (outer loop and holes), keyed by vertex id; absent = 0. */
  vertexOffsetsMm?: Record<string, number>
  points?: ShapePoint[]
  lines?: ShapeLine[]
  /**
   * The heights describe the underside and the top stays flat (schema 103). Absent: they describe
   * the top.
   */
  side?: 'underside'
}
export const FLOOR_SHAPE_KEYS = keysOf<FloorShape>()(['vertexOffsetsMm', 'points', 'lines', 'side'])

export const ROOF_BREAK_ABOVE = ['flat', 'slope'] as const
export type RoofBreakAbove = (typeof ROOF_BREAK_ABOVE)[number]

/** Roof break at one height over the roof's reference (step `roof-sketch-lines`, RSL5). */
export interface RoofBreak {
  heightMm: number
  above: RoofBreakAbove
  /**
   * Step `roof-second-slope`, present exactly when `above` is 'slope': the slope of every sloped
   * edge above the break, unless the edge has its own (`SlopeEdge.aboveSlopeRadians`).
   */
  slopeRadians?: number
  /** Optional material replacing the top layer's material on the faces above the break. */
  coveringMaterialId?: string
}
export const ROOF_BREAK_KEYS = keysOf<RoofBreak>()([
  'heightMm',
  'above',
  'slopeRadians',
  'coveringMaterialId',
])
