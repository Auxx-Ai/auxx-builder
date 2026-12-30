/**
 * The issued set's followed Sheets tab and the Sheets tab names, in the root's order:
 * - IS-2: the followers keep the last active Sheets tab showing the current set;
 * - STB-4: each further Sheets tab is named after its sheet in view (its page → the register's
 *   sheet); `sheets-tab-names.ts` keeps them for the shell frame, the project tab bar and this
 *   app's tab strip (`tabName`), and reads the project's last active tab for the agent's opener.
 *   Cheap and unconditional: the shell's listeners hear only a change. The last active tab is
 *   registered once for requests and the agent (`useProjectSheetsRequests`).
 */
import { useCurrentSetDocument } from '../../../issued-set'
import { useSheetsTabNames } from '../../../app-effects/use-sheets-tab-names'
import type { SheetStores } from '../../../use-sheet-stores'
import type { PdfWorkspace } from '../../../../workspace/state'
import { furtherSheetsTabSheetOf } from './project-set'

export interface ProjectSheetsTabsInput {
  activeId: string | null
  workspace: PdfWorkspace
  sheetStores: SheetStores
}

export function useProjectSheetsTabs({ activeId, workspace, sheetStores }: ProjectSheetsTabsInput) {
  const followedDocumentId = useCurrentSetDocument(
    activeId,
    (id) => sheetStores.projectTab(id),
    (id) => sheetStores.projectTabs.openIds().includes(id),
  )
  const furtherSheetsTabSheet = (documentId: string, pageId: string | null | undefined) =>
    furtherSheetsTabSheetOf(sheetStores, documentId, pageId)
  useSheetsTabNames({ workspace, sheetStores, furtherSheetsTabSheet })
  return { followedDocumentId, furtherSheetsTabSheet }
}
