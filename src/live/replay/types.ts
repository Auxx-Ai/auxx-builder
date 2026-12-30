/**
 * Replay merging: the second way a live document merges, beside the field merge of
 * `src/live/session.ts`. A batch counts only on the newest document: the room numbers it when its
 * `baseSeq` is the head, else answers `behind`, and the tab replays the person's own change
 * (`intent`) on the new document through the kind's reconcilers and validation. So every numbered
 * document was reconciled and validated whole.
 *
 * Generic: nothing here knows designs. A kind brings a `ReplayKind`. `LDE-0` proves it with the
 * in-memory `ReplayTestRoom`; `LDE-2` folds these messages into `../protocol.ts` and the server.
 */
import type { LiveOp, LiveSpec } from '../ops'

/** Why one operation of an intent had no effect on the newer document. */
export interface ReplayNote {
  /**
   * `gone`: its record was removed; `renumbered`: an automatic number moved on; `dependents`:
   *  a remove also took records added meanwhile; `kind`: a reason of the kind's own.
   */
  type: 'gone' | 'renumbered' | 'dependents' | 'kind'
  /** Ids of the records concerned. */
  ids: string[]
  detail?: string
}

/** What a replay may know beside the intent, to tell an edit that no longer means what it did. */
export interface ReplayContext<D> {
  /** The document the edit was made on (or last replayed on). */
  madeOn: D
  /** The other tabs' operations numbered since then, in the room's order. */
  remote: readonly LiveOp[]
  /**
   * The edit's whole result as it was sent (its consequences included; the intent is the person's
   * own part of it), when the session has it: what the edit's consequences touched (`./reads.ts`).
   */
  ops?: readonly LiveOp[]
  /** `remote` batch by batch with their authors, to say who changed what (`changedBy`). */
  batches?: readonly { userId: string; seq: number; ops: readonly LiveOp[] }[]
}

export interface ReplayKind<D extends object> {
  readonly spec: LiveSpec
  /**
   * Applies `intent` to `candidate` in place (a history preview's copy-on-write candidate; `base`
   * is the committed document, read only). The history then reconciles and validates. Throws
   * `ReplayRefused` when nothing of the intent can be kept, or when what the edit was worked out
   * from changed meanwhile (`context`) so that its operations would no longer mean it.
   */
  replay(candidate: D, base: D, intent: readonly LiveOp[], context?: ReplayContext<D>): ReplayNote[]
}

/**
 * The whole batch cannot be kept: its records are gone, a typed number is taken, or (`conflict`)
 * somebody else changed what the edit was worked out from.
 */
export class ReplayRefused extends Error {
  /**
   * `by`: the people (`userId`) whose edits caused it, when known, so the notice can name them
   * ("Eva deleted Wall 12", LD2); the message itself says "Somebody else".
   */
  constructor(
    readonly reason: 'gone' | 'taken' | 'invalid' | 'conflict',
    message: string,
    readonly ids: readonly string[] = [],
    readonly by: readonly string[] = [],
    /**
     * A session's Finish (a sketch, Edit Bars) refused because what it was worked out from was
     * changed or deleted meanwhile (LD3): the app asks whether to keep the person's version
     * (`ReplaySession.keep`, or the commit again without `startedOn`).
     */
    readonly sketch?: boolean,
  ) {
    super(message)
    this.name = 'ReplayRefused'
  }
}

export type ReplayResult<D> =
  | { status: 'committed'; document: D; notes: ReplayNote[] }
  | { status: 'no-change'; notes: ReplayNote[] }
  | { status: 'rejected'; errors: string[]; refusal?: ReplayRefused }

/**
 * The operation functions a history in replay mode works with. `src/shell` may not import
 * `src/live` (`shell-only-shared`), so they are handed over with the kind: `REPLAY_ENGINE`
 * (`./apply-into.ts`), which `ReplaySession` passes for its history.
 */
export interface ReplayEngine {
  /** `diffDocuments`. */
  diff(spec: LiveSpec, before: object, after: object): LiveOp[]
  /**
   * Undo and Redo: the change from `from` to `to` applied in place to `candidate` wherever it still
   * holds `from`'s value (`applyChangeInto`); returns the operations applied.
   */
  change(spec: LiveSpec, candidate: object, from: object, to: object): LiveOp[]
  /**
   * The ids of the records `ops` set fields of or remove whose value there differs between `from`
   * and `to` (`changedSince`): a session's Finish worked out from `from` (`CommitOptions.startedOn`).
   */
  changedSince?(spec: LiveSpec, ops: readonly LiveOp[], from: object, to: object): string[]
}

/** What the session needs of a `DocumentHistory` in replay mode. */
export interface ReplayHistory<D extends object> {
  readonly currentDocument: D
  /**
   * While set, every edit's own change is kept beside its commit: the operations from the
   * committed document to the candidate **before** the reconcilers run. Null turns it off.
   */
  setReplayKind(kind: ReplayKind<D> | null, engine?: ReplayEngine): void
  /** The intent of the last commit, Undo or Redo; null when none was captured. */
  readonly lastIntent: readonly LiveOp[] | null
  /**
   * Replaces the current document with one the room numbered (so already reconciled and
   * validated): no undo step, undo steps kept, and it counts as validated where it is saved.
   * `touched`: operations that name every record that may differ between the current document
   * and `document` (the tab's pending edits and the batches taken); with them the history reports
   * the change as a change set built from those records (indexes roll by it) instead of leaving
   * its readers to compare the two documents.
   */
  applyConfirmed(document: D, touched?: readonly LiveOp[]): D
  /**
   * Replays `intent` on the current document through the reconcilers and validation and commits it
   * without a new undo step (the person's own step stays).
   */
  replay(intent: readonly LiveOp[], context?: ReplayContext<D>): ReplayResult<D>
  /**
   * Optional: the operations of the history's own step from `from` to `to`, at the cost of what
   * the step touched; null when it does not know that step (the session then diffs the two).
   */
  stepOps?(from: D, to: D): LiveOp[] | null
  /**
   * Optional: the edit that made `document` (a commit, Undo or Redo, as the history's document
   * right after it) was dropped and never counted (LD4): its undo step goes (a commit's), or goes
   * back where it was (an Undo's or Redo's), and Redo steps built on it are cleared. False when the
   * history does not know that step.
   */
  dropStep?(document: D): boolean
  /**
   * Optional: whether `lastIntent` is guarded (a session's Finish worked out from the session's
   * start, `CommitOptions.startedOn`): a replay after somebody else changed the same fields or
   * removed the record is refused with `sketch: true` instead of "the later one wins".
   */
  readonly lastIntentGuarded?: boolean
  /**
   * Optional: "keep yours" (LD3): a dropped edit's `intent` applied again to the current document
   * as a new edit of the person's, with an undo step, where it now wins.
   */
  keep?(intent: readonly LiveOp[]): { status: string }
}

export interface ReplayJoinMessage {
  type: 'replay-join'
  clientId: string
  /** Null: the tab holds a saved revision only; the room answers the `seq` it holds (`fromSeq`). */
  sinceSeq: number | null
}
export interface ReplayBatchMessage {
  type: 'replay-batch'
  clientSeq: number
  /** The `seq` of the document the batch was made on. */
  baseSeq: number
  /** The whole result, for the other tabs (consequences included). */
  ops: LiveOp[]
  /**
   * The tab's next edits, each made on the one before (a chain): the room numbers them with the
   * first, one after the other with no other tab's batch between, or none of them (`behind`). So
   * a tab that comes back with many edits does not have each one overtaken in turn.
   */
  then?: { clientSeq: number; ops: LiveOp[] }[]
}
export type ReplayClientMessage = ReplayJoinMessage | ReplayBatchMessage

export interface ReplayJoinedMessage {
  type: 'replay-joined'
  headSeq: number
  /**
   * The `seq` the tab's document holds (the batches after it follow). A session that did not know
   * its `seq` (`sinceSeq: null`) takes it; otherwise it equals what the session sent.
   */
  fromSeq?: number
}
export interface ReplayNumberedMessage {
  type: 'replay-numbered'
  seq: number
  clientId: string
  clientSeq: number
  userId: string
  ops: LiveOp[]
}
/** Not numbered: take the batches up to `headSeq`, replay, send again. The place is held a while. */
export interface ReplayBehindMessage {
  type: 'replay-behind'
  clientSeq: number
  headSeq: number
}
/**
 * The room refused a batch for good (`live-refused`: a viewer's, an invalid one, too many
 * operations): the tab drops it, and what was built on it, and sends the rest (`ReplaySession.refused`).
 */
export interface ReplayRefusedMessage {
  type: 'replay-refused'
  clientSeq: number
  reason: string
}
export type ReplayServerMessage =
  | ReplayJoinedMessage
  | ReplayNumberedMessage
  | ReplayBehindMessage
  | ReplayRefusedMessage

export type ReplaySessionEvent =
  | { type: 'remote'; userId: string; seq: number }
  /** An edit was replayed on a newer document (`ms`: the time its replay took). */
  | { type: 'replayed'; clientSeq: number; notes: ReplayNote[]; ms: number }
  /**
   * Replayed on a newer document, an edit left nothing to send: the document already holds what
   * it wanted (both deleted the same record, both set the same value). It is not numbered.
   */
  | { type: 'absorbed'; clientSeq: number; notes: ReplayNote[] }
  /**
   * An edit could not be kept: tell the person (LD2). Its undo step went with it. `causeClientSeq`:
   * it was built on an earlier edit of this tab that was dropped (the first of such a chain).
   */
  | {
      type: 'dropped'
      clientSeq: number
      errors: string[]
      refusal?: ReplayRefused
      causeClientSeq?: number
    }
