/**
 * Field formats and range checks (`FA-f`): what a text field's `format` (`PdfFieldFormat`) does,
 * written once and used by fill, drawing, the appearance builder, export and adoption.
 *
 * - **Values are saved unformatted,** as Acrobat keeps them: a number or percent as the number
 *   (`1234.5`; a percent as its fraction, `0.5` for 50 %, as `AFPercent_Format` reads it), a date
 *   or time as text in its pattern (`01/15/2026`), a special format as its digits (`123456789`).
 *   `formatFieldText` gives what the field shows (`$1,234.50`), `fieldEditText` what its editor
 *   starts with (`1234.5`, `1234,5` for comma decimals, `50` for 50 %), `commitFieldInput` turns
 *   what was typed into the saved value or refuses it with a reason (format, then range), and
 *   `keystrokeAccepted` filters each keystroke as `AF*_Keystroke` does.
 * - **Acrobat's semantics:** `AFNumber_Format` (`sepStyle` 0 to 4, `negStyle` 0 to 3, the currency
 *   string written as is, before or after), `AFPercent_Format`, `util.printd` date and time
 *   patterns (`d dd ddd dddd m mm mmm mmmm yy yyyy H HH h hh M MM s ss t tt`, `\` escapes),
 *   `AFSpecial_Format` (ZIP, ZIP+4, phone, SSN) and `AFRange_Validate` (ends included). A two-digit
 *   year below 50 is 20xx, else 19xx; a date pattern without a year takes the current one.
 * - **Scripts:** `fieldFormatScripts` writes the `/AA /F`, `/K` and `/V` JavaScript exactly as
 *   Acrobat writes it; `parseFieldFormatScripts` reads those calls (and the older `AFDate_Format`,
 *   `AFTime_Format` by index) back into a format, so fill and adoption of a file's form honor them.
 *   Scripts it does not recognize give no format.
 *
 * Pure: no DOM, no pdf-lib (export writes the scripts with `export/form-formats.ts`).
 */
import type { PdfFormFieldActions } from '../../integrations/pdf'
import { escapeRegExp } from '../../units/text'
import type { PdfFormValue } from '../model/form'
import {
  PDF_FIELD_NEGATIVE_STYLES,
  PDF_FIELD_NUMBER_SEPARATORS,
  PDF_FIELD_SPECIAL_FORMATS,
  type PdfFieldFormat,
  type PdfFieldNegativeStyle,
  type PdfFieldNumberSeparator,
  type PdfFieldRange,
  type PdfFieldSpecialFormat,
} from '../model/owned-form'

// ── Lists offered in the Format section ─────────────────────────────────────────────────────

/** Acrobat's date patterns (Format › Date), in its order. */
export const PDF_FIELD_DATE_PATTERNS: readonly string[] = [
  'm/d',
  'm/d/yy',
  'm/d/yyyy',
  'mm/dd/yy',
  'mm/dd/yyyy',
  'mm/yy',
  'mm/yyyy',
  'd-mmm',
  'd-mmm-yy',
  'd-mmm-yyyy',
  'dd-mmm-yy',
  'dd-mmm-yyyy',
  'yy-mm-dd',
  'yyyy-mm-dd',
  'mmm-yy',
  'mmm-yyyy',
  'mmm d, yyyy',
  'mmmm d, yyyy',
  'mmmm-yy',
  'mmmm-yyyy',
  'dd/mm/yyyy',
  'dd.mm.yyyy',
  'm/d/yy h:MM tt',
  'm/d/yy HH:MM',
]

/** Acrobat's time patterns (Format › Time), `AFTime_Format`'s `ptf` 0 to 3. */
export const PDF_FIELD_TIME_PATTERNS: readonly string[] = [
  'HH:MM',
  'h:MM tt',
  'HH:MM:ss',
  'h:MM:ss tt',
]

/** `AFDate_Format(n)`'s patterns (Acrobat 4 and pdf.js). */
const LEGACY_DATE_PATTERNS: readonly string[] = [
  'm/d',
  'm/d/yy',
  'mm/dd/yy',
  'mm/yy',
  'd-mmm',
  'd-mmm-yy',
  'dd-mmm-yy',
  'yy-mm-dd',
  'mmm-yy',
  'mmmm-yy',
  'mmm d, yyyy',
  'mmmm d, yyyy',
  'm/d/yy h:MM tt',
  'm/d/yy HH:MM',
]

/** The labels of the separator styles, by `sepStyle`. */
export const PDF_FIELD_SEPARATOR_LABELS: Readonly<Record<PdfFieldNumberSeparator, string>> = {
  'comma-dot': '1,234.56',
  'none-dot': '1234.56',
  'dot-comma': '1.234,56',
  'none-comma': '1234,56',
  'apostrophe-dot': "1'234.56",
}

/** The labels of the special formats. */
export const PDF_FIELD_SPECIAL_LABELS: Readonly<Record<PdfFieldSpecialFormat, string>> = {
  zip: 'ZIP code',
  zip4: 'ZIP + 4',
  phone: 'Phone number',
  ssn: 'Social Security number',
}

// ── Numbers ─────────────────────────────────────────────────────────────────────────────────

interface Separators {
  group: string
  decimal: string
}

const SEPARATORS: Readonly<Record<PdfFieldNumberSeparator, Separators>> = {
  'comma-dot': { group: ',', decimal: '.' },
  'none-dot': { group: '', decimal: '.' },
  'dot-comma': { group: '.', decimal: ',' },
  'none-comma': { group: '', decimal: ',' },
  'apostrophe-dot': { group: "'", decimal: '.' },
}

const MAX_DECIMALS = 10

/** `value` rounded half away from zero to `decimals`, as fixed-point text without a sign. */
function fixedAbs(value: number, decimals: number): string {
  const abs = Math.abs(value)
  const d = Math.max(0, Math.min(MAX_DECIMALS, Math.round(decimals)))
  // Exponent shifting avoids 1.005 * 100 = 100.49999…
  const shifted = Math.round(Number(`${abs}e${d}`))
  const rounded = Number(`${shifted}e-${d}`)
  return Number.isFinite(rounded) ? rounded.toFixed(d) : abs.toFixed(d)
}

/** Fixed-point text (`1234.50`) with the style's separators (`1.234,50`). */
function separated(fixed: string, separator: PdfFieldNumberSeparator): string {
  const { group, decimal } = SEPARATORS[separator]
  const [whole, fraction] = fixed.split('.')
  const grouped = group ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, group) : whole
  return fraction === undefined ? grouped : `${grouped}${decimal}${fraction}`
}

/** A saved number (`1234.5`, also `1234,5` as `AFMakeNumber` takes it), or null. */
export function savedNumber(raw: string): number | null {
  const text = raw.trim()
  if (!text) return null
  const normalized = /^[-+]?\d*,\d*$/.test(text) ? text.replace(',', '.') : text
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(normalized)) return null
  const n = Number(normalized)
  return Number.isFinite(n) ? n : null
}

/** A number as saved: shortest round-trip text, no float noise (`0.1 + 0.2` → `0.3`). */
export function numberText(value: number): string {
  if (Object.is(value, -0)) return '0'
  return String(Number(value.toPrecision(15)))
}

/** What `AFNumber_Format` shows for `value`; `red` for the red negative styles. */
export function formatNumber(
  value: number,
  format: Extract<PdfFieldFormat, { kind: 'number' }>,
): FormattedText {
  const fixed = fixedAbs(value, format.decimals)
  const negative = value < 0 && Number(fixed) !== 0
  const body = separated(fixed, format.separator)
  const currency = format.currency?.symbol ?? ''
  const before = !format.currency || format.currency.position === 'before'
  const amount = before ? `${currency}${body}` : `${body}${currency}`
  if (!negative) return { text: amount }
  const style = format.negative
  const parens = style === 'parentheses' || style === 'red-parentheses'
  const red = style === 'red' || style === 'red-parentheses'
  const text = parens ? `(${amount})` : style === 'minus' ? `-${amount}` : amount
  return red ? { text, red } : { text }
}

/** What `AFPercent_Format` shows for the fraction `value` (0.5 → `50.00%`). */
export function formatPercent(
  value: number,
  format: Extract<PdfFieldFormat, { kind: 'percent' }>,
): string {
  const fixed = fixedAbs(value * 100, format.decimals)
  const negative = value < 0 && Number(fixed) !== 0
  return `${negative ? '-' : ''}${separated(fixed, format.separator)}%`
}

/**
 * A typed number in the style of `separator`: group separators, a currency `symbol`, a `%`, spaces
 * and parentheses for a negative are allowed; null when it is not a number.
 */
export function parseTypedNumber(
  input: string,
  separator: PdfFieldNumberSeparator,
  symbol = '',
): number | null {
  let text = input.trim()
  if (symbol.trim()) text = text.split(symbol.trim()).join('')
  text = text.replace(/%/g, '').replace(/\s/g, '')
  let negative = false
  if (/^\(.*\)$/.test(text)) {
    negative = true
    text = text.slice(1, -1)
  }
  if (text.startsWith('-')) {
    negative = !negative
    text = text.slice(1)
  } else if (text.startsWith('+')) text = text.slice(1)
  const { group, decimal } = SEPARATORS[separator]
  // A group separator only between digits in threes; without one, none at all.
  if (group) {
    const parts = text.split(decimal)
    if (parts.length > 2) return null
    const whole = parts[0]
    if (whole.includes(group)) {
      if (!new RegExp(`^\\d{1,3}(${escapeRegExp(group)}\\d{3})+$`).test(whole)) return null
      parts[0] = whole.split(group).join('')
    }
    text = parts.join('.')
  } else if (decimal !== '.') {
    if (text.includes('.')) return null
    text = text.replace(decimal, '.')
  }
  if (!/^(\d+\.?\d*|\.\d+)$/.test(text)) return null
  const n = Number(text)
  if (!Number.isFinite(n)) return null
  return negative ? -n : n
}

// ── Dates and times (util.printd patterns) ───────────────────────────────────────────────────

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

type DateToken =
  | { kind: 'literal'; text: string }
  | {
      kind: 'part'
      part: 'd' | 'dd' | 'ddd' | 'dddd' | 'm' | 'mm' | 'mmm' | 'mmmm' | 'yy' | 'yyyy'
    }
  | { kind: 'part'; part: 'H' | 'HH' | 'h' | 'hh' | 'M' | 'MM' | 's' | 'ss' | 't' | 'tt' }

const MAX_RUN: Readonly<Record<string, number>> = { d: 4, m: 4, H: 2, h: 2, M: 2, s: 2, t: 2 }

/** A pattern's tokens (`mm/dd/yyyy` → mm, `/`, dd, `/`, yyyy). */
export function datePatternTokens(pattern: string): DateToken[] {
  const out: DateToken[] = []
  const literal = (text: string) => {
    const last = out.at(-1)
    if (last?.kind === 'literal') last.text += text
    else out.push({ kind: 'literal', text })
  }
  let i = 0
  while (i < pattern.length) {
    const c = pattern[i]
    if (c === '\\') {
      if (i + 1 < pattern.length) literal(pattern[i + 1])
      i += 2
      continue
    }
    let run = 1
    while (pattern[i + run] === c) run++
    if (c === 'y') {
      const take = run >= 4 ? 4 : run >= 2 ? 2 : 0
      if (!take) {
        literal(c)
        i += 1
        continue
      }
      out.push({ kind: 'part', part: take === 4 ? 'yyyy' : 'yy' })
      i += take
      continue
    }
    const max = MAX_RUN[c]
    if (max) {
      const take = Math.min(run, max)
      out.push({ kind: 'part', part: c.repeat(take) } as DateToken)
      i += take
      continue
    }
    literal(c)
    i += 1
  }
  return out
}

/** The parts of a date and time (month 1 to 12). */
export interface DateParts {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0')

/** `util.printd(pattern, date)`. */
export function formatDateParts(parts: DateParts, pattern: string): string {
  const weekday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay()
  const h12 = parts.hour % 12 === 0 ? 12 : parts.hour % 12
  return datePatternTokens(pattern)
    .map((token) => {
      if (token.kind === 'literal') return token.text
      switch (token.part) {
        case 'd':
          return String(parts.day)
        case 'dd':
          return pad(parts.day)
        case 'ddd':
          return DAYS[weekday].slice(0, 3)
        case 'dddd':
          return DAYS[weekday]
        case 'm':
          return String(parts.month)
        case 'mm':
          return pad(parts.month)
        case 'mmm':
          return MONTHS[parts.month - 1].slice(0, 3)
        case 'mmmm':
          return MONTHS[parts.month - 1]
        case 'yy':
          return pad(((parts.year % 100) + 100) % 100)
        case 'yyyy':
          return pad(parts.year, 4)
        case 'H':
          return String(parts.hour)
        case 'HH':
          return pad(parts.hour)
        case 'h':
          return String(h12)
        case 'hh':
          return pad(h12)
        case 'M':
          return String(parts.minute)
        case 'MM':
          return pad(parts.minute)
        case 's':
          return String(parts.second)
        case 'ss':
          return pad(parts.second)
        case 't':
          return parts.hour < 12 ? 'a' : 'p'
        case 'tt':
          return parts.hour < 12 ? 'am' : 'pm'
      }
      return ''
    })
    .join('')
}

/** A JavaScript `Date`'s local parts. */
export function datePartsOf(date: Date): DateParts {
  return {
    year: date.getFullYear(),
    month: date.getMonth() + 1,
    day: date.getDate(),
    hour: date.getHours(),
    minute: date.getMinutes(),
    second: date.getSeconds(),
  }
}

/** Days in `month` (1 to 12) of `year`. */
export const daysInMonth = (year: number, month: number): number =>
  new Date(Date.UTC(year, month, 0)).getUTCDate()

type Slot = 'year' | 'month' | 'day' | 'hour' | 'minute' | 'second'

/**
 * Text read in `pattern` (Acrobat's `AFParseDateEx`, leniently): the numbers in the order the
 * pattern names its parts, month names (three letters at least) and `am`/`pm` anywhere, any
 * separators. Parts the pattern lacks: the current year, day 1, midnight. Null when it is not a
 * date and time that exists.
 */
export function parseDateText(
  input: string,
  pattern: string,
  today = new Date(),
): DateParts | null {
  const text = input.trim()
  if (!text) return null
  const tokens = datePatternTokens(pattern)
  const parts = tokens.flatMap((t) => (t.kind === 'part' ? [t.part] : []))
  const has = (...names: string[]) => parts.some((p) => names.includes(p))

  const words = text.match(/[a-z]+/gi) ?? []
  let month: number | null = null
  let meridiem: 'am' | 'pm' | null = null
  for (const word of words) {
    const lower = word.toLowerCase()
    if (lower === 'am' || lower === 'a') meridiem = 'am'
    else if (lower === 'pm' || lower === 'p') meridiem = 'pm'
    else if (lower.length >= 3) {
      const at = MONTHS.findIndex((name) => name.toLowerCase().startsWith(lower.slice(0, 3)))
      if (at >= 0 && MONTHS[at].toLowerCase().startsWith(lower)) month = at + 1
      else if (!DAYS.some((name) => name.toLowerCase().startsWith(lower))) return null
    } else return null
  }

  // Numeric slots in the pattern's order (a month name in the pattern takes a number too when
  // no name was typed).
  const slots: Slot[] = []
  const widths: number[] = []
  for (const part of parts) {
    const slot: Slot | null =
      part === 'yy' || part === 'yyyy'
        ? 'year'
        : part === 'm' || part === 'mm' || part === 'mmm' || part === 'mmmm'
          ? 'month'
          : part === 'd' || part === 'dd'
            ? 'day'
            : part === 'H' || part === 'HH' || part === 'h' || part === 'hh'
              ? 'hour'
              : part === 'M' || part === 'MM'
                ? 'minute'
                : part === 's' || part === 'ss'
                  ? 'second'
                  : null
    if (!slot || slots.includes(slot)) continue
    if (slot === 'month' && month !== null) continue
    slots.push(slot)
    widths.push(part.length)
  }

  let numbers: string[] = text.match(/\d+/g) ?? []
  // Digits typed without separators (`01152026` for mm/dd/yyyy): split by the pattern's widths.
  if (numbers.length === 1 && slots.length > 1) {
    const total = widths.reduce((sum, w) => sum + w, 0)
    if (numbers[0].length === total) {
      const digits = numbers[0]
      let at = 0
      numbers = widths.map((w) => {
        const piece = digits.slice(at, at + w)
        at += w
        return piece
      })
    }
  }
  // Time parts may be left out (a date typed into a date-and-time pattern).
  const required = slots.filter((slot) => slot !== 'hour' && slot !== 'minute' && slot !== 'second')
  if (numbers.length < required.length || numbers.length > slots.length) return null

  const value: Partial<Record<Slot, number>> = {}
  slots.forEach((slot, i) => {
    if (i < numbers.length) value[slot] = Number(numbers[i])
  })
  if (month !== null) value.month = month

  let year = value.year ?? today.getFullYear()
  const yearDigits = slots.includes('year') ? numbers[slots.indexOf('year')]?.length : 4
  if (yearDigits !== undefined && yearDigits <= 2) year += year < 50 ? 2000 : 1900
  const m = value.month ?? (has('m', 'mm', 'mmm', 'mmmm') ? undefined : 1)
  const day = value.day ?? 1
  let hour = value.hour ?? 0
  const minute = value.minute ?? 0
  const second = value.second ?? 0
  if (m === undefined || m < 1 || m > 12) return null
  if (day < 1 || day > daysInMonth(year, m)) return null
  if (meridiem) {
    if (hour < 1 || hour > 12) return null
    if (meridiem === 'pm' && hour < 12) hour += 12
    else if (meridiem === 'am' && hour === 12) hour = 0
  }
  if (hour < 0 || hour > 23 || minute > 59 || second > 59) return null
  return { year, month: m, day, hour, minute, second }
}

/** `pattern` written for people (`mm/dd/yyyy`, `h:MM tt` → `h:mm am`). */
function patternHint(pattern: string): string {
  return datePatternTokens(pattern)
    .map((token) =>
      token.kind === 'literal'
        ? token.text
        : token.part === 'M' || token.part === 'MM'
          ? token.part.toLowerCase()
          : token.part === 'tt'
            ? 'am'
            : token.part === 't'
              ? 'a'
              : token.part,
    )
    .join('')
}

// ── Special formats (AFSpecial_Format) ────────────────────────────────────────────────────────

const SPECIAL_DIGITS: Readonly<Record<PdfFieldSpecialFormat, readonly number[]>> = {
  zip: [5],
  zip4: [9],
  phone: [10, 7],
  ssn: [9],
}

/** `util.printx` masks of `AFSpecial_Format`. */
function specialMask(special: PdfFieldSpecialFormat, digits: number): string {
  switch (special) {
    case 'zip':
      return '99999'
    case 'zip4':
      return '99999-9999'
    case 'phone':
      return digits === 7 ? '999-9999' : '(999) 999-9999'
    case 'ssn':
      return '999-99-9999'
  }
}

const SPECIAL_EXAMPLE: Readonly<Record<PdfFieldSpecialFormat, string>> = {
  zip: '12345',
  zip4: '12345-6789',
  phone: '(555) 123-4567',
  ssn: '123-45-6789',
}

const SPECIAL_REFUSAL: Readonly<Record<PdfFieldSpecialFormat, string>> = {
  zip: 'Enter a 5-digit ZIP code.',
  zip4: 'Enter a ZIP + 4 code such as 12345-6789.',
  phone: 'Enter a phone number such as (555) 123-4567.',
  ssn: 'Enter a Social Security number such as 123-45-6789.',
}

/** What `AFSpecial_Format` shows for `raw`; `raw` itself when its digits do not fit. */
export function formatSpecial(raw: string, special: PdfFieldSpecialFormat): string {
  const digits = raw.replace(/\D/g, '')
  if (!SPECIAL_DIGITS[special].includes(digits.length)) return raw
  let at = 0
  return [...specialMask(special, digits.length)]
    .map((c) => (c === '9' ? digits[at++] : c))
    .join('')
}

// ── Display, editing and commit ──────────────────────────────────────────────────────────────

/** Text as a field shows it; `red` for the red negative number styles. */
export interface FormattedText {
  text: string
  red?: boolean
}

/** What a field of `format` shows for its saved text `raw` (module comment). */
export function formatDisplay(format: PdfFieldFormat | undefined, raw: string): FormattedText {
  if (!format || !raw) return { text: raw }
  switch (format.kind) {
    case 'number': {
      const n = savedNumber(raw)
      // `AFNumber_Format` shows nothing for a value that is not a number.
      return n === null ? { text: '' } : formatNumber(n, format)
    }
    case 'percent': {
      const n = savedNumber(raw)
      return { text: n === null ? '' : formatPercent(n, format) }
    }
    case 'date':
    case 'time': {
      const parts = parseDateText(raw, format.pattern)
      return { text: parts ? formatDateParts(parts, format.pattern) : raw }
    }
    case 'special':
      return { text: formatSpecial(raw, format.special) }
  }
}

/** `formatDisplay`'s text. */
export const formatFieldText = (format: PdfFieldFormat | undefined, raw: string): string =>
  formatDisplay(format, raw).text

/**
 * The appearance builder's `formatValue` hook (FA-b): the text a field shows for `value` (text
 * fields with a format; other values as their text).
 */
export function formatValue(
  field: { format?: PdfFieldFormat; actions?: PdfFormFieldActions },
  value: PdfFormValue | null | undefined,
): string {
  const raw = typeof value === 'string' ? value : Array.isArray(value) ? (value[0] ?? '') : ''
  return formatFieldText(fieldFormat(field), raw)
}

/** What a field's editor starts with for its saved text `raw` (module comment). */
export function fieldEditText(format: PdfFieldFormat | undefined, raw: string): string {
  if (!format || !raw) return raw
  switch (format.kind) {
    case 'number': {
      const n = savedNumber(raw)
      if (n === null) return raw
      const text = numberText(n)
      return SEPARATORS[format.separator].decimal === ',' ? text.replace('.', ',') : text
    }
    case 'percent': {
      const n = savedNumber(raw)
      if (n === null) return raw
      const text = numberText(n * 100)
      return SEPARATORS[format.separator].decimal === ',' ? text.replace('.', ',') : text
    }
    case 'date':
    case 'time':
      return formatDisplay(format, raw).text
    case 'special':
      return formatSpecial(raw, format.special)
  }
}

/** A commit's outcome: the value to save, or why it is refused. */
export type FieldInputOutcome = { ok: true; value: string } | { ok: false; reason: string }

const refuse = (reason: string): FieldInputOutcome => ({ ok: false, reason })

/** Why `n` is outside `range` (ends included, as `AFRange_Validate`), shown in `show`; or null. */
export function rangeRefusal(
  range: PdfFieldRange | undefined,
  n: number,
  show: (n: number) => string = numberText,
): string | null {
  if (!range) return null
  const { min, max } = range
  const low = min !== undefined && n < min
  const high = max !== undefined && n > max
  if (!low && !high) return null
  if (min !== undefined && max !== undefined)
    return `Enter a value from ${show(min)} to ${show(max)}.`
  if (min !== undefined) return `Enter a value of at least ${show(min)}.`
  return `Enter a value of at most ${show(max as number)}.`
}

/**
 * What `input` (typed into a field of `format`) saves, or the reason it is refused: the format's
 * parse, then its range. Empty input is always accepted (Required is checked elsewhere).
 */
export function commitFieldInput(
  format: PdfFieldFormat | undefined,
  input: string,
  today = new Date(),
): FieldInputOutcome {
  if (!format) return { ok: true, value: input }
  const text = input.trim()
  if (!text) return { ok: true, value: '' }
  switch (format.kind) {
    case 'number': {
      const n = parseTypedNumber(text, format.separator, format.currency?.symbol)
      if (n === null) return refuse('Enter a number.')
      const out = rangeRefusal(format.range, n, (v) => formatNumber(v, format).text)
      return out ? refuse(out) : { ok: true, value: numberText(n) }
    }
    case 'percent': {
      const typed = parseTypedNumber(text, format.separator)
      if (typed === null) return refuse('Enter a percentage.')
      const n = Number((typed / 100).toPrecision(15))
      const out = rangeRefusal(format.range, n, (v) => formatPercent(v, format))
      return out ? refuse(out) : { ok: true, value: numberText(n) }
    }
    case 'date':
    case 'time': {
      const parts = parseDateText(text, format.pattern, today)
      if (!parts)
        return refuse(
          `Enter a ${format.kind === 'date' ? 'date' : 'time'} as ${patternHint(format.pattern)}.`,
        )
      return { ok: true, value: formatDateParts(parts, format.pattern) }
    }
    case 'special': {
      const digits = text.replace(/\D/g, '')
      if (/[^\d\s().+-]/.test(text) || !SPECIAL_DIGITS[format.special].includes(digits.length))
        return refuse(SPECIAL_REFUSAL[format.special])
      return { ok: true, value: digits }
    }
  }
}

/**
 * Whether `next` (the editor's whole text after a keystroke) is allowed while typing, as the
 * `AF*_Keystroke` calls filter: numbers take digits, the style's separators, a sign, the currency
 * and `%`; special formats digits and their separators up to their length; dates and times are
 * only checked on commit.
 */
export function keystrokeAccepted(format: PdfFieldFormat | undefined, next: string): boolean {
  if (!format || !next) return true
  switch (format.kind) {
    case 'number':
    case 'percent': {
      const { group, decimal } = SEPARATORS[format.separator]
      let text = next
      const symbol = format.kind === 'number' ? (format.currency?.symbol.trim() ?? '') : ''
      if (symbol) text = text.split(symbol).join('')
      const allowed = new Set(['0123456789', '-+() %', group, decimal].join(''))
      return [...text].every((c) => allowed.has(c))
    }
    case 'special': {
      if (/[^\d\s().+-]/.test(next)) return false
      return next.replace(/\D/g, '').length <= Math.max(...SPECIAL_DIGITS[format.special])
    }
    case 'date':
    case 'time':
      return true
  }
}

/** The touch keyboard a field's editor asks for (`inputMode`), or undefined for text. */
export function fieldInputMode(
  format: PdfFieldFormat | undefined,
): 'decimal' | 'numeric' | 'tel' | undefined {
  if (!format) return undefined
  if (format.kind === 'number' || format.kind === 'percent') return 'decimal'
  if (format.kind === 'special') return format.special === 'phone' ? 'tel' : 'numeric'
  return undefined
}

/** A short sample of `format` for the Inspector ("1,234.50 USD"). */
export function formatSample(format: PdfFieldFormat, today = new Date()): string {
  switch (format.kind) {
    case 'number':
      return formatNumber(1234.5, format).text
    case 'percent':
      return formatPercent(0.125, format)
    case 'date':
    case 'time':
      return formatDateParts(datePartsOf(today), format.pattern)
    case 'special':
      return SPECIAL_EXAMPLE[format.special]
  }
}

// ── Fields ─────────────────────────────────────────────────────────────────────────────────

const parsedActions = new WeakMap<PdfFormFieldActions, PdfFieldFormat | null>()

/**
 * A field's format: its own (`format`, an owned field) or the one its file's `/AA` scripts say
 * (`actions`, a file field, FA27). Parsed once per actions object.
 */
export function fieldFormat(field: {
  format?: PdfFieldFormat
  actions?: PdfFormFieldActions
}): PdfFieldFormat | undefined {
  if (field.format) return field.format
  const actions = field.actions
  if (!actions) return undefined
  let format = parsedActions.get(actions)
  if (format === undefined) {
    format = parseFieldFormatScripts(actions) ?? null
    parsedActions.set(actions, format)
  }
  return format ?? undefined
}

// ── Scripts (Acrobat's AForm calls) ───────────────────────────────────────────────────────────

/** The JavaScript of `/AA /F`, `/K` and `/V` for a format. */
export interface FieldFormatScripts {
  format?: string
  keystroke?: string
  validate?: string
}

/** A JavaScript string literal as Acrobat writes it (double quotes). */
const jsString = (text: string) =>
  `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r')}"`

/** A JavaScript number literal. */
const jsNumber = (n: number) => numberText(n)

/** The `/AA` scripts Acrobat writes for `format` (none for no format). */
export function fieldFormatScripts(format: PdfFieldFormat | undefined): FieldFormatScripts {
  if (!format) return {}
  const range = (r: PdfFieldRange | undefined): string | undefined =>
    r && (r.min !== undefined || r.max !== undefined)
      ? `AFRange_Validate(${r.min !== undefined}, ${jsNumber(r.min ?? 0)}, ${r.max !== undefined}, ${jsNumber(r.max ?? 0)});`
      : undefined
  const out: FieldFormatScripts = {}
  switch (format.kind) {
    case 'number': {
      const sep = PDF_FIELD_NUMBER_SEPARATORS.indexOf(format.separator)
      const neg = PDF_FIELD_NEGATIVE_STYLES.indexOf(format.negative)
      const symbol = format.currency?.symbol ?? ''
      const prepend = !format.currency || format.currency.position === 'before'
      const args = `${format.decimals}, ${sep}, ${neg}, 0, ${jsString(symbol)}, ${prepend}`
      out.format = `AFNumber_Format(${args});`
      out.keystroke = `AFNumber_Keystroke(${args});`
      const validate = range(format.range)
      if (validate) out.validate = validate
      break
    }
    case 'percent': {
      const sep = PDF_FIELD_NUMBER_SEPARATORS.indexOf(format.separator)
      out.format = `AFPercent_Format(${format.decimals}, ${sep});`
      out.keystroke = `AFPercent_Keystroke(${format.decimals}, ${sep});`
      const validate = range(format.range)
      if (validate) out.validate = validate
      break
    }
    case 'date':
      out.format = `AFDate_FormatEx(${jsString(format.pattern)});`
      out.keystroke = `AFDate_KeystrokeEx(${jsString(format.pattern)});`
      break
    case 'time':
      out.format = `AFTime_FormatEx(${jsString(format.pattern)});`
      out.keystroke = `AFTime_KeystrokeEx(${jsString(format.pattern)});`
      break
    case 'special': {
      const psf = PDF_FIELD_SPECIAL_FORMATS.indexOf(format.special)
      out.format = `AFSpecial_Format(${psf});`
      out.keystroke = `AFSpecial_Keystroke(${psf});`
      break
    }
  }
  return out
}

type JsArg = number | boolean | string

/** The arguments of the first call of `name` in `script`, or null (literals only). */
export function scriptCallArgs(script: string | undefined, name: string): JsArg[] | null {
  if (!script) return null
  const at = script.search(new RegExp(`\\b${name}\\s*\\(`))
  if (at < 0) return null
  let i = script.indexOf('(', at) + 1
  const args: JsArg[] = []
  const skip = () => {
    while (i < script.length && /\s/.test(script[i])) i++
  }
  skip()
  if (script[i] === ')') return args
  while (i < script.length) {
    skip()
    const c = script[i]
    if (c === '"' || c === "'") {
      let text = ''
      i++
      while (i < script.length && script[i] !== c) {
        if (script[i] === '\\' && i + 1 < script.length) {
          const next = script[i + 1]
          text += next === 'n' ? '\n' : next === 'r' ? '\r' : next === 't' ? '\t' : next
          i += 2
        } else text += script[i++]
      }
      if (script[i] !== c) return null
      i++
      args.push(text)
    } else {
      const match = /^(true|false|[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?)/i.exec(script.slice(i))
      if (!match) return null
      const word = match[0]
      args.push(word === 'true' ? true : word === 'false' ? false : Number(word))
      i += word.length
    }
    skip()
    if (script[i] === ',') {
      i++
      continue
    }
    if (script[i] === ')') return args
    return null
  }
  return null
}

const intArg = (arg: JsArg | undefined, fallback: number): number =>
  typeof arg === 'number' && Number.isFinite(arg) ? Math.round(arg) : fallback

const decimalsArg = (arg: JsArg | undefined) => Math.max(0, Math.min(MAX_DECIMALS, intArg(arg, 2)))

const separatorArg = (arg: JsArg | undefined): PdfFieldNumberSeparator =>
  PDF_FIELD_NUMBER_SEPARATORS[intArg(arg, 0)] ?? 'comma-dot'

/** The range of an `AFRange_Validate` call in `script`, or undefined. */
function parseRange(script: string | undefined): PdfFieldRange | undefined {
  const args = scriptCallArgs(script, 'AFRange_Validate')
  if (!args) return undefined
  const range: PdfFieldRange = {}
  if (args[0] === true && typeof args[1] === 'number' && Number.isFinite(args[1]))
    range.min = args[1]
  if (args[2] === true && typeof args[3] === 'number' && Number.isFinite(args[3]))
    range.max = args[3]
  if (range.min === undefined && range.max === undefined) return undefined
  if (range.min !== undefined && range.max !== undefined && range.min > range.max) return undefined
  return range
}

/**
 * The format the `/AA` scripts of a file's field write (the format script, else the keystroke
 * script), with its range from the validate script; undefined when they hold no call Auxx knows.
 */
export function parseFieldFormatScripts(
  scripts: FieldFormatScripts | PdfFormFieldActions | undefined,
): PdfFieldFormat | undefined {
  if (!scripts) return undefined
  const sources = [scripts.format, scripts.keystroke]
  for (const script of sources) {
    const format = parseFormatCall(script)
    if (!format) continue
    if (format.kind === 'number' || format.kind === 'percent') {
      const range = parseRange(scripts.validate)
      if (range) format.range = range
    }
    return format
  }
  return undefined
}

function parseFormatCall(script: string | undefined): PdfFieldFormat | undefined {
  if (!script) return undefined
  const number =
    scriptCallArgs(script, 'AFNumber_Format') ?? scriptCallArgs(script, 'AFNumber_Keystroke')
  if (number) {
    const negative: PdfFieldNegativeStyle =
      PDF_FIELD_NEGATIVE_STYLES[intArg(number[2], 0)] ?? 'minus'
    const format: Extract<PdfFieldFormat, { kind: 'number' }> = {
      kind: 'number',
      decimals: decimalsArg(number[0]),
      separator: separatorArg(number[1]),
      negative,
    }
    const symbol = typeof number[4] === 'string' ? number[4] : ''
    if (symbol) format.currency = { symbol, position: number[5] === false ? 'after' : 'before' }
    return format
  }
  const percent =
    scriptCallArgs(script, 'AFPercent_Format') ?? scriptCallArgs(script, 'AFPercent_Keystroke')
  if (percent)
    return {
      kind: 'percent',
      decimals: decimalsArg(percent[0]),
      separator: separatorArg(percent[1]),
    }
  const dateEx =
    scriptCallArgs(script, 'AFDate_FormatEx') ?? scriptCallArgs(script, 'AFDate_KeystrokeEx')
  if (dateEx && typeof dateEx[0] === 'string' && dateEx[0].trim())
    return { kind: 'date', pattern: dateEx[0] }
  const date = scriptCallArgs(script, 'AFDate_Format') ?? scriptCallArgs(script, 'AFDate_Keystroke')
  if (date) {
    const pattern = LEGACY_DATE_PATTERNS[intArg(date[0], -1)]
    if (pattern) return { kind: 'date', pattern }
  }
  const timeEx =
    scriptCallArgs(script, 'AFTime_FormatEx') ?? scriptCallArgs(script, 'AFTime_KeystrokeEx')
  if (timeEx && typeof timeEx[0] === 'string' && timeEx[0].trim())
    return { kind: 'time', pattern: timeEx[0] }
  const time = scriptCallArgs(script, 'AFTime_Format') ?? scriptCallArgs(script, 'AFTime_Keystroke')
  if (time) {
    const pattern = PDF_FIELD_TIME_PATTERNS[intArg(time[0], -1)]
    if (pattern) return { kind: 'time', pattern }
  }
  const special =
    scriptCallArgs(script, 'AFSpecial_Format') ?? scriptCallArgs(script, 'AFSpecial_Keystroke')
  if (special) {
    const kind = PDF_FIELD_SPECIAL_FORMATS[intArg(special[0], -1)]
    if (kind) return { kind: 'special', special: kind }
  }
  return undefined
}

/**
 * The format and range check of a typed value (FA25, FA27) for form data import and the agent's
 * `set_form_values` (`FormValueValidator`): the value to save, or the refusal.
 */
export function checkFormFieldText(
  field: { format?: PdfFieldFormat; actions?: PdfFormFieldActions },
  text: string,
): { text: string } | { refusal: string } {
  const outcome = commitFieldInput(fieldFormat(field), text)
  return outcome.ok ? { text: outcome.value } : { refusal: outcome.reason }
}
