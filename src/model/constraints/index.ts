/**
 * The shared vocabulary of constraints (element hierarchy wave C, `EH-LOCK-a`). Families (wave C,
 * direction A: planes measured from planes, `src/model/family/constraints.ts`) and model items
 * (wave E, saved relation records and one propagation step) share the words, the kinds, the
 * refusals and the saved intent on a dimension record. They do not share the evaluator. Nothing
 * here imports a family.
 *
 * Words: a constraint (Constrain, Release, Constrained, EQ, Align and lock; a padlock glyph) is never
 * a "lock". In this product "lock" means the item lock (`locked` on records, the pin) and the
 * wall locks of floor edges.
 *
 * **Refuse, never relax.** An edit that a constraint cannot follow is refused with a message that
 * names the constraint. A constraint is never dropped silently. Only Release, or deleting what it
 * refers to (which releases it in the same step), removes one.
 */
import { isPlainObject } from '../validation'

// -------------------------------------------------------------------------------------------------
// Kinds and names
// -------------------------------------------------------------------------------------------------

/**
 * What a constraint holds:
 * - `distance`: Constrain on a linear dimension, the moved side held at its distance from the anchor;
 * - `aligned`: Align and lock (R2), a distance of 0 with no dimension record;
 * - `equal`: EQ, the inner references of one string spaced equally between its two ends.
 */
export const CONSTRAINT_KINDS = ['distance', 'aligned', 'equal'] as const
export type ConstraintKind = (typeof CONSTRAINT_KINDS)[number]

/** What an edit that a constraint cannot follow does: always refused. */
export const CONSTRAINT_CONFLICT_RULE = 'refuse' as const

/** The names in the UI: commands, the Inspector switch and the EQ toggle. */
export const CONSTRAINT_NAMES = {
  constrain: 'Constrain',
  release: 'Release',
  constrained: 'Constrained',
  equal: 'EQ',
  alignAndLock: 'Align and lock',
} as const

// -------------------------------------------------------------------------------------------------
// Messages
// -------------------------------------------------------------------------------------------------

/**
 * User-facing refusals and notices of constraints (Behaviour). The names they take are what the
 * user sees: a plane, part or item name, "dimension 3".
 */
export const CONSTRAINT_MESSAGES = {
  builtinMoved: (plane: string) => `${plane} is a built-in plane; constrain the other side.`,
  hostLeads: (host: string) => `${host} leads; it does not move with a constraint.`,
  alreadySet: (side: string, by: string) => `${side} is already set by ${by}.`,
  setBy: (side: string, by: string) => `${side} is set by ${by}.`,
  cycle: (side: string) => `This would make ${side} depend on itself.`,
  labelled: (parameter: string) => `Held by its label ${parameter}.`,
  equalReferences: 'Dimension the parts’ lines and edges for EQ.',
  notOffered: 'Only a linear dimension along the family’s axes can be constrained.',
  notOneString: 'EQ needs two or more linear dimensions in one string along one axis.',
  zero: 'A dimension of zero length cannot be constrained.',
  same: 'Both ends of this dimension lie on the same plane.',
  typedConstrained: 'This dimension is constrained; release it to change it.',
  typedEqual: 'Set by EQ.',
  held: (by: string) => `Held by ${by}. Release it first.`,
  usedByPlane: (plane: string) => `Used by plane ${plane}.`,
  notConstrained: 'This dimension is not constrained.',
  notEqual: 'These dimensions are not set by EQ.',
  notAligned: 'This line is not aligned and locked.',
  alignFirst: 'Align the line to its target first.',
  missingDimension: 'This dimension is no longer available.',
  missingPlane: 'This plane is no longer available.',
  axis: 'Both planes must run along the same axis.',
  unresolved: 'This dimension no longer measures anything.',
  released: (side: string, mm: string) =>
    `Released; ${side} now stays at ${mm} mm under every type.`,
  releaseAndContinue: 'Release constraints and continue',
} as const

/** How refusals name a dimension: "dimension 3" (its place in its list, from 0). */
export const dimensionName = (index: number): string => `dimension ${index + 1}`

// -------------------------------------------------------------------------------------------------
// The saved intent on a dimension record
// -------------------------------------------------------------------------------------------------

/**
 * The constraint intent a dimension record saves (wave C schema step): `constrained` (Constrain,
 * renamed from schema 51's `locked`) and `equalGroup` (EQ: every member of one list with the same
 * group). The mechanism that holds them belongs to the record's owner: planes in a family, and
 * relation records for model items (wave E).
 */
export interface ConstraintIntent {
  constrained?: true
  equalGroup?: string
}
export const CONSTRAINT_INTENT_KEYS = ['constrained', 'equalGroup'] as const

/** Whether a dimension record is constrained. */
export const isConstrained = (record: ConstraintIntent): boolean => record.constrained === true

/** Whether a dimension record is a member of an EQ group. */
export const isEqualMember = (record: ConstraintIntent): boolean =>
  typeof record.equalGroup === 'string'

/** Whether a dimension record holds any constraint intent. */
export const hasConstraintIntent = (record: ConstraintIntent): boolean =>
  isConstrained(record) || isEqualMember(record)

/** Shape errors of the intent fields of an unknown record (`constrained` true, a group text). */
export function constraintIntentErrors(value: unknown): string[] {
  if (!isPlainObject(value)) return []
  const errors: string[] = []
  if (value.constrained !== undefined && value.constrained !== true)
    errors.push('Invalid dimension constraint')
  if (
    value.equalGroup !== undefined &&
    (typeof value.equalGroup !== 'string' || !value.equalGroup.trim())
  )
    errors.push('Invalid dimension equal group')
  return errors
}

/**
 * Typing a value into a dimension record: the refusal when it is constrained or set by EQ, else
 * undefined (the value moves the geometry once).
 */
export function typedValueRefusalOf(record: ConstraintIntent | undefined): string | undefined {
  if (!record) return undefined
  if (isConstrained(record)) return CONSTRAINT_MESSAGES.typedConstrained
  if (isEqualMember(record)) return CONSTRAINT_MESSAGES.typedEqual
  return undefined
}

// -------------------------------------------------------------------------------------------------
// Outcomes
// -------------------------------------------------------------------------------------------------

/** A constraint edit's outcome: the new value (inputs are never changed) and a notice, or the refusal. */
export type ConstraintOutcome<T> =
  | { ok: true; value: T; notice?: string }
  | { ok: false; error: string }

/** The refusal outcome ("refuse, never relax"). */
export const refuseConstraint = (error: string): { ok: false; error: string } => ({
  ok: false,
  error,
})
