/**
 * Zone values as the app shows them: a length in the zone's page scale's format (feet and inches to
 * 1/16″ on a page without one). A zone's label is its fields' (`zoneFieldsLabel`, `./zones.ts`).
 */
import type { DisplayPreferences } from '../../units/display'
import type { PdfDocument } from '../model/document'
import { MEASURE_LENGTH_SYSTEM_DEFAULTS, measureLengthFormat } from '../measure/format'
import { pageScaleOf } from '../measure/regions'

/** Real lengths on a page without a scale: feet and inches to 1/16″, as the Inspector's. */
export const ZONE_LENGTH_FALLBACK: DisplayPreferences = Object.freeze({
  ...MEASURE_LENGTH_SYSTEM_DEFAULTS,
  displayUnits: 'imperial',
})

/** The length format of zone values on `pageId`: its page scale's, else the fallback. */
export function zoneLengthPreferences(
  document: Pick<PdfDocument, 'records'>,
  pageId: string,
  fallback: DisplayPreferences = ZONE_LENGTH_FALLBACK,
): DisplayPreferences {
  const scale = pageScaleOf(document as PdfDocument, pageId)
  return scale ? measureLengthFormat(scale.format) : fallback
}
