/**
 * The PDF document's `MeasurementContext` (PDF-2 brief, decision 14): what `LengthInput` and the
 * canvas badges read of the PDF they edit. Lengths show in the frame's units (millimeters or
 * inches); a draft opened on one revision of the document is stale on any other.
 */
import type { MeasurementContext } from '../../ui/measurement-field'
import type { PdfDisplayUnits } from '../app/format'
import { PDF_PAPER_LENGTH_PREFERENCES as PREFERENCES } from '../measure/length-scale'
import type { PdfDocument } from '../model/document'

const cache = new WeakMap<PdfDocument, Map<PdfDisplayUnits, MeasurementContext>>()

/** One context per document revision and units, so a field's draft keeps its basis. */
export function pdfMeasurementContext(
  document: PdfDocument,
  units: PdfDisplayUnits,
): MeasurementContext {
  let byUnits = cache.get(document)
  if (!byUnits) cache.set(document, (byUnits = new Map()))
  const cached = byUnits.get(units)
  if (cached) return cached
  const context: MeasurementContext = {
    preferences: PREFERENCES[units],
    revisionId: document.revisionId,
    isStale: (base) => base.revisionId !== document.revisionId,
  }
  byUnits.set(units, context)
  return context
}
