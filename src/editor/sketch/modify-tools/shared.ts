/**
 * The session modify tools' state, events and the helpers every tool uses. Split from `tools.ts`
 * unchanged (TU-MOD-0); the tool files read this file, never `tools.ts`.
 */
import { snapRadius } from '../../../config/editor-policy'
import type { Point2 } from '../../../geometry/vec2'
import type { CurveSegment, OffsetRun, SketchChain } from '../../../geometry/sketch'
import type { CopyOptions } from '../../actions/tools/copy-options'
import type { OffsetOptions } from '../../actions/tools/offset-options'
import { inferSnapPoint, type SnapPointInference } from '../../snap/point-inference'
import { carriedSnapSettings, resolveSnapSettings } from '../../snap/settings'
import type { SnapSketchPointer } from '../chain-tool'
import type { SketchSelection } from '../grip-edit'
import type { SketchSnapHold } from '../sketch-inference'
import type { SketchTypedValues } from '../tool-types'
import type { SketchModifyToolKind } from './messages'
import type { SketchMirrorState } from './mirror'
import type { MirrorAxis } from '../../actions/tools/mirror'
import type { SketchModifyPick } from './pick'
import type { SketchRotateState } from './rotate'
import type { SketchScaleState } from './scale'

export type SketchModifyPhase =
  | 'select'
  | 'base'
  | 'destination'
  | 'origin'
  | 'reference'
  | 'angle'
  | 'factor'
  | 'first'
  | 'second'

/**
 * Offset started on the session's selected segments: the runs it acts on and their segments as they
 * lie, which the overlay draws.
 */
export interface SketchOffsetRuns {
  runs: readonly OffsetRun[]
  segments: readonly CurveSegment[]
}

export interface SketchModifyState {
  tool: SketchModifyToolKind
  phase: SketchModifyPhase
  /** Move, Copy, Array, Rotate, Scale: the items acted on, fixed when the selection step ends. */
  selection: SketchSelection[]
  /** Move, Copy, Array: the base point; Rotate and Scale: the origin. */
  base: Point2 | null
  /** Rotate: unit reference direction from the origin (null: angles count from 0). */
  reference: Point2 | null
  pointer: SnapSketchPointer | null
  inference: SnapPointInference | null
  /** The point the next click places (destination, reference or angle point; typed applied). */
  live: Point2 | null
  hold: SketchSnapHold
  /**
   * Move, Copy, Array: distance and direction; Rotate: `angleDegrees` is the rotation; Scale:
   * `factor` is the held factor.
   */
  typed: SketchTypedValues
  /** Array: items in the row including the original (2–100), and whether the distance is the span. */
  array: { count: number; fit: boolean }
  /** Align: the line to align to; Trim: the first kept portion, or with `single` the boundary. */
  first: SketchModifyPick | null
  /** The line under the cursor in a pick phase. */
  hover: SketchModifyPick | null
  /**
   * The working chains as the next click would leave them, drawn in place of the working chains.
   * Align and Trim never set it (their hover leaves the working chains as drawn): see `result`.
   */
  preview: SketchChain[] | null
  /**
   * Align and Trim, with the first pick made and a second pick under the cursor that the click
   * would take: the segments the click would produce, for the overlay to draw dashed on top of the
   * unchanged working chains. Align: the moved segment at its result. Trim: each picked segment
   * that changes, from its kept end to the corner (two, or with `single` the second pick alone), a
   * curved one with its curve. Null, or absent in a state no pick tool has sampled: nothing to
   * draw (no hover, or a refusal, which is `error`).
   */
  result?: CurveSegment[] | null
  /** Copy and Offset: placements so far (Copy: Escape after one ends the tool). */
  placed: number
  /** Copy: From and Multiple (the editor's remembered values, `copy-options`). */
  copy: CopyOptions
  /** Copy: the copies placed so far (selected when Copy ends). */
  copies?: SketchSelection[]
  /**
   * Move, Copy, Array: the tool started on an eligible selection, so Escape from the base point
   * ends it instead of asking for a selection (`MoveMachineState.preselected`; Rotate, Scale and
   * Mirror keep it in their own machine state).
   */
  preselected?: boolean
  /** Offset: mode, distance and Copy switch (the editor's Offset options). */
  offset: OffsetOptions
  /**
   * Offset: the selected segments it started on (SOF7). Numerical: `hover` is the run's segment
   * nearest the cursor, phase `first`. Graphical: `first` is, phase `second`. Null or absent: Offset
   * picks a chain by hover or click, the whole chain.
   */
  offsetRuns?: SketchOffsetRuns | null
  /**
   * Offset: where the cursor stood at a placement on runs, until it next moves. A click there takes
   * nothing, so a second click can't stack an offset that was never shown.
   */
  offsetPlacedAt?: Point2 | null
  /** Mirror (MM, DM): the shared Mirror tool's state and the Copy switch; null for the others. */
  mirror: SketchMirrorState | null
  /** Rotate: the shared Rotate tool's state (TU-MOD-3); absent for the others. */
  rotate?: SketchRotateState
  /** Scale: the shared Scale tool's state; absent for the others. */
  scale?: SketchScaleState
  /**
   * Align and Trim: the Repeat switch (on: stay active for the next pair; off: the tool ends after
   * one result). Starts at `SKETCH_SESSION_POLICY.repeatDefault`, then the editor's remembered
   * value (`repeat-options`; TU-LINE-4). False for the other tools, which never read it.
   */
  repeat: boolean
  /**
   * Trim: the Single switch (`trim-options`). On: the first pick is only the boundary (a sketch
   * line or any visible edge) and never changes, and the second pick is the sketch line that is
   * trimmed or extended to it. Off or absent: Trim/Extend to Corner. Never read by the other tools.
   */
  single?: boolean
  /**
   * Trim with `single`: the Multi switch (`trim-options`). On: the boundary stays after each
   * result, so one sketch line after another is trimmed or extended to it; Escape drops it.
   */
  multiple?: boolean
  error: string
}

export type SketchModifyEvent =
  | { type: 'move'; pointer: SnapSketchPointer }
  | { type: 'click'; pointer: SnapSketchPointer; detail?: number }
  | { type: 'double-click' }
  | { type: 'enter' }
  | { type: 'escape' }
  | { type: 'cancel' }
  | { type: 'cycle'; reverse: boolean }
  | { type: 'type'; values: SketchTypedValues }
  | { type: 'type-and-place'; values: SketchTypedValues }
  | { type: 'array-options'; count?: number; fit?: boolean }
  | { type: 'offset-options'; options: OffsetOptions }
  /** Copy's From and Multiple (the editor's remembered values). */
  | { type: 'copy-options'; options: CopyOptions }
  /**
   * Mirror's Copy switch (the editor's remembered value) and its axis mode (Pick or Draw, the
   * bar's K and D); an absent value is kept.
   */
  | { type: 'mirror-options'; copy?: boolean; axis?: MirrorAxis }
  /** Align's and Trim's Repeat switch (the editor's remembered value; TU-LINE-4). */
  | { type: 'repeat-options'; repeat: boolean }
  /**
   * Trim's Single switch (the editor's remembered value). A change with the first pick made drops
   * that pick, which means something else in each state (the part to keep, or the boundary).
   */
  | { type: 'trim-options'; single: boolean; multiple?: boolean }

export interface SketchModifyContext {
  chains: readonly SketchChain[]
  /** The session selection now (read when the selection step ends). */
  selection: readonly SketchSelection[]
  newVertexId: () => string
  newChainId: () => string
  /** The session's policy allows open lines (Split: only there a piece can be cut out). */
  openChains?: boolean
  /** The session's axis line, when it has one (a revolve's profile; Split refuses it). */
  axisChainId?: string
}

export interface SketchModifyStep {
  state: SketchModifyState
  /** Replacement working chains: one session undo step. */
  chains?: SketchChain[]
  /** Replacement session selection. */
  selection?: SketchSelection[]
  /** The tool ended; the session returns to Modify. */
  done?: boolean
}

/** What Escape clears when it steps back (`escape` in `tools.ts` builds it once per event). */
export type SketchModifyEscapeReset = Pick<
  SketchModifyState,
  'typed' | 'preview' | 'hold' | 'error'
>

const transformTool = (tool: SketchModifyToolKind) =>
  tool === 'move' || tool === 'copy' || tool === 'array' || tool === 'rotate' || tool === 'scale'
const firstPointPhase = (tool: SketchModifyToolKind): SketchModifyPhase =>
  tool === 'rotate' || tool === 'scale' ? 'origin' : 'base'

/**
 * A snapped point with the editor tools' snap defaults: Move's (45° attract from the base point)
 * for Move, Copy and Array and every first point; Rotate's (15° steps from the picked reference)
 * for its directions. Scale passes no `start`, so each of its points snaps as a first point does.
 */
function pointAt(state: SketchModifyState, pointer: SnapSketchPointer, start: Point2 | null) {
  const tool = state.tool === 'rotate' && start ? 'rotate' : 'move'
  return inferSnapPoint({
    input: pointer.input,
    radiusMm: snapRadius(pointer.mmPerPixel),
    settings: carriedSnapSettings(tool, pointer) ?? resolveSnapSettings(tool),
    start,
    reference: state.reference,
    targets: pointer.targets,
    hold: state.hold,
    acquired: pointer.acquired,
  })
}

/** Preview ids never reach the session (a committed copy takes ids from the context). */
function previewIds() {
  let n = 0
  return { newVertexId: () => `preview-v${++n}`, newChainId: () => `preview-c${++n}` }
}

const replaceChain = (chains: readonly SketchChain[], next: SketchChain) =>
  chains.map((chain) => (chain.id === next.id ? next : chain))

export { firstPointPhase, pointAt, previewIds, replaceChain, transformTool }
