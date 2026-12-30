import { parseDegrees } from './angle'
import { parseLength, type LengthUnit } from './length'

/**
 * Relative badge typing: the text typed into the badge or value field of a selected element. A
 * leading `+` or `−` is relative to the value the field shows, a leading `=` forces an absolute
 * value (`=-300`), and text with no prefix is absolute, as before. The value after the prefix is
 * read by the field's own parser (`parseLength`, `parseDegrees`). Pure; no units of its own.
 */

/** A value read by the field's own parser. */
export type EntryParse = (
  text: string,
) => { ok: true; value: number } | { ok: false; error: string }

export type RelativeEntryResult =
  | {
      ok: true
      /** The value to apply: the shown value plus the delta, or the typed absolute value. */
      value: number
      /** True for a `+` / `−` entry: the readout shows `value` beside the field (RBT4). */
      relative: boolean
    }
  | { ok: false; error: string }

/** The prefix of an entry: `+`/`−` relative, `=` absolute, none plain. The minus may be U+2212. */
export type EntryPrefix = 'relative' | 'absolute' | 'plain'

/** Format message of a length entry (RBT5): the three forms. */
export const RELATIVE_LENGTH_FORMAT_ERROR = "Type a length such as 1' 6\", +1' or =-1'."
/** Format message of an angle entry (RBT5). */
export const RELATIVE_ANGLE_FORMAT_ERROR = 'Type an angle such as 90, +15 or =-45.'

const SIGN = /^[+\-−]/
const GENERIC_FORMAT_ERROR = 'Type a value, a change (+ or −) or an absolute value (=).'

/** Which prefix `text` starts with (after trimming). */
export function entryPrefix(text: string): EntryPrefix {
  const t = text.trim()
  if (t.startsWith('=')) return 'absolute'
  return SIGN.test(t) ? 'relative' : 'plain'
}

/**
 * Reads `text` against `current` (the shown value) with the field's `parse`. `formatError`
 * replaces the parser's message when the text does not read (RBT5). `+-`, `--`, `=+` and `+=` are
 * refused; a space after the prefix is allowed (`- 6"`).
 */
export function readRelativeEntry(
  text: string,
  current: number,
  parse: EntryParse,
  formatError?: string,
): RelativeEntryResult {
  const t = text.trim()
  const refuse = (error: string): RelativeEntryResult => ({
    ok: false,
    error: formatError ?? (error || GENERIC_FORMAT_ERROR),
  })
  const prefix = entryPrefix(t)
  if (prefix === 'plain') {
    const parsed = parse(t)
    return parsed.ok ? { ok: true, value: parsed.value, relative: false } : refuse(parsed.error)
  }
  const rest = t.slice(1).trim()
  if (prefix === 'absolute') {
    if (rest.startsWith('+') || rest.startsWith('=')) return refuse('')
    const parsed = parse(rest.replace(/^−/, '-'))
    return parsed.ok ? { ok: true, value: parsed.value, relative: false } : refuse(parsed.error)
  }
  if (SIGN.test(rest) || rest.startsWith('=') || rest === '') return refuse('')
  const parsed = parse(rest)
  if (!parsed.ok) return refuse(parsed.error)
  const sign = t.startsWith('+') ? 1 : -1
  const value = current + sign * parsed.value
  return Number.isFinite(value) ? { ok: true, value, relative: true } : refuse('')
}

/** A length entry in mm against the shown `currentMm`, bare numbers in `defaultUnit`. */
export function readRelativeLength(
  text: string,
  currentMm: number,
  defaultUnit: LengthUnit,
): RelativeEntryResult {
  return readRelativeEntry(
    text,
    currentMm,
    (rest) => {
      const parsed = parseLength(rest, defaultUnit)
      return parsed.ok ? { ok: true, value: parsed.millimeters } : parsed
    },
    RELATIVE_LENGTH_FORMAT_ERROR,
  )
}

/** An angle entry in degrees against the shown `currentDegrees`. */
export function readRelativeDegrees(text: string, currentDegrees: number): RelativeEntryResult {
  return readRelativeEntry(
    text,
    currentDegrees,
    (rest) => {
      const parsed = parseDegrees(rest)
      return parsed.ok ? { ok: true, value: parsed.degrees } : parsed
    },
    RELATIVE_ANGLE_FORMAT_ERROR,
  )
}
