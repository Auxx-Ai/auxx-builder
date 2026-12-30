/**
 * The text of a date field (`DateInput`). The stored value is an ISO day, `YYYY-MM-DD` (what the
 * native date inputs stored), or `''` for none. The field shows the day in the locale's short
 * numeric form (`10/15/2026`, `15.10.2026`) and reads back both that form and ISO. Pure; no
 * imports.
 */

type DatePart = 'year' | 'month' | 'day'

interface LocaleDateForm {
  /** The order of the parts in the locale's numeric date. */
  order: readonly DatePart[]
  /** The separator between the parts (`/`, `.`, `-`). */
  separator: string
}

const forms = new Map<string, LocaleDateForm>()

function localeForm(locale?: string): LocaleDateForm {
  const key = locale ?? ''
  const cached = forms.get(key)
  if (cached) return cached
  const parts = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'UTC',
  }).formatToParts(new Date(Date.UTC(2026, 10, 25)))
  const order = parts
    .map((part) => part.type)
    .filter((type): type is DatePart => type === 'year' || type === 'month' || type === 'day')
  const separator = parts.find((part) => part.type === 'literal')?.value ?? '/'
  const form: LocaleDateForm =
    order.length === 3 ? { order, separator } : { order: ['year', 'month', 'day'], separator: '-' }
  forms.set(key, form)
  return form
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function isoDay(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || year < 1 || year > 9999) return null
  if (!Number.isInteger(month) || month < 1 || month > 12) return null
  if (!Number.isInteger(day) || day < 1 || day > daysInMonth(year, month)) return null
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** A two-digit year: within fifty years ahead of `today` in this century, else the last. */
function fullYear(text: string, today: Date): number {
  const year = Number(text)
  if (text.length > 2) return year
  const century = Math.floor(today.getFullYear() / 100) * 100
  const candidate = century + year
  return candidate > today.getFullYear() + 50 ? candidate - 100 : candidate
}

/** The parts of an ISO day, or null when `value` is not a real `YYYY-MM-DD` day. */
export function isoDateParts(value: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])]
  return isoDay(year, month, day) ? { year, month, day } : null
}

/** `value` (an ISO day) as the locale shows it; `''` stays empty, anything else shows as is. */
export function formatDateText(value: string, locale?: string): string {
  const parts = isoDateParts(value)
  if (!parts) return value
  const { order, separator } = localeForm(locale)
  return order
    .map((part) =>
      part === 'year' ? String(parts.year).padStart(4, '0') : String(parts[part]).padStart(2, '0'),
    )
    .join(separator)
}

/** The locale's form as a hint, e.g. `MM/DD/YYYY`. */
export function dateTextPlaceholder(locale?: string): string {
  const { order, separator } = localeForm(locale)
  return order
    .map((part) => (part === 'year' ? 'YYYY' : part === 'month' ? 'MM' : 'DD'))
    .join(separator)
}

/**
 * Typed text as an ISO day: ISO (`2026-10-15`) or the locale's numeric form with any of `/. -` or
 * spaces between the parts (`10/15/2026`, `10.15.26`; a two-digit year is the nearest one). Empty
 * text is `''` (no day); null when the text is not a real day.
 */
export function parseDateText(text: string, locale?: string, today = new Date()): string | null {
  const trimmed = text.trim()
  if (trimmed === '') return ''
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed)
  if (iso) return isoDay(Number(iso[1]), Number(iso[2]), Number(iso[3]))
  const match = /^(\d{1,4})\s*[/.\-\s]\s*(\d{1,4})\s*[/.\-\s]\s*(\d{1,4})\.?$/.exec(trimmed)
  if (!match) return null
  const { order } = localeForm(locale)
  const values: Partial<Record<DatePart, string>> = {}
  order.forEach((part, index) => {
    values[part] = match[index + 1]
  })
  const { year, month, day } = values as Record<DatePart, string>
  if (year.length !== 2 && year.length !== 4) return null
  if (month.length > 2 || day.length > 2) return null
  return isoDay(fullYear(year, today), Number(month), Number(day))
}

/** The ISO day of a local `Date` (the calendar's pick). */
export function isoFromDate(date: Date): string {
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** An ISO day as a local `Date` at midnight (for the calendar), or undefined. */
export function dateFromIso(value: string): Date | undefined {
  const parts = isoDateParts(value)
  if (!parts) return undefined
  const date = new Date(2000, 0, 1)
  // setFullYear keeps years below 100 as they are (the constructor reads 26 as 1926).
  date.setFullYear(parts.year, parts.month - 1, parts.day)
  return date
}
