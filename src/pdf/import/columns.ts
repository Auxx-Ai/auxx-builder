/**
 * Bluebeam's custom columns as Markups List columns (PDF-4 plan): the catalog's `/BSIAnnotColumns`
 * become `markupsList.customColumns` (Text → text, Number/Currency → number, Choice/List/Dropdown →
 * choice, Formula → formula with its `/Expression`; any other → text) in the file's order, and each
 * markup's `/BSIColumnData` (values in that order) its `customValues`. A column whose name the
 * document already has is the same column. Keys we do not model stay in the column's `extra`,
 * written back on Export.
 */
import type { PdfRawColumn, PdfRawValue } from '../../integrations/pdf/annotations'
import { DECIMAL_PLACES_MAX } from '../../units/length'
import type { PdfCustomColumn, PdfCustomColumnKind } from '../model/markups-list'
import { pdfDictToken } from './pdf-values'

/** Column keys modeled by `PdfCustomColumn` (the rest go to `extra`). */
const MODELED_COLUMN_KEYS = new Set([
  'Subtype',
  'Name',
  'Expression',
  'Precision',
  'Items',
  'Choices',
  'Options',
])

/** Keys a choice column's choices may be under (not in the samples: Bluebeam's own name unknown). */
const CHOICE_KEYS = ['Items', 'Choices', 'Options'] as const

const KIND_OF_SUBTYPE: Readonly<Record<string, PdfCustomColumnKind>> = Object.freeze({
  text: 'text',
  number: 'number',
  currency: 'number',
  choice: 'choice',
  list: 'choice',
  dropdown: 'choice',
  formula: 'formula',
})

/** The texts of a plain array (names and strings), or empty. */
function texts(value: PdfRawValue | undefined): string[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (typeof item === 'string') return [item]
    if (item !== null && typeof item === 'object' && 'name' in item) return [item.name]
    return []
  })
}

export interface ImportedColumns {
  /** The document's custom columns after the import (existing ones first, then new ones). */
  columns: PdfCustomColumn[]
  /** The column of each `/BSIColumnData` position (index of `/BSIAnnotColumns`), or null. */
  byPosition: (PdfCustomColumn | null)[]
}

/** The custom columns of the file merged into the document's `existing` columns. */
export function importColumns(
  raw: readonly PdfRawColumn[],
  existing: readonly PdfCustomColumn[],
  newId: () => string,
): ImportedColumns {
  const columns = existing.map((column) => structuredClone(column))
  const byName = new Map(columns.map((column) => [column.name.trim().toLowerCase(), column]))
  const byPosition = raw.map((rawColumn, index): PdfCustomColumn | null => {
    const name = rawColumn.name?.trim() || `Column ${index + 1}`
    const known = byName.get(name.toLowerCase())
    if (known) return known
    let kind = KIND_OF_SUBTYPE[(rawColumn.subtype ?? '').toLowerCase()] ?? 'text'
    const choices = [...new Set(CHOICE_KEYS.flatMap((key) => texts(rawColumn.keys[key])))]
    if (kind === 'choice' && !choices.length) kind = 'text'
    const expression = rawColumn.expression?.trim()
    if (kind === 'formula' && !expression) kind = 'text'
    const extraEntries = Object.fromEntries(
      Object.entries(rawColumn.keys).filter(([key]) => !MODELED_COLUMN_KEYS.has(key)),
    )
    const extra = Object.keys(extraEntries).length ? pdfDictToken(extraEntries) : null
    const column: PdfCustomColumn = {
      id: newId(),
      name,
      kind,
      ...(kind === 'choice' ? { choices } : {}),
      ...(kind === 'formula' ? { expression } : {}),
      ...((kind === 'number' || kind === 'formula') &&
      rawColumn.precision !== null &&
      Number.isInteger(rawColumn.precision) &&
      rawColumn.precision >= 0
        ? { decimals: Math.min(DECIMAL_PLACES_MAX, rawColumn.precision) }
        : {}),
      ...(extra ? { extra } : {}),
    }
    columns.push(column)
    byName.set(name.toLowerCase(), column)
    return column
  })
  return { columns, byPosition }
}

/** A plain value as the text of a cell (numbers as written, names without the slash). */
function cellText(value: PdfRawValue): string | null {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (value !== null && typeof value === 'object' && 'name' in value) return value.name
  return null
}

/**
 * A markup's custom values from its `/BSIColumnData`: text for text and choice columns (a choice
 * not listed is added to the column), a number for number columns (from a number or numeric
 * text); formula columns and blank cells save nothing. Undefined when no cell has a value.
 */
export function customValuesOf(
  data: readonly PdfRawValue[] | null,
  byPosition: readonly (PdfCustomColumn | null)[],
): Record<string, string | number> | undefined {
  if (!data) return undefined
  const values: Record<string, string | number> = {}
  data.forEach((cell, index) => {
    const column = byPosition[index]
    if (!column || column.kind === 'formula') return
    const text = cellText(cell)
    if (text === null || !text.trim()) return
    if (column.kind === 'number') {
      const number = typeof cell === 'number' ? cell : Number(text.replace(/[,\s$]/g, ''))
      if (Number.isFinite(number)) values[column.id] = number
      return
    }
    if (column.kind === 'choice' && !column.choices?.includes(text))
      column.choices = [...(column.choices ?? []), text]
    values[column.id] = text
  })
  return Object.keys(values).length ? values : undefined
}
