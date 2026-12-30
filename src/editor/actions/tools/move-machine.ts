/**
 * Move (MV), Copy (CO) and Array (AR), written once for the design and for sketch sessions on a
 * `MoveTarget` (TU-MOD-2). Pure: the host snaps every point (`ModifyPointer`, with the point after
 * its angle attraction as `directed`), holds the typed distance and angle and Array's options in
 * the state it passes, commits the target's result and keeps the state. The hosts are
 * `src/app/tools/move.ts` and `copy.ts` (the design) and `src/editor/sketch/modify-tools/move.ts`
 * (a session).
 *
 * Steps: select (skipped when the selection is eligible; Enter confirms) → the base point → the
 * destination. Move and Array end after one placement; Copy with Multiple places again until
 * Escape, from the same base (From Original) or from the destination just placed (From Last copy:
 * the host makes the copies the members of the next placement). Escape steps back destination → base
 * → selection → end; a tool started on an eligible selection (`preselected`) ends from the base
 * step instead of asking for a selection. What differs per mode is read
 * from the target's policy: whether the start checks the selection (`beginChecksSelection`), the
 * zero move (`ZERO_DISTANCE_MM`, `onZeroMove`), the destination of held values (`typedLengthFrom`,
 * `typedMoveChecks`) and whether they stay held through a step back
 * (`heldValuesSurviveStepBack`).
 */
import { ZERO_DISTANCE_MM } from '../../../config/tolerances'
import { length, sub, type Point2 } from '../../../geometry/vec2'
import type { ModifyPointer, ModifyWants } from '../modify-contracts'
import type { MoveEdit, MoveTarget, MoveToolId } from '../modify-contracts'
import { arrayDisplacements, type ArrayOptions } from './array'
import { DEFAULT_COPY_OPTIONS, type CopyOptions } from './copy-options'
import {
  typedDestination,
  verticalDestination,
  type MoveAxis,
  type MoveTyped,
} from './move-destination'

export type MoveStepId = 'select' | 'base' | 'destination'

export interface MoveMachineState<M> {
  tool: MoveToolId
  phase: MoveStepId
  /** The members a placement acts on (null while selecting). */
  members: M | null
  base: Point2 | null
  /** The last sample of the destination step, as the host snapped it. */
  pointer: ModifyPointer | null
  /** The held distance and angle. */
  typed: MoveTyped
  /**
   * The `Z` toggle: `'z'` places straight up or down from the base point in the vertical frame
   * (`verticalDestination`; the held distance is the height, its sign may give the direction).
   * Absent: `'xy'`.
   */
  axis?: MoveAxis
  /** Array: the count and Spacing or Fit. */
  array: ArrayOptions
  /** Copy: placements so far (Escape after one ends the tool). */
  placed: number
  /** Copy: From and Multiple. */
  copy: CopyOptions
  /**
   * The tool started on an eligible selection, so its selection step was skipped: Escape from the
   * first point step ends the tool, keeping the selection, instead of asking for a selection.
   */
  preselected?: boolean
}

export interface MoveMachineStep<M, R> {
  state: MoveMachineState<M>
  /** The target's commit of one placement (one command, or one session step). */
  commit?: R
  done?: boolean
  /** A refusal, or the note after a confirmed selection ("1 locked item skipped"). */
  error?: string
}

/** What the canvas shows for the destination: the point, and the target's preview or its error. */
export interface MoveMachinePreview<P> {
  point: Point2
  result: P | null
  error: string
}

/** What the steps read: the target's context (with the live selection). */
export interface MoveInput<C> {
  context: C
}

/** Nothing held: one object, so a state without held values never looks changed. */
export const NO_MOVE_TYPED: MoveTyped = Object.freeze({})

/** The idle state: with members the selection step is skipped. */
export const moveInitial = <M>(
  tool: MoveToolId,
  members: M | null,
  array: ArrayOptions,
  copy: CopyOptions = DEFAULT_COPY_OPTIONS,
): MoveMachineState<M> => ({
  tool,
  phase: members ? 'base' : 'select',
  members,
  base: null,
  pointer: null,
  typed: NO_MOVE_TYPED,
  array,
  placed: 0,
  copy,
  ...(members ? { preselected: true } : {}),
})

/** What the tool wants from the host's pointer now. */
export function moveWants<M>(state: MoveMachineState<M>): ModifyWants {
  if (state.phase === 'select') return { kind: 'none' }
  return { kind: 'point', from: state.phase === 'destination' ? state.base : null }
}

/** The tool holds unfinished input (a placed base point). */
export const moveDrafting = <M>(state: MoveMachineState<M>): boolean =>
  state.phase === 'destination'

const said = (error: string | undefined) => (error ? { error } : {})

/**
 * Confirms the selection (begin, Enter in the selection step); `preselected`: at the start, on the
 * selection the tool started with.
 */
function confirm<C, M, R, P>(
  target: MoveTarget<C, M, R, P>,
  state: MoveMachineState<M>,
  input: MoveInput<C>,
  preselected = false,
): MoveMachineStep<M, R> {
  const result = target.members(input.context, state.tool)
  if ('refusal' in result) return { state, ...said(result.refusal) }
  return {
    state: {
      ...state,
      phase: 'base',
      members: result.members,
      base: null,
      pointer: null,
      ...(preselected ? { preselected: true } : {}),
    },
    ...said(result.note),
  }
}

/**
 * Starts the tool on the current selection (`hasSelection`: anything is selected): checked where
 * the mode says so (`beginChecksSelection`), else taken as it is.
 */
export function moveBegin<C, M, R, P>(
  target: MoveTarget<C, M, R, P>,
  tool: MoveToolId,
  input: MoveInput<C>,
  hasSelection: boolean,
  array: ArrayOptions,
  copy: CopyOptions = DEFAULT_COPY_OPTIONS,
): MoveMachineStep<M, R> {
  const state = moveInitial<M>(tool, null, array, copy)
  if (!hasSelection) return { state }
  if (!target.policy.beginChecksSelection)
    return { state: moveInitial(tool, target.selected(input.context), array, copy) }
  return confirm(target, state, input, true)
}

/**
 * The destination the state describes now (the last sample refined by the held values); null
 * without a base point or a sample. Throws the refusal of a held value.
 */
export function moveDestinationOf<C, M, R, P>(
  target: MoveTarget<C, M, R, P>,
  state: MoveMachineState<M>,
): Point2 | null {
  if (!state.base || !state.pointer) return null
  const { point, directed = point } = state.pointer
  if (state.axis === 'z') return verticalDestination(state.base, point, state.typed)
  return typedDestination(state.base, point, directed, state.typed, target.policy)
}

/** The displacements one destination places: the picked one, or one per copy of an Array row. */
export function moveDisplacements(tool: MoveToolId, delta: Point2, array: ArrayOptions): Point2[] {
  return tool === 'array' ? arrayDisplacements(delta, array) : [{ ...delta }]
}

/** The placement at `point`: the picked displacement and those of its results. May throw. */
function editAt<M>(state: MoveMachineState<M>, point: Point2): MoveEdit {
  const delta = sub(point, state.base!)
  return {
    tool: state.tool,
    delta,
    displacements: moveDisplacements(state.tool, delta, state.array),
    ...(state.tool === 'array' ? { array: state.array } : {}),
  }
}

/** Places at the current destination; a zero move ends or is refused as the mode says. */
function commit<C, M, R, P>(
  target: MoveTarget<C, M, R, P>,
  state: MoveMachineState<M>,
  input: MoveInput<C>,
): MoveMachineStep<M, R> {
  if (!state.members) return { state }
  const policy = target.policy
  let edit: MoveEdit
  let point: Point2
  try {
    const destination = moveDestinationOf(target, state)
    if (!destination) return { state }
    point = destination
    if (length(sub(point, state.base!)) <= ZERO_DISTANCE_MM)
      return policy.onZeroMove[state.tool] === 'message'
        ? { state, ...said(target.texts(state.tool).refusals.zeroDistance) }
        : { state, done: true }
    edit = editAt(state, point)
  } catch (error) {
    return { state, error: (error as Error).message }
  }
  try {
    const applied = target.apply(input.context, state.members, edit)
    if (state.tool !== 'copy')
      return { state, commit: applied.commit, done: true, ...said(applied.note) }
    // Copy with Multiple repeats, with nothing held, until Escape: from the same base point, or
    // with From Last copy from the destination just placed (the copies are the next members).
    const placed = state.placed + 1
    if (!state.copy.multiple)
      return {
        state: { ...state, placed },
        commit: applied.commit,
        done: true,
        ...said(applied.note),
      }
    const chained = state.copy.from === 'last'
    return {
      state: {
        ...state,
        placed,
        typed: NO_MOVE_TYPED,
        ...(chained ? { base: { ...point }, pointer: null } : {}),
      },
      commit: applied.commit,
      ...said(applied.note),
    }
  } catch (error) {
    const refusal = target.refusalOf(error)
    if (refusal === null) throw error
    return { state, error: refusal }
  }
}

/** A pointer sample (snapped by the host as `moveWants` asked). */
export function movePoint<C, M, R, P>(
  target: MoveTarget<C, M, R, P>,
  state: MoveMachineState<M>,
  pointer: ModifyPointer,
  input: MoveInput<C>,
): MoveMachineStep<M, R> {
  if (state.phase === 'select' || !state.members) return { state }
  const click = pointer.phase === 'click'
  if (state.phase === 'base') {
    if (!click) return { state }
    return {
      state: {
        ...state,
        phase: 'destination',
        base: { ...pointer.point },
        pointer: null,
        typed: target.policy.heldValuesSurviveStepBack ? state.typed : NO_MOVE_TYPED,
      },
    }
  }
  const next = { ...state, pointer }
  return click ? commit(target, next, input) : { state: next }
}

/** Enter and Escape; null for every other key and where a key does nothing. */
export function moveKey<C, M, R, P>(
  target: MoveTarget<C, M, R, P>,
  state: MoveMachineState<M>,
  key: 'enter' | 'escape' | string,
  input: MoveInput<C>,
): MoveMachineStep<M, R> | null {
  if (key === 'enter') {
    if (state.phase === 'select') return confirm(target, state, input)
    return state.phase === 'destination' ? commit(target, state, input) : null
  }
  if (key !== 'escape') return null
  if (state.phase === 'select') return { state, done: true }
  // Copy: after a placement Escape ends the tool; before one it backs out like Move.
  if (state.phase === 'destination' && state.tool === 'copy' && state.placed > 0)
    return { state, done: true }
  const typed = target.policy.heldValuesSurviveStepBack ? state.typed : NO_MOVE_TYPED
  return state.phase === 'destination'
    ? { state: { ...state, phase: 'base', base: null, pointer: null, typed } }
    : state.preselected
      ? { state, done: true }
      : { state: { ...state, phase: 'select', pointer: null, typed } }
}

/** The preview of the placement the next click would make, or null outside the destination step. */
export function movePreview<C, M, R, P>(
  target: MoveTarget<C, M, R, P>,
  state: MoveMachineState<M>,
  input: MoveInput<C>,
): MoveMachinePreview<P> | null {
  if (state.phase !== 'destination' || !state.base || !state.pointer || !state.members) return null
  let point: Point2
  try {
    point = moveDestinationOf(target, state)!
  } catch (error) {
    return { point: state.pointer.point, result: null, error: (error as Error).message }
  }
  let edit: MoveEdit
  try {
    edit = editAt(state, point)
  } catch {
    // A row that cannot be laid out (a bad count) shows nothing; the click says why.
    return { point, result: null, error: '' }
  }
  const result = target.preview(input.context, state.members, edit)
  if (result && !Array.isArray(result) && 'error' in (result as object))
    return { point, result: null, error: (result as { error: string }).error }
  return { point, result: result as P | null, error: '' }
}

/** The prompt for the current step, from the target's texts. */
export function movePrompt<C, M, R, P>(
  target: MoveTarget<C, M, R, P>,
  state: Pick<MoveMachineState<M>, 'tool' | 'phase' | 'placed'> & {
    copy?: Pick<CopyOptions, 'from'>
  },
): string {
  const prompts = target.texts(state.tool).prompts
  if (state.phase === 'destination' && state.placed > 0) {
    const next = state.copy?.from === 'last' ? (prompts.nextFromLast ?? prompts.next) : prompts.next
    if (next) return next
  }
  return prompts[state.phase]
}
