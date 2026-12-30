/** The PDF app's settings (PDF-2 brief, P2-k): author, markup default styles, markup statuses. */
export {
  createPdfAuthorStore,
  pdfAuthorStore,
  type PdfAuthorStore,
} from './author'
export { usePdfAuthor } from './use-pdf-author'
export { PdfAuthorDialogHost } from './author-dialog'
export { markupDefaultStyle, rememberMarkupStyle } from './markup-defaults'
export { PdfMarkupStatusesPage } from './markup-statuses-page'
export { PdfSettingsPages } from './pdf-settings-pages'
