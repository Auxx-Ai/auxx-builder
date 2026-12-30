/**
 * What a formula row shows at rest: the result its objects agree on, a range where they differ, or
 * nothing to show but the formula. Kept apart from the row so the logic has no React and the hosts
 * can compute it through their own resolvers.
 */

/** A formula as a resting row reads. */
export type FormulaReading =
  /** Every object gives this, formatted. */
  | { kind: 'value'; text: string }
  /** The objects differ: "8.06–14.2 m³", or "Mixed" for values with no order. */
  | { kind: 'range'; text: string; count: number }
  /** No object gives a result: the row reads as the formula. */
  | { kind: 'none' }
  /** It cannot run. */
  | { kind: 'error'; message: string }

export const NO_FORMULA_READING: FormulaReading = { kind: 'none' }

/** One object's result: null is no value, which neither agrees nor differs. */
export interface FormulaResult<V> {
  value: V | null
  error?: string
}

/** "8.06 m³" and "14.2 m³" as "8.06–14.2 m³"; a unit is shared only when it holds no digit. */
export function rangeText(low: string, high: string): string {
  const unit = (text: string) => /^\S+( \D+)$/.exec(text)?.[1]
  const shared = unit(low)
  return shared && shared === unit(high)
    ? `${low.slice(0, -shared.length)}–${high}`
    : `${low}–${high}`
}

/** What `results` read as, each value formatted by `textOf`. Any error makes the whole an error. */
export function formulaReadingOf<V>(
  results: readonly FormulaResult<V>[],
  textOf: (value: V) => string,
): FormulaReading {
  const failed = results.find((result) => result.error)
  if (failed?.error) return { kind: 'error', message: failed.error }
  const values = results.flatMap((result) => (result.value === null ? [] : [result.value]))
  if (!values.length) return NO_FORMULA_READING
  const texts = new Set(values.map(textOf))
  if (texts.size === 1) return { kind: 'value', text: [...texts][0] }
  const numbers = values.filter((value): value is V & number => typeof value === 'number')
  if (numbers.length < values.length) return { kind: 'range', text: 'Mixed', count: values.length }
  return {
    kind: 'range',
    text: rangeText(textOf(Math.min(...numbers) as V), textOf(Math.max(...numbers) as V)),
    count: values.length,
  }
}
