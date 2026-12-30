/**
 * The page pane's tool props: the running tool's drawing, snapping, the veil and the markups a
 * session hides, the tool cursor and the format painter's clicks. Moved as they were.
 */
import { isMeasurementKind } from '../../../model/measurement'
import { pdfMeasurementContext } from '../../../inspector'
import { PDF_DRAW_ZONE_TOOL_ID } from '../../../tools/zone/draw-zone-tool'
import type { PdfPaneProps } from '../../pdf-pane'
import type { PdfTileInput, PdfTileView } from './tile-input'

export function paneToolProps(tile: PdfTileView, input: PdfTileInput) {
  const { view, documentId, isActive } = tile
  const { toolHost, hostedTool, selectTextState, frame, formRuns, formState } = input
  const { sketchMarkupId, cropMarkupId } = input
  return {
    drawing:
      isActive && toolHost.toolId && input.activeStack
        ? {
            host: input.drawingHost,
            textEdit: input.textEdit,
            measurement: pdfMeasurementContext(view, frame.units),
            stack: input.activeStack,
            measures: !!hostedTool?.kind && isMeasurementKind(hostedTool.kind),
            // The running tool's state only (the host may still hold the previous tool's).
            ...(hostedTool && hostedTool.id === toolHost.toolId && toolHost.state
              ? {
                  typing: hostedTool.typing?.(toolHost.state) ?? null,
                  space: hostedTool.space?.(toolHost.state) ?? false,
                }
              : {}),
            // Select text: a crosshair while Alt is held (the rectangle), else the tool's.
            ...(selectTextState
              ? {
                  cursor: input.held.alt ? 'crosshair' : selectTextState.cursor,
                }
              : {}),
          }
        : null,
    ...(isActive
      ? {
          snap: input.pointSnap,
          countAlignment: input.countAlignment,
          snapContent: input.snapContent,
        }
      : {}),
    showZones:
      isActive &&
      (toolHost.toolId === PDF_DRAW_ZONE_TOOL_ID ||
        input.selectedMarkups.some((markup) => markup.kind === 'zone') ||
        (!!sketchMarkupId &&
          view.records.markups.some(
            (markup) => markup.id === sketchMarkupId && markup.kind === 'zone',
          ))),
    hiddenMarkupIds:
      isActive && (sketchMarkupId ?? cropMarkupId) ? [(sketchMarkupId ?? cropMarkupId)!] : [],
    modifyMeasurement: isActive ? pdfMeasurementContext(view, frame.units) : null,
    // Fill area reads the drawing itself: no veil over it.
    sketchVeil:
      isActive &&
      ((input.sketchRuns && !input.fillRuns) ||
        (formRuns && !formState?.preview) ||
        !!input.countItemsOpen),
    // Focus: the focused condition's objects stay at full strength under the veil.
    sketchVeilKeepConditionId: isActive ? input.focusConditionId : null,
    ...(isActive
      ? {
          toolCursor: input.paneToolCursor,
          onMarkupClick: (markupId: string) => input.formatPainterClick(documentId, view, markupId),
          onMarquee: (markupIds: string[]) =>
            input.formatPainterMarquee(documentId, view, markupIds),
        }
      : {}),
  } satisfies Partial<PdfPaneProps>
}
