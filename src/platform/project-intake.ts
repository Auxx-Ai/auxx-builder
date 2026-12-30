/**
 * Intake of received PDFs into a project's sheets (`src/pdf/intake`), lent by the router from the
 * PDF chunk (as the library import, `./pdf-library-importer.ts`), so the project's drop and Import
 * PDFs… start it from any app. Null where nothing lent it (the Shopify embed).
 */
import type { DrawingPhase } from '../guides/phase'

/** Where one volume's intake is. */
export interface ProjectIntakeProgress {
  stage: 'reading' | 'splitting' | 'indexing' | 'register' | 'records'
  done: number
  total: number
}

/**
 * Where a PDF of a drop came from on disk: a file of a bound folder, as the scanner listed it. On
 * accept the register writes a source record of it (`project-sources.ts`), so the folder's scans
 * recognize it as taken in. `folderHintId` is the binding's hint, when it has one.
 */
export interface ProjectIntakeOrigin {
  folderId: string
  folderHintId?: string
  /** Relative to the bound folder, `/` separated. */
  relativePath: string
  size: number
  mtimeMs: number
}

export interface ProjectIntakeRequest {
  projectId: string
  fileName: string
  bytes: Uint8Array
  /** The person's choice; absent: classified from the pages. */
  kind?: 'drawings' | 'specs'
  /**
   * The issue the volume came with (`PS-8`'s intake dialog): every new revision names it and the
   * project's issues list it. `name` blank: "Issue N" (issue order, IO4); `id`, the same for every
   * volume of one drop, keeps such a drop one issue. `date` (ISO 8601) defaults to today; `phase`
   * is Bring in issue's. Absent: an issue of the volume's own, "Issue N". `place`: where a new
   * issue goes in the project's history (issue order, D2, "Issue after"; `IssuePlace`,
   * `src/pdf/project/issue-place.ts`); absent, after the latest, as before.
   */
  issue?: {
    id?: string
    name: string
    date?: string
    phase?: DrawingPhase
    place?: { kind: 'start' } | { kind: 'after'; issueId: string }
  }
  signal?: AbortSignal
  onProgress?(progress: ProjectIntakeProgress): void
  /**
   * The volume as `accept` stored it: its SHA-256. Absent: the run stores it first. `journal`: the
   * drop's intake journal entry and this PDF's place in it: the run keeps its checkpoints there,
   * and continues from those an earlier run reached (a resume); its kind and issue are the entry's.
   */
  source?: { sha256: string; journal?: { id: string; pdf: number } }
  /**
   * The bound folder file this volume is: a source record is written with the register. With a
   * journal entry, the entry's `origin` is used instead (it survives a resume).
   */
  origin?: ProjectIntakeOrigin
}

/** A PDF of a drop as `accept` stores it: its name, its size when known, its file. */
export interface ProjectIntakeSourcePdf {
  fileName: string
  /** Bytes; absent: read from the file. */
  size?: number
  file(): Promise<Blob>
  /** The dialog's choices, kept in the intake journal for a resume. */
  kind?: 'drawings' | 'specs'
  issue?: ProjectIntakeRequest['issue']
  /** The bound folder file it is, kept in the intake journal for a resume. */
  origin?: ProjectIntakeOrigin
}

/**
 * `accept`'s answer: each PDF's stored source in drop order and the drop's intake journal entry
 * (absent where the storage keeps no journal), or why the drop is refused.
 */
export type ProjectIntakeAccepted =
  | { ok: true; sources: { sha256: string; byteLength: number }[]; journal?: string }
  | { ok: false; reason: string }

/**
 * One PDF of an unfinished drop as its intake journal holds it: where it is, and for the toast how
 * far its split got.
 */
export interface ProjectIntakeUnfinishedPdf {
  fileName: string
  state: 'queued' | 'running' | 'registered' | 'done' | 'failed' | 'cancelled'
  /** What it is taken in as, once chosen or read. */
  kind?: 'drawings' | 'specs'
  /** Why it failed (`failed`). */
  failure?: string
  /** Sheet files stored of the volume's groups, once it was read; absent before. */
  split?: { done: number; total: number }
  /** After-work it still owes (index, alignment, scales, links, the source's import). */
  owes: boolean
}

/** A drop of a project's whose intake was cut off (a refresh, a crash, a quit). */
export interface ProjectIntakeUnfinished {
  /** Its intake journal entry. */
  journal: string
  /** ISO 8601 time the drop was accepted. */
  createdAt: string
  pdfs: ProjectIntakeUnfinishedPdf[]
}

/** What one volume became. */
export interface ProjectIntakeSummary {
  /** The received volume, kept in the library as the project's hidden source. */
  volumeDocumentId: string
  kind: 'drawings' | 'specs'
  /** Sheet files written. */
  files: number
  /** `history`: sheets given an earlier revision (issue order, IO17); absent: none. */
  sheets: { added: number; revised: number; history?: number; unchanged: number }
  /**
   * The issue this intake made, when it made one: the panel offers Remove added sheets…, which
   * opens its Delete issue confirmation. Absent: none made.
   */
  createdIssueId?: string
  /**
   * The links made by themselves after this intake: made per sheet as each is ready (its views and
   * those of the sheets it names read, its scales set, a revised sheet aligned); resolves with
   * every piece's counts once all ran; null when the project turned them off or they could not be
   * made. Absent: not run.
   */
  links?: Promise<ProjectIntakeLinks | null>
  /**
   * The scales set at intake (its own line since `SG-13`, links on or off): resolves with the
   * number of sheets given a page scale or scale region once the new and revised sheets' views are
   * read. Absent: not run.
   */
  scales?: Promise<number>
  /**
   * The background index of the drawings this intake added or revised: the sheets are in the
   * project before it runs. `done()` counts those not queued or running any more (indexed or
   * failed), `watch` calls back on each change of the queue, and `settled` resolves once none is
   * queued or running. Absent: nothing handed on.
   */
  index?: {
    total: number
    done(): number
    watch(listener: () => void): () => void
    settled: Promise<void>
  }
  /**
   * What the scales, links and Compares of this intake have done and what they wait for, as they
   * go: `snapshot` now, `watch` on each change, `settled` once all three ended. Absent: none runs.
   */
  after?: {
    snapshot(): ProjectIntakeAfterWork
    watch(listener: () => void): () => void
    settled: Promise<unknown>
  }
  /**
   * The rest of the after-work this run owes: the source's library import and, with an intake
   * journal, the index passes and alignments it handed on; resolves once they settled, so the
   * drop's intake lock is held until then. Absent: none.
   */
  afterWork?: Promise<unknown>
}

/** The after-work of an intake as it goes (WO10); a part is absent when it does not run. */
export interface ProjectIntakeAfterWork {
  /** Sheets given a scale so far, and those waiting for their views or their revision compare. */
  scales?: { set: number; waitingForViews: number; waitingForCompare: number }
  /** Sheets whose links ran, and those waiting for views (and scales) or their revision compare. */
  links?: { linked: number; waitingForViews: number; waitingForCompare: number }
  /**
   * The revised sheets' alignment and Compare: `done` of `total`, and the earlier issue they are
   * compared with when it is one for all (null: several or unnamed).
   */
  compare?: { done: number; total: number; with: string | null }
}

/** What the links made by themselves after an intake wrote and left. */
export interface ProjectIntakeLinks {
  /** Links written (new, and earlier runs' moved or removed). */
  linked: number
  /** Callouts naming several sheets, left for Auto-setup's review. */
  choose: number
}

/** Runs one volume's intake; rejects with the reason to show, or an `AbortError`. */
export interface ProjectIntakeRunner {
  (request: ProjectIntakeRequest): Promise<ProjectIntakeSummary>
  /**
   * What intake would take the volume for without the person's choice (page sizes, then a text
   * sample: `classifyVolume`), for the intake dialog's default. Absent: not offered.
   */
  detect?(bytes: Uint8Array, signal?: AbortSignal): Promise<'drawings' | 'specs'>
  /**
   * Takes a drop in once its dialog is answered, before any intake starts: checks the storage has
   * room for the whole batch, asks it to persist, and stores every PDF as its source. Refused for
   * room, nothing is written; a store that fails refuses the drop with its reason, the PDFs stored
   * before it left to the asset store's grace period. Absent: each run stores its own.
   */
  accept?(
    projectId: string,
    pdfs: readonly ProjectIntakeSourcePdf[],
  ): Promise<ProjectIntakeAccepted>
  /**
   * The project's drops whose intake was cut off, oldest first. An entry older than
   * `ASSET_STORE.graceDays` is discarded here instead (IR10) and listed in `expired`; one that
   * ended with nothing owed is removed. `readOnly`: listed without removing or discarding anything
   * (a look without the project's intake lock). Absent: nothing resumes (the storage keeps no
   * journal).
   */
  unfinished?(
    projectId: string,
    options?: { readOnly?: boolean },
  ): Promise<{ unfinished: ProjectIntakeUnfinished[]; expired: ProjectIntakeUnfinished[] }>
  /**
   * Runs PDF `pdf` of the unfinished drop `journal` on from its checkpoints (D4): its stored source
   * read back, its kind and issue the entry's. A PDF already `done` reruns only the after-work it
   * still owes. Rejects as a run does.
   */
  resume?(
    projectId: string,
    journal: string,
    pdf: number,
    options?: Pick<ProjectIntakeRequest, 'signal' | 'onProgress'>,
  ): Promise<ProjectIntakeSummary>
  /**
   * Discards drop `journal` (Cancel, IR9), once this page's runs of it have stopped: a PDF whose
   * register landed is run on to its saved records first and stays, and the library import it still
   * owes is started; the rest of its after-work is queued on open from the saved project. Then its
   * entry, then the sources of its PDFs the register does not name.
   */
  discard?(projectId: string, journal: string): Promise<void>
}

let lent: (() => Promise<ProjectIntakeRunner>) | null = null

/** Lends the runner's loader; returns the take-back. */
export function lendProjectIntake(load: () => Promise<ProjectIntakeRunner>): () => void {
  lent = load
  return () => {
    if (lent === load) lent = null
  }
}

/** The lent runner's loader, or null. */
export const projectIntake = (): (() => Promise<ProjectIntakeRunner>) | null => lent

// ── Remove added sheets ────────────────────────────────────

const issueRemovers = new Map<string, (issueId: string) => void>()
const issueRemoverListeners = new Set<() => void>()

/**
 * Lends project `projectId`'s Remove added sheets…: the PDF app with the project open opens its
 * Delete issue confirmation for the issue an intake made (`createdIssueId`). Returns the take-back.
 */
export function lendIntakeIssueRemover(
  projectId: string,
  remove: (issueId: string) => void,
): () => void {
  issueRemovers.set(projectId, remove)
  for (const listener of issueRemoverListeners) listener()
  return () => {
    if (issueRemovers.get(projectId) !== remove) return
    issueRemovers.delete(projectId)
    for (const listener of issueRemoverListeners) listener()
  }
}

/** Project `projectId`'s lent Remove added sheets…, or null (no PDF app has the project open). */
export const intakeIssueRemover = (projectId: string): ((issueId: string) => void) | null =>
  issueRemovers.get(projectId) ?? null

/** Calls `listener` when a remover is lent or taken back; returns the unsubscribe. */
export function subscribeIntakeIssueRemovers(listener: () => void): () => void {
  issueRemoverListeners.add(listener)
  return () => issueRemoverListeners.delete(listener)
}

// ── Check 3 sheets… ─────────────────────────────────────────────────

/** What the PDF app with the project open lends the intake panel for an issue's revision links. */
export interface IntakeLinkCheck {
  /** How many sheets Check revision links… would show on the issue's pair (0: no line). */
  problems(issueId: string, signal: AbortSignal): Promise<number>
  /** Opens the dialog on the issue's pair. */
  open(issueId: string): void
}

const linkChecks = new Map<string, IntakeLinkCheck>()
const linkCheckListeners = new Set<() => void>()

/** Lends project `projectId`'s link check (a new one: count again). Returns the take-back. */
export function lendIntakeLinkCheck(projectId: string, check: IntakeLinkCheck): () => void {
  linkChecks.set(projectId, check)
  for (const listener of linkCheckListeners) listener()
  return () => {
    if (linkChecks.get(projectId) !== check) return
    linkChecks.delete(projectId)
    for (const listener of linkCheckListeners) listener()
  }
}

/** Project `projectId`'s lent link check, or null (no PDF app has the project open). */
export const intakeLinkCheck = (projectId: string): IntakeLinkCheck | null =>
  linkChecks.get(projectId) ?? null

/** Calls `listener` when a link check is lent or taken back; returns the unsubscribe. */
export function subscribeIntakeLinkChecks(listener: () => void): () => void {
  linkCheckListeners.add(listener)
  return () => linkCheckListeners.delete(listener)
}
