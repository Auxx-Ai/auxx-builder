/**
 * File, history, find, the set and the board. Contributed to the PDF action runtime
 * (`./contributions.ts`), moved from `pdf-app.tsx`'s `actionRuntime` literal as it was.
 */
import { openProjectSheets } from '../../../../../shell/project-sheets-route'
import { exportProjectArchive, importProjectArchive } from '../../../../project/mode-ui'
import { toolHistoryEvent } from '../../../../tools/host'
import { stepPdfFind } from '../../../search-mode'
import type { PdfActionRuntimeDeps } from './action-deps'
import { contributeActions, type PdfActionContribution } from './contributions'

export function pdfFileActions(deps: PdfActionRuntimeDeps): PdfActionContribution[] {
  const {
    documentFiles,
    setLibraryOpen,
    sheetStores,
    setAddToProjectOpen,
    activeId,
    activeBoardId,
    documentFile,
    recentDocuments,
    setMoveToOrganizationOpen,
    runFileCommand,
    toolHost,
    toolSteps,
    sessionHistory,
    sketchHistory,
    openFind,
    activeProjectTab,
    appSet,
    boards,
    activeBoard,
  } = deps
  return [
    contributeActions('file', {
      run: runFileCommand,
      library: () => setLibraryOpen(true),
      moveToOrganization: () => setMoveToOrganizationOpen(true),
      openRecent: (slot) => recentDocuments[slot]?.open(),
      project: {
        addToProject: () => setAddToProjectOpen(true),
        exportArchive: () => {
          const tab = activeProjectTab
          if (!tab) return
          void exportProjectArchive({
            documentFiles,
            projectId: tab.projectId,
            flush: () => tab.flushNow(),
          })
        },
        importArchive: () =>
          void importProjectArchive({
            documentFiles,
            onImported: (projectId) => void openProjectSheets({ projectId }),
          }),
      },
      documentFile: documentFile
        ? {
            open: () => void documentFile.host.openDialog(),
            save: () => void documentFile.host.save(),
            saveAs: () => void documentFile.host.saveAs(),
            reveal: () => void documentFile.host.reveal(),
          }
        : undefined,
    }),
    // Undo and Redo of the keys, the toolbar and the menu: a sketch session's own, else the
    // running tool's step while it takes one (`toolHistoryEvent`), else the document's.
    contributeActions('history', {
      undo: () => {
        if (sessionHistory) return sketchHistory('undo')
        const step = toolHistoryEvent('undo', toolSteps)
        if (step) return toolHost.send(step)
        // A board tab's edits are the board's.
        if (activeBoardId) return void boards.undo()
        // The running tool hears what the undo did: a Count may reopen its last run (B17).
        if (!activeId) return
        const undo = () => sheetStores.undo(activeId)
        if (toolHost.undoDocument) toolHost.undoDocument(undo)
        else undo()
      },
      redo: () => {
        if (sessionHistory) return sketchHistory('redo')
        const step = toolHistoryEvent('redo', toolSteps)
        if (step) return toolHost.send(step)
        if (activeBoardId) return void boards.redo()
        if (activeId) sheetStores.redo(activeId)
      },
    }),
    contributeActions('find', {
      open: openFind,
      step: (step) => {
        stepPdfFind(step)
      },
    }),
    contributeActions('set', appSet.runtime),
    contributeActions('board', { command: (id) => activeBoard()?.command?.(id) ?? false }),
  ]
}
