/**
 * STB-4, moved from `pdf-app.tsx`: each further Sheets tab is named after its sheet in view (its
 * page → the register's sheet); `sheets-tab-names.ts` keeps them for the shell frame, the project
 * tab bar and this app's tab strip (`tabName`). Cheap and unconditional: the shell's listeners hear
 * only a change.
 */
import { useEffect } from 'react'
import { reportSheetsTabSheets, type SheetsTabSheet } from '../../../shell/sheets-tab-names'
import type { PdfWorkspace } from '../../workspace/state'
import { issuedSetOf } from '../issued-set'
import type { SheetStores } from '../use-sheet-stores'

export interface SheetsTabNamesInput {
  workspace: PdfWorkspace
  sheetStores: Pick<SheetStores, 'projectTabs' | 'projectTab'>
  /** The sheet a further Sheets tab names itself after (the root's `furtherSheetsTabSheet`). */
  furtherSheetsTabSheet(
    documentId: string,
    pageId: string | null | undefined,
  ): SheetsTabSheet | null
}

export function useSheetsTabNames({
  workspace,
  sheetStores,
  furtherSheetsTabSheet,
}: SheetsTabNamesInput): void {
  // Deps kept as in pdf-app.tsx (none: runs after every render)
  useEffect(() => {
    const sheets = new Map<string, SheetsTabSheet>()
    for (const presentation of Object.values(workspace?.presentations ?? {})) {
      if (presentation.target.kind !== 'document') continue
      const id = presentation.target.documentId
      const sheet = furtherSheetsTabSheet(id, presentation.pageId)
      // Two tabs of one id: the active one's sheet.
      if (sheet && (!sheets.has(id) || presentation.id === workspace?.activePresentationId))
        sheets.set(id, sheet)
    }
    // A Sheets tab showing the set as issued adds the issue to its name.
    const asIssued = new Map<string, string>()
    for (const id of sheetStores.projectTabs.openIds()) {
      const issue = issuedSetOf(sheetStores.projectTab(id))
      if (issue) asIssued.set(id, issue.name)
    }
    reportSheetsTabSheets(sheets, asIssued)
  })
  useEffect(() => () => reportSheetsTabSheets(new Map()), [])
}
