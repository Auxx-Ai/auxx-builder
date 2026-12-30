/**
 * A condition's sizes as the workbook changes them: what its name reads, confirmed by a person, and
 * Reset to family. Each runs on a PDF's records and on a project's setup alike. A band and a
 * footprint go through the patch a size typed in New sizes… takes, so the drawing and the field
 * stay one number; the other sizes are the condition's default of the field (takeoff-fields.md F5
 * level 5). A size already set is left alone.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import { sizeInName } from '../commands/family-sizes'
import {
  editMeasurementTypeMutation,
  type PdfMeasurementValuesPatch,
} from '../commands/measurement-types'
import { nameSizeFill, resetInputToFamily, writeInputValue } from '../model/condition-inputs'
import type { PdfDocument } from '../model/document'

/** Confirms what the names of conditions `ids` read; `onDone` gets the ids that took a size. */
export function acceptNameSizesMutation(
  ids: readonly string[],
  onDone?: (ids: string[]) => void,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const done: string[] = []
    for (const id of ids) {
      const type = candidate.records.measurementTypes.find((entry) => entry.id === id)
      const fill = type && nameSizeFill(candidate.records, type, sizeInName(type.name))
      if (!type || !fill) continue
      const edit = (patch: PdfMeasurementValuesPatch) =>
        editMeasurementTypeMutation(id, patch)(candidate, base)
      if (type.kind === 'measure-count')
        edit({
          countShape: 'rectangular',
          countWidthMm: fill.sizes[0]!.mm,
          countLengthMm: fill.sizes[1]!.mm,
        })
      for (const { fieldId, mm } of fill.sizes) {
        if (!fieldId) continue
        if (fieldId === type.drawFrom?.band)
          edit({ drawAs: 'band', justification: type.justification ?? 'center', thicknessMm: mm })
        else writeInputValue(type, fieldId, mm)
      }
      done.push(id)
    }
    onDone?.(done)
  }
}

/** Takes the family's value of field `fieldId` of condition `id` again (F5: one level down). */
export function resetConditionInputMutation(
  id: string,
  fieldId: string,
  onDone?: (ids: string[]) => void,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const type = candidate.records.measurementTypes.find((entry) => entry.id === id)
    if (!type) return onDone?.([])
    const reset = resetInputToFamily(candidate.records, type, fieldId)
    onDone?.(reset ? [id] : [])
  }
}
