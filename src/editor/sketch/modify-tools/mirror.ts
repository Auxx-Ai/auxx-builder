/**
 * Mirror inside a sketch edit session (TU-MOD-1): the one Mirror tool (`actions/tools/mirror.ts`)
 * on the session target (`sessionChainsTarget`). This file is the session's host for it: it snaps
 * the pointer as the tool asks (`mirrorWants`: a line under the cursor through `pickAt`, or a point
 * through the inference engine with Move's settings, the axis's first point as the anchor), keeps
 * the snap hold and inference in the session state for the overlay, and turns the tool's steps
 * into session steps (one session undo step for the mirror). No mirror logic of its own.
 */
import { snapRadius } from '../../../config/editor-policy'
import { SKETCH_SESSION_POLICY } from '../../actions/session-modify-policy'
import {
  sessionChainsTarget,
  type SessionCommit,
  type SessionTargetContext,
} from '../../actions/session-target'
import { type ModifyPointer } from '../../actions/modify-contracts'
import {
  mirrorInitial,
  mirrorKey,
  mirrorPoint,
  mirrorPreview,
  mirrorSetAxis,
  mirrorWants,
  type MirrorAxis,
  type MirrorInput,
  type MirrorState,
  type MirrorStep,
} from '../../actions/tools/mirror'
import { inferSnapPoint } from '../../snap/point-inference'
import { carriedSnapSettings, resolveSnapSettings } from '../../snap/settings'
import type { SnapSketchPointer } from '../chain-tool'
import type { SketchSelection } from '../grip-edit'
import { EMPTY_SNAP_HOLD } from '../sketch-inference'
import { pickAt } from './pick'
import { MIRROR_CURVE_AXIS_MESSAGE, type SketchModifyToolKind } from './messages'
import type {
  SketchModifyEvent,
  SketchModifyPhase,
  SketchModifyState,
  SketchModifyStep,
} from './shared'
import type { SketchChain } from '../../../geometry/sketch'

/**
 * The session's Mirror commands: pick axis (MM) and draw axis (DM), the start of one tool whose
 * axis mode the bar switches (`mirror-options`).
 */
export type SketchMirrorTool = Extract<SketchModifyToolKind, 'mirror' | 'mirror-draw'>
export const isMirrorTool = (tool: unknown): tool is SketchMirrorTool =>
  tool === 'mirror' || tool === 'mirror-draw'
const axisOf = (tool: SketchMirrorTool): MirrorAxis => (tool === 'mirror' ? 'pick' : 'draw')

/** Mirror's part of the session modify state: the tool's own state and the Copy switch. */
export interface SketchMirrorState {
  machine: MirrorState<SketchSelection[]>
  copy: boolean
}

/** The session phase a Mirror step shows as (the session's busy and selecting rules read it). */
const PHASES: Record<MirrorState<unknown>['phase'], SketchModifyPhase> = {
  select: 'select',
  axis: 'first',
  second: 'second',
}

/** The idle Mirror state for `initialModifyTool`: a non-empty selection skips the selection step. */
export function initialMirror(
  tool: SketchMirrorTool,
  selection: readonly SketchSelection[],
): Pick<SketchModifyState, 'phase' | 'selection' | 'mirror'> {
  const machine = mirrorInitial(axisOf(tool), selection.length ? [...selection] : null)
  return {
    phase: PHASES[machine.phase],
    selection: [...selection],
    mirror: { machine, copy: SKETCH_SESSION_POLICY.mirror.copyDefault },
  }
}

/** The session step for Mirror's state `mirror`, with its preview recomputed. */
function settle(
  state: SketchModifyState,
  mirror: SketchMirrorState,
  context: SessionTargetContext,
  error = '',
): SketchModifyState {
  const machine = mirror.machine
  const next: SketchModifyState = {
    ...state,
    mirror,
    phase: PHASES[machine.phase],
    selection: machine.members ? [...machine.members] : state.selection,
    preview: null,
    error,
  }
  if (machine.phase === 'select') return { ...next, hover: null, live: null, inference: null }
  const preview = mirrorPreview(sessionChainsTarget, machine, input(mirror, context))
  if (preview?.result) next.preview = preview.result
  if (preview?.error && !error) next.error = preview.error
  return next
}

const input = (
  mirror: SketchMirrorState,
  context: SessionTargetContext,
): MirrorInput<SessionTargetContext> => ({ context, options: { copy: mirror.copy } })

/**
 * The host's snapping for one pointer sample: what the tool wants now, as a `ModifyPointer`, and
 * the overlay fields (hovered line, live point, inference, hold, the axis's first point as `base`).
 */
function snapped(
  state: SketchModifyState,
  machine: MirrorState<SketchSelection[]>,
  pointer: SnapSketchPointer,
  phase: 'move' | 'click',
  chains: readonly SketchChain[],
): { modify: ModifyPointer; fields: Partial<SketchModifyState> } {
  const wants = mirrorWants(machine)
  if (wants.kind === 'edge') {
    const pick = pickAt(pointer, chains, true)
    // A curved segment is no axis (sketch curves): no edge, so nothing previews or mirrors.
    const straight = pick && !(pick.kind === 'session' && pick.curve)
    return {
      modify: {
        phase,
        point: pick?.point ?? pointer.input,
        ...(straight ? { edge: { start: pick.start, end: pick.end } } : {}),
      },
      fields: { hover: pick, live: null, inference: null, base: null },
    }
  }
  if (wants.kind === 'none')
    return {
      modify: { phase, point: pointer.input },
      fields: { hover: null, live: null, inference: null, base: null },
    }
  const inference = inferSnapPoint({
    input: pointer.input,
    radiusMm: snapRadius(pointer.mmPerPixel),
    settings: carriedSnapSettings('move', pointer) ?? resolveSnapSettings('move'),
    start: wants.from,
    reference: null,
    targets: pointer.targets,
    hold: state.hold,
    acquired: pointer.acquired,
  })
  return {
    modify: { phase, point: inference.point },
    fields: {
      hover: null,
      live: inference.point,
      inference,
      hold: inference.hold,
      base: wants.from,
    },
  }
}

/** Mirror's events inside a session (`sketchModifyReducer` hands them here). */
export function mirrorSessionReducer(
  state: SketchModifyState,
  event: SketchModifyEvent,
  context: SessionTargetContext,
): SketchModifyStep {
  const mirror = state.mirror!
  const machine = mirror.machine
  const run = (
    step: MirrorStep<SketchSelection[], SessionCommit>,
    base: SketchModifyState,
  ): SketchModifyStep => {
    if (step.commit)
      return {
        state: { ...base, mirror: { ...mirror, machine: step.state }, preview: null, error: '' },
        chains: step.commit.chains,
        selection: step.commit.selection,
        done: true,
      }
    return { state: settle(base, { ...mirror, machine: step.state }, context, step.error ?? '') }
  }
  switch (event.type) {
    case 'move':
    case 'click': {
      if (machine.phase === 'select')
        // A click on empty space clears the selection, as in Modify.
        return event.type === 'click'
          ? { state, selection: [] }
          : { state: { ...state, pointer: event.pointer } }
      const { modify, fields } = snapped(
        state,
        machine,
        event.pointer,
        event.type === 'click' ? 'click' : 'move',
        context.chains,
      )
      const base: SketchModifyState = { ...state, ...fields, pointer: event.pointer }
      const step = mirrorPoint(sessionChainsTarget, machine, modify, input(mirror, context))
      // A click on a curved segment as the axis says why it is refused.
      if (
        event.type === 'click' &&
        step.error &&
        fields.hover?.kind === 'session' &&
        fields.hover.curve
      )
        return run({ ...step, error: MIRROR_CURVE_AXIS_MESSAGE }, base)
      // A placed first point starts the hold afresh (the second point snaps from it).
      return run(
        step,
        step.state.phase !== machine.phase ? { ...base, hold: EMPTY_SNAP_HOLD } : base,
      )
    }
    case 'enter': {
      const step = mirrorKey(sessionChainsTarget, machine, 'enter', input(mirror, context))!
      return run(step, state)
    }
    case 'escape': {
      const step = mirrorKey(sessionChainsTarget, machine, 'escape', input(mirror, context))!
      if (step.done) return { state, selection: [...context.selection], done: true }
      const reset: SketchModifyState = { ...state, hold: EMPTY_SNAP_HOLD, base: null, live: null }
      // Back to the selection step with the items still selected, so they can be changed.
      if (step.state.phase === 'select')
        return {
          state: settle(reset, { ...mirror, machine: step.state }, context),
          selection: [...state.selection],
        }
      return run(step, reset)
    }
    case 'cancel':
      return { state, selection: [...state.selection], done: true }
    case 'mirror-options': {
      const next: SketchMirrorState = {
        machine: event.axis ? mirrorSetAxis(machine, event.axis) : machine,
        copy: event.copy ?? mirror.copy,
      }
      // A new axis mode drops the drawn axis's first point and the snap shown for it.
      const reset: SketchModifyState =
        next.machine === machine
          ? state
          : {
              ...state,
              hold: EMPTY_SNAP_HOLD,
              base: null,
              live: null,
              inference: null,
              hover: null,
            }
      return { state: settle(reset, next, context) }
    }
    default:
      return { state }
  }
}
