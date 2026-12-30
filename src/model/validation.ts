/**
 * Shared predicates for strict validation of unknown saved JSON. Model and persistence validators
 * use these instead of local copies; none of them coerce or repair a value.
 */

/** Keys that may never be used as saved record identities. */
export const RESERVED_IDS: readonly string[] = ['__proto__', 'constructor', 'prototype']

/** A non-null, non-array object. */
export const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
export const isFiniteNumber = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v)
export const isPositiveNumber = (v: unknown): v is number => isFiniteNumber(v) && v > 0
/** A string of at least one character (whitespace counts). */
export const isText = (v: unknown): v is string => typeof v === 'string' && v.length > 0
/** A string with at least one non-whitespace character. */
export const isNonBlankText = (v: unknown): v is string => typeof v === 'string' && !!v.trim()
/** Non-empty and not a reserved prototype key. */
export const isSafeId = (v: unknown): v is string => isText(v) && !RESERVED_IDS.includes(v)
export const isPoint2 = (v: unknown): v is { x: number; y: number } =>
  isPlainObject(v) && isFiniteNumber(v.x) && isFiniteNumber(v.y)
export const isOneOf = <const T extends readonly unknown[]>(
  values: T,
  v: unknown,
): v is T[number] => values.includes(v)

/** Own keys of `value` that are not in `allowed`, in key order. */
export function unsupportedKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
): string[] {
  return Object.keys(value).filter((key) => !allowed.includes(key))
}

/**
 * The complete key list of `T`: `keysOf<Wall>()(['id', …])` fails to compile when a key is missing
 * or unknown, so saved-field whitelists cannot drift from their interfaces.
 */
export const keysOf =
  <T>() =>
  <const K extends readonly (keyof T & string)[]>(
    keys: K &
      ([Exclude<keyof T, K[number]>] extends [never]
        ? unknown
        : { missingKeys: Exclude<keyof T, K[number]> }),
  ): K =>
    keys

/** `keys` without `key`, as a tuple type `keysOf` can check (a record that leaves out one key of its parent). */
export const withoutKey = <const K extends readonly string[], const X extends K[number]>(
  keys: K,
  key: X,
): Exclude<K[number], X>[] => keys.filter((k): k is Exclude<K[number], X> => k !== key)

/** Every member of the string union `T`, checked at compile time like `keysOf`. */
export const valuesOf =
  <T extends string>() =>
  <const K extends readonly T[]>(
    values: K &
      ([Exclude<T, K[number]>] extends [never]
        ? unknown
        : { missingValues: Exclude<T, K[number]> }),
  ): K =>
    values

/** A field or parameter key (`drawnBy`, `sheetNumber`): `[a-z][a-zA-Z0-9]*`. */
export const isFieldKey = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-z][a-zA-Z0-9]*$/.test(v)

/**
 * A plain object of field key → string of at most `maxLength` characters (sheet field values,
 * symbol parameter values). Returns the error labels found, deduplicated.
 */
export function fieldValuesErrors(value: unknown, label: string, maxLength: number): string[] {
  if (!isPlainObject(value)) return [`Invalid ${label}`]
  const errors = new Set<string>()
  for (const [key, text] of Object.entries(value)) {
    if (!isFieldKey(key)) errors.add(`Invalid ${label} key`)
    if (typeof text !== 'string' || text.length > maxLength) errors.add(`Invalid ${label} value`)
  }
  return [...errors]
}

/** Structural equality of plain JSON values, ignoring key order. */
export function sameJson(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((entry, index) => sameJson(entry, b[index]))
    )
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a)
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => Object.hasOwn(b, key) && sameJson(a[key], b[key]))
    )
  }
  return a === b
}
