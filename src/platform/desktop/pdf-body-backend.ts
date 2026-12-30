/**
 * The desktop PDF body store's backend (desktop app plan, D5): a PDF document's body record lives
 * in its working copy folder (`userData/working/<id>/pdf-body.json`) instead of the browser's
 * IndexedDB, beside the index that holds its header.
 */
import type { PdfBodyBackend, PdfBodyRecord } from '../../persistence/pdf-body-store'
import type { AuxxDesktopDocuments } from './bridge-types'

const isRecord = (value: unknown): value is PdfBodyRecord =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as PdfBodyRecord).documentId === 'string' &&
  typeof (value as PdfBodyRecord).current?.revisionId === 'string' &&
  typeof (value as PdfBodyRecord).current?.json === 'string'

export function desktopPdfBodyBackend(
  documents: Pick<
    AuxxDesktopDocuments,
    'readPdfBody' | 'writePdfBody' | 'removePdfBody' | 'pdfBodyIds'
  >,
): PdfBodyBackend {
  return {
    async get(documentId) {
      const json = await documents.readPdfBody(documentId)
      if (json === null) return null
      try {
        const value: unknown = JSON.parse(json)
        return isRecord(value) ? value : null
      } catch {
        return null
      }
    },
    put: (record) => documents.writePdfBody(record.documentId, JSON.stringify(record)),
    delete: (documentId) => documents.removePdfBody(documentId),
    keys: () => documents.pdfBodyIds(),
  }
}
