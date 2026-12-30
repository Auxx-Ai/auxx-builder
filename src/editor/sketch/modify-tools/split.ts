/**
 * Split inside a sketch edit session (TU-MOD-5): the one Split tool (`actions/tools/split.ts`) on
 * the session target (`sessionSplitTarget`). This file is the session's host for it: it finds the
 * session line under the cursor (`pickAt`, the session's own lines only), snaps the point on it
 * with the inference engine, keeps the tool's state in the session state's existing fields
 * (`first`, `hover`, the steps `first`/`second`, `base` for the marker at the first point,
 * `preview` for the chains a cut would leave) and turns the tool's steps into session steps (one
 * session undo step for the split or the cut). No split logic of its own.
 */
import { snapRadius, SPLIT_SAME_POINT_MM } from '../../../config/editor-policy'
import { distance, lineIntersection, projectPointOnSegment } from '../../../geometry/vec2'
import {
  chainSegments,
  closestPointOnCurve,
  intersectCurves,
  type SketchChain,
} from '../../../geometry/sketch'
import type { LineSessionCommit } from '../../actions/session-line-target'
import type { SessionTargetContext } from '../../actions/session-target'
import { sessionSplitTarget } from '../../actions/session-split-target'
import {
  splitCutPreview,
  splitKey,
  splitPoint,
  splitPrompt,
  type SplitToolState,
  type SplitToolStep,
} from '../../actions/tools/split'
import type { SessionChainPick } from '../../line-kinds/tools/session-chain'
import type { SnapPointTarget } from '../../snap/inference'
import { inferSnapPoint, type SnapPointInference } from '../../snap/point-inference'
import { carriedSnapSettings, resolveSnapSettings } from '../../snap/settings'
import type { SnapSketchPointer } from '../chain-tool'
import { EMPTY_SNAP_HOLD } from '../sketch-inference'
import { pickAt } from './pick'
import type { SketchModifyEvent, SketchModifyState, SketchModifyStep } from './shared'

/** A snapped point this close to the picked segment (millimetres) lies on it. */
const ON_LINE_MM = 1e-6

type Machine = SplitToolState<SessionChainPick>

/**
 * The tool's state, read from the session state (a first pick is always a session line). The
 * session state's `hover` is the line under the cursor in both steps (the overlay highlights it);
 * the tool's own hover exists only after the first point.
 */
function machineOf(state: SketchModifyState): Machine {
  const first = state.first?.kind === 'session' ? state.first : null
  return { first, hover: first && state.hover?.kind === 'session' ? state.hover : null }
}

/** Whether the segment of `pick` is still among the working chains (a session undo may remove it). */
const exists = (chains: readonly SketchChain[], pick: SessionChainPick) => {
  const chain = chains.find((c) => c.id === pick.chainId)
  if (!chain) return false
  const index = chain.vertices.findIndex((v) => v.id === pick.startVertexId)
  return index >= 0 && (chain.closed || index < chain.vertices.length - 1)
}

/** The session state without a first point (the idle step). */
const idle = (state: SketchModifyState): SketchModifyState => ({
  ...state,
  phase: 'first',
  first: null,
  hover: null,
  base: null,
  live: null,
  inference: null,
  preview: null,
  hold: EMPTY_SNAP_HOLD,
  error: '',
})

/**
 * Where the session's other segments cross the picked one, as point targets for the inference
 * engine (kind `intersection`: the engine's radius, order, glyph and the user's snap switch apply).
 * A crossing counts when it lies on both segments; parallel and collinear segments have none.
 */
function crossings(pick: SessionChainPick, chains: readonly SketchChain[]): SnapPointTarget[] {
  const targets: SnapPointTarget[] = []
  const within = (t: number, lengthMm: number) =>
    t * lengthMm >= -ON_LINE_MM && (t - 1) * lengthMm <= ON_LINE_MM
  const own = distance(pick.start, pick.end)
  for (const chain of chains)
    for (const segment of chainSegments(chain)) {
      if (chain.id === pick.chainId && segment.startVertexId === pick.startVertexId) continue
      // A curve on either side: the crossings on the true curves (sketch curves).
      if (pick.curve || segment.curve) {
        for (const hit of intersectCurves(pick, segment).hits)
          targets.push({
            key: `split-crossing:${chain.id}:${segment.startVertexId}:${hit.t}`,
            point: hit.point,
            kind: 'intersection',
          })
        continue
      }
      const hit = lineIntersection(pick.start, pick.end, segment.start, segment.end)
      if (!hit || !within(hit.t, own)) continue
      if (!within(hit.u, distance(segment.start, segment.end))) continue
      targets.push({
        key: `split-crossing:${chain.id}:${segment.startVertexId}`,
        point: hit.point,
        kind: 'intersection',
      })
    }
  return targets
}

/**
 * The session line under the cursor with the point on it: the snapped point of the inference
 * engine (Move's settings, over the targets the session offers, vertices and midpoints, and the
 * crossings of the picked segment with the session's other segments) when it lies on that segment,
 * else the cursor's projection onto it.
 */
function picked(
  state: SketchModifyState,
  pointer: SnapSketchPointer,
  chains: readonly SketchChain[],
): { pick: SessionChainPick; inference: SnapPointInference | null } | null {
  const pick = pickAt(pointer, chains, false)
  if (pick?.kind !== 'session') return null
  const inference = inferSnapPoint({
    input: pointer.input,
    radiusMm: snapRadius(pointer.mmPerPixel),
    settings: carriedSnapSettings('move', pointer) ?? resolveSnapSettings('move'),
    start: null,
    reference: null,
    targets: {
      ...pointer.targets,
      points: [...pointer.targets.points, ...crossings(pick, chains)],
    },
    hold: state.hold,
    acquired: pointer.acquired,
  })
  const onLine = pick.curve
    ? closestPointOnCurve(pick, inference.point)
    : projectPointOnSegment(inference.point, pick.start, pick.end)
  if (onLine.distance > ON_LINE_MM) return { pick, inference: null }
  return { pick: { ...pick, point: onLine.point }, inference }
}

/** The session step of a tool step: its commit as one undo step, or the state it leaves. */
function settle(
  state: SketchModifyState,
  step: SplitToolStep<SessionChainPick, LineSessionCommit>,
  context: SessionTargetContext,
): SketchModifyStep {
  if (step.commit)
    return {
      state: idle(state),
      chains: step.commit.chains,
      selection: step.commit.selection ?? [],
      done: true,
    }
  const { first, hover } = step.state
  // A hover on the first point previews nothing: a click there splits, it does not cut.
  const cutting =
    first && hover && distance(first.point, hover.point) > SPLIT_SAME_POINT_MM
      ? splitCutPreview(sessionSplitTarget, step.state, context)
      : null
  return {
    state: {
      ...state,
      phase: first ? 'second' : 'first',
      first,
      // The marker at the first point (the overlay draws `base`).
      base: first ? first.point : null,
      preview: cutting,
      error: step.error ?? '',
    },
  }
}

/** The status prompt of the session's Split. */
export const splitSessionPrompt = (state: SketchModifyState): string =>
  splitPrompt(sessionSplitTarget, machineOf(state))

/** Split's events inside a session (`sketchModifyReducer` hands them here). */
export function splitSessionReducer(
  current: SketchModifyState,
  event: SketchModifyEvent,
  context: SessionTargetContext,
): SketchModifyStep {
  // A first point whose segment a session undo removed is dropped.
  const state =
    current.first?.kind === 'session' && !exists(context.chains, current.first)
      ? idle(current)
      : current
  const machine = machineOf(state)
  switch (event.type) {
    case 'move':
    case 'click': {
      const found = picked(state, event.pointer, context.chains)
      // The cursor shows the snap before the first point; after it the preview shows the cut.
      const shown = !machine.first && found?.inference ? found.inference : null
      const next: SketchModifyState = {
        ...state,
        pointer: event.pointer,
        hover: found?.pick ?? null,
        inference: shown,
        live: shown ? found!.pick.point : null,
        hold: found?.inference ? found.inference.hold : EMPTY_SNAP_HOLD,
      }
      const step = splitPoint(
        sessionSplitTarget,
        machine,
        {
          phase: event.type,
          point: found?.pick.point ?? event.pointer.input,
          ...(found ? { pick: found.pick } : {}),
        },
        context,
      )
      // A placed first point starts the hold afresh and hides the cursor's snap.
      const placed = !machine.first && !!step.state.first
      return settle(
        placed ? { ...next, hold: EMPTY_SNAP_HOLD, inference: null, live: null } : next,
        step,
        context,
      )
    }
    case 'enter': {
      const step = splitKey(sessionSplitTarget, machine, 'enter', context)
      return step ? settle(state, step, context) : { state }
    }
    case 'escape': {
      const step = splitKey(sessionSplitTarget, machine, 'escape', context)!
      // Ending the tool clears the session selection, as Align and Trim do.
      if (step.done) return { state, selection: [], done: true }
      return { state: idle(state) }
    }
    case 'cancel':
      return { state, selection: [], done: true }
    default:
      return { state }
  }
}
