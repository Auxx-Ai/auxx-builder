/**
 * Scale (RE), written once for the design and for sketch sessions on the `ModifyTarget` contract,
 * as Rotate is (`./rotate-machine.ts`). Pure: the host snaps every point (`ModifyPointer`), commits
 * the target's result and keeps the state.
 *
 * Steps: select (skipped when the selection is eligible; Enter confirms) → the origin → the
 * reference length (optional: a held factor scales without one) → the factor, after which the tool
 * ends. Escape steps back factor → reference → origin → selection → end. The live factor is the
 * ratio of two distances from the origin, pointer over reference; the pointer's direction is
 * ignored (owner decision 3). What differs per mode is read from the target's policy: what a factor
 * of 1 does (`onZeroMove.scale`), how short a reference may be (`ZERO_DISTANCE_MM`, every mode), what a
 * click does while a factor is held (`scaleHeldFactorClick`) and whether Escape keeps the selection
 * (`scaleEscapeKeepsSelection`).
 */
import { ZERO_DISTANCE_MM } from '../../../config/tolerances'
import { distance, type Point2 } from '../../../geometry/vec2'
import type { ModifyOptions, ModifyPointer, ModifyTarget, ModifyWants } from '../modify-contracts'
import { IDENTITY_TRANSFORM, scaleAbout, type Transform2D } from '../transform'

export type ScalePhase = 'select' | 'origin' | 'reference' | 'factor'

export interface ScaleMachineState<M> {
  phase: ScalePhase
  /** The confirmed members the commit scales (null while selecting). */
  members: M | null
  origin: Point2 | null
  /** The reference point, once set by the first click; its distance from the origin is the reference length. */
  reference: Point2 | null
  /** The last pointer of the factor step (the end of the factor line), or null without one. */
  pointer: Point2 | null
  /** The held factor (a badge); replaces the pointer factor while set. */
  typedFactor: number | null
  /**
   * The tool started on an eligible selection, so its selection step was skipped: Escape from the
   * first point step (the origin) ends the tool, keeping the selection, instead of asking for a selection.
   */
  preselected?: boolean
}

/**
 * The end of the solid factor line: where a held factor puts the reference point, or null while
 * either is missing; otherwise the factor step's last pointer.
 */
export function scaleFactorEnd(
  state: Pick<ScaleMachineState<unknown>, 'origin' | 'reference' | 'pointer' | 'typedFactor'>,
): Point2 | null {
  const { origin, reference, typedFactor } = state
  if (typedFactor === null) return state.pointer
  return origin && reference
    ? {
        x: origin.x + typedFactor * (reference.x - origin.x),
        y: origin.y + typedFactor * (reference.y - origin.y),
      }
    : null
}

export interface ScaleStep<M, R> {
  state: ScaleMachineState<M>
  /** The target's commit (one command, or one session step); the tool then ends. */
  commit?: R
  /** The scale of `commit`. */
  scale?: { factor: number; transform: Transform2D }
  done?: boolean
  /** A refusal, or the note after a confirmed selection ("1 locked item skipped"). */
  error?: string
  /**
   * On Escape back into the selection step and out of the tool: whether the selection stays
   * (`scaleEscapeKeepsSelection`).
   */
  keepSelection?: boolean
}

/**
 * What the canvas shows: the origin marker, the reference line (origin → `reference`), the factor
 * line (origin → `pointer`), the factor for the badge, and the target's preview (or the error a
 * click would give).
 */
export interface ScaleMachinePreview<P> {
  origin: Point2
  reference: Point2 | null
  pointer: Point2 | null
  /** 1 while there is no scale (no factor yet, a factor of 1, or one that cannot be used). */
  factor: number
  /** The scale about the origin; the identity while there is none. */
  transform: Transform2D
  result: P | null
  error?: string
}

/** What the steps read: the target's context (with the live selection) and the tool switches. */
export interface ScaleInput<C> {
  context: C
  options: ModifyOptions
}

/** A factor this close to 1 or closer is a factor of 1. */
const SCALE_UNIT_FACTOR_TOLERANCE = 1e-9

/** A factor a scale can use: finite and above zero. */
const usable = (factor: number): boolean => Number.isFinite(factor) && factor > 0

const isUnit = (factor: number): boolean => Math.abs(factor - 1) <= SCALE_UNIT_FACTOR_TOLERANCE

const idle = <M>(
  phase: ScalePhase,
  members: M | null,
  preselected = false,
): ScaleMachineState<M> => ({
  phase,
  members,
  ...(preselected ? { preselected: true } : {}),
  origin: null,
  reference: null,
  pointer: null,
  typedFactor: null,
})

/** The idle state: with members the selection step is skipped. */
export const scaleInitial = <M>(members: M | null): ScaleMachineState<M> =>
  idle(members ? 'origin' : 'select', members, !!members)

export { parseScaleFactor } from '../../../units/scale-factor'

/**
 * A factor as the badge's text, without trailing zeros: three decimals from 1 up, three significant
 * digits below (`1.5`, `1.333`, `0.0125`).
 */
export const formatScaleFactor = (factor: number): string =>
  `${Number(factor >= 1 ? factor.toFixed(3) : factor.toPrecision(3))}`

/**
 * The factor the state describes now: the held factor, else the pointer's distance from the origin
 * over the reference length in the factor step; null while there is neither. Not checked: 0 for a
 * pointer on the origin, and whatever is held (`commit` refuses what cannot be used).
 */
export function scaleFactor<M>(state: ScaleMachineState<M>): number | null {
  if (state.typedFactor !== null) return state.typedFactor
  if (state.phase !== 'factor' || !state.origin || !state.reference || !state.pointer) return null
  return distance(state.origin, state.pointer) / distance(state.origin, state.reference)
}

/** What the tool wants from the host's pointer now. */
export function scaleWants<M>(state: ScaleMachineState<M>): ModifyWants {
  if (state.phase === 'select') return { kind: 'none' }
  if (state.phase === 'origin' || !state.origin) return { kind: 'point', from: null }
  return { kind: 'point', from: state.origin }
}

/** The tool holds unfinished input (a placed origin). */
export const scaleDrafting = <M>(state: ScaleMachineState<M>): boolean =>
  state.phase === 'reference' || state.phase === 'factor'

/** Whether a click commits now: the factor step, or the reference step with a held factor where the mode says so. */
export const scaleClickCommits = <C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  state: ScaleMachineState<M>,
): boolean =>
  state.phase === 'factor' ||
  (state.phase === 'reference' &&
    state.typedFactor !== null &&
    target.policy.scaleHeldFactorClick === 'commits')

/** Confirms the selection (begin, Enter in the selection step). */
function confirm<C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  state: ScaleMachineState<M>,
  input: ScaleInput<C>,
  preselected = false,
): ScaleStep<M, R> {
  const result = target.members(input.context, 'scale')
  if ('refusal' in result) return { state, error: result.refusal }
  return {
    state: idle('origin', result.members, preselected),
    ...(result.note ? { error: result.note } : {}),
  }
}

/** Starts the tool on the current selection (`hasSelection`: anything is selected). */
export function scaleBegin<C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  input: ScaleInput<C>,
  hasSelection: boolean,
): ScaleStep<M, R> {
  const state = idle<M>('select', null)
  return hasSelection ? confirm(target, state, input, true) : { state }
}

/** Commits the current scale; a factor of 1 ends or is refused as the mode says. */
function commit<C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  state: ScaleMachineState<M>,
  input: ScaleInput<C>,
): ScaleStep<M, R> {
  if (!state.origin || !state.members) return { state }
  const factor = scaleFactor(state)
  if (factor === null) return { state }
  const texts = target.texts('scale')
  if (!usable(factor)) return { state, error: texts.refusals.invalidFactor }
  if (isUnit(factor))
    return target.policy.onZeroMove.scale === 'message'
      ? { state, error: texts.refusals.unitFactor }
      : { state, done: true }
  const transform = scaleAbout(state.origin, factor)
  try {
    const applied = target.apply(input.context, state.members, transform, input.options)
    return {
      state,
      commit: applied.commit,
      scale: { factor, transform },
      done: true,
      ...(applied.note ? { error: applied.note } : {}),
    }
  } catch (error) {
    const refusal = target.refusalOf(error)
    if (refusal === null) throw error
    return { state, error: refusal }
  }
}

/** A pointer sample (snapped by the host as `scaleWants` asked). */
export function scalePoint<C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  state: ScaleMachineState<M>,
  pointer: ModifyPointer,
  input: ScaleInput<C>,
): ScaleStep<M, R> {
  if (state.phase === 'select' || !state.members) return { state }
  const click = pointer.phase === 'click'
  if (state.phase === 'origin' || !state.origin)
    return click ? { state: { ...state, phase: 'reference', origin: pointer.point } } : { state }
  if (state.phase === 'reference') {
    if (!click) return { state }
    if (scaleClickCommits(target, state)) return commit(target, state, input)
    if (!(distance(state.origin, pointer.point) > ZERO_DISTANCE_MM))
      return { state, error: target.texts('scale').refusals.referenceAtOrigin }
    // The factor line starts on the reference: a factor of 1 until the pointer moves.
    return {
      state: { ...state, phase: 'factor', reference: pointer.point, pointer: pointer.point },
    }
  }
  const next: ScaleMachineState<M> = { ...state, pointer: pointer.point }
  return click ? commit(target, next, input) : { state: next }
}

/** Enter and Escape; null for every other key (the host's shortcuts apply). */
export function scaleKey<C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  state: ScaleMachineState<M>,
  key: 'enter' | 'escape' | string,
  input: ScaleInput<C>,
): ScaleStep<M, R> | null {
  if (key === 'enter') {
    if (state.phase === 'select') return confirm(target, state, input)
    if (state.phase === 'factor' || (state.phase === 'reference' && state.typedFactor !== null))
      return commit(target, state, input)
    return { state }
  }
  if (key !== 'escape') return null
  // Escape backs out factor → reference → origin → selection → exit; a tool
  // started on an eligible selection (`preselected`) exits from the origin.
  if (state.phase === 'factor')
    return {
      state: { ...state, phase: 'reference', reference: null, pointer: null, typedFactor: null },
    }
  if (state.phase === 'reference')
    return { state: idle('origin', state.members, state.preselected) }
  const keepSelection = target.policy.scaleEscapeKeepsSelection
  if (state.phase === 'origin' && !state.preselected)
    return { state: idle<M>('select', null), keepSelection }
  return { state, done: true, keepSelection }
}

/** The preview of the scale so far, or null before the origin is placed. */
export function scalePreview<C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  state: ScaleMachineState<M>,
  input: ScaleInput<C>,
): ScaleMachinePreview<P> | null {
  if (!state.origin || !state.members) return null
  const { origin, reference, pointer } = state
  const factor = scaleFactor(state)
  const none = { origin, reference, pointer, factor: 1, transform: IDENTITY_TRANSFORM }
  if (factor === null || (usable(factor) && isUnit(factor))) return { ...none, result: null }
  if (!usable(factor))
    return { ...none, result: null, error: target.texts('scale').refusals.invalidFactor }
  const transform = scaleAbout(origin, factor)
  const shown = { origin, reference, pointer, factor, transform }
  const result = target.preview(input.context, state.members, transform, input.options)
  if (!Array.isArray(result) && 'error' in (result as object))
    return { ...shown, result: null, error: (result as { error: string }).error }
  return { ...shown, result: result as P }
}

/** The prompt for the current step, from the target's texts. */
export const scalePrompt = <C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  state: ScaleMachineState<M>,
): string => target.texts('scale').prompts[state.phase]
