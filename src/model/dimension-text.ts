import {
  LABEL_LEADER_RULE_DEFAULT,
  LABEL_LEADER_RULES,
  type LabelLeaderRule,
  type LabelLeaderShape,
} from './annotation-label'
import { isFiniteNumber, isOneOf, isPlainObject, keysOf, unsupportedKeys } from './validation'

/**
 * Dimension text position: the saved offset of a dimension's text from its default place, and the
 * type's rule for when a leader draws.
 *
 * Contract for every `DTP-*` package. The offset is read in the dimension's own frame, so the text
 * follows when the line slides, the references move or the view turns:
 *
 * - Linear (view `linear-dimension`, sketch `linear` and `length`): `alongMm` along the dimension
 *   line's measured direction, `acrossMm` along its normal (the normal `dimensionLayout` uses).
 * - Angular and Arc length: `alongMm` as arc length along the dimension arc from its middle,
 *   counterclockwise positive; `acrossMm` off the arc, outward (away from the centre) positive.
 * - Radius and Diameter: `alongMm` along the leader (from the centre outward), `acrossMm` along
 *   the leader's left normal.
 *
 * Model millimetres for view dimensions, sketch-plane millimetres for sketch and family
 * dimensions. Absent means the default place; an all-zero offset is never saved.
 */
export interface DimensionTextOffset {
  alongMm: number
  acrossMm: number
}

/**
 * When a moved text draws a leader to its dimension (DTP4, amended by DLB3 and DLB16; Revit's Show
 * Leader When Text Moves): the shared `LABEL_LEADER_RULES` (`annotation-label.ts`), so the leader
 * engine takes the saved value as it is. Saved on the dimension type as `leaderWhenTextMoves`;
 * absent is `DIMENSION_TEXT_LEADER_DEFAULT`, When moved away since schema 140 (Beyond witness lines
 * before). Sketch and family dimensions have no type and use the default.
 */
export const DIMENSION_TEXT_LEADER_RULES = LABEL_LEADER_RULES
export type DimensionTextLeaderRule = LabelLeaderRule
export const DIMENSION_TEXT_LEADER_DEFAULT: DimensionTextLeaderRule = LABEL_LEADER_RULE_DEFAULT
/** What the type editor's Show leader when text moves choices read (American English). */
export const DIMENSION_TEXT_LEADER_LABELS: Readonly<Record<DimensionTextLeaderRule, string>> =
  Object.freeze({
    'moved-away': 'When moved away',
    'beyond-witness-lines': 'Beyond witness lines',
    'away-from-origin': 'Away from origin',
    none: 'Never',
  })

/** What the type editor's Leader shape choices read (DLB1, DLB17; American English). */
export const DIMENSION_LEADER_SHAPE_LABELS: Readonly<Record<LabelLeaderShape, string>> =
  Object.freeze({ line: 'Line', arc: 'Arc', elbow: 'Elbow' })

/** True when `offset` is present and not the default place. */
export const hasDimensionTextOffset = (
  offset: DimensionTextOffset | undefined | null,
): offset is DimensionTextOffset => !!offset && (offset.alongMm !== 0 || offset.acrossMm !== 0)

/** `offset` as saved: absent for the default place (an all-zero offset is never written). */
export const savedDimensionTextOffset = (
  offset: DimensionTextOffset | undefined | null,
): DimensionTextOffset | undefined =>
  hasDimensionTextOffset(offset)
    ? { alongMm: offset.alongMm, acrossMm: offset.acrossMm }
    : undefined

/** The keys of a saved `DimensionTextOffset`. */
export const DIMENSION_TEXT_OFFSET_KEYS = keysOf<DimensionTextOffset>()(['alongMm', 'acrossMm'])

/**
 * Whether `value` is a valid saved `textOffset` (schema 139): an object of exactly the two finite
 * numbers, not both zero (the default place is saved as no offset).
 */
export const isDimensionTextOffset = (value: unknown): value is DimensionTextOffset =>
  isPlainObject(value) &&
  !unsupportedKeys(value, DIMENSION_TEXT_OFFSET_KEYS).length &&
  isFiniteNumber(value.alongMm) &&
  isFiniteNumber(value.acrossMm) &&
  (value.alongMm !== 0 || value.acrossMm !== 0)

/** Whether `value` is a saved `leaderWhenTextMoves` rule. */
export const isDimensionTextLeaderRule = (value: unknown): value is DimensionTextLeaderRule =>
  isOneOf(DIMENSION_TEXT_LEADER_RULES, value)

/**
 * A dimension type's Read convention (Revit's Read Convention): which way a view dimension's text
 * reads.
 *
 * - `up-left`: along the dimension's direction, flipped to read left to right; an exactly vertical
 *   one reads bottom to top, its top facing left. The text stands above the line (DRC4).
 * - `up-right`: the same, except an exactly vertical one reads top to bottom, its top facing right.
 * - `horizontal`: level in the view, centered on the line with the paper mask (the look before
 *   schema 145).
 *
 * Saved on the dimension type as `readConvention`; absent is `DIMENSION_READ_CONVENTION_DEFAULT`.
 * Type only (DRC7): no dimension override. Sketch and family dimensions have no type and read
 * `up-left`.
 */
export const DIMENSION_READ_CONVENTIONS = ['up-left', 'up-right', 'horizontal'] as const
export type DimensionReadConvention = (typeof DIMENSION_READ_CONVENTIONS)[number]
export const DIMENSION_READ_CONVENTION_DEFAULT: DimensionReadConvention = 'up-left'
/** What the type editor's Read convention choices read (American English). */
export const DIMENSION_READ_CONVENTION_LABELS: Readonly<Record<DimensionReadConvention, string>> =
  Object.freeze({ 'up-left': 'Up, Left', 'up-right': 'Up, Right', horizontal: 'Horizontal' })
/** The gallery tiles' muted second line (DRC8; American English). */
export const DIMENSION_READ_CONVENTION_HINTS: Readonly<Record<DimensionReadConvention, string>> =
  Object.freeze({
    'up-left': 'Along the line',
    'up-right': 'Vertical reads down',
    horizontal: 'Always level',
  })
export const isDimensionReadConvention = (value: unknown): value is DimensionReadConvention =>
  isOneOf(DIMENSION_READ_CONVENTIONS, value)
