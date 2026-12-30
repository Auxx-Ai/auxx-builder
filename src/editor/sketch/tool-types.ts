import type { Point2 } from '../../geometry/vec2'
import type { SketchVertex } from '../../model/sketch'
import type { IdGenerator } from '../../geometry/sketch'
import type { ToolStep } from '../actions/tool'
import type { AcquiredPoint } from '../snap/acquisition'
import type { SnapSettings } from '../snap/settings'
import type { SnapTargets } from './inference'
import type { SketchToolKind } from './policy'

/** One pointer sample in sketch coordinates, with the current screen scale and snap targets. */
export interface SketchPointer {
  /** Raw cursor in sketch millimeters. */
  input: Point2
  mmPerPixel: number
  /** Consumer and active-view targets (the tool adds its own draft geometry). */
  targets: SnapTargets
  /** The user's snap settings for this sample (held modifiers applied); absent: tool defaults. */
  snap?: SnapSettings
  /**
   * Acquired tracking points of the tool run (snap tracking, `useSnapAcquisition`): the tools'
   * inference tracks through them. Absent or empty: none. Never kept beyond the sample's use.
   */
  acquired?: readonly AcquiredPoint[]
  /**
   * The dimension tool only: the consumer's outside reference lines (a wall edge, a plane trace)
   * it may pick beside the session's own geometry; absent or empty: only the sketch itself.
   */
  outsideLines?: readonly SketchOutsideLine[]
  /**
   * Pick walls in an oblique view (Isometric): the walls whose 3D body the cursor ray meets, in
   * pick order (the wall drawn in front first), each with its entry point carried along the plane
   * normal onto the sketch plane. Absent in plans, where `input` already lies in the body.
   */
  bodyHits?: readonly SketchBodyHit[]
  /**
   * ⌘/Ctrl held for this sample: a session's Mode flips for a shape that closes now. The tools
   * themselves ignore it.
   */
  mod?: boolean
  /**
   * A 3D view's cursor ray (design frame, mm), for a pick of something off the sketch plane: the
   * height of a roof's break. Absent in plans.
   */
  ray?: SketchRay
}

export interface SketchRay {
  origin: readonly [number, number, number]
  direction: readonly [number, number, number]
}

/** One wall body under the cursor (`SketchPointer.bodyHits`). */
export interface SketchBodyHit {
  wallId: string
  /** Where the cursor ray enters the body, on the sketch plane (sketch millimeters). */
  point: Point2
}

/**
 * A straight line outside the sketch that a sketch dimension may reference (`SketchDimensionRef`
 * `external`), as its consumer hands it over: `ref` is the consumer's own key for it (the model
 * does not parse it), the points are in sketch-plane millimeters, `label` names it in the status
 * bar ("Right").
 */
export interface SketchOutsideLine {
  ref: string
  start: Point2
  end: Point2
  label?: string
}

/** Typed badge values held for the current step; never saved. */
export interface SketchTypedValues {
  lengthMm?: number
  angleDegrees?: number
  widthMm?: number
  heightMm?: number
  /** Circle and Arc (sketch curves): the radius. */
  radiusMm?: number
  /** Ellipse: the second semi-axis (half its second axis). */
  secondAxisMm?: number
  /** Scale inside a session: the factor held in its badge. */
  factor?: number
}

/** Geometry a tool hands to its consumer; vertex IDs come from the consumer's generator. */
export interface SketchToolOutput {
  tool: SketchToolKind
  vertices: SketchVertex[]
  closed: boolean
  /**
   * Pick lines only: this chain extends the previous output (consecutive coincident picks join),
   * so the consumer replaces the previous result instead of adding a new one.
   */
  continues?: boolean
  /**
   * Pick walls only: the lock intents of this chain (start vertex id → wall id, `LockIntents` of
   * `./locks`). A session takes them over; with `continues` they replace the previous chain's.
   */
  locks?: Readonly<Record<string, string>>
  /**
   * Pick lines and Pick walls only: the cursor's side of the picked edge at the chain's first pick
   * (1 left of the chain's direction, −1 right), kept by its joined picks; draw offset puts the
   * result on that side (`drawOffsetOutput`).
   */
  side?: 1 | -1
  /**
   * The Axis tools only: this two-point chain is the session's axis line (`SketchPolicy.axis`), so
   * a session stores it under the axis chain id in place of the previous axis.
   */
  axis?: true
  /**
   * Arc only: the arc starts at the open end of a session chain and continues it, so a session
   * joins it to that chain (`sessionAddOutput`) instead of adding a chain of its own.
   */
  joins?: true
}

export interface SketchToolEnv {
  newId: IdGenerator
  /**
   * Prevention while drawing: a point the Line tool places from the pointer, or a picked line's
   * end, moved exactly onto a session loose end within the endpoint snap distance
   * (`sketchLandOnLooseEnd`); returns the point unchanged otherwise. Typed entries are never moved.
   * Absent: no landing.
   */
  landOnLooseEnd?: (point: Point2) => Point2
}

/**
 * One step of a sketch drawing tool: the `ActiveTool` step (`ToolStep`) with the tool's geometry as
 * its output. `done`: the tool ended (finished or canceled); the consumer leaves drawing.
 */
export type SketchToolStep<S> = ToolStep<S, SketchToolOutput>

export const hasTyped = (values: SketchTypedValues) =>
  Object.values(values).some((value) => value !== undefined)
