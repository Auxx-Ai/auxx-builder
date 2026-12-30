/**
 * The export's run (`export-pdf.ts`, imported on first use), without the dialog: what the app, the
 * sheet stores (`SheetStore.exportPdf`) and Export set call. No React, so headless code may load
 * it.
 */
import type { PdfDocument } from '../model/document'
import type { PdfExportOutcome, PdfMarkupExportOptions } from './options'

/**
 * Writes the export (`export-pdf.ts`, imported on first use). Never throws: a cancel is
 * `cancelled`, any failure `failed` with the reason to show.
 */
export async function runPdfExport(
  document: PdfDocument,
  source: Uint8Array,
  options: PdfMarkupExportOptions & { fileName: string },
): Promise<PdfExportOutcome> {
  try {
    const { exportPdfWithMarkups, exportPages } = await import('./export-pdf')
    const bytes = await exportPdfWithMarkups(document, source, options)
    return {
      status: 'done',
      bytes,
      fileName: options.fileName,
      pages: exportPages(document, options.pageIds).length,
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return { status: 'cancelled' }
    return {
      status: 'failed',
      message: error instanceof Error && error.message ? error.message : 'The PDF export failed.',
    }
  }
}
