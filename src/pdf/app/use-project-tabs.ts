/**
 * What the PDF app makes project tabs with (`PS-7` wiring): the library, the platform's sheet
 * storage, the session's reader opener, the intake index queue, the after-work queued on open with
 * the resume of an intake cut off, and the autosave delay; null while there is no session (a
 * project tab then shows why). Also the live transport of a cloud project (`liveProject`), the
 * notices a tab gives (a toast), and the neighbour work of its register steps (issue order D4).
 */
import { useMemo } from 'react'
import { openPdf } from '../../integrations/pdf'
import { featureFlag } from '../../config/feature-flags'
import { takeOverDocument } from '../../persistence/document-handover'
import { AUTOSAVE_DELAY_UNDER_TEST_MS } from '../../persistence/save-status'
import { lockPresence } from '../../persistence/tab-presence'
import type { Platform } from '../../platform/platform'
import { projectIntake } from '../../platform/project-intake'
import { resumeProjectIntakes } from '../../ui/project-intake/intake-ui'
import { toast } from '../../ui/components/sonner'
import { queueIntakeAfterWork } from '../intake/after-work'
import { projectSheetIndexQueue } from '../intake/index-queue'
import { createDefaultIntakeOcrDeps } from '../ocr/intake-adapter'
import { browserDrawingIndexStore } from '../../persistence/drawing-index-store'
import { configureDrawingIndex, drawingIndexStore } from '../drawing-index/cache'
import { watchRevisionAlignment } from '../revisions/alignment-row'
import { revisionAlignmentQueue } from '../revisions/runner'
import type { PdfSession } from '../session/pdf-session'
import { sharedSetEditor } from '../project/set-editor'
import { queueNeighbourWork, registerStepChanges } from '../revisions/job'
import type { ProjectFlushResult } from '../store/project-types'
import { trackBackgroundIndexQueue } from './background-status'
import type { ProjectLiveTransport } from './project-tab-live'
import type { ProjectTabsInput } from './use-sheet-stores'

/** A project tab's message while project sheets cannot open. */
export const PROJECT_SHEETS_OFF_MESSAGE = 'Project sheets are not available here yet.'

/** The message of a flush that met conflicts or failed; null when it went through. */
export function projectFlushMessage(result: ProjectFlushResult): string | null {
  if (result.error) return `The project's sheets could not be saved: ${result.error}`
  if (result.setup === 'conflict')
    return 'Another tab changed this project’s setup. Choose whose setup to keep.'
  if (result.conflicts.length)
    return result.conflicts.length === 1
      ? `Sheet ${result.conflicts[0].number} was changed by someone else or in another tab: your changes to it are not saved yet.`
      : `${result.conflicts.length} sheets were changed by someone else or in another tab: your changes to them are not saved yet.`
  return null
}

/**
 * The live transport of cloud projects: the project's room is its cloud document's
 * (`CloudDocuments.status`), joined by the session cookie while signed in. Null without the
 * `liveProject` flag, without cloud, or where the session is a bearer token (the desktop: a live
 * ticket, `room-ticket?purpose=live`, has no client call yet).
 */
export function cloudProjectLiveTransport(
  platform: Pick<Platform, 'cloud' | 'cloudDocuments'>,
): ProjectLiveTransport | null {
  const cloud = platform.cloud
  const live = cloud?.liveProject
  if (!featureFlag('liveProject') || !cloud || cloud.bearer || !live) return null
  return {
    documentIdOf(projectId) {
      if (cloud.session.getState().status !== 'signed-in') return null
      return platform.cloudDocuments?.status(projectId)?.documentId ?? null
    },
    connect: (documentId, endpoint) => live.connect(documentId, endpoint),
  }
}

export function useProjectTabsInput(
  session: PdfSession | null,
  platform: Pick<Platform, 'library' | 'projectSheets' | 'cloud' | 'cloudDocuments'>,
  onFlushed: (result: ProjectFlushResult) => void,
): ProjectTabsInput {
  const { library, projectSheets } = platform
  return useMemo(
    () => {
      if (!session) return null
      const live = cloudProjectLiveTransport(platform)
      const indexQueue = projectSheetIndexQueue({
        storage: projectSheets,
        openReader: (bytes) => openPdf(bytes),
        ocr: createDefaultIntakeOcrDeps(),
      })
      // The bar's background line counts the queue's runs.
      trackBackgroundIndexQueue(indexQueue)
      const editor = sharedSetEditor(library)
      return {
        library,
        storage: projectSheets,
        openReader: (bytes, context) => session.openBytesReader(bytes, context),
        indexQueue,
        // The index passes and alignments the saved project still owes, queued on open; the
        // alignments show their row, as after an intake.
        afterWork: (project, signal) => {
          watchRevisionAlignment()
          // The index entries are read from the derived store, as intake's runner configures it
          // (the PDF app's readers may not have yet on a reload).
          if (!drawingIndexStore()) configureDrawingIndex(browserDrawingIndexStore())
          void queueIntakeAfterWork(
            {
              indexStore: drawingIndexStore(),
              indexQueue,
              alignmentQueue: revisionAlignmentQueue({
                projectSheets,
                readProject: (id) => editor.read(id),
                editProject: (id, label, change) => editor.edit(id, label, change),
              }),
              missingFiles: (sha256s) =>
                projectSheets.missingSheetFiles(project.documentId, sha256s),
              ...(projectSheets.readBackDrawingIndexes && {
                readBackIndexes: (wanted: () => Promise<readonly string[]>) =>
                  projectSheets.readBackDrawingIndexes!(project.documentId, wanted),
              }),
              signal,
            },
            project,
          ).catch(() => undefined)
          // A drop cut off on this device continues, with its rows.
          const load = projectIntake()
          if (load) void resumeProjectIntakes(project.documentId, load)
        },
        ...(globalThis.navigator?.webdriver ? { delayMs: AUTOSAVE_DELAY_UNDER_TEST_MS } : {}),
        onFlushed,
        onNotice: (message: string) => toast.info(message),
        // Rename goes through the project's history (and the Set panel showing it).
        editProject: (id, label, change) => editor.edit(id, label, change),
        // OP4: the project's sheets are this window's; the in-app runner gives them up first.
        presence: lockPresence(),
        takeOver: (id) => takeOverDocument('project-sheets', id),
        // Issue order D4: a register step's sheets are re-aligned in the background.
        onRegisterStep: (projectId, change) => {
          queueNeighbourWork(
            revisionAlignmentQueue({
              projectSheets,
              readProject: (id) => editor.read(id),
              editProject: (id, label, edit) => editor.edit(id, label, edit),
            }),
            projectId,
            registerStepChanges(change),
          )
        },
        // SC15: a local project is editable; a cloud one by the person's role on it.
        canEditProject: async (id) => {
          const { cloudDocuments } = platform
          if (!cloudDocuments?.status(id) || !cloudDocuments.projectTeam) return true
          return (await cloudDocuments.projectTeam(id))?.canEdit ?? true
        },
        ...(live ? { live } : {}),
      }
    },
    // `onFlushed` is read through the app's latest render (a toast), not a reason to remake tabs;
    // the platform's cloud is fixed for the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session, library, projectSheets],
  )
}
