/**
 * The Snap distance of a PDF dimension (Length) measurement type: the paper spacing, in page mm, at
 * which a dimension line snaps one row beside a parallel dimension. An untyped dimension, an
 * unknown type or an absent value reads `DIMENSION_SNAP_DISTANCE_MM`.
 */
import { DIMENSION_SNAP_DISTANCE_MM } from '../../geometry/dimension-line-snap'
import type { PdfDocument } from './document'

/** The Snap distance of the measurement type `typeId` in `document`, page (paper) mm. */
export function pdfDimensionSnapDistanceMm(
  document: Pick<PdfDocument, 'records'>,
  typeId: string | undefined,
): number {
  if (typeId === undefined) return DIMENSION_SNAP_DISTANCE_MM
  const type = document.records.measurementTypes.find((candidate) => candidate.id === typeId)
  return type?.snapDistanceMm ?? DIMENSION_SNAP_DISTANCE_MM
}
