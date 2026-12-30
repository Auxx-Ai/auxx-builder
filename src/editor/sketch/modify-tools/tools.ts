/**
 * Modify tools inside a sketch edit session: Move, Copy, Array, Rotate, Scale, Align, Trim/Extend
 * and Offset on the session selection and the working chains. One pure reducer in the shape of the
 * drawing tools; the machine (`../controller.ts`) feeds it the working chains and the session
 * selection and applies each committed result as one session undo step. Nothing here knows a record
 * type.
 *
 * Every tool is a shared tool written once for the model and for sessions, hosted in its own file
 * here (`move.ts`, `rotate.ts`, `scale.ts`, `mirror.ts`, `line.ts`, `split.ts`); this file holds the idle
 * state, the dispatch and what is stored for every tool.
 *
 * Phases mirror the editor tools: Move, Copy and Array select → base → destination; Rotate select →
 * origin → reference (optional) → angle; Scale select → origin → reference length (optional) →
 * factor; Align first (the line to align to) → second (the session line that moves); Trim/Extend
 * first → second (the two portions to keep); Offset first (the chain under the cursor: Numerical
 * places on the click) → second (Graphical: the point that sets distance and side). Offset with
 * segments selected starts on them: Numerical in first with the cursor giving the side, Graphical
 * straight in second.
 */
import type { SketchChain } from '../../../geometry/sketch'
import { mirrorPrompt } from '../../actions/tools/mirror'
import { sessionChainsTarget } from '../../actions/session-target'
import { SKETCH_SESSION_POLICY } from '../../actions/session-modify-policy'
import { ARRAY_MAX_COUNT, ARRAY_MIN_COUNT, DEFAULT_ARRAY_OPTIONS } from '../../actions/tools/array'
import { DEFAULT_COPY_OPTIONS } from '../../actions/tools/copy-options'
import { DEFAULT_OFFSET_OPTIONS } from '../../actions/tools/offset-options'
import type { SnapSketchPointer } from '../chain-tool'
import type { SketchSelection } from '../grip-edit'
import { EMPTY_SNAP_HOLD } from '../sketch-inference'
import type { SketchModifyToolKind } from './messages'
import { initialMirror, isMirrorTool, mirrorSessionReducer } from './mirror'
import { isMoveTool, moveSessionBegin, moveSessionPrompt, moveSessionReducer } from './move'
import {
  isLineTool,
  linePointer,
  lineSessionPrompt,
  lineSessionReducer,
  preselectedSessionPick,
  selectedOffsetRuns,
} from './line'
import { initialRotate, rotateSessionPrompt, rotateSessionReducer } from './rotate'
import { initialScale, scaleSessionPrompt, scaleSessionReducer } from './scale'
import { splitSessionPrompt, splitSessionReducer } from './split'
import {
  firstPointPhase,
  transformTool,
  type SketchModifyContext,
  type SketchModifyEvent,
  type SketchModifyState,
  type SketchModifyStep,
} from './shared'

export * from './messages'
export type { SketchModifyPick } from './pick'
export { isMirrorTool, type SketchMirrorState, type SketchMirrorTool } from './mirror'
export type {
  SketchModifyContext,
  SketchModifyEvent,
  SketchModifyPhase,
  SketchModifyState,
  SketchModifyStep,
  SketchOffsetRuns,
} from './shared'
export { alignSegment } from './align'
export { offsetSessionChain } from './offset'
export { modifyRotationDegrees } from './rotate'
export { modifyScaleFactor, modifyScaleLines } from './scale'
export { trimToCorner } from './trim'

/**
 * The idle state of a modify tool. Move, Copy, Array, Rotate and Scale start from `selection` (skipping the
 * selection step when it holds anything); Align and Trim work by picks and start with none, or,
 * with `chains` and exactly one straight segment selected, with that segment as their first pick
 * (`preselectedSessionPick`; the session selection itself is cleared as before). Offset, with
 * `chains` and segments selected, starts on those segments and keeps them selected
 * (`selectedOffsetRuns`, SOF7); selected vertices alone don't start this, and without either it
 * picks by hover with the selection cleared.
 *
 * `chains` (the session's working chains; the session passes them): Move, Copy and Array start
 * through the shared tool, which checks the selection where the mode's policy says so
 * (`beginChecksSelection`) and then stays in the selection step with the reason as the message.
 * Without them nothing can be checked and any selection starts at the base point.
 *
 * `pointer`: where the cursor already stands, if the session knows: Offset on runs then previews at
 * once. Otherwise it does at the first pointer move.
 */
export function initialModifyTool(
  tool: SketchModifyToolKind,
  selection: readonly SketchSelection[] = [],
  chains?: readonly SketchChain[],
  pointer?: SnapSketchPointer | null,
): SketchModifyState {
  const transforming = transformTool(tool)
  const mirror = isMirrorTool(tool) ? initialMirror(tool, selection) : null
  const begun = isMoveTool(tool) && chains ? moveSessionBegin(tool, selection, chains) : null
  const first =
    (tool === 'align' || tool === 'trim') && chains
      ? preselectedSessionPick(tool, selection, chains)
      : null
  const offsetRuns = tool === 'offset' && chains ? selectedOffsetRuns(selection, chains) : null
  const phase = begun
    ? begun.phase
    : transforming
      ? selection.length
        ? firstPointPhase(tool)
        : 'select'
      : first
        ? 'second'
        : 'first'
  const state: SketchModifyState = {
    tool,
    phase,
    selection: transforming ? [...selection] : (offsetRuns?.selection ?? []),
    base: null,
    reference: null,
    pointer: null,
    inference: null,
    live: null,
    hold: EMPTY_SNAP_HOLD,
    typed: {},
    array: { count: DEFAULT_ARRAY_OPTIONS.count, fit: false },
    first,
    hover: null,
    preview: null,
    placed: 0,
    copy: { ...DEFAULT_COPY_OPTIONS },
    offset: { ...DEFAULT_OFFSET_OPTIONS },
    mirror: null,
    repeat: tool === 'align' || tool === 'trim' ? SKETCH_SESSION_POLICY.repeatDefault[tool] : false,
    error: begun?.error ?? '',
    ...mirror,
    ...(tool === 'rotate' ? { rotate: initialRotate(selection) } : {}),
    ...(tool === 'scale' ? { scale: initialScale(selection) } : {}),
    ...(offsetRuns ? { offsetRuns: offsetRuns.runs } : {}),
    // Move, Copy and Array started on the selection: Escape from the base point ends them.
    ...(isMoveTool(tool) && phase !== 'select' ? { preselected: true } : {}),
  }
  if (!offsetRuns || !chains || !pointer) return state
  return lineSessionReducer(
    state,
    { type: 'move', pointer },
    { chains, selection: state.selection, newVertexId: () => '', newChainId: () => '' },
  ).state
}

/**
 * True while the tool holds unfinished input (a picked base, origin or first line, Offset's
 * selected segments).
 */
export const modifyToolBusy = (state: SketchModifyState) =>
  !!state.offsetRuns ||
  state.phase === 'destination' ||
  state.phase === 'reference' ||
  state.phase === 'angle' ||
  state.phase === 'factor' ||
  state.phase === 'second'

/** Whether the session's own selection gestures (clicks, marquee) act now: the selection step. */
export const modifyToolSelecting = (state: SketchModifyState) => state.phase === 'select'

/** The status prompt for the current step. */
export function sketchModifyPrompt(state: SketchModifyState): string {
  if (isLineTool(state.tool)) return lineSessionPrompt(state)
  if (state.mirror) return mirrorPrompt(sessionChainsTarget, state.mirror.machine)
  if (state.rotate) return rotateSessionPrompt(state)
  if (state.scale) return scaleSessionPrompt(state)
  if (state.tool === 'split') return splitSessionPrompt(state)
  if (isMoveTool(state.tool)) return moveSessionPrompt(state)
  // Every tool is one of the shared tools above.
  return ''
}

export function sketchModifyReducer(
  state: SketchModifyState,
  event: SketchModifyEvent,
  context: SketchModifyContext,
): SketchModifyStep {
  // Align, Trim and Offset are the shared pick tools on the session target (TU-MOD-4). Array's
  // options stay below: they are stored for every tool and sample the pointer again.
  if (isLineTool(state.tool) && event.type !== 'array-options')
    return lineSessionReducer(state, event, context)
  // Mirror is the shared tool on the session target, not a case of this reducer (TU-MOD-1).
  if (state.mirror) return mirrorSessionReducer(state, event, context)
  // So is Rotate (TU-MOD-3).
  if (state.rotate) return rotateSessionReducer(state, event, context)
  // And Scale.
  if (state.scale) return scaleSessionReducer(state, event, context)
  // And Split (TU-MOD-5).
  if (state.tool === 'split') return splitSessionReducer(state, event, context)
  // And Move, Copy and Array (TU-MOD-2).
  if (isMoveTool(state.tool)) return moveSessionReducer(state, event, context)
  // What is left is Array's options while Align, Trim or Offset runs: stored, and the pointer
  // sampled again by the pick tools' host.
  if (event.type !== 'array-options') return { state }
  const count =
    event.count === undefined
      ? state.array.count
      : Math.round(Math.min(ARRAY_MAX_COUNT, Math.max(ARRAY_MIN_COUNT, event.count)))
  if (!Number.isFinite(count)) return { state }
  const stored: SketchModifyState = {
    ...state,
    array: { count, fit: event.fit ?? state.array.fit },
  }
  const next: SketchModifyState = { ...stored, error: '' }
  if (!stored.pointer || !isLineTool(stored.tool)) return { state: next }
  return { state: linePointer(stored, next, stored.pointer, context) }
}
