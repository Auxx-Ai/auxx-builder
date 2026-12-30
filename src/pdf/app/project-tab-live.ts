/**
 * A project tab's live editing per sheet: starts `startProjectLive` over the tab's project store
 * (`attachLive`) and connects its session to the project's room through the transport the app hands
 * in (`live-connection.ts` on the project's cloud document id). Behind the `liveProject` flag;
 * without a transport or a room for the project (signed out, a local project, the web without
 * cloud), nothing starts and the store saves as without live.
 *
 * - **The store's side** (`ProjectStoreLiveHooks`): loads admit the operations queued for a sheet,
 *   an eviction releases it (a sheet with an unnumbered local edit stays), every commit, Undo and
 *   Redo notes a local change.
 * - **Saving while live:** only the room's saver writes (`role`); it loads the sheets queued for it,
 *   stores the sheets changed since its last per-sheet checkpoint (`saverPlan(lastSeq)`), reports
 *   them (`sheetsStored`), and sends the project checkpoint (`live-checkpoint` with the project
 *   document's revision) only once the setup and every planned sheet are stored. Before the first
 *   join (the room never reached) the tab saves as without live.
 * - **Room events:** another tab's edit, a refusal, a new saver or a state change mark the store
 *   changed (its autosave runs, so the saver stores what changed); a resync takes the tab's
 *   document as the room's latest revision (sheets are read from storage when loaded, so only the
 *   loaded sheets and the setup can miss batches the room no longer holds).
 */
import { featureFlag } from '../../config/feature-flags'
import type { LiveClientMessage, LiveServerMessage } from '../../live/protocol'
import type { LiveSession, LiveSessionEvent } from '../../live/session'
import {
  type ProjectLiveDocument,
  type ProjectLiveSheets,
  startProjectLive,
} from '../live/project-live'
import type { ProjectSheetStore, ProjectStoreLive } from '../store/project-store'

/** What a live socket drives (`LiveEndpoint` of `src/cloud/room/live-connection.ts`). */
export interface ProjectLiveEndpoint {
  connected(): void
  disconnected(): void
  receive(message: LiveServerMessage): void
}

/** The app's live transport (the cloud's, `use-project-tabs.ts`). */
export interface ProjectLiveTransport {
  /** The room's document id of project `projectId` (its cloud document), or null: no room. */
  documentIdOf(projectId: string): string | null
  /** Opens the live socket of `documentId` for `endpoint`. */
  connect(
    documentId: string,
    endpoint: ProjectLiveEndpoint,
  ): { send(message: LiveClientMessage): void; close(): void }
}

export interface ProjectTabLiveInput {
  projectId: string
  store: ProjectSheetStore
  /** The project document's revision now (what the tab opened, what a checkpoint names). */
  projectRevision(): string
  transport: ProjectLiveTransport
  /** Stable for the session (default: a new id). */
  clientId?: string
  onEvent?(event: LiveSessionEvent): void
}

export interface ProjectTabLive {
  readonly session: LiveSession<ProjectLiveDocument>
  readonly sheets: ProjectLiveSheets
  /** Ends the session, closes the socket and detaches it from the store. */
  stop(): void
}

/** The tab's live session, or null (flag off, no room for the project, the store live already). */
export function startProjectTabLive(input: ProjectTabLiveInput): ProjectTabLive | null {
  if (!featureFlag('liveProject')) return null
  const documentId = input.transport.documentIdOf(input.projectId)
  if (!documentId) return null
  let connection: ReturnType<ProjectLiveTransport['connect']> | null = null
  let started: ReturnType<typeof startProjectLive> = null
  let handle: ProjectStoreLive | null = null
  /** The `seq` the saver last stored every changed sheet up to (its per-sheet checkpoint). */
  let lastSeq = 0
  /** The room's `seq` when the saver planned its store. */
  let planned: number | null = null
  let checkpointed = -1
  /** What the session sent before the transport answered (a socket open at once). */
  let early: LiveClientMessage[] | null = []
  const send = (message: LiveClientMessage) => {
    if (connection) connection.send(message)
    else early?.push(message)
  }

  const onEvent = (event: LiveSessionEvent) => {
    const now = started
    if (event.type === 'resync' && now)
      // The room no longer holds this tab's revision: the tab's document is taken as the room's
      // latest one (its queued edits applied again on top, the tab joins once more).
      now.session.reset(
        now.sheets.currentDocument,
        event.revisionId ?? input.projectRevision(),
        event.seq,
      )
    handle?.changed()
    input.onEvent?.(event)
  }

  handle = input.store.attachLive((history, loaded) => {
    started = startProjectLive({
      history,
      loaded,
      clientId: input.clientId ?? crypto.randomUUID(),
      revisionId: input.projectRevision(),
      send,
      onEvent,
    })
    if (!started) return null
    const { session, sheets } = started
    return {
      sheetLoaded: (sheetId, content) => sheets.sheetLoaded(sheetId, content),
      sheetEvicted: (sheetId) => sheets.sheetEvicted(sheetId),
      noteLocalChange: () => session.noteLocalChange(),
      role: () =>
        session.seq === null
          ? 'off'
          : session.state === 'live' && session.isSaver
            ? 'saver'
            : 'follower',
      plan: () => {
        planned = session.seq
        return sheets.saverPlan(lastSeq)
      },
      stored: (parts, complete) => {
        sheets.sheetsStored(parts)
        if (!complete || planned === null) return
        lastSeq = Math.max(lastSeq, planned)
        if (planned <= checkpointed) return
        checkpointed = planned
        session.checkpointed(input.projectRevision(), planned)
      },
    }
  })
  const live = started as ReturnType<typeof startProjectLive>
  if (!handle || !live) return null
  const opened = input.transport.connect(documentId, live.session)
  connection = opened
  for (const message of early ?? []) opened.send(message)
  early = null
  let stopped = false
  return {
    session: live.session,
    sheets: live.sheets,
    stop() {
      if (stopped) return
      stopped = true
      live.session.close()
      connection?.close()
      connection = null
      handle?.detach()
      handle = null
    },
  }
}
