/**
 * A tab's live editing session for one open document: the bridge between the document's
 * `DocumentHistory` and its room. No sockets and no timers: the transport
 * (`src/cloud/room/live-connection.ts`) hands it the room's messages and its `connected` and
 * `disconnected` moments, and it sends through `send`.
 *
 * It holds two documents:
 * - `confirmed`: the saved revision the tab started from with every batch the room numbered, in
 *   the room's order. Every tab's `confirmed` at sequence number n is the same document.
 * - the visible document (the history's): `confirmed` with the tab's own batches the room has not
 *   numbered yet (`pending`) applied on top. When a batch from another tab arrives, it goes into
 *   `confirmed` and the visible document is rebuilt: `confirmed` + `pending`. The room numbers the
 *   pending batches after it, so every tab ends with the same document (the convergence tests).
 *
 * Local edits stay ordinary history commits. After each one (and after Undo and Redo) the host calls
 * `noteLocalChange`, which diffs the history's document against the last one it knew into one
 * batch. Remote batches reach the history through `applyExternal`, which takes no undo step, and
 * the history's Undo and Redo go through `rebaseChange` while the session lasts: they invert the
 * tab's own steps only, field by field, and leave other people's later edits standing.
 *
 * Offline (no transport, or the socket dropped) batches queue in `pending` and are sent again when
 * the room has the tab back (`live-joined`); the room does not number a batch twice. The queue is
 * plain JSON (`pendingBatches`), so a host may keep it with the recovery draft.
 *
 * **A document stored in parts** (`parts`: a project's sheets, of which a tab holds only the loaded
 * ones): an operation of a part the tab does not hold would do nothing to `confirmed`, so it is
 * queued by part with its `seq` instead (`deferred`). When the host loads the part it calls
 * `admit`, which puts the part into `confirmed` and applies what was queued for it after the part's
 * stored `seq` (its checkpoint: `live-parts`, kept per part); `release` takes a part out again (an
 * eviction, never an operation). The saving tab stores the parts changed since its last checkpoint
 * (`partsChangedSince`, loading `deferredParts` first) and reports them with `partsStored`; the
 * room passes that on, and every tab forgets what it queued up to there.
 */
import { applyOps } from './apply'
import { diffDocuments, rebaseChange } from './diff'
import type { Json, JsonObject, LiveOp, LiveSpec } from './ops'
import {
  type LiveClientMessage,
  type LivePartSeqs,
  type LivePeer,
  LIVE_PROTOCOL_VERSION,
  type LiveServerMessage,
} from './protocol'

/**
 * A document stored in parts (see the file comment): which part an operation belongs to (null: the
 * document's own fields, always held) and whether the tab holds a part now.
 */
export interface LiveParts {
  partOf(op: LiveOp): string | null
  holds(part: string): boolean
}

/** What the session needs of a `DocumentHistory` (`src/shell/history/document-history.ts`). */
export interface LiveHistory<D> {
  readonly currentDocument: D
  /** Replaces the current document without an undo step (the room's merged document). */
  applyExternal(document: D): D
  /** Undo and Redo through `rebase` (null: by snapshot again). */
  setRebase(rebase: ((current: D, from: D, to: D) => D) | null): void
}

/** One local edit as the room numbers it. */
export interface LiveBatch {
  clientSeq: number
  ops: LiveOp[]
}

export type LiveSessionEvent =
  | { type: 'remote'; userId: string; seq: number }
  | { type: 'roster'; peers: readonly LivePeer[]; saverTabId: string | null }
  /** The room no longer holds what the tab needs: load `revisionId` and call `reset`. */
  | { type: 'resync'; revisionId: string | null; seq: number }
  /** The room refused a batch; the visible document no longer has it. */
  | { type: 'refused'; clientSeq: number; reason: string }
  | { type: 'state'; state: LiveSessionState }

export type LiveSessionState = 'offline' | 'joining' | 'live'

export interface LiveSessionOptions<D> {
  spec: LiveSpec
  history: LiveHistory<D>
  send: (message: LiveClientMessage) => void
  /** Stable for the session (and for a restored queue). */
  clientId: string
  /** The saved revision the history's document is. */
  revisionId: string
  /** The room's sequence number that revision holds, when known (a resumed session). */
  sinceSeq?: number | null
  /**
   * A queue restored from a recovery draft (`pendingBatches`), already in the history's document,
   * with `base`: the document without it (the room's batches up to `sinceSeq`).
   */
  pending?: readonly LiveBatch[]
  base?: D
  /** The document is stored in parts the tab holds some of (a project's sheets). */
  parts?: LiveParts
  onEvent?: (event: LiveSessionEvent) => void
}

export class LiveSession<D extends object> {
  private readonly spec: LiveSpec
  private readonly history: LiveHistory<D>
  private readonly send: (message: LiveClientMessage) => void
  private readonly onEvent: (event: LiveSessionEvent) => void
  readonly clientId: string
  private revisionId: string
  private confirmed: D
  private known: D
  private seqValue: number | null
  private pending: LiveBatch[]
  private nextClientSeq: number
  private stateValue: LiveSessionState = 'offline'
  private readOnlyValue = false
  private presence: Json = null
  private peerList: readonly LivePeer[] = []
  private saver: string | null = null
  private tab: string | null = null
  private closed = false
  private readonly parts: LiveParts | null
  /** Operations of parts the tab does not hold, by part, in the room's order. */
  private readonly deferred = new Map<string, { seq: number; ops: LiveOp[] }[]>()
  /** The newest stored `seq` of each part the room told of (`live-parts`). */
  private readonly partSeqs = new Map<string, number>()
  /** The last `seq` whose operations changed each part. */
  private readonly touched = new Map<string, number>()

  constructor(options: LiveSessionOptions<D>) {
    this.spec = options.spec
    this.history = options.history
    this.send = options.send
    this.onEvent = options.onEvent ?? (() => {})
    this.parts = options.parts ?? null
    this.clientId = options.clientId
    this.revisionId = options.revisionId
    this.seqValue = options.sinceSeq ?? null
    this.pending = (options.pending ?? []).map((batch) => ({ ...batch, ops: [...batch.ops] }))
    this.nextClientSeq = Math.max(0, ...this.pending.map((batch) => batch.clientSeq)) + 1
    this.known = this.history.currentDocument
    this.confirmed = options.base ?? this.known
    this.history.setRebase((current, from, to) => rebaseChange(this.spec, current, from, to))
  }

  get state(): LiveSessionState {
    return this.stateValue
  }
  /** The room's last sequence number this tab applied; null before the first join. */
  get seq(): number | null {
    return this.seqValue
  }
  get readOnly(): boolean {
    return this.readOnlyValue
  }
  /** The other tabs in the room with what they show (presence). */
  get peers(): readonly LivePeer[] {
    return this.peerList
  }
  get tabId(): string | null {
    return this.tab
  }
  /** Whether this tab saves revisions for the room (`checkpointDocument`). */
  get isSaver(): boolean {
    return this.tab !== null && this.tab === this.saver
  }
  /** The local batches the room has not numbered yet, as plain JSON (the offline queue). */
  pendingBatches(): LiveBatch[] {
    return structuredClone(this.pending)
  }

  /** The transport is open: join the room. */
  connected(): void {
    if (this.closed) return
    this.setState('joining')
    this.send({
      type: 'live-join',
      protocol: LIVE_PROTOCOL_VERSION,
      clientId: this.clientId,
      sinceSeq: this.seqValue,
      revisionId: this.revisionId,
    })
  }

  /** The transport dropped: edits queue until `connected` and the room's `live-joined`. */
  disconnected(): void {
    if (this.closed) return
    this.setState('offline')
    this.tab = null
    this.peerList = []
  }

  /** Ends the session: Undo and Redo go back to snapshots. */
  close(): void {
    if (this.closed) return
    this.noteLocalChange()
    this.closed = true
    this.history.setRebase(null)
    this.setState('offline')
  }

  /** What this tab shows the others (the estimate's `{ lineId, field }`). */
  setPresence(state: Json): void {
    this.presence = state
    if (this.stateValue === 'live') this.send({ type: 'live-presence', state })
  }

  /**
   * Turns whatever changed in the history's document since the session last looked into one
   * batch, and sends it when the room has the tab. Call it after every commit, Undo and Redo.
   */
  noteLocalChange(): void {
    if (this.closed) return
    const current = this.history.currentDocument
    if (current === this.known) return
    const ops = diffDocuments(this.spec, this.known, current)
    this.known = current
    if (!ops.length) return
    const batch: LiveBatch = { clientSeq: this.nextClientSeq++, ops }
    if (this.readOnlyValue) {
      // A viewer's edit (its history should be view only): taken back at once.
      this.refresh()
      this.onEvent({
        type: 'refused',
        clientSeq: batch.clientSeq,
        reason: 'You can only view this document.',
      })
      return
    }
    this.pending.push(batch)
    if (this.stateValue === 'live')
      this.send({ type: 'live-ops', clientSeq: batch.clientSeq, ops: batch.ops })
  }

  /** One message of the room. */
  receive(message: LiveServerMessage): void {
    if (this.closed) return
    switch (message.type) {
      case 'live-joined': {
        this.noteLocalChange()
        if (message.parts) this.notePartSeqs(message.parts)
        this.tab = message.tabId
        this.readOnlyValue = message.readOnly
        if (this.seqValue === null || this.seqValue < message.fromSeq)
          this.seqValue = message.fromSeq
        this.setState('live')
        if (this.readOnlyValue) {
          if (this.pending.length) {
            const dropped = this.pending
            this.pending = []
            this.refresh()
            for (const batch of dropped)
              this.onEvent({
                type: 'refused',
                clientSeq: batch.clientSeq,
                reason: 'You can only view this document.',
              })
          }
        } else
          for (const batch of this.pending)
            this.send({ type: 'live-ops', clientSeq: batch.clientSeq, ops: batch.ops })
        if (this.presence !== null) this.send({ type: 'live-presence', state: this.presence })
        return
      }
      case 'live-ops': {
        const seq = this.seqValue ?? 0
        if (message.seq <= seq) return
        if (message.seq !== seq + 1) {
          // A gap: ask for the batches from where this tab is.
          this.connected()
          return
        }
        this.noteLocalChange()
        this.confirmed = applyOps(this.spec, this.confirmed, this.held(message.seq, message.ops))
        this.seqValue = message.seq
        if (message.clientId === this.clientId)
          this.pending = this.pending.filter((batch) => batch.clientSeq !== message.clientSeq)
        this.refresh()
        if (message.clientId !== this.clientId)
          this.onEvent({ type: 'remote', userId: message.userId, seq: message.seq })
        return
      }
      case 'live-refused': {
        this.noteLocalChange()
        const before = this.pending.length
        this.pending = this.pending.filter((batch) => batch.clientSeq !== message.clientSeq)
        if (this.pending.length !== before) this.refresh()
        this.onEvent({ type: 'refused', clientSeq: message.clientSeq, reason: message.reason })
        return
      }
      case 'live-resync':
        this.onEvent({ type: 'resync', revisionId: message.revisionId, seq: message.seq })
        return
      case 'live-roster':
        this.saver = message.saverTabId
        this.peerList = message.peers.filter((peer) => peer.tabId !== this.tab)
        this.onEvent({ type: 'roster', peers: this.peerList, saverTabId: message.saverTabId })
        return
      case 'live-parts':
        this.notePartSeqs(message.parts)
        return
      case 'live-error':
        return
    }
  }

  /**
   * Of `ops` (batch `seq`), those of parts the tab holds (and of no part); the others queued by
   * part, unless the part is already stored past `seq`.
   */
  private held(seq: number, ops: readonly LiveOp[]): LiveOp[] {
    const parts = this.parts
    if (!parts) return [...ops]
    const held: LiveOp[] = []
    for (const op of ops) {
      const part = parts.partOf(op)
      if (part === null) {
        held.push(op)
        continue
      }
      this.touched.set(part, seq)
      if (parts.holds(part)) {
        held.push(op)
        continue
      }
      if (seq <= (this.partSeqs.get(part) ?? -1)) continue
      const queue = this.deferred.get(part) ?? []
      const last = queue[queue.length - 1]
      if (last && last.seq === seq) last.ops.push(op)
      else queue.push({ seq, ops: [op] })
      this.deferred.set(part, queue)
    }
    return held
  }

  /** The room's stored `seq` per part: what was queued up to it is in the stored part. */
  private notePartSeqs(parts: LivePartSeqs): void {
    for (const [part, seq] of Object.entries(parts)) {
      if (seq <= (this.partSeqs.get(part) ?? -1)) continue
      this.partSeqs.set(part, seq)
      const queue = this.deferred.get(part)
      if (!queue) continue
      const left = queue.filter((entry) => entry.seq > seq)
      if (left.length) this.deferred.set(part, left)
      else this.deferred.delete(part)
    }
  }

  /**
   * The host loaded `part` (its stored value holding every batch up to `storedSeq`; absent: the
   * room's `seq` for it, else nothing known and everything queued applies). Call it **before** the
   * history's document holds the part: `add` puts the part into a document, the operations queued
   * for it after `storedSeq` are applied on top, and the result reaches the history through
   * `applyExternal` (no undo step, no operation sent).
   */
  admit(part: string, add: (document: D) => D, storedSeq?: number | null): void {
    if (this.closed) return
    this.noteLocalChange()
    const from = storedSeq ?? this.partSeqs.get(part) ?? -1
    let confirmed = add(this.confirmed)
    for (const entry of this.deferred.get(part) ?? [])
      if (entry.seq > from) confirmed = applyOps(this.spec, confirmed, entry.ops)
    this.deferred.delete(part)
    this.confirmed = confirmed
    this.refresh()
  }

  /**
   * The host drops `part` (an eviction, not an edit): `remove` takes it out of a document; the
   * history's document follows through `applyExternal`, and later operations of the part queue
   * again. Call it before the history's document drops it; a part with unnumbered local batches
   * (`hasPending`) should be kept until the room numbers them.
   */
  release(part: string, remove: (document: D) => D): void {
    if (this.closed) return
    this.noteLocalChange()
    this.deferred.delete(part)
    this.confirmed = remove(this.confirmed)
    this.refresh()
  }

  /** Whether an unnumbered local batch touches `part`. */
  hasPending(part: string): boolean {
    const parts = this.parts
    return (
      !!parts && this.pending.some((batch) => batch.ops.some((op) => parts.partOf(op) === part))
    )
  }

  /** Parts the tab does not hold with operations queued for them (the saver loads them first). */
  deferredParts(): string[] {
    return [...this.deferred.keys()]
  }

  /** The parts whose confirmed operations came after `seq`, each with the last such `seq`. */
  partsChangedSince(seq: number): LivePartSeqs {
    const parts: LivePartSeqs = {}
    for (const [part, at] of this.touched) if (at > seq) parts[part] = at
    return parts
  }

  /** The stored `seq` of `part` the room told of, or null. */
  partSeq(part: string): number | null {
    return this.partSeqs.get(part) ?? null
  }

  /**
   * The saving tab stored `parts`, each holding every batch up to its `seq` (a checkpoint per part):
   * told to the room, which tells every tab.
   */
  partsStored(parts: LivePartSeqs): void {
    if (!Object.keys(parts).length) return
    this.notePartSeqs(parts)
    if (this.stateValue === 'live') this.send({ type: 'live-parts', parts })
  }

  /**
   * After `live-resync`: `document` is the saved revision `revisionId`, holding the room's batches
   * up to `seq`. The pending batches are applied on top again and the tab joins once more.
   */
  reset(document: D, revisionId: string, seq: number): void {
    if (this.closed) return
    this.noteLocalChange()
    this.confirmed = document
    this.revisionId = revisionId
    this.seqValue = seq
    // What was queued up to the revision's `seq` is in the stored parts (a project checkpoint is
    // only sent once every part changed up to it is stored).
    for (const [part, queue] of this.deferred) {
      const left = queue.filter((entry) => entry.seq > seq)
      if (left.length) this.deferred.set(part, left)
      else this.deferred.delete(part)
    }
    this.refresh()
    if (this.stateValue !== 'offline') this.connected()
  }

  /**
   * What the saving tab saves: the document every tab agrees on at `seq` (the tab's own unnumbered
   * edits left out). After the save, `checkpointed` tells the room.
   */
  checkpointDocument(): { document: D; seq: number } | null {
    if (this.seqValue === null) return null
    return { document: this.withLocalFields(this.confirmed), seq: this.seqValue }
  }

  /** The saved revision `revisionId` holds every batch up to `seq`. */
  checkpointed(revisionId: string, seq: number): void {
    this.revisionId = revisionId
    if (this.stateValue === 'live') this.send({ type: 'live-checkpoint', seq, revisionId })
  }

  /** `confirmed` + `pending` into the history, when it differs from what the history shows. */
  private refresh(): void {
    const visible = this.withLocalFields(
      applyOps(
        this.spec,
        this.confirmed,
        this.pending.flatMap((batch) => batch.ops),
      ),
    )
    if (diffDocuments(this.spec, this.known, visible).length === 0) return
    this.known = this.history.applyExternal(visible)
  }

  /** `document` with the history's own values of the fields that never sync (`spec.ignore`). */
  private withLocalFields(document: D): D {
    const ignore = this.spec.ignore ?? []
    if (!ignore.length) return document
    const local = this.known as unknown as JsonObject
    const result: JsonObject = { ...(document as unknown as JsonObject) }
    for (const key of ignore) {
      if (Object.hasOwn(local, key)) result[key] = local[key]
      else delete result[key]
    }
    return result as unknown as D
  }

  private setState(state: LiveSessionState): void {
    if (this.stateValue === state) return
    this.stateValue = state
    this.onEvent({ type: 'state', state })
  }
}
