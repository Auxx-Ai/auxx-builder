/**
 * The `ActiveTool` contract: one interface for every hosted canvas tool (Move, Copy, Array, Rotate,
 * Align, Trim, Dimension, Detail line, Region, the sketch edit sessions and the rest). Its step,
 * `ToolStep<S, O>` (state, event → next state, output, error, done), is also the step of the sketch
 * tools' pure reducers (`SketchToolStep<S>` in `src/editor/sketch/tool-types.ts` is
 * `ToolStep<S, SketchToolOutput>`). The contract adds availability, a status prompt, a preview and
 * whether the tool holds unfinished input. Tools are pure; the app hosts the session (state between
 * events), routes pointer and key events to it, shows `status`, previews `preview` and commits
 * `output`.
 */
import type { Point2 } from '../../geometry/vec2'
import type { CursorRay } from '../cursor-ray'
import type { ActionCapability } from './action-capability'

/**
 * One pointer sample: a hover (`move`) or a pick (`click`), with the snap tolerance in mm. `target`
 * is what the host resolved under the cursor for this tool (for example Move's snapped point or the
 * item side Align picked); its type is the tool's `T`.
 */
export interface ToolPointer<T = unknown> {
  point: Point2
  tolerance: number
  phase: 'move' | 'click'
  target?: T
  /** Shift was held on a click (the Detail component tool starts a row with it); absent: not. */
  shift?: boolean
  /** Alt was held on a move or click (the Connector tool places with an offset); absent: not. */
  alt?: boolean
  /** Paper or model mm per screen pixel at the point, when the host knows it (Place view's hold). */
  mmPerPixel?: number
  /** `point` is the centre of what is placed (Place view with a finger), not the corner held. */
  centered?: boolean
  /** The cursor's ray in world mm, when the host knows it (Splice picks a bar by it in 3D). */
  ray?: CursorRay
}

/** A key the host offers the tool (the editor's ignore rule has already let it through). */
export interface ToolKey {
  /** `KeyboardEvent.key`, lowercased. */
  key: string
  shift?: boolean
  alt?: boolean
  /** Meta or Ctrl. */
  mod?: boolean
}

/** The prompt shown while the tool runs. */
export interface ToolStatus {
  title: string
  prompt: string
}

/** One step: the next state, output for the host to commit, an error to show, and whether it ended. */
export interface ToolStep<S, O = never> {
  state: S
  output?: O
  /** The tool ended (finished or cancelled); the host returns to Select. */
  done?: boolean
  error?: string
}

export interface ActiveTool<S, C = void, O = never, P = never, T = unknown> {
  readonly id: string
  /** Whether the tool may start now, with the reason when it may not. */
  enabled(context: C): ActionCapability
  begin(context: C): ToolStep<S, O>
  onPoint(state: S, pointer: ToolPointer<T>, context: C): ToolStep<S, O>
  /** Null when the tool does not use the key (the host's own shortcuts then apply). */
  onKey(state: S, key: ToolKey, context: C): ToolStep<S, O> | null
  /** What the canvas shows for the current state (for example a candidate design), or null. */
  preview(state: S, context: C): P | null
  status(state: S, context: C): ToolStatus | null
  /** Ends the tool; the returned step is `done`. */
  cancel(state: S, context: C): ToolStep<S, O>
  /**
   * The tool holds unfinished input (a placed point or a first pick), as opposed to being armed with
   * nothing placed. Actions that would discard it refuse instead of cancelling (Q9).
   */
  drafting(state: S): boolean
  /** Accepted document edit: advance dependent state only after the host committed successfully. */
  committed?(state: S, context: C, previous: S | null): S
  /**
   * Optional: the host could not commit a step's output (the edit was refused with `error`) and
   * keeps the state from before the step; the tool may record the refusal in that state.
   */
  refused?(state: S, error: string): S
}

/** A running tool: which one, and its state between events. */
export interface ToolSession<S> {
  readonly toolId: string
  readonly state: S
}

export type ToolEvent<T = unknown> =
  | { type: 'point'; pointer: ToolPointer<T> }
  | { type: 'key'; key: ToolKey }
  | { type: 'cancel' }

export interface ToolTransition<S, O> {
  /** The session after the event; null when the tool ended or did not start. */
  session: ToolSession<S> | null
  output?: O
  error?: string
  /** The tool used the event (false only for keys it does not handle). */
  consumed: boolean
}

const settle = <S, O>(
  tool: { id: string },
  step: ToolStep<S, O>,
): Omit<ToolTransition<S, O>, 'consumed'> => ({
  session: step.done ? null : { toolId: tool.id, state: step.state },
  ...(step.output !== undefined ? { output: step.output } : {}),
  ...(step.error ? { error: step.error } : {}),
})

/** Starts a tool when it is enabled; otherwise no session and the refusal as the error. */
export function startTool<S, C, O, P, T = unknown>(
  tool: ActiveTool<S, C, O, P, T>,
  context: C,
): ToolTransition<S, O> {
  const enabled = tool.enabled(context)
  if (!enabled.allowed)
    return { session: null, consumed: false, ...(enabled.reason ? { error: enabled.reason } : {}) }
  return { ...settle(tool, tool.begin(context)), consumed: true }
}

/** Applies one event to a running session of `tool`. */
export function stepTool<S, C, O, P, T = unknown>(
  tool: ActiveTool<S, C, O, P, T>,
  session: ToolSession<S>,
  event: ToolEvent<T>,
  context: C,
): ToolTransition<S, O> {
  if (session.toolId !== tool.id) throw new Error(`Session belongs to ${session.toolId}`)
  if (event.type === 'cancel')
    return {
      ...settle(tool, { ...tool.cancel(session.state, context), done: true }),
      consumed: true,
    }
  if (event.type === 'point')
    return { ...settle(tool, tool.onPoint(session.state, event.pointer, context)), consumed: true }
  const step = tool.onKey(session.state, event.key, context)
  return step ? { ...settle(tool, step), consumed: true } : { session, consumed: false }
}
