/**
 * What an item of a count holds of its own, written out: `Height: 14′-0″`, `Mix: 8000 psi`, `Phase:
 * B`, Height first, then the item's field values (`countItemFieldTexts`). The text of an exported
 * point's `/Contents` and of a takeoff row's name.
 */
import { FIXED_INPUT_IDS } from '../../project-records/fixed-fields'
import { formatMeasureLength } from '../measure/format'
import { fallbackMeasureFormat, measurementScale } from '../measure/scale'
import { countItemOwnHeightMm, type PdfCountItemOwnValues } from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import { type PdfFieldValues, REPEAT_FIELD, REPEAT_FIELD_ID } from '../model/field'
import type { PdfMeasurementMarkup } from '../model/markup'
import { fieldValueText } from './field-values'

const withoutHeight = ({ [FIXED_INPUT_IDS.heightMm]: _, ...rest }: PdfFieldValues) => rest

/** `group`'s own values on `count`, one text each, in the count's format. */
export function countItemValueTexts(
  document: PdfDocument,
  count: PdfMeasurementMarkup,
  group: PdfCountItemOwnValues,
): string[] {
  const format = measurementScale(document, count)?.format ?? fallbackMeasureFormat(document)
  const length = (mm: number) => formatMeasureLength(mm, format)
  const height = countItemOwnHeightMm(group)
  return [
    ...(height === undefined ? [] : [`Height: ${length(height)}`]),
    // Height is first above, however the group holds it.
    ...countItemFieldTexts(document, {
      fields: group.fields && withoutHeight(group.fields),
    }),
  ]
}

/**
 * The field values `group` holds itself, one text each ("Height: 6 m", "Phase: B", "Levels: L3,
 * L4"), in the field list's order, Repeat first ("Repeat: ×9"); a field that is gone says nothing.
 * Texts by stream A's `fieldValueText`.
 */
export function countItemFieldTexts(
  document: PdfDocument,
  group: Pick<PdfCountItemOwnValues, 'fields'>,
): string[] {
  const held = group.fields ?? {}
  if (!Object.keys(held).length) return []
  const repeat = held[REPEAT_FIELD_ID]
  const fields = [...(document.records.fields ?? [])].sort((a, b) => a.order - b.order)
  return [
    ...(typeof repeat === 'number' ? [`${REPEAT_FIELD.name}: ×${repeat}`] : []),
    ...fields.flatMap((field) => {
      const value = held[field.id]
      return value === undefined
        ? []
        : [`${field.name}: ${fieldValueText(document, field.id, value)}`]
    }),
  ]
}

/** Indexes (0-based, ascending) as 1-based ranges: "1, 3–5". */
const rangesText = (indexes: readonly number[]): string => {
  const ranges: string[] = []
  for (let at = 0; at < indexes.length; ) {
    let end = at
    while (end + 1 < indexes.length && indexes[end + 1] === indexes[end] + 1) end++
    ranges.push(end === at ? String(indexes[at] + 1) : `${indexes[at] + 1}–${indexes[end] + 1}`)
    at = end + 1
  }
  return ranges.join(', ')
}

/** A Linear's segments by name: "Segment 2", "Segments 1, 3–5". */
export const segmentsName = (indexes: readonly number[]): string =>
  `${indexes.length === 1 ? 'Segment' : 'Segments'} ${rangesText(indexes)}`
