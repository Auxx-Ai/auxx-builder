/**
 * Saved values in a canonical form, for comparing two of them: object keys sorted and `undefined`
 * values left out, so equal values give the same JSON whatever order their keys were written in.
 */

/** `value` with every object's keys sorted and its `undefined` values left out. */
function canonicalJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalJson)
  if (value === null || typeof value !== 'object') return value
  const record = value as Record<string, unknown>
  return Object.fromEntries(
    Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => [key, canonicalJson(record[key])]),
  )
}

/** `value` as canonical JSON (`canonicalJson`): equal saved values give equal text. */
export const canonicalJsonText = (value: unknown): string => JSON.stringify(canonicalJson(value))
