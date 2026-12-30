/**
 * The contracts of the tools that edit the lines the user picks (Align, Trim/Extend, Offset:
 * `LineModifyTarget`; Split: `SplitTarget`), as `modify-contracts.ts` has those of the tools that
 * transform a selection. Types only: the design's targets are in `line-target.ts` and
 * `split-target.ts`, which re-export these names.
 */
import type { Point2 } from '../../geometry/vec2'
import type {
  ModifyApplied,
  ModifyPointer,
  ModifyTargetBase,
  ModifyWants,
} from './modify-contracts'
import type { OffsetSegment } from './offset-placement'
import type { OffsetOptions } from './tools/offset-options'

/** The tools with a first and a second pick. */
export type PairToolId = 'align' | 'trim'
/** The tools on this contract. */
export type LineToolId = PairToolId | 'offset'

/**
 * The switches of a pair tool that change what its picks mean. `single` (Trim only): the first
 * pick is only a boundary and never changes; the second pick is the element that is trimmed or
 * extended to it, picked on the part to keep. Absent or false: Trim/Extend to Corner. `multiple`
 * (with `single` only): the boundary is kept after each result, so every further pick is trimmed
 * or extended to it (Revit's Trim/Extend Multiple Elements); Escape drops the boundary.
 */
export interface PairOptions {
  single?: boolean
  multiple?: boolean
}

/** A pointer sample with the line, side or element the host found under the cursor. */
export interface LinePointer<K> extends ModifyPointer {
  /** The host's pick (absent: nothing under the cursor, or a point sample). */
  pick?: K
}

/** What a pick tool asks the host for next: a line for its first or second pick, or a point. */
export type LineWants = ModifyWants | { kind: 'line'; step: 'first' | 'second' }

/** What Offset acts on for a pick, with the segment whose side the cursor chooses. */
export interface OffsetLine<T> {
  line: T
  /** The picked segment; `curve` when it is curved (sketch curves). */
  segment: OffsetSegment
}

export interface LineModifyTarget<C, K, T, R, P> extends ModifyTargetBase<C> {
  /** Whether two picks name the same thing at the same place (a hover with nothing new). */
  samePick(a: K | null, b: K | null): boolean
  /**
   * Align, Trim: why a click on `pick` (undefined: on nothing) is not taken as the first pick
   * (`first` null) or as the second; null: taken. An empty string refuses without a message.
   */
  accepts(
    context: C,
    tool: PairToolId,
    first: K | null,
    pick: K | undefined,
    options?: PairOptions,
  ): string | null
  /** Align, Trim: the edit of a pair. Throws a refusal the target knows before the step. */
  pair(context: C, tool: PairToolId, first: K, second: K, options?: PairOptions): ModifyApplied<R>
  /**
   * Align, Trim: the dry run of the edit for a hovered second pick (the result the click would
   * commit), its refusal, or nothing. The host reads the refusal and the lines of the result from
   * it; the result itself is not drawn in place of what is there.
   */
  pairPreview(
    context: C,
    tool: PairToolId,
    first: K,
    second: K,
    options?: PairOptions,
  ): P | { error: string } | null
  /** Offset: what `pick` offsets, why it cannot, or null when there is nothing to offset. */
  offsetTarget(context: C, pick: K, options: OffsetOptions): OffsetLine<T> | string | null
  /** Offset: the edit of one placement. Throws a refusal the target knows before the step. */
  offset(context: C, line: T, distanceMm: number, side: 1 | -1, copy: boolean): ModifyApplied<R>
  /** Offset: what the canvas shows for that placement, or the error the step would give. */
  offsetPreview(
    context: C,
    line: T,
    distanceMm: number,
    side: 1 | -1,
    copy: boolean,
  ): P | { error: string }
}

/**
 * What Split acts on (module comment of `split-target.ts`): one point of the picked line, or the
 * piece between two.
 */
export interface SplitTarget<C, K, R, P> extends ModifyTargetBase<C> {
  /** Whether two picks name the same thing at the same place (a hover with nothing new). */
  samePick(a: K | null, b: K | null): boolean
  /**
   * Why a click on `pick` (undefined: on nothing) is not taken as the first pick (`first` null) or
   * as the second; null: taken. An empty string refuses without a message.
   */
  accepts(context: C, first: K | null, pick: K | undefined): string | null
  /** The picked point (a second pick on the first point splits there). */
  point(pick: K): Point2
  /**
   * Whether a piece can be cut out of the line of `pick`, asked where the mode's `policy.split.cut`
   * is `'open-chains-only'`. Where it cannot, the first click splits at once.
   */
  cuts(context: C, pick: K): boolean
  /** The edit of a split at one point. Throws a refusal the target knows before the step. */
  splitAt(context: C, at: K): ModifyApplied<R>
  /** The edit of a cut between two picks. Throws a refusal the target knows before the step. */
  cut(context: C, first: K, second: K): ModifyApplied<R>
  /** What the canvas shows for a cut from `first` to the hovered `second`, or nothing. */
  cutPreview(context: C, first: K, second: K): P | null
}
