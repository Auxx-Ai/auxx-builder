/**
 * The app bar title's file status. First of all a failed or paused save: no banner, its menu holds
 * the ways out. Then, while the PDF is also open in another tab or read-only here, that status and
 * its menu. Then a cloud document's status (on desktop too; its file, if any, in the tooltip), the
 * document's file, or the local document's menu; each is a menu of where the document lives.
 */
import type { ComponentProps, ReactElement } from 'react'
import { CloudStatusText, type useCloudDocument } from '../../../ui/cloud-document'
import { DocumentFileStatusText, type useDocumentFile } from '../../../ui/document-file'
import {
  type CloudPausedActions,
  CloudDocumentStatusMenu,
  LocalDocumentStatusMenu,
} from '../../../ui/document-location-status'
import type { PdfSaveStatus, PdfSession } from '../../session/pdf-session'
import {
  PdfOpenElsewhereStatus,
  PdfReadOnlyStatus,
  PdfSaveProblemStatus,
  failedOrPausedStatus,
  pdfOpenElsewhere,
  pdfReadOnlyHere,
} from '../pdf-tab-conflict'

export type PdfFileStatusKind =
  | 'save-problem'
  | 'open-elsewhere'
  | 'read-only'
  | 'cloud'
  | 'file'
  | 'local'

/** Which status the app bar shows, in the order above; null: none. */
export function pdfFileStatusKind(input: {
  active: boolean
  session: PdfSession | null | undefined
  activeId: string | null | undefined
  status: PdfSaveStatus | null | undefined
  viewOnly: string | null
  cloudPaused: boolean
  cloud: boolean
  file: boolean
  canMoveToOrganization: boolean
}): PdfFileStatusKind | null {
  const { active, session, activeId, status, viewOnly, cloudPaused } = input
  if (!active) return null
  if (session && activeId) {
    if (status && failedOrPausedStatus(status, viewOnly, cloudPaused)) return 'save-problem'
    if (pdfOpenElsewhere(session, activeId, status ?? undefined, viewOnly, cloudPaused))
      return 'open-elsewhere'
    if (pdfReadOnlyHere(status ?? undefined, viewOnly, cloudPaused)) return 'read-only'
  }
  if (input.cloud) return 'cloud'
  if (input.file) return 'file'
  if (input.canMoveToOrganization) return 'local'
  return null
}

/** `pdfFileStatus`'s inputs, the root's names. */
export interface PdfFileStatusProps {
  /** The active tab's open PDF (`session.get(activeId)`). */
  active: ReturnType<PdfSession['get']>
  session: PdfSession | null | undefined
  activeId: string | null | undefined
  status: PdfSaveStatus | null | undefined
  viewOnly: string | null
  cloudPaused: boolean
  cloudPausedActions: CloudPausedActions
  cloudDocument: ReturnType<typeof useCloudDocument>
  documentFile: ReturnType<typeof useDocumentFile>
  canMoveToOrganization: boolean
  confirm: ComponentProps<typeof PdfSaveProblemStatus>['confirm']
  reloadSavedVersion: () => Promise<unknown>
  downloadLocalVersion: () => Promise<unknown>
  showLibraryDocument: (id: string) => void
  releaseTiles: (id: string) => void
  operations: { closeDocument(id: string): unknown }
  setMoveToOrganizationOpen: (open: boolean) => void
}

/**
 * A plain builder, called rather than rendered: the crumb shows the save state when the slot is
 * `undefined` (`title.fileStatus ?? …`), so no status must be `undefined`, not an element.
 */
export function pdfFileStatus(props: PdfFileStatusProps): ReactElement | undefined {
  const { active, session, activeId, status, viewOnly, cloudPaused, cloudDocument, documentFile } =
    props
  const kind = pdfFileStatusKind({
    active: !!active,
    session,
    activeId,
    status,
    viewOnly,
    cloudPaused,
    cloud: !!cloudDocument,
    file: !!documentFile,
    canMoveToOrganization: props.canMoveToOrganization,
  })
  if (kind === 'save-problem' && session && activeId && status?.message)
    return (
      <PdfSaveProblemStatus
        session={session}
        documentId={activeId}
        status={status as PdfSaveStatus & { message: string }}
        confirm={props.confirm}
        reload={() => void props.reloadSavedVersion()}
        download={() => void props.downloadLocalVersion()}
        showCopy={props.showLibraryDocument}
        closeOriginal={(id) => {
          props.releaseTiles(id)
          void session.close(id, true).then(() => props.operations.closeDocument(id))
        }}
      />
    )
  if (kind === 'open-elsewhere' && session && activeId)
    return <PdfOpenElsewhereStatus session={session} documentId={activeId} />
  if (kind === 'read-only' && session && activeId)
    return <PdfReadOnlyStatus session={session} documentId={activeId} />
  if (kind === 'cloud' && active && cloudDocument)
    return (
      <CloudDocumentStatusMenu
        cloud={cloudDocument}
        name={active.document.name}
        paused={cloudPaused ? props.cloudPausedActions : undefined}
        status={
          <CloudStatusText
            cloud={cloudDocument}
            saveState={status?.state}
            file={documentFile?.status}
          />
        }
      />
    )
  if (kind === 'file' && documentFile)
    return <DocumentFileStatusText file={documentFile} saveState={status?.state} />
  if (kind === 'local')
    return (
      <LocalDocumentStatusMenu
        saveState={status?.state}
        onMove={() => props.setMoveToOrganizationOpen(true)}
      />
    )
  return undefined
}
