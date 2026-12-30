/**
 * Rotate (RO), written once for the design and for sketch sessions on the `ModifyTarget` contract
 * (TU-MOD-3). Pure: the host snaps every point (`ModifyPointer`), commits the target's result and
 * keeps the state. The hosts are `ROTATE_TOOL` (`./rotate.ts`, the design) and
 * `src/editor/sketch/modify-tools/rotate.ts` (a session).
 *
 * Steps: select (skipped when the selection is eligible; Enter confirms) → the origin → the
 * reference ray (optional: a held angle turns without one) → the angle, after which the tool ends.
 * Escape steps back angle → reference → origin → selection → end. What differs per mode is read
 * from the target's policy: what a zero turn does (`onZeroMove.rotate`; zero is `ZERO_ANGLE_RAD` in
 * every mode), whether a picked edge gives a ray along it (`rotateReference`; a reference of
 * `ZERO_DISTANCE_MM` or shorter has no direction in every mode), what a click does while an angle is held
 * (`rotateHeldAngleClick`) and whether Escape keeps the selection (`rotateEscapeKeepsSelection`).
 * The angle is the model's in both modes: a held angle wrapped to (−π, π] (`typedRotation`), a live
 * one from the two rays (`signedAngle`).
 */
import { ZERO_ANGLE_RAD, ZERO_DISTANCE_MM } from '../../../config/tolerances'
import { sub, unit, type Point2 } from '../../../geometry/vec2'
import {
  closestPointOnCurve,
  curveTangentAt,
  type SketchCurve,
} from '../../../geometry/sketch/curves'
import { degToRad, normalizeDegrees } from '../../../units/angle'
import { signedAngle } from '../../snap/rotation'
import type { ModifyOptions, ModifyPointer, ModifyTarget, ModifyWants } from '../modify-contracts'
import { rotationAbout, type Transform2D } from '../transform'
import { TYPED_MOVE_REFUSALS } from './move-destination'

export type RotatePhase = 'select' | 'origin' | 'reference' | 'angle'

export interface RotateMachineState<M> {
  phase: RotatePhase
  /** The confirmed members the commit rotates (null while selecting). */
  members: M | null
  origin: Point2 | null
  /** Unit direction of the reference ray, once set by the first click. */
  reference: Point2 | null
  /** Unit direction of the angle ray for the last pointer, or null without one. */
  direction: Point2 | null
  /** Pointer angle in radians from the reference ray, (−π, π]. */
  pointerAngle: number
  /** The held angle in degrees (a badge); replaces the pointer angle while set. */
  typedDegrees: number | null
  /**
   * The tool started on an eligible selection, so its selection step was skipped: Escape from the
   * first point step (the origin) ends the tool, keeping the selection, instead of asking for a selection.
   */
  preselected?: boolean
}

/**
 * The angle ray's direction to draw: none while an angle is held against a reference, whatever the
 * pointer does; the arc then shows the held angle.
 */
export function rotateShownDirection(
  state: Pick<RotateMachineState<unknown>, 'typedDegrees' | 'reference' | 'direction'>,
): Point2 | null {
  return state.typedDegrees !== null && state.reference ? null : state.direction
}

export interface RotateStep<M, R> {
  state: RotateMachineState<M>
  /** The target's commit (one command, or one session step); the tool then ends. */
  commit?: R
  /** The rotation of `commit`. */
  turn?: { radians: number; transform: Transform2D }
  done?: boolean
  /** A refusal, or the note after a confirmed selection ("1 locked item skipped"). */
  error?: string
  /**
   * On Escape back into the selection step and out of the tool: whether the selection stays
   * (`rotateEscapeKeepsSelection`).
   */
  keepSelection?: boolean
}

/** What the canvas shows: the rotation and the target's preview (or the error a click would give). */
export interface RotateMachinePreview<P> {
  /** 0 while there is no turn (no angle yet, or a zero angle). */
  radians: number
  transform: Transform2D
  result: P | null
  error?: string
}

/** What the steps read: the target's context (with the live selection) and the tool switches. */
export interface RotateInput<C> {
  context: C
  options: ModifyOptions
}

/**
 * A turn of zero (`RF-GATE-5`: one threshold for every mode): its size wrapped into (−π, π] below
 * `ZERO_ANGLE_RAD`, so a whole turn is zero too.
 */
const isZeroTurn = (radians: number) =>
  Math.abs(Math.atan2(Math.sin(radians), Math.cos(radians))) < ZERO_ANGLE_RAD

const idle = <M>(
  phase: RotatePhase,
  members: M | null,
  preselected = false,
): RotateMachineState<M> => ({
  phase,
  members,
  ...(preselected ? { preselected: true } : {}),
  origin: null,
  reference: null,
  direction: null,
  pointerAngle: 0,
  typedDegrees: null,
})

/** The idle state: with members the selection step is skipped. */
export const rotateInitial = <M>(members: M | null): RotateMachineState<M> =>
  idle(members ? 'origin' : 'select', members, !!members)

/** Held degrees as radians in (−π, π] (any input wraps: −30, 330 and 690 are one rotation). */
export function typedRotation(typedDegrees: number): number {
  const degrees = normalizeDegrees(typedDegrees)
  return degToRad(degrees > 180 ? degrees - 360 : degrees)
}

/**
 * The rotation the state describes now: the held angle, else the pointer angle of the angle step;
 * null while there is neither (no reference yet, or a pointer on the origin).
 */
export function rotateTurn<M>(state: RotateMachineState<M>): number | null {
  if (state.typedDegrees !== null) return typedRotation(state.typedDegrees)
  return state.phase === 'angle' && state.direction ? state.pointerAngle : null
}

/** The ray from `origin` along `edge`, oriented toward `point`'s side of the origin; null for a degenerate edge. */
export function edgeRay(
  origin: Point2,
  point: Point2,
  edge: { start: Point2; end: Point2; curve?: SketchCurve },
  minimumMm: number,
): Point2 | null {
  // A curved edge gives the ray along its tangent at the picked point, not along its chord.
  const axis = edge.curve
    ? curveTangentAt(edge, closestPointOnCurve(edge, point).t)
    : unit(sub(edge.end, edge.start), minimumMm)
  if (!axis) return null
  const sign = (point.x - origin.x) * axis.x + (point.y - origin.y) * axis.y < 0 ? -1 : 1
  return { x: axis.x * sign, y: axis.y * sign }
}

/**
 * The ray a pointer gives from the origin: the host's when it resolved one, along a picked edge
 * where the mode takes edges (`rotateReference`), else through the point. Null on the origin.
 */
function rayOf<C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  origin: Point2,
  pointer: ModifyPointer,
): Point2 | null {
  if (pointer.ray) return pointer.ray.direction
  const minimum = ZERO_DISTANCE_MM
  return (
    (target.policy.rotateReference === 'edge-or-point' && pointer.edge
      ? edgeRay(origin, pointer.point, pointer.edge, minimum)
      : null) ?? unit(sub(pointer.point, origin), minimum)
  )
}

/** What the tool wants from the host's pointer now. */
export function rotateWants<M>(state: RotateMachineState<M>): ModifyWants {
  if (state.phase === 'select') return { kind: 'none' }
  if (state.phase === 'origin' || !state.origin) return { kind: 'point', from: null }
  return { kind: 'ray', from: state.origin, reference: state.reference }
}

/** The tool holds unfinished input (a placed origin). */
export const rotateDrafting = <M>(state: RotateMachineState<M>): boolean =>
  state.phase === 'reference' || state.phase === 'angle'

/** Whether a click commits now: the angle step, or the reference step with a held angle where the mode says so. */
export const rotateClickCommits = <C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  state: RotateMachineState<M>,
): boolean =>
  state.phase === 'angle' ||
  (state.phase === 'reference' &&
    state.typedDegrees !== null &&
    target.policy.rotateHeldAngleClick === 'commits')

/** Confirms the selection (begin, Enter in the selection step). */
function confirm<C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  state: RotateMachineState<M>,
  input: RotateInput<C>,
  preselected = false,
): RotateStep<M, R> {
  const result = target.members(input.context, 'rotate')
  if ('refusal' in result) return { state, error: result.refusal }
  return {
    state: idle('origin', result.members, preselected),
    ...(result.note ? { error: result.note } : {}),
  }
}

/** Starts the tool on the current selection (`hasSelection`: anything is selected). */
export function rotateBegin<C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  input: RotateInput<C>,
  hasSelection: boolean,
): RotateStep<M, R> {
  const state = idle<M>('select', null)
  return hasSelection ? confirm(target, state, input, true) : { state }
}

/** Commits the current rotation; a zero turn ends or is refused as the mode says. */
function commit<C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  state: RotateMachineState<M>,
  input: RotateInput<C>,
): RotateStep<M, R> {
  if (!state.origin || !state.members) return { state }
  const radians = rotateTurn(state)
  if (radians === null) return { state }
  const policy = target.policy
  // An angle that is not a number is refused, never applied (`RF-GATE-5`).
  if (!Number.isFinite(radians)) return { state, error: TYPED_MOVE_REFUSALS.invalidAngle }
  if (isZeroTurn(radians))
    return policy.onZeroMove.rotate === 'message'
      ? { state, error: target.texts('rotate').refusals.zeroAngle }
      : { state, done: true }
  const transform = rotationAbout(state.origin, radians)
  try {
    const applied = target.apply(input.context, state.members, transform, input.options)
    return {
      state,
      commit: applied.commit,
      turn: { radians, transform },
      done: true,
      ...(applied.note ? { error: applied.note } : {}),
    }
  } catch (error) {
    const refusal = target.refusalOf(error)
    if (refusal === null) throw error
    return { state, error: refusal }
  }
}

/** A pointer sample (snapped by the host as `rotateWants` asked). */
export function rotatePoint<C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  state: RotateMachineState<M>,
  pointer: ModifyPointer,
  input: RotateInput<C>,
): RotateStep<M, R> {
  if (state.phase === 'select' || !state.members) return { state }
  const click = pointer.phase === 'click'
  if (state.phase === 'origin' || !state.origin)
    return click ? { state: { ...state, phase: 'reference', origin: pointer.point } } : { state }
  if (state.phase === 'reference') {
    if (!click) return { state }
    if (rotateClickCommits(target, state)) return commit(target, state, input)
    const reference = rayOf(target, state.origin, pointer)
    if (!reference) return { state, error: target.texts('rotate').refusals.referenceAtOrigin }
    return {
      state: { ...state, phase: 'angle', reference, direction: reference, pointerAngle: 0 },
    }
  }
  const direction = rayOf(target, state.origin, pointer)
  const next: RotateMachineState<M> = direction
    ? {
        ...state,
        direction,
        pointerAngle: pointer.ray?.radians ?? signedAngle(state.reference!, direction),
      }
    : { ...state, direction: null, pointerAngle: 0 }
  return click ? commit(target, next, input) : { state: next }
}

/** Enter and Escape; null for every other key (the host's shortcuts apply). */
export function rotateKey<C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  state: RotateMachineState<M>,
  key: 'enter' | 'escape' | string,
  input: RotateInput<C>,
): RotateStep<M, R> | null {
  if (key === 'enter') {
    if (state.phase === 'select') return confirm(target, state, input)
    if (state.phase === 'angle' || (state.phase === 'reference' && state.typedDegrees !== null))
      return commit(target, state, input)
    return { state }
  }
  if (key !== 'escape') return null
  // Escape backs out angle → reference → origin → selection → exit; a tool
  // started on an eligible selection (`preselected`) exits from the origin.
  if (state.phase === 'angle')
    return {
      state: {
        ...state,
        phase: 'reference',
        reference: null,
        direction: null,
        pointerAngle: 0,
        typedDegrees: null,
      },
    }
  if (state.phase === 'reference')
    return { state: idle('origin', state.members, state.preselected) }
  const keepSelection = target.policy.rotateEscapeKeepsSelection
  if (state.phase === 'origin' && !state.preselected)
    return { state: idle<M>('select', null), keepSelection }
  return { state, done: true, keepSelection }
}

/** The preview of the rotation so far, or null before the origin is placed. */
export function rotatePreview<C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  state: RotateMachineState<M>,
  input: RotateInput<C>,
): RotateMachinePreview<P> | null {
  if (!state.origin || !state.members) return null
  const turn = rotateTurn(state)
  const transform = rotationAbout(state.origin, turn ?? 0)
  if (turn === null || !Number.isFinite(turn) || isZeroTurn(turn))
    return { radians: 0, transform, result: null }
  const result = target.preview(input.context, state.members, transform, input.options)
  if (!Array.isArray(result) && 'error' in (result as object))
    return { radians: turn, transform, result: null, error: (result as { error: string }).error }
  return { radians: turn, transform, result: result as P }
}

/** The prompt for the current step, from the target's texts. */
export const rotatePrompt = <C, M, R, P>(
  target: ModifyTarget<C, M, R, P>,
  state: RotateMachineState<M>,
): string => target.texts('rotate').prompts[state.phase]
