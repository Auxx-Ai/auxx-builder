/**
 * The keys of a detail board's tools in the PDF app's key engine (`usePdfKeys`):
 *
 * - The board's own actions, live only while a board tab is active (`pdfKeyLive`): Connector `BC`,
 *   Perimeter strip `BS`, Collect references `BR` and Arrange references `BA`, B for board, as no
 *   PDF chord starts with B but Batch Link's `BL`.
 * - The PDF app's actions whose kind the board offers keep their keys there and run the board's
 *   command instead (`boardKeyRoute`, read before the action's own `run`): Select `V`; the markup
 *   tools a board runs (`BOARD_PDF_TOOLS`: Text box `W`/`TX`, Callout `Q`/`TC`, Note `TN`, Cloud
 *   `C`/`MC`, Rectangle `R`/`MR`, Ellipse `E`/`ME`, Line `L`/`ML`, Arrow `A`/`MA`, Polyline
 *   `N`/`MN`, Polygon `MG`, Pen `MF`) start the PDF tool on the board; Edit sketch `ED` edits a
 *   clip (once `DB-9b` registers it); Lock and Unlock; Delete and Select all (⌘/Ctrl A, `SA`) act
 *   on the board's selection.
 *
 * Escape, the canvas's own Delete and ⌘/Ctrl A and the arrow-key nudge are the canvas's
 * (`board-view.tsx`).
 */
import type { BoardKeyCommand } from '../board/board-controllers'
import { BOARD_PDF_TOOL_IDS } from '../board/board-pdf-tool-ids'
import type { PdfActionDefinition, PdfActionState } from './actions'

/** What the board actions run (`PdfActionRuntime.board`): the active board's command. */
export interface PdfBoardRuntime {
  /** False when it does not apply on the board now. */
  command(id: BoardKeyCommand): boolean
}

const NO_BOARD = 'Open a detail board first'
const noBoard = (state: PdfActionState) => !state.boardActive
const noBoardReason = (state: PdfActionState) => (state.boardActive ? null : NO_BOARD)
const COMMAND = ['menu'] as const

const boardAction = (
  id: string,
  label: string,
  chord: string,
  text: string,
  icon: PdfActionDefinition['icon'],
  command: BoardKeyCommand,
): PdfActionDefinition => ({
  id,
  menu: 'Tools',
  label,
  bindings: [{ chord }],
  help: { text },
  icon,
  surfaces: COMMAND,
  visible: (s) => !!s.boardActive,
  disabled: noBoard,
  disabledReason: noBoardReason,
  run: (rt) => void rt.board?.command(command),
})

/** The board's own actions (spread into `PDF_ACTION_DEFINITIONS`). */
export const PDF_BOARD_ACTIONS: readonly PdfActionDefinition[] = [
  boardAction(
    'board-connector',
    'Connector',
    'bc',
    'On a board: draw a connector from a callout, point or edge of a clip to another clip',
    'polyline',
    'tool-connector',
  ),
  boardAction(
    'board-perimeter-strip',
    'Perimeter strip',
    'bs',
    'On a board: pick a chain of edges on a plan clip and unroll it into a band',
    'board-strip',
    'tool-strip',
  ),
  boardAction(
    'board-references',
    'References',
    'br',
    'On a board: show or hide the References panel, the views the selected clip’s callouts name',
    'references',
    'references',
  ),
  boardAction(
    'board-arrange-references',
    'Arrange references',
    'ba',
    'On a board: place the selected clip’s references not placed around it',
    'layout-four',
    'arrange',
  ),
]

/** The ids of `PDF_BOARD_ACTIONS`: live only while a board tab is active. */
export const PDF_BOARD_ACTION_IDS: ReadonlySet<string> = new Set(
  PDF_BOARD_ACTIONS.map((action) => action.id),
)

/** The PDF actions whose keys run a board command while a board tab is active. */
export const PDF_BOARD_KEY_ROUTES: Readonly<Record<string, BoardKeyCommand>> = {
  select: 'tool-select',
  ...Object.fromEntries(BOARD_PDF_TOOL_IDS.map((id) => [id, `tool-${id}` as const])),
  'edit-sketch': 'edit-sketch',
  'lock-markups': 'lock',
  'unlock-markups': 'unlock',
  delete: 'delete',
  'select-all': 'select-all',
}

/**
 * The board command a key of action `id` runs on the active board, or null (not a board tab, or
 * an action the board does not take: it runs as on a PDF tab).
 */
export function boardKeyRoute(
  state: Pick<PdfActionState, 'boardActive'>,
  id: string,
): BoardKeyCommand | null {
  return state.boardActive ? (PDF_BOARD_KEY_ROUTES[id] ?? null) : null
}
