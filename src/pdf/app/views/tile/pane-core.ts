/**
 * The page pane's core props: the presentation, its document and run, the pointer and the tab's
 * note popups. Moved from the root's `renderPresentation` as they were.
 */
import { toast } from '../../../../ui/components/sonner'
import { pdfCommandRefusal } from '../../../inspector'
import { NOTE_POPUP_OPEN_COMMIT } from '../../../commands/note-popups'
import { noteTakeoff3dSheetClick } from '../../../takeoff-3d/takeoff-3d-tile'
import type { PdfPageViewChange } from '../../../view'
import { statusScaleText } from '../../measure-wiring'
import type { PdfPaneProps } from '../../pdf-pane'
import type { PdfTileInput, PdfTileView } from './tile-input'

export function paneCoreProps(tile: PdfTileView, input: PdfTileInput) {
  const { presentation, view, documentId, isActive } = tile
  const { sheetStores, operations, runFor, notePopupsHiddenIn, setCommentsOpen } = input
  const { rightOpen, updateFrame, pointer, lastHover, cursorScale } = input
  return {
    presentation,
    document: view,
    contentOf: sheetStores.pageContentOf(documentId),
    // A tab's page view change: a camera goes to the live store (and the workspace at rest), a
    // page, turn or page mode to the presentation. The panes' and the Navigator's path (N8).
    onChange: (change: PdfPageViewChange) => operations.updateView(presentation.id, change),
    active: isActive,
    dark: input.dark,
    controllerRef: input.controllerRef(presentation.id),
    label: `${view.name} pages`,
    tool: input.tool,
    selectMultiple: input.selectMultiple,
    run: runFor(documentId),
    // A note's popup opened or closed: saved, no undo step.
    runWithoutUndo: (mutate) =>
      pdfCommandRefusal(sheetStores.run(documentId, mutate, NOTE_POPUP_OPEN_COMMIT)),
    showNotePopups: !notePopupsHiddenIn.has(documentId),
    // A popup's replies (PDF comments plan, Q4): the Comments view, the Inspector opened.
    onOpenCommentThread: () => {
      setCommentsOpen(documentId, true)
      if (!rightOpen) updateFrame({ rightOpen: true })
    },
    onMessage: (message) => {
      if (message) toast.error(message)
    },
    // The Navigator overlay's Show in sidebar (PDF Navigator plan, N1).
    onShowNavigatorSection: input.showNavigatorSection,
    author: input.headerFooterAuthor,
    onPress: isActive
      ? () => {
          // T7: the region the 3D view shows follows the last click on the sheet.
          const at = pointer.current
          if (at) noteTakeoff3dSheetClick(presentation.id, at.pageId, at.point)
        }
      : undefined,
    onPointer: isActive
      ? (at) => {
          pointer.current = at && {
            ...at,
            presentationId: presentation.id,
          }
          if (at) lastHover.current = { pageId: at.pageId, point: at.point }
          // The status bar's scale under the cursor: state only when its text changes.
          const text = at ? statusScaleText(view, at) : null
          cursorScale.set(at && text ? { pageId: at.pageId, point: at.point, text } : null)
        }
      : undefined,
  } satisfies Partial<PdfPaneProps>
}
