/**
 * The sketch dimension tool of an edit session (DI inside a session): pick a first reference (the
 * anchor), a second one, then place the dimension line. The references are the session's own
 * vertices and segments and, when the consumer hands any over, its outside lines
 * (`SketchPointer.outsideLines`). Tab/Shift+Tab cycles the candidates under the cursor. A second
 * click on the same segment, or Enter after a segment, dimensions its length. Each placed dimension
 * is one session undo step and the tool stays on for the next (Repeat); Escape steps back through
 * the picks, then leaves the tool.
 *
 * Strings: a second pick that gives a linear dimension goes on to the `extend` step instead of
 * placing. The dimension line follows the cursor; a click on another reference compatible with the
 * measured direction adds it, a click on one already picked removes it, and a click anywhere else
 * (or Enter, at the line's current offset) places one linear dimension per neighbouring pair of the
 * references ordered along the direction, all on one line, as one session undo step. Each segment's
 * anchor `a` is the reference nearer the first pick. Two picks give exactly the one dimension they
 * gave before. Escape removes the last pick; with two left it goes back to the second pick.
 * `continueSketchDimension` enters the step from the end of an existing string with its line
 * locked, and the `split` step takes the one pick of Split.
 *
 * Kinds: the tool reads its Kind (`type`, the bar's Kind field) instead of inferring the kind from
 * the picks, and offers only what the kind measures:
 * - Linear: vertices, straight segments and outside lines; two parallel lines, a vertex and a line,
 *   two vertices (with the axis), or the same segment again or Enter for its length. A second line
 *   that is not parallel is refused.
 * - Angular: two straight segments of the sketch that are not parallel (the saved angular sketch
 *   dimension names two segments only, so outside lines are not offered).
 * - Radius, Diameter, Arc length: one arc (curved segments only; a half-ellipse is refused), then
 *   the placement of its leader or dimension arc.
 * A change of kind clears the picks and restarts at the first pick (`withSketchDimensionKind`);
 * the kind stays for the next dimension (Repeat).
 *
 * Pure: the reducer reads the working chains it is given and returns the placed dimension; the
 * machine (`controller.ts`) adds it to the session. Which picks give which dimension, and every
 * refusal text, is `placeSketchDimension` (`./dimensions`).
 */
import { closestPointOnCurve } from '../../geometry/sketch/curves'
import { distance, type Point2 } from '../../geometry/vec2'
import { isParallel } from '../../geometry/predicates'
import { NUMERIC_TOLERANCE_MM as EPS } from '../../config/editor-policy'
import {
  sameSketchDimensionRef,
  type SketchDimension,
  type SketchDimensionRef,
} from '../../model/sketch'
import {
  chainSegments,
  dot,
  perpendicular,
  pointSegmentDistance,
  sub,
  type SketchChain,
} from '../../geometry/sketch'
import {
  isSketchSpanMeasure,
  measureSketchDimension,
  sketchDimensionRefGeometry,
  sketchDimensionString,
  sketchStringSegment,
  type OutsideLineResolver,
  type SketchDimensionRefGeometry,
} from '../../geometry/sketch/dimensions'
import { placeSketchDimension, SKETCH_DIMENSION_MESSAGES } from './dimensions'
import { pickToleranceMm } from './pick-tool'
import type { SketchOutsideLine, SketchPointer, SketchToolEnv } from './tool-types'
import {
  DEFAULT_DIMENSION_TOOL_KIND,
  DIMENSION_KIND_MESSAGES,
  isCurveDimensionToolKind,
  type DimensionToolKind,
} from '../dimension-tool-kinds'

/** The tool's id among the session's tools (`SketchActiveTool`) and its action (`dimension`). */
export const SKETCH_DIMENSION_TOOL = 'dimension'
export const SKETCH_DIMENSION_LABEL = 'Dimension'

/** A click on nothing in the first step. */
export const NO_DIMENSION_REFERENCE_MESSAGE = 'Pick a line or point of the sketch.'
/** A click on nothing in the first step of an angular dimension. */
export const NO_ANGLE_LINE_MESSAGE = 'Pick a line of the sketch.'
/** A click on nothing in the first step of a radius, diameter or arc length. */
export const NO_ARC_MESSAGE = 'Pick an arc of the sketch.'
/** A curve type in a sketch without arcs. */
export const NO_SKETCH_ARCS_MESSAGE = 'No arcs to dimension in this sketch.'

/** Id of the dimension shown before it is placed (never added to the session). */
export const PENDING_SKETCH_DIMENSION_ID = 'pending'

/** The extend step: a pick at a position the string already has (zero separation). */
export const SKETCH_STRING_ZERO_MESSAGE = 'That position is already in the dimension.'

/** A reference under the cursor. */
export interface SketchDimensionCandidate {
  ref: SketchDimensionRef
  /** What it is on the plane: a vertex as a point, a segment or an outside line as a line. */
  geometry: SketchDimensionRefGeometry
  distanceMm: number
  /** An outside line's name, when its consumer gave one. */
  label?: string
}

/**
 * `extend`: a linear dimension's picks, more may be added (a string). `split`: the one pick of
 * Split on dimension `splitId`.
 */
export type SketchDimensionPhase = 'first' | 'second' | 'extend' | 'place' | 'split'

/** The picks of the extend step (a linear string). */
export interface SketchDimensionStringPicks {
  /** Every reference picked, in picking order; the first is the side every anchor faces. */
  refs: SketchDimensionRef[]
  /**
   * The measured direction (unit), locked from the third pick on and when continuing a string.
   * Null with two picks: the pair's own dimension gives it (two vertices choose their axis by
   * where the line is, as before).
   */
  direction: Point2 | null
  /** A point the dimension line passes through: the cursor, away from compatible references. */
  line: Point2
  /** Continue from an end: the line stays on the string's line and the first pick stays. */
  locked: boolean
  /** Continue: later picks lie on this side of the first along `direction` (0: either side). */
  side: 1 | -1 | 0
}

export interface SketchDimensionToolState {
  tool: typeof SKETCH_DIMENSION_TOOL
  phase: SketchDimensionPhase
  candidates: SketchDimensionCandidate[]
  index: number
  /** Cursor position where the current candidate list was built (cycle reset beyond it). */
  anchor: Point2 | null
  pointer: SketchPointer | null
  /** The first pick (the anchor) and where it was clicked. */
  first: { ref: SketchDimensionRef; at: Point2 } | null
  /** The second pick; null while placing a segment's length. */
  second: SketchDimensionRef | null
  /**
   * The dimension the picks and the cursor give now: over a compatible second reference, and while
   * placing. Null when they give none.
   */
  pending: SketchDimension | null
  /** The extend step: the other segments of the pending string, in order after `pending`. */
  pendingMore: SketchDimension[]
  /** The extend step's picks; null in the other steps. */
  string: SketchDimensionStringPicks | null
  /** The split step: the dimension Split divides. */
  splitId: string | null
  /** The Kind the tool measures (the bar's Kind field); Linear unless chosen. */
  type: DimensionToolKind
  error: string
}

export type SketchDimensionToolEvent =
  | { type: 'move'; pointer: SketchPointer }
  | { type: 'click'; pointer: SketchPointer }
  | { type: 'cycle'; reverse: boolean }
  | { type: 'enter' }
  | { type: 'escape' }
  | { type: 'cancel' }

export interface SketchDimensionToolEnv extends SketchToolEnv {
  /** The session's working chains. */
  chains: readonly SketchChain[]
}

export interface SketchDimensionToolStep {
  state: SketchDimensionToolState
  /** The placed dimensions (one, or a string's segments): the session adds them as one undo step. */
  dimensions?: SketchDimension[]
  /** The split step's pick: the session splits `id` at `reference` (`splitSketchDimension`). */
  split?: { id: string; reference: SketchDimensionRef }
  /** The tool ended (Escape on the first step, or canceled); the session returns to Modify. */
  done?: boolean
}

export function initialSketchDimensionTool(
  type: DimensionToolKind = DEFAULT_DIMENSION_TOOL_KIND,
): SketchDimensionToolState {
  return {
    tool: SKETCH_DIMENSION_TOOL,
    phase: 'first',
    candidates: [],
    index: 0,
    anchor: null,
    pointer: null,
    first: null,
    second: null,
    pending: null,
    pendingMore: [],
    string: null,
    splitId: null,
    type,
    error: '',
  }
}

/** Whether a tool state is the dimension tool's. */
export const isSketchDimensionToolState = (
  state: { tool: string } | null | undefined,
): state is SketchDimensionToolState => state?.tool === SKETCH_DIMENSION_TOOL

/** True while the tool holds a pick. */
export const sketchDimensionToolBusy = (state: SketchDimensionToolState) => state.phase !== 'first'

/** The consumer's lookup of an outside reference among the lines it handed over. */
export function outsideLineResolver(
  lines: readonly SketchOutsideLine[] | undefined,
): OutsideLineResolver {
  return (ref) => lines?.find((line) => line.ref === ref) ?? null
}

const refKey = (ref: SketchDimensionRef) =>
  ref.kind === 'vertex'
    ? `v:${ref.chainId}:${ref.vertexId}`
    : ref.kind === 'segment'
      ? `s:${ref.chainId}:${ref.startVertexId}`
      : `x:${ref.ref}`

/** Vertices before segments before outside lines, so a vertex wins near a segment's end. */
const RANK: Record<SketchDimensionRef['kind'], number> = {
  vertex: 0,
  segment: 1,
  external: 2,
}

/**
 * The references within `toleranceMm` of the cursor: the vertices and segments of `chains`, then
 * the consumer's `outside` lines. Vertices come first, then segments, then outside lines, each
 * nearest first (ties by key), so the first is what a click picks and Tab walks the rest.
 */
export function sketchDimensionCandidates(
  chains: readonly SketchChain[],
  input: Point2,
  toleranceMm: number,
  outside: readonly SketchOutsideLine[] = [],
): SketchDimensionCandidate[] {
  const result: SketchDimensionCandidate[] = []
  for (const chain of chains) {
    for (const vertex of chain.vertices) {
      const distanceMm = distance(input, vertex)
      if (distanceMm <= toleranceMm)
        result.push({
          ref: { kind: 'vertex', chainId: chain.id, vertexId: vertex.id },
          geometry: { kind: 'point', point: { x: vertex.x, y: vertex.y } },
          distanceMm,
        })
    }
    for (const segment of chainSegments(chain)) {
      if (distance(segment.start, segment.end) <= EPS) continue
      // A curved segment is picked along its curve, not its chord.
      const distanceMm = segment.curve
        ? closestPointOnCurve(segment, input).distance
        : pointSegmentDistance(input, segment.start, segment.end)
      if (distanceMm <= toleranceMm)
        result.push({
          ref: {
            kind: 'segment',
            chainId: chain.id,
            startVertexId: segment.startVertexId,
          },
          geometry: {
            kind: 'line',
            start: { x: segment.start.x, y: segment.start.y },
            end: { x: segment.end.x, y: segment.end.y },
            outside: false,
            ...(segment.curve ? { curve: { ...segment.curve } } : {}),
          },
          distanceMm,
        })
    }
  }
  for (const line of outside) {
    if (distance(line.start, line.end) <= EPS) continue
    const distanceMm = pointSegmentDistance(input, line.start, line.end)
    if (distanceMm <= toleranceMm)
      result.push({
        ref: { kind: 'external', ref: line.ref },
        geometry: {
          kind: 'line',
          start: { ...line.start },
          end: { ...line.end },
          outside: true,
        },
        distanceMm,
        ...(line.label ? { label: line.label } : {}),
      })
  }
  return result.sort(
    (a, b) =>
      RANK[a.ref.kind] - RANK[b.ref.kind] ||
      a.distanceMm - b.distanceMm ||
      refKey(a.ref).localeCompare(refKey(b.ref)),
  )
}

/** The candidate a click picks: the first, or the one Tab cycled to. */
export const activeSketchDimensionCandidate = (
  state: SketchDimensionToolState,
): SketchDimensionCandidate | null =>
  state.candidates.length
    ? state.candidates[
        ((state.index % state.candidates.length) + state.candidates.length) %
          state.candidates.length
      ]
    : null

/** The outside lines of the last pointer sample, as a resolver. */
const resolverOf = (state: SketchDimensionToolState) =>
  outsideLineResolver(state.pointer?.outsideLines)

/** The two picks' dimension with its line through `cursor`, or the refusal. */
function placedAt(
  state: SketchDimensionToolState,
  first: { ref: SketchDimensionRef; at: Point2 },
  second: SketchDimensionRef | null,
  cursor: Point2,
  env: SketchDimensionToolEnv,
  id: string,
) {
  return placeSketchDimension(
    env.chains,
    {
      first: first.ref,
      firstAt: first.at,
      second,
      ...(isCurveDimensionToolKind(state.type) ? { curveKind: state.type } : {}),
    },
    cursor,
    id,
    resolverOf(state),
  )
}

/** The dimension the picks give with its line through the cursor, or the refusal. */
function placed(
  state: SketchDimensionToolState,
  second: SketchDimensionRef | null,
  env: SketchDimensionToolEnv,
  id: string,
) {
  const { first, pointer } = state
  if (!first || !pointer) return null
  return placedAt(state, first, second, pointer.input, env, id)
}

/** Ids of a pending string's segments: the first is `PENDING_SKETCH_DIMENSION_ID`. */
const pendingIds = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    index ? `${PENDING_SKETCH_DIMENSION_ID}:${index}` : PENDING_SKETCH_DIMENSION_ID,
  )

/**
 * The measured direction of the extend step: the locked one, or the two picks' dimension with its
 * line where the line is now. Null when they give none.
 */
function stringDirection(
  state: SketchDimensionToolState,
  env: SketchDimensionToolEnv,
): Point2 | null {
  const string = state.string
  if (!string) return null
  if (string.direction) return string.direction
  if (!state.first || string.refs.length < 2) return null
  const pair = placedAt(state, state.first, string.refs[1], string.line, env, '')
  if (pair.status !== 'ok') return null
  const measure = measureSketchDimension(pair.dimension, env.chains, resolverOf(state))
  return isSketchSpanMeasure(measure) ? measure.direction : null
}

/**
 * Where a reference lies along `direction`: a vertex by its position, a straight line across the
 * direction by any of its points. Null for a curve or a line that does not cross the direction at
 * a right angle (it cannot be a witness of the string).
 */
function positionAlong(
  ref: SketchDimensionRef,
  direction: Point2,
  env: SketchDimensionToolEnv,
  resolveOutside: OutsideLineResolver,
): number | null {
  const geometry = sketchDimensionRefGeometry(ref, env.chains, resolveOutside)
  if (!geometry) return null
  if (geometry.kind === 'point') return dot(geometry.point, direction)
  if (geometry.curve || !isParallel(sub(geometry.end, geometry.start), perpendicular(direction)))
    return null
  return dot(geometry.start, direction)
}

/**
 * The segments of the extend step for `refs` with the line through `line`, ids from `ids`: the
 * references ordered along the direction, one linear dimension per neighbouring pair with `a` the
 * reference nearer the first pick (`refs[0]`), each placed on the one line
 * (`sketchStringSegment`). Two picks of an unlocked step give exactly what the two picks give
 * (`placeSketchDimension`). Null when the references give no string.
 */
function stringSegments(
  state: SketchDimensionToolState,
  refs: readonly SketchDimensionRef[],
  line: Point2,
  ids: readonly string[],
  env: SketchDimensionToolEnv,
): SketchDimension[] | null {
  const string = state.string
  if (!string || !state.first || refs.length < 2) return null
  if (!string.direction && refs.length === 2) {
    const pair = placedAt(state, { ...state.first, ref: refs[0] }, refs[1], line, env, ids[0])
    return pair.status === 'ok' && pair.dimension.kind === 'linear' ? [pair.dimension] : null
  }
  const direction = stringDirection(state, env)
  if (!direction) return null
  const resolveOutside = resolverOf(state)
  const ordered: { ref: SketchDimensionRef; first: boolean; at: number }[] = []
  for (const [index, ref] of refs.entries()) {
    const at = positionAlong(ref, direction, env, resolveOutside)
    if (at === null) return null
    ordered.push({ ref, first: index === 0, at })
  }
  ordered.sort((p, q) => p.at - q.at)
  const anchorIndex = ordered.findIndex((entry) => entry.first)
  const segments: SketchDimension[] = []
  for (let k = 0; k + 1 < ordered.length; k++) {
    // The anchor faces the first pick: before it the later reference, after it the earlier one.
    const [near, far] =
      k + 1 <= anchorIndex ? [ordered[k + 1], ordered[k]] : [ordered[k], ordered[k + 1]]
    const segment = sketchStringSegment(
      ids[k],
      near.ref,
      far.ref,
      { point: line, direction },
      env.chains,
      resolveOutside,
    )
    if (!segment) return null
    segments.push(segment)
  }
  return segments
}

/**
 * What a pick of `ref` does in the extend step: `ok` adds it, `zero` refuses it with its message,
 * null when it is not compatible with the string (not a candidate, so a click there places). A
 * second outside line is never taken (two outside references give no dimension) and is no
 * candidate: plane traces cross a profile everywhere, and a click on one places the line.
 */
function stringPick(
  state: SketchDimensionToolState,
  ref: SketchDimensionRef,
  env: SketchDimensionToolEnv,
): 'ok' | 'zero' | null {
  const string = state.string
  const direction = stringDirection(state, env)
  if (!string || !direction) return null
  const resolveOutside = resolverOf(state)
  if (ref.kind === 'external' && string.refs.some((entry) => entry.kind === 'external')) return null
  const at = positionAlong(ref, direction, env, resolveOutside)
  if (at === null) return null
  const positions = string.refs.map((entry) => positionAlong(entry, direction, env, resolveOutside))
  if (positions.some((position) => position !== null && Math.abs(position - at) <= EPS))
    return 'zero'
  if (string.side && positions[0] !== null && (at - positions[0]) * string.side <= 0) return null
  const refs = [...string.refs, ref]
  return stringSegments(state, refs, string.line, pendingIds(refs.length - 1), env) ? 'ok' : null
}

const isPicked = (state: SketchDimensionToolState, ref: SketchDimensionRef) =>
  !!state.string?.refs.some((entry) => sameSketchDimensionRef(entry, ref))

/** A candidate on a curved segment (an arc or a half-ellipse). */
const isCurveCandidate = (candidate: SketchDimensionCandidate) =>
  candidate.geometry.kind === 'line' && !!candidate.geometry.curve

/**
 * The candidates the tool's type offers: Linear takes vertices, straight segments and outside
 * lines; Angular straight segments of the sketch; Radius, Diameter and Arc length curved segments
 * (a half-ellipse stays a candidate, so its click says why it is refused).
 */
export function sketchDimensionKindCandidates(
  type: DimensionToolKind,
  candidates: readonly SketchDimensionCandidate[],
): SketchDimensionCandidate[] {
  if (isCurveDimensionToolKind(type)) return candidates.filter(isCurveCandidate)
  if (type === 'angular')
    return candidates.filter(
      (candidate) => candidate.ref.kind === 'segment' && !isCurveCandidate(candidate),
    )
  return candidates.filter((candidate) => !isCurveCandidate(candidate))
}

/**
 * Why the second pick `second` does not give a dimension of the tool's type, or null: Linear
 * refuses a line that is not parallel to the first line; Angular refuses the same line again and a
 * parallel one. Other refusals come from `placeSketchDimension`.
 */
function typeRefusal(
  state: SketchDimensionToolState,
  second: SketchDimensionRef | null,
  env: SketchDimensionToolEnv,
): string | null {
  const first = state.first?.ref
  if (!first || (state.type !== 'linear' && state.type !== 'angular')) return null
  if (state.type === 'angular' && (!second || sameSketchDimensionRef(first, second)))
    return DIMENSION_KIND_MESSAGES.sameLine
  if (!second || sameSketchDimensionRef(first, second)) return null
  const resolveOutside = resolverOf(state)
  const a = sketchDimensionRefGeometry(first, env.chains, resolveOutside),
    b = sketchDimensionRefGeometry(second, env.chains, resolveOutside)
  if (a?.kind !== 'line' || b?.kind !== 'line') return null
  const parallel = isParallel(sub(a.end, a.start), sub(b.end, b.start))
  if (state.type === 'angular') return parallel ? DIMENSION_KIND_MESSAGES.parallel : null
  return parallel ? null : DIMENSION_KIND_MESSAGES.notParallel
}

/** Whether a placed dimension's kind is one of the tool's type (Linear also gives a length). */
const fitsType = (type: DimensionToolKind, kind: SketchDimension['kind']) =>
  type === 'linear' ? kind === 'linear' || kind === 'length' : kind === type

/** The pending dimension of the current step for the last pointer sample. */
function withPending(
  state: SketchDimensionToolState,
  env: SketchDimensionToolEnv,
): SketchDimensionToolState {
  if (state.phase === 'first' || state.phase === 'split')
    return state.pending || state.pendingMore.length
      ? { ...state, pending: null, pendingMore: [] }
      : state
  if (state.phase === 'extend' && state.string) {
    // Over a compatible reference the preview shows the string with it added.
    const candidate = activeSketchDimensionCandidate(state)?.ref
    const refs =
      candidate && !isPicked(state, candidate) && stringPick(state, candidate, env) === 'ok'
        ? [...state.string.refs, candidate]
        : state.string.refs
    const segments =
      stringSegments(state, refs, state.string.line, pendingIds(refs.length - 1), env) ?? []
    return {
      ...state,
      pending: segments[0] ?? null,
      pendingMore: segments.slice(1),
    }
  }
  const second =
    state.phase === 'place' ? state.second : (activeSketchDimensionCandidate(state)?.ref ?? null)
  // The second step previews only over a reference; Enter asks for the length on its own. A
  // reference the type refuses previews nothing.
  const result =
    (state.phase === 'second' && !second) ||
    (state.phase === 'second' && typeRefusal(state, second, env))
      ? null
      : placed(state, second, env, PENDING_SKETCH_DIMENSION_ID)
  return {
    ...state,
    pending:
      result?.status === 'ok' && fitsType(state.type, result.dimension.kind)
        ? result.dimension
        : null,
    pendingMore: [],
  }
}

function withPointer(
  state: SketchDimensionToolState,
  pointer: SketchPointer,
  env: SketchDimensionToolEnv,
): SketchDimensionToolState {
  // While placing, the cursor moves the dimension line: nothing is picked.
  if (state.phase === 'place')
    return withPending({ ...state, pointer, candidates: [], index: 0, anchor: null }, env)
  const tolerance = pickToleranceMm(pointer.mmPerPixel)
  let candidates = sketchDimensionCandidates(
    env.chains,
    pointer.input,
    tolerance,
    pointer.outsideLines,
  )
  if (state.phase === 'first' || state.phase === 'second')
    candidates = sketchDimensionKindCandidates(state.type, candidates)
  let next: SketchDimensionToolState = { ...state, pointer }
  if (state.phase === 'extend' && state.string) {
    // Only what the string can take: the references picked (a click removes them) and the
    // compatible ones (a refused pick stays a candidate, so its click says why).
    candidates = candidates.filter(
      (candidate) => isPicked(next, candidate.ref) || stringPick(next, candidate.ref, env),
    )
    // Away from them the line follows the cursor, unless it is locked on a string's line.
    if (!candidates.length && !state.string.locked)
      next = {
        ...next,
        string: { ...state.string, line: { ...pointer.input } },
      }
  }
  const stable = state.anchor && distance(pointer.input, state.anchor) <= tolerance / 3
  if (stable) {
    // Keep the cycled candidate while the cursor stays put.
    const current = activeSketchDimensionCandidate(state)
    const index = Math.max(
      0,
      candidates.findIndex(
        (candidate) => !!current && sameSketchDimensionRef(candidate.ref, current.ref),
      ),
    )
    return withPending({ ...next, candidates, index }, env)
  }
  return withPending({ ...next, candidates, index: 0, anchor: { ...pointer.input } }, env)
}

/**
 * The second step's result as the placing step (or the extend step for a linear dimension), or
 * the refusal that keeps the step.
 */
function toPlacing(
  state: SketchDimensionToolState,
  second: SketchDimensionRef | null,
  env: SketchDimensionToolEnv,
): SketchDimensionToolStep {
  const refusal = typeRefusal(state, second, env)
  if (refusal) return { state: { ...state, error: refusal } }
  const result = placed(state, second, env, PENDING_SKETCH_DIMENSION_ID)
  if (!result) return { state }
  // An arc on its centre is a matter of where it is placed, not of the picks.
  if (result.status === 'refused' && result.reason !== 'placement')
    return { state: { ...state, error: result.message } }
  if (result.status === 'ok' && !fitsType(state.type, result.dimension.kind))
    return { state: { ...state, error: SKETCH_DIMENSION_MESSAGES.second } }
  const same = !second || (!!state.first && sameSketchDimensionRef(state.first.ref, second))
  const linear = result.status === 'ok' && result.dimension.kind === 'linear'
  const string: SketchDimensionStringPicks | null =
    linear && second && state.first && state.pointer
      ? {
          refs: [state.first.ref, second],
          direction: null,
          line: { ...state.pointer.input },
          locked: false,
          side: 0,
        }
      : null
  return {
    state: {
      ...state,
      phase: string ? 'extend' : 'place',
      second: same ? null : second,
      string,
      candidates: [],
      index: 0,
      anchor: null,
      pending: result.status === 'ok' ? result.dimension : null,
      pendingMore: [],
      error: '',
    },
  }
}

/** Repeat: the tool stays on for the next dimension, hovering what is under the cursor. */
function repeat(
  state: SketchDimensionToolState,
  pointer: SketchPointer | null,
  env: SketchDimensionToolEnv,
): SketchDimensionToolState {
  const fresh = { ...initialSketchDimensionTool(state.type), pointer }
  return pointer ? withPointer(fresh, pointer, env) : fresh
}

/** The extend step with `refs` as its picks (a pick added or removed). */
function withRefs(
  state: SketchDimensionToolState,
  refs: SketchDimensionRef[],
  env: SketchDimensionToolEnv,
): SketchDimensionToolState {
  const string = state.string!
  // From the third pick on the direction no longer follows the cursor.
  const direction =
    string.direction ?? (refs.length > 2 ? stringDirection(state, env) : null) ?? null
  const first = state.first && sameSketchDimensionRef(state.first.ref, refs[0]) ? state.first : null
  const next: SketchDimensionToolState = {
    ...state,
    first: first ?? { ref: refs[0], at: state.pointer?.input ?? string.line },
    second: refs[1] ?? null,
    string: { ...string, refs, direction },
    error: '',
  }
  return state.pointer ? withPointer(next, state.pointer, env) : withPending(next, env)
}

/** Back from the extend step to the second pick, with `first` as the first pick. */
function backToSecond(
  state: SketchDimensionToolState,
  first: { ref: SketchDimensionRef; at: Point2 },
  env: SketchDimensionToolEnv,
): SketchDimensionToolState {
  const back: SketchDimensionToolState = {
    ...state,
    phase: 'second',
    first,
    second: null,
    string: null,
    pending: null,
    pendingMore: [],
    error: '',
  }
  return state.pointer ? withPointer(back, state.pointer, env) : back
}

/** The extend step places its segments with the line through `line`; null when it gives none. */
function placeString(
  state: SketchDimensionToolState,
  line: Point2,
  env: SketchDimensionToolEnv,
): SketchDimensionToolStep {
  const refs = state.string?.refs ?? []
  // Continuing with nothing added: the tool ends.
  if (refs.length < 2) return { state: initialSketchDimensionTool(), done: true }
  const ids = refs.slice(1).map(() => env.newId())
  const segments = stringSegments(state, refs, line, ids, env)
  if (!segments) return { state: { ...state, error: SKETCH_DIMENSION_MESSAGES.unmeasured } }
  return { state: repeat(state, state.pointer, env), dimensions: segments }
}

/** A click in the extend step: adds or removes the reference under it, or places the string. */
function extendClick(
  moved: SketchDimensionToolState,
  pointer: SketchPointer,
  env: SketchDimensionToolEnv,
): SketchDimensionToolStep {
  const string = moved.string!
  const candidate = activeSketchDimensionCandidate(moved)
  if (candidate && isPicked(moved, candidate.ref)) {
    const refs = string.refs.filter((ref) => !sameSketchDimensionRef(ref, candidate.ref))
    // The end a string is continued from stays.
    if (string.locked && sameSketchDimensionRef(string.refs[0], candidate.ref))
      return { state: moved }
    if (refs.length < 2 && !string.locked)
      return {
        state: backToSecond(moved, { ref: refs[0], at: { ...pointer.input } }, env),
      }
    return { state: withRefs(moved, refs, env) }
  }
  const pick = candidate ? stringPick(moved, candidate.ref, env) : null
  if (candidate && pick === 'ok')
    return { state: withRefs(moved, [...string.refs, candidate.ref], env) }
  if (pick === 'zero') return { state: { ...moved, error: SKETCH_STRING_ZERO_MESSAGE } }
  return placeString(moved, string.locked ? string.line : pointer.input, env)
}

export function sketchDimensionToolReducer(
  state: SketchDimensionToolState,
  event: SketchDimensionToolEvent,
  env: SketchDimensionToolEnv,
): SketchDimensionToolStep {
  switch (event.type) {
    case 'move':
      return {
        state: withPointer({ ...state, error: '' }, event.pointer, env),
      }
    case 'cycle':
      if (state.phase === 'place' || !state.candidates.length) return { state }
      return {
        state: withPending({ ...state, index: state.index + (event.reverse ? -1 : 1) }, env),
      }
    case 'click': {
      const moved = withPointer(state, event.pointer, env)
      if (moved.phase === 'place') {
        const result = placed(moved, moved.second, env, env.newId())
        if (!result) return { state: moved }
        if (result.status === 'refused') return { state: { ...moved, error: result.message } }
        // Repeat: the tool stays on for the next dimension, hovering what is under the cursor.
        return {
          state: repeat(moved, event.pointer, env),
          dimensions: [result.dimension],
        }
      }
      if (moved.phase === 'extend' && moved.string) return extendClick(moved, event.pointer, env)
      const candidate = activeSketchDimensionCandidate(moved)
      if (moved.phase === 'split') {
        if (!candidate || !moved.splitId)
          return {
            state: { ...moved, error: SKETCH_DIMENSION_MESSAGES.split },
          }
        return {
          state: moved,
          split: { id: moved.splitId, reference: candidate.ref },
        }
      }
      if (moved.phase === 'first') {
        if (!candidate) return { state: { ...moved, error: noReferenceMessage(moved.type) } }
        const picked: SketchDimensionToolState = {
          ...moved,
          phase: 'second',
          first: { ref: candidate.ref, at: { ...event.pointer.input } },
          // The same cursor position keeps the list, so a second click here is the length.
          pending: null,
          error: '',
        }
        if (!isCurveDimensionToolKind(moved.type)) return { state: picked }
        // A curve has one dimension of the type: straight to placing it (or refused).
        const step = toPlacing(picked, null, env)
        return step.state.phase === 'place'
          ? step
          : { state: { ...moved, error: step.state.error } }
      }
      if (!candidate) return { state: { ...moved, error: SKETCH_DIMENSION_MESSAGES.second } }
      return toPlacing(moved, candidate.ref, env)
    }
    case 'enter':
      // Enter after a first pick asks for its length (refused for a vertex or an outside line);
      // in the extend step it places the string at the line's current offset.
      if (state.phase === 'extend' && state.string)
        return placeString(state, state.string.line, env)
      // Only Linear dimensions a segment's length.
      return state.phase === 'second' && state.type === 'linear'
        ? toPlacing(state, null, env)
        : { state }
    case 'escape':
      if (state.phase === 'split') return { state: initialSketchDimensionTool(), done: true }
      if (state.phase === 'extend' && state.string) {
        // The last pick goes; with two left, back to the second pick (a continued string ends).
        const { refs, locked } = state.string
        if (refs.length > 2 || (locked && refs.length === 2))
          return { state: withRefs(state, refs.slice(0, -1), env) }
        if (locked) return { state: initialSketchDimensionTool(), done: true }
        return {
          state: backToSecond(state, state.first ?? { ref: refs[0], at: state.string.line }, env),
        }
      }
      if (state.phase === 'place' && isCurvePending(state)) {
        const back = {
          ...state,
          phase: 'first' as const,
          first: null,
          pending: null,
          error: '',
        }
        return {
          state: state.pointer ? withPointer(back, state.pointer, env) : back,
        }
      }
      if (state.phase === 'place') {
        const back = {
          ...state,
          phase: 'second' as const,
          second: null,
          pending: null,
          error: '',
        }
        return {
          state: state.pointer ? withPointer(back, state.pointer, env) : back,
        }
      }
      if (state.phase === 'second')
        return {
          state: {
            ...state,
            phase: 'first',
            first: null,
            pending: null,
            error: '',
          },
        }
      return { state: initialSketchDimensionTool(), done: true }
    case 'cancel':
      return { state: initialSketchDimensionTool(), done: true }
  }
}

/** Placing a radius, diameter or arc length (the one pick was an arc). */
const isCurvePending = (state: SketchDimensionToolState) =>
  state.phase === 'place' && isCurveDimensionToolKind(state.type)

/** The refusal of a first click on nothing, by type. */
const noReferenceMessage = (type: DimensionToolKind) =>
  isCurveDimensionToolKind(type)
    ? NO_ARC_MESSAGE
    : type === 'angular'
      ? NO_ANGLE_LINE_MESSAGE
      : NO_DIMENSION_REFERENCE_MESSAGE

/**
 * The tool with Kind `type` (the bar's Kind field): a change clears the picks and restarts at the
 * first pick, hovering what is under the cursor; the same type leaves the state as it is.
 */
export function withSketchDimensionKind(
  state: SketchDimensionToolState,
  type: DimensionToolKind,
  env: SketchDimensionToolEnv,
): SketchDimensionToolState {
  if (state.type === type) return state
  const fresh = { ...initialSketchDimensionTool(type), pointer: state.pointer }
  return state.pointer ? withPointer(fresh, state.pointer, env) : fresh
}

/** Whether `chains` hold a curved segment of nonzero length (an arc or a half-ellipse). */
const hasCurves = (chains: readonly SketchChain[]) =>
  chains.some((chain) =>
    chainSegments(chain).some(
      (segment) => !!segment.curve && distance(segment.start, segment.end) > EPS,
    ),
  )

/** The measuring of a session's dimensions on `chains`, as `sketchDimensionString` takes it. */
const measureOn =
  (chains: readonly SketchChain[], resolveOutside?: OutsideLineResolver) =>
  (dimension: SketchDimension) =>
    measureSketchDimension(dimension, chains, resolveOutside)

/**
 * Which ends of its string a linear dimension can be continued from: the start when it is the
 * first segment of its string (`sketchDimensionString`), the end when it is the last. A segment in
 * the middle offers neither; a dimension that is no measured linear one neither.
 */
export function sketchDimensionContinueEnds(
  dimensions: readonly SketchDimension[],
  chains: readonly SketchChain[],
  id: string,
  resolveOutside?: OutsideLineResolver,
): { start: boolean; end: boolean } {
  const string = sketchDimensionString(dimensions, id, measureOn(chains, resolveOutside))
  if (!string?.line) return { start: false, end: false }
  return { start: string.ids[0] === id, end: string.ids.at(-1) === id }
}

/**
 * Continue from start or end: the dimension tool in its extend step with the string's end witness
 * as the first pick and the line locked on the string's line. Clicks add references beyond that
 * end; a click elsewhere, Enter or Escape finishes; the new segments' anchors face the existing
 * string. Null when `id` cannot be continued from `end` (`sketchDimensionContinueEnds`).
 */
export function continueSketchDimension(
  dimensions: readonly SketchDimension[],
  chains: readonly SketchChain[],
  id: string,
  end: 'start' | 'end',
  resolveOutside?: OutsideLineResolver,
): SketchDimensionToolState | null {
  const string = sketchDimensionString(dimensions, id, measureOn(chains, resolveOutside))
  if (!string?.line) return null
  const index = end === 'start' ? 0 : string.references.length - 1
  if (string.ids[end === 'start' ? 0 : string.ids.length - 1] !== id) return null
  const ref = string.references[index]
  const at = string.points[index] ?? string.line.point
  return {
    ...initialSketchDimensionTool(),
    phase: 'extend',
    first: { ref, at: { ...at } },
    string: {
      refs: [ref],
      direction: string.line.direction,
      line: { ...string.line.point },
      locked: true,
      side: end === 'end' ? 1 : -1,
    },
  }
}

/** Split on dimension `id`: the dimension tool waiting for the one pick between its witnesses. */
export function splitSketchDimensionTool(id: string): SketchDimensionToolState {
  return { ...initialSketchDimensionTool(), phase: 'split', splitId: id }
}

/**
 * The status prompt for the current step, by type. With the session's `chains`, a curve type in a
 * sketch without arcs says so.
 */
export function sketchDimensionPrompt(
  state: SketchDimensionToolState,
  chains?: readonly SketchChain[],
): string {
  if (isCurvePending(state))
    return state.type === 'diameter'
      ? 'Place the diameter.'
      : state.type === 'arc-length'
        ? 'Place the dimension arc, outside or inside the arc.'
        : 'Place the radius.'
  if (isCurveDimensionToolKind(state.type))
    return chains && !hasCurves(chains) ? NO_SKETCH_ARCS_MESSAGE : 'Pick an arc.'
  if (state.type === 'angular') {
    if (state.phase === 'first') return 'Pick the first line of the angle.'
    if (state.phase === 'second') return 'Pick the second line of the angle.'
    return 'Place the arc of the angle. The side the cursor is on is measured.'
  }
  if (state.phase === 'first')
    return 'Pick the first reference in the sketch. Tab cycles nearby references.'
  if (state.phase === 'second')
    return state.first?.ref.kind === 'segment'
      ? 'Pick the second reference; Enter or the same line again dimensions its length. Tab cycles nearby references.'
      : 'Pick the second reference. Tab cycles nearby references.'
  if (state.phase === 'extend')
    return state.string?.locked
      ? 'Click parallel references to continue the string. Click elsewhere or press Enter to finish.'
      : 'Click another parallel reference to continue, or click where the dimension line goes. Enter places it.'
  if (state.phase === 'split') return 'Pick a parallel line or point between the two witnesses.'
  return 'Place the dimension line.'
}

/** What the tool shows on the canvas, as plain data (the overlay draws it). */
export interface SketchDimensionToolPreview {
  /** The reference a click would pick now; null while placing or over nothing. */
  candidate: SketchDimensionRef | null
  /** The references picked so far, the anchor first. */
  picked: SketchDimensionRef[]
  /** The dimension being placed (id `PENDING_SKETCH_DIMENSION_ID`), or null. */
  pending: SketchDimension | null
  /** The extend step: the other segments of the string being placed. */
  pendingMore: SketchDimension[]
}

export function sketchDimensionToolPreview(
  state: SketchDimensionToolState,
): SketchDimensionToolPreview {
  return {
    candidate:
      state.phase === 'place' ? null : (activeSketchDimensionCandidate(state)?.ref ?? null),
    picked: state.string
      ? [...state.string.refs]
      : [...(state.first ? [state.first.ref] : []), ...(state.second ? [state.second] : [])],
    pending: state.pending,
    pendingMore: state.pendingMore,
  }
}
