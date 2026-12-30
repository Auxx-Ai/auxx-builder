/**
 * Live editing of a project, per sheet (live editing). Behind the `liveProject` feature flag; the
 * project tab starts it over its store (`project-tab-live.ts` in `src/pdf/app`, the store's
 * `attachLive`).
 *
 * - **One `DocumentRoom` per project** (the project's document id), as for any live document.
 * - **The live document** is the project history's document (`ProjectHistoryDocument`) with its
 *   `sheets` widened to every sheet the tab holds: the sheets edited this session (the history's)
 *   over the loaded ones as loaded. `sheets` is a **keyed collection** (`PROJECT_LIVE_SPEC`), so an
 *   edit of a markup is an operation on that markup of that sheet, never a `set` of the sheet's
 *   whole records as a map value would be (`src/live/ops.ts`).
 * - **Sheets the tab has not loaded** are parts it does not hold (`LiveParts`): their operations
 *   are queued by sheet in the session, and applied when the store loads the sheet
 *   (`ProjectLiveSheets.sheetLoaded`, after the sheet's stored `seq`). An eviction is not an edit
 *   (`sheetEvicted`).
 * - **Checkpoints per sheet:** the saving tab stores the sheets changed since its last checkpoint
 *   (`saverPlan`: load the queued ones first), then reports them with the `seq` each holds
 *   (`sheetsStored`, `live-parts`); every tab forgets what it queued for them up to there. The
 *   project checkpoint (`live-checkpoint`, the project document's revision) is sent only once every
 *   sheet changed up to its `seq` is stored, so a tab that joins at a checkpoint reads every sheet
 *   from storage with every operation up to it.
 * - **The setup** is a map of depth 2 (`setup.layers`, `setup.records.measurementTypes`, ...): two
 *   people editing different setup sections merge, the same section is the later one's (the PDF's
 *   setup lists are audited for record-wise merging in `LIVE-3`).
 *
 * Undo and Redo while live invert one's own edits field by field (`rebaseChange`) over the widened
 * document; when the session ends the history gets its own `rebaseProjectStep` back.
 */
import { featureFlag } from '../../config/feature-flags'
import type { JsonObject, LiveOp, LiveSpec } from '../../live/ops'
import type { LivePartSeqs } from '../../live/protocol'
import {
  type LiveHistory,
  type LiveParts,
  LiveSession,
  type LiveSessionOptions,
} from '../../live/session'
import { type ProjectHistoryDocument, rebaseProjectStep } from '../store/project-history'
import type { ProjectSheetContent } from '../store/project-types'

/** A project's live document: the history's document with every sheet the tab holds. */
export type ProjectLiveDocument = ProjectHistoryDocument

/** How a project syncs (see the file comment). */
export const PROJECT_LIVE_SPEC: LiveSpec = Object.freeze({
  // `external` is this tab's undo state of a cascade's unloaded sheets, never synced. `register` is
  // the project document's, saved by compare-and-swap on its revision. `sessionGuides` are this
  // window's guide lines and ruler settings, never shared.
  ignore: ['revisionId', 'parentRevisionId', 'projectId', 'external', 'register', 'sessionGuides'],
  maps: { setup: 2 },
  collections: {
    sheets: {
      keyed: true,
      collections: { markups: {}, groups: {}, calibrations: {} },
    },
  },
}) as LiveSpec

/** The sheet an operation belongs to, or null (the setup). */
export function projectSheetOfOp(op: LiveOp): string | null {
  const first = op.at[0]
  if (first) return first.c === 'sheets' ? first.id : null
  if (op.op === 'insert' && op.collection === 'sheets') {
    const id = (op.record as JsonObject).id
    return typeof id === 'string' ? id : null
  }
  if (op.op === 'set' && op.field[0] === 'sheets' && op.field.length > 1) return op.field[1]
  return null
}

/** What the adapter needs of the store's history (`ProjectHistory`, a `DocumentHistory`). */
export type ProjectLiveStoreHistory = LiveHistory<ProjectHistoryDocument>

/**
 * The project history seen as the live document (the session's `LiveHistory`) and the sheets the
 * tab holds (`LiveParts`). The store calls `sheetLoaded` when it loads a sheet's records and
 * `sheetEvicted` before it drops one; `attach` hands it the session.
 */
export class ProjectLiveSheets implements LiveHistory<ProjectLiveDocument>, LiveParts {
  /** The held sheets that the history does not hold, as loaded (the store's originals). */
  private readonly loaded = new Map<string, ProjectSheetContent>()
  /** A sheet `sheetLoaded` is admitting: its original, for `applyExternal`. */
  private admitting: { sheetId: string; content: ProjectSheetContent } | null = null
  private session: LiveSession<ProjectLiveDocument> | null = null
  private memo: {
    history: ProjectHistoryDocument
    version: number
    live: ProjectLiveDocument
  } | null = null
  private version = 0

  constructor(
    private readonly history: ProjectLiveStoreHistory,
    /** The sheets the store has loaded now (their records as loaded). */
    loaded: ReadonlyMap<string, ProjectSheetContent> = new Map(),
  ) {
    for (const [id, content] of loaded) this.loaded.set(id, content)
  }

  attach(session: LiveSession<ProjectLiveDocument>): void {
    this.session = session
  }

  // LiveParts
  partOf = projectSheetOfOp
  holds(sheetId: string): boolean {
    return this.loaded.has(sheetId) || Object.hasOwn(this.history.currentDocument.sheets, sheetId)
  }

  // LiveHistory
  get currentDocument(): ProjectLiveDocument {
    const history = this.history.currentDocument
    if (this.memo && this.memo.history === history && this.memo.version === this.version)
      return this.memo.live
    const live = this.toLive(history)
    this.memo = { history, version: this.version, live }
    return live
  }

  applyExternal(document: ProjectLiveDocument): ProjectLiveDocument {
    const current = this.history.currentDocument
    const sheets: Record<string, ProjectSheetContent> = {}
    for (const [id, content] of Object.entries(document.sheets)) {
      if (!this.holds(id)) {
        // Admitted now (`sheetLoaded`): its original is the stored records.
        const original = this.admitting?.sheetId === id ? this.admitting.content : content
        this.loaded.set(id, original)
        this.version++
      }
      // A sheet that differs from its original is the history's (it is saved as edited).
      if (content !== this.loaded.get(id)) sheets[id] = content
    }
    for (const id of [...this.loaded.keys()])
      if (!Object.hasOwn(document.sheets, id)) {
        // Released (`sheetEvicted`).
        this.loaded.delete(id)
        this.version++
      }
    // An edited sheet the live document no longer holds (not expected: edited sheets are pinned).
    for (const [id, content] of Object.entries(current.sheets))
      if (!Object.hasOwn(document.sheets, id)) sheets[id] = content
    this.history.applyExternal({
      ...current,
      setup: document.setup,
      setupRevision: document.setupRevision,
      sheets,
    })
    return this.currentDocument
  }

  setRebase(
    rebase:
      | ((
          current: ProjectLiveDocument,
          from: ProjectLiveDocument,
          to: ProjectLiveDocument,
        ) => ProjectLiveDocument)
      | null,
  ): void {
    if (!rebase) {
      this.history.setRebase(rebaseProjectStep)
      return
    }
    this.history.setRebase((current, from, to) => {
      let next = this.toHistory(
        rebase(this.toLive(current), this.toLive(from), this.toLive(to)),
        current,
      )
      // A register step's register (not synced) moves as the snapshots have it.
      if (from.register !== to.register) next = { ...next, register: to.register }
      // The session's guide lines (not synced) move as the snapshots have them.
      if (from.sessionGuides !== to.sessionGuides)
        next = { ...next, sessionGuides: to.sessionGuides }
      // The step's own cascade patches (`external`, not synced) move as the snapshots have them.
      if (from.external === to.external) return next
      const external = { ...current.external }
      for (const id of new Set([
        ...Object.keys(from.external ?? {}),
        ...Object.keys(to.external ?? {}),
      ])) {
        if (from.external?.[id] === to.external?.[id]) continue
        const state = to.external?.[id]
        if (state) external[id] = state
        else delete external[id]
      }
      return { ...next, external }
    })
  }

  // The store's side

  /**
   * The store loaded sheet `sheetId` (its records as stored, holding every batch up to
   * `storedSeq` when known): the operations queued for it are applied on top.
   */
  sheetLoaded(sheetId: string, content: ProjectSheetContent, storedSeq?: number | null): void {
    if (this.holds(sheetId)) return
    if (!this.session) {
      this.loaded.set(sheetId, content)
      this.version++
      return
    }
    this.admitting = { sheetId, content }
    try {
      this.session.admit(
        sheetId,
        (document) => ({ ...document, sheets: { ...document.sheets, [sheetId]: content } }),
        storedSeq,
      )
    } finally {
      this.admitting = null
    }
  }

  /**
   * The store wants to drop sheet `sheetId` from memory: false while the room has not numbered a
   * local edit of it (keep it), else it is released (later operations of it queue again).
   */
  sheetEvicted(sheetId: string): boolean {
    if (!this.loaded.has(sheetId))
      return !Object.hasOwn(this.history.currentDocument.sheets, sheetId)
    if (this.session?.hasPending(sheetId)) return false
    if (!this.session) {
      this.loaded.delete(sheetId)
      this.version++
      return true
    }
    this.session.release(sheetId, (document) => {
      const { [sheetId]: _dropped, ...sheets } = document.sheets
      return { ...document, sheets }
    })
    return true
  }

  /**
   * What the saving tab stores next: the queued sheets to load first (`load`), then the held
   * sheets changed since its last per-sheet checkpoint `sinceSeq`, with the `seq` each will hold
   * (`save`). After the store saved them: `sheetsStored`.
   */
  saverPlan(sinceSeq: number): { load: string[]; save: LivePartSeqs } {
    const session = this.session
    if (!session) return { load: [], save: {} }
    const changed = session.partsChangedSince(sinceSeq)
    const save: LivePartSeqs = {}
    for (const [id, seq] of Object.entries(changed)) if (this.holds(id)) save[id] = seq
    return { load: session.deferredParts(), save }
  }

  /** The saving tab stored these sheets holding every batch up to each one's `seq`. */
  sheetsStored(parts: LivePartSeqs): void {
    this.session?.partsStored(parts)
  }

  /** The held sheets' records now (the history's, else as loaded). */
  sheetContent(sheetId: string): ProjectSheetContent | undefined {
    return this.history.currentDocument.sheets[sheetId] ?? this.loaded.get(sheetId)
  }

  private toLive(history: ProjectHistoryDocument): ProjectLiveDocument {
    if (!this.loaded.size) return history
    const sheets: Record<string, ProjectSheetContent> = {}
    for (const [id, content] of this.loaded) sheets[id] = content
    Object.assign(sheets, history.sheets)
    return { ...history, sheets }
  }

  /** A live document back as the history's: only sheets that differ from their originals. */
  private toHistory(
    live: ProjectLiveDocument,
    base: ProjectHistoryDocument,
  ): ProjectHistoryDocument {
    const sheets: Record<string, ProjectSheetContent> = {}
    for (const [id, content] of Object.entries(live.sheets))
      if (content !== this.loaded.get(id)) sheets[id] = content
    return { ...base, setup: live.setup, setupRevision: live.setupRevision, sheets }
  }
}

/** What `startProjectLive` takes: the session's options without the spec, history and parts. */
export type ProjectLiveOptions = Omit<
  LiveSessionOptions<ProjectLiveDocument>,
  'spec' | 'history' | 'parts' | 'base' | 'pending'
> & {
  history: ProjectLiveStoreHistory
  /** The sheets the store has loaded when the session starts. */
  loaded?: ReadonlyMap<string, ProjectSheetContent>
}

/**
 * A live session of the project per sheet, or null while the `liveProject` flag is off. The
 * transport (`src/cloud/room/live-connection.ts`) hands the session the room's messages.
 */
export function startProjectLive(
  options: ProjectLiveOptions,
): { session: LiveSession<ProjectLiveDocument>; sheets: ProjectLiveSheets } | null {
  if (!featureFlag('liveProject')) return null
  const { history, loaded, ...rest } = options
  const sheets = new ProjectLiveSheets(history, loaded)
  const session = new LiveSession<ProjectLiveDocument>({
    ...rest,
    spec: PROJECT_LIVE_SPEC,
    history: sheets,
    parts: sheets,
  })
  sheets.attach(session)
  return { session, sheets }
}

/** What a tab shows the others in a project: the sheet on screen and the selected markups. */
export const projectPresence = (sheetId: string | null, markupIds: readonly string[] = []) => ({
  sheetId,
  markupIds: markupIds.slice(0, 20),
})
