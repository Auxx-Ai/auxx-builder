/**
 * Starts live editing for the active cloud PDF: behind the `livePdf` flag, signed in by the cookie,
 * once its working copy is in step with the cloud (`synced` and saved here, or a viewer's
 * `read-only`). Stops when another tab becomes active or the PDF closes, the person signs out, or
 * the flag is off; starts again on the history a reload makes.
 *
 * The work is the plain controller's (`pdf-live.ts`); this hook hands it the cloud transport and
 * saver push (`Cloud.liveDesign`, generic over the document kind; no import of `src/cloud`), the
 * session's publish (`PdfSession.showLive`), view only, and the notices (toasts). Only the active
 * tab's PDF is live; a project's sheets stay on their own field merge (`project-live.ts`).
 * The shown page is this tab's presence view; colleagues' pointers are neither sent nor drawn on
 * the page yet (the controller's `presence` holds what the room sends).
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { listenAppWindows } from '../../app-windows/listen'
import type { CloudLiveDesign } from '../../cloud/types'
import { featureFlag } from '../../config/feature-flags'
import { resyncGuard } from '../../live/replay/resync-guard'
import { useCloudDocumentsHost, usePlatformCloud } from '../../platform/platform-context'
import type { CloudDocumentView } from '../../ui/cloud-document'
import { toast } from '../../ui/components/sonner'
import type { PdfHistory } from '../commands/history'
import { pdfDocumentAssetIds } from '../model/assets'
import type { PdfSession } from '../session/pdf-session'
import type { PdfPageStore } from '../workspace/page-store'
import { PdfLive, type PdfLiveStatus } from './pdf-live'
import { PDF_LIVE_STUCK_NOTICE, PDF_LIVE_STUCK_VIEW_ONLY } from './pdf-live-notices'

interface Running {
  key: string
  id: string
  history: PdfHistory
  live: PdfLive
  cloudLive: CloudLiveDesign
}

const noSubscription = () => () => {}

/** A notice that stays, with a Reload action. */
function reloadToast(text: string): void {
  toast.warning(text, {
    id: 'live-pdf-reload',
    duration: Number.POSITIVE_INFINITY,
    action: { label: 'Reload', onClick: () => window.location.reload() },
  })
}

/** The live controller of the active PDF, for the UI that draws presence; null when not live. */
let currentPdfLive: PdfLive | null = null
export const currentPdfLiveController = (): PdfLive | null => currentPdfLive

function browserPageHidden(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const stops = [
    listenAppWindows('window', 'pagehide', listener),
    listenAppWindows('document', 'visibilitychange', (event) => {
      if ((event.target as Document | null)?.visibilityState === 'hidden') listener()
    }),
  ]
  return () => {
    for (const stop of stops) stop()
  }
}

/** The live state of the active PDF, or null when it is not live. */
export function usePdfLive(input: {
  session: PdfSession | null
  /** The active tab's id: a PDF of the session, or another kind of tab. */
  id: string | null
  cloudDocument: CloudDocumentView | null
  /**
   * The active tab's presentation and the page store that knows its page: the page is this tab's
   * presence view (LD9), followed by subscription so the app shell does not re-render per page.
   */
  pageStore?: Pick<PdfPageStore, 'getPage' | 'subscribe'>
  presentationId?: string | null
}): PdfLiveStatus | null {
  const { session, id, cloudDocument, pageStore, presentationId = null } = input
  const cloud = usePlatformCloud()
  const host = useCloudDocumentsHost()
  const cloudLive = cloud?.liveDesign ?? null
  const userId = useSyncExternalStore(
    cloud ? cloud.session.subscribe : noSubscription,
    () => {
      const state = cloud?.session.getState()
      return state?.status === 'signed-in' ? state.me.user.id : null
    },
    () => null,
  )
  const open = id && session ? session.get(id) : undefined
  const history = open?.history ?? null
  const status = cloudDocument?.status
  const documentId = status?.documentId ?? null
  const orgId = status?.orgId ?? null
  // The open PDF is the cloud's revision as it is, so the join names that revision's own id.
  const ready =
    status?.state === 'read-only' ||
    (status?.state === 'synced' && !!id && session?.status(id).state === 'saved')
  const enabled =
    featureFlag('livePdf') && !!cloudLive && !!userId && !!history && !!documentId && !!orgId
  const key = enabled ? `${id}|${documentId}|${orgId}|${userId}` : null
  const running = useRef<Running | null>(null)
  const [liveStatus, setLiveStatus] = useState<PdfLiveStatus | null>(null)
  const [liveController, setLiveController] = useState<PdfLive | null>(null)
  const sessionRef = useRef(session)
  sessionRef.current = session

  useEffect(() => {
    const current = running.current
    if (current && (current.key !== key || current.history !== history)) {
      running.current = null
      setLiveStatus(null)
      setLiveController(null)
      stopRunning(current, current.id !== id, host, running, sessionRef)
    }
    if (running.current || !key || !ready || !cloud || !cloudLive || !history || !id) return
    if (!documentId || !orgId || resyncGuard.isStopped(documentId)) return
    const pdfId = id
    cloudLive.setWorkingCopy(pdfId, 'follower')
    const names = new Map<string, string>()
    /** The live reason last set, so the cloud's own view-only reason is never lifted here. */
    let ownViewOnly: string | null = null
    const live = new PdfLive({
      history,
      publish: () => sessionRef.current?.showLive(pdfId),
      connect: (connect) => cloudLive.connect(documentId, connect),
      memberName: (person) => names.get(person) ?? null,
      notices: {
        warning: (text) => toast.warning(text),
        reload: reloadToast,
      },
      setViewOnly: (reason) => {
        const pdfSession = sessionRef.current
        if (!pdfSession) return
        const now = pdfSession.viewOnly(pdfId)
        if (reason && (now === null || now === ownViewOnly)) {
          pdfSession.setViewOnly(pdfId, reason)
          ownViewOnly = reason
        } else if (!reason && ownViewOnly && now === ownViewOnly) {
          pdfSession.setViewOnly(pdfId, null)
          ownViewOnly = null
        }
      },
      saveRevision: async (document, liveTab, seq) =>
        (
          await cloudLive.pushRevision(pdfId, {
            document: document as unknown as Record<string, unknown>,
            schemaVersion: document.pdfSchemaVersion,
            blobs: pdfDocumentAssetIds(document),
            liveTab,
            ...(seq !== null && { liveSeq: seq }),
          })
        ).revisionId,
      reload: () => {
        const pdfSession = sessionRef.current
        void (host ? host.reloadLatest(pdfId) : Promise.resolve(true))
          .then(() => pdfSession?.reload(pdfId))
          .catch((error: unknown) =>
            toast.error(error instanceof Error ? error.message : String(error)),
          )
      },
      // The room refuses the cloud's latest revision: the PDF stays as shown, on ordinary saves
      // (view only while colleagues are in the room, the effect below).
      resync: resyncGuard.forDocument(documentId, (editors) => {
        const current = running.current
        running.current = null
        setLiveStatus(null)
        setLiveController(null)
        if (current) stopRunning(current, false, host, running, sessionRef)
        if (editors) reloadToast(PDF_LIVE_STUCK_VIEW_ONLY)
        else toast.warning(PDF_LIVE_STUCK_NOTICE)
      }),
      pageHidden: browserPageHidden,
    })
    live.subscribe(() => {
      const next = live.status()
      setLiveStatus(next)
      cloudLive.setWorkingCopy(pdfId, next.role === 'saver' ? 'saver' : 'follower')
    })
    setLiveStatus(live.status())
    setLiveController(live)
    currentPdfLive = live
    running.current = { key, id: pdfId, history, live, cloudLive }
    // Colleagues' names for the people in the room (LD5a); their user ids until then.
    void cloud.client.organization(orgId).then(
      (detail) => {
        for (const member of detail.members) names.set(member.userId, member.name || member.email)
        live.namesChanged()
      },
      () => {},
    )
  }, [key, ready, history, cloud, cloudLive, host, id, documentId, orgId])

  // The shown page is this tab's presence view (pointers on pages are not sent yet).
  useEffect(() => {
    if (!liveController) return
    if (!pageStore || !presentationId) {
      liveController.setPage(null)
      return
    }
    const update = () => liveController.setPage(pageStore.getPage(presentationId))
    update()
    return pageStore.subscribe(presentationId, update)
  }, [liveController, pageStore, presentationId])

  // Every render of the app follows a change of the session: the controller sends a local edit.
  useEffect(() => {
    running.current?.live.noteLocalChange()
  })

  // After every render, since the cloud's own view-only state may have lifted it.
  useEffect(() => {
    if (!enabled || !id || !documentId || !resyncGuard.isViewOnly(documentId)) return
    if (session?.viewOnly(id) === null) session.setViewOnly(id, PDF_LIVE_STUCK_VIEW_ONLY)
  })

  useEffect(
    () => () => {
      const current = running.current
      running.current = null
      if (current) stopRunning(current, true, host, running, sessionRef)
    },
    // Unmount only.
    [],
  )
  return liveStatus
}

/**
 * Stops `running`. `closed`: its PDF is no longer the active one, so a working copy left with
 * everything numbered is read again from the cloud (the room holds its edits; the saver's last save
 * took them along), and into the session when it still has the PDF open in another tab; otherwise
 * it goes back to the sync step's usual pushes.
 */
function stopRunning(
  running: Running,
  closed: boolean,
  host: ReturnType<typeof useCloudDocumentsHost>,
  now: { readonly current: Running | null },
  session: { readonly current: PdfSession | null },
): void {
  if (currentPdfLive === running.live) currentPdfLive = null
  const { id, cloudLive } = running
  void running.live.stop().then(({ pending, saver }) => {
    if (now.current?.id === id) return
    if (!closed || pending > 0 || saver || !host) {
      cloudLive.setWorkingCopy(id, null)
      return
    }
    cloudLive.setWorkingCopy(id, 'left')
    void host
      .reloadLatest(id)
      .then((reloaded) => {
        if (reloaded && session.current?.get(id)) return session.current.reload(id)
      })
      .catch(() => false)
      .finally(() => {
        if (now.current?.id !== id) cloudLive.setWorkingCopy(id, null)
      })
  })
}
