/**
 * Slope arrows (schema 83): a floor's whole top as one plane rising along an arrow drawn in Edit
 * boundary, level across it. The arrow names its tail height and either the head height or the
 * slope (Revit's Specify); the plane follows from those here. Pure.
 */
import { distance, type Point2 } from '../geometry/vec2'
import type { SlopeArrow } from './slab-shape'
import { isFiniteNumber as finite, isPlainObject as object } from './validation'

/** The messages of the arrow rules (validation and the commands show them). */
export const SLOPE_ARROW_MESSAGES = Object.freeze({
  points: 'A slope arrow needs a tail and a head at different points.',
  specify: 'Choose whether the slope arrow gives the head height or the slope.',
  height: 'Enter finite heights for the slope arrow.',
  slope: 'Enter a slope between −90° and 90°, not including them.',
  withEdges: 'A floor with a slope arrow has no sloped edge; its slope comes from the arrow.',
  withShape: 'A floor with a slope arrow has no shape. Remove the arrow before editing the shape.',
  withRamp: 'A ramp has no slope arrow; its heights come from the ramp.',
  none: 'This floor has no slope arrow.',
})

/** Two points closer than this (mm) are one point. */
const POINT_EPS = 1e-3

const isPoint = (value: unknown): value is Point2 =>
  object(value) && finite(value.x) && finite(value.y)

/** Why `value` is not a valid slope arrow (the message), or null. */
export function slopeArrowError(value: unknown): string | null {
  if (!object(value)) return SLOPE_ARROW_MESSAGES.points
  const { tail, head, specify, tailOffsetMm, headOffsetMm, slopeRadians } = value
  if (!isPoint(tail) || !isPoint(head) || distance(tail, head) <= POINT_EPS)
    return SLOPE_ARROW_MESSAGES.points
  if (!finite(tailOffsetMm)) return SLOPE_ARROW_MESSAGES.height
  if (specify === 'heights') {
    if (slopeRadians !== undefined) return SLOPE_ARROW_MESSAGES.specify
    return finite(headOffsetMm) ? null : SLOPE_ARROW_MESSAGES.height
  }
  if (specify === 'slope') {
    if (headOffsetMm !== undefined) return SLOPE_ARROW_MESSAGES.specify
    return finite(slopeRadians) && Math.abs(slopeRadians) < Math.PI / 2
      ? null
      : SLOPE_ARROW_MESSAGES.slope
  }
  return SLOPE_ARROW_MESSAGES.specify
}

/** The arrow's plan length, tail to head (mm). */
export const slopeArrowRun = (arrow: SlopeArrow): number => distance(arrow.tail, arrow.head)

/** The rise from tail to head (mm; negative when the head is lower). */
export function slopeArrowRise(arrow: SlopeArrow): number {
  if (arrow.specify === 'heights') return (arrow.headOffsetMm ?? 0) - arrow.tailOffsetMm
  return Math.tan(arrow.slopeRadians ?? 0) * slopeArrowRun(arrow)
}

/** The height at the head above the reference elevation (mm). */
export const slopeArrowHeadOffset = (arrow: SlopeArrow): number =>
  arrow.tailOffsetMm + slopeArrowRise(arrow)

/** The slope along the arrow (radians; negative falls toward the head). */
export function slopeArrowSlope(arrow: SlopeArrow): number {
  if (arrow.specify === 'slope') return arrow.slopeRadians ?? 0
  return Math.atan2(slopeArrowRise(arrow), slopeArrowRun(arrow))
}

/** The arrow's plane z = a·x + b·y + c, its tail at `referenceMm` + the tail height. */
export function slopeArrowPlane(
  arrow: SlopeArrow,
  referenceMm: number,
): { a: number; b: number; c: number } {
  const dx = arrow.head.x - arrow.tail.x,
    dy = arrow.head.y - arrow.tail.y
  const k = slopeArrowRise(arrow) / (dx * dx + dy * dy)
  const a = k * dx + 0,
    b = k * dy + 0
  return { a, b, c: referenceMm + arrow.tailOffsetMm - a * arrow.tail.x - b * arrow.tail.y }
}

/**
 * The arrow with the slope `slopeRadians` (`SL`, the Inspector): Specify Slope takes the slope;
 * Specify Heights keeps the tail height and moves the head.
 */
export function withSlopeArrowSlope(arrow: SlopeArrow, slopeRadians: number): SlopeArrow {
  if (arrow.specify === 'slope') return { ...arrow, slopeRadians }
  return {
    ...arrow,
    headOffsetMm: arrow.tailOffsetMm + Math.tan(slopeRadians) * slopeArrowRun(arrow),
  }
}

/**
 * The arrow switched to Specify `specify`, keeping the plane it gives now: Heights takes today's
 * head height, Slope today's slope.
 */
export function withSlopeArrowSpecify(
  arrow: SlopeArrow,
  specify: SlopeArrow['specify'],
): SlopeArrow {
  if (arrow.specify === specify) return arrow
  const base = { tail: arrow.tail, head: arrow.head, tailOffsetMm: arrow.tailOffsetMm }
  return specify === 'heights'
    ? { ...base, specify, headOffsetMm: slopeArrowHeadOffset(arrow) }
    : { ...base, specify, slopeRadians: slopeArrowSlope(arrow) }
}

/**
 * The arrow with its tail and head through `map` (Move, Rotate, Mirror, Scale, copies). The value
 * Specify names is kept: under a scale, fixed heights change the slope and a fixed slope the rise.
 */
export function mappedSlopeArrow(arrow: SlopeArrow, map: (point: Point2) => Point2): SlopeArrow {
  const at = (point: Point2) => {
    const mapped = map({ x: point.x, y: point.y })
    return { x: mapped.x, y: mapped.y }
  }
  return { ...arrow, tail: at(arrow.tail), head: at(arrow.head) }
}

/** `arrow` as it is saved: only the fields its Specify uses, points copied. */
export function cleanSlopeArrow(arrow: SlopeArrow): SlopeArrow {
  const result: SlopeArrow = {
    tail: { x: arrow.tail.x, y: arrow.tail.y },
    head: { x: arrow.head.x, y: arrow.head.y },
    specify: arrow.specify,
    tailOffsetMm: arrow.tailOffsetMm,
  }
  if (arrow.specify === 'heights') result.headOffsetMm = arrow.headOffsetMm ?? arrow.tailOffsetMm
  else result.slopeRadians = arrow.slopeRadians ?? 0
  return result
}
