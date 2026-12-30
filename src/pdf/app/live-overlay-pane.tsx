import { useEffect } from 'react'
import { toast } from '../../ui/components/sonner'
import { LiveSheetOverlay } from '../overlay/live-overlay-layer'
import { colorOverlayPages, type OverlayColorsInForce } from '../overlay/live-overlay'
import type { LiveOverlayData } from '../overlay/use-live-overlay'
import { usePdfCurrentPage, type PdfPageStore } from '../workspace/page-store'

export interface LiveOverlayPaneProjection {
  store: PdfPageStore
  presentationId: string
  read(pageId: string | null): LiveOverlayData
  colors: OverlayColorsInForce
  onSwipe(change: { swipe?: number; swipeAxis?: 'x' | 'y' }): void
}

export function LiveOverlayPane({
  projection,
  interactive,
}: {
  projection: LiveOverlayPaneProjection
  interactive: boolean
}) {
  const pageId = usePdfCurrentPage(projection.store, projection.presentationId)
  const overlay = projection.read(pageId)
  const unavailable = overlay.menu.views.length ? overlay.menu.unavailable : null
  useEffect(() => {
    if (unavailable) toast.info(unavailable)
  }, [unavailable])
  if (!overlay.on || !overlay.sources || !overlay.views.size) return null
  return (
    <LiveSheetOverlay
      views={colorOverlayPages(overlay.views, projection.colors)}
      colors={projection.colors}
      settings={overlay.menu.state.settings}
      placement={overlay.placement}
      sources={overlay.sources}
      onSwipe={projection.onSwipe}
      interactive={interactive}
    />
  )
}
