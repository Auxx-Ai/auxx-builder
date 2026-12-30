/**
 * The fixed ids of system pattern records, in a module without imports so that `patterns.ts`,
 * `pattern-refs.ts` and `catalog/system-patterns.ts` share them without an import cycle.
 * `pattern-refs.ts` re-exports them (the contract's names).
 */

/** Solid fill (Revit's element 3): a system fill record with `solid: true` and no families. */
export const SOLID_FILL_PATTERN_ID = 'fill-pattern-solid'
/** Solid line: a system line record with no segments (the only record allowed none). */
export const SOLID_LINE_PATTERN_ID = 'line-pattern-solid'
/** System record ids start with one of these (besides the two solids). */
export const SYSTEM_FILL_PATTERN_PREFIX = 'fill-pattern-sys-'
export const SYSTEM_LINE_PATTERN_PREFIX = 'line-pattern-sys-'

/** Whether `id` names a system record (built in, not editable, never saved in a design). */
export function isSystemPatternId(id: string): boolean {
  return (
    id === SOLID_FILL_PATTERN_ID ||
    id === SOLID_LINE_PATTERN_ID ||
    id.startsWith(SYSTEM_FILL_PATTERN_PREFIX) ||
    id.startsWith(SYSTEM_LINE_PATTERN_PREFIX)
  )
}

/** A saved record id (`isSafeId` of `validation.ts`: any nonempty string) with `prefix`. */
const hasPrefix = (value: unknown, prefix: string): value is string =>
  typeof value === 'string' && value.length > prefix.length && value.startsWith(prefix)

/** Whether `value` has the shape of a fill pattern ref (`'none'` or a `fill-pattern-…` id). */
export const isFillPatternRef = (value: unknown): value is 'none' | `fill-pattern-${string}` =>
  value === 'none' || hasPrefix(value, 'fill-pattern-')

/** Whether `value` has the shape of a line pattern ref (a `line-pattern-…` id). */
export const isLinePatternRef = (value: unknown): value is `line-pattern-${string}` =>
  hasPrefix(value, 'line-pattern-')
