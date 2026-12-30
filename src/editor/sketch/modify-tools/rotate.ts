/**
 * Rotate inside a sketch edit session (TU-MOD-3): the one Rotate tool
 * (`actions/tools/rotate-machine.ts`) on the session target (`sessionChainsTarget`). This file is
 * the session's host for it: it snaps the pointer through the inference engine (`pointAt`: Move's
 * settings for the origin, Rotate's with the reference for the two rays), keeps the snap hold, the
 * inference, the typed angle, the preview and the error in the session state for the overlay and
 * the badge, and turns the tool's steps into session steps (one session undo step for the turn).
 * No rotation logic of its own.
 */
import { radToNormalizedDeg, degToRad } from '../../../units/angle'
import { sessionChainsTarget, type SessionTargetContext } from '../../actions/session-target'
import {
  rotateClickCommits,
  rotateInitial,
  rotateKey,
  rotatePoint,
  rotatePreview,
  rotatePrompt,
  rotateTurn,
  type RotateInput,
  type RotateMachineState,
  type RotatePhase,
} from '../../actions/tools/rotate-machine'
import type { SketchSelection } from '../grip-edit'
import { modifySessionStep, originToolSession } from './session-host'
import type { SketchModifyEvent, SketchModifyState, SketchModifyStep } from './shared'

type Machine = RotateMachineState<SketchSelection[]>

/** Rotate's part of the session modify state: the tool's own state. */
export interface SketchRotateState {
  machine: Machine
}

/** The idle Rotate state for `initialModifyTool`: a non-empty selection skips the selection step. */
export const initialRotate = (selection: readonly SketchSelection[]): SketchRotateState => ({
  machine: rotateInitial(selection.length ? [...selection] : null),
})

const input = (context: SessionTargetContext): RotateInput<SessionTargetContext> => ({
  context,
  options: { copy: false },
})

/** The tool's state with the angle the session holds now (`typed.angleDegrees`, from the badge). */
const machineOf = (state: SketchModifyState): Machine => ({
  ...state.rotate!.machine,
  typedDegrees: state.typed.angleDegrees ?? null,
})

/** The session fields the tool's state shows as: the phase, the origin (`base`) and the reference. */
const shown = (state: SketchModifyState, machine: Machine): SketchModifyState => ({
  ...state,
  rotate: { machine },
  phase: machine.phase,
  base: machine.origin,
  reference: machine.reference,
})

/** Rotate's current angle in degrees (counterclockwise in the sketch frame), for the badge. */
export function modifyRotationDegrees(state: SketchModifyState): number {
  // The other tools' states have no rotation; a typed Move angle reads as before (TU-MOD-0).
  const radians = state.rotate
    ? (rotateTurn(machineOf(state)) ?? 0)
    : state.typed.angleDegrees !== undefined
      ? degToRad(state.typed.angleDegrees)
      : 0
  return radToNormalizedDeg(radians)
}

/** The status prompt of the step the session shows (`state.phase`, the tool's phase). */
export const rotateSessionPrompt = (state: SketchModifyState): string =>
  rotatePrompt(sessionChainsTarget, { ...state.rotate!.machine, phase: state.phase as RotatePhase })

/** Rotate's session handlers: Move's snap settings for the origin, Rotate's with the reference for the rays. */
const session = originToolSession<Machine>({
  machineOf,
  shown,
  snapFrom: (state) => (state.phase === 'origin' ? null : state.base),
  enterCommits: (state) =>
    state.phase === 'angle' ||
    (state.phase === 'reference' && state.typed.angleDegrees !== undefined),
  point: (machine, pointer, context) =>
    rotatePoint(sessionChainsTarget, machine, pointer, input(context)),
  key: (machine, key, context) => rotateKey(sessionChainsTarget, machine, key, input(context)),
  preview: (machine, context) => rotatePreview(sessionChainsTarget, machine, input(context)),
  clickCommits: (machine) => rotateClickCommits(sessionChainsTarget, machine),
})

/** Rotate's events inside a session (`sketchModifyReducer` hands them here). */
export function rotateSessionReducer(
  state: SketchModifyState,
  event: SketchModifyEvent,
  context: SessionTargetContext,
): SketchModifyStep {
  return modifySessionStep(session, state, event, context)
}
