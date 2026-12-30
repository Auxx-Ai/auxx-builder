/**
 * The page pane's overlays: the model on the sheet, the live and revision overlays and their
 * legend, the hidden drawing, the Drawing index's items and Visual Search's.
 */
import { liveOverlaySourceCount, overlayColorsOf } from '../../../overlay/live-overlay'
import { liveOverlayStore } from '../../../overlay/live-overlay-store'
import { paneOverlayLegend } from '../../../overlay/overlay-legend'
import type { PdfPaneProps } from '../../pdf-pane'
import type { PdfTileInput, PdfTileView } from './tile-input'

/** The Drawing index items of a pane with no overlay drawn (the root's `NO_INDEX_OVERLAY`). */
const NO_INDEX_OVERLAY: NonNullable<PdfPaneProps['drawingIndex']>['items'] = new Map()

export function paneOverlayProps(tile: PdfTileView, input: PdfTileInput) {
  const { presentation, documentId, isActive } = tile
  const { activeId, revisionPaneDrawn, revisionInVersions, liveOverlayState } = input
  const { pageIndexOverlays, indexPagePoint, hiddenDrawing } = input
  return {
    modelOverlay:
      input.showModelOnSheet && documentId === activeId ? input.modelOverlay.items : null,
    liveOverlay:
      documentId === activeId && revisionPaneDrawn?.documentId === documentId && !revisionInVersions
        ? revisionPaneDrawn
        : null,
    liveOverlayProjection:
      isActive && !(revisionPaneDrawn?.documentId === documentId && !revisionInVersions)
        ? {
            store: input.pageStore,
            presentationId: presentation.id,
            read: (pageId) => input.liveOverlay.forPage(pageId, input.levels.focusNow()),
            onSwipe: (change) => liveOverlayStore().set(change),
            colors: overlayColorsOf(liveOverlayState.shown.settings, {
              kind: 'live',
              sources: liveOverlaySourceCount(liveOverlayState.shown),
              pair: input.overlayPair,
            }),
          }
        : null,
    overlayLegend:
      documentId !== activeId
        ? null
        : (() => {
            // The legend of the overlay drawn on the page in view.
            const revision =
              revisionPaneDrawn?.documentId === documentId && !revisionInVersions
                ? revisionPaneDrawn
                : null
            return paneOverlayLegend({
              pane: revision ?? input.liveOverlayPane,
              pageId: input.currentPageId,
              live: liveOverlayState.shown,
              revision: revision ? input.revisionOverlay.model : null,
            })
          })(),
    visualSearch: input.visualSearch.paneFor(documentId),
    hiddenDrawingOverlay: isActive
      ? {
          store: input.pageStore,
          presentationId: presentation.id,
          overlayFor: hiddenDrawing.overlayFor,
          readOverlay: hiddenDrawing.readOverlay,
        }
      : null,
    drawingIndex: pageIndexOverlays.has(documentId)
      ? {
          items: pageIndexOverlays.get(documentId)!,
          selectedId: input.selectedIndexId,
          onSelect: (item, modifiers) => input.selectIndexItem(documentId, item, modifiers),
          ...(documentId === activeId ? { onPagePoint: indexPagePoint } : {}),
        }
      : documentId === activeId
        ? // Match lines are followed with no overlay drawn.
          {
            items: NO_INDEX_OVERLAY,
            selectedId: null,
            onSelect: () => {},
            onPagePoint: indexPagePoint,
          }
        : null,
  } satisfies Partial<PdfPaneProps>
}
