/**
 * The page pane's selection props: page highlights, picked holes and edges, count items and points,
 * the grips' and selection's keys, double-click and in-place text editing.
 */
import type { PdfPaneProps } from '../../pdf-pane'
import type { PdfTileInput, PdfTileView } from './tile-input'

export function paneSelectionProps(tile: PdfTileView, input: PdfTileInput) {
  const { presentation, view, documentId, isActive } = tile
  const { selectedEdges, edgePicks, edgeHover, toolHost, selectedCountPoints } = input
  const { countItemsOpen, textEditing } = input
  return {
    highlights: isActive ? input.paneHighlights : undefined,
    selectedHoles: isActive ? input.selectedHoles : null,
    edges: {
      picked:
        isActive && selectedEdges && edgePicks
          ? { markupId: edgePicks.markupId, edges: selectedEdges }
          : null,
      hover: isActive ? edgeHover : null,
      onHover: edgeHover.set,
      onPick: (markupId, edges) => input.setEdgePicks({ markupId, edges }),
      showTags: input.edgeTagsShown(presentation.id, isActive),
      pickable: isActive && !toolHost.toolId,
    },
    ...(isActive && selectedCountPoints ? { selectedCountPoints } : {}),
    onEditFields: input.manageCategories,
    onDrawFold: (markupId) => input.editSketch(markupId, { startFold: true }),
    ...(isActive && countItemsOpen?.presentationId === presentation.id
      ? {
          countItems: {
            markupId: countItemsOpen.markupId,
            picked: selectedCountPoints ?? [],
            onPicks: (indexes: number[]) =>
              input.setCountPoints({ markupId: countItemsOpen.markupId, indexes }),
            onLeave: () => input.setCountItemMode(null),
          },
        }
      : {}),
    ...(isActive
      ? {
          onGripClick: input.gripClick,
          onSelectionSpace: input.turnSelection,
          onSelectionEnter: input.continueCountOnEnter,
        }
      : {}),
    onMarkupDoubleClick: (markupId, _pageId, modifiers) =>
      input.markupDoubleClick(
        { view, presentationId: presentation.id, isActive },
        markupId,
        modifiers,
      ),
    editText:
      textEditing && textEditing.presentationId === presentation.id
        ? {
            markupId: textEditing.markupId,
            request: textEditing.request,
            onCommit: (value) => input.commitMarkupText(view, documentId, textEditing, value),
            onCancel: () => input.cancelMarkupText(view, documentId, textEditing),
          }
        : null,
  } satisfies Partial<PdfPaneProps>
}
