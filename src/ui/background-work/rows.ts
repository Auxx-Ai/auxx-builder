/**
 * The background work card's rows and rules, without the DOM. A row is described generally, so
 * other long jobs can move in later (FLT14): today intake's jobs, the revisions being compared, the
 * resume prompt, sheet uploads and Revit and IFC imports.
 */
import {
  type IntakeJob,
  intakeAfterWorkRunning,
  intakeBackgroundText,
  intakeBackgroundTimeLeft,
  intakeCompareText,
  intakePanelTitle,
  intakeShare,
  intakeTimeLeft,
} from '../project-intake/intake-progress'

/**
 * Where a row is: `attention` ended but asks to be looked at (a comparing result with sheets to
 * check), `failed` ended with a problem (FLT25).
 */
export type BackgroundRowState =
  /** Its turn has not come. */
  'waiting' | 'running' | 'done' | 'cancelled' | 'attention' | 'failed'

/** A button of a row. */
export interface BackgroundRowAction {
  label: string
  run(): void
  /** It stops the row's work, so the card's Cancel runs it too. */
  cancels?: boolean
  /** Where it is: on the row (default), the row's ✕ (`label` its tooltip), or under its steps. */
  place?: 'row' | 'remove' | 'steps'
}

/** One step of a row's work, listed when the row is opened by its arrow. */
export interface BackgroundRowStep {
  label: string
  state: 'waiting' | 'running' | 'done'
  /** Its count or size, right-aligned. */
  detail?: string
}

/** A file that goes with a row's own and has no row of its own, named under the row's line. */
export interface BackgroundRowFile {
  name: string
  /** What becomes of it. */
  line: string
}

export interface BackgroundRow {
  id: string
  /**
   * What draws it and what specs find it by: `intake`, `comparing`, `resume`, `sheet-upload`,
   * `revit-import`, `ifc-import`.
   */
  kind: string
  state: BackgroundRowState
  label: string
  /** Its line of what is going on, or how it ended. */
  line: string | null
  /** How far it is, 0 to 1; null: not known. */
  share: number | null
  timeLeft: string | null
  /** Its buttons (the resume prompt's Cancel, FLT23; a sheet upload's Fix…, PW18). */
  actions?: readonly BackgroundRowAction[]
  /** The files that go with it, always shown (a Revit file's links dropped with it, BRI6). */
  files?: readonly BackgroundRowFile[]
  /** Its steps: the row has an arrow that shows them. */
  steps?: readonly BackgroundRowStep[]
  /** Its arrival is not a new drop: a docked card stays docked (FLT8). A failure still pops out. */
  quiet: boolean
  /** Stays on screen once finished instead of closing after the linger (BRI17). */
  stay?: boolean
}

/**
 * What the card's trash does, by the work's state: `cancel` stops what can still be stopped;
 * `remove` is Remove added sheets…, once only the issue that landed can be undone (SF1: Cancel after
 * the sheets are in keeps them, and the index goes on). Null: nothing to take back, or several
 * issues, each with its row's own Remove added sheets…. A cancel says `of` what, for its wording:
 * sheets being added, Revit or IFC files being imported, or several kinds of work.
 */
export type BackgroundDiscard =
  | { kind: 'cancel'; of: BackgroundCancelScope }
  | { kind: 'remove'; projectId: string; issueId: string }
  | null

export type BackgroundCancelScope = 'sheets' | 'revit' | 'ifc' | 'mixed'

const CANCEL_SCOPES: Readonly<Record<string, BackgroundCancelScope>> = {
  resume: 'sheets',
  'revit-import': 'revit',
  'ifc-import': 'ifc',
}

/** The imports of whole files, as the title names their files. */
const FILE_IMPORTS: Readonly<Record<string, string>> = {
  'revit-import': 'Revit',
  'ifc-import': 'IFC',
}

/**
 * The rows' actions the trash runs: those of waiting rows first, so canceling what runs does not
 * start the next in its queue.
 */
export function backgroundCancels(
  rows: readonly Pick<BackgroundRow, 'state' | 'actions'>[],
): BackgroundRowAction[] {
  const of = (each: readonly Pick<BackgroundRow, 'actions'>[]) =>
    each.flatMap((row) => row.actions?.filter((action) => action.cancels) ?? [])
  return [
    ...of(rows.filter((row) => row.state === 'waiting')),
    ...of(rows.filter((row) => row.state !== 'waiting')),
  ]
}

export function backgroundDiscard(
  jobs: readonly Pick<IntakeJob, 'status' | 'projectId' | 'createdIssueId'>[],
  rows: readonly Pick<BackgroundRow, 'kind' | 'actions'>[],
): BackgroundDiscard {
  const scopes = new Set<BackgroundCancelScope>()
  if (jobs.some((job) => RUNNING_JOB.has(job.status))) scopes.add('sheets')
  for (const row of rows)
    if (row.actions?.some((action) => action.cancels))
      scopes.add(CANCEL_SCOPES[row.kind] ?? 'mixed')
  const [scope] = scopes
  if (scope) return { kind: 'cancel', of: scopes.size === 1 ? scope : 'mixed' }
  const added = jobs.flatMap((job) =>
    job.createdIssueId ? [{ projectId: job.projectId, issueId: job.createdIssueId }] : [],
  )
  const first = added[0]
  if (!first) return null
  return added.every((each) => each.projectId === first.projectId && each.issueId === first.issueId)
    ? { kind: 'remove', ...first }
    : null
}

/** What a floating card with everything done waits before it closes (FLT25), ms. */
export const PANEL_LINGER_MS = 8000
/** How long a docked card's icon shows its check before it goes (FLT25), ms. */
export const DOCKED_CHECK_MS = 3000

const RUNNING_JOB = new Set<IntakeJob['status']>(['waiting', 'running'])

/** An intake job as a row of the card. */
export function intakeJobRow(job: IntakeJob, now: number = Date.now()): BackgroundRow {
  const state: BackgroundRowState =
    job.status === 'failed'
      ? 'failed'
      : RUNNING_JOB.has(job.status) || intakeAfterWorkRunning(job)
        ? 'running'
        : job.status === 'cancelled'
          ? 'cancelled'
          : 'done'
  const running = RUNNING_JOB.has(job.status)
  const share = running
    ? intakeShare(job)
    : job.background?.total
      ? job.background.done / job.background.total
      : null
  return {
    id: job.id,
    kind: 'intake',
    state,
    label: job.fileName,
    line: running ? null : (intakeBackgroundText(job, now) ?? job.message),
    share: state === 'running' ? share : null,
    timeLeft: intakeTimeLeft(job, now) ?? intakeBackgroundTimeLeft(job, now),
    quiet: !!job.quiet,
  }
}

/**
 * The rows of the card: the intake jobs and the others, a running comparing row left out while an
 * intake row says the same in its own line (WO10), so it is not said twice.
 */
export function backgroundRows(
  jobs: readonly IntakeJob[],
  others: readonly BackgroundRow[],
  now: number = Date.now(),
): BackgroundRow[] {
  const comparedInJob = jobs.some((job) => !!intakeCompareText(job.after))
  return [
    ...jobs.map((job) => intakeJobRow(job, now)),
    ...others.filter(
      (row) => !(row.kind === 'comparing' && row.state === 'running' && comparedInJob),
    ),
  ]
}

/**
 * `rows` in the order they first came, so new rows only come at the end of the list and no button
 * shifts. Returns them and the order to keep.
 */
export function inArrivalOrder(
  rows: readonly BackgroundRow[],
  seen: readonly string[],
): { rows: BackgroundRow[]; seen: string[] } {
  const present = new Set(rows.map((row) => row.id))
  const order = seen.filter((id) => present.has(id))
  const known = new Set(order)
  for (const row of rows) if (!known.has(row.id)) order.push(row.id)
  const at = new Map(order.map((id, index) => [id, index]))
  return { rows: [...rows].sort((a, b) => at.get(a.id)! - at.get(b.id)!), seen: order }
}

/** It goes on with work a reload cut off (a resume's prompt or its PDFs), so a saved dock holds (FLT9). */
export const rowResumes = (row: Pick<BackgroundRow, 'kind' | 'quiet'>): boolean =>
  row.quiet && (row.kind === 'resume' || row.kind === 'intake')

export const rowRuns = (row: Pick<BackgroundRow, 'state'>): boolean => row.state === 'running'

/** Its work is not over: it runs, or waits for its turn (BRI4). */
export const rowGoesOn = (row: Pick<BackgroundRow, 'state'>): boolean =>
  row.state === 'running' || row.state === 'waiting'

export const rowAsks = (row: Pick<BackgroundRow, 'state'>): boolean =>
  row.state === 'failed' || row.state === 'attention'

/** Keeps the card open after finishing until a person closes it (BRI17). */
export const rowStays = (row: Pick<BackgroundRow, 'stay'>): boolean => !!row.stay

/** Where the whole list is: something `running` or waiting, else ended asking to be looked at, else `finished`. */
export type BackgroundEnding = 'running' | 'attention' | 'finished'

export function backgroundEnding(rows: readonly Pick<BackgroundRow, 'state'>[]): BackgroundEnding {
  if (rows.some(rowGoesOn)) return 'running'
  return rows.some(rowAsks) ? 'attention' : 'finished'
}

/**
 * Whether a docked card pops out (FLT8): a row that was not there at dock time and is not `quiet`
 * (a new drop), or a failure not seen yet. Ordinary progress stays docked. `known` is null after a
 * reload's restored dock: nothing was there, and a resumed drop's rows are quiet. A failed row that
 * arrives quiet (an old failure a resume lists again) comes in `knownFailures` from the store.
 */
export function backgroundPopsOut(
  rows: readonly BackgroundRow[],
  known: ReadonlySet<string> | null,
  knownFailures: ReadonlySet<string>,
): boolean {
  return rows.some(
    (row) =>
      (!row.quiet && !known?.has(row.id)) || (row.state === 'failed' && !knownFailures.has(row.id)),
  )
}

/**
 * The card's title (FLT13): the jobs' title, with the other rows' work counting as work. Comparing
 * with no intake is not "Adding sheets": it says what runs and how it ended. Revit and IFC imports count
 * their files; beside other kinds of work the title is general.
 */
export function backgroundTitle(
  jobs: readonly IntakeJob[],
  rows: readonly Pick<BackgroundRow, 'kind' | 'state'>[],
): string {
  const goesOn = rows.some(rowGoesOn)
  const importing = rows.find((row) => FILE_IMPORTS[row.kind])?.kind
  if (importing) {
    const files = FILE_IMPORTS[importing]
    const asking = rows.filter(rowAsks).length
    if (jobs.length || rows.some((row) => row.kind !== importing)) {
      if (goesOn) return 'Working in the background'
      return asking ? 'Finished; some to check' : 'Finished'
    }
    if (goesOn) {
      if (rows.length === 1) return `Importing ${files} file`
      const ended = rows.filter((row) => !rowGoesOn(row)).length
      return `Importing ${rows.length} ${files} files${ended ? ` · ${ended} done` : ''}`
    }
    return asking
      ? `${files} import · ${asking} ${asking === 1 ? 'needs' : 'need'} a look`
      : `${files} import`
  }
  if (!jobs.length && rows.length && rows.every((row) => row.kind === 'comparing')) {
    if (goesOn) return 'Comparing revisions'
    return rows.some(rowAsks) ? 'Revisions compared; sheets to check' : 'Revisions compared'
  }
  // PW18: a sheet upload is no intake.
  if (!jobs.length && rows.some((row) => row.kind === 'sheet-upload')) {
    const only = rows.every((row) => row.kind === 'sheet-upload')
    if (goesOn) return only ? 'Uploading sheets' : 'Working in the background'
    if (rows.some((row) => row.state === 'failed')) return 'Some sheets could not go up'
    if (rows.some(rowAsks))
      return only ? 'Sheets uploaded; some not yet' : 'Finished; some to check'
    return only ? 'Sheets uploaded' : 'Finished'
  }
  return intakePanelTitle(jobs, goesOn)
}

/** The ring's share (FLT17): the mean of the running rows that know theirs; null: a spinner. */
export function backgroundShare(rows: readonly BackgroundRow[]): number | null {
  const shares = rows.flatMap((row) => (rowRuns(row) && row.share !== null ? [row.share] : []))
  if (!shares.length) return null
  return shares.reduce((sum, share) => sum + share, 0) / shares.length
}

/**
 * The rail icon's tooltip (FLT17): `lent`, the status bar's own line (`backgroundWorkText`), else
 * the first running row's line, with the time left; else the title.
 */
export function backgroundTooltip(
  rows: readonly BackgroundRow[],
  title: string,
  lent: string | null,
): string {
  const running = rows.filter(rowRuns)
  const line = lent ?? running.find((row) => row.line)?.line ?? null
  const left = running.find((row) => row.timeLeft)?.timeLeft ?? null
  if (!line) return left ? `${title} · ${left}` : title
  return left && !line.includes(left) ? `${line} · ${left}` : line
}

/** The toaster's width (`TOASTER_STYLE`) and its margins, and how near the bottom toasts sit, px. */
const TOAST_AREA_WIDTH = 352 + 24 * 2
const TOAST_AREA_HEIGHT = 96
/** The gap between the card's top and the toasts over it. */
const TOAST_LIFT_GAP = 8

/**
 * The toaster's bottom offset while the card is in the bottom-right toast area (FLT20), from the
 * card's measured box in window px: toasts sit just above it. Null: it is elsewhere, the default.
 */
export function backgroundToastLift(
  box: { left: number; top: number; width: number; height: number },
  window: { width: number; height: number },
): number | null {
  const overlaps =
    box.left + box.width > window.width - TOAST_AREA_WIDTH &&
    box.top + box.height > window.height - TOAST_AREA_HEIGHT
  return overlaps ? Math.max(0, window.height - box.top + TOAST_LIFT_GAP) : null
}
