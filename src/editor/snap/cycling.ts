/**
 * Tab cycling and cursor stability shared by every picking tool. A candidate list is collected at
 * the cursor; Tab/Shift+Tab steps through it while the cursor stays within
 * `INTERACTION_DEFAULTS.cursorStabilityPx` (projected pixels) of where the list was collected, and
 * moving further collects a fresh list. Pure state transitions; the caller owns the state between
 * pointer and key events.
 */
import { distance, type Point2 } from '../../geometry/vec2'
import { INTERACTION_DEFAULTS } from '../../config/editor-policy'

/** `index` moved by `step` (±1 for Tab/Shift+Tab), wrapping around a list of `length` (0 if empty). */
export const cycleIndex = (index: number, step: number, length: number): number =>
  length > 0 ? (((index + step) % length) + length) % length : 0

/**
 * The candidate after `current` (by key), or before it when `reverse`. An unknown or absent current
 * key counts as the first candidate, so the first Tab from nothing selects the second candidate.
 */
export function cycleByKey<T extends { key: string }>(
  candidates: readonly T[],
  current: string | null,
  reverse = false,
): T | null {
  if (!candidates.length) return null
  const index = current ? candidates.findIndex((c) => c.key === current) : 0
  return candidates[cycleIndex(index < 0 ? 0 : index, reverse ? -1 : 1, candidates.length)]
}

/** Whether the cursor left the stability radius around `anchor` (false without an anchor). */
export const beyondCursorStability = (
  anchor: Point2 | null,
  position: Point2,
  thresholdPx: number = INTERACTION_DEFAULTS.cursorStabilityPx,
): boolean => anchor !== null && distance(position, anchor) > thresholdPx

export interface CandidateCycle<T> {
  candidates: readonly T[]
  index: number
  /** Cursor position where the list was collected (anchored cycles only). */
  anchor: Point2 | null
}

export const EMPTY_CANDIDATE_CYCLE: CandidateCycle<never> = Object.freeze({
  candidates: Object.freeze([]) as readonly never[],
  index: 0,
  anchor: null,
})

export interface CandidateCycleOptions {
  /**
   * Anchored (default): pointer moves within the stability radius keep the list, so a Tab choice
   * survives small jitter; leaving it, or no list yet, collects again. Unanchored: every pointer
   * move collects again and Tab only steps an existing list.
   */
  anchored?: boolean
  /**
   * Anchored only (default true): while the first candidate is current, pointer moves inside the
   * radius still refresh the list, so an on-edge projection follows the cursor.
   */
  followCursor?: boolean
  thresholdPx?: number
}

/**
 * One pointer move (`step` 0) or Tab press (`step` ±1) at `position`. `collect` returns the ranked
 * candidates at `position`; it is called only when a fresh list is needed. The current candidate is
 * `cycleCurrent(result)`.
 */
export function advanceCandidateCycle<T>(
  cycle: CandidateCycle<T>,
  position: Point2,
  step: number,
  collect: () => readonly T[],
  options: CandidateCycleOptions = {},
): CandidateCycle<T> {
  if (options.anchored === false) {
    if (!step) return { candidates: collect(), index: 0, anchor: { ...position } }
    return cycle.candidates.length
      ? { ...cycle, index: cycleIndex(cycle.index, step, cycle.candidates.length) }
      : cycle
  }
  if (!cycle.anchor || beyondCursorStability(cycle.anchor, position, options.thresholdPx))
    return { candidates: collect(), index: 0, anchor: { ...position } }
  if (step)
    return cycle.candidates.length
      ? { ...cycle, index: cycleIndex(cycle.index, step, cycle.candidates.length) }
      : cycle
  if (options.followCursor !== false && cycle.index === 0)
    return { ...cycle, candidates: collect() }
  return cycle
}

/** The current candidate of a cycle, or null when its list is empty. */
export const cycleCurrent = <T>(cycle: CandidateCycle<T>): T | null =>
  cycle.candidates[cycle.index] ?? null
