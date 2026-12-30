/**
 * Placement and Offset's readers: where an object's solid sits in the 3D tile. The fields are fixed
 * (`PLACEMENT_FIELD_ID`, `OFFSET_FIELD_ID`, made by `fixedFieldOf`); these are the one way to read
 * them. Neither moves a quantity by itself (TP6).
 *
 * Placement reads the value by hand, then the condition's and family's defaults, then the field's own,
 * as `countsAsOf` does: no zone and no formula. Offset is a length like any other and reads through
 * `fieldValue`, zones and formulas included, and may be negative. Both look through every book's copy
 * of the field, since a second book's lands under an id of its own.
 */
import {
  fixedFieldCopies,
  OFFSET_FIELD_ID,
  PLACEMENT_FIELD_ID,
  PLACEMENT_NAMES,
  type PlacementKey,
} from '../../project-records/fixed-fields'
import { ownValuesOf } from '../measure/chain'
import type { PdfDocument } from '../model/document'
import type { PdfField, PdfFieldPart, PdfFieldValue } from '../model/field'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { isMeasurementKind } from '../model/measurement'
import {
  conditionDefaultOf,
  conditionOrFamilyDefault,
  isSizedCountType,
  type PdfMeasurementType,
} from '../model/measurement-type'
import { fieldValue } from './field-values'

const KEY_OF_NAME: ReadonlyMap<string, PlacementKey> = new Map(
  (Object.entries(PLACEMENT_NAMES) as [PlacementKey, string][]).map(([key, name]) => [
    name.toLowerCase(),
    key,
  ]),
)

/**
 * Whether a condition's objects can have a solid, so Placement and Offset are offered: areas, Linears,
 * perimeters and sized counts. Not Symbol counts.
 */
export const conditionTakesPlacement = (
  type: Pick<PdfMeasurementType, 'kind'> & Partial<PdfMeasurementType>,
): boolean =>
  type.kind === 'measure-area' ||
  type.kind === 'measure-polylength' ||
  type.kind === 'measure-perimeter' ||
  (type.kind === 'measure-count' && isSizedCountType(type as PdfMeasurementType))

/** The condition of a measurement `markup`; undefined for anything else. */
function conditionOf(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
): PdfMeasurementType | undefined {
  if (!isMeasurementKind(markup.kind)) return undefined
  const { typeId } = markup as PdfMeasurementMarkup
  return document.records.measurementTypes?.find((entry) => entry.id === typeId)
}

/** Whether `markup`'s condition takes Placement and Offset (`conditionTakesPlacement`). */
export function markupTakesPlacement(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
): boolean {
  const type = conditionOf(document, markup)
  return !!type && conditionTakesPlacement(type)
}

/** The ids `id` is held under here: the fixed field's, and each book's copy; the id with none. */
const heldIds = (fields: readonly PdfField[] | undefined, id: string): string[] => {
  const copies = fixedFieldCopies(fields, id).map((field) => field.id)
  return copies.length ? copies : [id]
}

/**
 * Where `markup`'s solid sits: by hand, or as a condition, family or field default, never a zone or a
 * formula. No value, or anything else, is At plane, so a document with neither field is as it was.
 */
export function placementOf(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
): PlacementKey {
  const type = conditionOf(document, markup)
  if (!type || !conditionTakesPlacement(type)) return 'atPlane'
  const { records } = document
  const ids = heldIds(records.fields, PLACEMENT_FIELD_ID)
  const own = ownValuesOf(markup as PdfMeasurementMarkup)
  const held: PdfFieldValue | undefined = ids.map((id) => own?.[id]).find((v) => v !== undefined)
  const given =
    held === undefined
      ? (
          ids.map((id) => conditionOrFamilyDefault(type, id, records)).find(Boolean) ??
          ids.map((id) => conditionDefaultOf(type, id, records)).find(Boolean)
        )?.default
      : undefined
  const value = held ?? (given?.kind === 'constant' ? given.value : undefined)
  return (typeof value === 'string' && KEY_OF_NAME.get(value.trim().toLowerCase())) || 'atPlane'
}

/**
 * How far `markup`'s solid moves from where its Placement puts it, in millimetres, up as positive:
 * its Offset by the one order (F5), a zone's or a formula's too, so `part` may be asked. Blank, or a
 * read that fails, is 0. May be negative (TP5).
 */
export function offsetOf(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markup: PdfMarkup,
  part?: PdfFieldPart,
): number {
  const type = conditionOf(document, markup)
  if (!type || !conditionTakesPlacement(type)) return 0
  for (const id of heldIds(document.records.fields, OFFSET_FIELD_ID)) {
    const read = fieldValue(document, markup, id, part)
    if (!read.notUsed && !read.error && typeof read.value === 'number') return read.value
  }
  return 0
}
