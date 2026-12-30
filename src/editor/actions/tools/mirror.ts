/**
 * Mirror (MM: pick axis, DM: draw axis; one tool, the axis a mode switched while it runs,
 * `mirrorSetAxis`), written once for the design and for sketch sessions on the `ModifyTarget`
 * contract (TU-MOD-1). Pure: the host snaps every point (`ModifyPointer`), commits the target's
 * result and keeps the state.
 *
 * Steps: select (skipped when the selection is eligible; Enter confirms) → the axis (pick: a line,
 * edge or face; draw: two points) → the mirror, after which the tool ends with the result selected.
 * The Copy switch (`copy`, on by default and remembered by the host) keeps the originals. Escape
 * steps back: second point → axis → selection → end, keeping the selection; a tool started on an
 * eligible selection (`preselected`) ends from the axis step.
 */
import { ZERO_DISTANCE_MM } from '../../../config/tolerances'
import { distance, type Point2 } from '../../../geometry/vec2'
import type { ModifyOptions, ModifyPointer, ModifyTarget, ModifyWants } from '../modify-contracts'
import { mirrorAcross, type Transform2D } from '../transform'

export type MirrorAxis = 'pick' | 'draw'
export type MirrorPhase = 'select' | 'axis' | 'second'

export interface MirrorState<M> {
  axis: MirrorAxis
  phase: MirrorPhase
  /** The confirmed members (null while selecting). */
  members: M | null
  /** Draw axis: the first point, once placed. */
  first: Point2 | null
  /** The last pointer sample (snapped by the host). */
  hover: ModifyPointer | null
  /**
   * The tool started on an eligible selection, so its selection step was skipped: Escape from the
   * first point step (the axis) ends the tool, keeping the selection, instead of asking for a selection.
   */
  preselected?: boolean
}

export interface MirrorStep<M, R> {
  state: MirrorState<M>
  /** The target's commit (one command, or one session step); the tool then ends. */
  commit?: R
  done?: boolean
  /** A refusal, or the note after a commit ("1 item placed without mirroring"). */
  error?: string
}

/** What the canvas shows: the axis and the target's preview (or the error a click would give). */
export interface MirrorPreview<P> {
  axis: [Point2, Point2]
  transform: Transform2D
  result: P | null
  error: string
}

/** What the steps read: the target's context (with the live selection) and the tool switches. */
export interface MirrorInput<C> {
  context: C
  options: ModifyOptions
}

/** The idle state: with members the selection step is skipped. */
export const mirrorInitial = <M>(axis: MirrorAxis, members: M | null): MirrorState<M> => ({
  axis,
  phase: members ? 'axis' : 'select',
  members,
  first: null,
  hover: null,
  ...(members ? { preselected: true } : {}),
})

/** The reflection across the line through `a` and `b`. */
export const mirrorAxisTransform = (a: Point2, b: Point2): Transform2D =>
  mirrorAcross(a, Math.atan2(b.y - a.y, b.x - a.x))

/** What the tool wants from the host's pointer now. */
export function mirrorWants<M>(state: MirrorState<M>): ModifyWants {
  if (state.phase === 'select') return { kind: 'none' }
  if (state.phase === 'second') return { kind: 'point', from: state.first }
  return state.axis === 'pick' ? { kind: 'edge' } : { kind: 'point', from: null }
}

/** The tool holds unfinished input (the first axis point). */
export const mirrorDrafting = <M>(state: MirrorState<M>): boolean => state.phase === 'second'

/** The axis the state describes now (null: none yet, or too short). */
function axisOf<M>(state: MirrorState<M>): [Point2, Point2] | null {
  const hover = state.hover
  if (!hover) return null
  let axis: [Point2, Point2] | null = null
  // A curved segment is no axis (its ends are a chord's): `mirrorPoint` says why.
  if (state.phase === 'axis' && state.axis === 'pick' && hover.edge && !hover.edge.curve)
    axis = [hover.edge.start, hover.edge.end]
  if (state.phase === 'second' && state.first) axis = [state.first, hover.point]
  if (!axis || distance(axis[0], axis[1]) <= ZERO_DISTANCE_MM) return null
  return axis
}

/** The axis the state describes now (null: none yet, or too short); the instant drag's transform. */
export { axisOf as mirrorAxisOf }

/**
 * Confirms the selection (begin, Enter in the selection step); `preselected`: at the start, on the
 * selection the tool started with.
 */
function confirm<C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  state: MirrorState<M>,
  input: MirrorInput<C>,
  preselected = false,
): MirrorStep<M, R> {
  const result = target.members(input.context, 'mirror')
  if ('refusal' in result) return { state: { ...state, phase: 'select' }, error: result.refusal }
  return {
    state: {
      ...state,
      phase: 'axis',
      members: result.members,
      first: null,
      ...(preselected ? { preselected: true } : {}),
    },
    ...(result.note ? { error: result.note } : {}),
  }
}

/** Starts the tool on the current selection (`hasSelection`: anything is selected). */
export function mirrorBegin<C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  axis: MirrorAxis,
  input: MirrorInput<C>,
  hasSelection: boolean,
): MirrorStep<M, R> {
  const idle = mirrorInitial<M>(axis, null)
  return hasSelection ? confirm(target, idle, input, true) : { state: idle }
}

/** The mirror across `axis`: the target's edit, and the end of the tool. */
function commit<C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  state: MirrorState<M>,
  axis: [Point2, Point2],
  input: MirrorInput<C>,
): MirrorStep<M, R> {
  try {
    const applied = target.apply(
      input.context,
      state.members!,
      mirrorAxisTransform(axis[0], axis[1]),
      input.options,
    )
    return {
      state,
      commit: applied.commit,
      done: true,
      ...(applied.note ? { error: applied.note } : {}),
    }
  } catch (error) {
    const refusal = target.refusalOf(error)
    if (refusal === null) throw error
    return { state, error: refusal }
  }
}

/** A pointer sample (snapped by the host as `mirrorWants` asked). */
export function mirrorPoint<C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  state: MirrorState<M>,
  pointer: ModifyPointer,
  input: MirrorInput<C>,
): MirrorStep<M, R> {
  if (state.phase === 'select' || !state.members) return { state }
  const next: MirrorState<M> = { ...state, hover: pointer }
  if (pointer.phase === 'move') return { state: next }
  const refusals = target.texts('mirror').refusals
  if (state.phase === 'axis' && state.axis === 'draw')
    return { state: { ...next, phase: 'second', first: { ...pointer.point } } }
  const axis = axisOf(next)
  if (!axis)
    return {
      state: next,
      error:
        state.phase === 'second'
          ? refusals.zeroAxis
          : pointer.edge?.curve
            ? refusals.curveAxis
            : refusals.pickAxis,
    }
  return commit(target, next, axis, input)
}

/** Enter and Escape; null for every other key (the host's shortcuts apply). */
export function mirrorKey<C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  state: MirrorState<M>,
  key: 'enter' | 'escape' | string,
  input: MirrorInput<C>,
): MirrorStep<M, R> | null {
  if (key === 'enter') return state.phase === 'select' ? confirm(target, state, input) : { state }
  if (key !== 'escape') return null
  if (state.phase === 'second') return { state: { ...state, phase: 'axis', first: null } }
  if (state.phase === 'axis' && !state.preselected)
    return { state: { ...state, phase: 'select', members: null, first: null, hover: null } }
  return { state, done: true }
}

/** The preview of the current axis, or null while there is none. */
export function mirrorPreview<C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  state: MirrorState<M>,
  input: MirrorInput<C>,
): MirrorPreview<P> | null {
  if (!state.members) return null
  const axis = axisOf(state)
  if (!axis) return null
  const transform = mirrorAxisTransform(axis[0], axis[1])
  const result = target.preview(input.context, state.members, transform, input.options)
  if (!Array.isArray(result) && 'error' in (result as object))
    return { axis, transform, result: null, error: (result as { error: string }).error }
  return { axis, transform, result: result as P, error: '' }
}

/**
 * The axis mode switched while the tool runs (the bar's Pick/Draw, keys K and D): the members
 * stay, the drawn axis's first point is dropped, so the step is the new mode's first axis pick.
 */
export function mirrorSetAxis<M>(state: MirrorState<M>, axis: MirrorAxis): MirrorState<M> {
  if (state.axis === axis) return state
  return {
    ...state,
    axis,
    phase: state.phase === 'second' ? 'axis' : state.phase,
    first: null,
    hover: null,
  }
}

/**
 * The host could not commit the step (a design command refused afterwards): back to the axis step
 * (the drawn axis's first point is dropped), so the user picks again.
 */
export const mirrorRefused = <M>(state: MirrorState<M>): MirrorState<M> => ({
  ...state,
  phase: state.members ? 'axis' : 'select',
  first: null,
})

/** The prompt for the current step, from the target's texts. */
export function mirrorPrompt<C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  state: MirrorState<M>,
): string {
  const prompts = target.texts('mirror').prompts
  if (state.phase === 'select') return prompts.select
  if (state.phase === 'second') return prompts.second
  return state.axis === 'pick' ? prompts.pick : prompts.first
}
