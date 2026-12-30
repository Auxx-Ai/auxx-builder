/**
 * Sheets going up to a project's workspace, in words: one reading of the sheet sync's progress for
 * the location chip, the Move dialog's sheets step, the agent's `location.sheets` and the
 * background work card's row. Pure; the card's row comes from `createSheetUploadRows`, fed by
 * `ProjectMoveProvider`.
 *
 * A saved markup goes up a sheet at a time, all day, so a few sheets' records are no upload: nothing
 * shows below `SHEET_UPLOAD_SHOWN_FROM`. A file neither held by the cloud nor on this device
 * (`absent`) is nothing this device can fix, and on a second device it only means the first has not
 * finished: it is said, and is no failure.
 */
import type { BackgroundRow } from './background-work/rows'

/** `SheetSyncProgress` as read here (`src/ui` reaches the cloud through the platform's types). */
export interface SheetUploadProgress {
  phase: 'checking' | 'uploading' | 'pushing' | 'done' | 'stopped'
  stopped: 'offline' | 'signed-out' | 'refused' | 'storage-full' | 'failed' | 'files' | null
  done: number
  total: number
  failed: readonly { sha256: string; error: string }[]
  absent: readonly string[]
  tooLarge: readonly { sheetId: string }[]
  pushing: number
  error: string | null
}

/** How many sheets' records waiting count as an upload to show. */
export const SHEET_UPLOAD_SHOWN_FROM = 10

export type SheetUploadState =
  /** A pass is working something out; nothing new to say. */
  | 'checking'
  | 'uploading'
  /** Work is left and waits for a connection or a sign-in. */
  | 'waiting'
  | 'could-not'
  /** Nothing to upload. */
  | 'idle'

export interface SheetUploadView {
  state: SheetUploadState
  done: number
  total: number
  /** Sheets whose records have yet to go up. */
  pushing: number
  /** "Uploading sheets, 412 of 1,280", or why not; null when there is nothing to say. */
  line: string | null
  /** Files that failed. */
  failedFiles: number
  /** Sheets over the record limit, which stay on this device (PW6). */
  tooLarge: number
  /** Files in neither the cloud nor on this device. */
  absent: number
  storageFull: boolean
  /** Something this device could not send: the chip's warning and Fix… (PW13). */
  stuck: boolean
}

const count = (n: number) => n.toLocaleString('en-US')
const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`

/** Why sheets did not go up, in a sentence per reason. */
function stuckText(progress: SheetUploadProgress): string | null {
  const left = progress.total - progress.done - progress.absent.length
  const parts: string[] = []
  if (progress.stopped === 'storage-full')
    parts.push(
      left > 0
        ? `The workspace is full: ${plural(left, 'sheet file')} could not go up.`
        : 'The workspace is full.',
    )
  else if (progress.failed.length)
    parts.push(`${plural(progress.failed.length, 'sheet file')} could not go up. Trying again.`)
  else if (progress.stopped === 'failed') parts.push('Sheets could not go up. Trying again.')
  if (progress.tooLarge.length)
    parts.push(
      `${plural(progress.tooLarge.length, 'sheet')} over the size limit, kept on this device.`,
    )
  return parts.length ? parts.join(' ') : null
}

/** What `progress` says; null: this project has no sheet sync. */
export function sheetUploadView(progress: SheetUploadProgress | null): SheetUploadView | null {
  if (!progress) return null
  const { done, total, pushing, phase, stopped } = progress
  const absent = progress.absent.length
  const remaining = Math.max(0, total - done - absent - progress.failed.length)
  const many = pushing >= SHEET_UPLOAD_SHOWN_FROM
  const files = `${count(done)} of ${count(total)}`
  const work =
    remaining > 0
      ? `Uploading sheets, ${files}`
      : many
        ? `Uploading sheet markups, ${count(pushing)} to go`
        : null
  const stuck =
    stopped === 'storage-full' ||
    stopped === 'failed' ||
    progress.failed.length > 0 ||
    progress.tooLarge.length > 0
  const parts = { done, total, pushing, failedFiles: progress.failed.length, absent }
  const rest = {
    ...parts,
    tooLarge: progress.tooLarge.length,
    storageFull: stopped === 'storage-full',
    stuck,
  }
  if (phase === 'uploading' || phase === 'pushing') {
    if (work) return { ...rest, state: 'uploading', line: work }
    return { ...rest, state: stuck ? 'could-not' : 'idle', line: stuckText(progress) }
  }
  if (phase === 'checking')
    return work
      ? { ...rest, state: 'uploading', line: work }
      : { ...rest, state: 'checking', line: stuckText(progress) }
  if (stopped === 'offline' || stopped === 'signed-out') {
    if (!work) return { ...rest, state: stuck ? 'could-not' : 'idle', line: stuckText(progress) }
    const why = stopped === 'offline' ? 'Waiting for a connection' : 'Sign in to upload sheets'
    return {
      ...rest,
      state: 'waiting',
      line: remaining > 0 ? `${why}, ${files}` : `${why}, ${count(pushing)} to go`,
    }
  }
  if (stuck) return { ...rest, state: 'could-not', line: stuckText(progress) }
  return {
    ...rest,
    state: 'idle',
    line: absent
      ? `${plural(absent, 'sheet file')} not uploaded yet, and not on this device.`
      : null,
  }
}

/** A project's row of the card (PW18); the id is the project's. */
const rowId = (projectId: string) => `sheet-upload:${projectId}`

export interface SheetUploadRows {
  /** Brings the rows up to date with every project's progress. */
  update(
    projects: readonly { id: string; name: string }[],
    progressOf: (id: string) => SheetUploadProgress | null,
  ): void
}

/**
 * Sheet uploads as rows of the background work card (PW18). A row starts with real upload work, not
 * with a project opened on a second device or a markup saved, and is quiet (FLT8): ordinary progress
 * leaves a docked card docked, and a failure pops it out. The runner tries failed files again every
 * few minutes, so after a failure nothing is said until a file more has gone up or it has ended:
 * each try would otherwise bring back a card the person closed.
 */
export function createSheetUploadRows(deps: {
  setRow(row: BackgroundRow): void
  removeRow(id: string): void
  fix(projectId: string): void
}): SheetUploadRows {
  const tracked = new Map<
    string,
    { name: string; line: string | null; state: BackgroundRow['state']; stuckAt: number | null }
  >()
  const show = (
    id: string,
    name: string,
    state: BackgroundRow['state'],
    line: string | null,
    share: number | null,
    stuckAt: number | null,
  ) => {
    const before = tracked.get(id)
    tracked.set(id, { name, line, state, stuckAt })
    if (before?.line === line && before.state === state && share === null) return
    deps.setRow({
      id: rowId(id),
      kind: 'sheet-upload',
      state,
      label: name || 'Project',
      line,
      share,
      timeLeft: null,
      ...(state === 'failed' && { actions: [{ label: 'Fix…', run: () => deps.fix(id) }] }),
      quiet: true,
    })
  }
  return {
    update(projects, progressOf) {
      const names = new Map(projects.map((project) => [project.id, project.name]))
      for (const id of tracked.keys())
        if (!names.has(id) || !progressOf(id)) {
          tracked.delete(id)
          deps.removeRow(rowId(id))
        }
      for (const { id, name } of projects) {
        const view = sheetUploadView(progressOf(id))
        if (!view || view.state === 'checking') continue
        const shown = tracked.get(id)
        const quietAfterFailure =
          shown?.stuckAt !== null && shown?.stuckAt !== undefined && view.done <= shown.stuckAt
        if (view.state === 'uploading' || view.state === 'waiting') {
          if (quietAfterFailure) continue
          if (view.state === 'waiting' && !shown) continue
          show(id, name, 'running', view.line, view.total ? view.done / view.total : null, null)
        } else if (view.state === 'could-not') {
          // A server's bad moment over an ordinary save is the chip's to show, not the card's.
          const worthARow = !!shown || view.failedFiles > 0 || view.tooLarge > 0 || view.storageFull
          if (worthARow) show(id, name, 'failed', view.line, null, view.done)
        } else if (shown) {
          tracked.delete(id)
          deps.setRow({
            id: rowId(id),
            kind: 'sheet-upload',
            state: view.absent ? 'attention' : 'done',
            label: name || 'Project',
            line: view.line ?? `${plural(view.total, 'sheet file')} uploaded`,
            share: null,
            timeLeft: null,
            quiet: true,
          })
        }
      }
    },
  }
}
