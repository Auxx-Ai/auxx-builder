/**
 * What the Fields dialog's Rows pane reads and writes: words for a variable's value, the context
 * its formulas are read in, what its name hides, what Total off leaves. The edits of the list are
 * `project-records/rows-variable-edits.ts`, written as one `editFieldMutation(fieldId, { variables
 * })`, which refuses what cannot be and lets reads follow.
 */
import { rowsTotalOffNotice } from '../../project-records/rows-variable-edits'
import { formulasReadingRowsTotal } from '../commands/field-list'
import { formatMeasureArea, formatMeasureLength, formatMeasureVolume } from '../measure/format'
import type { PdfMeasureFormat } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import type { PdfField, PdfFieldContext, PdfRowsVariable } from '../model/field'
import { rowsVariablesOf } from '../model/rows-field'

/** A constant of `variable` in words. */
export function rowsVariableValueText(
  variable: Pick<PdfRowsVariable, 'kind' | 'quantity' | 'unit'>,
  value: unknown,
  format: PdfMeasureFormat,
): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value !== 'number') return String(value)
  if (variable.kind === 'length' || variable.quantity === 'length')
    return formatMeasureLength(value, format)
  if (variable.quantity === 'area') return formatMeasureArea(value, format)
  if (variable.quantity === 'volume') return formatMeasureVolume(value, format)
  return variable.unit ? `${value} ${variable.unit}` : String(value)
}

/** The objects a Rows field's formulas read: its families', any kind (F24). */
export function rowsFieldContext(
  document: Pick<PdfDocument, 'records'>,
  field: Pick<PdfField, 'usedBy'>,
): PdfFieldContext {
  const folders = document.records.takeoffFolders
  return {
    familyIds: (field.usedBy ?? []).filter((id) => folders.some((folder) => folder.id === id)),
    kinds: [],
    target: 'objects',
  }
}

/** A variable as the shared rows of the dialog read a field: it is never in `records.fields`. */
export const rowsVariableAsField = (variable: PdfRowsVariable): PdfField => ({
  ...variable,
  order: 0,
})

/**
 * What Total off leaves of `field`'s variables (test case 18): by variable id, the words naming the
 * formulas that still read the total. Those formulas show the problem themselves.
 */
export function rowsTotalOffNotices(document: PdfDocument, field: PdfField): Map<string, string> {
  const out = new Map<string, string>()
  for (const variable of rowsVariablesOf(field)) {
    if (variable.total) continue
    const notice = rowsTotalOffNotice(
      field,
      variable,
      formulasReadingRowsTotal(document, field, variable),
    )
    if (notice) out.set(variable.id, notice)
  }
  return out
}
