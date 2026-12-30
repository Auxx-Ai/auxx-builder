import { useEffect, type ComponentProps } from 'react'
import type { OverlayItem } from '../drawing-index/panel-model'
import { DrawingIndexOverlay } from '../drawing-index/overlay-layer'
import { usePdfCurrentPage, type PdfPageStore } from '../workspace/page-store'

export interface HiddenDrawingOverlayProjection {
  store: PdfPageStore
  presentationId: string
  readOverlay(pageId: string | null): void
  overlayFor(pageId: string | null): ReadonlyMap<string, OverlayItem[]>
}

export function LiveDrawingIndexOverlay({
  hidden,
  ...props
}: ComponentProps<typeof DrawingIndexOverlay> & {
  hidden: HiddenDrawingOverlayProjection
}) {
  const pageId = usePdfCurrentPage(hidden.store, hidden.presentationId)
  useEffect(() => {
    hidden.readOverlay(pageId)
  }, [hidden.readOverlay, pageId])
  const items = new Map(props.items)
  for (const [id, overlay] of hidden.overlayFor(pageId))
    items.set(id, [...(items.get(id) ?? []), ...overlay])
  return <DrawingIndexOverlay {...props} items={items} />
}
