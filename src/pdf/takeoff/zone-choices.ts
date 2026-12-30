/**
 * A zone's choice values: what the readers that follow one zone by one value read (a board's Pour,
 * Clip plan, a form link naming a zone by id), from the values the zone gives
 * (`PdfZoneFields.zoneFields`, never `fields`). A zone gave one category value before schema 74;
 * these pick one choice value where one is wanted. Pure.
 */
import { isFieldNames } from '../model/field'
import type { PdfDocument } from '../model/document'
import { isFieldFormula, type PdfField, type PdfFieldValue } from '../model/field'
import type { PdfZoneMarkup } from '../model/markup'

/** The first choice name of a value (several values, F11, read as their first); undefined for none. */
export function firstChoiceName(value: PdfFieldValue | null | undefined): string | undefined {
  const name = isFieldNames(value) ? value[0] : value
  return typeof name === 'string' && name ? name : undefined
}

/** The project's choice fields in list order. */
export const choiceFieldsOf = (document: Pick<PdfDocument, 'records'>): PdfField[] =>
  (document.records.fields ?? [])
    .filter((field) => field.kind === 'choice')
    .sort((a, b) => a.order - b.order)

/** The choice zone `zone` gives field `fieldId`; undefined when it gives none. */
export const zoneChoiceIn = (
  zone: Pick<PdfZoneMarkup, 'zoneFields'>,
  fieldId: string,
): string | undefined => {
  const value = zone.zoneFields?.[fieldId]
  // F24: a zone's formula picks its choice per part, so the zone itself gives none by name.
  return isFieldFormula(value) ? undefined : firstChoiceName(value)
}

/** Whether `zone` gives a choice of field `fieldId`. */
export const zoneGivesChoice = (
  zone: Pick<PdfZoneMarkup, 'zoneFields'>,
  fieldId: string,
): boolean => zoneChoiceIn(zone, fieldId) !== undefined

/**
 * A zone's first choice value in the list's field order, with its field; undefined for a zone that
 * gives no choice value (only numbers, or a typed name).
 */
export function zoneFirstChoice(
  document: Pick<PdfDocument, 'records'>,
  zone: Pick<PdfZoneMarkup, 'zoneFields'>,
): { fieldId: string; value: string } | undefined {
  for (const field of choiceFieldsOf(document)) {
    const value = zoneChoiceIn(zone, field.id)
    if (value !== undefined) return { fieldId: field.id, value }
  }
  return undefined
}
