/**
 * Reading and writing a saved PDF document (PDF-1 brief, P1-f): a document of a supported earlier
 * schema is upgraded on the shared chain (`PDF_CHAIN`, `pdf-steps.ts`), then the result is
 * validated as a whole. Unsupported versions and invalid documents are refused atomically; the
 * input is never changed.
 */
import { isPlainObject } from '../../model/validation'
import type { Point2 } from '../../geometry/vec2'
import { UpgradeRefusal } from '../../upgrade-chain/chain'
import type { PdfCalibration } from './calibration'
import { PDF_SCHEMA_VERSION, type PdfDocument } from './document'
import { MEASURE_POINT_GRID_MM, roundMarkupCoordinate, roundMarkupPoints } from './markup'
import { PDF_CHAIN } from './pdf-steps'
import { pdfDocumentErrors } from './validation'

export { PDF_CHAIN }

/**
 * A `markupTypeId` naming no markup type of its markup's kind is dropped on read with the markup's
 * `ownStyle`: the markup keeps the style it saved. In place; anything not shaped as records is left
 * for validation.
 */
export function dropMissingMarkupTypes(document: Record<string, unknown>): void {
  const records = document.records
  if (!isPlainObject(records) || !Array.isArray(records.markups)) return
  const kinds = new Map<unknown, unknown>()
  if (Array.isArray(records.markupTypes))
    for (const type of records.markupTypes) if (isPlainObject(type)) kinds.set(type.id, type.kind)
  for (const markup of records.markups) {
    if (!isPlainObject(markup) || markup.markupTypeId === undefined) continue
    if (kinds.get(markup.markupTypeId) === markup.kind) continue
    delete markup.markupTypeId
    delete markup.ownStyle
  }
}

export type PdfReadResult =
  | {
      status: 'ok'
      document: PdfDocument
      upgraded: boolean
    }
  | { status: 'refused'; errors: string[] }

/**
 * `value` at the current PDF schema (`PDF_CHAIN`), not yet validated, or why it is refused; the
 * input is never changed. For callers that validate or repair the result themselves.
 */
export function upgradePdfDocument(
  value: unknown,
): { status: 'ok'; document: Record<string, unknown> } | { status: 'refused'; errors: string[] } {
  try {
    return { status: 'ok', document: PDF_CHAIN.upgrade(value) as Record<string, unknown> }
  } catch (error) {
    if (error instanceof UpgradeRefusal) return { status: 'refused', errors: [error.message] }
    throw error
  }
}

/** A saved PDF document (parsed JSON) as a current one, upgraded when needed, or refused. */
export function readPdfDocument(value: unknown): PdfReadResult {
  const upgraded = upgradePdfDocument(value)
  if (upgraded.status === 'refused') return upgraded
  // The repair below edits in place: never the caller's object.
  const document =
    upgraded.document === value ? structuredClone(upgraded.document) : upgraded.document
  dropMissingMarkupTypes(document)
  const errors = pdfDocumentErrors(document)
  if (errors.length) return { status: 'refused', errors }
  return {
    status: 'ok',
    document: document as unknown as PdfDocument,
    upgraded: PDF_CHAIN.versionOf(value) !== PDF_SCHEMA_VERSION,
  }
}

/** `readPdfDocument` of a JSON text. */
export function parsePdfDocument(json: string): PdfReadResult {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    return { status: 'refused', errors: ['This PDF document is not valid JSON.'] }
  }
  return readPdfDocument(value)
}

const roundPoint = (point: Point2): Point2 => ({
  x: roundMarkupCoordinate(point.x),
  y: roundMarkupCoordinate(point.y),
})
const roundMeasurePoint = (point: Point2): Point2 => ({
  x: roundMarkupCoordinate(point.x, MEASURE_POINT_GRID_MM),
  y: roundMarkupCoordinate(point.y, MEASURE_POINT_GRID_MM),
})

/**
 * A calibration with its region outline on the 0.01 mm grid and its picked points on the 0.001 mm
 * grid (`MEASURE_POINT_GRID_MM`, as measurements).
 */
export function roundCalibrationPoints(calibration: PdfCalibration): PdfCalibration {
  const copy = structuredClone(calibration)
  if (copy.region) copy.region.outline = copy.region.outline.map(roundPoint)
  if (copy.source.kind === 'points') {
    copy.source.a = roundMeasurePoint(copy.source.a)
    copy.source.b = roundMeasurePoint(copy.source.b)
  }
  return copy
}

/**
 * The document as it is saved: every markup point, region outline point, guide line point and
 * calibration point on the 0.01 mm grid (brief decision 2), measurement and calibration points on
 * 0.001 mm. A new object; the input is not changed.
 */
export function roundPdfDocumentPoints(document: PdfDocument): PdfDocument {
  return {
    ...document,
    records: {
      ...document.records,
      markups: document.records.markups.map(roundMarkupPoints),
      calibrations: document.records.calibrations.map(roundCalibrationPoints),
      ...(document.records.guideLines
        ? {
            guideLines: document.records.guideLines.map((line) => ({
              ...line,
              point: roundPoint(line.point),
            })),
          }
        : {}),
    },
  }
}

/**
 * The document as saved JSON, markup points rounded to 0.01 mm; throws, writing nothing, when it
 * is not a valid current document.
 */
export function serializePdfDocument(document: PdfDocument): string {
  const errors = pdfDocumentErrors(document)
  if (errors.length) throw new Error(errors.join(' '))
  const rounded = roundPdfDocumentPoints(document)
  const roundedErrors = pdfDocumentErrors(rounded)
  if (roundedErrors.length) throw new Error(roundedErrors.join(' '))
  return JSON.stringify(rounded)
}
