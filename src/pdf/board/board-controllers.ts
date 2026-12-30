/**
 * The canvases of a PDF app's open board tabs, by presentation id: the app's toolbar, View menu and
 * status bar zoom the active board through its tab's canvas, and its keys run the board's commands
 * (`BoardViewController.command`). One registry per app (`useBoardWiring` makes it); each board
 * pane registers its canvas while mounted.
 */
import type { BoardPdfToolId } from './board-pdf-tool-ids'
import type { BoardViewController } from './board-view'

/**
 * What the PDF app's keys run on the active board (`src/pdf/app/board-actions.ts`): the tools
 * (Select, the PDF markup tools of `BOARD_PDF_TOOLS` as `tool-<id>`, Connector, Perimeter strip),
 * the selection's commands (Edit sketch, References, Arrange references, Lock, Unlock, Delete) and
 * Select all.
 */
export type BoardKeyCommand =
  | 'tool-select'
  | `tool-${BoardPdfToolId}`
  | 'tool-connector'
  | 'tool-strip'
  | 'edit-sketch'
  | 'references'
  | 'arrange'
  | 'lock'
  | 'unlock'
  | 'delete'
  | 'select-all'

export interface BoardControllers {
  /** Registers the canvas of tab `presentationId`; the returned function removes it. */
  register(presentationId: string, controller: BoardViewController): () => void
  get(presentationId: string): BoardViewController | undefined
}

export function createBoardControllers(): BoardControllers {
  const controllers = new Map<string, BoardViewController>()
  return {
    register(presentationId, controller) {
      controllers.set(presentationId, controller)
      return () => {
        if (controllers.get(presentationId) === controller) controllers.delete(presentationId)
      }
    },
    get: (presentationId) => controllers.get(presentationId),
  }
}
