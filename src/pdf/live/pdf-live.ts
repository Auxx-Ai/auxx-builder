/**
 * A cloud PDF open live: the plain controller between the PDF's history, its replay room and
 * presence, modeled on the design's (`src/app/live/design-live.ts`) and kept smaller. No React:
 * `use-pdf-live.ts` starts it for the active cloud PDF behind `livePdf` and hands in the transport,
 * the session's publish, the cloud save and the notices.
 *
 * - **Session:** a `ReplaySession` (`PDF_REPLAY_KIND`) over the PDF's `PdfHistory`. The app calls
 *   `noteLocalChange` after its commits, Undo and Redo (the session also looks before it takes the
 *   room's batches); other tabs' batches (and this tab's edits replayed on them) reach the app
 *   through `publish`. A document the room numbered is put back in its saved shape first
 *   (`pdfReplayHistory`: lists saved only with records).
 * - **Presence (LD5, LD9):** a `PresenceStore` where a view is a page id and a pointer a point on
 *   the page (page millimeters, z 0): `setPage` and `setPointer` write this tab's; the roster,
 *   pointers and who changed which records come in from the room.
 * - **Notices (LD2):** an edit that was not kept, naming the person and record where known.
 * - **Saving (LD6):** only the room's saver writes a cloud revision: the session's
 *   `confirmedDocument` at its `seq`, then `live-checkpoint`; after `SAVE_AFTER_MS` of edits, after
 *   `SAVE_AFTER_BATCHES` batches, on the page hiding, and when it stops.
 * - **Connection (LD7):** reconnecting, editing goes on; after `OFFLINE_VIEW_ONLY_MS` the PDF is
 *   view only until the room is back. `live-reload` makes it view only with a notice; `live-resync`
 *   and another tab's `live-replace` reload the PDF from the cloud (`reload`).
 * - **Large edits (LD8):** a batch beyond the message limit is saved as a revision and announced
 *   with `live-replace`; edits wait meanwhile.
 */
import type {
  CloudLiveConnection as ReplayConnection,
  CloudLiveEndpoint as ReplayConnectionEndpoint,
  CloudLiveRoomMessage as ReplayRoomMessage,
} from '../../cloud/types'
import { APP_VERSION } from '../../config/app-info'
import type { LiveOp } from '../../live/ops'
import {
  PresenceStore,
  presenceColor,
  presenceInitials,
  type PresencePeer,
} from '../../live/presence/store'
import type { LiveGeneration, LivePeer } from '../../live/protocol'
import type { LiveResync } from '../../live/replay/resync-guard'
import { ReplaySession } from '../../live/replay/session'
import type {
  ReplayClientMessage,
  ReplayHistory,
  ReplayServerMessage,
  ReplaySessionEvent,
} from '../../live/replay/types'
import type { PdfHistory } from '../commands/history'
import { PDF_SCHEMA_VERSION, type PdfDocument } from '../model/document'
import { withoutEmptyOptionalLists } from './optional-lists'
import {
  PDF_LIVE_LARGE_EDIT_VIEW_ONLY,
  PDF_LIVE_OFFLINE_VIEW_ONLY,
  PDF_LIVE_RELOAD_VIEW_ONLY,
  pdfDroppedNotice,
  pdfDroppedReason,
  peopleText,
} from './pdf-live-notices'
import { PDF_REPLAY_KIND } from './pdf-replay'

/** LD6: the saver writes a revision this long after the first edit since its last one. */
export const SAVE_AFTER_MS = 15 * 60_000
/** LD6: or once this many batches were numbered since the last checkpoint. */
export const SAVE_AFTER_BATCHES = 500
/** A failed save is tried again after this long. */
export const SAVE_RETRY_MS = 60_000
/** LD7: disconnected this long, the PDF becomes view only. */
export const OFFLINE_VIEW_ONLY_MS = 5 * 60_000
/** How long the saver's last save may hold up stopping. */
const FINAL_SAVE_WAIT_MS = 10_000

/** The tab's generation (LD7): the PDF schema and the app build. */
export function pdfGeneration(): LiveGeneration {
  const builtAt = Number(import.meta.env?.VITE_AUXX_BUILT_AT ?? 0)
  return {
    schema: PDF_SCHEMA_VERSION,
    build: APP_VERSION,
    builtAt: Number.isFinite(builtAt) ? builtAt : 0,
  }
}

/**
 * `history` as a replay session sees it: a document the room numbered is put back in its saved
 * shape (`withoutEmptyOptionalLists`) before the history takes it, and `onStep` is told of every
 * document the session makes (the confirmed one, each replayed edit on it), in order.
 */
export function pdfReplayHistory(
  history: PdfHistory,
  onStep: (document: PdfDocument) => void = () => {},
): ReplayHistory<PdfDocument> {
  const target = history as unknown as ReplayHistory<PdfDocument>
  return new Proxy(target, {
    get(inner, key) {
      if (key === 'applyConfirmed')
        return (document: PdfDocument, touched?: readonly LiveOp[]) => {
          const applied = inner.applyConfirmed(withoutEmptyOptionalLists(document), touched)
          onStep(applied)
          return applied
        }
      if (key === 'replay')
        return (...args: Parameters<ReplayHistory<PdfDocument>['replay']>) => {
          const result = inner.replay(...args)
          if (result.status === 'committed') onStep(result.document)
          return result
        }
      const value = Reflect.get(inner, key, inner) as unknown
      return typeof value === 'function' ? value.bind(inner) : value
    },
  })
}

/** What the transport needs of the controller (`CloudLiveDesign.connect`'s options). */
export interface PdfLiveConnectInput {
  endpoint: ReplayConnectionEndpoint
  revisionId: () => string
  generation: LiveGeneration
  onRoom: (message: ReplayRoomMessage) => void
  onTooLarge: (clientSeq: number, bytes: number) => void
}

export interface PdfLiveNotices {
  /** An edit that was not kept, a refusal (LD2). */
  warning(text: string): void
  /** The room runs a newer app (LD7). */
  reload(text: string): void
}

export interface PdfLiveTimers {
  setTimeout(callback: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

export interface PdfLiveOptions {
  history: PdfHistory
  /** Shows `document`, the history's after another tab's batches: a remote change, not an edit. */
  publish(document: PdfDocument): void
  connect(input: PdfLiveConnectInput): ReplayConnection
  /** A colleague's display name, or null while the organization's members are not known. */
  memberName?(userId: string): string | null
  /** The `seq` the history's document holds; null (default): it is a saved revision only. */
  sinceSeq?: number | null
  clientId?: string
  presence?: PresenceStore
  notices: PdfLiveNotices
  /** The live reason the PDF is view only (LD7, LD8), or null. */
  setViewOnly(reason: string | null): void
  /**
   * Saves `document` as the PDF's next cloud revision from room tab `liveTab`; its revision id.
   * `seq`: the room's batches it holds, which the server checkpoints with it; null for a large edit.
   */
  saveRevision(document: PdfDocument, liveTab: string, seq: number | null): Promise<string>
  /** Reload the PDF from the cloud and start again (`live-resync`, another tab's `live-replace`). */
  reload(reason: 'resync' | 'replace'): void
  /** Whether a refused join reloads, or live editing stops (`resync-guard.ts`). */
  resync: LiveResync
  /** Calls `listener` when the page hides; returns the unsubscribe. */
  pageHidden?(listener: () => void): () => void
  timers?: PdfLiveTimers
}

export interface PdfLiveStatus {
  connection: 'connecting' | 'open' | 'reconnecting' | 'closed'
  /** In the room: its saver, another editor, or a viewer; null before the room has the tab. */
  role: 'saver' | 'editor' | 'viewer' | null
  viewOnly: string | null
}

const browserTimers: PdfLiveTimers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

/** The records a batch changed (LD5f): the top-level records its operations name. */
export function pdfChangedRecordIds(ops: readonly LiveOp[]): string[] {
  const ids = new Set<string>()
  for (const op of ops) {
    const step = op.at[0]
    if (step) ids.add(step.id)
    else if (op.op === 'insert') ids.add(String(op.record.id))
  }
  return [...ids]
}

/** A peer's pages from its presence state (`{ views }`). */
function viewsOf(state: unknown): string[] {
  const views = (state as { views?: unknown } | null)?.views
  return Array.isArray(views)
    ? views.filter((view): view is string => typeof view === 'string')
    : []
}

export class PdfLive {
  readonly presence: PresenceStore
  readonly history: PdfHistory
  private readonly options: PdfLiveOptions
  private readonly timers: PdfLiveTimers
  private sessionValue: ReplaySession<PdfDocument>
  private connection!: ReplayConnection
  /** What the session sends before `connect` returns. */
  private early: ReplayClientMessage[] | null = []
  private revision: string
  /** What the app shows: the history's document when last published or noted. */
  private shown: PdfDocument
  private stopped = false
  /** The room refused the same revision twice (`LiveResync.stuck`). */
  private stuck = false
  private readonly stops: (() => void)[] = []
  private readonly listeners = new Set<() => void>()
  private statusValue: PdfLiveStatus = { connection: 'connecting', role: null, viewOnly: null }
  private everOpen = false
  private offlineTimer: unknown = null
  private readonly viewOnlyReasons = new Set<string>()
  private roster: { peers: readonly LivePeer[]; saverTabId: string | null } = {
    peers: [],
    saverTabId: null,
  }
  private readOnly = false
  private checkpointSeq: number | null = null
  private saveTimer: unknown = null
  private saving: Promise<void> | null = null
  private saveAgain = false
  private events: ReplaySessionEvent[] = []
  private readonly batches = new Map<number, { userId: string; ids: string[] }>()
  private sentViews: string | null = null
  private pointerView: string | null = null
  private working = 0
  private largeEdit: { clientSeq: number } | null = null

  constructor(options: PdfLiveOptions) {
    this.options = options
    this.history = options.history
    this.timers = options.timers ?? browserTimers
    this.presence = options.presence ?? new PresenceStore()
    this.revision = options.history.currentDocument.revisionId
    this.shown = options.history.currentDocument
    this.sessionValue = this.newSession(options.sinceSeq ?? null, options.clientId)
    const endpoint: ReplayConnectionEndpoint = {
      connected: () => this.run(() => this.sessionValue.connected()),
      disconnected: () => this.run(() => this.sessionValue.disconnected()),
      receive: (message) => this.receive([message], false),
      receiveAll: (messages) => this.receive(messages, true),
    }
    this.connection = options.connect({
      endpoint,
      revisionId: () => this.revision,
      generation: pdfGeneration(),
      onRoom: (message) => this.onRoom(message),
      onTooLarge: (clientSeq) => this.onTooLarge(clientSeq),
    })
    for (const message of this.early ?? []) this.connection.send(message)
    this.early = null
    this.stops.push(this.connection.subscribe(() => this.connectionChanged()))
    this.stops.push(this.presence.subscribe(() => this.presenceChanged()))
    if (options.pageHidden) this.stops.push(options.pageHidden(() => void this.saveIfSaver()))
    this.connectionChanged()
  }

  get session(): ReplaySession<PdfDocument> {
    return this.sessionValue
  }
  status(): PdfLiveStatus {
    return this.statusValue
  }
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** After the app's commits, Undo and Redo (cheap when nothing changed). */
  noteLocalChange(): void {
    if (this.stopped || this.working) return
    if (this.history.currentDocument === this.shown) return
    this.shown = this.history.currentDocument
    this.run(() => this.sessionValue.noteLocalChange())
  }

  /** The page this tab shows (its presence view), or null. */
  setPage(pageId: string | null): void {
    this.presence.setLocalViews(pageId ? [pageId] : [])
  }
  /** This tab's pointer on page `pageId` (page millimeters), or off every page. */
  setPointer(pageId: string | null, point: { x: number; y: number } | null): void {
    this.presence.setLocalPointer(pageId, point ? [point.x, point.y, 0] : null)
  }

  /** The organization's members became known: names for the people already here. */
  namesChanged(): void {
    this.applyRoster()
  }

  /**
   * Ends live editing: the saver saves what the room numbered since its last checkpoint (waiting at
   * most `FINAL_SAVE_WAIT_MS`), then the socket closes.
   */
  async stop(): Promise<{ pending: number; saver: boolean }> {
    if (this.stopped) return { pending: 0, saver: false }
    const saver = this.isSaver()
    const pending = this.sessionValue.pendingCount
    this.stopped = true
    for (const stop of this.stops.splice(0)) stop()
    this.clearSaveTimer()
    this.clearOfflineTimer()
    if (saver) {
      let timer: unknown = null
      await Promise.race([
        this.save(true),
        new Promise<void>((done) => {
          timer = this.timers.setTimeout(done, FINAL_SAVE_WAIT_MS)
        }),
      ])
      this.timers.clearTimeout(timer)
    }
    this.sessionValue.close()
    this.connection.close()
    this.presence.setConnected(false)
    if (this.viewOnlyReasons.size) {
      this.viewOnlyReasons.clear()
      this.options.setViewOnly(null)
    }
    this.setStatus({ connection: 'closed' })
    return { pending, saver }
  }

  // --- The session ----------------------------------------------------------------------------

  private showStep(document: PdfDocument): void {
    if (document === this.shown || this.stopped) return
    this.shown = document
    this.options.publish(document)
  }

  private newSession(sinceSeq: number | null, clientId?: string): ReplaySession<PdfDocument> {
    return new ReplaySession<PdfDocument>({
      kind: PDF_REPLAY_KIND,
      history: pdfReplayHistory(this.history, (document) => this.showStep(document)),
      send: (message) => (this.early ? this.early.push(message) : this.connection.send(message)),
      clientId: clientId ?? crypto.randomUUID(),
      sinceSeq,
      onEvent: (event) => this.events.push(event),
    })
  }

  /** Runs a session call, then shows what it changed and says what it dropped. */
  private run(work: () => void): void {
    if (this.stopped) return
    const before = this.shown
    const outer = this.events
    this.events = []
    this.working++
    try {
      work()
    } finally {
      const events = this.events
      this.events = outer
      try {
        this.afterWork(before, events)
      } finally {
        this.working--
      }
    }
  }

  private receive(messages: readonly ReplayServerMessage[], together: boolean): void {
    for (const message of messages) {
      if (message.type === 'replay-numbered' && message.clientId !== this.sessionValue.clientId)
        this.batches.set(message.seq, {
          userId: message.userId,
          ids: pdfChangedRecordIds(message.ops),
        })
      else if (message.type === 'replay-joined' && this.checkpointSeq === null)
        this.checkpointSeq = message.fromSeq ?? this.sessionValue.seq ?? 0
    }
    this.run(() => {
      if (together) this.sessionValue.receiveAll(messages)
      else for (const message of messages) this.sessionValue.receive(message)
    })
  }

  private afterWork(before: PdfDocument, events: readonly ReplaySessionEvent[]): void {
    const after = this.history.currentDocument
    this.showStep(after)
    const authors: string[] = []
    for (const event of events) {
      if (event.type !== 'remote') continue
      const batch = this.batches.get(event.seq)
      this.batches.delete(event.seq)
      authors.push(this.nameOf(event.userId))
      if (batch) this.presence.noteRemoteEdit(batch.userId, batch.ids)
    }
    const dropped = events.filter(
      (event): event is Extract<ReplaySessionEvent, { type: 'dropped' }> =>
        event.type === 'dropped',
    )
    const first = dropped.find((event) => event.causeClientSeq === undefined) ?? dropped[0]
    if (first) {
      const by = first.refusal?.by.length
        ? peopleText(first.refusal.by.map((userId) => this.nameOf(userId)))
        : peopleText(authors)
      this.options.notices.warning(
        pdfDroppedNotice(dropped.length, pdfDroppedReason(first, by, before, after)),
      )
    }
    this.seqChanged()
  }

  // --- The room ---------------------------------------------------------------------------------

  private onRoom(message: ReplayRoomMessage): void {
    if (this.stopped) return
    switch (message.type) {
      case 'live-joined':
        this.options.resync.joined()
        this.readOnly = message.readOnly
        this.sentViews = null
        this.applyRoster()
        this.presenceChanged()
        return
      case 'live-roster':
        this.roster = { peers: message.peers, saverTabId: message.saverTabId }
        this.applyRoster()
        this.seqChanged()
        return
      case 'live-pointer':
        if (message.tabId !== this.connection.tabId())
          this.presence.setPointer(message.tabId, message.view, message.point)
        return
      case 'live-ops':
        // A numbered `live-replace` (LD8): this tab's own large edit, or another tab's revision.
        if (
          message.clientId === this.sessionValue.clientId &&
          message.clientSeq === this.largeEdit?.clientSeq
        )
          this.ownReplaceNumbered(message.seq, message.revisionId)
        else this.options.reload('replace')
        return
      case 'live-behind':
        if (message.clientSeq === this.largeEdit?.clientSeq) this.endLargeEdit()
        return
      case 'live-resync':
        // Refused again on the same revision: another reload would only drop what is on screen.
        if (this.options.resync.shouldReload(this.revision)) this.options.reload('resync')
        else if (!this.stuck) {
          this.stuck = true
          this.options.resync.stuck(message.editors ?? false)
        }
        return
      case 'live-reload':
        this.addViewOnly(PDF_LIVE_RELOAD_VIEW_ONLY)
        this.options.notices.reload(PDF_LIVE_RELOAD_VIEW_ONLY)
        return
      case 'live-refused':
        this.options.notices.warning(pdfDroppedNotice(1, message.reason))
        return
      case 'live-error':
        this.options.notices.warning(`Live editing of this PDF stopped: ${message.reason}`)
        return
      default:
        return
    }
  }

  private applyRoster(): void {
    const own = this.connection.tabId()
    const peers: PresencePeer[] = this.roster.peers
      .filter((peer) => peer.tabId !== own)
      .map((peer) => {
        const name = this.nameOf(peer.userId)
        return {
          tabId: peer.tabId,
          userId: peer.userId,
          name,
          initials: presenceInitials(name),
          color: presenceColor(peer.userId),
          readOnly: peer.readOnly,
          views: viewsOf(peer.state),
        }
      })
    const self = this.roster.peers.find((peer) => peer.tabId === own)
    if (self) this.readOnly = self.readOnly
    this.presence.setPeers(peers)
    this.setStatus({
      role: !own ? null : this.readOnly ? 'viewer' : this.isSaver() ? 'saver' : 'editor',
    })
  }

  private nameOf(userId: string): string {
    return this.options.memberName?.(userId) || userId
  }

  /** This tab's page and pointer out (LD5): presence on change, a pointer only to company. */
  private presenceChanged(): void {
    if (this.stopped || this.connection.status().state !== 'open') return
    const snapshot = this.presence.getSnapshot()
    const views = JSON.stringify(snapshot.localViews)
    if (views !== this.sentViews) {
      this.sentViews = views
      this.connection.presence({ views: [...snapshot.localViews] })
    }
    const pointer = snapshot.localPointer
    if (this.pointerView && this.pointerView !== pointer?.view) {
      this.connection.pointer(this.pointerView, null)
      this.pointerView = null
    }
    if (pointer && this.presence.someoneIn(pointer.view)) {
      this.connection.pointer(pointer.view, [...pointer.point] as [number, number, number])
      this.pointerView = pointer.view
    }
  }

  // --- The connection (LD7) ---------------------------------------------------------------------

  private connectionChanged(): void {
    if (this.stopped) return
    const state = this.connection.status().state
    const open = state === 'open'
    this.presence.setConnected(open)
    if (open) {
      this.everOpen = true
      this.clearOfflineTimer()
      this.removeViewOnly(PDF_LIVE_OFFLINE_VIEW_ONLY)
      this.sentViews = null
      this.presenceChanged()
    } else if (this.offlineTimer === null)
      this.offlineTimer = this.timers.setTimeout(() => {
        this.offlineTimer = null
        if (!this.stopped && this.connection.status().state !== 'open')
          this.addViewOnly(PDF_LIVE_OFFLINE_VIEW_ONLY)
      }, OFFLINE_VIEW_ONLY_MS)
    this.setStatus({
      connection: open
        ? 'open'
        : state === 'closed'
          ? 'closed'
          : this.everOpen
            ? 'reconnecting'
            : 'connecting',
    })
  }

  private clearOfflineTimer(): void {
    if (this.offlineTimer === null) return
    this.timers.clearTimeout(this.offlineTimer)
    this.offlineTimer = null
  }

  private addViewOnly(reason: string): void {
    const before = this.firstViewOnly()
    this.viewOnlyReasons.add(reason)
    this.viewOnlyChanged(before)
  }
  private removeViewOnly(reason: string): void {
    const before = this.firstViewOnly()
    this.viewOnlyReasons.delete(reason)
    this.viewOnlyChanged(before)
  }
  private firstViewOnly(): string | null {
    return this.viewOnlyReasons.values().next().value ?? null
  }
  private viewOnlyChanged(before: string | null): void {
    const now = this.firstViewOnly()
    if (now === before) return
    this.options.setViewOnly(now)
    this.setStatus({ viewOnly: now })
  }

  // --- Saving (LD6) -----------------------------------------------------------------------------

  private isSaver(): boolean {
    const own = this.connection.tabId()
    return !!own && !this.readOnly && this.roster.saverTabId === own
  }

  private seqChanged(): void {
    if (this.stopped || !this.isSaver() || this.checkpointSeq === null) {
      this.clearSaveTimer()
      return
    }
    const behind = (this.sessionValue.seq ?? 0) - this.checkpointSeq
    if (behind <= 0) return
    if (behind >= SAVE_AFTER_BATCHES) void this.save()
    else if (this.saveTimer === null)
      this.saveTimer = this.timers.setTimeout(() => {
        this.saveTimer = null
        void this.save()
      }, SAVE_AFTER_MS)
  }

  private clearSaveTimer(): void {
    if (this.saveTimer === null) return
    this.timers.clearTimeout(this.saveTimer)
    this.saveTimer = null
  }

  private saveIfSaver(): Promise<void> {
    return this.isSaver() ? this.save() : Promise.resolve()
  }

  /** The saver writes the room's numbered PDF as a revision and checkpoints it; one at a time. */
  private save(final = false): Promise<void> {
    if (this.saving) {
      this.saveAgain = true
      return this.saving
    }
    this.clearSaveTimer()
    const tab = this.connection.tabId()
    const seq = this.sessionValue.seq ?? 0
    if (!tab || (this.checkpointSeq !== null && seq <= this.checkpointSeq)) return Promise.resolve()
    const document = this.sessionValue.confirmedDocument
    this.saving = (async () => {
      try {
        const revisionId = await this.options.saveRevision(document, tab, seq)
        this.connection.checkpoint(seq, revisionId)
        this.checkpointSeq = Math.max(this.checkpointSeq ?? 0, seq)
        this.revision = revisionId
      } catch {
        // Kept in the room's log; tried again later.
        if (!this.stopped && !final && this.saveTimer === null)
          this.saveTimer = this.timers.setTimeout(() => {
            this.saveTimer = null
            void this.save()
          }, SAVE_RETRY_MS)
      } finally {
        this.saving = null
        if (this.saveAgain && !final) {
          this.saveAgain = false
          this.seqChanged()
        }
      }
    })()
    return this.saving
  }

  // --- Large edits (LD8) ------------------------------------------------------------------------

  private onTooLarge(clientSeq: number): void {
    const tab = this.connection.tabId()
    if (!tab || this.largeEdit) return
    const document = this.history.currentDocument
    const baseSeq = this.sessionValue.seq ?? 0
    this.largeEdit = { clientSeq }
    this.sessionValue.hold()
    this.addViewOnly(PDF_LIVE_LARGE_EDIT_VIEW_ONLY)
    this.options.saveRevision(document, tab, null).then(
      (revisionId) => {
        if (this.largeEdit?.clientSeq !== clientSeq || this.stopped) return
        this.revision = revisionId
        this.connection.replace(clientSeq, baseSeq, revisionId)
      },
      (error: unknown) => {
        this.options.notices.warning(
          pdfDroppedNotice(1, error instanceof Error ? error.message : 'It could not be saved.'),
        )
        this.endLargeEdit()
      },
    )
  }

  private endLargeEdit(): void {
    if (!this.largeEdit) return
    this.largeEdit = null
    this.removeViewOnly(PDF_LIVE_LARGE_EDIT_VIEW_ONLY)
    this.run(() => this.sessionValue.resume())
  }

  /** The room numbered this tab's large edit as `seq`: the session starts again on it. */
  private ownReplaceNumbered(seq: number, revisionId: string): void {
    this.largeEdit = null
    this.revision = revisionId
    this.checkpointSeq = seq
    const clientId = this.sessionValue.clientId
    this.sessionValue.close()
    this.sessionValue = this.newSession(seq, clientId)
    this.shown = this.history.currentDocument
    this.removeViewOnly(PDF_LIVE_LARGE_EDIT_VIEW_ONLY)
    if (this.connection.status().state === 'open') this.run(() => this.sessionValue.connected())
  }

  private setStatus(patch: Partial<PdfLiveStatus>): void {
    const next = { ...this.statusValue, ...patch }
    if (
      next.connection === this.statusValue.connection &&
      next.role === this.statusValue.role &&
      next.viewOnly === this.statusValue.viewOnly
    )
      return
    this.statusValue = next
    for (const listener of [...this.listeners]) listener()
  }
}
