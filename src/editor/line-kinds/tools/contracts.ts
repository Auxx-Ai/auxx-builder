/**
 * The line-tool hooks of a line kind (`LineToolKind`) and their options, over any store: the saved
 * design (`types.ts` adds its picks and Offset targets and re-exports these names) or a sketch
 * session's working chains. Types only, free of design records.
 */
import type { Point2 } from '../../../geometry/vec2'
import type { FixedBoundaryPick } from '../../../geometry/sketch'
import type { SketchCurve } from '../../../model/sketch'

/**
 * One Trim/Extend pick. `itemId` may be a wall, a detail line (nearest segment to `point`) or a
 * detail-line segment selection ID, an object/lift (side by `sideIndex` or nearest to `point`), or a
 * region / region segment selection ID (nearest edge or that edge). `point` is the cursor-derived
 * point on the picked geometry in the view's sketch plane: for detail lines it marks the portion to
 * KEEP; for fixed boundaries it only chooses the edge.
 */
export interface TrimTarget {
  itemId: string
  point: Point2
  sideIndex?: number
}

/** A Trim/Extend boundary that never moves: a region edge, an object/lift side or a wall face. */
export interface FixedTrimPick {
  kind: 'fixed'
  viewId?: string
  physical: boolean
  resolve: (towards: Point2) => FixedBoundaryPick
}

/** What the moving line of a Trim/Extend trims against: a pick of its own kind, or a fixed line. */
export type TrimPartner<P> = { kind: 'same'; pick: P } | FixedTrimPick

/** A pick's drawn line: its two ends and, for a curved detail-line segment, its curve. */
export interface DrawnLine {
  start: Point2
  end: Point2
  curve?: SketchCurve
}

export interface TrimEligibilityOptions {
  activeViewId?: string
  first?: TrimTarget
  /**
   * Offer single-wall Trim/Extend: after a wall, object/lift sides and Floor/Ceiling-plan region
   * edges are eligible fixed boundaries too. Off by default, which keeps today's pick rules (after a
   * wall only a wall or a detail line) until the app wires the single-wall form.
   */
  wallBoundaries?: boolean
  /**
   * The records the plan view shows (`ToolRecordScope`): a wall or beam outside it is no pick.
   * Absent outside plans.
   */
  shownIds?: ReadonlySet<string> | null
  /**
   * Trim/Extend Single: the first pick is only a boundary (any wall, beam, detail-line segment,
   * gridline, object or lift side or region edge the view shows; a locked one too) and never
   * changes; the second pick is the wall, beam or detail-line segment that is trimmed or extended
   * to it. Off: Trim/Extend to Corner, with the rules above.
   */
  single?: boolean
}

export interface SplitEligibilityOptions {
  activeViewId?: string
  /**
   * The active level: only its walls and beams are eligible (records without a level match every
   * level). Not read with `shownIds`.
   */
  levelId?: string
  /**
   * The records the plan view shows (`ToolRecordScope`): in a plan they are eligible whatever their
   * level, and the split happens on the record's own level.
   */
  shownIds?: ReadonlySet<string> | null
  /** The first pick: the second must name the same wall or detail line. */
  first?: TrimTarget
}

/** A wall, a detail line or one of its segments under the cursor; `chainIds` after Tab. */
export interface OffsetPick {
  itemId: string
  /** The cursor point (plan millimetres, or the view's sketch plane for detail lines). */
  point: Point2
  /** The wall chain Tab chose (`wallChain` order); absent: the element alone. */
  chainIds?: string[]
}

export interface OffsetPickContext {
  activeViewId?: string
  /** The active level: only its walls offset (absent: every level). Not read with `shownIds`. */
  levelId?: string
  /**
   * The records the plan view shows (`ToolRecordScope`): in a plan they offset whatever their
   * level, and a copy lands on its source's level.
   */
  shownIds?: ReadonlySet<string> | null
  /** Sections offset detail lines only. */
  sectionMode?: boolean
  /**
   * Offset as a copy (the option): `false` refuses a locked target at the pick (item lock); absent
   * leaves the check to `applyOffset`.
   */
  copy?: boolean
}

/**
 * The line-tool hooks of one kind of line over the store `S` (the saved design here; a session's
 * draft chains in `TU-MOD-4`), for its picks `P` and its Offset targets `T`. Hooks that edit change
 * `S` in place and throw a user-facing message, atomically. `L` is any line pick of the store.
 */
export interface LineToolKind<
  S,
  P extends { kind: string },
  T extends { kind: string },
  L extends { kind: string } = { kind: string },
> {
  id: P['kind']
  /** The pick `target` names in this kind, or null. */
  resolve(doc: S, target: TrimTarget): P | null
  /** The record a pick edits (item lock, same-line checks). */
  record(pick: P): string
  traits: {
    /** `model`: a physical line, never edited on a sheet; `view`: a 2D item of one view. */
    space: 'model' | 'view'
    /**
     * Outside plan views Trim/Extend meets only records of the same level. In a plan a pair of two
     * levels trims at the plan position, each record on its own level: they never join.
     */
    sameLevelOnly: boolean
    /** Trim/Extend as the first pick moves against its own kind and fixed lines, or any line. */
    trimsAgainst: 'same-or-fixed' | 'any'
    /** Trim/Extend as the second pick moves when the first does not. */
    movesAsSecond: boolean
  }
  eligible: {
    /** Can be a Trim/Extend pick in the options' view (before the lock and pair rules). */
    trim(doc: S, pick: P, options: TrimEligibilityOptions): boolean
    /** After this kind as the first Trim/Extend pick, whether `pick` may be the second. */
    trimAfter(doc: S, pick: L | FixedTrimPick, options: TrimEligibilityOptions): boolean
    /** Can be a Split pick (`itemId` as picked; lock and same-record rules are the driver's). */
    split(doc: S, pick: P, itemId: string, options: SplitEligibilityOptions): boolean
  }
  refusal: {
    /** Why a Split pick is refused in the active view (after the lock), or null. */
    split(doc: S, pick: P, activeViewId?: string): string | null
  }
  /**
   * The pick's drawn line (a wall's and a beam's line, a gridline's, the picked detail-line
   * segment), copied; null when it no longer resolves. Trim/Extend Single takes it as the boundary
   * of a line of the same kind, and the dashed result of Trim/Extend is read from it.
   */
  line(doc: S, pick: P): DrawnLine | null
  /**
   * The top of the line's vertical extent (absolute millimetres), where a line drawn on top of it
   * goes; absent: a line of a 2D view, which has no height.
   */
  top?(doc: S, pick: P): number
  /** This line as the fixed partner of another kind's Trim/Extend; absent: it always moves. */
  boundary?(doc: S, pick: P): FixedTrimPick
  /** Trim/Extend the picked portion of this line against `partner`. */
  moveEnds(doc: S, pick: P, partner: TrimPartner<P>, activeViewId?: string): void
  /** Split in two at the pick. */
  split(doc: S, pick: P): void
  /** Cut out the piece between two picks on one record; the ID that kept the record, or null. */
  cut(doc: S, a: P, b: P, first: TrimTarget, second: TrimTarget): string | null
  /** The stretch `cut` would remove, or null when it would be refused. */
  cutPreview(doc: S, a: P, b: P, first: TrimTarget, second: TrimTarget): Point2[] | null
  /** What Offset acts on for this pick, or the refusal. */
  offsetTarget(doc: S, pick: P, offsetPick: OffsetPick, context: OffsetPickContext): T | string
  /** The records an Offset as a move changes (item lock). */
  lockIds(target: T): string[]
  /** One Offset placement; the IDs to select. */
  offset(doc: S, target: T, distanceMm: number, side: 1 | -1, copy: boolean): string[]
  available: {
    /** This kind offers Split (`eligible` is the driver's `splitPickEligible`). */
    split(doc: S, activeViewId: string | undefined, eligible: (id: string) => boolean): boolean
    /** This kind offers Offset. */
    offset(doc: S, context: OffsetPickContext): boolean
  }
}
