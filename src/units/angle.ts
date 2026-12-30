/**
 * Angle conversion and normalisation. Physical angles are radians, 0 along +X, counterclockwise
 * positive; degrees are an input/display convenience. Normalised poses lie in [0, period).
 */

/** One full turn, 2π (`Math.PI * 2` and `2 * Math.PI` are the same double). */
export const FULL_TURN_RADIANS = Math.PI * 2

export const degToRad = (degrees: number): number => (degrees * Math.PI) / 180
export const radToDeg = (radians: number): number => (radians * 180) / Math.PI

/**
 * Wraps degrees into [0, period). `period` 360 gives a pose; 180 gives an undirected line direction
 * (joist directions). Same formula as the wall angle input: ((angle % period) + period) % period.
 */
export const normalizeDegrees = (angle: number, period = 360): number =>
  ((angle % period) + period) % period

/**
 * Wraps radians into [0, period), returning in-range values unchanged. `period` 2π gives an object
 * pose; π gives an undirected line direction. Same formula as the object pose normalisation.
 */
export const normalizeRadians = (angle: number, period = FULL_TURN_RADIANS): number =>
  angle >= 0 && angle < period ? angle : ((angle % period) + period) % period

/**
 * Radians as degrees wrapped into [0, period): exactly `normalizeDegrees(radToDeg(radians), period)`.
 * `period` 360 gives a displayed direction or pose; 180 an undirected line direction.
 */
export const radToNormalizedDeg = (radians: number, period = 360): number =>
  normalizeDegrees(radToDeg(radians), period)

export type ParseDegreesResult = { ok: true; degrees: number } | { ok: false; error: string }

export const DEGREES_ERROR = 'Enter a finite angle in degrees.'

/**
 * The degree grammar of every typed angle (canvas badges, item angle, joist direction): an optional
 * sign, a plain decimal with a decimal point (`45`, `12.5`, `30.`, `.5`), and an optional `°`,
 * `deg` or `degrees` suffix (any case), with surrounding spaces ignored. Exponents (`1e3`),
 * hexadecimal or binary forms (`0x1A`, `0b11`), fractions, units, arithmetic and empty text are
 * rejected. The value is not wrapped; callers normalise it for their period.
 */
export function parseDegrees(text: string): ParseDegreesResult {
  const raw = text
    .trim()
    .replace(/(?:°|deg(?:rees)?)$/i, '')
    .trim()
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) || !Number.isFinite(Number(raw)))
    return { ok: false, error: DEGREES_ERROR }
  return { ok: true, degrees: Number(raw) }
}

/** Degrees as text with at most four decimals and no trailing zeros, followed by `°`. */
export const formatDegrees = (degrees: number): string => {
  const rounded = Number(degrees.toFixed(4))
  const display = rounded === 0 || (degrees >= 0 && degrees < 360 && rounded === 360) ? 0 : rounded
  return `${display}°`
}
