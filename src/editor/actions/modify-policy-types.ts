/**
 * What a mode of the modify tools decides (`ModifyPolicy`) and says (`ModifyToolTexts`), apart from
 * the building editor's own values (`modify-policy.ts`, which re-exports these names).
 */
import type { CopyFrom } from './tools/copy-options'

/**
 * What a move, copy, array or turn of zero, or a scale by a factor of 1, does: end the tool without
 * a command, or say why.
 */
export type ZeroMoveBehaviour = 'end-silently' | 'message'
/**
 * The length a typed angle without a typed length uses: the cursor's distance from the start, or
 * the cursor's projection onto the typed direction (never negative).
 */
export type TypedLengthFrom = 'cursor-distance' | 'projection'
/** What Rotate's reference click gives: a ray along a picked edge or through a point, or a point. */
export type RotateReference = 'edge-or-point' | 'point'
/**
 * Rotate: what a click in the reference step does while an angle is held (typed into the badge):
 * set the reference ray and wait for the next click, or turn at once.
 */
export type RotateHeldAngleClick = 'sets-reference' | 'commits'
/**
 * Scale: what a click in the reference step does while a factor is held (typed into the badge):
 * set the reference length and wait for the next click, or scale at once.
 */
export type ScaleHeldFactorClick = 'sets-reference' | 'commits'
/** Align: turn the moved side onto the target's direction, then translate; or parallel lines only. */
export type AlignRule = 'rotate-then-translate' | 'parallel-only'
/** Align on a pair that is already aligned: run the edit (nothing moves), or say so. */
export type AlignAligned = 'apply' | 'refuse'
/**
 * What Align and Trim select: the first picked item, the first and then the item Align moved, or
 * nothing (the selection is left alone).
 */
export type PickSelects = 'first' | 'first-and-moved' | 'none'
/** Offset's hovered line after a pick or a placement: kept (Enter acts on it again), or cleared. */
export type OffsetHoverAfterPlacement = 'keep' | 'clear'
/** Split's cut between two points: allowed, not allowed, or on open chains only. */
export type SplitCut = boolean | 'open-chains-only'
/** Split at a point on a closed line: the line opens there, or gains a vertex and stays closed. */
export type SplitClosedLoop = 'open' | 'insert-vertex'

/** The tools whose zero move or turn, or factor of 1, has a behaviour. */
interface PerTransformTool<T> {
  move: T
  copy: T
  array: T
  rotate: T
  scale: T
}

/** Align and Trim behaviour switches. */
interface PerPickTool<T> {
  align: T
  trim: T
}

/**
 * The zero thresholds are not per mode (`RF-GATE-5`): every tool reads `ZERO_DISTANCE_MM` (a
 * displacement, mirror axis or rotate/scale reference this short or shorter) and `ZERO_ANGLE_RAD`
 * (a turn below it) from `src/config/tolerances.ts`.
 */
export interface ModifyPolicy {
  onZeroMove: PerTransformTool<ZeroMoveBehaviour>
  typedLengthFrom: TypedLengthFrom
  /**
   * Move, Copy, Array: a held negative distance is refused (false: used as it is). A held value
   * that is not a finite number is refused in every mode (`RF-GATE-5`).
   */
  typedMoveChecks: boolean
  /**
   * Move, Copy, Array: held values stay held when Escape steps back from the destination and when
   * the next base point is picked (false: both release them).
   */
  heldValuesSurviveStepBack: boolean
  /**
   * Move, Copy, Array: the tool checks the selection it starts with and stays in its selection
   * step with the reason when it cannot act on it (false: any selection starts at the base point).
   */
  beginChecksSelection: boolean
  rotateReference: RotateReference
  alignRule: AlignRule
  /** Align and Trim stay armed for the next pair after one completes. */
  repeatDefault: PerPickTool<boolean>
  /**
   * Align and Trim store the hovered second pick and run a dry run of the edit for it. The dry run
   * serves the refusal shown before the click and the dashed lines of the result; the tools draw no
   * candidate design and no moved chains (the item stays where it is until the click).
   */
  preview: PerPickTool<boolean>
  /** Escape with the first pick made drops that pick and keeps the tool. */
  escapeStepsBack: PerPickTool<boolean>
  /** Names the Align edit the mode's target carries, as `alignRule` does (TU-MOD-4). */
  alignAligned: AlignAligned
  pickSelects: PerPickTool<PickSelects>
  /**
   * Align, Trim and Offset: ending the tool (Escape with nothing picked, Cancel, a result with
   * Repeat off) clears the selection.
   */
  endClearsSelection: boolean
  offsetHoverAfterPlacement: OffsetHoverAfterPlacement
  /**
   * Split: `atPoint` splits at one point; `cut` removes the piece between two points
   * (`'open-chains-only'`: on an open chain of a session that allows open lines); `closedLoop` is
   * what a split at a point does to a closed line.
   */
  split: { atPoint: boolean; cut: SplitCut; closedLoop: SplitClosedLoop }
  /** Escape from Rotate (any phase) never clears the selection. */
  rotateEscapeKeepsSelection: boolean
  rotateHeldAngleClick: RotateHeldAngleClick
  /** Escape from Scale (any phase) never clears the selection. */
  scaleEscapeKeepsSelection: boolean
  scaleHeldFactorClick: ScaleHeldFactorClick
  /** Mirror (MM, DM): the Copy switch's value before the user changes it (then remembered). */
  mirror: { copyDefault: boolean }
  /**
   * Copy (CO): the From and Multiple values before the user changes them (then remembered;
   * `copy-options.ts`).
   */
  copy: { fromDefault: CopyFrom; multipleDefault: boolean }
}

/**
 * Status texts and refusals of one tool: the title, the prompt per phase and the refusals by a
 * short name. Strings are byte-identical to the code that shows them today (exported constants are
 * imported; literals are copied and checked against the tools' `status()` output in the test).
 */
export interface ModifyToolTexts {
  title: string
  prompts: Readonly<Record<string, string>>
  refusals: Readonly<Record<string, string>>
}
