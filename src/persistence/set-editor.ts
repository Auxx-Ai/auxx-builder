/**
 * Edits of a Set from outside its panel (drawing index plan): the agent's `record_findings`,
 * `edit_findings`, `delete_findings` and `add_to_project`, the library's Add to set and the Sets
 * dialog. Each edit is one step of the set's own undo history in this tab: `undo` puts the set back
 * as it was before the step, as one new revision, while nothing else has changed the set since
 * (another tab's revision, a later edit not made here clears the history).
 *
 * A set the PDF app shows in its Set panel is edited through its set session (lent here as a
 * `SetEditSession`), so the panel shows the edit at once and saves stay in order; any other set is
 * read from and saved to the library with its revision as the base (another tab's newer revision is
 * a conflict, refused). Moved here from `src/pdf/project/set-editor.ts` so the design app and the
 * Estimator, which never import the PDF app, edit sets through the same history; the PDF app
 * re-exports it and lends its `PdfSetSession`.
 */
import { reviseProjectDocument, type ProjectDocument } from './project-document'
import type { SetLibrary } from './set-members'

/** What the editor needs of the PDF app's `PdfSetSession` (structurally). */
export interface SetEditSession {
  getState(): { set: ProjectDocument | null; conflict: string | null }
  /** Applies `change` to the shown set; resolves to the refusal, or null. */
  edit(change: (set: ProjectDocument) => ProjectDocument): Promise<string | null>
  /** Reads the shown set again from the library. */
  reload(): Promise<unknown>
  /**
   * Takes the stored set when another writer moved it on and nothing is unsaved in the session
   * (IR13, `PdfSetSession.catchUp`): the edit reads the current base, not the one the session
   * last saved.
   */
  catchUp?(): Promise<unknown>
}

let activeSession: SetEditSession | null = null

/** The PDF app lends its set session while it is mounted; returns the unlend. */
export function lendSetEditSession(session: SetEditSession): () => void {
  activeSession = session
  return () => {
    if (activeSession === session) activeSession = null
  }
}
/** The PDF app's set session, or null (the PDF app is not shown). */
const activeSetEditSession = (): SetEditSession | null => activeSession

/** What an edit came to. */
export type SetEditOutcome =
  | { ok: true; changed: true; set: ProjectDocument; label: string; dryRun?: true }
  | { ok: true; changed: false; set: ProjectDocument }
  | { ok: false; reason: string }

interface SetStep {
  label: string
  /** The set before the step and after it (as saved). */
  before: ProjectDocument
  after: ProjectDocument
  /** What must follow the step off the project's document when it is undone or redone. */
  follow?: SetStepFollow
  /** Asked before an undo or redo: a reason refuses it, with nothing moved. */
  guard?: (redo: boolean) => Promise<string | null>
  /** Fields beyond `CONTENT_KEYS` this step changed, so its undo restores them too. */
  restores?: readonly ('sheets' | 'issues')[]
}

/** Runs after a step's undo (`redo`: its redo), for what lives outside the project (estimates). */
export type SetStepFollow = (redo: boolean) => Promise<void> | void

/** What a step asks of its undo beyond the project's content (`SetEditor.edit`). */
export type SetStepOptions = Pick<SetStep, 'follow' | 'guard' | 'restores'>

/** The fields an undo puts back: everything but identity and revision. */
const CONTENT_KEYS = [
  'name',
  'members',
  'folders',
  'findings',
  'sheetLinks',
  'formValues',
  // The drawing phase (`set_phase`); a member's own phase is in `members`.
  'phase',
  // The takeoff guide state (project layers and checklist).
  'guides',
  // The edge rules of region detection and Fill area (Not an edge, Ignore similar).
  'regionEdges',
  // The project's info (`set_project_info`, Project settings), its cost books and markup template,
  // so their steps undo too.
  'info',
  // The team's rows (Project › Team, Add to team…, `set_project_info`).
  'team',
  'costBookIds',
  'markupTemplate',
  // The level list (Confirm all, Project › Levels and grids), the project grid and areas.
  'levels',
  'grid',
  'areas',
  // The levels rejected from the drawings' proposals (Reject on the Drawing index's Levels).
  'rejectedLevels',
  // Merged levels: the dismissed merge suggestions.
  'dismissedLevelMerges',
  // Levels renumbered between issues: the rules and split pairs.
  'levelShifts',
  'levelsNotSame',
  // The Home records (the checklist keeps scope items in step, H15; the agent's tools, H22).
  'status',
  'scope',
  'notes',
  'contacts',
  // Schema 14's contacts until they move into the Company directory.
  'legacyContacts',
  'files',
  'job',
  // The takeoff's hand rows and corrected values, one undo step per write.
  'takeoffRows',
  // A template applied is one step: its folders and sets, and the pick.
  'takeoff',
  'takeoffTemplates',
  // A sign-off and an issue are one step each.
  'takeoffSignOff',
] as const

/** At most this many steps are kept per set. */
const MAX_STEPS = 100

export class SetEditor {
  private readonly undoSteps = new Map<string, SetStep[]>()
  private readonly redoSteps = new Map<string, SetStep[]>()
  private readonly listeners = new Set<(id: string) => void>()

  /**
   * Calls `listener` with a set's id after each edit, undo or redo made here. An edit of the set
   * the PDF app's Set panel shows lands in that panel first and reaches the library only when it
   * saves, so a reader of the library (an estimate's project info) reads again through `read` on
   * this. Returns the unsubscribe.
   */
  subscribe(listener: (id: string) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private changed(id: string): void {
    for (const listener of this.listeners) listener(id)
  }

  constructor(
    private readonly library: Pick<SetLibrary, 'readProject' | 'saveProject'>,
    private readonly session: () => SetEditSession | null = activeSetEditSession,
  ) {}

  /** The session showing set `id`, when there is one with no conflict. */
  private showing(id: string): SetEditSession | null {
    const session = this.session()
    const state = session?.getState()
    return session && state?.set?.documentId === id && !state.conflict ? session : null
  }

  /**
   * The set as this tab knows it last: the Set panel's, else the library's. The panel's is caught
   * up with the library first (IR13): a writer of this page that saves past the session (the
   * Sheets tab's setup save) would otherwise leave it on an old revision, and a second intake's
   * register made on it was refused as another tab's change.
   */
  async read(id: string): Promise<ProjectDocument> {
    await this.showing(id)?.catchUp?.()
    const shown = this.showing(id)?.getState().set
    return shown ? structuredClone(shown) : this.library.readProject(id)
  }

  /**
   * Applies `change` to set `id` (an edit returning the next set, the same set for no change, or a
   * refusal; it may read first, as a re-attach reads the index, so it decides on the set it
   * changes) as one step `label`; with `dryRun`, only previews it. With `quiet` the change is
   * bookkeeping, not the person's step (project folders, PF8 and PF9): it is saved without an undo
   * step and the history is kept, its neighbouring steps leading from it. An undo past it may put
   * the bookkeeping back as it was; the next scan writes it again. `follow`: run when the step is
   * undone or redone, so what the step moved off the project's document moves back with it; `guard`
   * can refuse that first; `restores`: fields it changed that a step's undo does not otherwise touch.
   */
  async edit(
    id: string,
    label: string,
    change: (set: ProjectDocument) => ProjectDocument | string | Promise<ProjectDocument | string>,
    options: { dryRun?: boolean; quiet?: boolean } & SetStepOptions = {},
  ): Promise<SetEditOutcome> {
    let current: ProjectDocument
    try {
      current = await this.read(id)
    } catch (error) {
      return { ok: false, reason: messageOf(error, 'The project could not be read.') }
    }
    const next = await change(current)
    if (typeof next === 'string') return { ok: false, reason: next }
    if (next === current) return { ok: true, changed: false, set: current }
    if (options.dryRun) return { ok: true, changed: true, set: next, label, dryRun: true }
    const refusal = await this.commit(current, next)
    if (refusal) return { ok: false, reason: refusal }
    if (options.quiet) {
      const undo = this.undoSteps.get(id)
      const top = undo?.at(-1)
      if (undo && top && top.after.revisionId === current.revisionId)
        undo[undo.length - 1] = { ...top, after: next }
      const redo = this.redoSteps.get(id)
      const undone = redo?.at(-1)
      if (redo && undone && undone.before.revisionId === current.revisionId)
        redo[redo.length - 1] = { ...undone, before: next }
    } else {
      this.push(this.undoSteps, id, {
        label,
        before: current,
        after: next,
        ...(options.follow ? { follow: options.follow } : {}),
        ...(options.guard ? { guard: options.guard } : {}),
        ...(options.restores ? { restores: options.restores } : {}),
      })
      this.redoSteps.delete(id)
    }
    this.changed(id)
    return { ok: true, changed: true, set: next, label }
  }

  /** Undoes the last step on set `id` made here (`redo`: redoes the last undone one). */
  async undo(id: string, redo = false): Promise<SetEditOutcome> {
    const from = redo ? this.redoSteps : this.undoSteps
    const to = redo ? this.undoSteps : this.redoSteps
    const step = from.get(id)?.at(-1)
    if (!step)
      return {
        ok: false,
        reason: redo ? 'Nothing to redo on this project.' : 'Nothing to undo on this project.',
      }
    let current: ProjectDocument
    try {
      current = await this.read(id)
    } catch (error) {
      return { ok: false, reason: messageOf(error, 'The project could not be read.') }
    }
    const expected = redo ? step.before : step.after
    if (current.revisionId !== expected.revisionId) {
      this.undoSteps.delete(id)
      this.redoSteps.delete(id)
      return {
        ok: false,
        reason:
          'The project changed since (another window or edit), so its undo history was cleared.',
      }
    }
    const refused = await step.guard?.(redo)
    if (refused) return { ok: false, reason: refused }
    const target = redo ? step.after : step.before
    const next = reviseProjectDocument(current, (draft) => {
      const record = draft as unknown as Record<string, unknown>
      for (const key of [...CONTENT_KEYS, ...(step.restores ?? [])]) {
        const value = (target as unknown as Record<string, unknown>)[key]
        if (value === undefined) delete record[key]
        else record[key] = structuredClone(value)
      }
    })
    const refusal = await this.commit(current, next)
    if (refusal) return { ok: false, reason: refusal }
    const steps = from.get(id)!
    steps.pop()
    // `next` holds what the neighbouring steps expect under a new revision: the step now leads
    // from (or to) it, and so does the step below it.
    const below = steps.at(-1)
    if (below)
      steps[steps.length - 1] = redo ? { ...below, before: next } : { ...below, after: next }
    this.push(to, id, redo ? { ...step, after: next } : { ...step, before: next })
    await step.follow?.(redo)
    this.changed(id)
    return { ok: true, changed: true, set: next, label: step.label }
  }

  /** The label of the step `undo` (or redo) would take on set `id`, or null. */
  nextStep(id: string, redo = false): string | null {
    return (redo ? this.redoSteps : this.undoSteps).get(id)?.at(-1)?.label ?? null
  }

  private push(steps: Map<string, SetStep[]>, id: string, step: SetStep) {
    const list = steps.get(id) ?? []
    list.push(step)
    if (list.length > MAX_STEPS) list.shift()
    steps.set(id, list)
  }

  /** Saves `next` over `current`; the refusal, or null. */
  private async commit(current: ProjectDocument, next: ProjectDocument): Promise<string | null> {
    const shown = this.showing(current.documentId)
    if (shown && shown.getState().set?.revisionId === current.revisionId) {
      let applied = false
      const refusal = await shown.edit((set) => {
        if (set.revisionId !== current.revisionId) return set
        applied = true
        return next
      })
      return refusal ?? (applied ? null : 'The project changed meanwhile; try again.')
    }
    try {
      await this.library.saveProject(next, current.revisionId)
      // The Set panel showing it (opened meanwhile) reads it again; one in conflict keeps its edits
      // and the conflict shown, for the person to choose.
      const session = this.session()
      const state = session?.getState()
      if (session && state?.set?.documentId === current.documentId && !state.conflict)
        void session.reload()
      return null
    } catch (error) {
      return messageOf(error, 'The project could not be saved.')
    }
  }
}

const editors = new WeakMap<object, SetEditor>()

/**
 * The one `SetEditor` of a library in this tab (the agent's set tools and the Drawing index panel),
 * so an edit from either is undone from either: one undo history per set.
 */
export function sharedSetEditor(
  library: Pick<SetLibrary, 'readProject' | 'saveProject'>,
): SetEditor {
  let editor = editors.get(library)
  if (!editor) {
    editor = new SetEditor(library)
    editors.set(library, editor)
  }
  return editor
}

const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback
