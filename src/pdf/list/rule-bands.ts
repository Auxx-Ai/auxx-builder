/**
 * The rule column editor's "between" shortcut: a band's condition is any formula; for the common
 * case the editor offers a value between two limits, with each end included or not, written out as
 * the formula (`[Clear height] > 10' and [Clear height] <= 14'`) and read back from one of that
 * form. Nothing here is saved beyond the band's `when`.
 */
import type { PdfCustomColumn } from '../model/markups-list'
import type { PdfField } from '../model/field'
import { CUSTOM_FORMULA_QUANTITIES, formulaNameKey } from './custom-columns'

/** Which ends of a between are included: `(]` over From up to To (the default), and so on. */
export const RULE_BETWEEN_ENDS = ['(]', '[]', '[)', '()'] as const
export type RuleBetweenEnds = (typeof RULE_BETWEEN_ENDS)[number]

export const RULE_BETWEEN_END_NAMES: Readonly<Record<RuleBetweenEnds, string>> = Object.freeze({
  '(]': 'Over From, up to To',
  '[]': 'From and To included',
  '[)': 'From included, under To',
  '()': 'Over From, under To',
})

/** A band's condition as a between: a name, and a From and a To (either may be blank). */
export interface RuleBetween {
  name: string
  /** A formula literal (`10'`, `3m`, `2.5`); '' for no lower limit. */
  from: string
  /** As `from`; '' for no upper limit. */
  to: string
  ends: RuleBetweenEnds
}

/** A limit as typed: trimmed, a space before its unit dropped (`3 m` → `3m`). */
const tidyLimit = (text: string): string =>
  text.trim().replace(/^([0-9.,]+)\s+(mm|m|ft|in|'|")$/i, '$1$2')

/**
 * The formula of a between (`[Clear height] > 10' and [Clear height] <= 14'`), or `null` when it
 * has neither limit.
 */
export function betweenFormula(between: RuleBetween): string | null {
  const name = `[${between.name.trim()}]`
  const from = tidyLimit(between.from)
  const to = tidyLimit(between.to)
  const parts: string[] = []
  if (from) parts.push(`${name} ${between.ends.startsWith('[') ? '>=' : '>'} ${from}`)
  if (to) parts.push(`${name} ${between.ends.endsWith(']') ? '<=' : '<'} ${to}`)
  return parts.length ? parts.join(' and ') : null
}

const LIMIT = String.raw`([^\s\[\]()]+)`
const NAME = String.raw`\[([^\]]+)\]`
const LOWER = new RegExp(String.raw`^${NAME}\s*(>=|>)\s*${LIMIT}$`)
const UPPER = new RegExp(String.raw`^${NAME}\s*(<=|<)\s*${LIMIT}$`)

/** A band's condition read as a between when it has that form (`betweenFormula`'s), else `null`. */
export function parseBetween(when: string): RuleBetween | null {
  const parts = when.trim().split(/\s+and\s+/i)
  if (parts.length > 2) return null
  let name: string | null = null
  let from = ''
  let to = ''
  let low = '('
  let high = ']'
  for (const [index, part] of parts.entries()) {
    const lower = index === 0 ? LOWER.exec(part) : null
    const upper = lower ? null : UPPER.exec(part)
    const match = lower ?? upper
    if (!match) return null
    const partName = match[1].trim()
    if (name !== null && formulaNameKey(name) !== formulaNameKey(partName)) return null
    name ??= partName
    if (lower) {
      from = match[3]
      low = match[2] === '>=' ? '[' : '('
    } else {
      if (to) return null
      to = match[3]
      high = match[2] === '<=' ? ']' : ')'
    }
  }
  if (name === null) return null
  return { name, from, to, ends: `${low}${high}` as RuleBetweenEnds }
}

/**
 * The names a between can read, in the order the editor lists them: the fields that are lengths or
 * numbers, the number and formula columns and the other rule columns' band values, then the
 * quantities.
 */
export function ruleBetweenNames(
  column: Pick<PdfCustomColumn, 'id'>,
  columns: readonly PdfCustomColumn[],
  fields: readonly PdfField[],
): string[] {
  const names: string[] = []
  for (const field of fields)
    if (field.kind === 'length' || field.kind === 'number') names.push(field.name)
  for (const other of columns) {
    if (other.id === column.id) continue
    if (other.kind === 'number' || other.kind === 'formula') names.push(other.name)
    if (other.kind === 'rule') names.push(`${other.name}.value`)
  }
  // `[Depth]`, Thickness's old name (PO13), is read and not offered.
  for (const [key, quantity] of Object.entries(CUSTOM_FORMULA_QUANTITIES))
    if (key !== 'depth') names.push(quantity.name)
  const seen = new Set<string>()
  return names.filter((name) => {
    const key = formulaNameKey(name)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** The first band of a column that becomes a rule: over 0 of the first name it can read. */
export function startingRuleBand(names: readonly string[]): { when: string; label: string } {
  return { when: `[${names[0] ?? 'Length'}] > 0`, label: 'Band 1' }
}
