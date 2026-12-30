/**
 * What a formula's result is as a value of a field or a Rows variable (F4, F25): shared by the field
 * resolver (`takeoff/field-values.ts`) and the row reader (`measure/rows-read.ts`).
 */
import type { FormulaValue } from '../../formula/formula'
import { isFieldNames, type PdfField, type PdfFieldValue } from './field'

const nameKey = (name: string) => name.trim().toLowerCase()

/** The names of the choices a value picks: one, or several (F11); none of anything else. */
export const fieldChoiceNames = (value: PdfFieldValue | null | undefined): string[] =>
  typeof value === 'string' ? [value] : isFieldNames(value) ? value : []

/**
 * F25: why a formula's result `value` cannot be a value of choice field `field` (it is none of its
 * choices); null when it can, and for every other kind. It shows on the value and creates no choice.
 */
export function fieldChoiceResultRefusal(
  field: Pick<PdfField, 'name' | 'kind' | 'choices'>,
  value: PdfFieldValue | null,
): string | null {
  if (field.kind !== 'choice' || value === null) return null
  const known = new Set((field.choices ?? []).map((choice) => nameKey(choice.name)))
  const missing = fieldChoiceNames(value).find((name) => !known.has(nameKey(name)))
  return missing === undefined ? null : `"${missing.trim()}" is not a choice of ${field.name}.`
}

const describe = (value: FormulaValue): string =>
  typeof value === 'boolean' ? 'yes or no' : typeof value === 'number' ? 'a number' : 'text'

/** A formula's result as a value of `field`'s kind, or why it is not one. */
export function fieldValueFrom(
  field: Pick<PdfField, 'name' | 'kind' | 'choices' | 'several'>,
  value: FormulaValue,
): { value: PdfFieldValue | null; error?: string } {
  switch (field.kind) {
    case 'number':
    case 'length':
      return typeof value === 'number' && Number.isFinite(value)
        ? { value }
        : { value: null, error: `${field.name} needs a number, not ${describe(value)}.` }
    case 'boolean':
      return typeof value === 'boolean'
        ? { value }
        : typeof value === 'number'
          ? { value: value !== 0 }
          : { value: null, error: `${field.name} needs yes or no, not ${describe(value)}.` }
    case 'choice': {
      const name = typeof value === 'number' ? String(Number(value.toFixed(6))) : value
      if (typeof name !== 'string')
        return { value: null, error: `${field.name} needs a choice, not ${describe(value)}.` }
      if (!name.trim()) return { value: null }
      // F25: the result must be one of its choices; any other is an error and creates none.
      const refusal = fieldChoiceResultRefusal(field, name)
      if (refusal) return { value: null, error: refusal }
      const picked = field.choices!.find((entry) => nameKey(entry.name) === nameKey(name))!
      return { value: field.several ? [picked.name] : picked.name }
    }
    case 'rows':
      return { value: null, error: `${field.name} holds rows, so it takes no formula.` }
  }
}
