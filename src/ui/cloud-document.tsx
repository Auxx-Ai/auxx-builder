/**
 * A cloud document in the apps: the hook that tells the sync step which working copy is shown (so a
 * conflict, a viewer's copy or a removed membership pauses its saving as another tab's save does),
 * and the app bar's one status for it in place of the save status ("Saved", "Saving…", "Offline",
 * "Cloud conflict", "View only", with a cloud icon). While a design or PDF that is a cloud document
 * is shown, the page is in its `DocumentRoom` (`Cloud.rooms`). Everything here renders nothing and
 * registers nothing without `Platform.cloudDocuments` (the web app with a cloud; never the Shopify
 * embed or desktop until CL-4), and for a local document.
 */
import { Cloud, CloudOff } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type {
  CloudDocuments,
  CloudDocumentStatus,
  CloudOpenDocument,
  CloudRoomTarget,
  CloudSyncState,
} from '../platform/platform'
import type { DocumentFileStatus, Platform } from '../platform/platform'
import {
  useCloudDocumentsHost,
  useDocumentFiles,
  usePlatformCloud,
  usePlatformLibrary,
} from '../platform/platform-context'
import { fileStatusText } from './document-file'
import { useAppShown } from '../shell/app-visibility'
import { publishWindowDocuments } from '../app-windows/window-documents'

const noSubscription = () => () => {}

/** Who is signed in, as a cloud document's rules know them. */
export interface CloudPerson {
  userId: string
  name: string
  role: NonNullable<CloudDocumentStatus['role']>
  orgId: string
  /** The cloud document's id. */
  documentId: string
}

/**
 * The person on working copy `id` (ED8): null for a local document, or with nobody signed in, where
 * a book with editors can only take requests.
 */
export function cloudPerson(
  cloud: Platform['cloud'],
  documents: Pick<CloudDocuments, 'status'> | undefined,
  id: string,
): CloudPerson | null {
  const status = documents?.status(id)
  const session = cloud?.session.getState()
  if (!status?.role || session?.status !== 'signed-in') return null
  const { user } = session.me
  return {
    userId: user.id,
    name: user.name || user.email,
    role: status.role,
    orgId: status.orgId,
    documentId: status.documentId,
  }
}

/** `cloudPerson` for a component. */
export function useCloudBookPerson(id: string): CloudPerson | null {
  const cloud = usePlatformCloud()
  const documents = useCloudDocumentsHost()
  const read = useCallback(() => cloudPerson(cloud, documents, id), [cloud, documents, id])
  const subscribe = useCallback(
    (listener: () => void) => (documents ? documents.subscribe(listener) : noSubscription()),
    [documents],
  )
  const key = useSyncExternalStore(subscribe, () => JSON.stringify(read()))
  return useMemo(() => JSON.parse(key) as CloudPerson | null, [key])
}

/**
 * The workspaces whose cloud documents the shown app has on screen: the shell's plan banners show
 * for them. `useCloudDocument` adds one while its document is shown.
 */
const shownWorkspaces = new Map<string, number>()
const workspaceListeners = new Set<() => void>()
let shownWorkspacesKey = ''

function changeShownWorkspace(orgId: string, delta: 1 | -1): void {
  const count = (shownWorkspaces.get(orgId) ?? 0) + delta
  if (count > 0) shownWorkspaces.set(orgId, count)
  else shownWorkspaces.delete(orgId)
  shownWorkspacesKey = [...shownWorkspaces.keys()].sort().join('\n')
  for (const listener of [...workspaceListeners]) listener()
}

const subscribeShownWorkspaces = (listener: () => void) => {
  workspaceListeners.add(listener)
  return () => {
    workspaceListeners.delete(listener)
  }
}

/** The ids of the workspaces whose cloud documents are shown, sorted. */
export function useShownCloudWorkspaces(): readonly string[] {
  const key = useSyncExternalStore(
    subscribeShownWorkspaces,
    () => shownWorkspacesKey,
    () => '',
  )
  return useMemo(() => (key ? key.split('\n') : []), [key])
}
/** States that stop saving: the session is paused while one holds. */
export const CLOUD_PAUSING_STATES: ReadonlySet<CloudSyncState> = new Set([
  'conflict',
  'read-only',
  'removed',
])

/** Why a viewer's cloud document is view only, when the sync step gives no message. */
export const CLOUD_VIEW_ONLY_MESSAGE =
  'You can view this document but not change it (your role is Viewer).'

/** Why a read-only workspace's document is view only, when the status gives no message. */
export const CLOUD_WORKSPACE_READ_ONLY_MESSAGE =
  'This workspace is read-only, so its documents cannot be changed. Subscribe to edit again.'

/**
 * What a cloud project's Reviewer may still do in a PDF or the project's sheets, and the refusal of
 * everything else (`REVIEWER_REFUSAL` of the PDF app's gate).
 */
export const CLOUD_REVIEWER_MESSAGE =
  'You are a reviewer of this project: you can add markups and comments'

/** Why a reviewer's design, estimate or other document is view only. */
export const CLOUD_REVIEWER_VIEW_ONLY_MESSAGE =
  'You are a reviewer of this project: you can view this document but not change it.'

/**
 * Why the shown cloud document is view only, or null when it takes edits ("Viewer: open and
 * download; no saves; the app opens the document read-only"): the person's role in its organization
 * is Viewer, or the server refused a push as read-only (`403`), or the workspace is read-only (its
 * plan lapsed, `workspaceReadOnly`). A Reviewer is view only too, except where the app takes a
 * reviewer's markups (`reviewerMode`: the PDF app, which gates them itself, `cloudReviewerReason`).
 * An Estimator (PA13) is view only on the kinds it does not write (designs).
 */
export function cloudViewOnlyReason(
  status: CloudDocumentStatus | null,
  reviewerMode = false,
): string | null {
  if (!status) return null
  // A lapsed workspace: view only for every role; say why.
  if (status.workspaceReadOnly) return status.message ?? CLOUD_WORKSPACE_READ_ONLY_MESSAGE
  if (status.state === 'read-only') return status.message ?? CLOUD_VIEW_ONLY_MESSAGE
  if (status.reviewer) return reviewerMode ? null : CLOUD_REVIEWER_VIEW_ONLY_MESSAGE
  // PA13: an Estimator writes PDFs, estimates, cost books and projects; designs read only.
  if (status.kindReadOnly) return status.kindReadOnly
  return status.role === 'viewer' ? CLOUD_VIEW_ONLY_MESSAGE : null
}

/**
 * The reviewer's refusal of every edit but markups, comments and statuses when the shown cloud
 * document is a Reviewer's and the app takes them (`reviewerMode`), else null.
 */
export function cloudReviewerReason(
  status: CloudDocumentStatus | null,
  reviewerMode: boolean,
): string | null {
  if (
    !status?.reviewer ||
    !reviewerMode ||
    status.state === 'read-only' ||
    status.workspaceReadOnly
  )
    return null
  return CLOUD_REVIEWER_MESSAGE
}

/** The words for a working copy's cloud status (the app bar status's tooltip). */
export function cloudStatusText(status: CloudDocumentStatus): string {
  switch (status.state) {
    case 'synced':
      return 'Saved to cloud'
    case 'pending':
    case 'syncing':
      return 'Saving to cloud…'
    case 'offline':
      return 'Offline'
    case 'signed-out':
      return 'Not saved to cloud'
    case 'conflict':
      return 'Cloud conflict'
    case 'read-only':
      return 'View only'
    case 'removed':
      return 'No access'
    case 'storage-full':
      return 'Cloud storage full'
    default:
      return 'Not saved to cloud'
  }
}

export interface CloudDocumentView {
  host: CloudDocuments
  status: CloudDocumentStatus
  /** The app takes a reviewer's markups (`controls.reviewer` given): its status reads Reviewer. */
  reviewerMode?: boolean
  /**
   * A live design whose room is out of reach: the status reads Reconnecting while editing goes on;
   * `liveReconnecting` is the tooltip's reason.
   */
  liveReconnecting?: string
}

/** The status word of a live design while its room is out of reach (LD7). */
export const LIVE_RECONNECTING_TEXT = 'Reconnecting…'

/** The platform's cloud documents, or undefined (no cloud, or outside a `PlatformProvider`). */
export function useCloudDocuments(): CloudDocuments | undefined {
  return useCloudDocumentsHost()
}

/**
 * The cloud's host while nobody is signed in to it, else null (no cloud, signed in, checking or
 * unreachable). Signed out, a shown cloud working copy closes and the Recent lists leave them out.
 */
export function useCloudSignedOut(): CloudDocuments | null {
  const host = useCloudDocuments()
  const subscribe = useCallback(
    (listener: () => void) => (host ? host.subscribe(listener) : noSubscription()),
    [host],
  )
  return useSyncExternalStore(subscribe, () => !!host?.signedOut()) ? host! : null
}

/**
 * The signed-in person's roles in the organizations the cloud lists (`owner`, `admin`, `member`,
 * `viewer`; one per organization, in listing order), again on every change; null without a cloud or
 * while nobody is signed in. Empty while the organizations are still being listed. Takeoff guides
 * read it (`newGuideRefusal`: only admins and owners make guides).
 */
export function useOrganizationRoles(): readonly string[] | null {
  const host = useCloudDocuments()
  const subscribe = useCallback(
    (listener: () => void) => (host ? host.subscribe(listener) : noSubscription()),
    [host],
  )
  const key = useSyncExternalStore(subscribe, () =>
    !host || host.signedOut()
      ? null
      : host
          .organizations()
          .map((listing) => listing.organization.role)
          .join('\n'),
  )
  return useMemo(() => (key === null ? null : key ? key.split('\n') : []), [key])
}

/**
 * The shown document's cloud status, or null for a local document and without a cloud. Registers
 * `id` as shown while it is; `pause` stops the session's saving with a message
 * (`DesignSession.pause`, `PdfSession.pause`) and `current` gives the document as the app holds it
 * (Save a copy of mine). `saveState` is the session's: a reloaded session that a pausing state
 * still holds is paused again. `roomKind` names the tools the page lends (`design`, `pdf`): while
 * the shown document is a cloud document, the page holds it open in `Cloud.rooms` (its
 * `DocumentRoom`) and releases it when the document closes, another is shown or it loses its cloud
 * link. Sets and templates pass none. `controls.viewOnly` is told whether the document is view only
 * (`cloudViewOnlyReason`, or a revision opened read only from the version history:
 * `CloudDocuments.readOnlyCopy`).
 */
export function useCloudDocument(
  id: string | null | undefined,
  controls: {
    pause(message: string): void
    current?(): unknown
    /** The working copy was restored from the version history: read it again. */
    reloaded?(): void
    /**
     * Makes the shown document view only with a reason, or editable again with null
     * (`DesignSession.setViewOnly`, `PdfSession.setViewOnly`): called whenever that changes,
     * also live when the person's role changes.
     */
    viewOnly?(reason: string | null): void
    /**
     * Opens the shown document for a cloud project's Reviewer with the refusal of other edits, or
     * for every edit with null (`PdfSession.setReviewer`). Given: the app takes a reviewer's
     * markups, so a reviewer is not view only here. Absent: a reviewer is view only.
     */
    reviewer?(reason: string | null): void
  },
  saveState?: string,
  roomKind?: CloudRoomTarget['documentKind'],
): CloudDocumentView | null {
  const host = useCloudDocuments()
  const cloud = usePlatformCloud()
  const controlsRef = useRef(controls)
  controlsRef.current = controls
  useEffect(() => {
    if (!host || !id) return
    return host.show(id, {
      pause: (message) => controlsRef.current.pause(message),
      current: () => controlsRef.current.current?.(),
      reloaded: () => controlsRef.current.reloaded?.(),
    })
  }, [host, id])
  const subscribe = useCallback(
    (listener: () => void) => (host ? host.subscribe(listener) : noSubscription()),
    [host],
  )
  const key = useSyncExternalStore(subscribe, () => (host && id ? statusKey(host.status(id)) : ''))
  const status = host && id && key ? host.status(id) : null
  // A revision opened read only from the version history is a local copy, view only too.
  const readOnlyCopy = useSyncExternalStore(subscribe, () =>
    host && id ? (host.readOnlyCopy?.(id) ?? null) : null,
  )
  const pausing = !!status && CLOUD_PAUSING_STATES.has(status.state)
  const message = status?.message
  useEffect(() => {
    if (pausing && saveState !== undefined && saveState !== 'conflict')
      controlsRef.current.pause(message ?? 'Saving to the cloud has stopped.')
  }, [pausing, saveState, message])
  const reviewerMode = !!controls.reviewer
  const viewOnly = cloudViewOnlyReason(status, reviewerMode) ?? readOnlyCopy
  const reviewer = readOnlyCopy ? null : cloudReviewerReason(status, reviewerMode)
  // Again whenever the session's save state changes: the app's session may appear after the
  // status (setting the same reason twice changes nothing).
  useEffect(() => {
    if (id) controlsRef.current.viewOnly?.(viewOnly)
  }, [id, viewOnly, saveState])
  useEffect(() => {
    if (id) controlsRef.current.reviewer?.(reviewer)
  }, [id, reviewer, saveState])
  const roomDocumentId = status?.documentId
  const shownOrgId = status?.orgId
  const appShown = useAppShown()
  useEffect(() => {
    if (!shownOrgId || !appShown) return
    changeShownWorkspace(shownOrgId, 1)
    return () => changeShownWorkspace(shownOrgId, -1)
  }, [shownOrgId, appShown])
  useEffect(() => {
    if (!cloud || !roomKind || !roomDocumentId) return
    return cloud.rooms.open({ documentId: roomDocumentId, documentKind: roomKind })
  }, [cloud, roomKind, roomDocumentId])
  return host && status ? { host, status, ...(reviewerMode && { reviewerMode }) } : null
}
/**
 * Tells the person's user room (agent documents plan) which documents this page has open, local or
 * cloud: the design shown, the PDF app's tabs with the active one marked, or the Estimator's
 * estimate or cost book. Nothing without a cloud (`Platform.cloud`; never the Shopify embed).
 *
 * Also the window's own list (document windows; `publishWindowDocuments`), cloud or not and shown
 * or hidden: the desktop's window registry learns every document the window holds.
 */
export function useAgentOpenDocuments(
  app: 'design' | 'pdf' | 'estimator',
  documents: readonly CloudOpenDocument[],
): void {
  const cloud = usePlatformCloud()
  const library = usePlatformLibrary()
  const documentFiles = useDocumentFiles()
  const key = JSON.stringify(documents)
  useEffect(() => publishWindowDocuments(app, JSON.parse(key)), [app, key])
  // Only the app shown publishes: the router keeps the others mounted and hidden, and the page's
  // open documents are the shown app's, as when only one app was mounted.
  const shown = useAppShown()
  useEffect(() => {
    if (!cloud || !library || !shown) return
    // The desktop app names each document's file: `S-201.pdf`, never its folder.
    const files = documentFiles
      ? {
          fileNameOf: (id: string) => {
            try {
              return documentFiles.status(id).file?.name ?? null
            } catch {
              return null
            }
          },
          subscribe: (listener: () => void) => documentFiles.subscribe(listener),
        }
      : undefined
    return cloud.openDocuments.publish({
      app,
      documents: JSON.parse(key),
      library,
      ...(files && { files }),
    })
  }, [cloud, app, key, library, documentFiles, shown])
}

const statusKey = (status: CloudDocumentStatus | null) =>
  status
    ? `${status.state}|${status.revision}|${status.orgId}|${status.role}|${status.reviewer ? 'r' : ''}|${status.message ?? ''}|${status.organizationName}|${status.workspaceReadOnly ? 'ro' : ''}`
    : ''

/**
 * The app bar's one status for a cloud document (cloud-backend.md, CL-2, fitted to the app bar of
 * #528, which shows one word for the document, as `documentStatus` does for a desktop file): the
 * working copy's save state and the cloud's together. "Saved" means saved here and on the server;
 * the longer words (`cloudStatusText`), the organization and any message are the tooltip. `warn`
 * draws it amber, `busy` grey as a dot.
 */
export function cloudDocumentStatus(
  save: string | undefined,
  status: CloudDocumentStatus,
  reviewerMode = false,
  liveReconnecting?: string,
): { text: string; title: string; warn: boolean; busy: boolean } {
  const where = status.organizationName ? `In ${status.organizationName}` : 'In a workspace'
  // A viewer's document reads View only whatever its sync state (offline, too).
  const viewOnly = cloudViewOnlyReason(status, reviewerMode)
  // A reviewer's PDF reads Reviewer (PA6) where it would read Saved.
  const reviewer = cloudReviewerReason(status, reviewerMode)
  const lines = [
    `${viewOnly ? 'View only' : cloudStatusText(status)}. ${where}.`,
    viewOnly ?? reviewer ?? status.message,
  ].filter(Boolean)
  const result = (text: string, warn = false, busy = false) => ({
    text,
    title: lines.join('\n'),
    warn,
    busy,
  })
  if (save === 'failed') return result("Couldn't save", true)
  if (save === 'session') return result('This session only', true)
  if (viewOnly) return result('View only', true)
  // LD7: the live room is out of reach; the edits wait in this tab (view only after 5 minutes).
  if (liveReconnecting)
    return {
      text: LIVE_RECONNECTING_TEXT,
      title: [`${LIVE_RECONNECTING_TEXT} ${where}.`, liveReconnecting].join('\n'),
      warn: true,
      busy: false,
    }
  // A pausing cloud state pauses the session too (`conflict`): name the cloud's reason.
  if (CLOUD_PAUSING_STATES.has(status.state)) return result(cloudStatusText(status), true)
  if (save === 'conflict') return result('Saving paused', true)
  if (save === 'saving') return result('Saving…', false, true)
  switch (status.state) {
    case 'synced':
      return result(reviewer ? 'Reviewer' : 'Saved')
    case 'pending':
    case 'syncing':
      return result('Saving…', false, true)
    default:
      return result(cloudStatusText(status), true)
  }
}

/**
 * The crumb's status for a cloud document, in place of the save status (`DocumentCrumb`'s
 * `fileStatus`): one word with a cloud icon, the details as its tooltip (`cloudDocumentStatus`).
 */
export function CloudStatusText({
  cloud,
  saveState,
  file,
}: {
  cloud: CloudDocumentView | null
  saveState?: string
  /** On desktop: the document's file status, added to the tooltip when it has a file. */
  file?: DocumentFileStatus
}) {
  if (!cloud) return null
  const { status } = cloud
  const shown = cloudDocumentStatus(saveState, status, !!cloud.reviewerMode, cloud.liveReconnecting)
  const { text, warn, busy } = shown
  const title = file?.file
    ? `${shown.title}\n${[file.file.path, fileStatusText(file)].join('\n')}`
    : shown.title
  const Icon =
    cloud.liveReconnecting || status.state === 'offline' || status.state === 'removed'
      ? CloudOff
      : Cloud
  const viewOnly = cloudViewOnlyReason(status, !!cloud.reviewerMode)
  const reviewer = cloudReviewerReason(status, !!cloud.reviewerMode)
  return (
    <span
      role="status"
      aria-label="Cloud status"
      data-cloud-state={cloud.liveReconnecting ? 'reconnecting' : status.state}
      data-view-only={viewOnly ? '' : undefined}
      data-reviewer={reviewer ? '' : undefined}
      className={`save-status cloud-status${warn ? ' pending' : busy ? ' saving' : ''}`}
      title={title}
    >
      <Icon aria-hidden className="cloud-status-icon" />
      <span className="save-status-text">{text}</span>
    </span>
  )
}

/** Whether the shown document's pause is the cloud's conflict (Reload takes theirs first). */
export const isCloudConflict = (cloud: CloudDocumentView | null): boolean =>
  cloud?.status.state === 'conflict'
