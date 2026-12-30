/**
 * Export with markups (PDF-2 brief, P2-l): the API the PDF app's File › Export PDF uses. Options
 * and the dialog load with the app; pdf-lib, fontkit and the writer load on the first export
 * (`runPdfExport`).
 */
import type { FormLinkContext } from '../forms/links'
import type { PdfDocument } from '../model/document'
import { browserExportImageEditor } from './image-editor'

export { PdfExportDialog, type PdfExportDialogProps, type PdfExportRequest } from './export-dialog'
export {
  browserExportImageEditor,
  type ExportImageEdit,
  type PdfExportImageEditor,
  renderImageEdit,
} from './image-editor'
export {
  type PdfExportMode,
  type PdfExportOutcome,
  type PdfMarkupExportOptions,
  PDF_EXPORT_MODES,
  defaultExportFilters,
  markupExportFileName,
  parsePageRange,
} from './options'

/** Refusal of `writePdfFileBytes` when the document's PDF file is not available. */
export const PDF_FILE_SOURCE_MISSING = 'The PDF file of this document is not available.'

/**
 * The saved PDF of a document: every page, the markups as annotations and the Auxx data
 * (`/AuxxData`), so the one file reopens with everything. `assetBytes` gives the source PDF
 * (`document.source.assetId`) and the markup files. pdf-lib, fontkit and the writer load on first
 * use. Rejects with the reason to show when the file cannot be written.
 */
export async function writePdfFileBytes(
  document: PdfDocument,
  options: {
    assetBytes: (id: string) => Promise<Uint8Array | null>
    /** What an owned form's data links read (FA35); default: the time of saving. */
    formLinkContext?: FormLinkContext
  },
): Promise<Uint8Array> {
  const source = await options.assetBytes(document.source.assetId)
  if (!source) throw new Error(PDF_FILE_SOURCE_MISSING)
  const [{ exportPdfWithMarkups }, { browserFontSource }] = await Promise.all([
    import('./export-pdf'),
    import('../../integrations/pdf/fonts'),
  ])
  return exportPdfWithMarkups(document, source, {
    mode: 'annotations',
    includeAuxxData: true,
    fonts: browserFontSource(),
    assetBytes: options.assetBytes,
    imageEditor: browserExportImageEditor(),
    ...(options.formLinkContext ? { formLinkContext: options.formLinkContext } : {}),
  })
}

export { runPdfExport } from './run'
