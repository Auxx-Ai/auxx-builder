/**
 * One bracket of a takeoff total's formula as written: the head and its filters. Apart from
 * `total-formula.ts`, so what a Rows field's bracket names (`rows-names.ts`), which that module
 * reads, can parse one too. Pure: names only.
 */
import { foldTotalName } from './takeoff-totals'

/** The value of none, as written and as the estimate's syntax has it. */
export const TOTAL_NO_VALUE = '(No value)'

export type TotalFilterKind = 'family' | 'tab' | 'field'

/** One filter as written: `null` is `(No value)`. */
export interface TotalFilter {
  kind: TotalFilterKind
  /** The field's name as written; `Family`, `Tab`. */
  name: string
  values: readonly (string | null)[]
}

/** One bracket of a formula, as written. */
export interface TotalRead {
  measure: string
  filters: readonly TotalFilter[]
}

/** The parts outside double quotes of `text`, cut at `mark`. */
function cutOutsideQuotes(text: string, mark: string): string[] {
  const parts: string[] = []
  let quoted = false
  let from = 0
  for (let at = 0; at < text.length; at++) {
    if (text[at] === '"') quoted = !quoted
    else if (!quoted && text[at] === mark) {
      parts.push(text.slice(from, at))
      from = at + 1
    }
  }
  parts.push(text.slice(from))
  return parts
}

const unquoted = (text: string) => {
  const trimmed = text.trim()
  return trimmed.length > 1 && trimmed.startsWith('"') && trimmed.endsWith('"')
    ? trimmed.slice(1, -1).trim()
    : trimmed
}

/** The bracket's text (what is between `[` and `]`) as a read, or what is wrong with it. */
export function parseTotalRead(text: string): TotalRead | { error: string } {
  const [head, ...parts] = cutOutsideQuotes(text, '|')
  const measure = head.trim()
  if (!measure) return { error: 'Name a measure or field before the first |.' }
  const filters: TotalFilter[] = []
  for (const part of parts) {
    const at = part.indexOf('=')
    if (at < 0) return { error: `“${part.trim()}” needs a value: Name = value.` }
    const name = part.slice(0, at).trim()
    const values = cutOutsideQuotes(part.slice(at + 1), ',').map(unquoted)
    if (!name || values.some((value) => !value))
      return { error: `“${part.trim()}” needs a name and values: Name = a, b.` }
    const folded = foldTotalName(name)
    filters.push({
      kind: folded === 'family' ? 'family' : folded === 'tab' ? 'tab' : 'field',
      name,
      values: values.map((value) =>
        foldTotalName(value) === foldTotalName(TOTAL_NO_VALUE) ? null : value,
      ),
    })
  }
  return { measure, filters }
}

const quotedIfNeeded = (value: string) => (/[,|="]/.test(value) ? `"${value}"` : value)

/** A read as the formula holds it, brackets and all: what the picker writes (PO18). */
export function totalReadText(read: TotalRead): string {
  const filters = read.filters.map(
    (filter) =>
      ` | ${filter.name} = ${filter.values
        .map((value) => (value === null ? TOTAL_NO_VALUE : quotedIfNeeded(value)))
        .join(', ')}`,
  )
  return `[${read.measure}${filters.join('')}]`
}
