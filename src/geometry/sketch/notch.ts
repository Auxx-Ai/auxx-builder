/**
 * A hole that touches or crosses an outline becomes a notch: instead of refusing a hole drawn over
 * the edge of a floor (a stair at the edge), the hole is subtracted from the outline with the exact
 * loop boolean (`subtractLoops`). Pure; shared by the floor sketch session (a closed shape drawn in
 * Separate mode) and the agent tools that take holes (`create_floor`, `set_floor_outline`).
 *
 * - `none`: the shape meets no outer loop (wholly inside the filled part, where it is an ordinary
 *   hole, or wholly outside it, which the caller's validation judges); the caller adds it as before.
 * - `notched`: the shape cut an outer loop; `result` is the subtraction (provenance included).
 * - `splits`: the result has more than one outer loop: the hole would split the outline in two.
 * - `empty`: the shape covers every filled part.
 * - `refused`: the boolean refused (a shape that crosses itself, a result touching at a point).
 */
import { analyzeLoops } from './loops'
import {
  type RegionBooleanOutcome,
  type RegionLoopInput,
  type RegionOperationOptions,
  type RegionRefusal,
  type RegionBooleanRefusalKey,
  subtractLoops,
} from './region-cut'
import type { SketchLoop } from '../../model/sketch'

export type NotchOutcome =
  | { kind: 'none' }
  | { kind: 'notched'; result: Extract<RegionBooleanOutcome, { ok: true }> }
  | { kind: 'splits'; result: Extract<RegionBooleanOutcome, { ok: true }> }
  | { kind: 'empty' }
  | { kind: 'refused'; outcome: RegionRefusal<RegionBooleanRefusalKey> }

const asLoops = (loops: readonly RegionLoopInput[]): SketchLoop[] =>
  loops.map((loop) => ({ id: loop.id, vertices: [...loop.vertices] }))

/** How many outer (depth 0) loops `loops` have, or null when they are no valid loop set. */
export function outerLoopCount(loops: readonly RegionLoopInput[]): number | null {
  const analysis = analyzeLoops(asLoops(loops))
  return analysis.valid ? analysis.loops.filter((entry) => entry.depth === 0).length : null
}

/**
 * What the closed `shape` does when added as a hole to the valid loop set `loops`: see the module
 * notes. `loops` that are no valid loop set give `none` (their own problem is the caller's).
 */
export function notchIntoOutline(
  loops: readonly RegionLoopInput[],
  shape: RegionLoopInput,
  options: RegionOperationOptions = {},
): NotchOutcome {
  if (!loops.length) return { kind: 'none' }
  const analysis = analyzeLoops(asLoops(loops))
  if (!analysis.valid) return { kind: 'none' }
  const outerIds = new Set(
    analysis.loops.filter((entry) => entry.depth === 0).map((entry) => entry.loop.id),
  )
  const result = subtractLoops(loops, shape, options)
  if (!result.ok)
    return result.key === 'no-overlap' ? { kind: 'none' } : { kind: 'refused', outcome: result }
  const kept = new Map(result.inputLoops.map((use) => [use.loopIndex, use.whole]))
  const cut = loops.some((loop, index) => outerIds.has(loop.id) && kept.get(index) !== true)
  if (!cut) return { kind: 'none' }
  if (!result.loops.length) return { kind: 'empty' }
  const outer = outerLoopCount(result.loops)
  if (outer !== null && outer > outerIds.size) return { kind: 'splits', result }
  return { kind: 'notched', result }
}

/** The messages of a notch refusal, for a record noun ("floor"). */
export const NOTCH_MESSAGES = Object.freeze({
  splits: (noun: string) =>
    `This hole would split the ${noun} in two: draw two ${noun}s, or keep the hole from crossing the ${noun} from edge to edge.`,
  empty: (noun: string) => `This hole covers the whole ${noun}.`,
  refused: (noun: string) =>
    `This hole crosses the ${noun}'s outline in a way that leaves no valid outline; draw it a little larger or smaller.`,
})

/**
 * `outline` with each of `holes` added in order: a hole inside the outline stays a hole, one that
 * touches or crosses it is subtracted as a notch (`notchIntoOutline`). Returns the loops (the outer
 * outline first) and how many holes became notches, or throws the readable reason (a hole that
 * would split the outline, or cover it). Vertex ids of kept vertices are kept; new ones come from
 * `newId`.
 */
export function loopsWithNotches(
  outline: SketchLoop,
  holes: readonly SketchLoop[],
  newId: () => string,
  noun: string,
): { loops: SketchLoop[]; notches: number } {
  let loops: RegionLoopInput[] = [{ ...outline, closed: true }]
  let notches = 0
  for (const hole of holes) {
    const outcome = notchIntoOutline(loops, { ...hole, closed: true }, { newId })
    if (outcome.kind === 'none') loops = [...loops, { ...hole, closed: true }]
    else if (outcome.kind === 'notched') {
      loops = outcome.result.loops
      notches++
    } else if (outcome.kind === 'splits') throw new Error(NOTCH_MESSAGES.splits(noun))
    else if (outcome.kind === 'empty') throw new Error(NOTCH_MESSAGES.empty(noun))
    else throw new Error(NOTCH_MESSAGES.refused(noun))
  }
  return {
    loops: loops.map((loop) => ({ id: loop.id, vertices: loop.vertices.map((v) => ({ ...v })) })),
    notches,
  }
}
