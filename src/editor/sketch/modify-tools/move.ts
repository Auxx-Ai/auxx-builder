/**
 * Move, Copy and Array inside a sketch edit session (TU-MOD-2): the one tool
 * (`actions/tools/move-machine.ts`) on the session target (`sessionMoveTarget`). This file is the
 * session's host for it: it snaps the pointer through the inference engine (`pointAt`: Move's
 * settings, the base point as the anchor of the destination), keeps the snap hold, the inference,
 * the held distance and angle, Array's options, the preview and the error in the session state for
 * the overlay and the badges, and turns the tool's steps into session steps (one session undo step
 * per placement). No move logic of its own.
 */
import type { SessionTargetContext } from '../../actions/session-target'
import { sessionMoveTarget, type SessionMoveCommit } from '../../actions/session-move-target'
import { type MoveToolId } from '../../actions/modify-contracts'
import { DEFAULT_ARRAY_OPTIONS } from '../../actions/tools/array'
import {
  moveBegin,
  moveDestinationOf,
  moveKey,
  movePoint,
  movePreview,
  movePrompt,
  type MoveMachineState,
  type MoveMachineStep,
  type MoveStepId,
} from '../../actions/tools/move-machine'
import { chainSegments, type SketchChain } from '../../../geometry/sketch'
import type { SnapSketchPointer } from '../chain-tool'
import type { SketchSelection } from '../grip-edit'
import { EMPTY_SNAP_HOLD } from '../sketch-inference'
import { hasTyped } from '../tool-types'
import type { SketchModifyToolKind } from './messages'
import { modifySessionStep } from './session-host'
import {
  pointAt,
  type SketchModifyEvent,
  type SketchModifyState,
  type SketchModifyStep,
} from './shared'

type Machine = MoveMachineState<SketchSelection[]>
type Step = MoveMachineStep<SketchSelection[], SessionMoveCommit>

/** Whether `tool` is one of the three tools this file hosts. */
export const isMoveTool = (tool: SketchModifyToolKind): tool is MoveToolId =>
  tool === 'move' || tool === 'copy' || tool === 'array'

const input = (context: SessionTargetContext) => ({ context })

/**
 * How the tool starts on `selection` in `chains`: at the base point, or in the selection step with
 * the reason when the mode checks the selection (`beginChecksSelection`) and the tool cannot act on
 * it (nothing of it is left; Copy and Array without a line).
 */
export function moveSessionBegin(
  tool: MoveToolId,
  selection: readonly SketchSelection[],
  chains: readonly SketchChain[],
): { phase: 'select' | 'base'; error: string } {
  const step: Step = moveBegin(
    sessionMoveTarget,
    tool,
    // A start makes no ids.
    input({ chains, selection, newVertexId: () => '', newChainId: () => '' }),
    selection.length > 0,
    DEFAULT_ARRAY_OPTIONS,
  )
  return { phase: step.state.phase === 'base' ? 'base' : 'select', error: step.error ?? '' }
}

/**
 * The tool's state as the session state shows it: the step, the selection fixed when the selection
 * step ended, the base point, the last snapped sample and what the session holds (the typed
 * distance and angle, Array's count and Spacing or Fit, Copy's placements).
 */
const machineOf = (state: SketchModifyState): Machine => ({
  tool: state.tool as MoveToolId,
  phase: state.phase as MoveStepId,
  members: state.phase === 'select' ? null : state.selection,
  base: state.base,
  pointer: state.inference ? { phase: 'move', point: state.inference.point } : null,
  typed: state.typed,
  array: { count: state.array.count, mode: state.array.fit ? 'fit' : 'spacing' },
  placed: state.placed,
  copy: state.copy,
  ...(state.preselected ? { preselected: true } : {}),
})

/** The status prompt of the step the session shows. */
export const moveSessionPrompt = (state: SketchModifyState): string =>
  movePrompt(sessionMoveTarget, {
    tool: state.tool as MoveToolId,
    phase: state.phase as MoveStepId,
    placed: state.placed,
    copy: state.copy,
  })

/** Recomputes the live point and the preview for `pointer` (null keeps the last sample). */
function withPointer(
  state: SketchModifyState,
  pointer: SnapSketchPointer | null,
  context: SessionTargetContext,
): SketchModifyState {
  const sample = pointer ?? state.pointer
  let next: SketchModifyState = { ...state, pointer: sample, error: '' }
  if (!sample || state.phase === 'select') return next
  const start = state.phase === 'base' ? null : state.base
  const inference = pointAt(state, sample, start)
  // A held value places the point exactly: no help lines, and the snap hold starts afresh.
  const typed = state.phase === 'destination' && !!start && hasTyped(state.typed)
  const sampled = { ...next, inference }
  // A held value that is not a finite number is refused (`RF-GATE-5`): the point stays the
  // pointer's and the preview below says why.
  let live = inference.point
  if (typed)
    try {
      live = moveDestinationOf(sessionMoveTarget, machineOf(sampled)) ?? inference.point
    } catch {
      live = inference.point
    }
  next = {
    ...next,
    inference: typed ? { ...inference, guides: [], targetKey: null, connection: false } : inference,
    live,
    hold: typed ? EMPTY_SNAP_HOLD : inference.hold,
    preview: null,
  }
  if (state.phase === 'base') return next
  const preview = movePreview(sessionMoveTarget, machineOf(next), input(context))
  if (preview?.result) next.preview = preview.result
  else if (preview?.error) next.error = preview.error
  return next
}

/** Every segment of the chains in `after` that are not in `before` (the copies a step added). */
function addedSegments(
  before: readonly SketchChain[],
  after: readonly SketchChain[],
): SketchSelection[] {
  const old = new Set(before.map((chain) => chain.id))
  return after
    .filter((chain) => !old.has(chain.id))
    .flatMap((chain) =>
      chainSegments(chain).map(
        (segment): SketchSelection => ({
          kind: 'segment',
          chainId: chain.id,
          startVertexId: segment.startVertexId,
        }),
      ),
    )
}

/** What a run of the tool leaves selected when it ends: Copy's copies, else the members. */
const endSelection = (state: SketchModifyState): SketchSelection[] =>
  state.tool === 'copy' && state.copies?.length ? [...state.copies] : [...state.selection]

/** A placement, a refusal or nothing, as the session step of `current`. */
function settle(
  current: SketchModifyState,
  step: Step | null,
  context: SessionTargetContext,
): SketchModifyStep {
  if (!step) return { state: current }
  if (step.commit) {
    const placed = current.tool === 'copy' ? addedSegments(context.chains, step.commit.chains) : []
    const copies = [...(current.copies ?? []), ...placed]
    // Copy with Multiple repeats until Escape: from the same base point, or with From Last copy
    // from the destination just placed, on the copies it made (which are selected).
    if (!step.done) {
      const chained = current.copy.from === 'last' && placed.length > 0
      return {
        state: {
          ...current,
          typed: {},
          preview: null,
          placed: step.state.placed,
          copies,
          error: '',
          ...(chained ? { selection: placed, base: step.state.base, hold: EMPTY_SNAP_HOLD } : {}),
        },
        chains: step.commit.chains,
        ...(chained ? { selection: [...placed] } : {}),
      }
    }
    return {
      state: { ...current, preview: null, copies, error: '' },
      chains: step.commit.chains,
      selection: endSelection({ ...current, copies }),
      done: true,
    }
  }
  if (step.error !== undefined) return { state: { ...current, error: step.error } }
  return { state: current }
}

/** Places at the current live point or held values (a click or Enter in the destination step). */
function place(state: SketchModifyState, context: SessionTargetContext): SketchModifyStep {
  const current = withPointer(state, null, context)
  return settle(
    current,
    moveKey(sessionMoveTarget, machineOf(current), 'enter', input(context)),
    context,
  )
}

function click(state: SketchModifyState, context: SessionTargetContext): SketchModifyStep {
  // A click on empty space clears the selection, as in Modify.
  if (state.phase === 'select') return { state, selection: [] }
  if (state.phase === 'destination') return place(state, context)
  if (!state.live) return { state }
  const step = movePoint(
    sessionMoveTarget,
    machineOf(state),
    { phase: 'click', point: state.live },
    input(context),
  )
  // A placed base point starts the snap hold afresh.
  return {
    state: {
      ...state,
      phase: step.state.phase,
      base: step.state.base,
      typed: step.state.typed,
      hold: EMPTY_SNAP_HOLD,
      error: '',
    },
  }
}

function enter(state: SketchModifyState, context: SessionTargetContext): SketchModifyStep {
  if (state.phase === 'destination') return place(state, context)
  if (state.phase !== 'select') return { state }
  const step = moveKey(sessionMoveTarget, machineOf(state), 'enter', input(context))!
  if (step.error !== undefined) return { state: { ...state, error: step.error } }
  return {
    state: { ...state, selection: step.state.members ?? [], phase: step.state.phase, error: '' },
  }
}

function escape(state: SketchModifyState, context: SessionTargetContext): SketchModifyStep {
  const step = moveKey(sessionMoveTarget, machineOf(state), 'escape', input(context))!
  if (step.done)
    return state.phase === 'select'
      ? { state, selection: [...context.selection], done: true }
      : { state, selection: endSelection(state), done: true }
  const next: SketchModifyState = {
    ...state,
    typed: step.state.typed,
    preview: null,
    hold: EMPTY_SNAP_HOLD,
    error: '',
    phase: step.state.phase,
  }
  // Back to the selection step with the items still selected, so they can be changed.
  if (step.state.phase === 'select') return { state: next, selection: [...state.selection] }
  return { state: { ...next, base: null } }
}

/** Move's, Copy's and Array's session handlers. */
const session = { withPointer, click, enter, escape, cancelSelection: endSelection }

/** Move's, Copy's and Array's events inside a session (`sketchModifyReducer` hands them here). */
export function moveSessionReducer(
  state: SketchModifyState,
  event: SketchModifyEvent,
  context: SessionTargetContext,
): SketchModifyStep {
  return modifySessionStep(session, state, event, context)
}
