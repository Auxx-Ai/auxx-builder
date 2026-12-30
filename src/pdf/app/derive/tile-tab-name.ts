/**
 * A PDF workspace tab's name (out of `pdf-app.tsx`'s `WorkspaceLayout` `tabName`). A tile's tab is
 * named for the tile alone; a PDF's tab after the PDF shown; a further Sheets tab after its sheet
 * in view, with the issue it shows as issued.
 */
import {
  type SheetsTabSheet,
  sheetsTabIssueSuffix,
  sheetTabName,
} from '../../../shell/sheets-tab-names'
import type { WorkspacePresentation } from '../../../shell/workspace/contracts'
import type { TakeoffTileTarget } from '../../../takeoff/contract/tile'

export interface TileTabNameInput {
  /** The takeoff workbook tile's name (`takeoffTile.tabName`). */
  takeoffTabName: (target: TakeoffTileTarget) => string
  /** A board's name (`boards.boardName`). */
  boardName: (documentId: string) => string | null | undefined
  /** The page a presentation shows (`workspace.presentations[id]?.pageId`). */
  presentationPageId: (presentationId: string) => string | null | undefined
  /** The sheet in view of a further Sheets tab, else null (`furtherSheetsTabSheet`). */
  furtherSheetsTabSheet: (
    documentId: string,
    pageId: string | null | undefined,
  ) => SheetsTabSheet | null
  /** A document's name (`sheetStores.viewOf(id)?.name`). */
  documentName: (documentId: string) => string | undefined
  /** The documents that failed to open, by id (`failed`). */
  failed: Readonly<Record<string, string>>
}

export function tileTabName(presentation: WorkspacePresentation, input: TileTabNameInput): string {
  if (presentation.target.kind === 'takeoff-workbook')
    return input.takeoffTabName(presentation.target)
  const list = presentation.target.kind === 'markups-list'
  const summary = presentation.target.kind === 'takeoff-summary'
  const index = presentation.target.kind === 'drawing-index'
  const cost = presentation.target.kind === 'estimate-cost'
  const activity = presentation.target.kind === 'agent-activity'
  if (activity) return 'Agent activity'
  const guide = presentation.target.kind === 'takeoff-guide'
  if (presentation.target.kind === 'takeoff-3d') return '3D'
  // A tile's tab is named for the tile alone; it follows the PDF shown, named on its own tab.
  if (list) return 'Markups List'
  if (summary) return 'Summary'
  if (index) return 'Drawing index'
  if (cost) return 'Cost'
  if (guide) return 'Guide'
  if (presentation.target.kind === 'board')
    return input.boardName(presentation.target.documentId) ?? 'Board'
  if (presentation.target.kind === 'issue-impact') return 'What changed'
  if (presentation.target.kind === 'project-changes') return 'Changes'
  const id = presentation.target.kind === 'document' ? presentation.target.documentId : ''
  // A further Sheets tab is named after its sheet in view.
  const sheet = input.furtherSheetsTabSheet(id, input.presentationPageId(presentation.id))
  if (sheet) return sheetTabName(sheet) + sheetsTabIssueSuffix(id)
  const viewName = input.documentName(id)
  return viewName
    ? viewName + sheetsTabIssueSuffix(id)
    : input.failed[id]
      ? 'Unavailable PDF'
      : 'PDF'
}
