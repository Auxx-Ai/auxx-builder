/**
 * Form values (schema 24): `records.formValues` on the PDF document. The fields themselves come
 * from the source file and are never saved; the document keeps only the values the user changed,
 * one override per field, keyed by the field's full name (`parent.child`). An untouched field shows
 * the file's own `/V`. Reset form removes every override.
 */
import { isPlainObject, keysOf, unsupportedKeys } from '../../model/validation'

/**
 * A field's value as the user set it, by field kind:
 * - a text field or an editable combo box: the text (`''` is a cleared field, still an override);
 * - a checkbox: ticked or not;
 * - a list box (and a multi-select one): the export values chosen, in the order chosen;
 * - a radio group: the export value (`onValue`) of the chosen button. A dropdown saves its export
 *   value as a string.
 *
 * The radio choice is an object so it never reads as a text value of the same name.
 */
export type PdfFormValue = string | boolean | string[] | { radio: string }

/** `records.formValues`: overrides by full field name; absent when there is none. */
export type PdfFormValues = { [fieldName: string]: PdfFormValue }

/**
 * A field name a document cannot keep: as an object key it would be the object's prototype, not a
 * value (copies of the document assign keys one by one).
 */
export const UNSAVEABLE_FIELD_NAME = '__proto__'

const RADIO_KEYS = keysOf<{ radio: string }>()(['radio'])

/** Whether `value` is a saved form value's shape (the field's kind is not checked). */
export function isPdfFormValue(value: unknown): value is PdfFormValue {
  if (typeof value === 'string' || typeof value === 'boolean') return true
  if (Array.isArray(value)) return value.every((item) => typeof item === 'string')
  return (
    isPlainObject(value) &&
    typeof value.radio === 'string' &&
    unsupportedKeys(value, RADIO_KEYS).length === 0
  )
}

/** Two form values are the same override. */
export function sameFormValue(a: PdfFormValue, b: PdfFormValue): boolean {
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, i) => item === b[i])
    )
  if (typeof a === 'object' || typeof b === 'object')
    return typeof a === 'object' && typeof b === 'object' && a.radio === b.radio
  return a === b
}

/**
 * The errors of a document's form values; empty when valid (absent is valid). Shapes only: a name
 * the source no longer has is kept, so a value survives a slip sheet that removes the field's page
 * and comes back with it.
 */
export function formValuesErrors(value: unknown): string[] {
  if (value === undefined) return []
  if (!isPlainObject(value)) return ['The form values must be an object.']
  const errors: string[] = []
  const names = Object.keys(value)
  if (!names.length) errors.push('The form values are absent when there is none, never empty.')
  for (const name of names) {
    if (!name) errors.push('A form value needs its field name.')
    else if (name === UNSAVEABLE_FIELD_NAME)
      errors.push(`A form field named "${name}" cannot be saved.`)
    else if (!isPdfFormValue(value[name]))
      errors.push(
        `The form value of "${name}" must be text, true or false, a list of texts, or a radio choice.`,
      )
  }
  return errors
}

/** Whether a document holds any form value (Reset form has something to remove). */
export const hasPdfFormValues = (values: PdfFormValues | undefined): boolean =>
  !!values && Object.keys(values).length > 0
