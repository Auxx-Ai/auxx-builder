/**
 * Offset (OF), written once for the design and for sketch sessions on the `LineModifyTarget`
 * contract (TU-MOD-4). Pure: the host finds the line under the cursor (`LinePointer.pick`) and
 * snaps the point, commits the target's result and keeps the state and the options. What a pick
 * offsets, and the edit, are the target's (`offset-tool.ts` for the design); the distance and side
 * are `offsetPlacement`.
 *
 * Numerical: the hovered line previews at the set distance on the cursor's side; a click or Enter
 * places. Graphical: a click picks the line, then the snapped point sets distance and side and a
 * click or Enter places; Enter before the pick places at the set distance. The tool stays active:
 * Escape drops Graphical's pick, then ends the tool. In a sketch session Offset can also start on the
 * selected segments: the session's pick then carries them (`modify-tools/line.ts`, SOF7).
 */
import type { Point2 } from '../../../geometry/vec2'
import type { LineModifyTarget, LinePointer, LineWants } from '../line-contracts'
import { offsetDistanceAllowed, offsetPlacement, type OffsetSegment } from '../offset-placement'
import type { OffsetOptions } from './offset-options'

export interface OffsetToolState<K> {
  /** 'hover': picking (Numerical places on a click); 'point': Graphical's distance-and-side point. */
  phase: 'hover' | 'point'
  /** Graphical: the picked line. */
  pick: K | null
  /** The line under the cursor (hover phase), and the cursor point that chooses its side. */
  hover: K | null
  hoverAt: Point2 | null
  /** Graphical: the snapped cursor point (point phase). */
  cursor: Point2 | null
  /** Placements in this run. */
  placed: number
  /** Numerical: the far side of the hovered line from the cursor, until the next placement. */
  flipped?: boolean
}

export interface OffsetToolStep<K, R> {
  state: OffsetToolState<K>
  /** The target's commit (one command, or one session step); the tool stays active. */
  commit?: R
  /**
   * The options after a placement: the distance it used becomes the set one (Graphical's becomes
   * the Distance) and the typed mark clears. The host keeps them.
   */
  options?: OffsetOptions
  done?: boolean
  error?: string
  /** Nothing placed for want of a distance (`offsetAwaitsDistance`): no refusal to report. */
  waiting?: boolean
}

/** What the steps read: the target's context, the options and a distance typed on the canvas. */
export interface OffsetInput<C> {
  context: C
  options: OffsetOptions
  typedMm?: number
}

/** What one placement would do and what the canvas shows for it. */
export interface OffsetToolPreview<P> {
  result: P | null
  error: string
  distanceMm: number
  side: 1 | -1
  /** The segment whose side the cursor picks (with its curve when curved). */
  segment: OffsetSegment | null
}

export const offsetInitial = <K>(): OffsetToolState<K> => ({
  phase: 'hover',
  pick: null,
  hover: null,
  hoverAt: null,
  cursor: null,
  placed: 0,
})

/**
 * The options allow a blank distance (`OffsetOptions.blankAllowed`), it is blank, and nothing is
 * typed on the canvas: what places at the set distance waits, with no preview and no refusal.
 * Graphical's point step does not ask: its point gives the distance.
 */
export const offsetAwaitsDistance = (
  input: Pick<OffsetInput<unknown>, 'options' | 'typedMm'>,
): boolean =>
  !!input.options.blankAllowed &&
  input.typedMm === undefined &&
  !offsetDistanceAllowed(input.options.distanceMm)

/** What the tool wants from the host's pointer now. */
export const offsetWants = <K>(state: OffsetToolState<K>): LineWants =>
  state.phase === 'point' ? { kind: 'point', from: null } : { kind: 'line', step: 'first' }

/** The tool holds unfinished input (Graphical's picked line). */
export const offsetDrafting = <K>(state: OffsetToolState<K>): boolean => state.phase === 'point'

/**
 * What a placement does now: the line, distance and side, from the hovered pick (hover phase) or
 * the picked line and the cursor point (point phase); the refusal; or null with nothing to place.
 */
function placement<C, K, T, R, P>(
  target: LineModifyTarget<C, K, T, R, P>,
  state: OffsetToolState<K>,
  input: OffsetInput<C>,
): { line: T; segment: OffsetSegment; distanceMm: number; side: 1 | -1 } | string | null {
  const pick = state.phase === 'point' ? state.pick : state.hover
  if (!pick) return null
  const resolved = target.offsetTarget(input.context, pick, input.options)
  if (resolved === null || typeof resolved === 'string') return resolved
  const graphical = state.phase === 'point'
  const point = graphical ? state.cursor : state.hoverAt
  if (!point) return null
  const at = offsetPlacement(resolved.segment, point, input.options, graphical, input.typedMm)
  const side = !graphical && state.flipped ? (at.side === 1 ? -1 : 1) : at.side
  return { ...resolved, distanceMm: at.distanceMm, side }
}

/** Places the current offset: the target's edit; the tool stays active. */
function place<C, K, T, R, P>(
  target: LineModifyTarget<C, K, T, R, P>,
  state: OffsetToolState<K>,
  input: OffsetInput<C>,
): OffsetToolStep<K, R> {
  if (state.phase === 'hover' && offsetAwaitsDistance(input)) return { state, waiting: true }
  const at = placement(target, state, input)
  if (!at) return { state, error: target.texts('offset').refusals.pick }
  if (typeof at === 'string') return { state, error: at }
  try {
    const applied = target.offset(
      input.context,
      at.line,
      at.distanceMm,
      at.side,
      input.options.copy,
    )
    const keep = target.policy.offsetHoverAfterPlacement === 'keep'
    return {
      state: {
        ...state,
        phase: 'hover',
        pick: null,
        cursor: null,
        ...(keep ? {} : { hover: null, hoverAt: null }),
        placed: state.placed + 1,
        ...(state.flipped ? { flipped: false } : {}),
      },
      commit: applied.commit,
      options: { ...input.options, distanceMm: at.distanceMm, typed: false },
      ...(applied.note ? { error: applied.note } : {}),
    }
  } catch (error) {
    const message = target.refusalOf(error)
    if (message === null) throw error
    return { state, error: message }
  }
}

/**
 * A pointer sample. Hover phase: `pointer.pick` is the line under the cursor and `pointer.point`
 * the cursor point that chooses its side. Point phase: `pointer.point` is the snapped point.
 */
export function offsetPoint<C, K, T, R, P>(
  target: LineModifyTarget<C, K, T, R, P>,
  state: OffsetToolState<K>,
  pointer: LinePointer<K>,
  input: OffsetInput<C>,
): OffsetToolStep<K, R> {
  if (state.phase === 'point') {
    const next = { ...state, cursor: pointer.point }
    return pointer.phase === 'move' ? { state: next } : place(target, next, input)
  }
  const pick = pointer.pick ?? null
  const next = { ...state, hover: pick, hoverAt: pick ? pointer.point : null }
  if (pointer.phase === 'move') return { state: next }
  // Numerical with no distance: a click anywhere places nothing and nothing is wrong.
  if (input.options.mode === 'numerical' && offsetAwaitsDistance(input))
    return { state: next, waiting: true }
  if (!pick) return { state, error: target.texts('offset').refusals.pick }
  if (input.options.mode === 'numerical') return place(target, next, input)
  const resolved = target.offsetTarget(input.context, pick, input.options)
  if (resolved === null) return { state: next, error: target.texts('offset').refusals.pick }
  if (typeof resolved === 'string') return { state: next, error: resolved }
  const keep = target.policy.offsetHoverAfterPlacement === 'keep'
  return {
    state: {
      ...next,
      phase: 'point',
      pick,
      cursor: null,
      ...(keep ? {} : { hover: null, hoverAt: null }),
    },
  }
}

/** Enter places what the preview shows; Escape steps back, then ends. Null for every other key. */
export function offsetKey<C, K, T, R, P>(
  target: LineModifyTarget<C, K, T, R, P>,
  state: OffsetToolState<K>,
  key: string,
  input: OffsetInput<C>,
): OffsetToolStep<K, R> | null {
  if (key === 'enter') {
    if (state.phase === 'point' ? !state.cursor : !state.hover) return { state }
    return place(target, state, input)
  }
  if (key !== 'escape') return null
  // Escape drops Graphical's picked line; with nothing picked it ends the tool.
  if (state.phase === 'point')
    return { state: { ...state, phase: 'hover', pick: null, cursor: null } }
  return { state, done: true }
}

/** What one placement would leave, with the distance and side it used; null with nothing to show. */
export function offsetPreview<C, K, T, R, P>(
  target: LineModifyTarget<C, K, T, R, P>,
  state: OffsetToolState<K>,
  input: OffsetInput<C>,
): OffsetToolPreview<P> | null {
  // Graphical shows the result only once the line is picked.
  if (state.phase === 'hover' && input.options.mode === 'graphical') return null
  if (state.phase === 'hover' && offsetAwaitsDistance(input)) return null
  const at = placement(target, state, input)
  if (!at) return null
  if (typeof at === 'string')
    return { result: null, error: at, distanceMm: input.options.distanceMm, side: 1, segment: null }
  const { distanceMm, side, segment } = at
  const result = target.offsetPreview(input.context, at.line, distanceMm, side, input.options.copy)
  if (!Array.isArray(result) && 'error' in (result as object))
    return { result: null, error: (result as { error: string }).error, distanceMm, side, segment }
  return { result: result as P, error: '', distanceMm, side, segment }
}

/** The prompt for the current step, from the target's texts. */
export function offsetPrompt<C, K, T, R, P>(
  target: LineModifyTarget<C, K, T, R, P>,
  state: OffsetToolState<K>,
  options: OffsetOptions,
  typedMm?: number,
): string {
  const prompts = target.texts('offset').prompts
  if (state.phase === 'point') return prompts.point
  if (
    options.mode === 'numerical' &&
    prompts.noDistance &&
    offsetAwaitsDistance({ options, typedMm })
  )
    return prompts.noDistance
  return options.mode === 'graphical' ? prompts.graphical : prompts.numerical
}
