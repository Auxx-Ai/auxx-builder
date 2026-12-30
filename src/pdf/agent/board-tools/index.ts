/**
 * Detail board tools: an agent lists, reads and builds detail boards as the board tab does.
 * `list_boards`, `get_board`, `create_board`, `add_clip`, `collect_references` (a read of a clip's
 * live references), `place_reference`, `edit_clip_outline`, `connect`, `add_strip`, `arrange`,
 * `export_board` and `undo { scope: "board" }`. `documentKind: 'any'` and registered app-wide with
 * the set tools (`../read-entry.ts`), so they work whether a design, a PDF or a board is on screen.
 *
 * Which board: `boardId`, else the board of the PDF app's active tab. Boards are not headless
 * documents: every edit goes through the board's shared store (`openBoardStore`, the tab's own when
 * a tab shows it) as one undo step, the board is opened as a tab behind the active one when the PDF
 * app is shown (as an agent's open of a PDF is), and the store is held a while after the edit so
 * Undo in the tab (or `undo { scope: "board" }`) steps it back.
 *
 * Units: board positions are board millimetres (paper at 1:1, Y up, as the canvas); regions and
 * anchors on a clip's page are PDF points from the lower left of the unrotated page, as every PDF
 * tool gives them.
 */
import type { AnyAgentTool } from '../../../agent/core/types'
import { arrange } from './arrange'
import { addClip, collectTool, editClipOutlineTool, placeReference } from './clips'
import { addStrip, connect } from './connect'
import { createBoard } from './create'
import { exportTool, undoBoardEdit } from './export'
import type { BoardToolDeps } from './io'
import { getBoard, listBoards } from './read'

export {
  BOARD_AGENT,
  type BoardPageViews,
  type BoardToolDeps,
  type BoardToolLibrary,
  releaseBoardAgentHolds,
} from './io'

/** The board tools over `deps`. */
export function createBoardTools(deps: BoardToolDeps): AnyAgentTool[] {
  return [
    listBoards(deps),
    getBoard(deps),
    createBoard(deps),
    addClip(deps),
    collectTool(deps),
    placeReference(deps),
    editClipOutlineTool(deps),
    connect(deps),
    addStrip(deps),
    arrange(deps),
    exportTool(deps),
    undoBoardEdit(deps),
  ]
}
