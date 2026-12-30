import { NUMERIC_TOLERANCE_MM } from '../config/editor-policy'
import { isFiniteNumber, isPlainObject, keysOf, unsupportedKeys } from './validation'

/** View range of a plan view as offsets from its level's elevation. */
export interface PlanViewRange {
  topOffsetMm: number
  cutOffsetMm: number
  bottomOffsetMm: number
  /** View depth (schema 23): at or below `bottomOffsetMm`. Equal means nothing is drawn beyond. */
  viewDepthOffsetMm: number
}

export const PLAN_RANGE_KEYS = keysOf<PlanViewRange>()([
  'topOffsetMm',
  'cutOffsetMm',
  'bottomOffsetMm',
  'viewDepthOffsetMm',
])
/**
 * Whether `range` has a plan view range's shape and order: finite offsets with View depth at or
 * below Bottom, below Cut plane, below Top, at the geometry tolerance. A view template's range and
 * a plan region's use it.
 */
export function planViewRangeValid(range: unknown): range is PlanViewRange {
  if (!isPlainObject(range) || unsupportedKeys(range, PLAN_RANGE_KEYS).length) return false
  const {
    topOffsetMm: top,
    cutOffsetMm: cut,
    bottomOffsetMm: bottom,
    viewDepthOffsetMm: depth,
  } = range
  return (
    isFiniteNumber(top) &&
    isFiniteNumber(cut) &&
    isFiniteNumber(bottom) &&
    isFiniteNumber(depth) &&
    depth <= bottom + NUMERIC_TOLERANCE_MM &&
    bottom + NUMERIC_TOLERANCE_MM < cut &&
    cut + NUMERIC_TOLERANCE_MM < top
  )
}
/** Refusal of a view range whose View depth is above its Bottom. */
export const VIEW_DEPTH_ABOVE_BOTTOM = 'View depth must be at or below Bottom'

/**
 * `preferences.planRangeDefault` (design step `plan-range-default`): which default range a plan
 * view without a saved range uses. Absent: Revit's stock ranges in the design's unit family (floor
 * plans Top 2300 / Cut 1200 / View depth −900 mm, imperial 7'-6" / 4'-0" / −3'-0"; ceiling plans
 * Cut 2300 mm / 7'-6" with Top at the level above). `'ceiling'`: the earlier level-following range
 * (Top at the ceiling plane, so a lift hosted on it stays in the floor plan), kept by every design
 * saved before the step and given to new Shopify embed designs.
 */
export type PlanRangeDefault = 'ceiling'
