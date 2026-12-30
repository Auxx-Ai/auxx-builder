// packages/ui/src/components/input-number-utils.ts (copied from AuxxAI)

import { parseNumberText, splitNumberText } from '../../units/number-text'

/**
 * Clamp a value between min and max bounds
 */
export function clampValue(
  value: number | undefined,
  min?: number,
  max?: number,
): number | undefined {
  if (value === undefined) return undefined
  let clamped = value
  if (min !== undefined && clamped < min) clamped = min
  if (max !== undefined && clamped > max) clamped = max
  return clamped
}

/**
 * Increment a value by step, respecting max constraint
 */
export function incrementValue(current: number | undefined, step: number, max?: number): number {
  const newValue = (current ?? 0) + step
  return clampValue(newValue, undefined, max) ?? newValue
}

/**
 * Decrement a value by step, respecting min constraint
 */
export function decrementValue(current: number | undefined, step: number, min?: number): number {
  const newValue = (current ?? 0) - step
  return clampValue(newValue, min, undefined) ?? newValue
}

/**
 * The number typed in a number field: the spreadsheet grammar of `parseNumberText` (`1,250`, `-3`,
 * `.5`, `+5`, `1e3`, `$12`, `(1.5)` for a negative), so the Builder, PDF and Estimator fields read
 * the same text the same way. A number followed by other text counts as that number (`12 px` is
 * 12), as `parseFloat` read it before. Null when the text does not start with a number (or the
 * number is not finite); the field then restores its value.
 */
export function parseNumberFieldText(text: string): number | null {
  const exact = parseNumberText(text)
  if (exact !== null) return exact
  return splitNumberText(text)?.value ?? null
}
