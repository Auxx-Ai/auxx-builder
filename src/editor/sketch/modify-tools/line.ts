/**
 * Align, Trim/Extend and Offset inside a sketch edit session (TU-MOD-4): the one pair tool and the
 * one Offset tool (`actions/tools/pair.ts`, `actions/tools/offset.ts`) on the session target
 * (`sessionLineTarget`). This file is the session's host for them and holds no edit of its own. It
 * keeps what is the session's:
 *
 * - picking: which lines a step offers (`pickAt`: Align aligns to any visible edge and moves a
 *   sketch line; Trim keeps a sketch line and trims against any edge, or with Single takes any edge
 *   as the boundary and trims a sketch line to it; Offset takes sketch lines, or starts on the
 *   selected segments);
 * - what the overlay draws for a hovered second pick of Align and Trim (`result`): the segments the
 *   click would produce, read from the dry run. The working chains are not replaced on hover;
 * - snapping Offset's point through the inference engine, with its hold and guides;
 * - the distance typed on the canvas, cleared at the pick and after a placement;
 * - Offset on the selected segments: the runs held, the cursor giving the nearest run's segment, one
 *   placement for all of them (SOF7, SOF8);
 * - the stored pointer, snapped again after a typed value or a change of the options, and before
 *   Enter where Enter acts (Offset's point step, or a line already hovered);
 * - one session undo step per result, and the selection when the tool ends
 *   (`policy.endClearsSelection`).
 *
 * The tools' state lives in the session's own fields (`phase`, `first`, `hover`, `live`, `placed`,
 * `offset`, `repeat`, `single`, `result`), which the overlay and the bar read.
 */
import {
  chainSegments,
  closestPointOnCurve,
  type CurveSegment,
  groupSelectedRuns,
  nearestOffsetRun,
  type SketchChain,
} from '../../../geometry/sketch'
import { NUMERIC_TOLERANCE_MM as EPS } from '../../../config/editor-policy'
import type { LinePointer, PairToolId } from '../../actions/line-contracts'
import { offsetDistanceAllowed } from '../../actions/offset-placement'
import { type LineSessionCommit, sessionLineTarget } from '../../actions/session-line-target'
import {
  offsetAwaitsDistance,
  offsetKey,
  offsetPoint,
  offsetPreview,
  offsetPrompt,
  type OffsetToolState,
  type OffsetToolStep,
} from '../../actions/tools/offset'
import { pairKey, pairPoint, pairPreview, type PairState } from '../../actions/tools/pair'
import type { SnapSketchPointer } from '../chain-tool'
import type { SketchSelection } from '../grip-edit'
import { EMPTY_SNAP_HOLD } from '../sketch-inference'
import type { SketchModifyToolKind } from './messages'
import { pickAt, type SketchModifyPick } from './pick'
import {
  pointAt,
  type SketchModifyContext,
  type SketchModifyEvent,
  type SketchModifyState,
  type SketchModifyStep,
  type SketchOffsetRuns,
} from './shared'

/** The session's pick tools: the shared pair tool (Align, Trim) and the shared Offset tool. */
export type SketchLineTool = Extract<SketchModifyToolKind, 'align' | 'trim' | 'offset'>
export const isLineTool = (tool: unknown): tool is SketchLineTool =>
  tool === 'align' || tool === 'trim' || tool === 'offset'

/**
 * The session's selection as the first pick of a starting Align or Trim, or null: the tool then
 * starts with no pick. Taken when the selection is exactly one segment of the working chains and
 * the tool accepts it as a click would (`accepts`: a curved segment is refused). The pick's point
 * is the segment's midpoint, so Trim/Extend to Corner keeps the part with it.
 */
export function preselectedSessionPick(
  tool: PairToolId,
  selection: readonly SketchSelection[],
  chains: readonly SketchChain[],
): SketchModifyPick | null {
  const [selected] = selection
  if (selection.length !== 1 || selected.kind !== 'segment') return null
  const chain = chains.find((candidate) => candidate.id === selected.chainId)
  const segment =
    chain && chainSegments(chain).find((s) => s.startVertexId === selected.startVertexId)
  if (!chain || !segment) return null
  const start = { x: segment.start.x, y: segment.start.y },
    end = { x: segment.end.x, y: segment.end.y }
  const pick: SketchModifyPick = {
    kind: 'session',
    chainId: chain.id,
    startVertexId: segment.startVertexId,
    start,
    end,
    point: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
    ...(segment.curve ? { curve: { ...segment.curve } } : {}),
  }
  const context = { chains, selection, newVertexId: () => '', newChainId: () => '' }
  return sessionLineTarget.accepts(context, tool, null, pick) === null ? pick : null
}

/**
 * The session's selected segments as what Offset starts on (SOF7), with the selection they leave,
 * or null when no segment is selected: selected vertices don't start this. A run covering a whole
 * chain goes the same way and gives what today's whole-chain offset gives.
 */
export function selectedOffsetRuns(
  selection: readonly SketchSelection[],
  chains: readonly SketchChain[],
): { runs: SketchOffsetRuns; selection: SketchSelection[] } | null {
  const refs = selection.flatMap((item) => (item.kind === 'segment' ? [item] : []))
  const runs = groupSelectedRuns(chains, refs)
  if (!runs.length) return null
  const segments = runs.flatMap((run) => {
    const own = chainSegments(chains.find((chain) => chain.id === run.chainId)!)
    return run.startVertexIds.map((id) => own.find((s) => s.startVertexId === id)!)
  })
  return {
    runs: {
      runs,
      segments: segments.map((s) => ({
        start: { x: s.start.x, y: s.start.y },
        end: { x: s.end.x, y: s.end.y },
        ...(s.curve ? { curve: { ...s.curve } } : {}),
      })),
    },
    selection: runs.flatMap((run) =>
      run.startVertexIds.map((startVertexId) => ({
        kind: 'segment' as const,
        chainId: run.chainId,
        startVertexId,
      })),
    ),
  }
}

/**
 * The runs stand while the session still selects them on the working chains. A session Undo in the
 * builder keeps the running tool and clears the selection, so the tool picks by hover again.
 */
function offsetRunsHeld(state: SketchModifyState, context: SketchModifyContext): boolean {
  const selected = new Set(
    context.selection.flatMap((item) =>
      item.kind === 'segment' ? [`${item.chainId}\u0000${item.startVertexId}`] : [],
    ),
  )
  return (state.offsetRuns?.runs ?? []).every((run) => {
    const chain = context.chains.find((candidate) => candidate.id === run.chainId)
    const starts = new Set(chain ? chainSegments(chain).map((s) => s.startVertexId) : [])
    return run.startVertexIds.every(
      (id) => starts.has(id) && selected.has(`${run.chainId}\u0000${id}`),
    )
  })
}

/** Offset without its runs, picking by hover again. */
const withoutOffsetRuns = (state: SketchModifyState): SketchModifyState => ({
  ...state,
  offsetRuns: null,
  selection: [],
  phase: 'first',
  first: null,
  hover: null,
  live: null,
  inference: null,
  preview: null,
  typed: {},
  hold: EMPTY_SNAP_HOLD,
  error: '',
})

/**
 * The run's segment nearest `point` as a pick that carries the runs: Offset's distance and side are
 * read from this segment, and the placement acts on the runs. Null while there is none.
 */
function offsetRunPick(
  runs: SketchOffsetRuns,
  chains: readonly SketchChain[],
  point: { x: number; y: number },
): SketchModifyPick | null {
  const nearest = nearestOffsetRun(chains, runs.runs, point)
  const chain = nearest && chains.find((candidate) => candidate.id === nearest.run.chainId)
  const segment =
    chain && chainSegments(chain).find((s) => s.startVertexId === nearest.startVertexId)
  if (!nearest || !segment) return null
  return {
    kind: 'session',
    chainId: nearest.run.chainId,
    startVertexId: nearest.startVertexId,
    start: { x: segment.start.x, y: segment.start.y },
    end: { x: segment.end.x, y: segment.end.y },
    point: closestPointOnCurve(segment, point).point,
    ...(segment.curve ? { curve: { ...segment.curve } } : {}),
    runs: runs.runs,
  }
}

const pairOf = (state: SketchModifyState): PairState<SketchModifyPick> => ({
  tool: state.tool as PairToolId,
  first: state.first,
  hover: null,
})

/** Trim's Single switch; Align has none. */
const singleOf = (state: SketchModifyState) => state.tool === 'trim' && state.single === true

const pairInput = (state: SketchModifyState, context: SketchModifyContext) => ({
  context,
  options: {
    repeat: state.repeat,
    single: singleOf(state),
    multiple: singleOf(state) && state.multiple === true,
  },
})

/** The Offset tool's state in the session's fields: `second` is its point step. */
const offsetOf = (state: SketchModifyState): OffsetToolState<SketchModifyPick> => ({
  phase: state.phase === 'second' ? 'point' : 'hover',
  pick: state.first,
  hover: state.hover,
  hoverAt: state.pointer?.input ?? null,
  cursor: state.live,
  placed: state.placed,
})

const offsetInput = (state: SketchModifyState, context: SketchModifyContext) => ({
  context,
  options: state.offset,
  ...(state.typed.lengthMm === undefined ? {} : { typedMm: state.typed.lengthMm }),
})

/**
 * The prompt for the current step, from the session target's texts. The session's step is its
 * `phase`, so Align's and Trim's prompt follows it even in a state without its first pick.
 */
export function lineSessionPrompt(state: SketchModifyState): string {
  if (state.tool === 'offset') {
    const awaits = offsetAwaitsDistance({ options: state.offset, typedMm: state.typed.lengthMm })
    if (state.offsetRuns && state.phase === 'first' && !awaits)
      return sessionLineTarget.texts('offset').prompts.onSelection
    return offsetPrompt(sessionLineTarget, offsetOf(state), state.offset, state.typed.lengthMm)
  }
  const prompts = sessionLineTarget.texts(state.tool as PairToolId).prompts
  if (singleOf(state)) return state.phase === 'second' ? prompts.element : prompts.boundary
  return state.phase === 'second' ? prompts.second : prompts.first
}

/** A preview's chains and error into the session state (the error only when there is one). */
function shown(
  next: SketchModifyState,
  preview: { chains: SketchModifyState['preview']; error: string },
): SketchModifyState {
  next.preview = preview.chains
  if (preview.error) next.error = preview.error
  return next
}

const samePoint = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y) <= EPS

/**
 * The segments a click on the hovered second pick would produce, read from the dry run's chains:
 * each session segment among `picks` whose ends differ from the pick's, as it lies in `chains`
 * (Align: the moved segment; Trim: the segments cut or extended to the corner), with its curve.
 */
function resultSegments(
  picks: readonly SketchModifyPick[],
  chains: readonly SketchChain[],
): CurveSegment[] {
  const result: CurveSegment[] = []
  for (const pick of picks) {
    if (pick.kind !== 'session') continue
    const chain = chains.find((c) => c.id === pick.chainId)
    const segment =
      chain && chainSegments(chain).find((s) => s.startVertexId === pick.startVertexId)
    if (!segment || (samePoint(segment.start, pick.start) && samePoint(segment.end, pick.end)))
      continue
    result.push({
      start: { x: segment.start.x, y: segment.start.y },
      end: { x: segment.end.x, y: segment.end.y },
      ...(segment.curve ? { curve: { ...segment.curve } } : {}),
    })
  }
  return result
}

/** Align and Trim: the line under the cursor and, with the first pick made, its preview. */
function pairSample(
  state: SketchModifyState,
  next: SketchModifyState,
  sample: SnapSketchPointer,
  context: SketchModifyContext,
): { state: SketchModifyState; pointer: LinePointer<SketchModifyPick> } {
  // Align aligns to any visible edge and moves a sketch line; Trim keeps a sketch line and trims
  // against any edge; Trim Single takes any edge as its boundary and trims a sketch line to it.
  const edges =
    state.tool === 'trim' && !singleOf(state) ? state.phase === 'second' : state.phase === 'first'
  const hover = pickAt(sample, context.chains, edges)
  const pointer = { phase: 'move' as const, point: sample.input, ...(hover ? { pick: hover } : {}) }
  const input = pairInput(state, context)
  const tool = pairPoint(sessionLineTarget, pairOf(state), pointer, input).state
  const preview = pairPreview(sessionLineTarget, tool, input)
  // The dry run is not drawn in place of the working chains (nothing moves under the cursor): the
  // overlay draws the segments it leaves, and a refusal is the message.
  const changed =
    state.tool === 'trim' && !singleOf(state) ? [tool.first, tool.hover] : [tool.hover]
  const result = Array.isArray(preview)
    ? resultSegments(
        changed.filter((pick): pick is SketchModifyPick => !!pick),
        preview,
      )
    : []
  return {
    pointer,
    state: shown(
      { ...next, hover, inference: null, live: null, result: result.length ? result : null },
      { chains: null, error: preview && !Array.isArray(preview) ? preview.error : '' },
    ),
  }
}

/**
 * Offset: the hovered chain or the snapped point, and the preview. On runs: the run's segment nearest
 * the cursor, wherever the cursor is, stands in for the hovered or picked line.
 */
function offsetSample(
  state: SketchModifyState,
  next: SketchModifyState,
  sample: SnapSketchPointer,
  context: SketchModifyContext,
): {
  state: SketchModifyState
  pointer: LinePointer<SketchModifyPick>
  tool: OffsetToolState<SketchModifyPick>
} {
  let pointer: LinePointer<SketchModifyPick>
  const runs = state.offsetRuns
  // Offset picks session chains only; its second step is a snapped point.
  if (state.phase === 'first') {
    const hover = runs
      ? offsetRunPick(runs, context.chains, sample.input)
      : pickAt(sample, context.chains, false)
    next = { ...next, hover, live: null }
    pointer = { phase: 'move', point: sample.input, ...(hover ? { pick: hover } : {}) }
  } else {
    const inference = pointAt(state, sample, null)
    next = {
      ...next,
      inference,
      live: inference.point,
      hold: inference.hold,
      ...(runs ? { first: offsetRunPick(runs, context.chains, inference.point) } : {}),
    }
    pointer = { phase: 'move', point: inference.point }
  }
  const input = offsetInput(next, context)
  const tool = offsetPoint(sessionLineTarget, offsetOf(next), pointer, input).state
  const preview = offsetPreview(sessionLineTarget, tool, input)
  // On runs the tool starts with the cursor often on the line just selected: no distance yet in
  // Graphical says nothing until a click (which still refuses).
  const atRest = !!runs && !!preview && !offsetDistanceAllowed(preview.distanceMm)
  return {
    pointer,
    tool,
    state: shown(next, {
      chains: preview?.result ?? null,
      error: atRest ? '' : (preview?.error ?? ''),
    }),
  }
}

/**
 * The pick tools' part of the reducer's `withPointer`: `next` is `state` with the sample stored and
 * the message cleared.
 */
export function linePointer(
  state: SketchModifyState,
  next: SketchModifyState,
  sample: SnapSketchPointer,
  context: SketchModifyContext,
): SketchModifyState {
  return state.tool === 'offset'
    ? offsetSample(state, next, sample, context).state
    : pairSample(state, next, sample, context).state
}

/** A new sample or click: what a placement on runs held back is over. */
const settled = (state: SketchModifyState): SketchModifyState =>
  state.offsetPlacedAt ? { ...state, offsetPlacedAt: null } : state

/** `state` with `pointer` (null: the stored one) sampled again. */
function sampled(
  state: SketchModifyState,
  pointer: SnapSketchPointer | null,
  context: SketchModifyContext,
): SketchModifyState {
  const sample = pointer ?? state.pointer
  const next: SketchModifyState = { ...settled(state), pointer: sample, error: '' }
  return sample ? linePointer(state, next, sample, context) : next
}

/** The tool ended: the selection is cleared where the mode's policy says so. */
const ended = (state: SketchModifyState): SketchModifyStep => ({
  state,
  ...(sessionLineTarget.policy.endClearsSelection ? { selection: [] } : {}),
  done: true,
})

/** A click in Align or Trim. */
function pairClick(
  state: SketchModifyState,
  pointer: SnapSketchPointer,
  context: SketchModifyContext,
): SketchModifyStep {
  const next: SketchModifyState = { ...state, pointer, error: '' }
  const sample = pairSample(state, next, pointer, context)
  const current = sample.state
  const refusals = sessionLineTarget.texts(state.tool as PairToolId).refusals
  // A second step without a first pick (not reachable by clicks) asks for the second line.
  if (current.phase === 'second' && !current.first)
    return {
      state: {
        ...current,
        error:
          state.tool === 'align'
            ? refusals.sketchLine
            : singleOf(state)
              ? refusals.element
              : refusals.second,
      },
    }
  const step = pairPoint(
    sessionLineTarget,
    pairOf(current),
    { ...sample.pointer, phase: 'click' },
    pairInput(current, context),
  )
  if (step.commit) {
    const reset = {
      phase: 'first' as const,
      first: null,
      hover: null,
      preview: null,
      result: null,
    }
    // Trim's Single with Multi: the boundary stays and the tool waits for the next line.
    if (!step.done && step.state.first)
      return {
        state: { ...current, hover: null, preview: null, result: null, error: '' },
        chains: step.commit.chains,
      }
    // Repeat on: Align and Trim stay active for the next pair; off: the tool ends.
    return step.done
      ? { ...ended({ ...current, ...reset, error: '' }), chains: step.commit.chains }
      : { state: { ...current, ...reset, error: '' }, chains: step.commit.chains }
  }
  if (step.error !== undefined) return { state: { ...current, error: step.error } }
  return {
    state: {
      ...current,
      phase: 'second',
      first: step.state.first,
      hover: null,
      result: null,
      error: '',
    },
  }
}

/** A step of the Offset tool as the session's, on `current` (the state of this sample). */
function offsetStep(
  current: SketchModifyState,
  from: OffsetToolState<SketchModifyPick>,
  step: OffsetToolStep<SketchModifyPick, LineSessionCommit>,
): SketchModifyStep {
  if (step.commit)
    // One session undo step; the new or moved segments are selected and the tool stays, picking by
    // hover. After a placement on runs the same spot takes no second click (`offsetPlacedAt`).
    return {
      state: {
        ...current,
        ...(current.offsetRuns
          ? {
              offsetRuns: null,
              selection: [],
              offsetPlacedAt: current.pointer?.input ?? null,
            }
          : {}),
        phase: 'first',
        first: null,
        hover: null,
        live: null,
        inference: null,
        preview: null,
        typed: {},
        hold: EMPTY_SNAP_HOLD,
        placed: step.state.placed,
        offset: step.options ?? current.offset,
        error: '',
      },
      chains: step.commit.chains,
      ...(step.commit.selection ? { selection: step.commit.selection } : {}),
    }
  if (step.error !== undefined) return { state: { ...current, error: step.error } }
  if (step.waiting) return { state: current }
  // Graphical's pick: on to the point step, with the canvas distance started afresh.
  if (step.state.phase === 'point' && from.phase === 'hover')
    return {
      state: {
        ...current,
        phase: 'second',
        first: step.state.pick,
        hover: null,
        typed: {},
        error: '',
      },
    }
  // Nothing to place (no line, or no point yet): the session says so.
  return { state: { ...current, error: sessionLineTarget.texts('offset').refusals.pick } }
}

/** A click or Enter in Offset: the stored or given pointer is sampled, then the tool acts. */
function offsetAct(
  state: SketchModifyState,
  pointer: SnapSketchPointer | null,
  act: 'click' | 'enter',
  context: SketchModifyContext,
): SketchModifyStep {
  const at = pointer ?? state.pointer
  const next: SketchModifyState = { ...settled(state), pointer: at, error: '' }
  if (!at)
    // No sample yet: Enter has nothing to place.
    return offsetStep(next, offsetOf(next), { state: offsetOf(next) })
  const sample = offsetSample(state, next, at, context)
  const input = offsetInput(sample.state, context)
  const step =
    act === 'click'
      ? offsetPoint(sessionLineTarget, sample.tool, { ...sample.pointer, phase: 'click' }, input)
      : (offsetKey(sessionLineTarget, sample.tool, 'enter', input) ?? { state: sample.tool })
  return offsetStep(sample.state, sample.tool, step)
}

/** The pick tools' events inside a session (`sketchModifyReducer` hands them here). */
export function lineSessionReducer(
  state: SketchModifyState,
  event: SketchModifyEvent,
  context: SketchModifyContext,
): SketchModifyStep {
  const offset = state.tool === 'offset'
  if (offset && state.offsetRuns && !offsetRunsHeld(state, context))
    state = withoutOffsetRuns(state)
  switch (event.type) {
    case 'move':
      return { state: sampled(state, event.pointer, context) }
    case 'click':
      if (offset && state.offsetPlacedAt && samePoint(event.pointer.input, state.offsetPlacedAt))
        return { state }
      return offset
        ? offsetAct(state, event.pointer, 'click', context)
        : pairClick(state, event.pointer, context)
    case 'enter':
      // On runs with no sample yet there is no side to place on.
      if (offset && state.offsetRuns && !state.pointer) return { state }
      // Enter places in Offset's point step or on a line already hovered; elsewhere it is ignored.
      if (offset && (state.phase === 'second' || state.hover))
        return offsetAct(state, null, 'enter', context)
      return { state }
    case 'type':
      return { state: sampled({ ...state, typed: { ...event.values } }, null, context) }
    case 'type-and-place':
      return lineSessionReducer(
        sampled({ ...state, typed: { ...event.values } }, null, context),
        { type: 'enter' },
        context,
      )
    case 'copy-options':
      // Copy's values, carried for the Copy tool (the session state is one type).
      return { state: { ...state, copy: { ...event.options } } }
    case 'offset-options': {
      const stored: SketchModifyState = { ...state, offset: { ...event.options } }
      // On runs the mode is the step: Graphical sets the distance at once, Numerical has it set.
      const phase = event.options.mode === 'graphical' ? 'second' : 'first'
      return {
        state: sampled(
          stored.offsetRuns && phase !== state.phase
            ? {
                ...stored,
                phase,
                first: null,
                hover: null,
                live: null,
                inference: null,
                preview: null,
                typed: {},
                hold: EMPTY_SNAP_HOLD,
              }
            : stored,
          null,
          context,
        ),
      }
    }
    case 'repeat-options':
      return { state: { ...state, repeat: event.repeat } }
    case 'trim-options': {
      // Only Trim has the switches. Multi changes only what follows a result: nothing is dropped.
      if (state.tool !== 'trim') return { state }
      const multiple = event.multiple ?? state.multiple === true
      if ((state.single === true) === event.single)
        return (state.multiple === true) === multiple
          ? { state }
          : { state: { ...state, multiple } }
      // The first pick was the part to keep, or the boundary: it is dropped with the hover, and
      // the stored pointer is sampled again for the step the tool is back in.
      const restarted: SketchModifyState = {
        ...state,
        single: event.single,
        multiple,
        phase: 'first',
        first: null,
        hover: null,
        preview: null,
        result: null,
        error: '',
      }
      return { state: sampled(restarted, null, context) }
    }
    case 'escape': {
      // Escape steps back, then ends, as from Graphical's pick: the runs go first, in one step
      // whether or not a distance was being set, and the selection with them (SOF7).
      if (offset && state.offsetRuns) return { state: withoutOffsetRuns(state), selection: [] }
      const step = offset
        ? offsetKey(sessionLineTarget, offsetOf(state), 'escape', offsetInput(state, context))
        : pairKey(sessionLineTarget, pairOf(state), 'escape')
      if (!step || step.done) return ended(state)
      // The first pick is dropped; typed values, the preview and the snap hold go with it.
      return {
        state: {
          ...state,
          typed: {},
          preview: null,
          ...(offset ? {} : { result: null }),
          hold: EMPTY_SNAP_HOLD,
          error: '',
          phase: 'first',
          first: null,
        },
      }
    }
    case 'cancel':
      return ended(state)
    default:
      return { state }
  }
}
