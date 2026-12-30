/**
 * The slope value kind: a slope is saved as radians from horizontal, strictly between 0 and a
 * quarter turn, and typed or written as rise in 12, a ratio 1: n, degrees or percent. Every slope
 * field, badge and label goes through here.
 */
import { degToRad, radToDeg } from './angle'
import { type LengthUnits, unitFamily } from './length'

/** How a design writes a slope: `6/12`, `1: 2`, `26.57°` or `50%`. */
export type SlopeFormat = 'rise-12' | 'ratio' | 'degrees' | 'percent'

export type ParseSlopeResult = { ok: true; radians: number } | { ok: false; error: string }

/** The message of every text the slope grammar refuses. */
export const SLOPE_FORMAT_ERROR = 'Enter a slope such as 6/12, 1:2, 26.6° or 50%.'
/** The message of a slope that reads but is flat, falling or vertical. */
export const SLOPE_RANGE_ERROR = 'Enter a slope greater than 0 and less than 90°.'

/** The run of the `rise-12` format: rise in 12 of run. */
export const SLOPE_RISE_RUN = 12
/** Decimals a written slope shows at most, trailing zeros trimmed. */
export const DEFAULT_SLOPE_DECIMAL_PLACES = 2

/** Rise over run as radians from horizontal; a zero run is vertical. */
export const slopeFromRiseRun = (rise: number, run: number): number => Math.atan2(rise, run)
/** Radians as percent: rise per 100 of run. */
export const slopeToPercent = (radians: number): number => Math.tan(radians) * 100
export const slopeFromPercent = (percent: number): number => Math.atan(percent / 100)

/** The slope format of a new design: rise in 12 for the imperial units, degrees for the metric. */
export const defaultSlopeFormat = (units: LengthUnits): SlopeFormat =>
  unitFamily(units) === 'imperial' ? 'rise-12' : 'degrees'

/** A signed plain decimal with a decimal point, as the degree grammar (`parseDegrees`). */
const NUMBER = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)'
const RISE_RUN = new RegExp(`^(${NUMBER})\\s*(?:/|:|\\bin\\b)\\s*(${NUMBER})$`)
const SINGLE = new RegExp(`^(${NUMBER})\\s*(°|deg(?:rees)?|%)?$`)

/**
 * The slope grammar, any case, spaces optional: rise over run (`6/12`, `6:12`, `6 in 12`, `1: 2`),
 * degrees (`26.6°`, `26.6 deg`), percent (`50%`), or a bare number read in `defaultFormat`: the
 * rise in 12, the run per unit rise (the n of 1: n), degrees or percent. Numbers are plain decimals
 * with a decimal point. A slope that is not strictly between flat and vertical is refused with
 * `SLOPE_RANGE_ERROR` (`0`, `-6/12`, `6/0`, `90°`); anything else with `SLOPE_FORMAT_ERROR`.
 */
export function parseSlope(text: string, defaultFormat: SlopeFormat): ParseSlopeResult {
  const raw = text.trim().toLowerCase()
  let radians: number
  const riseRun = RISE_RUN.exec(raw)
  if (riseRun) radians = slopeFromRiseRun(Number(riseRun[1]), Number(riseRun[2]))
  else {
    const single = SINGLE.exec(raw)
    if (!single) return { ok: false, error: SLOPE_FORMAT_ERROR }
    const value = Number(single[1])
    const format: SlopeFormat =
      single[2] === '%' ? 'percent' : single[2] ? 'degrees' : defaultFormat
    if (format === 'degrees') radians = degToRad(value)
    else if (format === 'percent') radians = slopeFromPercent(value)
    else if (format === 'ratio') radians = slopeFromRiseRun(1, value)
    else radians = slopeFromRiseRun(value, SLOPE_RISE_RUN)
  }
  if (!Number.isFinite(radians)) return { ok: false, error: SLOPE_FORMAT_ERROR }
  // Degrees are compared as typed, so `90°` is refused although its radians round below π/2.
  const degrees = radToDeg(radians)
  return radians > 0 && Number(degrees.toPrecision(15)) < 90
    ? { ok: true, radians }
    : { ok: false, error: SLOPE_RANGE_ERROR }
}

/**
 * `parseSlope` for a field where a slope can fall as well as rise (a takeoff depth): one leading
 * sign is taken off and the rest read as usual, so negative radians mean the far end is shallower.
 * Flat and vertical stay refused, and `parseSlope` itself still refuses every negative for the
 * fields that have no such meaning.
 */
export function parseSignedSlope(text: string, defaultFormat: SlopeFormat): ParseSlopeResult {
  const raw = text.trim()
  const parsed = parseSlope(raw.replace(/^[-−+]\s*/, ''), defaultFormat)
  if (!parsed.ok) return parsed
  return { ok: true, radians: /^[-−]/.test(raw) ? -parsed.radians : parsed.radians }
}

/** `formatSlope` with the sign in front (`-1: 2`, not `1: -2`), which `parseSignedSlope` reads back. */
export function formatSignedSlope(
  radians: number,
  format: SlopeFormat,
  options: { decimalPlaces?: number } = {},
): string {
  if (radians === 0 && format === 'ratio') return 'Flat'
  const written = formatSlope(Math.abs(radians), format, options)
  return radians < 0 ? `-${written}` : written
}

/**
 * A slope in `format`, each number with at most `decimalPlaces` decimals (2) and no trailing zeros:
 * `6/12` and `5.5/12` (rise in 12), `1: 2` (run per unit rise), `26.57°`, `50%`. What it writes,
 * `parseSlope` reads back in any field, to the precision written.
 */
export function formatSlope(
  radians: number,
  format: SlopeFormat,
  options: { decimalPlaces?: number } = {},
): string {
  if (!Number.isFinite(radians)) throw new Error('Slope must be finite')
  const places = options.decimalPlaces ?? DEFAULT_SLOPE_DECIMAL_PLACES
  if (!Number.isInteger(places) || places < 0 || places > 10)
    throw new Error('Invalid decimal places')
  const trimmed = (value: number) => Number(value.toFixed(places))
  if (format === 'degrees') return `${trimmed(radToDeg(radians))}°`
  if (format === 'percent') return `${trimmed(slopeToPercent(radians))}%`
  if (format === 'ratio') return `1 : ${trimmed(1 / Math.tan(radians))}`
  return `${trimmed(Math.tan(radians) * SLOPE_RISE_RUN)}/${SLOPE_RISE_RUN}`
}
