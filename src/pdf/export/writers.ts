/**
 * The export writers callers lend a sheet store's `exportPdf` (docs/tasks/project-sheets-limits): a
 * single PDF's export and Export as PDF from a project, each loading pdf-lib and the writer on
 * first use. The stores take them with the request, so code that loads a store without a window
 * (the headless runner) never loads the writer.
 */
import type { SheetExportWriters } from '../store/types'

export const sheetExportWriters: SheetExportWriters = {
  async pdf(document, source, options) {
    const { runPdfExport } = await import('./run')
    return runPdfExport(document, source, options)
  },
  async project(input) {
    const { exportProjectPdf } = await import('../project/project-export')
    return exportProjectPdf(input)
  },
}
