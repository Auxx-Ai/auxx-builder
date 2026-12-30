/**
 * Where the app's Visual Search reads from: the drawing index's service, lent app-wide by the
 * drawing index's registration (`../agent/read-entry.ts`), for the PDF to read (the open PDF,
 * another tab's, a closed member from the library) and to index a member in the background (`AS8`);
 * its derived store for the stored index. The raster fallback renders pages in gray through the
 * same reader (`readerGrayPages`).
 */
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'
import { type PdfGrayPage, type PdfRotation, pageInfoOf, rgbaToGray } from '../../integrations/pdf'
import type { PdfReadTarget } from '../agent/document-reader-core'
import { openPdfs } from '../agent/open-pdfs'
import { drawingIndexStore } from '../drawing-index/cache'
import { readDocumentIndex } from '../drawing-index/index-view'
import { drawingIndexService } from '../drawing-index/service-lending'
import { joinedIndex } from '../drawing-index/view-index'
import type { RasterPageSource } from './raster-search'
import type { VisualSearchSources } from './run'

/**
 * The pages of a document rendered gray on the page (the raster fallback): `pageIndex` is the
 * page's place in the document's page order (the walk's), drawn from its file page (`sourceIndex`)
 * by its content's reader, unrotated (the page's own `/Rotate` undone), as `renderGrayPage` draws
 * for `pdf.compare`. Rejects for a page the document does not have.
 */
export function readerGrayPages(
  target: Pick<PdfReadTarget, 'document' | 'contentOf'>,
): RasterPageSource {
  return {
    async render(pageIndex, resolution): Promise<PdfGrayPage> {
      const page = target.document.pages[pageIndex]
      if (!page) throw new RangeError(`No page ${pageIndex} in this PDF.`)
      // The page's own file (a project's pages are drawn from their sheet files).
      const { reader: pdf, sourceIndex } = await target.contentOf(page.id)
      const info = await pageInfoOf(pdf, sourceIndex)
      if (!info) throw new RangeError(`No page ${pageIndex} in this PDF.`)
      const { widthMm, heightMm } = info
      const pxPerMm = resolution(widthMm, heightMm)
      const canvas = await pdf.renderTile({
        pageIndex: sourceIndex,
        pxPerMm,
        viewRotation: ((360 - info.rotation) % 360) as PdfRotation,
      })
      const widthPx = canvas.width
      const heightPx = canvas.height
      const rgba = canvas.getContext('2d')!.getImageData(0, 0, widthPx, heightPx).data
      const pixels = rgbaToGray(rgba, new Uint8Array(widthPx * heightPx))
      canvas.width = 0
      canvas.height = 0
      return { pageIndex, widthPx, heightPx, pixels, pxPerMm: widthPx / widthMm, widthMm, heightMm }
    },
  }
}

/** The app's sources, or null while the drawing index is not registered (no PDF app). */
export function appVisualSearchSources(): VisualSearchSources | null {
  const service = drawingIndexService()
  if (!service) return null
  return {
    target: (documentId) => service.target(documentId),
    // An open document's index through its sheet store (a project tab's sheet files, joined under
    // the view's id, for the discipline filter and the pages' sheets); else its own.
    index: async (document) => {
      const store = openPdfs()?.store?.(document.documentId)
      if (!store) return readDocumentIndex(document, drawingIndexStore())
      const refs = document.pages.map((page) => ({
        documentId: document.documentId,
        pageId: page.id,
      }))
      const indexes = await store.indexOf(refs, { store: drawingIndexStore() })
      return joinedIndex(document.documentId, document.name, indexes)
    },
    async indexInBackground(documentId, firstPageId) {
      const status = await service.request(documentId, {
        passes: [...PDF_VISUAL_SEARCH.job.indexPasses],
        firstPageId,
        auto: true,
      })
      if ('refusal' in status) return
      await service.idle(documentId)
    },
    rasterPages: async (target) => readerGrayPages(target),
  }
}
