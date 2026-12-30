/**
 * What the PDF app lends the takeoff workbook while it is mounted: the markup writes, over its
 * session and sheet stores, with the role gate (WB11), which background files do not have. And a
 * word when the open takeoff moves (a markup drawn, one changed), so the workbook reads again.
 */
import { useEffect, useRef } from 'react'
import { cloudViewOnlyReason } from '../../ui/cloud-document'
import { createProjectTakeoffWrites } from '../../persistence/project-takeoff-writes'
import { sharedSetEditor } from '../../persistence/set-editor'
import { lockPresence } from '../../persistence/tab-presence'
import type { CloudDocumentStatus, LibraryStore } from '../../platform/platform'
import { lendTakeoffMarkupWrites, notifyTakeoffChanged } from '../../takeoff/markup-writes-slot'
import type { PdfSession } from '../session/pdf-session'
import { estimateLinkSource } from '../../shell/estimate-link'
import {
  createWorkbookFamilyMoves,
  createWorkbookMoves,
  createWorkbookSizes,
} from '../takeoff/workbook-family-moves'
import { createWorkbookRowsEditor } from '../takeoff/workbook-rows-editor'
import { createWorkbookMarkupWrites } from '../takeoff/workbook-writes'
import type { SheetStores } from './use-sheet-stores'

/** Lends the writes; hook it once, in the PDF app. */
export function useTakeoffMarkupLend(input: {
  session: PdfSession | null
  sheetStores: SheetStores
  library: Pick<LibraryStore, 'listLibrary' | 'readProject' | 'saveProject'>
  cloudStatus: ((id: string) => CloudDocumentStatus | null) | undefined
  shownProjectId: string | null
}) {
  const { session, sheetStores, library, shownProjectId } = input
  const latest = useRef(input)
  latest.current = input
  // The project sessions the workbook opened with no Sheets tab, held while it may write and undo.
  const holds = useRef(
    new Map<string, NonNullable<ReturnType<SheetStores['projectTabs']['hold']>>>(),
  )
  useEffect(() => {
    if (!session) return
    const presence = lockPresence()
    const openProject = async (projectId: string) => {
      let held = holds.current.get(projectId)
      if (!held || held.session.failed()) {
        const made = sheetStores.projectTabs.hold(projectId)
        if (!made) return null
        void held?.release()
        holds.current.set(projectId, made)
        held = made
      }
      await held.session.ready
      return held.session.store()
    }
    const writes = createWorkbookMarkupWrites({
      openFile: (id) => session.get(id),
      openInBackground: (id) => session.open(id, { background: true }),
      openElsewhere: async (id) => !!(await presence?.openElsewhere('pdf', id)),
      hasLibraryCopy: async (id) =>
        (await library.listLibrary()).some((entry) => entry.id === id && !entry.trashed),
      fileStore: (id) => sheetStores.storeFor(id),
      projectStore: (projectId) => sheetStores.projectTabs.sessionOf(projectId)?.store() ?? null,
      openProject,
      saveFile: (id) => sheetStores.saveNow(id),
    })
    const editor = sharedSetEditor(library)
    const moves = createWorkbookFamilyMoves({ editor, files: writes })
    const across = createWorkbookMoves({
      editor,
      files: writes,
      moveHandRows: createProjectTakeoffWrites(editor).moveHandRows,
      effects: async (request) => {
        const link = await estimateLinkSource()
        return link?.takeoffMoveEffects ? link.takeoffMoveEffects(request) : []
      },
    })
    return lendTakeoffMarkupWrites({
      writes,
      RowsEditor: createWorkbookRowsEditor({
        steps: writes,
        fileStore: (id) => sheetStores.storeFor(id),
        projectStore: (projectId) => sheetStores.projectTabs.sessionOf(projectId)?.store() ?? null,
        openProject,
      }),
      moveToFamily: moves,
      moveEffects: across.moveEffects,
      moveAcross: across.moveAcross,
      setSizes: createWorkbookSizes({ editor, files: writes }),
      editRefusal(projectId, documentId) {
        const status = latest.current.cloudStatus
        const reason =
          cloudViewOnlyReason(status?.(projectId) ?? null) ??
          (documentId ? cloudViewOnlyReason(status?.(documentId) ?? null) : null)
        return reason ? { code: 'role', message: reason } : null
      },
      // WB11: a Reviewer signs off and reads no number changed; a Viewer reads.
      signOffRefusal(projectId, part) {
        const status = latest.current.cloudStatus?.(projectId) ?? null
        const reason = cloudViewOnlyReason(status, part === 'review')
        return reason ? { code: 'role', message: reason } : null
      },
    })
  }, [session, sheetStores, library])
  // Let go of what the workbook held: another project's once the app shows another, every one
  // when the app goes. A held session flushes as it closes (it stays open while a tab has it).
  useEffect(() => {
    const held = holds.current
    for (const [projectId, hold] of held)
      if (projectId !== shownProjectId) {
        held.delete(projectId)
        void hold.release()
      }
  }, [shownProjectId])
  useEffect(() => {
    const held = holds.current
    return () => {
      for (const hold of held.values()) void hold.release()
      held.clear()
    }
  }, [])
  // Every draw: the shown project's store and the session's own moves.
  const projectRevision = shownProjectId
    ? sheetStores.projectTabs.sessionOf(shownProjectId)?.store()?.query.revision
    : undefined
  const seen = useRef(projectRevision)
  useEffect(() => {
    if (seen.current === projectRevision) return
    seen.current = projectRevision
    notifyTakeoffChanged()
  }, [projectRevision])
}
