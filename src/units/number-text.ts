/**
 * The one parser of typed and pasted numbers: a number, optionally followed by a unit mark. Each
 * caller names its grammar. The builder's measurement fields take plain non-negative decimals
 * (`PLAIN_DECIMAL`: `576`, `+.5`; no commas, signs or exponents, see `parseQuantity` in `area.ts`);
 * the grid takes what spreadsheets write (`SPREADSHEET_NUMBER`: `1,200.50`, `-3`, `$12`, `(1.5)`
 * for a negative, `1e3`; decimal point and comma grouping only); the Estimator's import adds a
 * trailing minus (`IMPORT_NUMBER`: `12.5-`). No imports, so every chunk may load it.
 */

export interface NumberGrammar {
  /** A leading minus (and `-$12`). */
  negative?: boolean
  /** Thousands separators, in groups of three (`1,200,000.5`). */
  grouping?: boolean
  /** A leading currency symbol (`$12`, `€12`). */
  currency?: boolean
  /** An exponent (`1.5e3`). */
  exponent?: boolean
  /** A negative in parentheses, as accountants and Excel write it (`(1,200)`). */
  parentheses?: boolean
  /** A trailing minus, as accounting exports write a negative (`12.5-`). */
  trailingMinus?: boolean
}

export const PLAIN_DECIMAL: NumberGrammar = {}
export const SPREADSHEET_NUMBER: NumberGrammar = {
  negative: true,
  grouping: true,
  currency: true,
  exponent: true,
  parentheses: true,
}
/** What cost data exports write (the Estimator's import): spreadsheet numbers and `12.5-`. */
export const IMPORT_NUMBER: NumberGrammar = { ...SPREADSHEET_NUMBER, trailingMinus: true }

const patterns = new Map<string, RegExp>()

/** `^(number)\s*(rest)$` for a grammar; the number group still carries its symbols. */
function pattern(g: NumberGrammar): RegExp {
  const key = JSON.stringify(g)
  let re = patterns.get(key)
  if (re) return re
  const sign = g.negative ? '[-+]?' : '\\+?'
  const money = g.currency ? '\\p{Sc}?' : ''
  const whole = g.grouping ? '(?:\\d{1,3}(?:,\\d{3})+|\\d+)' : '\\d+'
  const exp = g.exponent ? '(?:e[-+]?\\d+)?' : ''
  const body = `(?:${whole}(?:\\.\\d*)?|\\.\\d+)${exp}`
  const plain = `${sign}${money}${body}`
  const parens = g.parentheses ? `|\\(${money}${body}\\)` : ''
  // Tried first: the plain number would take `12.5` of `12.5-` and leave the minus.
  const trailing = g.trailingMinus ? `${money}${body}-|` : ''
  const number = parens || trailing ? `(?:${trailing}${plain}${parens})` : plain
  re = new RegExp(`^(${number})(?![\\d.,])\\s*(.*)$`, 'isu')
  patterns.set(key, re)
  return re
}

/** The number at the start of `text` and the rest after it (trimmed); null when none starts it. */
export function splitNumberText(
  text: string,
  grammar: NumberGrammar = SPREADSHEET_NUMBER,
): { value: number; rest: string } | null {
  const match = pattern(grammar).exec(text.trim())
  if (!match) return null
  let t = match[1]
  let negative = false
  if (t.startsWith('(')) {
    negative = true
    t = t.slice(1, -1)
  } else if (t.endsWith('-')) {
    negative = true
    t = t.slice(0, -1)
  }
  t = t.replace(/[\p{Sc},]/gu, '')
  const value = Number(t)
  if (!Number.isFinite(value)) return null
  return { value: negative ? -value : value, rest: match[2].trim() }
}

/** `text` as a number in `grammar`, nothing else around it; null when it is not one. */
export function parseNumberText(
  text: string,
  grammar: NumberGrammar = SPREADSHEET_NUMBER,
): number | null {
  const split = splitNumberText(text, grammar)
  return split && split.rest === '' ? split.value : null
}
