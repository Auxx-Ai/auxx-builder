/**
 * Lengths as drawings write them (improvement plan IM-6): dimension strings and elevations such as
 * `31' - 0"`, `6 1/2"`, `2'-0 1/2"`, `-13' - 6"`, `+91'-0"`, `3600` (millimetres on a metric
 * drawing) or `+12.500` (metres in a metric elevation). The whole text must be the length. A foot
 * mark after the inches of feet and inches (`10'-0'`, RY8) reads as the inch mark.
 */
import { parseLength } from '../../units/length'
import { normalizeScaleText } from '../measure/scale-text'

/** What a bare number means: millimetres (metric dimensions), metres (metric elevations) or nothing. */
export type BareNumberUnit = 'mm' | 'm' | null

/** Marks of feet or inches, or a metric unit word. */
const HAS_UNIT = /['"]|\d\s*(?:mm|m)\b/i

/**
 * The length `text` writes, in millimetres, or null when it is not one length. A bare number counts
 * only with `bare` (the drawing's metric unit); a sign may lead.
 */
export function parseDrawnLength(text: string, bare: BareNumberUnit = null): number | null {
  let t = normalizeScaleText(text).trim()
  // 1'-6-1/2" and 6-1/2": a hyphen between whole inches and their fraction.
  t = t.replace(/(\d)\s*-\s*(\d+\/\d+)/g, '$1 $2')
  // "31' - 0"": spaces around the hyphen after the foot mark.
  t = t.replace(/'\s*-\s*/g, "'-")
  // RY8: "10'-0'": a foot mark typed for the inch mark after the inches of feet and inches.
  t = t.replace(/^([+\-−–±]?\s*\d+'-\d+(?:\s\d+\/\d+)?)'$/, '$1"')
  // A typographic minus reads as a minus; ± (a datum, ±0.000) and + as no sign.
  t = t.replace(/^[−–]\s*/, '-').replace(/^[+±]\s*/, '')
  if (!t || t.length > 24) return null
  if (!HAS_UNIT.test(t)) {
    if (!bare || !/^-?\d+(?:\.\d+)?$/.test(t)) return null
    const value = Number(t)
    return Number.isFinite(value) ? value * (bare === 'm' ? 1000 : 1) : null
  }
  const parsed = parseLength(t, 'in')
  return parsed.ok ? parsed.millimeters : null
}

/** `EL`, `ELEV.`, `ELEVATION`. */
const EL = String.raw`EL(?:EV(?:ATION)?)?\.?`

/**
 * An elevation's text: an optional prefix, then a signed length. The prefixes: `EL.`/`ELEV`
 * (after `T.O. SLAB` and the like), `T.O.S.`/`TOS` and `T/SLAB` (each with an optional `EL.`),
 * `FFL`, `SSL` and `RL` (finished floor, structural slab, reduced level), and `@`; an `=` or `:`
 * may follow (`TOS=`, `RL: `).
 */
const ELEVATION_PREFIX = new RegExp(
  String.raw`^(?:(?:(?:T\.?\s?O\.?\s?\w*\s+)?${EL}|T\.?\s?O\.?\s?S\.?(?:\s*${EL})?|T\s?\/\s?SLAB(?:\s*${EL})?|F\.?F\.?L\.?|S\.?S\.?L\.?|R\.?L\.?)\s*[:=]?\s*|@\s*)`,
  'i',
)

/** Words in a length after its metric unit is taken out: a unit spelled out ("+4 FEET"). */
const WORDS_IN_LENGTH = /[a-z]/i

/**
 * The elevation `text` writes ("EL. 24'-6"", "-13' - 6"", "TOS=100'-6"", "FFL +12.500" on a
 * metric drawing), in millimetres, with whether a prefix named it an elevation; null when it is
 * no elevation. A unit spelled out ("+4 FEET") is a note's length, never an elevation.
 */
export function parseElevationText(
  text: string,
  bare: BareNumberUnit = null,
): { mm: number; prefixed: boolean } | null {
  const t = text.trim()
  const prefix = ELEVATION_PREFIX.exec(t)
  const rest = prefix ? t.slice(prefix[0].length) : t
  if (WORDS_IN_LENGTH.test(rest.replace(/(\d)\s*m?m\b/gi, '$1'))) return null
  const mm = parseDrawnLength(rest, bare)
  return mm === null ? null : { mm, prefixed: !!prefix && prefix[0].length > 0 }
}
