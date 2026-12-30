/**
 * The hover tooltip of a measurement: its value as the Inspector writes it (`Wall: 24′-0″`), shown
 * even when its drawn label is hidden (Label None, View › Hide measurement values), and for a
 * Linear band on a page without a scale why it draws as its line (a sized count's point without a
 * scale: why it draws as its symbol).
 */
import type { PdfDocument } from '../model/document'
import { bandFallbackReason } from './band'
import { isMeasurementMarkup, measureValue } from './scale'

/** The tooltip of markup `id` when it is a measurement, else null. */
export function measurementHoverTitle(document: PdfDocument, id: string | null): string | null {
  if (!id) return null
  const markup = document.records.markups.find((candidate) => candidate.id === id)
  if (!markup || !isMeasurementMarkup(markup)) return null
  const value = measureValue(document, markup)
  const reason =
    bandFallbackReason(document, markup) ??
    value.issues.find((issue) => issue.code === 'count-no-scale')?.message ??
    null
  return reason ? `${value.text.label}\n${reason}` : value.text.label
}
