/**
 * Split (SP), written once for the design and for sketch sessions on the `SplitTarget` contract
 * (TU-MOD-5). Pure: the host finds the line under the cursor (`LinePointer.pick`), commits the
 * target's result and keeps the state.
 *
 * A click picks a point on a line. Where a piece can be cut out of that line (`policy.split.cut`,
 * and for `'open-chains-only'` the target's answer) the point is held: Enter, or a second click on
 * the same point, splits there, and a second click elsewhere on the same line cuts out the piece
 * between. Where no cut is possible the first click splits at once. One edit, then the tool ends.
 * Escape drops the held point and keeps the tool; without one it ends the tool.
 */
import { SPLIT_SAME_POINT_MM } from '../../../config/editor-policy'
import { distance } from '../../../geometry/vec2'
import type { LinePointer, LineWants, SplitTarget } from '../line-contracts'

export interface SplitToolState<K> {
  /** The first point on the line, once picked. */
  first: K | null
  /** The pick under the cursor after the first point (the preview's second pick). */
  hover: K | null
}

export interface SplitToolStep<K, R> {
  state: SplitToolState<K>
  /** The target's commit (one command, or one session step); the tool then ends. */
  commit?: R
  /** The first pick, just made: the host selects it where its mode selects elements. */
  select?: K
  done?: boolean
  /** A refusal, or the note after a commit. */
  error?: string
}

export const splitInitial = <K>(): SplitToolState<K> => ({ first: null, hover: null })

/** What the tool wants from the host's pointer now. */
export const splitWants = <K>(state: SplitToolState<K>): LineWants => ({
  kind: 'line',
  step: state.first ? 'second' : 'first',
})

/** The tool holds unfinished input (the first point). */
export const splitDrafting = <K>(state: SplitToolState<K>): boolean => !!state.first

/** Whether a second pick can cut a piece out of the line of `pick`. */
function cuts<C, K, R, P>(target: SplitTarget<C, K, R, P>, context: C, pick: K): boolean {
  const cut = target.policy.split.cut
  return cut === 'open-chains-only' ? target.cuts(context, pick) : cut
}

/** One edit of the target as the tool's last step, or its refusal with the state kept. */
function commit<C, K, R, P>(
  target: SplitTarget<C, K, R, P>,
  state: SplitToolState<K>,
  edit: () => { commit: R; note: string },
): SplitToolStep<K, R> {
  try {
    const applied = edit()
    return {
      state,
      commit: applied.commit,
      done: true,
      ...(applied.note ? { error: applied.note } : {}),
    }
  } catch (error) {
    const message = target.refusalOf(error)
    if (message === null) throw error
    return { state, error: message }
  }
}

/** Split in two at `at` (where the mode splits at a point at all). */
function splitHere<C, K, R, P>(
  target: SplitTarget<C, K, R, P>,
  state: SplitToolState<K>,
  at: K,
  context: C,
): SplitToolStep<K, R> {
  if (!target.policy.split.atPoint) return { state }
  return commit(target, state, () => target.splitAt(context, at))
}

/**
 * A pointer sample: a hover with the first point made stores the pick for the preview, a click
 * takes it. `toleranceMm` is the host's pick tolerance (a second click within it, or within
 * `SPLIT_SAME_POINT_MM`, of the first point splits there).
 */
export function splitPoint<C, K, R, P>(
  target: SplitTarget<C, K, R, P>,
  state: SplitToolState<K>,
  pointer: LinePointer<K>,
  context: C,
  toleranceMm = 0,
): SplitToolStep<K, R> {
  const { first } = state
  if (pointer.phase === 'move') {
    // The same state object when nothing changed, so a sample with nothing new does not render.
    const hover = first ? (pointer.pick ?? null) : null
    return { state: target.samePick(state.hover, hover) ? state : { ...state, hover } }
  }
  const refusal = target.accepts(context, first, pointer.pick)
  if (refusal !== null) return refusal ? { state, error: refusal } : { state }
  const pick = pointer.pick as K
  if (!first) {
    // No cut possible on this line: the click splits at once.
    if (!cuts(target, context, pick)) return splitHere(target, state, pick, context)
    return { state: { first: pick, hover: null }, select: pick }
  }
  // A second pick on the first point is Enter.
  if (
    distance(target.point(first), target.point(pick)) <= Math.max(toleranceMm, SPLIT_SAME_POINT_MM)
  )
    return splitHere(target, state, first, context)
  return commit(target, state, () => target.cut(context, first, pick))
}

/**
 * Enter with the first point made splits there; Escape drops the first point and keeps the tool,
 * and without one ends the tool. Null for every other key, and for Enter without a first point
 * (the host's shortcuts apply).
 */
export function splitKey<C, K, R, P>(
  target: SplitTarget<C, K, R, P>,
  state: SplitToolState<K>,
  key: string,
  context: C,
): SplitToolStep<K, R> | null {
  if (key === 'enter') return state.first ? splitHere(target, state, state.first, context) : null
  if (key === 'escape')
    return state.first ? { state: { first: null, hover: null } } : { state, done: true }
  return null
}

/** Cancel ends the tool. */
export const splitCancel = <K, R>(state: SplitToolState<K>): SplitToolStep<K, R> => ({
  state,
  done: true,
})

/** The preview of a cut to the hovered second pick: the target's, or nothing. */
export function splitCutPreview<C, K, R, P>(
  target: SplitTarget<C, K, R, P>,
  state: SplitToolState<K>,
  context: C,
): P | null {
  const { first, hover } = state
  if (!first || !hover) return null
  return target.cutPreview(context, first, hover)
}

/** The prompt for the current step, from the target's texts. */
export function splitPrompt<C, K, R, P>(
  target: SplitTarget<C, K, R, P>,
  state: SplitToolState<K>,
): string {
  const prompts = target.texts('split').prompts
  return state.first ? prompts.second : prompts.first
}
