/**
 * The plumbing the session hosts of the transform tools share (`move.ts`, `rotate.ts`, `scale.ts`).
 * `modifySessionStep` routes a session event to a host's pointer, click, Enter and Escape handling
 * and carries every other tool's options in the one session state. `originToolSession` is the whole
 * host of a tool that places an origin, then a reference, then takes its value (Rotate's angle,
 * Scale's factor): the tool's machine does the work, the host only snaps, previews and turns the
 * machine's steps into session steps.
 */
import type { Point2 } from '../../../geometry/vec2'
import type { SketchChain } from '../../../geometry/sketch'
import type { SessionCommit, SessionTargetContext } from '../../actions/session-target'
import type { ModifyPointer } from '../../actions/modify-contracts'
import { ARRAY_MAX_COUNT, ARRAY_MIN_COUNT } from '../../actions/tools/array'
import type { SnapSketchPointer } from '../chain-tool'
import type { SketchSelection } from '../grip-edit'
import { EMPTY_SNAP_HOLD } from '../sketch-inference'
import {
  pointAt,
  type SketchModifyEvent,
  type SketchModifyState,
  type SketchModifyStep,
} from './shared'

/** A tool host's answers to the session events that differ from tool to tool. */
interface ModifySessionHandlers {
  /** Recomputes the live point and the preview for `pointer` (null keeps the last sample). */
  withPointer: (
    state: SketchModifyState,
    pointer: SnapSketchPointer | null,
    context: SessionTargetContext,
  ) => SketchModifyState
  click: (state: SketchModifyState, context: SessionTargetContext) => SketchModifyStep
  enter: (state: SketchModifyState, context: SessionTargetContext) => SketchModifyStep
  escape: (state: SketchModifyState, context: SessionTargetContext) => SketchModifyStep
  /** What a cancelled run leaves selected. */
  cancelSelection: (state: SketchModifyState) => SketchSelection[]
}

/** One session event handled by `handlers` (the tool's `sketchModifyReducer` branch). */
export function modifySessionStep(
  handlers: ModifySessionHandlers,
  state: SketchModifyState,
  event: SketchModifyEvent,
  context: SessionTargetContext,
): SketchModifyStep {
  const { withPointer } = handlers
  switch (event.type) {
    case 'move':
      return { state: withPointer(state, event.pointer, context) }
    case 'click':
      return handlers.click(withPointer(state, event.pointer, context), context)
    case 'enter':
      return handlers.enter(state, context)
    case 'type':
      return { state: withPointer({ ...state, typed: { ...event.values } }, null, context) }
    case 'type-and-place':
      return handlers.enter(
        withPointer({ ...state, typed: { ...event.values } }, null, context),
        context,
      )
    case 'array-options': {
      // The count is clamped to the limits and rounded; a value that is not a number is ignored.
      const count =
        event.count === undefined
          ? state.array.count
          : Math.round(Math.min(ARRAY_MAX_COUNT, Math.max(ARRAY_MIN_COUNT, event.count)))
      if (!Number.isFinite(count)) return { state }
      const array = { count, fit: event.fit ?? state.array.fit }
      return { state: withPointer({ ...state, array }, null, context) }
    }
    case 'offset-options':
      // The other tools' options are carried as before (the session state is one type).
      return { state: withPointer({ ...state, offset: { ...event.options } }, null, context) }
    case 'escape':
      return handlers.escape(state, context)
    case 'cancel':
      return { state, selection: handlers.cancelSelection(state), done: true }
    case 'copy-options':
      return { state: { ...state, copy: { ...event.options } } }
    case 'repeat-options':
      return { state: { ...state, repeat: event.repeat } }
    case 'double-click':
    case 'cycle':
    case 'mirror-options':
    case 'trim-options':
      return { state }
  }
}

/** The parts of an origin tool's machine state the session host reads. */
interface OriginMachine {
  phase: string
  members: SketchSelection[] | null
}

/** One step of an origin tool's machine. */
interface OriginStep<M> {
  state: M
  commit?: SessionCommit
  done?: boolean
  error?: string
  keepSelection?: boolean
}

/** What an origin tool's machine previews: the changed chains, or why a click would be refused. */
interface OriginPreview {
  result: SketchChain[] | null
  error?: string
}

/** One origin tool's machine (Rotate's or Scale's) on the session target, with its session view. */
interface OriginToolHost<M extends OriginMachine> {
  /** The tool's state with the value the session holds now (from the badge). */
  machineOf: (state: SketchModifyState) => M
  /** The session fields the tool's state shows as. */
  shown: (state: SketchModifyState, machine: M) => SketchModifyState
  /** The point a pointer sample snaps from (`pointAt`'s start), null for none. */
  snapFrom: (state: SketchModifyState) => Point2 | null
  /** Whether Enter commits in `state`: the value step, or the reference step with a held value. */
  enterCommits: (state: SketchModifyState) => boolean
  point: (machine: M, pointer: ModifyPointer, context: SessionTargetContext) => OriginStep<M>
  key: (machine: M, key: 'enter' | 'escape', context: SessionTargetContext) => OriginStep<M> | null
  preview: (machine: M, context: SessionTargetContext) => OriginPreview | null
  clickCommits: (machine: M) => boolean
}

/** The session handlers of an origin tool: the machine's steps as session steps. */
export function originToolSession<M extends OriginMachine>(
  host: OriginToolHost<M>,
): ModifySessionHandlers {
  const { machineOf, shown } = host

  function withPointer(
    state: SketchModifyState,
    pointer: SnapSketchPointer | null,
    context: SessionTargetContext,
  ): SketchModifyState {
    const sample = pointer ?? state.pointer
    let next: SketchModifyState = { ...state, pointer: sample, error: '' }
    if (!sample || state.phase === 'select') return next
    const inference = pointAt(state, sample, host.snapFrom(state))
    next = { ...next, inference, live: inference.point, hold: inference.hold, preview: null }
    if (state.phase === 'origin') return next
    const moved = host.point(machineOf(next), { phase: 'move', point: inference.point }, context)
    next = shown(next, moved.state)
    const preview = host.preview(machineOf(next), context)
    if (preview?.result) next.preview = preview.result
    else if (preview?.error !== undefined) next.error = preview.error
    return next
  }

  /** A commit, a refusal or nothing, as the session step of `current`. */
  function settle(current: SketchModifyState, step: OriginStep<M>): SketchModifyStep {
    if (step.commit)
      return {
        state: { ...current, preview: null, error: '' },
        chains: step.commit.chains,
        selection: step.commit.selection,
        done: true,
      }
    if (step.error !== undefined) return { state: { ...current, error: step.error } }
    return { state: current }
  }

  function click(state: SketchModifyState, context: SessionTargetContext): SketchModifyStep {
    // A click on empty space clears the selection, as in Modify.
    if (state.phase === 'select') return { state, selection: [] }
    if (!state.live) return { state }
    if (host.clickCommits(machineOf(state))) {
      const current = withPointer(state, null, context)
      return settle(
        current,
        host.point(
          machineOf(current),
          { phase: 'click', point: current.live ?? state.live },
          context,
        ),
      )
    }
    const step = host.point(machineOf(state), { phase: 'click', point: { ...state.live } }, context)
    if (step.error !== undefined) return { state: { ...state, error: step.error } }
    // A placed origin drops a held value; both placed points start the snap hold afresh.
    return {
      state: {
        ...shown(state, step.state),
        ...(state.phase === 'origin' ? { typed: {} } : {}),
        hold: EMPTY_SNAP_HOLD,
        error: '',
      },
    }
  }

  function enter(state: SketchModifyState, context: SessionTargetContext): SketchModifyStep {
    if (state.phase === 'select') {
      const step = host.key(machineOf(state), 'enter', context)!
      if (step.error !== undefined) return { state: { ...state, error: step.error } }
      return {
        state: { ...shown(state, step.state), selection: step.state.members ?? [], error: '' },
      }
    }
    if (host.enterCommits(state)) {
      const current = withPointer(state, null, context)
      return settle(current, host.key(machineOf(current), 'enter', context)!)
    }
    return { state }
  }

  function escape(state: SketchModifyState, context: SessionTargetContext): SketchModifyStep {
    const step = host.key(machineOf(state), 'escape', context)!
    const kept = (selection: readonly SketchSelection[]) =>
      step.keepSelection === false ? [] : [...selection]
    if (step.done) return { state, selection: kept(context.selection), done: true }
    const next: SketchModifyState = {
      ...shown(state, step.state),
      typed: {},
      preview: null,
      hold: EMPTY_SNAP_HOLD,
      error: '',
    }
    // Back to the selection step with the items still selected, so they can be changed.
    if (step.state.phase === 'select') return { state: next, selection: kept(state.selection) }
    return { state: next }
  }

  return {
    withPointer,
    click,
    enter,
    escape,
    cancelSelection: (state) => [...state.selection],
  }
}
