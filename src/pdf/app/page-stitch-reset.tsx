import { useEffect } from 'react'
import { usePdfCurrentPage, type PdfPageStore } from '../workspace/page-store'

/** A sheet change clears an old Stitch read error without subscribing the app shell. */
export function PageStitchReset({
  pageStore,
  presentationId,
  documentId,
  reset,
}: {
  pageStore: PdfPageStore
  presentationId: string | null
  documentId: string | null
  reset(): void
}) {
  const pageId = usePdfCurrentPage(pageStore, presentationId)
  useEffect(() => {
    reset()
  }, [documentId, pageId, reset])
  return null
}
