/**
 * Scale inside a sketch edit session: the one Scale tool (`actions/tools/scale-machine.ts`) on the
 * session target (`sessionChainsTarget`). This file is the session's host for it, as `rotate.ts` is
 * Rotate's: it snaps the pointer through the inference engine (`pointAt` without a start point:
 * every point snaps as Move's first point does, with no angle snapping), keeps the snap hold, the
 * inference, the typed factor, the preview and the error in the session state for the overlay and
 * the badge, and turns the tool's steps into session steps (one session undo step for the scale).
 * No scale logic of its own.
 */
import type { Point2 } from '../../../geometry/vec2'
import { sessionChainsTarget, type SessionTargetContext } from '../../actions/session-target'
import {
  scaleClickCommits,
  scaleFactor,
  scaleInitial,
  scaleKey,
  scalePoint,
  scalePreview,
  scalePrompt,
  type ScaleInput,
  type ScaleMachineState,
  type ScalePhase,
} from '../../actions/tools/scale-machine'
import type { SketchSelection } from '../grip-edit'
import { modifySessionStep, originToolSession } from './session-host'
import type { SketchModifyEvent, SketchModifyState, SketchModifyStep } from './shared'

type Machine = ScaleMachineState<SketchSelection[]>

/** Scale's part of the session modify state: the tool's own state. */
export interface SketchScaleState {
  machine: Machine
}

/** The idle Scale state for `initialModifyTool`: a non-empty selection skips the selection step. */
export const initialScale = (selection: readonly SketchSelection[]): SketchScaleState => ({
  machine: scaleInitial(selection.length ? [...selection] : null),
})

const input = (context: SessionTargetContext): ScaleInput<SessionTargetContext> => ({
  context,
  options: { copy: false },
})

/** The tool's state with the factor the session holds now (`typed.factor`, from the badge). */
const machineOf = (state: SketchModifyState): Machine => ({
  ...state.scale!.machine,
  typedFactor: state.typed.factor ?? null,
})

/**
 * The session fields the tool's state shows as: the phase and the origin (`base`). The reference
 * point stays in the tool's state: the session's `reference` is Rotate's unit direction.
 */
const shown = (state: SketchModifyState, machine: Machine): SketchModifyState => ({
  ...state,
  scale: { machine },
  phase: machine.phase,
  base: machine.origin,
})

/** Scale's current factor, for the badge: the held factor, else the pointer's; 1 without either. */
export const modifyScaleFactor = (state: SketchModifyState): number =>
  state.scale ? (scaleFactor(machineOf(state)) ?? 1) : 1

/**
 * What the overlay draws of a running Scale beside its origin: the reference point (the end of the
 * dashed line) and the end of the factor line (the pointer, or where a held factor puts the
 * reference point). Null before the reference length is set.
 */
export function modifyScaleLines(
  state: SketchModifyState,
): { reference: Point2; factorEnd: Point2 | null } | null {
  const machine = state.scale ? machineOf(state) : null
  if (!machine?.origin || !machine.reference || machine.phase !== 'factor') return null
  const { origin, reference } = machine
  const held = machine.typedFactor
  const factorEnd =
    held === null
      ? machine.pointer
      : {
          x: origin.x + (reference.x - origin.x) * held,
          y: origin.y + (reference.y - origin.y) * held,
        }
  return { reference, factorEnd }
}

/** The status prompt of the step the session shows (`state.phase`, the tool's phase). */
export const scaleSessionPrompt = (state: SketchModifyState): string =>
  scalePrompt(sessionChainsTarget, { ...state.scale!.machine, phase: state.phase as ScalePhase })

/** Scale's session handlers: every point snaps as Move's first point does (no start point). */
const session = originToolSession<Machine>({
  machineOf,
  shown,
  snapFrom: () => null,
  enterCommits: (state) =>
    state.phase === 'factor' || (state.phase === 'reference' && state.typed.factor !== undefined),
  point: (machine, pointer, context) =>
    scalePoint(sessionChainsTarget, machine, pointer, input(context)),
  key: (machine, key, context) => scaleKey(sessionChainsTarget, machine, key, input(context)),
  preview: (machine, context) => scalePreview(sessionChainsTarget, machine, input(context)),
  clickCommits: (machine) => scaleClickCommits(sessionChainsTarget, machine),
})

/** Scale's events inside a session (`sketchModifyReducer` hands them here). */
export function scaleSessionReducer(
  state: SketchModifyState,
  event: SketchModifyEvent,
  context: SessionTargetContext,
): SketchModifyStep {
  return modifySessionStep(session, state, event, context)
}
