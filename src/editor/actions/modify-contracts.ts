/**
 * The contracts of the modify tools written once (TU-MOD-1, TU-MOD-2): what a tool's state
 * machine sees of the pointer, what it asks the host for, and the targets it edits
 * (`ModifyTargetBase`, `ModifyTarget` for one transform, `MoveTarget` for Move, Copy and Array).
 * Types only, free of the design implementations, which stay in `modify-target.ts` and
 * `move-target.ts` (both re-export these names).
 */
import type { Point2 } from '../../geometry/vec2'
import type { SketchCurve } from '../../geometry/sketch/curves'
import type { ActionCapability } from './action-capability'
import type { ModifyPolicy, ModifyToolTexts } from './modify-policy-types'
import type { Transform2D } from './transform'
import type { ArrayOptions } from './tools/array'

/** The modify tools written on this contract (each wave 6 package adds its own). */
export type ModifyToolId =
  | 'mirror'
  | 'rotate'
  | 'align'
  | 'trim'
  | 'offset'
  | 'split'
  | 'move'
  | 'copy'
  | 'array'
  | 'scale'

/**
 * A ray from an origin as the host's snapping resolved it (Rotate's reference and angle rays,
 * TU-MOD-3): its unit direction, the snap key the host holds for release hysteresis (null: free),
 * and the angle from the reference ray where the host's angle snap already measured it (absent:
 * the tool measures it from the two rays).
 */
export interface ModifyRay {
  direction: Point2
  key: string | null
  radians?: number
}

/** What a modify tool sees of the pointer: a point the host already snapped. */
export interface ModifyPointer {
  phase: 'move' | 'click'
  point: Point2
  /**
   * The line, edge or face edge the point lies on (absent: a point pick); `curve` when it is a
   * curved segment, whose `start` and `end` are then its chord's ends (sketch curves).
   */
  edge?: { start: Point2; end: Point2; curve?: SketchCurve }
  /** What the point snapped to, for the status bar. */
  label?: string
  /**
   * The point after the host's angle attraction, where the host applies it after the pick (the
   * model's Move, Copy and Array, TU-MOD-2); absent: `point`.
   */
  directed?: Point2
  /** The ray the host resolved for a `ray` request (absent: the tool takes it from the point). */
  ray?: ModifyRay
}

/** What the tool asks the host for next (the pointer target per phase). */
export type ModifyWants =
  | { kind: 'none' }
  | { kind: 'edge' }
  /** A point; `from` is the anchor the angle snap measures from (null: none). */
  | { kind: 'point'; from: Point2 | null }
  /**
   * A ray from `from` (Rotate's origin): the reference ray while `reference` is null, then the
   * angle ray, whose snap measures from `reference` (a unit direction).
   */
  | { kind: 'ray'; from: Point2; reference: Point2 | null }

/** The tool-wide switches a step reads (Mirror: Copy). */
export interface ModifyOptions {
  copy: boolean
}

export type ModifyMembers<M> = { members: M; note: string } | { refusal: string }

/** One edit of the target: its commit and the note to show after it ('' for none). */
export interface ModifyApplied<R> {
  commit: R
  note: string
}

/**
 * What every target of a modify tool has, whatever its edit looks like: the mode with its policy
 * and texts, whether a tool may start, and which thrown errors are refusals. `ModifyTarget` below
 * adds the edit by one transform (a rigid motion for Mirror and Rotate, a uniform scale for Scale);
 * a tool family with another edit declares its own interface on this base.
 */
export interface ModifyTargetBase<C> {
  readonly mode: 'design' | 'session'
  readonly policy: ModifyPolicy
  /** The texts of one tool in this mode (`MODEL_TEXTS` or `SKETCH_SESSION_TEXTS`). */
  texts(tool: ModifyToolId): ModifyToolTexts
  /** Whether the tool may start at all. */
  available(context: C): ActionCapability
  /** The message of an error an edit or a preview threw, or null when it is not a refusal. */
  refusalOf(error: unknown): string | null
}

export interface ModifyTarget<C, M, R, P> extends ModifyTargetBase<C> {
  /** Confirms the selection: the members an edit acts on (with a note), or why not. */
  members(context: C, tool: ModifyToolId): ModifyMembers<M>
  /** The edit for one transform; throws (a refusal before the step) when it cannot be built. */
  apply(context: C, members: M, transform: Transform2D, options: ModifyOptions): ModifyApplied<R>
  /** What the canvas shows for that transform, or the error the step would give. */
  preview(
    context: C,
    members: M,
    transform: Transform2D,
    options: ModifyOptions,
  ): P | { error: string }
}

export type MoveToolId = 'move' | 'copy' | 'array'

/** One placement: the picked displacement and the displacement of each result it places. */
export interface MoveEdit {
  tool: MoveToolId
  /** From the base point to the destination. */
  delta: Point2
  /** Move and Copy: `delta`; Array: one per copy, nearest first. */
  displacements: readonly Point2[]
  /** Array only: its options (a family editor reads Group and associate, FM20). */
  array?: ArrayOptions
}

export interface MoveTarget<C, M, R, P> extends ModifyTargetBase<C> {
  /** Confirms the selection: the members a placement acts on (with a note), or why not. */
  members(context: C, tool: MoveToolId): ModifyMembers<M>
  /** The selection as members without the check (a mode whose start does not check it). */
  selected(context: C): M
  /** The edit of one placement; throws (a refusal before the step) when it cannot be built. */
  apply(context: C, members: M, edit: MoveEdit): ModifyApplied<R>
  /** What the canvas shows for that placement (null: nothing), or the error the step would give. */
  preview(context: C, members: M, edit: MoveEdit): P | null | { error: string }
}
