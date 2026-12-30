/**
 * Pure sketch-dimension string placement, slide, witness re-pick, and click-group helpers.
 */
import { dot, sub, type SketchChain } from '../../../geometry/sketch'
import {
  isSketchSpanMeasure,
  measureSketchDimension,
  sketchDimensionString,
  sketchStringSegment,
  type OutsideLineResolver,
} from '../../../geometry/sketch/dimensions'
import {
  sameSketchDimensionRef,
  type SketchDimension,
  type SketchDimensionRef,
} from '../../../model/sketch'
import { sketchDimensionLine } from '../dimensions'

/** The dimension line of a linear or length dimension: a point on it and its direction. */
function dimensionLineOf(
  dimension: SketchDimension,
  chains: readonly SketchChain[],
  resolveOutside?: OutsideLineResolver,
) {
  const measure = measureSketchDimension(dimension, chains, resolveOutside)
  if (!isSketchSpanMeasure(measure)) return null
  return {
    point: sketchDimensionLine(measure, dimension.placementMm).start,
    direction: measure.direction,
  }
}

/**
 * The line drag of a string (decision 5): dimension `id` at `placementMm` and every other segment
 * of its string (`sketchDimensionString`) on the same line, each measured from its own anchor. The
 * changed dimensions by id; only `id` when it is in no string, or is no linear dimension.
 */
export function sketchDimensionStringPlacements(
  dimensions: readonly SketchDimension[],
  chains: readonly SketchChain[],
  id: string,
  placementMm: number,
  resolveOutside?: OutsideLineResolver,
): Map<string, number> {
  const result = new Map([[id, placementMm]])
  const dimension = dimensions.find((entry) => entry.id === id)
  if (dimension?.kind !== 'linear') return result
  const measure = (entry: SketchDimension) => measureSketchDimension(entry, chains, resolveOutside)
  const string = sketchDimensionString(dimensions, id, measure)
  const line =
    string && string.ids.length > 1
      ? dimensionLineOf({ ...dimension, placementMm }, chains, resolveOutside)
      : null
  if (!string || !line) return result
  for (const entry of dimensions) {
    if (entry.id === id || !string.ids.includes(entry.id)) continue
    const m = measure(entry)
    if (isSketchSpanMeasure(m))
      result.set(entry.id, dot(sub(line.point, m.from), m.offsetDirection))
  }
  return result
}

/** The segment of `id`'s string on the other side of its witness `witness`, or null. */
function sketchDimensionNeighbour(
  dimensions: readonly SketchDimension[],
  chains: readonly SketchChain[],
  id: string,
  witness: SketchDimensionRef,
  resolveOutside?: OutsideLineResolver,
): string | null {
  const string = sketchDimensionString(dimensions, id, (entry) =>
    measureSketchDimension(entry, chains, resolveOutside),
  )
  if (!string) return null
  const at = string.ids.indexOf(id)
  if (at > 0 && sameSketchDimensionRef(string.references[at], witness)) return string.ids[at - 1]
  if (at + 1 < string.ids.length && sameSketchDimensionRef(string.references[at + 1], witness))
    return string.ids[at + 1]
  return null
}

/**
 * The witness grip (decision 6): the witness at `end` of linear dimension `id` picked again as
 * `reference`, its line kept (`sketchStringSegment`). The neighbour of its string
 * (`sketchDimensionString`) that shares that witness takes it too, unless `detach` (Alt). The
 * changed dimensions, or null when one of them would not measure along its line. `shared` tells
 * whether a neighbour shares the witness (the drag's note).
 */
export function sketchDimensionWitnessRepick(
  dimensions: readonly SketchDimension[],
  chains: readonly SketchChain[],
  id: string,
  end: 'a' | 'b',
  reference: SketchDimensionRef,
  detach = false,
  resolveOutside?: OutsideLineResolver,
): { changed: SketchDimension[]; shared: boolean } | null {
  const dimension = dimensions.find((entry) => entry.id === id)
  const old = end === 'a' ? dimension?.a : dimension?.b
  if (dimension?.kind !== 'linear' || !old) return null
  const neighbourId = sketchDimensionNeighbour(dimensions, chains, id, old, resolveOutside)
  const shared = neighbourId !== null
  if (sameSketchDimensionRef(old, reference)) return { changed: [], shared }
  const changed: SketchDimension[] = []
  for (const entry of dimensions) {
    if (entry !== dimension && (detach || entry.id !== neighbourId)) continue
    const line = dimensionLineOf(entry, chains, resolveOutside)
    if (!line || !entry.b) return null
    const [a, b] = sameSketchDimensionRef(entry.a, old)
      ? [reference, entry.b]
      : [entry.a, reference]
    const next = sketchStringSegment(entry.id, a, b, line, chains, resolveOutside)
    if (!next) return null
    changed.push(next)
  }
  return { changed, shared }
}

/**
 * The ids a click on dimension `id` takes: every segment of its string (`sketchDimensionString`),
 * `id` last; `[id]` for a dimension in no string or of another kind.
 */
export function sketchDimensionClickIds(
  dimensions: readonly SketchDimension[],
  chains: readonly SketchChain[],
  id: string,
  resolveOutside?: OutsideLineResolver,
): string[] {
  const string = sketchDimensionString(dimensions, id, (entry) =>
    measureSketchDimension(entry, chains, resolveOutside),
  )
  return string ? [...string.ids.filter((entry) => entry !== id), id] : [id]
}

/**
 * The slide of dimension lines (DL2, DL3): each linear or length dimension of `ids` moves its
 * line by the part of `delta` (sketch mm) square to it, so its `placementMm` changes by
 * `delta · offsetDirection`; the references never move. The other segments of each one's string
 * follow onto its new line, as the line drag (decision 5); with `alone` (Alt) only `pressedId`
 * slides and leaves its string. Angular, radius, diameter and arc-length dimensions are left out.
 * The new placements by id.
 */
export function sketchDimensionSlidePlacements(
  dimensions: readonly SketchDimension[],
  chains: readonly SketchChain[],
  ids: readonly string[],
  pressedId: string,
  delta: { x: number; y: number },
  alone = false,
  resolveOutside?: OutsideLineResolver,
): Map<string, number> {
  const result = new Map<string, number>()
  const sliding = alone ? [pressedId] : [...new Set(ids)]
  for (const id of sliding) {
    const dimension = dimensions.find((entry) => entry.id === id)
    if (!dimension || (dimension.kind !== 'linear' && dimension.kind !== 'length')) continue
    const measure = measureSketchDimension(dimension, chains, resolveOutside)
    if (!isSketchSpanMeasure(measure)) continue
    result.set(id, dimension.placementMm + dot(delta, measure.offsetDirection))
  }
  if (alone) return result
  // The strings follow; a selected segment keeps its own slide (the same line).
  for (const [id, placementMm] of [...result]) {
    const string = sketchDimensionStringPlacements(
      dimensions,
      chains,
      id,
      placementMm,
      resolveOutside,
    )
    for (const [other, next] of string) if (!result.has(other)) result.set(other, next)
  }
  return result
}
