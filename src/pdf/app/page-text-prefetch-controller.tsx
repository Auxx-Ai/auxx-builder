import { useEffect } from 'react'
import { PDF_PAGE_VIEW } from '../../config/pdf-policy'
import { pageScaleOf } from '../measure/regions'
import type { PdfDocument } from '../model/document'
import type { PdfPageTextPort } from '../tools/text'
import { pdfLiveCameras } from '../workspace/camera-store'
import type { PdfPageStore } from '../workspace/page-store'
import { startPageTextPrefetch } from './page-text-prefetch'

/** Runs page-dependent text prefetch without subscribing the app shell to page movement. */
export function PageTextPrefetchController({
  document,
  pageText,
  presentationId,
  pageStore,
  textTool,
  calibrating,
}: {
  document: PdfDocument | null
  pageText: PdfPageTextPort | null
  presentationId: string | null
  pageStore: PdfPageStore
  textTool: boolean
  calibrating: boolean
}) {
  useEffect(() => {
    if (!document || !pageText || !presentationId) return
    return startPageTextPrefetch({
      getPage: () => pageStore.getPage(presentationId),
      subscribePage: (listener) => pageStore.subscribe(presentationId, listener),
      subscribeCamera: (listener) => pdfLiveCameras.subscribe(presentationId, listener),
      pageIds: document.pages.map((page) => page.id),
      read: (pageId) => {
        pageText.runs(pageId)
      },
      needsScale: (pageId) => !pageScaleOf(document, pageId),
      textTool,
      calibrating,
      restMs: PDF_PAGE_VIEW.viewRestMs,
    })
  }, [document, pageText, presentationId, pageStore, textTool, calibrating])
  return null
}
