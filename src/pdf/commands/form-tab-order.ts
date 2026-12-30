/**
 * Sort by rows and Sort by columns (`FA-h`): one command over whole pages or a selection of
 * widgets, sorted on the document the command runs on (`sortedFormTabOrders`) and set with
 * `setFormTabOrdersMutation`, which adopts the file's form first (FA17). An order that is already
 * sorted changes nothing.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import { documentForm } from '../forms/document-form'
import { indexFormFields } from '../forms/field-cache'
import {
  type PdfFormTabSort,
  type PdfFormTabSortTarget,
  sortedFormTabOrders,
} from '../forms/tab-order-sort'
import type { PdfDocument } from '../model/document'
import { type FormAuthoringContext, setFormTabOrdersMutation } from './form-authoring'

export function sortFormTabOrderMutation(
  target: PdfFormTabSortTarget,
  by: PdfFormTabSort,
  context: FormAuthoringContext = {},
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    const file = !candidate.records.form && context.fileFields ? context.fileFields : null
    const form = documentForm(candidate, file ? indexFormFields(file) : null)
    const orders = sortedFormTabOrders(form, target, by)
    if (!orders.length) return
    setFormTabOrdersMutation(orders, context)(candidate, base)
  }
}
