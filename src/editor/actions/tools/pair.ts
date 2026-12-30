/**
 * Align (AL) and Trim/Extend (TR), written once for the design and for sketch sessions on the
 * `LineModifyTarget` contract (TU-MOD-4). Both are the same two-pick tool: a first pick (Align: the
 * line or side to align to; Trim: the first portion to keep), then a second pick that makes the
 * edit. Pure: the host finds what is under the cursor (`LinePointer.pick`), commits the target's
 * result and keeps the state.
 *
 * With the first pick made, the hovered second pick is stored for the preview (`policy.preview`),
 * Escape drops the first pick (`policy.escapeStepsBack`), and after a result the tool ends or, with
 * the host's Repeat switch on, stays armed for the next pair. What the picks may be, and the edit,
 * are the target's.
 *
 * Trim has a second switch, Single (`PairInput.options.single`): the first pick is then only a
 * boundary and the second is the element trimmed or extended to it. The tool hands it to the
 * target's `accepts`, `pair` and `pairPreview` and to its own prompt; Align never reads it. The
 * first pick means something else in each state of the switch, so the host that toggles it while a
 * first pick is held drops that pick: `pairRestart`.
 */
import type {
  LineModifyTarget,
  LinePointer,
  LineWants,
  PairOptions,
  PairToolId,
} from '../line-contracts'

export interface PairState<K> {
  tool: PairToolId
  /** The first pick, once made. */
  first: K | null
  /** The pick under the cursor after the first pick (the preview's second pick). */
  hover: K | null
}

export interface PairStep<K, R> {
  state: PairState<K>
  /** The target's commit (one command, or one session step). */
  commit?: R
  /** The pick the host selects now (the first pick, where the mode's policy says so). */
  select?: K
  done?: boolean
  /** A refusal, or the note after a commit. */
  error?: string
}

/** What the steps read: the target's context, the Repeat switch and Trim's Single switch. */
export interface PairInput<C> {
  context: C
  options: { repeat: boolean } & PairOptions
}

export const pairInitial = <K>(tool: PairToolId): PairState<K> => ({
  tool,
  first: null,
  hover: null,
})

/**
 * The state with the first pick and the hover dropped and the tool kept. For the host when Trim's
 * Single switch changes while a first pick is held (the pick was the part to keep, or the
 * boundary; it cannot be carried over). The same state object when there is nothing to drop.
 */
export const pairRestart = <K>(state: PairState<K>): PairState<K> =>
  state.first || state.hover ? { ...state, first: null, hover: null } : state

/** What the tool wants from the host's pointer now. */
export const pairWants = <K>(state: PairState<K>): LineWants => ({
  kind: 'line',
  step: state.first ? 'second' : 'first',
})

/** The tool holds unfinished input (the first pick). */
export const pairDrafting = <K>(state: PairState<K>): boolean => !!state.first

/** A pointer sample: a hover stores the pick for the preview, a click takes it. */
export function pairPoint<C, K, T, R, P>(
  target: LineModifyTarget<C, K, T, R, P>,
  state: PairState<K>,
  pointer: LinePointer<K>,
  input: PairInput<C>,
): PairStep<K, R> {
  const { tool, first } = state
  if (pointer.phase === 'move') {
    // The same state object when nothing changed, so a sample with nothing new does not render.
    const hover = target.policy.preview[tool] && first ? (pointer.pick ?? null) : null
    return { state: target.samePick(state.hover, hover) ? state : { ...state, hover } }
  }
  const refusal = target.accepts(input.context, tool, first, pointer.pick, input.options)
  if (refusal !== null) return refusal ? { state, error: refusal } : { state }
  const pick = pointer.pick as K
  if (!first)
    return {
      state: { ...state, first: pick, hover: null },
      ...(target.policy.pickSelects[tool] === 'none' ? {} : { select: pick }),
    }
  try {
    const applied = target.pair(input.context, tool, first, pick, input.options)
    const note = applied.note ? { error: applied.note } : {}
    // Align with Multi, or Trim's Single with Multi: the target/boundary stays for the next
    // element, whatever Repeat says.
    if ((tool === 'align' || input.options.single) && input.options.multiple)
      return { state: { ...state, hover: null }, commit: applied.commit, ...note }
    // Repeat on: the picks clear and the tool stays armed for the next pair.
    return input.options.repeat
      ? { state: { ...state, first: null, hover: null }, commit: applied.commit, ...note }
      : { state, commit: applied.commit, done: true, ...note }
  } catch (error) {
    const message = target.refusalOf(error)
    if (message === null) throw error
    return { state, error: message }
  }
}

/**
 * Escape: with the first pick made it drops that pick and keeps the tool, with none the tool ends.
 * Null for every other key, and for Escape where the mode's policy leaves it to the host.
 */
export function pairKey<C, K, T, R, P>(
  target: LineModifyTarget<C, K, T, R, P>,
  state: PairState<K>,
  key: string,
): PairStep<K, R> | null {
  if (key !== 'escape' || !target.policy.escapeStepsBack[state.tool]) return null
  return state.first ? { state: { ...state, first: null, hover: null } } : { state, done: true }
}

/**
 * The dry run for the hovered second pick: the target's result, its refusal, or nothing. The host
 * shows the refusal and draws the lines of the result; it does not draw the result in place of
 * what is there.
 */
export function pairPreview<C, K, T, R, P>(
  target: LineModifyTarget<C, K, T, R, P>,
  state: PairState<K>,
  input: PairInput<C>,
): P | { error: string } | null {
  const { tool, first, hover } = state
  if (!target.policy.preview[tool] || !first || !hover) return null
  return target.pairPreview(input.context, tool, first, hover, input.options)
}

/**
 * The prompt for the current step, from the target's texts. Trim with `options.single` asks for
 * the boundary, then for the element to trim or extend (`prompts.boundary`, `prompts.element`).
 */
export function pairPrompt<C, K, T, R, P>(
  target: LineModifyTarget<C, K, T, R, P>,
  state: PairState<K>,
  options: PairOptions = {},
): string {
  const prompts = target.texts(state.tool).prompts
  if (state.tool === 'trim' && options.single)
    return state.first ? prompts.element : prompts.boundary
  return state.first ? prompts.second : prompts.first
}
