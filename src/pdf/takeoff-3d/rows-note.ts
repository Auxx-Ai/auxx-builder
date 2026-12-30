/**
 * The tile's one note on rows: a row has no place on its object, so it draws no gap, and a solid
 * stays whole while its Volume is net of the rows. Said once, in general terms, for the objects
 * shown whose Volume reads a total of rows they hold, by way of any other field. Pure. Nothing here
 * knows what a row means.
 */
import { formulaDependencies, parseFormula } from '../../formula/formula'
import { FIELD_FORMULA_SYNTAX } from '../model/condition-formula'
import type { PdfDocument } from '../model/document'
import { isFieldRowsValue, type PdfField, type PdfRowsVariable } from '../model/field'
import type { PdfMarkup } from '../model/markup'
import { rowsFieldsOf, rowsTotalNamed } from '../model/rows-field'
import { categoryKey } from '../model/zone'
import { fieldValue } from '../takeoff/field-values'

const VOLUME_KEY = categoryKey('Volume')

/** The Rows fields field `id`'s formula on `markup` reads, through what it reads in turn. */
function rowsFieldsRead(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markup: PdfMarkup,
  id: string,
  seen: Set<string>,
): string[] {
  if (seen.has(id)) return []
  seen.add(id)
  const { formula, notUsed } = fieldValue(document, markup, id)
  if (notUsed || formula === undefined) return []
  const parsed = parseFormula(formula, FIELD_FORMULA_SYNTAX)
  if (!parsed.ok) return []
  const fields = document.records.fields ?? []
  return formulaDependencies(parsed.ast).flatMap((name) => {
    const total = rowsTotalNamed<PdfRowsVariable, PdfField>(fields, name)
    if (total && !('problem' in total)) return [total.field.id]
    const next = fields.find((field) => categoryKey(field.name) === categoryKey(name))
    return next ? rowsFieldsRead(document, markup, next.id, seen) : []
  })
}

/**
 * The note for `markups`, the objects drawn: `short` for the tile's bar and `title` to say why; null
 * where no object's Volume is net of rows it holds.
 */
export function takeoff3dRowsNote(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markups: readonly PdfMarkup[],
): { short: string; title: string } | null {
  const rowsFields = rowsFieldsOf(document.records.fields)
  const volume = document.records.fields?.find((field) => categoryKey(field.name) === VOLUME_KEY)
  if (!rowsFields.length || !volume) return null
  const names = new Set<string>()
  for (const markup of markups) {
    const read = new Set(rowsFieldsRead(document, markup, volume.id, new Set()))
    for (const field of rowsFields) {
      if (!read.has(field.id) || names.has(field.name)) continue
      const { value } = fieldValue(document, markup, field.id)
      if (isFieldRowsValue(value) && value.length) names.add(field.name)
    }
  }
  if (!names.size) return null
  const list = [...names].join(', ')
  return {
    short: 'Rows not drawn',
    title: `${list}: a row has no place on its object, so it draws no gap. These solids stay whole while their ${volume.name} is net of the rows.`,
  }
}
