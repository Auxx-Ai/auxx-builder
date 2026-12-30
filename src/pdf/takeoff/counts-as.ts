/**
 * Counts as: what an object drawn with a volume counts as. The field is fixed
 * (`COUNTS_AS_FIELD_ID`, made by `fixedFieldOf(records, 'countsAs')`); this is the one reader. It
 * acts in `countedQuantities`, where quantities are worked out (VF19).
 *
 * It reads the value by hand, then the condition's and family's defaults, by itself rather than through
 * `fieldValue`: the quantities ask for it on every measure, and what `fieldValue` works out reads the
 * quantities. So no zone (VF18), no formula (VF17), and no choice brings it (F7).
 */
import {
  COUNTS_AS_FIELD_ID,
  COUNTS_AS_NAMES,
  type CountsAsKey,
} from '../../project-records/fixed-fields'
import { ownValuesOf } from '../measure/chain'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { isMeasurementKind } from '../model/measurement'
import {
  conditionDefaultOf,
  isSizedCountType,
  type PdfMeasurementType,
} from '../model/measurement-type'

const KEY_OF_NAME: ReadonlyMap<string, CountsAsKey> = new Map(
  (Object.entries(COUNTS_AS_NAMES) as [CountsAsKey, string][]).map(([key, name]) => [
    name.toLowerCase(),
    key,
  ]),
)

/**
 * Whether a condition's objects are drawn with a volume, so Counts as is offered: areas, Linears and
 * sized counts. Not perimeters, which have no volume preset, or Symbol counts.
 */
export const conditionTakesCountsAs = (
  type: Pick<PdfMeasurementType, 'kind'> & Partial<PdfMeasurementType>,
): boolean =>
  type.kind === 'measure-area' ||
  type.kind === 'measure-polylength' ||
  (type.kind === 'measure-count' && isSizedCountType(type as PdfMeasurementType))

/** Whether `markup`'s condition takes Counts as (`conditionTakesCountsAs`). */
export function markupTakesCountsAs(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
): boolean {
  if (!isMeasurementKind(markup.kind)) return false
  const { typeId } = markup as PdfMeasurementMarkup
  const type = document.records.measurementTypes?.find((entry) => entry.id === typeId)
  return !!type && conditionTakesCountsAs(type)
}

/**
 * What `markup` counts as, by hand or as a condition or family default, never a zone or a formula.
 */
export function countsAsOf(document: Pick<PdfDocument, 'records'>, markup: PdfMarkup): CountsAsKey {
  if (!isMeasurementKind(markup.kind)) return 'areaAndVolume'
  const measurement = markup as PdfMeasurementMarkup
  const records = document.records
  const type = records.measurementTypes?.find((entry) => entry.id === measurement.typeId)
  if (!type || !conditionTakesCountsAs(type)) return 'areaAndVolume'
  const own = ownValuesOf(measurement)?.[COUNTS_AS_FIELD_ID]
  const given =
    own === undefined ? conditionDefaultOf(type, COUNTS_AS_FIELD_ID, records)?.default : undefined
  const value = own ?? (given?.kind === 'constant' ? given.value : undefined)
  return (
    (typeof value === 'string' && KEY_OF_NAME.get(value.trim().toLowerCase())) || 'areaAndVolume'
  )
}
