/**
 * One open document of any kind with its own undo history and autosave (`DB-R`; first the
 * Estimator's `ES-1`): its `DocumentHistory` (every edit one mutation and one undo step), its
 * autosave (debounced, the whole document checked before each write) and the save status the app
 * bar shows. Kind-neutral: the kind passes its history kind, how it is written, the autosave delay
 * and `Meta`, who made a step and why (the Estimator's `StepMeta`; nothing for a board). The
 * estimate, the cost book and the detail board are its users.
 */
import {
  DocumentHistory,
  type DocumentHistoryKind,
  type HistoryDocument,
  type HistoryMutation,
} from './document-history'

/** The save status a store reports (`src/persistence/save-status.ts`'s `SaveStatus`, structurally). */
export type DocumentSaveStatus = {
  state: 'saved' | 'saving' | 'failed' | 'conflict'
  message?: string
}

export interface DocumentWriter<D> {
  /** The whole-document errors of `document` as it would be saved (empty: valid). */
  errors(document: D): string[]
  /** Writes `document` over the stored revision `base` (null: a new document). */
  write(document: D, base: string | null): Promise<void>
}

export interface DocumentStoreOptions {
  /** Autosave waits this long after the last change (`autosaveDelayMs` of `src/persistence`). */
  delayMs: number
}

export type RunResult = { ok: true } | { ok: false; error: string }

/** One step of a History list: what an edit did and when, with who made it and why (`Meta`). */
export type StoreStep<Meta extends object = object> = Meta & {
  label: string
  at: Date
}

/**
 * Told of every document change a step makes: a commit, an Undo (`Undo <label>`) or a Redo, with
 * the documents before and after (`ES-5`: the estimate's history recorder).
 */
export type StepListener<D, Meta extends object = object> = (
  before: D,
  after: D,
  step: StoreStep<Meta>,
) => void

/** The meta of `step` without its label and time. */
const metaOf = <Meta extends object>(step: StoreStep<Meta> | undefined): Meta => {
  if (!step) return {} as Meta
  const { label: _label, at: _at, ...meta } = step
  return meta as unknown as Meta
}

export class DocumentStore<D extends HistoryDocument, Meta extends object = object> {
  readonly history: DocumentHistory<D>
  private listeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private saving: Promise<void> | null = null
  /** The revision the library holds (null: not saved yet). */
  private stored: string | null
  private statusValue: DocumentSaveStatus = { state: 'saved' }
  private version = 0
  /** The session's steps (the History tile); `position` of them are done, the rest undone. */
  private stepList: StoreStep<Meta>[] = []
  private stepPosition = 0
  private stepListeners = new Set<StepListener<D, Meta>>()
  /** Saving stopped (`pause`). */
  private paused = false
  /** The last merged run (`run`'s `mergeTag`) and the step position it ended at. */
  private lastMerge: { tag: string; position: number } | null = null
  readonly delayMs: number

  constructor(
    document: D,
    private readonly kind: DocumentHistoryKind<D, object>,
    private readonly writer: DocumentWriter<D>,
    stored: string | null,
    options: DocumentStoreOptions,
  ) {
    this.history = new DocumentHistory(document, kind, { adopt: true })
    this.stored = stored
    this.delayMs = options.delayMs
    if (stored === null) this.schedule()
  }

  get document(): D {
    return this.history.currentDocument
  }
  get status(): DocumentSaveStatus {
    return this.statusValue
  }
  /** Changes with every new document or status (for `useSyncExternalStore`). */
  get snapshot(): number {
    return this.version
  }
  get steps(): { list: readonly StoreStep<Meta>[]; position: number } {
    return { list: this.stepList, position: this.stepPosition }
  }
  get canUndo(): boolean {
    return this.history.canUndo
  }
  get canRedo(): boolean {
    return this.history.canRedo
  }

  /** Calls `listener` after every commit, Undo and Redo (see `StepListener`). */
  onStep(listener: StepListener<D, Meta>): () => void {
    this.stepListeners.add(listener)
    return () => this.stepListeners.delete(listener)
  }
  private stepped(before: D, step: StoreStep<Meta>) {
    const after = this.document
    if (before === after) return
    for (const listener of [...this.stepListeners]) listener(before, after, step)
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  private emit() {
    this.version++
    for (const listener of [...this.listeners]) listener()
  }

  /**
   * Runs one edit as one undo step; the reason when it was refused. `meta`: who made it and why,
   * for the estimate's history (`ES-5`). `options.mergeTag`: a run of small edits (the board's
   * arrow-key nudge) that undo as one step while nothing came between them
   * (`CommitOptions.mergeTag`); the run is one entry of `steps`.
   */
  run(
    mutate: HistoryMutation<D>,
    label?: string,
    meta: Partial<Meta> = {},
    options: { mergeTag?: string } = {},
  ): RunResult {
    const before = this.document
    const preview = this.history.preview(mutate)
    if (preview.status === 'no-change') return { ok: true }
    const result = this.history.commit(preview, undefined, {
      ...(label ? { label } : {}),
      ...(options.mergeTag !== undefined ? { mergeTag: options.mergeTag } : {}),
    })
    if (result.status === 'committed') {
      const step = { label: label ?? 'Edit', at: new Date(), ...meta } as StoreStep<Meta>
      const merged =
        options.mergeTag !== undefined &&
        this.lastMerge?.tag === options.mergeTag &&
        this.lastMerge.position === this.stepPosition &&
        this.stepPosition === this.stepList.length
      this.stepList = merged
        ? [...this.stepList.slice(0, -1), step]
        : [...this.stepList.slice(Math.max(0, this.stepPosition - 199), this.stepPosition), step]
      this.stepPosition = this.stepList.length
      this.lastMerge =
        options.mergeTag !== undefined
          ? { tag: options.mergeTag, position: this.stepPosition }
          : null
      this.stepped(before, step)
      this.changed()
      return { ok: true }
    }
    if (result.status === 'rejected')
      return { ok: false, error: result.errors[0] ?? 'The edit was refused.' }
    return { ok: true }
  }

  /**
   * A change from outside the document's own edits, as a new revision without an undo step
   * (`DocumentHistory.applyExternal`): an estimate homed in a project mirrors the project's info
   * (project routes and motion), as a member PDF mirrors the project's takeoff setup
   * (`PdfSession.applyExternal`). `mutate` edits a copy, which is validated whole; the errors when
   * it is refused, else null (also when nothing changed). Not taken in a view-only document (it
   * could not be saved). No step listener is told: it is not a step.
   */
  applyExternal(mutate: (candidate: D) => void): string[] | null {
    if (this.history.viewOnly) return [this.history.viewOnly]
    const base = this.document
    const candidate = this.kind.clone(base)
    mutate(candidate)
    const errors = this.kind.validate(candidate)
    if (errors.length) return errors
    if (this.history.applyExternal(candidate) !== base) this.changed()
    return null
  }

  undo(): boolean {
    const before = this.document
    const undone = this.stepList[this.stepPosition - 1]
    const label = this.history.undoLabel ?? undone?.label ?? 'Edit'
    if (!this.history.undoShared()) return false
    this.stepPosition = Math.max(0, this.stepPosition - 1)
    this.stepped(before, { ...metaOf(undone), label: `Undo ${label}`, at: new Date() })
    this.changed()
    return true
  }
  redo(): boolean {
    const before = this.document
    const redone = this.stepList[this.stepPosition]
    const label = this.history.redoLabel ?? redone?.label ?? 'Edit'
    if (!this.history.redoShared()) return false
    this.stepPosition = Math.min(this.stepList.length, this.stepPosition + 1)
    this.stepped(before, { ...metaOf(redone), label: `Redo ${label}`, at: new Date() })
    this.changed()
    return true
  }

  private changed() {
    this.schedule()
    this.emit()
  }

  /**
   * Stops saving with `message` (a cloud document's conflict or lost access, `useCloudDocument`),
   * as the PDF session's `pause`: edits stay in the session, nothing more is written.
   */
  pause(message: string): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.paused = true
    this.setStatus({ state: 'failed', message })
  }

  private schedule() {
    if (this.paused) {
      this.emit()
      return
    }
    if (this.timer) clearTimeout(this.timer)
    if (this.statusValue.state !== 'conflict') this.setStatus({ state: 'saving' })
    this.timer = setTimeout(() => {
      this.timer = null
      void this.save()
    }, this.delayMs)
  }

  private setStatus(status: DocumentSaveStatus) {
    if (status.state === this.statusValue.state && status.message === this.statusValue.message)
      return
    this.statusValue = status
    this.emit()
  }

  /** Writes the current document now (waits for a write in progress first). */
  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
      await this.save()
    } else await this.saving
  }

  /**
   * Saves for closing (tile close, TC5), trying again after a failed write: why the library does
   * not hold this document, or null when it does. A caller keeps the document open on a reason.
   */
  async saveForClose(): Promise<string | null> {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    await this.save()
    if (this.document.revisionId === this.stored) return null
    return this.statusValue.message ?? 'This document could not be saved, so it stays open.'
  }

  private async save(): Promise<void> {
    // Two callers waiting on one write (a flush and the timer) must not both write the same
    // revision over the same base: the second would read as another tab's change.
    while (this.saving) await this.saving
    if (this.statusValue.state === 'conflict' || this.paused) return
    const document = this.document
    if (document.revisionId === this.stored) {
      this.setStatus({ state: 'saved' })
      return
    }
    const errors = this.writer.errors(document)
    if (errors.length) {
      this.setStatus({ state: 'failed', message: `Not saved: ${errors[0]}` })
      return
    }
    const run = (async () => {
      try {
        await this.writer.write(document, this.stored)
        this.stored = document.revisionId
        this.setStatus(
          this.document.revisionId === this.stored ? { state: 'saved' } : { state: 'saving' },
        )
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const conflict = (error as { code?: string }).code === 'conflict'
        this.setStatus({ state: conflict ? 'conflict' : 'failed', message })
      }
    })()
    this.saving = run
    await run
    this.saving = null
    if (this.document.revisionId !== this.stored && this.statusValue.state === 'saving')
      this.schedule()
  }

  /** Saves what is pending and stops (the document's last tab or window closed). */
  dispose() {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
      void this.save()
    }
    this.listeners.clear()
    this.stepListeners.clear()
  }
}
