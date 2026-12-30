/**
 * The app's long-running work, one store for every surface that shows it: the ribbon-edge bar, the
 * status-bar slot and its task list, a view tile's first-draw bar. A source starts a task, updates
 * its progress and ends it; surfaces read snapshots. Labels are kinds (with an optional detail such
 * as a file name), never text: the surfaces word them.
 *
 * Not saved and not undoable; per page.
 *
 * Every task is also the telemetry interaction `job.<kind>` from its start to its end, with its
 * phase and how it ended in the context.
 */
import { type InteractionHandle, interaction } from '../telemetry'

/** What a task is: the surfaces word each kind (`activityLabel`). */
export type ActivityKind =
  | 'document.open'
  | 'view.draw'
  | 'view.prepare'
  | 'family.evaluate'
  | 'kernel.load'
  | 'job'
  | 'import.revit'
  | 'import.ifc'
  | 'import.pdf'
  | 'export'
  | 'cloud.sync'
  | 'geometry.joins'

/** Phases of `document.open` (LMA8), in their order. */
export type DocumentOpenPhase =
  | 'read'
  | 'upgrade'
  | 'validate'
  | 'describe'
  | 'draw'
  | 'evaluate'
  | 'shaders'

/**
 * Phases of an `export`, in their order; the PDF export's own phases (`PdfExportPhase`) by the same
 * names.
 */
export type ExportPhase = 'prepare' | 'visibility' | 'models' | 'pictures' | 'write' | 'save'

/** A task's phase: `document.open`'s or `export`'s. */
export type ActivityPhase = DocumentOpenPhase | ExportPhase

/**
 * Where a task belongs: the whole app (ribbon edge), one document (ribbon edge while it is the
 * active document), or one view of a document (that view's tile, during its first draw).
 */
export type ActivityScope =
  | { kind: 'app' }
  | { kind: 'document'; documentId: string }
  | { kind: 'view'; documentId: string; viewKey: string }

export interface ActivityProgress {
  /** Units done; with `total`, a determinate bar. */
  done?: number
  total?: number
  /** `document.open` and `export` only: the phase running now. */
  phase?: ActivityPhase
}

/** What an ended task still offers in the task list; like the kinds, the surfaces word it. */
export interface ActivityAction {
  kind: 'report'
  run: () => void
}

export interface ActivityStart extends ActivityProgress {
  kind: ActivityKind
  scope: ActivityScope
  /** A file or document name the label shows beside the kind. */
  detail?: string
  /**
   * Offered as Cancel in the task list. Only imports, exports and jobs pass one. Called once; the
   * source then ends the task with `canceled()`.
   */
  cancel?: () => void
}

export type ActivityState = 'running' | 'done' | 'failed' | 'canceled'

export interface ActivityTask extends ActivityStart {
  readonly id: number
  /** `now()` when it started (ms). */
  readonly startedAt: number
  readonly state: ActivityState
  /** `now()` when it ended. */
  readonly endedAt?: number
  /** A failed task's message, shown in the task list. */
  readonly error?: string
  /** A finished task's button in the task list (an import's report). */
  readonly action?: ActivityAction
}

/** What a source holds for one task. Calls after the task ended do nothing. */
export interface ActivityHandle {
  readonly id: number
  update(progress: ActivityProgress & { detail?: string }): void
  done(action?: ActivityAction): void
  fail(message: string): void
  canceled(): void
}

export interface ActivitySnapshot {
  /** Running tasks, oldest first. */
  readonly running: readonly ActivityTask[]
  /** The last ended tasks, newest first (at most `RECENT_ACTIVITY_LIMIT`). */
  readonly recent: readonly ActivityTask[]
}

/** How many ended tasks the task list keeps. */
export const RECENT_ACTIVITY_LIMIT = 5

export interface ActivityStore {
  start(task: ActivityStart): ActivityHandle
  /** The same object until something changes (for `useSyncExternalStore`). */
  snapshot(): ActivitySnapshot
  subscribe(listener: () => void): () => void
  /** Forgets the ended tasks (the task list's Clear). */
  clearRecent(): void
}

const EMPTY: ActivitySnapshot = Object.freeze({ running: [], recent: [] })

/** Tasks across every store of the page, so two stores' tasks never share an interaction. */
let nextJobKey = 1

/** Opens task `start`'s `job.<kind>` interaction; null when the recorder fails (it never throws here). */
function openJob(start: ActivityStart): InteractionHandle | null {
  try {
    return interaction(
      `job.${start.kind}`,
      start.phase ? { extra: { phase: start.phase } } : undefined,
      `activity-${nextJobKey++}`,
    )
  } catch {
    return null
  }
}

function noteJob(handle: InteractionHandle | null, extra: Record<string, string>, end = false) {
  if (!handle) return
  try {
    handle.update({ extra })
    if (end) handle.end()
  } catch {
    /* the recorder's failure is not the task's */
  }
}

/** A store with its own clock (tests pass one). */
export function createActivityStore(now: () => number = () => performance.now()): ActivityStore {
  let nextId = 1
  let running: ActivityTask[] = []
  let recent: ActivityTask[] = []
  let snapshot: ActivitySnapshot = EMPTY
  const listeners = new Set<() => void>()
  const jobs = new Map<number, InteractionHandle | null>()
  const changed = () => {
    snapshot = { running, recent }
    for (const listener of [...listeners]) listener()
  }
  const end = (
    id: number,
    state: Exclude<ActivityState, 'running'>,
    result: Pick<ActivityTask, 'error' | 'action'> = {},
  ) => {
    const task = running.find((each) => each.id === id)
    if (!task) return
    running = running.filter((each) => each.id !== id)
    const ended: ActivityTask = { ...task, state, endedAt: now(), ...result }
    recent = [ended, ...recent].slice(0, RECENT_ACTIVITY_LIMIT)
    noteJob(jobs.get(id) ?? null, { state }, true)
    jobs.delete(id)
    changed()
  }
  return {
    start(start) {
      const id = nextId++
      running = [...running, { ...start, id, startedAt: now(), state: 'running' }]
      jobs.set(id, openJob(start))
      changed()
      return {
        id,
        update(progress) {
          const index = running.findIndex((each) => each.id === id)
          if (index < 0) return
          const task = running[index] as ActivityTask & Record<string, unknown>
          // A report that changes nothing keeps the snapshot and notifies no one.
          const entries = Object.entries(progress) as [string, unknown][]
          if (entries.every(([key, value]) => task[key] === value)) return
          const next = [...running]
          next[index] = { ...task, ...progress }
          running = next
          // A `document.open` phase is the job's phase from here on.
          if (progress.phase && progress.phase !== task.phase)
            noteJob(jobs.get(id) ?? null, { phase: progress.phase })
          changed()
        },
        done: (action) => end(id, 'done', action ? { action } : {}),
        fail: (message) => end(id, 'failed', message ? { error: message } : {}),
        canceled: () => end(id, 'canceled'),
      }
    },
    snapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    clearRecent() {
      if (!recent.length) return
      recent = []
      changed()
    },
  }
}

/** The page's store. */
export const activities: ActivityStore = createActivityStore()

/**
 * A store that shows and records nothing, for a job whose caller reports the work it is part of as
 * one task of its own (a Revit import's read and apply).
 */
export const SILENT_ACTIVITIES: ActivityStore = {
  start: () => ({ id: 0, update() {}, done() {}, fail() {}, canceled() {} }),
  snapshot: () => EMPTY,
  subscribe: () => () => {},
  clearRecent() {},
}
