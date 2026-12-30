import type { PdfLibraryImporter } from './platform'

/**
 * The PDF app's library import (`importPdfIntoLibrary`), lent by the router (the only module that
 * may load the PDF app, `router-only-pdf-entry`) so the design app and the Estimator can copy
 * dropped PDFs into the library without the PDF app open: the Sets dialog's file drop. Null where
 * nothing lent it (the Shopify embed).
 */
let lent: (() => Promise<PdfLibraryImporter>) | null = null

/** Lends the importer's loader; returns the take-back. */
export function lendPdfLibraryImporter(load: () => Promise<PdfLibraryImporter>): () => void {
  lent = load
  return () => {
    if (lent === load) lent = null
  }
}

/** The lent importer's loader, or null. */
export const pdfLibraryImporter = (): (() => Promise<PdfLibraryImporter>) | null => lent
