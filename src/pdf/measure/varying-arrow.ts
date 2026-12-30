/**
 * A slope arrow's plane: value = a·x + b·y + c at a page point, rising along tail to head and level
 * across it, read over the whole outline wherever the arrow lies. As Design's arrow
 * (`src/editor/sketch/slope-arrow.ts`), its value being a depth and not a height. Pure.
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfMeasureVertex, PdfVaryingArrow, PdfVaryingValue } from '../model/measurement'
import { flattenVertices } from '../model/polygon'
import { settledValue, varyingTolerance } from './varying-surface'

export interface PdfArrowPlane {
  a: number
  b: number
  c: number
}

/** The shortest arrow that gives a direction, page mm. */
export const ARROW_LEAST_RUN_MM = 1e-3

export const ARROW_TEXTS = Object.freeze({
  tooShort: 'A slope arrow needs its tail and head apart.',
  slopeRange: 'Enter a slope between flat and vertical.',
  negative: 'A value can’t be below 0.',
  belowZero: (name: string) =>
    `${name}'s slope arrow reaches below 0 on this object. Change its values or redraw it.`,
  needsScale: (name: string) =>
    `${name}'s slope arrow is set by a slope, which needs a scale on this page.`,
})

const arrowNumber = (value: PdfVaryingValue | undefined): number | undefined =>
  typeof value === 'object' ? value.valueMm : value

const planeAt = (plane: PdfArrowPlane, point: Point2): number =>
  plane.a * point.x + plane.b * point.y + plane.c

/** What the plane reads over `loops`, arcs flattened, before settling. */
const planeValues = (
  plane: PdfArrowPlane,
  loops: readonly (readonly PdfMeasureVertex[])[],
): number[] =>
  loops.flatMap((loop) => flattenVertices(loop, true).map((point) => planeAt(plane, point)))

/** The arrow's plane, page mm in and real mm out; null while it lacks a value or (slope) a scale. */
export function arrowPlane(arrow: PdfVaryingArrow): PdfArrowPlane | null {
  const tail = arrowNumber(arrow.tailValue)
  const dx = arrow.head.x - arrow.tail.x
  const dy = arrow.head.y - arrow.tail.y
  const run = Math.hypot(dx, dy)
  if (tail === undefined || !(run > 0)) return null
  let rise: number
  if (arrow.specify === 'values') {
    const head = arrowNumber(arrow.headValue)
    if (head === undefined) return null
    rise = (head - tail) / run
  } else {
    if (arrow.slopeRadians === undefined || !arrow.runRatio) return null
    rise = Math.tan(arrow.slopeRadians) * arrow.runRatio
  }
  const a = (rise * dx) / run
  const b = (rise * dy) / run
  return { a, b, c: tail - a * arrow.tail.x - b * arrow.tail.y }
}

/**
 * What a field with this arrow reads over `loops`: `below-zero` where any point of the outline,
 * arcs flattened, is below zero past `varyingTolerance` of those values (VF36); running to 0 is a
 * wedge, and complete. Neither clamped nor refused: an outline edit can bring it back.
 */
export function arrowState(
  arrow: PdfVaryingArrow,
  loops: readonly (readonly PdfMeasureVertex[])[],
): 'complete' | 'incomplete' | 'needs-scale' | 'below-zero' {
  const missing =
    arrow.tailValue === undefined ||
    (arrow.specify === 'values' ? arrow.headValue === undefined : arrow.slopeRadians === undefined)
  if (missing) return 'incomplete'
  const plane = arrowPlane(arrow)
  if (!plane) return 'needs-scale'
  const values = planeValues(plane, loops)
  const tolerance = varyingTolerance(values)
  return values.some((value) => value < -tolerance) ? 'below-zero' : 'complete'
}

/** The arrow's plane where it can be read over `loops` as a field's value; null: blank and flagged. */
export function arrowPlaneOver(
  arrow: PdfVaryingArrow,
  loops: readonly (readonly PdfMeasureVertex[])[],
): ((point: Point2) => number) | null {
  if (arrowState(arrow, loops) !== 'complete') return null
  const plane = arrowPlane(arrow)
  if (!plane) return null
  const tolerance = varyingTolerance(planeValues(plane, loops))
  return (point) => settledValue(planeAt(plane, point), tolerance)
}

/** What the arrow's own ends read, for its label; undefined where its plane is not known. */
export function arrowEndValues(arrow: PdfVaryingArrow): {
  tail: number | undefined
  head: number | undefined
} {
  const plane = arrowPlane(arrow)
  if (!plane) return { tail: arrowNumber(arrow.tailValue), head: arrowNumber(arrow.headValue) }
  const [tail, head] = [planeAt(plane, arrow.tail), planeAt(plane, arrow.head)]
  const tolerance = varyingTolerance([tail, head])
  return { tail: settledValue(tail, tolerance), head: settledValue(head, tolerance) }
}

/** The real slope the arrow makes at `ratio` (real mm per page mm); null where it cannot be told. */
export function arrowSlopeRadians(arrow: PdfVaryingArrow, ratio: number | null): number | null {
  if (arrow.specify === 'slope') return arrow.slopeRadians ?? null
  const tail = arrowNumber(arrow.tailValue)
  const head = arrowNumber(arrow.headValue)
  const run = Math.hypot(arrow.head.x - arrow.tail.x, arrow.head.y - arrow.tail.y)
  if (tail === undefined || head === undefined || !ratio || !(run > 0)) return null
  return Math.atan((head - tail) / (run * ratio))
}

/**
 * The arrow on another Specify, keeping the plane it has where it has one: Slope gets the slope its
 * values make at `ratio`, Values the head its plane reads (blank when that is below zero, as a value
 * below zero is not saved). A link at the head becomes the number it reads.
 */
export function respecifiedArrow(
  arrow: PdfVaryingArrow,
  specify: PdfVaryingArrow['specify'],
  ratio: number | null,
): PdfVaryingArrow {
  if (arrow.specify === specify) return arrow
  const { headValue: _head, slopeRadians: _slope, runRatio: _ratio, ...base } = arrow
  if (specify === 'slope') {
    const slopeRadians = arrowSlopeRadians(arrow, ratio)
    return {
      ...base,
      specify,
      ...(slopeRadians !== null ? { slopeRadians } : {}),
      ...(ratio ? { runRatio: ratio } : {}),
    }
  }
  const { head } = arrowEndValues(arrow)
  return { ...base, specify, ...(head !== undefined && head >= 0 ? { headValue: head } : {}) }
}

/** Arrows with their ends through `map` (Move, Rotate, Scale, Mirror; a sheet's frame at a seam). */
export function mappedArrows(
  arrows: Readonly<Record<string, PdfVaryingArrow>>,
  map: (point: Point2) => Point2,
): Record<string, PdfVaryingArrow> {
  return Object.fromEntries(
    Object.entries(arrows).map(([id, arrow]) => [
      id,
      { ...arrow, tail: map(arrow.tail), head: map(arrow.head) },
    ]),
  )
}

/** A change to a drawn arrow's fields: an end's value (null: blank), its slope, or its Specify. */
export type PdfVaryingArrowChange =
  | { end: 'tail' | 'head'; value: PdfVaryingValue | null }
  | { slopeRadians: number | null }
  | { specify: PdfVaryingArrow['specify'] }

/**
 * The arrow with one of its fields changed (in Edit sketch), or why it is refused. A value may be
 * exactly 0 (VF36) and never below it. `ratio` is the page's real mm per page mm, for a slope.
 */
export function changedArrow(
  arrow: PdfVaryingArrow,
  change: PdfVaryingArrowChange,
  ratio: number | null,
): PdfVaryingArrow | { refusal: string } {
  if ('specify' in change) return respecifiedArrow(arrow, change.specify, ratio)
  if ('slopeRadians' in change) {
    const { slopeRadians: _old, ...rest } = arrow
    const radians = change.slopeRadians
    if (radians === null) return rest
    if (!(Math.abs(radians) < Math.PI / 2)) return { refusal: ARROW_TEXTS.slopeRange }
    return { ...rest, slopeRadians: radians, ...(ratio ? { runRatio: ratio } : {}) }
  }
  const number =
    typeof change.value === 'object' && change.value ? change.value.valueMm : change.value
  if (number !== null && !(number >= 0)) return { refusal: ARROW_TEXTS.negative }
  const key = change.end === 'tail' ? 'tailValue' : 'headValue'
  const { [key]: _old, ...rest } = arrow
  return change.value === null ? rest : { ...rest, [key]: change.value }
}
