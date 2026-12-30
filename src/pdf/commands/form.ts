/**
 * Form values as commands (`FORM-b`): one committed text entry, one tick or one choice is one
 * `PdfHistory` command (one undo step), and Reset form removes every override in one. Setting a
 * field to its current override, or resetting a form with none, changes nothing (the funnel's
 * `no-change`, no undo step).
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import {
  isPdfFormValue,
  type PdfFormValue,
  sameFormValue,
  UNSAVEABLE_FIELD_NAME,
} from '../model/form'
import { type PdfCommandResult, type PdfHistory, runPdfCommand } from './history'
import { refuse } from './markups'

export const FORM_FIELD_NAME_MESSAGE = 'This form field cannot be filled.'
export const FORM_VALUE_MESSAGE = 'This is not a value a form field can hold.'

/** A copy of a value, so the document never shares an array with the caller. */
const copyValue = (value: PdfFormValue): PdfFormValue =>
  Array.isArray(value) ? [...value] : typeof value === 'object' ? { radio: value.radio } : value

/**
 * Sets the override of the field `name` (its full name, F4) to `value`. Clearing a field is an
 * override with an empty value (F3); only Reset form removes overrides.
 */
export function setFormValueMutation(
  name: string,
  value: PdfFormValue,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    if (!name || name === UNSAVEABLE_FIELD_NAME) refuse(FORM_FIELD_NAME_MESSAGE)
    if (!isPdfFormValue(value)) refuse(FORM_VALUE_MESSAGE)
    const values = candidate.records.formValues
    const current = values && Object.hasOwn(values, name) ? values[name] : undefined
    if (current !== undefined && sameFormValue(current, value)) return
    candidate.records.formValues = { ...values, [name]: copyValue(value) }
  }
}

export function setPdfFormValue(
  history: PdfHistory,
  name: string,
  value: PdfFormValue,
): PdfCommandResult {
  return runPdfCommand(history, setFormValueMutation(name, value))
}

/** Reset form (F3): removes every override, so every field shows the file's value again. */
export function resetFormMutation(): HistoryMutation<PdfDocument> {
  return (candidate) => {
    if (candidate.records.formValues !== undefined) delete candidate.records.formValues
  }
}

export function resetPdfForm(history: PdfHistory): PdfCommandResult {
  return runPdfCommand(history, resetFormMutation())
}

/**
 * Sets several fields' values in one step (FA38 Import and FA39 `set_form_values`): each as
 * `setFormValueMutation`; values equal to the current ones change nothing, so a step that changes
 * no value is the funnel's `no-change`.
 */
export function setFormValuesMutation(
  entries: readonly { name: string; value: PdfFormValue }[],
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    for (const { name, value } of entries) setFormValueMutation(name, value)(candidate, base)
  }
}

/**
 * Reset of some fields (FA39 `reset_form` with names): their overrides removed, so they show the
 * file's or the field's default value again; the others keep theirs.
 */
export function resetFormFieldsMutation(names: readonly string[]): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const values = candidate.records.formValues
    if (!values) return
    const kept = { ...values }
    for (const name of names) if (Object.hasOwn(kept, name)) delete kept[name]
    if (Object.keys(kept).length === Object.keys(values).length) return
    if (Object.keys(kept).length) candidate.records.formValues = kept
    else delete candidate.records.formValues
  }
}
