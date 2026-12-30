/**
 * Create on a new or duplicated type's draft page in the PDF Types dialog: the draft type is added
 * to the document and the selected markups that can take it switch to it, in one command (one undo
 * step). A condition's Create is the Condition page's own (`addConditionMutation` /
 * `duplicateConditionMutation` with the same switch).
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import { isTypedMarkupKind, type PdfMarkupType } from '../model/markup-type'
import type { PdfMeasurementType } from '../model/measurement-type'
import { isTakeoffKind } from '../model/takeoff'
import { renameMarkupTypeMutation, setMarkupsTypeMutation } from './markup-types'
import { refuse } from './markups'
import { renameMeasurementTypeMutation, setMeasurementsTypeMutation } from './measurement-types'

/**
 * Adds `type` (a draft markup or measurement type, not of a takeoff kind, with an id the document
 * does not have) as it is, its name checked as a rename checks it, then switches the markups
 * `markupIds` to it (they must be of its kind and unlocked: the dialog's `typeSelection`).
 */
export function createTypeMutation(
  type: PdfMarkupType | PdfMeasurementType,
  markupIds: readonly string[] = [],
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const records = candidate.records
    const exists =
      (records.markupTypes ?? []).some((each) => each.id === type.id) ||
      records.measurementTypes.some((each) => each.id === type.id)
    if (exists) refuse('That type already exists.')
    if (isTakeoffKind(type.kind)) refuse('A condition is created on its own page.')
    if (isTypedMarkupKind(type.kind)) {
      ;(records.markupTypes ??= []).push(structuredClone(type as PdfMarkupType))
      renameMarkupTypeMutation(type.id, type.name)(candidate, base)
      if (markupIds.length) setMarkupsTypeMutation(markupIds, type.id)(candidate, base)
    } else {
      records.measurementTypes.push(structuredClone(type as PdfMeasurementType))
      renameMeasurementTypeMutation(type.id, type.name)(candidate, base)
      if (markupIds.length) setMeasurementsTypeMutation(markupIds, type.id)(candidate, base)
    }
  }
}
