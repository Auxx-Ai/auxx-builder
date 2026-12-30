/** A side Align picks (`align-sides.ts` reads them from the design). Types only. */
import type { Point2 } from '../../geometry/vec2'
import type { Vec3 } from '../../geometry/vec3'

export interface SidePick {
  itemId: string
  sideIndex: number
}
/** A piece of a side's real face: its top and bottom lines in world, both running the same way. */
export interface SideFacePiece {
  top: readonly [Vec3, Vec3]
  bottom: readonly [Vec3, Vec3]
}

export interface AlignmentSide extends SidePick {
  start: Point2
  end: Point2
  baseElevationMm: number
  heightMm: number
  movable: boolean
  /**
   * A short end of a wall or beam: as the moved side it changes the length (`alignItem`). Named
   * `isEnd` because `end` is the side's second point.
   */
  isEnd?: true
  /**
   * A centerline, not an edge: a named reference line of a lift, column or beam, or a wall's core
   * centerline. Picked as a line only.
   */
  reference?: true
  /** The reference line's id (`instanceReferenceLines`, or `WALL_CORE_CENTERLINE_ID`), with `reference`. */
  lineId?: string
  /** A short name for the Tab cycle chip ("Face", "End", "Unistrut 1 centerline"). */
  label?: string
  /**
   * An edge of the item's evaluated outline (a 3D object, an I-section column; B1): its reference
   * name (`outline:<child>/<vertex>`), the name a dimension on the same edge saves. Several sides
   * can share it (the pieces a union or a void leaves of one profile segment).
   */
  name?: string
  /**
   * AX1, AX2: a pipe's reference line in world (`pipeAlignmentSides`), drawn and measured as that
   * 3D line (sloped, at its height) rather than as a plan line over a height.
   */
  world?: { start: Vec3; end: Vec3 }
  /**
   * The real face of a roof's or sloped floor's edge: its overhang, its slope and, on a gable end,
   * its break at the ridge. What is picked and highlighted; `start`/`end` stay the drawn outline,
   * which Align moves and measures.
   */
  face?: readonly SideFacePiece[]
  /**
   * AX1, AX2: what the segment's reference line measures (centerline, outside edge, top, invert;
   * a duct's, conduit's or tray's bottom, SP16).
   */
  pipeMeasure?: 'centerline' | 'outside' | 'top' | 'bottom' | 'invert'
  /**
   * AX4, AX8: a 3D family reference's tier (0 role and Strong, 1 connectors, 2 faces, 3 Weak);
   * the pick ranks a lower tier first, the nearer within one tier.
   */
  tier?: number
  /**
   * A pipe's end line: the line through that end, square to the pipe in the view. As the moved side
   * the end moves along the pipe's own line.
   */
  pipeEnd?: 'start' | 'end'
  /**
   * Which end of a line-based 3D object an `isEnd` cap side sits on.
   */
  lineEnd?: 'start' | 'end'
  /**
   * A fitting's connector end line (same fix): through the connector's end point (`point`), square
   * to its axis (`direction`, world unit). As the moved side the fitting moves along that axis.
   */
  connectorEnd?: { point: Vec3; direction: Vec3 }
}
