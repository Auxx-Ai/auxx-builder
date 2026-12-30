/**
 * The page pane's context menu: a sketch session's own menu, else the app's; and what a right-click
 * notes for it (the page, link, leader, node and field box under the pointer).
 */
import { PdfSketchContextMenu } from '../../../context-menu'
import { contextNodeAt } from '../../../edit/node-menu'
import { documentForm } from '../../../forms/document-form'
import { formWidgetAt } from '../../../forms/authoring/session-edit'
import type { PdfPageContext } from '../../../interaction/page-context-pick'
import { pdfSelectionStore } from '../../../interaction/selection'
import { MARKUP_GEOMETRY } from '../../../markups/geometry/policy'
import { cssPxPerMm } from '../../../view/page-layout'
import { pdfLiveCameras } from '../../../workspace/camera-store'
import type { PdfPaneProps } from '../../pdf-pane'
import type { PdfTileInput, PdfTileView } from './tile-input'

export function paneContextMenuProps(tile: PdfTileView, input: PdfTileInput) {
  const { presentation, view, documentId, isActive } = tile
  const { menuSketch, formRuns, formFieldsOf } = input
  return {
    contextMenu: {
      content:
        isActive && menuSketch ? (
          <PdfSketchContextMenu
            entries={input.sketchMenuEntries}
            onCommandLine={input.commandLine.openFromContextMenu}
          />
        ) : (
          input.contextMenu(false)
        ),
      // No menu while the format painter runs (a tool and a modify tool are the pane's to see).
      // Nor in a count's item mode (CI6): a right-click would pick another markup.
      blocked: input.painter.active || !!input.countItemsOpen,
      // A sketch session's own menu.
      session: isActive && !!menuSketch,
      onContext: (at: PdfPageContext) => {
        // The zoom now: a quiet camera renders nothing here, so `presentation` may be older.
        const { zoom } = pdfLiveCameras.get(presentation.id) ?? presentation.camera
        if (isActive && menuSketch) {
          input.setContextSketchAt(
            at.pageId && at.point
              ? {
                  pageId: at.pageId,
                  point: at.point,
                  mmPerPixel: 1 / cssPxPerMm(zoom),
                }
              : null,
          )
          return
        }
        input.contextPoint.current =
          at.pageId && at.point
            ? {
                pageId: at.pageId,
                point: at.point,
                presentationId: presentation.id,
              }
            : null
        input.setContextPageId(at.pageId)
        if (at.pageId && at.point && presentation.id === input.activePresentationId)
          input.hiddenDrawing.contextAt(at.pageId, at.point, 1 / cssPxPerMm(zoom))
        input.setContextLinkId(at.linkId ?? null)
        input.setContextLeader(at.leader ?? null)
        // A node or an edge of the one selected chain markup.
        input.setContextNode(
          at.pageId && at.point && !at.leader && !at.linkId
            ? contextNodeAt(
                pdfSelectionStore(presentation.id).get().ids,
                view.records.markups.filter((m) => m.pageId === at.pageId),
                at.point,
                MARKUP_GEOMETRY.pickTolerancePx / cssPxPerMm(zoom),
              )
            : null,
        )
        // A field box under the right-click: its menu offers Edit form (FA21).
        const fieldForm =
          !formRuns && at.pageId && at.point ? documentForm(view, formFieldsOf(view)) : null
        const widgetId =
          fieldForm && at.pageId && at.point ? formWidgetAt(fieldForm, at.pageId, at.point) : null
        input.setContextFormWidget(widgetId ? { documentId, widgetId } : null)
      },
    },
  } satisfies Partial<PdfPaneProps>
}
