/**
 * A tab's session for a document that merges by replay: the bridge between the document's history
 * and its room, beside the field-merge `../session.ts`. No sockets and no timers: the transport
 * hands it the room's messages and its `connected` and `disconnected` moments, and it sends through
 * `send`.
 *
 * It holds `confirmed`, the newest numbered document, and a queue of the tab's own edits the room
 * has not numbered yet (`pending`), each with the person's own change (`intent`), the whole result
 * as operations (`ops`) and the documents before and after it. The history's document is
 * `confirmed` with the pending edits on top.
 *
 * - **One message is in flight at a time**, and only one made on `confirmed` exactly: the room
 *   numbers a batch only on its head. It carries the first pending edit and, as a chain, the ones
 *   after it (each was made on the one before); edits made while it is in flight wait.
 * - **The room numbers the tab's batch:** `confirmed` becomes the document the history already
 *   holds for it (the same objects, never a rebuilt copy), and the next batch goes out as it is.
 * - **Another tab's batch arrives:** it goes into `confirmed` (`applyBatch`). Pending edits are now
 *   behind: the history is set to `confirmed` and each `intent` is replayed in order through the
 *   reconcilers and validation; an edit that cannot be kept is dropped with a `dropped` event.
 * - **`replay-behind`:** the room refused the batch in flight; once the tab holds the room's head,
 *   the (replayed) first batch is sent again. The numbered batches may come before or after it.
 * - **`hold` and `resume`** (a drag, LD3): other tabs' batches wait and are taken together.
 * - **Catching up:** while the tab knows the room's head is further on (`replay-joined`,
 *   `replay-behind`), numbered batches are gathered and taken together when the head is reached,
 *   so each pending edit is replayed once and not once per batch.
 * - **A dropped edit** (LD2, LD4): its undo step goes with it (`ReplayHistory.dropStep`), and a later
 *   pending edit built on it (`builtOn`: it set the same field, or changed or named a record the
 *   dropped one added or removed) is dropped too, without a replay, its event naming the first one
 *   (`causeClientSeq`).
 * - **Not knowing its `seq`** (`sinceSeq: null`: the tab opened a saved revision): the join says so
 *   and the session takes the room's answer (`replay-joined.fromSeq`; absent, 0: the whole log
 *   follows). Edits made before that queue as always. Once it knows its `seq`, a `fromSeq` that
 *   differs is ignored: lower, the batches it already has are skipped as repeats; higher, the room
 *   cannot serve the tab from its log and says so with a resync, which the app handles.
 */
import { diffDocuments } from '../diff'
import type { LiveOp, LiveSpec } from '../ops'
import { applyBatch, REPLAY_ENGINE } from './apply-into'
import { builtOn, changedBy, editReads, type Footprint, footprint, overwrites } from './reads'
import {
  type ReplayClientMessage,
  type ReplayHistory,
  type ReplayKind,
  type ReplayNumberedMessage,
  ReplayRefused,
  type ReplayServerMessage,
  type ReplaySessionEvent,
} from './types'

export interface ReplaySessionOptions<D extends object> {
  kind: ReplayKind<D>
  history: ReplayHistory<D>
  send: (message: ReplayClientMessage) => void
  clientId: string
  /**
   * The `seq` the history's document holds; null when the tab holds a saved revision only and the
   * room tells it (`replay-joined.fromSeq`).
   */
  sinceSeq: number | null
  onEvent?: (event: ReplaySessionEvent) => void
  /** Milliseconds, for `replayed.ms`. */
  now?: () => number
}

/** The most edits one message carries (the first and those in `then`). */
const MAX_CHAIN = 64

/** One local edit the room has not numbered. */
interface PendingBatch<D> {
  clientSeq: number
  /** The person's own change, for a replay. */
  intent: readonly LiveOp[]
  /** The whole change from `before` to `after`, for the other tabs. */
  ops: LiveOp[]
  before: D
  after: D
  /**
   * The history's document right after the edit, as first made (replays do not move it): how the
   * history finds the edit's undo step (`ReplayHistory.dropStep`).
   */
  origin: D
  /** A session's Finish (`ReplayHistory.lastIntentGuarded`): refused, not overwritten, on replay. */
  guarded?: boolean
}

/** The notice of an edit dropped because it was built on an earlier dropped one (LD2). */
export const BUILT_ON_DROPPED = 'It was made on an earlier edit of yours that was not kept.'
/** The notice of a session's Finish whose element somebody else changed or deleted (LD3). */
export const SESSION_FINISH_OVERTAKEN =
  'Somebody else changed what you were editing while you edited it.'

/** The revision a document is and the one it came from, where its kind has them. */
const revisionOf = (document: object, key: 'revisionId' | 'parentRevisionId'): unknown =>
  (document as Record<string, unknown>)[key]

export class ReplaySession<D extends object> {
  private readonly spec: LiveSpec
  private readonly history: ReplayHistory<D>
  private readonly send: (message: ReplayClientMessage) => void
  private readonly onEvent: (event: ReplaySessionEvent) => void
  private readonly now: () => number
  readonly clientId: string
  private confirmed: D
  /** The history's document when the session last looked. */
  private seen: D
  /**
   * The document the next local edit is made on: `confirmed` with the pending edits, by identity
   * (a new revision of the same content does not move it, so the batches stay a chain).
   */
  private known: D
  private seqValue: number
  /** The session knows the `seq` its document holds (`sinceSeq`, or the room's `fromSeq`). */
  private seqKnown: boolean
  private pending: PendingBatch<D>[] = []
  private nextClientSeq = 1
  /** The `clientSeq` sent and not answered yet. */
  private inFlight: { first: number; last: number } | null = null
  /** The room has the tab (`replay-joined`). */
  private joined = false
  /** The room's head the tab must hold before it sends again (`replay-joined`, `replay-behind`). */
  private catchUpTo = 0
  private holding = false
  /** A burst is being received (`receiveAll`): its numbered batches are taken at its end. */
  private gathering = false
  /** Numbered batches waiting for `resume`, in the room's order. */
  private waiting: ReplayNumberedMessage[] = []
  /** Dropped guarded edits the person may still keep (`keep`), by `clientSeq`. */
  private keepable = new Map<number, readonly LiveOp[]>()
  private closed = false

  constructor(options: ReplaySessionOptions<D>) {
    this.spec = options.kind.spec
    this.history = options.history
    this.send = options.send
    this.onEvent = options.onEvent ?? (() => {})
    this.now = options.now ?? (() => Date.now())
    this.clientId = options.clientId
    this.seqValue = options.sinceSeq ?? 0
    this.seqKnown = options.sinceSeq !== null
    this.seen = this.history.currentDocument
    this.known = this.seen
    this.confirmed = this.seen
    this.history.setReplayKind(options.kind, REPLAY_ENGINE)
  }

  /** The newest numbered document this tab holds. */
  get confirmedDocument(): D {
    return this.confirmed
  }
  /** The `seq` the confirmed document holds (0 until the room told it, `knowsSeq`). */
  get seq(): number {
    return this.seqValue
  }
  /** Whether the session knows its `seq` (it started with one, or the room answered the join). */
  get knowsSeq(): boolean {
    return this.seqKnown
  }
  /** Edits not numbered yet. */
  get pendingCount(): number {
    return this.pending.length
  }

  /** The transport is open: join the room, which sends the batches after `sinceSeq`. */
  connected(): void {
    if (this.closed) return
    this.joined = false
    this.inFlight = null
    this.send({
      type: 'replay-join',
      clientId: this.clientId,
      sinceSeq: this.seqKnown ? this.lastSeq() : null,
    })
  }

  /** The transport dropped: edits queue until the room has the tab back. */
  disconnected(): void {
    this.joined = false
    this.inFlight = null
    // What was gathered on the way to the room's head is shown now: the rest may be long in coming.
    if (!this.holding && !this.closed) {
      this.noteLocalChange()
      this.takeWaiting()
    }
  }

  /** Ends the session: the history captures no intents and Undo goes back to snapshots. */
  close(): void {
    if (this.closed) return
    this.closed = true
    this.joined = false
    this.history.setReplayKind(null)
  }

  /** Call after every commit, Undo and Redo. */
  noteLocalChange(): void {
    if (this.closed) return
    const current = this.history.currentDocument
    if (current === this.seen) return
    // The history's intent is that of its last step: it stands for the whole change only when
    // that step led from the document last seen to this one. Otherwise the whole change is replayed.
    const oneStep = revisionOf(current, 'parentRevisionId') === revisionOf(this.seen, 'revisionId')
    const before = this.known
    // The step's own operations when the history has them; else the documents are compared.
    const ops =
      (oneStep && before === this.seen ? this.history.stepOps?.(before, current) : null) ??
      diffDocuments(this.spec, before, current)
    this.seen = current
    if (!ops.length) return
    this.known = current
    const intent = (oneStep ? this.history.lastIntent : null) ?? ops
    const guarded = oneStep && !!this.history.lastIntentGuarded
    this.pending.push({
      ...(guarded ? { guarded } : {}),
      clientSeq: this.nextClientSeq++,
      intent,
      ops,
      before,
      after: current,
      origin: current,
    })
    this.flush()
  }

  /**
   * The room refused the batch `clientSeq` for good (`replay-refused`, the protocol's
   * `live-refused`): it is dropped with `reason` (and its Undo step), the pending edits built on
   * it with it, and the rest are replayed on the confirmed document and sent, so the queue does
   * not stall with it in flight. Nothing when it is not pending (numbered or dropped already).
   */
  refused(clientSeq: number, reason: string): void {
    if (this.closed) return
    if (this.inFlight && clientSeq >= this.inFlight.first && clientSeq <= this.inFlight.last)
      this.inFlight = null
    this.noteLocalChange()
    if (!this.pending.some((batch) => batch.clientSeq === clientSeq)) return
    this.take([], { clientSeq, reason })
    this.flush()
  }

  /**
   * "Keep yours" (LD3): the dropped session Finish `clientSeq` (a `dropped` event with
   * `refusal.sketch`) applied again as a new edit of the person's, which now wins where it
   * overlaps. False when there is none to keep or the history refused it.
   */
  keep(clientSeq: number): boolean {
    const intent = this.keepable.get(clientSeq)
    if (!intent || this.closed || !this.history.keep) return false
    this.keepable.delete(clientSeq)
    const result = this.history.keep(intent)
    this.noteLocalChange()
    return result.status === 'committed'
  }

  /** A gesture or edit is under way: remote batches wait until `resume` (LD3). */
  hold(): void {
    this.holding = true
  }
  resume(): void {
    if (!this.holding) return
    this.holding = false
    if (this.closed) return
    this.noteLocalChange()
    this.takeWaiting()
    this.flush()
  }

  /** The gathered batches into the document, when there are any. */
  private takeWaiting(): void {
    const waiting = this.waiting
    this.waiting = []
    if (waiting.length) this.take(waiting)
  }

  /**
   * Messages that arrived together (LD3: remote batches are gathered and applied together): the
   * numbered batches among them go into the document as one, so each pending edit is replayed once
   * for the burst and not once per batch.
   */
  receiveAll(messages: readonly ReplayServerMessage[]): void {
    if (this.closed) return
    this.gathering = true
    try {
      for (const message of messages) this.receive(message)
    } finally {
      this.gathering = false
    }
    if (!this.holding && this.lastSeq() >= this.catchUpTo) this.takeWaiting()
    this.flush()
  }

  receive(message: ReplayServerMessage): void {
    if (this.closed) return
    switch (message.type) {
      case 'replay-joined':
        this.joined = true
        if (!this.seqKnown) {
          // Nothing numbered arrives before the join's answer, so nothing was taken on a guess.
          this.seqValue = message.fromSeq ?? 0
          this.seqKnown = true
        }
        this.catchUpTo = Math.max(this.catchUpTo, message.headSeq)
        this.flush()
        return
      case 'replay-refused':
        this.refused(message.clientSeq, message.reason)
        return
      case 'replay-behind':
        if (message.clientSeq === this.inFlight?.first) this.inFlight = null
        this.catchUpTo = Math.max(this.catchUpTo, message.headSeq)
        this.flush()
        return
      case 'replay-numbered': {
        const last = this.lastSeq()
        if (message.seq <= last) return
        if (message.seq !== last + 1) {
          // A gap: ask once for the batches from where this tab is.
          if (this.joined) this.connected()
          return
        }
        this.noteLocalChange()
        const first = this.pending[0]
        if (
          message.clientId === this.clientId &&
          first?.clientSeq === message.clientSeq &&
          first.before === this.confirmed &&
          !this.waiting.length
        ) {
          // The tab's own batch, numbered on the document it was made on: that document's result
          // is the one the history holds already.
          this.confirmed = first.after
          this.seqValue = message.seq
          this.pending.shift()
          if (this.inFlight && message.clientSeq >= this.inFlight.last) this.inFlight = null
          this.flush()
          return
        }
        // Gathered while a gesture is under way, and while the tab knows the room is further on
        // (after joining, or a `replay-behind`): the pending edits are then replayed once, on the
        // room's head, not once for every batch on the way there.
        this.waiting.push(message)
        if (!this.holding && !this.gathering && message.seq >= this.catchUpTo) this.takeWaiting()
        this.flush()
        return
      }
    }
  }

  /** The last `seq` the tab has, the batches waiting for `resume` included. */
  private lastSeq(): number {
    return this.waiting.length ? this.waiting[this.waiting.length - 1].seq : this.seqValue
  }

  /** Sends the first pending batch when the room can number it. */
  private flush(): void {
    const first = this.pending[0]
    if (
      !first ||
      !this.joined ||
      this.inFlight !== null ||
      this.waiting.length ||
      this.seqValue < this.catchUpTo ||
      first.before !== this.confirmed
    )
      return
    // The edits after it go along while each was made on the one before (`ReplayBatchMessage.then`).
    const then: { clientSeq: number; ops: LiveOp[] }[] = []
    for (let i = 1; i < this.pending.length && i < MAX_CHAIN; i++) {
      if (this.pending[i].before !== this.pending[i - 1].after) break
      then.push({ clientSeq: this.pending[i].clientSeq, ops: this.pending[i].ops })
    }
    this.inFlight = {
      first: first.clientSeq,
      last: then.length ? then[then.length - 1].clientSeq : first.clientSeq,
    }
    this.send({
      type: 'replay-batch',
      clientSeq: first.clientSeq,
      baseSeq: this.seqValue,
      ops: first.ops,
      ...(then.length ? { then } : {}),
    })
  }

  /**
   * Numbered batches of the room, in order, into `confirmed` and the history: one `applyBatch`, one
   * `applyConfirmed`, and one replay of every pending edit on the result.
   */
  private take(
    messages: readonly ReplayNumberedMessage[],
    refusal?: { clientSeq: number; reason: string },
  ): void {
    const confirmed = messages.length
      ? applyBatch(
          this.spec,
          this.confirmed,
          messages.flatMap((message) => message.ops),
        )
      : this.confirmed
    if (messages.length) this.seqValue = messages[messages.length - 1].seq
    // A batch of the tab's own that did not come the short way: it is in `confirmed` now.
    const own = new Set(
      messages.filter((message) => message.clientId === this.clientId).map((m) => m.clientSeq),
    )
    const behind = own.size
      ? this.pending.filter((batch) => !own.has(batch.clientSeq))
      : this.pending
    const flight = this.inFlight
    if (flight && [...own].some((clientSeq) => clientSeq >= flight.last)) this.inFlight = null
    // What may differ between the history's document (`confirmed` and the pending edits on top) and
    // the new one: the pending edits' records and the batches'. Unknown when the history moved
    // since the session last looked.
    const touched =
      this.history.currentDocument === this.seen
        ? [...this.pending.flatMap((batch) => batch.ops), ...messages.flatMap((m) => m.ops)]
        : undefined
    let base = this.history.applyConfirmed(confirmed, touched)
    this.confirmed = base
    this.pending = []
    const others = messages.filter((message) => message.clientId !== this.clientId)
    const remote = others.flatMap((message) => message.ops)
    const batches = others.map(({ userId, seq, ops }) => ({ userId, seq, ops }))
    /** The edits dropped so far, with what they wrote and the first of their chain. */
    const dropped: { batch: PendingBatch<D>; wrote: Footprint; cause: number }[] = []
    const drop = (
      batch: PendingBatch<D>,
      errors: string[],
      refusal?: ReplayRefused,
      cause?: number,
    ) => {
      dropped.push({ batch, wrote: footprint(batch.intent), cause: cause ?? batch.clientSeq })
      this.onEvent({
        type: 'dropped',
        clientSeq: batch.clientSeq,
        errors,
        ...(refusal ? { refusal } : {}),
        ...(cause !== undefined ? { causeClientSeq: cause } : {}),
      })
    }
    const theirs = footprint(remote)
    for (const batch of behind) {
      if (batch.clientSeq === refusal?.clientSeq) {
        drop(batch, [refusal.reason], new ReplayRefused('invalid', refusal.reason, []))
        continue
      }
      if (batch.guarded && remote.length) {
        const ids = overwrites(footprint(batch.intent), theirs)
        if (ids.length) {
          const by = changedBy(batches, ids)
          const refused = new ReplayRefused('conflict', SESSION_FINISH_OVERTAKEN, ids, by, true)
          this.keepable.set(batch.clientSeq, batch.intent)
          drop(batch, [SESSION_FINISH_OVERTAKEN], refused)
          continue
        }
      }
      if (dropped.length) {
        const reads = editReads(batch.intent)
        let ids: string[] = []
        const earlier = dropped.find((entry) => (ids = builtOn(reads, entry.wrote)).length)
        if (earlier) {
          const refusal = new ReplayRefused('gone', BUILT_ON_DROPPED, ids)
          drop(batch, [BUILT_ON_DROPPED], refusal, earlier.cause)
          continue
        }
      }
      const started = this.now()
      const result = this.history.replay(batch.intent, {
        madeOn: batch.before,
        remote,
        ops: batch.ops,
        batches,
      })
      if (result.status === 'rejected') {
        drop(batch, result.errors, result.refusal)
        continue
      }
      const ops =
        result.status === 'committed'
          ? (this.history.stepOps?.(base, result.document) ??
            diffDocuments(this.spec, base, result.document))
          : []
      if (result.status === 'no-change' || !ops.length) {
        // Nothing left to send: the newer document already holds the change. Said, never silent.
        this.onEvent({ type: 'absorbed', clientSeq: batch.clientSeq, notes: result.notes })
        continue
      }
      this.pending.push({ ...batch, ops, before: base, after: result.document })
      base = result.document
      this.onEvent({
        type: 'replayed',
        clientSeq: batch.clientSeq,
        notes: result.notes,
        ms: this.now() - started,
      })
    }
    // The dropped edits' undo steps, newest first: an Undo and the Redo after it, both dropped,
    // leave the step where it was.
    for (let i = dropped.length - 1; i >= 0; i--) this.history.dropStep?.(dropped[i].batch.origin)
    this.known = base
    this.seen = this.history.currentDocument
    for (const message of messages)
      if (message.clientId !== this.clientId)
        this.onEvent({ type: 'remote', userId: message.userId, seq: message.seq })
  }
}
