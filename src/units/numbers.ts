/** Plain number arithmetic shared by every layer: holding a value in a range, rounding to a place. */

/** `value` held within [`min`, `max`]. */
export const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value))

/** `value` held within [0, 1]. */
export const clamp01 = (value: number): number => clamp(value, 0, 1)

/** `value` rounded to `digits` decimals ("2 decimals" of 1.005 is 1.01 within float noise). */
export function roundDecimals(value: number, digits: number): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

/** `value` rounded to the nearest multiple of `step` (a step of 0 or less leaves it as it is). */
export function roundToStep(value: number, step: number): number {
  if (!(step > 0)) return value
  return Number.parseFloat((Math.round(value / step) * step).toFixed(6))
}
