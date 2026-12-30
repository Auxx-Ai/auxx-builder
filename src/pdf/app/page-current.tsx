import { type ReactNode, useEffect, useState } from 'react'
import { PDF_PAGE_VIEW } from '../../config/pdf-policy'
import { pdfLiveCameras } from '../workspace/camera-store'
import { usePdfCurrentPage, type PdfPageStore } from '../workspace/page-store'

/** Render page-owned controls without subscribing the app shell to page changes. */
export function PageCurrent({
  store,
  presentationId,
  children,
  enabled = true,
  cameraRest = false,
}: {
  store: PdfPageStore
  presentationId: string | null
  children(pageId: string | null): ReactNode
  /** When false, the view remains mounted without subscribing to page changes. */
  enabled?: boolean
  /** Refresh this local projection once camera motion rests. */
  cameraRest?: boolean
}) {
  const [, refresh] = useState(0)
  useEffect(() => {
    if (!enabled || !cameraRest || !presentationId) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = pdfLiveCameras.subscribe(presentationId, () => {
      clearTimeout(timer)
      timer = setTimeout(() => refresh((n) => n + 1), PDF_PAGE_VIEW.viewRestMs)
    })
    return () => {
      stop()
      clearTimeout(timer)
    }
  }, [enabled, cameraRest, presentationId])
  return children(usePdfCurrentPage(store, enabled ? presentationId : null))
}
