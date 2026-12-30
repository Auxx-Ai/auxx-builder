/**
 * Undo/Redo, previews and edit sessions for one saved document of any kind (P0-c). The document
 * kind supplies what the history cannot know about it through a `DocumentHistoryKind`: how to copy
 * and validate a document, its identity, and the steps that run on every preview candidate.
 * `DesignHistory` (`src/commands/history.ts`) is the design's instance.
 */

import {
  sameRevisionContent,
  sessionChanges,
  type Entry,
  type HistoryDocument,
  type Session,
} from './history-steps'
export type { HistoryDocument } from './history-steps'
import { adopt, adoptUnchanged, newWalk, revertAdoption, sameContent } from './adopt-unchanged'
export { adoptUnchanged, sameJson } from './adopt-unchanged'
import { withDisposableDraft } from './disposable-draft'
import { traceEnd, traceStart } from '../../config/commit-trace'
import {
  committedValid,
  editedCandidates,
  isDataCloneError,
  openedValid,
  reconciledElsewhere,
  shared,
  validatedElsewhere,
  validatedWith,
} from './validated-documents'
export {
  carryValidated,
  editedCandidateOf,
  markValidated,
  samePlainData,
  validatedWith,
  vouchValidated,
} from './validated-documents'
import {
  dropMadeStep,
  isReplayRefusal,
  startedOnRefusal,
  type HistoryOp,
  type HistoryReplayContext,
  type HistoryReplayEngine,
  type HistoryReplayKind,
  type HistoryReplayNote,
  type HistoryReplayRefusal,
  type HistoryReplayResult,
  type StepMade,
} from './replay-mode'
export { SESSION_START_CHANGED } from './replay-mode'
export type * from './replay-mode'

export interface CommandContext {
  policyRevision: string
  ruleRevision: string
}
export type HistoryPreview<D> =
  | {
      status: 'ready'
      operationId: string
      baseRevisionId: string
      sequence: number
      context: CommandContext
      candidate: D
    }
  | {
      status: 'rejected'
      errors: string[]
      /**
       * A model constraint refused the edit (`ConstraintRefusal`): the relations whose release
       * lets it through. `previewReleased` runs the edit again with them released.
       */
      constraintIds?: readonly string[]
    }
  | { status: 'no-change' }
export type HistoryCommitResult<D, C = unknown> =
  /** `changes`: what the commit changed, when the kind supplies a `draft` (IE1). */
  | { status: 'committed'; document: D; changes?: C }
  | { status: 'stale' | 'no-change' }
  /**
   * `refusal`: in replay mode, a commit worked out in a session from a document somebody else has
   * changed since (`CommitOptions.startedOn`): `reason: 'conflict'`, `sketch: true`. The preview
   * stays active, so the app may ask "keep yours?" and commit it again without `startedOn`.
   */
  | { status: 'rejected'; errors: string[]; refusal?: HistoryReplayRefusal }
/**
 * A drag previews its mutation once per pointer move and once more on release. A `'move'` preview
 * skips the whole-document validation, which the picture of a drag does not need; a `'final'`
 * preview (the default) runs it. Everything else is the same in both, so the two give the same
 * candidate. A `'move'` preview can still be committed: `commit` validates it first.
 */
export type PreviewPhase = 'move' | 'final'
export interface PreviewOptions {
  phase?: PreviewPhase
  /**
   * A picture only (a line tool's rubber band between clicks): the mutation may leave out what it
   * derives for the saved document (the rooms of a design, `applyBuildingEdit`), so the candidate
   * is never committed (`commit` answers `stale`); the click prepares the edit again without it.
   * Implies the `'move'` phase.
   */
  draft?: boolean
}
/**
 * `mutate` changes `candidate`, a copy of the committed document; `base` is that document itself,
 * to read and to key what is derived from it, never to change. `options` are the preview's own
 * (`draft`: the mutation may skip derived records).
 */
export type HistoryMutation<D> = (candidate: D, base: D, options?: PreviewOptions) => void

/**
 * A copy-on-write preview candidate: `candidate` is what the edit and the reconcilers change; it
 * copies what they reach, not the whole document.
 */
export interface HistoryDraft<D, C> {
  /** Handed to the edit and the reconcilers to change in place. */
  readonly candidate: D
  /**
   * What differs from the base so far: callable more than once (after the edit, and again after
   * the reconcilers), each time costing what the edit touched.
   */
  changes(): C
  /**
   * The finished document as plain data: unchanged parts are the base's own (frozen) objects,
   * changed ones new plain objects, nothing of the draft's machinery left in it; the base itself
   * when nothing differs. An object it puts in place of the candidate's holds the same values,
   * read alike by any reader (no JSON-alike substitution, so no `AdoptWalk.loose` case). Called
   * once, after the last `changes`; the candidate is not used afterwards.
   */
  finish(): D
}

/** What one kind of document tells its history. `C`: its change set, when it supplies a `draft`. */
export interface DocumentHistoryKind<D extends HistoryDocument, S extends object, C = unknown> {
  /** A deep copy the caller may change. */
  clone(document: D): D
  /** The errors that make a document invalid; empty when it is valid. */
  validate(document: D): string[]
  /**
   * `validate` of a preview candidate that differs from `base`, a document `validate` passed, by
   * `changes` (only with a `draft`; optional): a validation that can may check only what changed.
   * Absent, `validate` runs. A document it passed counts as passed by `validate`
   * (`validatedWith`), so it must give the same errors.
   */
  validateChanges?(document: D, base: D, changes: C): string[]
  /**
   * A copy-on-write candidate of `base` (optional): when present, a preview runs on it instead of
   * a `clone`, and its change set reaches `reconcile`, `validateChanges` and the commit's result.
   */
  draft?(base: D): HistoryDraft<D, C>
  /**
   * The change set from `before` to `after`, two documents that share their unchanged objects
   * (an identity diff); optional, for the change set of Undo and Redo (`lastChanges`).
   */
  diff?(before: D, after: D): C
  /**
   * The change set that undoes `changes` (optional): Undo of a step with a change set reports this
   * instead of a `diff` of the two documents.
   */
  invert?(changes: C): C
  /**
   * The change set of `first` then `second` (optional): a merged step (`CommitOptions.mergeTag`)
   * keeps it, so its Undo and Redo need no `diff` either.
   */
  compose?(first: C, second: C): C
  /** Equality ignoring revision IDs. Undefined requests the full comparison. */
  sameContent?(before: D, after: D): boolean | undefined
  /**
   * Deep-freezes `candidate`, a preview that differs from `base` by `changes`, walking only what
   * changed (optional): the rest is `base`'s own frozen objects, so a large collection one record
   * of which changed is not walked whole. The history's own walk stops at any object already
   * frozen, so what this freezes must be frozen all the way down.
   */
  freezeChanged?(candidate: D, base: D, changes: C): void
  /**
   * Replay mode, with a `draft` (optional): what an edit changed, as two sparse plain documents
   * holding only the fields and records `changes` names (a keyed collection with just those
   * records; a record only in `after` was added, only in `before` removed), read from `base` and
   * from the draft's `candidate` right after the edit. Their difference is the edit's own change
   * (its intent), at the cost of what it touched. The history copies what it keeps of `after`, so
   * the records may be the candidate's own. Absent, the intent of an edit on a draft is the whole
   * difference of the finished document, the reconcilers' work included.
   */
  changedParts?(base: D, candidate: D, changes: C): { before: object; after: object } | undefined
  /**
   * Replay mode (optional): the change set from `before` to `after`, two documents that share their
   * unchanged objects, where `ops` (of the replay kind's spec) name every record that may differ;
   * read from those records only, at the cost of what the operations name. The kind may roll its
   * indexes by it here. Undefined when it cannot tell (the history then reports no change set and
   * readers compare the documents).
   */
  changesOfOps?(before: D, after: D, ops: readonly HistoryOp[]): C | undefined
  /** A new unique id (operation and revision ids). */
  newId(): string
  /** The document's own id, which no command may change. */
  documentId(document: D): string
  /** The rejection when a command changed the document's or revision's identity. */
  identityError: string
  /** The context of a preview or commit that names none. */
  defaultContext: CommandContext
  /**
   * Runs on every preview candidate after the edit (`base` the committed document, `scope` the
   * open session's): the document kind's follow-up steps. `release`: what a "release and continue"
   * retry released, when it released anything. `changes`: what the edit changed, when the kind
   * supplies a `draft`.
   */
  reconcile(
    base: D,
    candidate: D,
    scope: S | undefined,
    release?: readonly string[],
    changes?: C,
  ): void
  /** Releases `ids` on the candidate before a "release and continue" retry runs the edit again. */
  release(candidate: D, ids: readonly string[]): void
  /**
   * The relations whose release lets an edit through, when `error` is a refusal that can be
   * released ("Release constraints and continue"); undefined or empty for any other error.
   */
  refusalIds(error: unknown): readonly string[] | undefined
}

/** JSON-safe undo state for a recoverable editor draft; never part of a document backup. */
export interface DocumentHistorySnapshot<D, S> {
  version: 1
  current: D
  past: Array<{ before: D; after: D; tag?: string }>
  future: Array<{ before: D; after: D; tag?: string }>
  session: Session<S> | null
}
export interface CommitOptions {
  /**
   * A run of small edits that undo as one step (the arrow-key nudge, OF-SEL): the commit joins the
   * last undo step when that step carries the same tag and nothing came after it (no other
   * commit, no Undo or Redo since: the step's result is still the current document) and it lies
   * inside an open edit session's reach. Otherwise it starts a new step with the tag.
   */
  mergeTag?: string
  /**
   * False: a saved change that is no undo step (a PDF note's popup opened or closed, as Acrobat):
   * the document takes it as a new revision, saved and sent live as any commit, while the undo and
   * redo steps stay as they were. Undo of an earlier step then restores that step's own snapshot
   * (with live editing's rebase, only that step's own fields).
   */
  undoable?: false
  /**
   * A name for the undo step (agent edits), read back through `undoLabel` and `redoLabel`.
   * Session-only: snapshots and recovery drafts do not keep it.
   */
  label?: string
  /**
   * Replay mode (sketch and Edit Bars sessions): the document the edit was worked out from, when
   * that was the start of a session held outside the history (a sketch the tool kept while remote
   * edits kept arriving). The commit is refused (`refusal.sketch`) when a field the edit sets, or a
   * record it removes, differs between `startedOn` and the committed document: somebody else
   * changed or deleted it meanwhile. Committed, its intent is **guarded** (`lastIntentGuarded`): a
   * replay of it after another change of the same fields or records is refused alike rather than
   * "the later one wins". Without replay mode it is ignored.
   */
  startedOn?: HistoryDocument
}
/**
 * Adjustable policy: the undo steps one document keeps in a session. Each step holds the document
 * before and after it (consecutive steps share one), so the cap bounds the session's memory; the
 * oldest steps are dropped first. An open edit session's own steps are never dropped.
 */
export const MAX_HISTORY_ENTRIES = 200
/** The most steps `transitionChanges` composes (a take of the room's batches and its replays). */
const MAX_TRANSITION_STEPS = 16

/**
 * History belongs to one document for this session; persistence never serializes it. A document
 * is never changed once it is a candidate, the current one or part of an entry, so these share
 * objects instead of holding copies (see `shared`).
 */
export class DocumentHistory<D extends HistoryDocument, S extends object = object, C = unknown> {
  private current: D
  private past: Entry<D, C>[] = []
  private future: Entry<D, C>[] = []
  private sequence = 0
  private active: Extract<HistoryPreview<D>, { status: 'ready' }> | null = null
  /** The active preview is a `'move'` one: its candidate has not been validated as a whole. */
  private activeUnvalidated = false
  /** The active preview is a `draft` one: shown, never committed. */
  private activeDraft = false
  /** The active preview's change set, when it ran on a `HistoryDraft`. */
  private activeChanges: C | undefined = undefined
  /**
   * What the last change of the current document changed (`lastChanges`): a commit's change set,
   * or a thunk for Undo, Redo and a cancelled session (`DocumentHistoryKind.diff`), run once.
   */
  private last: { changes: C | undefined } | (() => C | undefined) | null = null
  private transitions = new WeakMap<D, { from: WeakRef<D>; changes: C }>()
  /**
   * Open edit session: the `past`/`future` lengths at entry, which Undo/Redo cannot cross, and the
   * scope every reconciler is given while it is open. `floor`: the `past` length Undo stops at
   * instead, once the session's entry commits are pinned (`pinSession`).
   */
  private session: Session<S> | null = null
  /**
   * The last edit a model constraint refused, for "Release constraints and continue"
   * (`previewReleased`); forgotten by the next preview, commit, Undo, Redo and at a session's
   * start and end.
   */
  protected refused: {
    mutate: HistoryMutation<D>
    context: CommandContext
    options: PreviewOptions
    constraintIds: readonly string[]
    /** What an earlier `previewReleased` of this edit already released. */
    released?: readonly string[]
  } | null = null
  /**
   * Why the document is view only (a cloud viewer's copy), or null: while set, every preview and
   * commit is refused with it and Undo/Redo do nothing, so no edit of any kind lands in the
   * document (`setViewOnly`).
   */
  private viewOnlyReason: string | null = null
  /**
   * What edits the document takes beside view only (a cloud reviewer's PDF, project-team-and-
   * access.md PA6; `setEditGate`), or null: every edit. Asked with the committed document and an
   * edit's candidate (sharing the objects the edit did not change); its answer refuses the edit.
   */
  private editGate: ((current: D, candidate: D) => string | null) | null = null
  /**
   * Live editing (`setRebase`): Undo and Redo apply their step's change to the current document
   * through this instead of restoring the step's snapshot, so other people's edits made since stay.
   * Null: snapshots, as always.
   */
  private rebase: ((current: D, from: D, to: D) => D) | null = null
  /**
   * Replay merging (`setReplayKind`), or null: while set, an edit's own change is kept beside its
   * preview and commit, and Undo and Redo run as edits.
   */
  private replayKind: HistoryReplayKind<D> | null = null
  private replayEngine: HistoryReplayEngine | null = null
  /** A replay, or an Undo or Redo in replay mode, is running: its preview captures no intent. */
  private replaying = false
  /** The active preview's intent, and that of the last commit, Undo or Redo (`lastIntent`). */
  private activeIntent: readonly HistoryOp[] | null = null
  private intent: readonly HistoryOp[] | null = null
  /** The last commit's intent was worked out in a session (`CommitOptions.startedOn`). */
  private intentGuarded = false
  /**
   * In replay mode, the undo step each commit, Undo and Redo made, by the document it left
   * (`dropStep`): the entry, and the document before a commit (a merged step keeps it).
   */
  private stepMade = new WeakMap<D, StepMade>()
  /**
   * `adopt`: hold `document` itself (frozen in place) instead of a copy, when the caller keeps
   * drawing it and never changes it again, so the first edit keeps its unchanged records.
   */
  constructor(
    document: D,
    protected readonly kind: DocumentHistoryKind<D, S, C>,
    options: { adopt?: boolean } = {},
  ) {
    // A document this `validate` already passed: a frozen committed one, or the very object an
    // open has just validated (`markValidated`), adopted.
    const known =
      validatedWith(document, kind.validate) ||
      (!!options.adopt && openedValid.get(document) === kind.validate)
    if (!known) {
      const errors = kind.validate(document)
      if (errors.length) throw new Error(errors.join('; '))
    }
    openedValid.delete(document)
    this.current = shared(options.adopt ? document : kind.clone(document))
    // Frozen and validated: saving it skips validation, as for a committed document.
    committedValid.set(this.current, kind.validate)
  }
  private readonly serializedEndpoints = new WeakMap<object, string>()

  /** Serialize immutable endpoints without exposing them or repeatedly cloning shared records. */
  private serializedEndpoint(value: unknown): string | undefined {
    if (value === null || typeof value !== 'object') return JSON.stringify(value)
    const cached = this.serializedEndpoints.get(value)
    if (cached !== undefined) return cached
    const result = Array.isArray(value)
      ? `[${Array.from(value, (item) => this.serializedEndpoint(item) ?? 'null').join(',')}]`
      : `{${Object.entries(value)
          .flatMap(([key, item]) => {
            const serialized = this.serializedEndpoint(item)
            return serialized === undefined ? [] : [`${JSON.stringify(key)}:${serialized}`]
          })
          .join(',')}}`
    this.serializedEndpoints.set(value, result)
    return result
  }

  /** String-only recovery capture; the public mutable snapshot contract remains unchanged. */
  serializeRecovery(metadata: Record<string, unknown>): string {
    const entry = ({ before, after, tag }: Entry<D, C>) =>
      `{"before":${this.serializedEndpoint(before)},"after":${this.serializedEndpoint(after)}${tag === undefined ? '' : `,"tag":${JSON.stringify(tag)}`}}`
    const current = this.serializedEndpoint(this.current)
    const history = `{"version":1,"current":${current},"past":[${this.past.map(entry).join(',')}],"future":[${this.future.map(entry).join(',')}],"session":${JSON.stringify(this.session)}}`
    const { document: _document, history: _history, ...fields } = metadata
    const prefix = JSON.stringify(fields).slice(0, -1)
    return `${prefix}${prefix === '{' ? '' : ','}"document":${current},"history":${history}}`
  }

  /** Capture local Undo/Redo state for a separate recovery store. */
  snapshot(): DocumentHistorySnapshot<D, S> {
    const entry = ({ before, after, tag }: Entry<D, C>) => ({
      before: this.kind.clone(before),
      after: this.kind.clone(after),
      ...(tag === undefined ? {} : { tag }),
    })
    return {
      version: 1,
      current: this.document,
      past: this.past.map(entry),
      future: this.future.map(entry),
      session: this.session ? structuredClone(this.session) : null,
    }
  }
  /**
   * Restores a snapshot's undo steps and session onto a history built from its `current`
   * document, after the recovery envelope has checked identity and source revision.
   */
  protected restoreSnapshot(snapshot: DocumentHistorySnapshot<D, S>): void {
    const valid = (document: D) => {
      const errors = this.kind.validate(document)
      if (errors.length) throw new Error(errors.join('; '))
      return shared(this.kind.clone(document))
    }
    this.past = snapshot.past.map((entry) => ({
      before: valid(entry.before),
      after: valid(entry.after),
      ...(entry.tag === undefined ? {} : { tag: entry.tag }),
    }))
    this.future = snapshot.future.map((entry) => ({
      before: valid(entry.before),
      after: valid(entry.after),
      ...(entry.tag === undefined ? {} : { tag: entry.tag }),
    }))
    this.session = snapshot.session ? structuredClone(snapshot.session) : null
  }
  /**
   * A private copy of the current document, which the caller may change; `undo`, `redo` and
   * `cancelSession` return one too. Only the per-edit path shares: a preview's candidate and the
   * document `commit` returns are the history's own (see `shared`).
   */
  get document(): D {
    return this.kind.clone(this.current)
  }
  /** The current document itself (frozen, see `shared`): to read without copying it. */
  get currentDocument(): D {
    return this.current
  }
  /** Why the document is view only, or null when it takes edits (`setViewOnly`). */
  get viewOnly(): string | null {
    return this.viewOnlyReason
  }
  /**
   * Makes the document view only with `reason` (null: editable again): the one gate every edit
   * passes, whatever started it (a tool, a key, a menu, the inspector, a paste, an agent). Previews
   * and commits are refused with `reason`, Undo and Redo do nothing, and an open preview is
   * dropped. The undo steps are kept for when the document takes edits again.
   */
  setViewOnly(reason: string | null): void {
    this.viewOnlyReason = reason || null
    if (this.viewOnlyReason) {
      this.active = null
      this.refused = null
    }
  }
  /**
   * Lets only some edits through (null: every edit again): every preview, commit, Undo and Redo
   * asks `gate(current, candidate)` and is refused with its answer, so one rule holds whatever
   * started the edit (a tool, a key, a paste, the inspector, an agent). A cloud reviewer's PDF
   * takes markups, comments and statuses only (`pdfReviewerRefusal`). An open preview is dropped.
   */
  setEditGate(gate: ((current: D, candidate: D) => string | null) | null): void {
    this.editGate = gate
    if (gate) {
      this.active = null
      this.refused = null
    }
  }
  /** Whether an edit gate holds (`setEditGate`). */
  get gated(): boolean {
    return this.editGate !== null
  }
  /**
   * Live editing: Undo and Redo (and `cancelSession`) apply the step's change from one snapshot to
   * the other onto the current document with `rebase(current, from, to)` rather than restore a
   * snapshot (`src/live/session.ts` passes `rebaseChange`, which inverts the tab's own edits only).
   * Null goes back to snapshots.
   */
  setRebase(rebase: ((current: D, from: D, to: D) => D) | null): void {
    this.rebase = rebase
  }
  /**
   * Live editing: replaces the current document with `document` (the room's merged document: the
   * current one with other people's edits) as a new revision, without an undo step, keeping the
   * undo steps. An open preview is dropped (its base is gone; the edit previews again). Taken in a
   * view-only document too: a viewer sees the editors' changes. Not validated: every tab applies
   * the same operations, and refusing one here would make this tab differ from the others. Returns
   * the new current document (the history's own, frozen).
   */
  applyExternal(document: D): D {
    if (this.kind.documentId(document) !== this.kind.documentId(this.current))
      throw new Error(this.kind.identityError)
    this.active = null
    this.refused = null
    const adopted = adoptUnchanged(this.current, document) as D
    if (adopted === this.current) return this.current
    this.current = this.revise(adopted)
    this.last = null
    return this.current
  }
  /**
   * Replay merging on or off (null). While on, every edit's own change is kept as operations of
   * `kind.spec` from the committed document to the candidate **before** the reconcilers run
   * (`lastIntent`), and Undo and Redo apply their step to the current document as an edit of their
   * own, through the reconcilers and validation. `engine`: the operation functions (`src/live`),
   * needed once; a later call without it keeps the one given.
   */
  setReplayKind(kind: HistoryReplayKind<D> | null, engine?: HistoryReplayEngine): void {
    this.replayKind = kind
    if (engine) this.replayEngine = engine
    this.activeIntent = null
    if (!kind) this.intent = null
  }
  /** The intent of the last commit, Undo or Redo in replay mode; null when none was captured. */
  get lastIntent(): readonly HistoryOp[] | null {
    return this.intent
  }
  /**
   * Whether `lastIntent` is guarded (`CommitOptions.startedOn`): a replay of it after somebody
   * else changed the same fields or records is refused with `sketch: true`, not "later wins".
   */
  get lastIntentGuarded(): boolean {
    return this.intent !== null && this.intentGuarded
  }
  /**
   * "Keep yours" (LD3): `intent`, a dropped edit's own change, applied again to the current
   * document as a new edit of the person's (an undo step, reconciled and validated, its own
   * `lastIntent`, not guarded): where it sets what somebody else set, it now wins. The kind's
   * `replay` applies it without a context, so only its `gone` and numbering rules apply.
   */
  keep(intent: readonly HistoryOp[]): HistoryCommitResult<D, C> {
    const kind = this.replayKind
    if (!kind) return { status: 'rejected', errors: ['Replay merging is off for this document.'] }
    const preview = this.preview((candidate, base) => void kind.replay(candidate, base, intent))
    return this.commit(preview)
  }
  /**
   * The operations of the commit, Undo or Redo that led from `from` to `to`, from its own change
   * set (`changedParts`): the cost of what the step touched, where a difference of the two
   * documents looks at every record of each changed collection. Null when the step or its change
   * set is not known (the caller then takes the difference).
   */
  stepOps(from: D, to: D): HistoryOp[] | null {
    const kind = this.replayKind
    const changes = this.transitionChanges(from, to)
    if (!kind || changes === undefined || !this.kind.changedParts) return null
    const parts = this.kind.changedParts(from, to, changes)
    return parts ? this.engine().diff(kind.spec, parts.before, parts.after) : null
  }
  private engine(): HistoryReplayEngine {
    if (!this.replayEngine)
      throw new Error('Replay merging needs its engine: setReplayKind(kind, REPLAY_ENGINE).')
    return this.replayEngine
  }
  /**
   * `applyExternal` of a document the room numbered: its author's tab reconciled and validated it
   * whole, so it counts as validated where it is saved (`validatedWith`): a remote edit costs no
   * whole-document validation. `touched`: operations that name every record that may differ (the
   * session's pending edits and the batches it took); with them and the kind's `changesOfOps`, the
   * change is remembered as a change set (`lastChanges`, `transitionChanges`), so what is kept per
   * record rolls by it instead of comparing the two documents.
   */
  applyConfirmed(document: D, touched?: readonly HistoryOp[]): D {
    const before = this.current
    const current = this.applyExternal(document)
    committedValid.set(current, this.kind.validate)
    if (touched && current !== before && this.kind.changesOfOps) {
      const changes = this.kind.changesOfOps(before, current, touched)
      if (changes !== undefined) this.remember(before, changes)
    }
    return current
  }
  /**
   * Replay mode (LD4): the commit, Undo or Redo that left `document` was dropped by the room's
   * newer document and never counted, so Undo and Redo forget it. A commit's step goes; when it was
   * still to be undone, the Redo steps above it (built on it) are cleared; when it was undone, it
   * goes from the Redo steps with the ones redone after it would have been. An Undo's step goes
   * back to the Undo steps, a Redo's back to the Redo steps. The current document stays as it is
   * (the session has already set it). Call newest first. False when the step is not known (not
   * made in replay mode, merged into an edit session's, or dropped over the cap).
   */
  dropStep(document: D): boolean {
    const made = this.stepMade.get(document)
    if (!made) return false
    this.stepMade.delete(document)
    return dropMadeStep(this.past, this.future, this.session, made)
  }
  /**
   * Replays `intent` (an edit's own change, made on an older document) on the current document:
   * one preview whose edit is the replay kind's `replay`, through the reconcilers and validation,
   * committed without an undo step (the person's own step stays) and without a new `lastIntent`.
   * `rejected` when the kind refuses it (`ReplayRefused`) or the result does not validate.
   * `context`: what the kind may judge the edit by (the document it was made on, the other tabs'
   * operations since).
   */
  replay(intent: readonly HistoryOp[], context?: HistoryReplayContext<D>): HistoryReplayResult<D> {
    const kind = this.replayKind
    if (!kind) return { status: 'rejected', errors: ['Replay merging is off for this document.'] }
    const outcome: { notes: HistoryReplayNote[]; refusal?: HistoryReplayRefusal } = { notes: [] }
    this.replaying = true
    try {
      const preview = this.preview((candidate, base) => {
        try {
          outcome.notes = kind.replay(candidate, base, intent, context)
        } catch (error) {
          if (isReplayRefusal(error)) outcome.refusal = error
          throw error
        }
      })
      if (preview.status === 'no-change') return { status: 'no-change', notes: outcome.notes }
      const result = this.commit(preview, this.kind.defaultContext, { undoable: false })
      if (result.status === 'committed')
        return { status: 'committed', document: result.document, notes: outcome.notes }
      return {
        status: 'rejected',
        errors: result.status === 'rejected' ? result.errors : ['The replay went stale.'],
        ...(outcome.refusal ? { refusal: outcome.refusal } : {}),
      }
    } finally {
      this.replaying = false
    }
  }
  /**
   * Undo or Redo in replay mode (LD4): a step's change from `from` to `to` applied to the current
   * document field by field where it still holds (`HistoryReplayEngine.change`), as one edit through
   * the reconcilers and validation with no undo step of its own; the operations applied become
   * `lastIntent`. Null when the edit is refused; the current document when it changes nothing.
   */
  /**
   * Several such changes in turn, as one edit: an accepted session's steps (`Entry.parts`), newest
   * first for Undo, oldest first for Redo; a cancelled session's, newest first.
   */
  private stepsReplayed(changes: readonly (readonly [D, D])[]): D | null {
    const kind = this.replayKind as HistoryReplayKind<D>
    const engine = this.engine()
    let applied: HistoryOp[] = []
    this.replaying = true
    try {
      const preview = this.preview((candidate) => {
        applied = changes.flatMap(([from, to]) => engine.change(kind.spec, candidate, from, to))
      })
      if (preview.status === 'rejected') return null
      if (preview.status === 'ready') {
        const result = this.commit(preview, this.kind.defaultContext, { undoable: false })
        if (result.status !== 'committed') return null
      }
      this.intent = applied
      this.intentGuarded = false
      return this.current
    } finally {
      this.replaying = false
    }
  }
  /**
   * A change that is outside Undo altogether (a link reload): `mutate` is applied to a copy of the
   * current document, which becomes a new revision without an undo step, and to a copy of every
   * document the undo and redo steps hold, so a later Undo or Redo never brings back what the
   * change replaced (an older loaded snapshot). `mutate` must tolerate documents that lack what it
   * changes (a step from before a link was placed) and leave them as they are. Steps that share one
   * document keep sharing its changed copy; a document `mutate` leaves as it was stays the same
   * object. An open preview is dropped. Not validated, as `applyExternal`. Returns the new current
   * document (the history's own, frozen).
   */
  applyOutsideUndo(mutate: (document: D) => void): D {
    this.active = null
    this.refused = null
    const changed = new Map<D, D>()
    const apply = (document: D): D => {
      const done = changed.get(document)
      if (done) return done
      const copy = this.kind.clone(document)
      mutate(copy)
      const adopted = adoptUnchanged(document, copy) as D
      const result = adopted === document ? document : shared(adopted)
      changed.set(document, result)
      return result
    }
    const step = (entry: Entry<D, C>): Entry<D, C> => {
      const before = apply(entry.before),
        after = apply(entry.after)
      if (before === entry.before && after === entry.after) return entry
      // The step now runs between other documents: its kept change set may no longer hold.
      const { changes: _changes, ...rest } = entry
      return { ...rest, before, after }
    }
    // The current document first: the last step's `after` is usually it, and shares its copy.
    const current = apply(this.current)
    this.past = this.past.map(step)
    this.future = this.future.map(step)
    if (current === this.current) return this.current
    const revised = this.revise(current)
    // Steps that ended at the current document now end at its new revision, so a merge run
    // (`CommitOptions.mergeTag`) still finds its step's result as the current document.
    this.past = this.past.map((entry) =>
      entry.after === current ? { ...entry, after: revised } : entry,
    )
    this.current = revised
    this.last = null
    return this.current
  }
  /** Whether an undo step passes `test`: the steps' own frozen documents, read without copying. */
  someStep(test: (step: { before: D; after: D }) => boolean): boolean {
    return this.past.some(({ before, after }) => test({ before, after }))
  }
  get canUndo(): boolean {
    if (this.viewOnlyReason) return false
    return this.past.length > (this.session?.floor ?? this.session?.past ?? 0)
  }
  /** The name of the step Undo would undo (`CommitOptions.label`), if it has one. */
  get undoLabel(): string | undefined {
    return this.canUndo ? this.past[this.past.length - 1]?.label : undefined
  }
  /** The name of the step Redo would redo (`CommitOptions.label`), if it has one. */
  get redoLabel(): string | undefined {
    return this.canRedo ? this.future[this.future.length - 1]?.label : undefined
  }
  /**
   * The two sides of the step Undo would undo (the history's own, frozen), if any: a caller that
   * refuses some steps reads it before `undo` (the project store's register steps, IO21).
   */
  get undoStep(): { readonly before: D; readonly after: D } | undefined {
    const entry = this.canUndo ? this.past[this.past.length - 1] : undefined
    return entry && { before: entry.before, after: entry.after }
  }
  /** The two sides of the step Redo would redo, if any (see `undoStep`). */
  get redoStep(): { readonly before: D; readonly after: D } | undefined {
    const entry = this.canRedo ? this.future[this.future.length - 1] : undefined
    return entry && { before: entry.before, after: entry.after }
  }
  get canRedo(): boolean {
    if (this.viewOnlyReason) return false
    return this.future.length > (this.session?.future ?? 0)
  }
  get sessionOpen(): boolean {
    return this.session !== null
  }
  /**
   * Marks the current state as an edit session's entry point; commits continue as usual. `scope`
   * (group edit mode: `{ groupId }`) is passed to the reconcilers of every preview until the
   * session is accepted or cancelled.
   */
  beginSession(scope?: S): void {
    this.refused = null
    this.session = {
      past: this.past.length,
      future: this.future.length,
      ...(scope ? { scope: { ...scope } } : {}),
    }
  }
  /**
   * Makes the session's commits so far part of its entry (group edit mode: the stamp that shows the
   * instance as its type): Undo no longer crosses them, while Cancel and Accept still reach back
   * to `beginSession`.
   */
  pinSession(): void {
    if (this.session) this.session.floor = this.past.length
  }
  /**
   * Restores the entry state and drops the session's entries; not itself undoable. Returns the
   * restored document, or null when the session left the document as it was.
   */
  cancelSession(): D | null {
    return this.cancelSessionShared() && this.document
  }
  /** Cancel, returning the frozen result for publication (as in undoShared). */
  cancelSessionShared(): D | null {
    const session = this.session
    this.refused = null
    if (!session) return null
    this.session = null
    this.active = null
    const entry = this.past[session.past]
    if (!entry) {
      this.past.length = Math.min(this.past.length, session.past)
      this.future.length = Math.min(this.future.length, session.future)
      return null
    }
    if (this.replayKind) {
      // Replay mode: the session's own steps inverted in turn, newest first, as one edit of its own
      // (sent like any): what other people changed meanwhile stays.
      const steps = this.past.slice(session.past)
      const from = this.current
      const undone = this.stepsReplayed(
        steps
          .flatMap((step) => step.parts ?? [step])
          .map((part) => [part.after, part.before] as const)
          .reverse(),
      )
      this.past.length = session.past
      this.future.length = Math.min(this.future.length, session.future)
      // Somebody built on what the session made, so it cannot be taken out: it stays, as one step.
      if (!undone) {
        this.recordSession(steps)
        return null
      }
      return undone === from ? null : this.current
    }
    if (this.rebase) {
      // Each of the session's steps inverted in turn, newest first, onto what is there now.
      let document = this.current
      for (let i = this.past.length - 1; i >= session.past; i--)
        document = this.rebase(document, this.past[i].after, this.past[i].before)
      this.past.length = session.past
      this.future.length = Math.min(this.future.length, session.future)
      const from = this.current
      this.current = this.revise(document)
      this.diffed(from)
      return this.current
    }
    const changes = sessionChanges(this.past, session.past, this.current, this.kind)
    this.past.length = session.past
    this.future.length = Math.min(this.future.length, session.future)
    const from = this.current
    this.current = this.revise(entry.before)
    if (changes !== undefined && this.kind.invert) this.remember(from, this.kind.invert(changes))
    else this.diffed(from)
    return this.current
  }
  private unchanged(before: D): boolean {
    return this.kind.sameContent?.(before, this.current) ?? sameContent(before, this.current)
  }
  /** Squashes the session's entries into one, so a single Undo reverts the whole session. */
  acceptSession(): void {
    const session = this.session
    this.refused = null
    if (!session) return
    this.session = null
    const entry = this.past[session.past]
    if (this.replayKind) {
      // Replay mode: one step of the session's own steps, not the span from its start to now, which
      // holds what other people changed meanwhile.
      const steps = this.past.slice(session.past)
      this.past.length = Math.min(this.past.length, session.past)
      this.future.length = Math.min(this.future.length, session.future)
      this.recordSession(steps)
      return
    }
    const changes = this.rebase
      ? undefined
      : sessionChanges(this.past, session.past, this.current, this.kind)
    this.past.length = Math.min(this.past.length, session.past)
    this.future.length = Math.min(this.future.length, session.future)
    if (entry && !this.unchanged(entry.before))
      this.record({
        before: entry.before,
        after: this.current,
        ...(changes !== undefined ? { changes } : {}),
      })
  }
  /**
   * Replay mode: `steps`, a session's own, as one undo step whose Undo and Redo apply them alone
   * (`Entry.parts`); none when there are none. Its `before` and `after` are the first step's
   * `before` and the last one's `after` (snapshots and recovery keep those).
   */
  private recordSession(steps: readonly Entry<D, C>[]): void {
    const parts = steps.flatMap((step) => step.parts ?? [step])
    if (!parts.length) return
    if (parts.length === 1) {
      this.record(parts[0])
      return
    }
    this.record({ before: parts[0].before, after: parts[parts.length - 1].after, parts })
  }
  /** Appends an undo step and drops the oldest ones over the cap, keeping an open session's. */
  private record(entry: Entry<D, C>): void {
    this.past.push(entry)
    const dropped = Math.min(
      this.past.length - MAX_HISTORY_ENTRIES,
      this.session?.past ?? this.past.length,
    )
    if (dropped <= 0) return
    this.past.splice(0, dropped)
    if (!this.session) return
    this.session.past -= dropped
    if (this.session.floor !== undefined) this.session.floor -= dropped
  }
  /**
   * `mutate` changes `candidate`, a copy of the committed document; `base` is that document
   * itself, to read and to key what is derived from it, never to change.
   */
  preview(
    mutate: HistoryMutation<D>,
    context: CommandContext = this.kind.defaultContext,
    options: PreviewOptions = {},
  ): HistoryPreview<D> {
    this.refused = null
    return this.run(mutate, context, options)
  }
  /**
   * "Release constraints and continue": the edit the last preview refused for a model constraint,
   * run again with those relations released first, on one candidate. The result is an ordinary
   * preview, so the release and the edit are one commit and one undo step. `constraintIds` narrows
   * the release (default: every relation the refusal named). Rejected with no such edit to run; a
   * second refusal (another relation) can be released in turn, on top of the first.
   */
  previewReleased(constraintIds?: readonly string[]): HistoryPreview<D> {
    const refused = this.refused
    if (!refused) return { status: 'rejected', errors: ['There is no refused edit to continue.'] }
    const preview = this.run(refused.mutate, refused.context, refused.options, [
      ...(refused.released ?? []),
      ...(constraintIds ?? refused.constraintIds),
    ])
    this.refused = refused
    return preview
  }
  protected run(
    mutate: HistoryMutation<D>,
    context: CommandContext,
    options: PreviewOptions,
    release?: readonly string[],
  ): HistoryPreview<D> {
    const phase = options.draft ? 'move' : (options.phase ?? 'final')
    this.active = null
    if (this.viewOnlyReason) {
      this.refused = null
      return { status: 'rejected', errors: [this.viewOnlyReason] }
    }
    if (this.kind.draft) {
      const preview = this.runDraft(mutate, context, options, phase, release)
      // A `structuredClone` met the draft's machinery: the edit runs again on a full copy.
      if (preview) return preview
    }
    let candidate = this.kind.clone(this.current)
    let trusted = false
    let intent: HistoryOp[] | undefined
    const edit = () => {
      // Explicit Release retries remove intent before the command checks lost targets.
      if (release?.length) this.kind.release(candidate, release)
      mutate(candidate, this.current, options)
    }
    try {
      // The candidate is this run's own copy: commands may change it in place rather than copy it
      // again (`disposable-draft.ts`). One that threw there while the edit went on spoiled it, so
      // the edit runs again on a fresh copy, where every command copies for itself.
      if (withDisposableDraft(candidate, this.current, edit)) {
        candidate = this.kind.clone(this.current)
        edit()
      }
      // A candidate that holds exactly a document already reconciled against this revision (and
      // validated) skips the reconcilers, which would change nothing (`vouchValidated`).
      trusted = this.reconciledElsewhere(candidate, release)
      if (!trusted) {
        // The edit's own change, before the reconcilers add theirs (copied: they write on).
        if (this.replayKind && !this.replaying && !options.draft)
          intent = structuredClone(
            this.engine().diff(this.replayKind.spec, this.current, candidate),
          )
        this.kind.reconcile(this.current, candidate, this.session?.scope, release)
      }
    } catch (error) {
      return this.refusal(error, mutate, context, options, release)
    }
    this.refused = null
    if (this.changedIdentity(candidate))
      return { status: 'rejected', errors: [this.kind.identityError] }
    // The candidate keeps the committed document's own objects wherever it did not change them,
    // before validation, so a validation memo keyed by a frozen record (`checkedFamilyErrors`)
    // finds the records the edit left alone. Validation reads the same values either way, unless
    // adoption put a base object in place of a value JSON writes the same but a validator may read
    // differently (`AdoptWalk.loose`): that candidate is put back and validated as the edit left it.
    const walk = newWalk(phase === 'final')
    let unchanged = adopt(this.current, candidate, walk) === this.current
    const exact = !walk.loose && !walk.pending
    if (phase === 'final') {
      // An edit that changed nothing on a document this `validate` passed: the candidate is that
      // document (its own objects, nothing that JSON writes alike but reads differently).
      if (!(unchanged && exact && committedValid.get(this.current) === this.kind.validate)) {
        if (walk.loose) revertAdoption(walk)
        // An edit that vouched for a document validated elsewhere and holds exactly its data.
        if (!trusted && !validatedElsewhere(candidate, this.kind.validate)) {
          const errors = this.kind.validate(candidate)
          if (errors.length) return { status: 'rejected', errors }
        }
        if (walk.loose) unchanged = adoptUnchanged(this.current, candidate) === this.current
      }
    }
    // Adoption tells a changed document apart unless it met a value that is not plain data.
    if (unchanged || (walk.opaque && sameContent(candidate, this.current)))
      return { status: 'no-change' }
    if (this.replayKind) this.activeIntent = this.intentOf(intent, candidate, options)
    return this.activate(candidate, context, options, phase, undefined)
  }
  /**
   * The intent a preview carries in replay mode: the one captured before the reconcilers, else (a
   * vouched candidate, a draft without `changedParts`) the whole difference of the finished
   * `candidate`; none for a replay's own preview and for a picture (`PreviewOptions.draft`).
   */
  private intentOf(
    captured: HistoryOp[] | undefined,
    candidate: D,
    options: PreviewOptions,
  ): readonly HistoryOp[] | null {
    if (!this.replayKind || this.replaying || options.draft) return null
    return captured ?? this.engine().diff(this.replayKind.spec, this.current, candidate)
  }
  /**
   * `run` on the kind's copy-on-write candidate (`HistoryDraft`): the edit and the reconcilers
   * change the draft, which then finishes as a document that already shares every unchanged object
   * with the committed one, so there is no `adopt` walk; validation gets the change set. Undefined
   * when a `structuredClone` met the draft (a `DataCloneError`), so `run` falls back to a copy.
   */
  private runDraft(
    mutate: HistoryMutation<D>,
    context: CommandContext,
    options: PreviewOptions,
    phase: PreviewPhase,
    release?: readonly string[],
  ): HistoryPreview<D> | undefined {
    const draftOf = (base: D) => {
      const traced = traceStart('draft.create')
      const created = this.kind.draft!(base)
      traceEnd(traced)
      return created
    }
    let draft = draftOf(this.current)
    let trusted = false
    let intent: HistoryOp[] | undefined
    const edit = () => {
      if (release?.length) this.kind.release(draft.candidate, release)
      const traced = traceStart('command')
      mutate(draft.candidate, this.current, options)
      traceEnd(traced)
    }
    try {
      // As in `run`: a spoiled draft runs the edit again on a fresh one, with no draft held.
      if (withDisposableDraft(draft.candidate, this.current, edit)) {
        draft = draftOf(this.current)
        edit()
      }
      // As in `run`: a vouched candidate already reconciled against this revision skips them.
      let traced = traceStart('reconciled elsewhere')
      trusted = this.reconciledElsewhere(draft.candidate, release)
      traceEnd(traced)
      if (!trusted) {
        traced = traceStart('draft.changes')
        const edited = draft.changes()
        traceEnd(traced)
        if (this.replayKind && !this.replaying && !options.draft) {
          // The edit's own change, before the reconcilers add theirs (copied: they write on).
          const parts = this.kind.changedParts?.(this.current, draft.candidate, edited)
          if (parts)
            intent = structuredClone(
              this.engine().diff(this.replayKind.spec, parts.before, parts.after),
            )
        }
        traced = traceStart('reconcilers')
        this.kind.reconcile(this.current, draft.candidate, this.session?.scope, release, edited)
        traceEnd(traced)
      }
    } catch (error) {
      if (isDataCloneError(error)) return undefined
      return this.refusal(error, mutate, context, options, release)
    }
    this.refused = null
    const candidate = draft.candidate
    if (this.changedIdentity(candidate))
      return { status: 'rejected', errors: [this.kind.identityError] }
    let traced = traceStart('draft.changes')
    const changes = draft.changes()
    traceEnd(traced)
    traced = traceStart('draft.finish')
    const finished = draft.finish()
    traceEnd(traced)
    if (finished === this.current) return { status: 'no-change' }
    editedCandidates.set(finished, candidate)
    // The vouch was made on the draft's candidate; the finished document holds its data.
    if (
      phase === 'final' &&
      !trusted &&
      !validatedElsewhere(candidate, this.kind.validate, finished)
    ) {
      traced = traceStart('validation')
      const errors = this.validateChanged(finished, changes)
      traceEnd(traced)
      if (errors.length) return { status: 'rejected', errors }
    }
    if (this.replayKind) this.activeIntent = this.intentOf(intent, finished, options)
    return this.activate(finished, context, options, phase, changes)
  }
  /**
   * Whether the edit's `candidate` may skip the reconcilers and validation (`reconciledElsewhere`):
   * only with no constraint released and no session scope open, as the vouched reference was
   * reconciled.
   */
  private reconciledElsewhere(candidate: D, release: readonly string[] | undefined): boolean {
    if (release?.length || this.session?.scope !== undefined) return false
    return reconciledElsewhere(candidate, this.kind.validate, this.current.revisionId)
  }
  /** `validate` of a candidate of the current document, with its change set when it has one. */
  private validateChanged(candidate: D, changes: C | undefined): string[] {
    return changes !== undefined && this.kind.validateChanges
      ? this.kind.validateChanges(candidate, this.current, changes)
      : this.kind.validate(candidate)
  }
  /** Whether an edit changed the document's or the revision's identity. */
  private changedIdentity(candidate: D): boolean {
    return (
      this.kind.documentId(candidate) !== this.kind.documentId(this.current) ||
      candidate.revisionId !== this.current.revisionId ||
      candidate.parentRevisionId !== this.current.parentRevisionId
    )
  }
  /** The rejection of an edit that threw, kept for "Release constraints and continue". */
  private refusal(
    error: unknown,
    mutate: HistoryMutation<D>,
    context: CommandContext,
    options: PreviewOptions,
    release?: readonly string[],
  ): HistoryPreview<D> {
    // The message as thrown: `String(error)` would put "Error: " in front of what the user reads.
    const errors = [error instanceof Error ? error.message : String(error)]
    const constraintIds = this.kind.refusalIds(error)
    if (!constraintIds?.length) {
      this.refused = null
      return { status: 'rejected', errors }
    }
    this.refused = {
      mutate,
      context,
      options,
      constraintIds: [...constraintIds],
      ...(release?.length ? { released: release } : {}),
    }
    return { status: 'rejected', errors, constraintIds: [...constraintIds] }
  }
  /** Makes `candidate`, a changed document that passed, the active preview. */
  private activate(
    candidate: D,
    context: CommandContext,
    options: PreviewOptions,
    phase: PreviewPhase,
    changes: C | undefined,
  ): HistoryPreview<D> {
    const gateRefusal = this.editGate?.(this.current, candidate)
    if (gateRefusal) return { status: 'rejected', errors: [gateRefusal] }
    this.activeUnvalidated = phase === 'move'
    this.activeDraft = !!options.draft
    this.activeChanges = changes
    this.active = {
      status: 'ready',
      operationId: this.kind.newId(),
      baseRevisionId: this.current.revisionId,
      sequence: ++this.sequence,
      context: { ...context },
      candidate,
    }
    const traced = traceStart('history.freeze')
    if (changes !== undefined) this.kind.freezeChanged?.(candidate, this.current, changes)
    shared(this.active)
    traceEnd(traced)
    return this.active
  }
  cancel(): void {
    this.active = null
    this.refused = null
  }
  commit(
    preview: HistoryPreview<D>,
    context: CommandContext = this.kind.defaultContext,
    options: CommitOptions = {},
  ): HistoryCommitResult<D, C> {
    if (preview.status === 'rejected') return { status: 'rejected', errors: preview.errors }
    if (preview.status === 'no-change') return preview
    if (this.viewOnlyReason) {
      this.active = null
      return { status: 'rejected', errors: [this.viewOnlyReason] }
    }
    const active = this.active
    if (
      !active ||
      active.operationId !== preview.operationId ||
      active.sequence !== preview.sequence ||
      active.baseRevisionId !== this.current.revisionId ||
      active.context.policyRevision !== context.policyRevision ||
      active.context.ruleRevision !== context.ruleRevision ||
      // The candidate shown is the one committed: a copy of the preview is not this preview.
      preview.candidate !== active.candidate ||
      // A draft's candidate may lack what is derived for the saved document (`draft`).
      this.activeDraft
    )
      return { status: 'stale' }
    if (this.activeUnvalidated) {
      // A `'move'` preview is committed as shown, after the validation it skipped.
      const changes = this.activeChanges
      const errors = this.validateChanged(active.candidate, changes)
      if (errors.length) {
        this.active = null
        return { status: 'rejected', errors }
      }
    }
    const guarded = this.replayKind && !this.replaying && options.startedOn !== undefined
    if (guarded && this.activeIntent) {
      const spec = (this.replayKind as HistoryReplayKind<D>).spec
      const conflict = startedOnRefusal(
        this.replayEngine,
        spec,
        this.activeIntent,
        options.startedOn as object,
        this.current,
      )
      // The preview stays active: "keep yours" commits it again without `startedOn`.
      if (conflict) return conflict
    }
    const before = this.current
    const changes = this.activeChanges
    this.refused = null
    const traced = traceStart('history.commit')
    this.current = this.revise(active.candidate)
    traceEnd(traced)
    this.remember(before, changes)
    if (this.replayKind && !this.replaying) {
      this.intent = this.activeIntent
      this.intentGuarded = !!guarded
    }
    // Validated in `run` (a `'final'` preview) or just above (a `'move'` one); drafts never commit.
    committedValid.set(this.current, this.kind.validate)
    const result: HistoryCommitResult<D, C> =
      changes === undefined
        ? { status: 'committed', document: this.current }
        : { status: 'committed', document: this.current, changes }
    if (options.undoable === false) {
      // No step: Undo and Redo keep theirs (`CommitOptions.undoable`).
      this.active = null
      return result
    }
    const last = this.past[this.past.length - 1]
    if (
      options.mergeTag !== undefined &&
      last?.tag === options.mergeTag &&
      last.after === before &&
      this.canUndo
    ) {
      // The run's step now ends here; a run that came back to where it started is no step.
      if (this.unchanged(last.before)) this.past.pop()
      else {
        // The joined step's change set: the run's composed, when the kind can; else left to `diff`.
        const { changes: was, ...rest } = last
        const joined =
          was !== undefined && changes !== undefined && this.kind.compose
            ? this.kind.compose(was, changes)
            : undefined
        this.past[this.past.length - 1] = {
          ...rest,
          after: this.current,
          ...(joined !== undefined ? { changes: joined } : {}),
        }
      }
    } else
      this.record({
        before,
        after: this.current,
        ...(changes !== undefined ? { changes } : {}),
        ...(options.mergeTag !== undefined ? { tag: options.mergeTag } : {}),
        ...(options.label !== undefined ? { label: options.label } : {}),
      })
    const made = this.past[this.past.length - 1]
    if (this.replayKind && !this.replaying && made?.after === this.current)
      this.stepMade.set(this.current, { action: 'commit', key: (made.key ??= {}) })
    this.future = []
    if (this.session) this.session.future = 0
    this.active = null
    return result
  }
  private remember(from: D, changes: C | undefined): void {
    this.last = { changes }
    if (changes !== undefined)
      this.transitions.set(this.current, { from: new WeakRef(from), changes })
  }
  /**
   * The exact step even if the undo entry coalesced or the cursor moved before publication; across
   * several steps (a room's batches taken and the pending edits replayed on them, `applyConfirmed`
   * and `replay`), their change sets composed (`compose`), up to `MAX_TRANSITION_STEPS`.
   */
  transitionChanges(from: D, to: D): C | undefined {
    let changes: C | undefined
    let at: D | undefined = to
    for (let i = 0; i < MAX_TRANSITION_STEPS && at; i++) {
      const step = this.transitions.get(at)
      if (!step) return undefined
      if (changes === undefined) changes = step.changes
      else if (this.kind.compose) changes = this.kind.compose(step.changes, changes)
      else return undefined
      at = step.from.deref()
      if (at === from) return changes
    }
    return undefined
  }
  /**
   * What the last change of the current document changed: a commit's change set (with a `draft`),
   * or for Undo, Redo and a cancelled session the kind's `diff` of the two documents, computed on
   * first read. Undefined when unknown (no `draft` or `diff`, or a live merge, `applyExternal`).
   */
  get lastChanges(): C | undefined {
    const last = this.last
    if (typeof last === 'function') {
      const changes = last()
      this.last = { changes }
      return changes
    }
    return last?.changes
  }
  /** `lastChanges` for a step from `from` to the current document: the kind's `diff`, when it has one. */
  private diffed(from: D): void {
    const to = this.current,
      diff = this.kind.diff
    this.last = diff
      ? () => {
          const traced = traceStart('history.diff')
          const changes = diff.call(this.kind, from, to)
          traceEnd(traced)
          return changes
        }
      : null
  }
  /**
   * A workspace-only preview metadata step in the existing history. No document content changes.
   * Requires an open session so ordinary durable commands cannot create empty undo entries.
   */
  checkpointSession(): D {
    if (!this.session) throw new Error('A workspace checkpoint requires an open edit session.')
    if (this.viewOnlyReason) throw new Error(this.viewOnlyReason)
    const before = this.current
    this.current = this.revise(before)
    this.diffed(before)
    this.record({ before, after: this.current })
    this.future = []
    this.session.future = 0
    this.active = null
    this.refused = null
    return this.document
  }
  /** A new revision of `snapshot`; its records are shared with the snapshot, not copied. */
  private revise(snapshot: D): D {
    // Whatever changes the document leaves no intent; a commit, Undo or Redo then sets its own.
    if (this.intent) this.intent = null
    const revised = shared({
      ...snapshot,
      parentRevisionId: this.current.revisionId,
      revisionId: this.kind.newId(),
    })
    // A new revision of a document this `validate` passed holds the same data under new revision
    // ids, so it passes too: an Undo or Redo is not validated again where it is saved
    // (`validatedWith`; a whole-design validation, about 0.4 s on a large design).
    if (committedValid.get(snapshot) === this.kind.validate)
      committedValid.set(revised, this.kind.validate)
    return revised
  }
  undo(): D | null {
    return this.undoShared() && this.document
  }
  redo(): D | null {
    return this.redoShared() && this.document
  }
  /**
   * `undo`, returning the history's own (frozen) document rather than a copy, as `commit` does: a
   * caller that only draws and saves it keeps the objects the step did not change.
   */
  undoShared(): D | null {
    this.refused = null
    const entry = this.canUndo ? this.past[this.past.length - 1] : undefined
    if (!entry) return null
    if (this.replayKind) {
      // An edit of its own (LD4); one that is refused is dropped.
      this.past.pop()
      const from = this.current
      const undone = this.stepsReplayed(
        (entry.parts ?? [entry]).map((part) => [part.after, part.before] as const).reverse(),
      )
      if (undone) this.future.push(entry)
      if (undone && undone !== from)
        this.stepMade.set(undone, { action: 'undo', key: (entry.key ??= {}) })
      return undone
    }
    const target = this.rebase ? this.rebase(this.current, entry.after, entry.before) : entry.before
    if (this.editGate?.(this.current, target)) return null
    this.past.pop()
    const from = this.current
    const traced = traceStart('history.undo')
    this.current = this.revise(target)
    traceEnd(traced)
    // The step's own change set, inverted, when it led to the document undone (no `diff` of two
    // large documents); otherwise `diff`.
    if (
      !this.rebase &&
      entry.changes !== undefined &&
      this.kind.invert &&
      sameRevisionContent(from, entry.after)
    )
      this.remember(from, this.kind.invert(entry.changes))
    else this.diffed(from)
    this.future.push(entry)
    this.active = null
    return this.current
  }
  /** `redo`, returning the history's own (frozen) document (see `undoShared`). */
  redoShared(): D | null {
    this.refused = null
    const entry = this.canRedo ? this.future[this.future.length - 1] : undefined
    if (!entry) return null
    if (this.replayKind) {
      this.future.pop()
      const from = this.current
      const redone = this.stepsReplayed(
        (entry.parts ?? [entry]).map((part) => [part.before, part.after] as const),
      )
      if (redone) this.record(entry)
      if (redone && redone !== from)
        this.stepMade.set(redone, { action: 'redo', key: (entry.key ??= {}) })
      return redone
    }
    const target = this.rebase ? this.rebase(this.current, entry.before, entry.after) : entry.after
    if (this.editGate?.(this.current, target)) return null
    this.future.pop()
    const from = this.current
    const traced = traceStart('history.redo')
    this.current = this.revise(target)
    traceEnd(traced)
    // Without a live rebase the step's own change set holds (when it starts at the document redone,
    // not after a commit that is no step, `CommitOptions.undoable`); otherwise `diff`.
    if (!this.rebase && entry.changes !== undefined && sameRevisionContent(from, entry.before))
      this.remember(from, entry.changes)
    else this.diffed(from)
    this.record(entry)
    this.active = null
    return this.current
  }
}
