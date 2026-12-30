/**
 * Live overlays over the index, at the root's place of `liveOverlay`: the overlay, the note said
 * once when a chosen overlay draws nothing here, and the pane's overlay in the colors in force.
 * Dependency lists as they were.
 */
import { useEffect, useMemo } from 'react'
import type { PdfSession } from '../../../../session/pdf-session'
import { toast } from '../../../../../ui/components/sonner'
import {
  colorOverlayPages,
  liveOverlaySourceCount,
  overlayColorsOf,
} from '../../../../overlay/live-overlay'
import { liveOverlayStore, type useLiveOverlayState } from '../../../../overlay/live-overlay-store'
import { useLiveOverlay } from '../../../../overlay/use-live-overlay'
import type { PdfDocument } from '../../../../model/document'
import type { ActiveStore, IndexData, Levels, SheetStores } from './root-types'

type LiveOverlayInput = Parameters<typeof useLiveOverlay>[0]

export interface IndexLiveOverlayInput {
  levels: Levels
  liveOverlayState: ReturnType<typeof useLiveOverlayState>
  levelIndexes: IndexData['documents']
  indexData: IndexData
  activeId: string | null
  currentPageId: string | null
  activeStore: ActiveStore
  library: LiveOverlayInput['library']
  assets: LiveOverlayInput['assets']
  sheetStores: SheetStores
  session: PdfSession | null
  overlayPair: Parameters<typeof overlayColorsOf>[1]['pair']
}

export function useIndexLiveOverlay(input: IndexLiveOverlayInput) {
  const { levels, liveOverlayState, indexData, session, overlayPair } = input
  const liveOverlay = useLiveOverlay({
    inputs: levels.nav,
    focus: levels.focus,
    // The page draws a row pointed at in Other view… (SPK3); the menu holds to what is chosen.
    state: liveOverlayState.shown,
    chosen: liveOverlayState.state,
    indexes: input.levelIndexes,
    findings: indexData.findings,
    set: indexData.set,
    loading: indexData.loading,
    documentId: input.activeId,
    pageId: input.currentPageId,
    // The tab's pages matched to their real documents through its store.
    store: input.activeStore,
    library: input.library,
    assets: input.assets,
    liveDocument: (id) => input.sheetStores.viewOf(id) ?? null,
    ...(session && {
      sharedReader: (document: PdfDocument, holder: string) =>
        session.sharedReader(document, holder),
    }),
  })
  // Said once when an overlay chosen draws nothing here (not on a page with no plan to draw on).
  const overlayNotShown = liveOverlay.menu.views.length ? liveOverlay.menu.unavailable : null
  useEffect(() => {
    if (overlayNotShown) toast.info(overlayNotShown)
  }, [overlayNotShown])
  const liveOverlayPane = useMemo(() => {
    if (!liveOverlay.on || !liveOverlay.sources) return null
    // The colors in force: Black + color unless chosen.
    const colors = overlayColorsOf(liveOverlayState.shown.settings, {
      kind: 'live',
      sources: liveOverlaySourceCount(liveOverlayState.shown),
      pair: overlayPair,
    })
    return {
      views: colorOverlayPages(liveOverlay.views, colors),
      settings: liveOverlayState.shown.settings,
      colors,
      placement: liveOverlay.placement,
      sources: liveOverlay.sources,
      onSwipe: (change: { swipe?: number; swipeAxis?: 'x' | 'y' }) =>
        liveOverlayStore().set(change),
    }
  }, [liveOverlay, liveOverlayState.shown, overlayPair])
  return { liveOverlay, liveOverlayPane }
}
