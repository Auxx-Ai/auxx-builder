/**
 * Intake's progress panel's state (replacing PS-6's toast per PDF): one row per received PDF of
 * every drop, with where it is (files split and stored, sheets indexed, the register) and how it
 * ended. A small store the panel subscribes to (`useSyncExternalStore`). React-free.
 *
 * Once a PDF is in, its callouts are linked by themselves: the row's second line says "Linking
 * callouts…" until the links are made, then what was linked ("Linked 1,240 callouts."). The scales
 * set at intake have a line of their own: "Setting scales…", then "Set scales on 12 sheets." (no
 * line when none were set).
 *
 * The bar's share follows the measured time of each stage. Since intake-sheets-first.md `SF-3` the
 * run ends after the cheap entries (Binding 1A: split 6 s, cheap entries about 11 s at 35 ms a
 * page), and the linework passes run in the background queue after the sheets are in: the row then
 * has a line of its own ("Indexing sheets 40 of 165 · About 6 min left", `intakeBackgroundText`)
 * until the queue settled. The time left (`intakeTimeLeft`, and on that line) is read from the pace
 * since the count started.
 *
 * What is in and what still runs, in WO1's order: while the scales, links and the revised sheets'
 * Compare run, their lines say how far they are and what they wait for, from the summary's `after`
 * (`afterWork`): "Scales set on 157 sheets · 4 waiting for views" (`intakeScalesProgressText`),
 * "Links: 120 sheets linked · 41 waiting for their revision compare" (`intakeLinksProgressText`),
 * "Comparing with 80CD: 33 of 161" (`intakeCompareText`). The lines of what ended stay as above.
 *
 * Progress reports are coalesced: the runner reports after every file, but the panel hears of them
 * at most once per animation frame, and no sooner than `INTAKE_PROGRESS_INTERVAL_MS` after the last
 * time (about 4 per second). Every other change (a job added, done, failed, linked) applies the
 * waiting reports first and is heard at once.
 *
 * A drop cut off by a refresh or a crash comes back as its rows when the project opens: the PDFs
 * added before the cut as done (`doneBefore`), the one that was running marked `resumed`, the rest
 * waiting.
 */
import type {
  ProjectIntakeAfterWork,
  ProjectIntakeLinks,
  ProjectIntakeProgress,
  ProjectIntakeSummary,
} from '../../platform/project-intake'

export type IntakeJobStatus = 'waiting' | 'running' | 'done' | 'failed' | 'cancelled'

export interface IntakeJob {
  id: string
  projectId: string
  fileName: string
  status: IntakeJobStatus
  /** Taken on from a drop cut off before: the row says so. */
  resumed: boolean
  /** Its arrival is no new drop (a resume's rows): a docked card stays docked (FLT8). */
  quiet?: true
  stage: ProjectIntakeProgress['stage'] | null
  /** Sheet files split and stored (`splitting`). */
  stored: { done: number; total: number }
  /** Sheet files whose numbers were read (`indexing`). */
  indexed: { done: number; total: number }
  /** When the index's first report came, and its count then: the pace of the time left. */
  indexingSince: { at: number; done: number } | null
  /**
   * The background index of its sheets once the run ended: how many of `total` are done, and when
   * the count started (the pace); null: none running.
   */
  background: { done: number; total: number; since: { at: number; done: number } } | null
  /** The line shown once done or failed. */
  message: string | null
  /** The issue the run made, once done: Remove added sheets… deletes it; else null. */
  createdIssueId: string | null
  /**
   * The links made by themselves after it: `linking` while they wait for the sheets' views and
   * alignment, then the line shown; null: none (turned off, or not done).
   */
  links: { status: 'linking' } | { status: 'done'; message: string } | null
  /**
   * The scales set at intake: `setting` until the sheets' views are read, then the line shown;
   * null: none (not run, or no sheet given a scale).
   */
  scales: { status: 'setting' } | { status: 'done'; message: string } | null
  /** The after-work as it goes (WO10): what the running lines say; null: not heard yet. */
  after: ProjectIntakeAfterWork | null
}

const count = (n: number, noun: string) =>
  `${n.toLocaleString('en-US')} ${noun}${n === 1 ? '' : 's'}`

/** "Linked 1,240 callouts." and the callouts left to choose. */
export function intakeLinksText(links: ProjectIntakeLinks): string {
  const head = links.linked ? `Linked ${count(links.linked, 'callout')}` : 'No callouts to link'
  return links.choose
    ? `${head}; ${count(links.choose, 'callout')} naming several sheets left for Auto-setup.`
    : `${head}.`
}

/** "Set scales on 12 sheets.", or null when none were set. */
export const intakeScalesText = (scaled: number): string | null =>
  scaled > 0 ? `Set scales on ${count(scaled, 'sheet')}.` : null

/** The waits of a running line: " · 4 waiting for views · 3 waiting for their revision compare". */
const waits = (part: { waitingForViews: number; waitingForCompare: number }) =>
  [
    ...(part.waitingForViews
      ? [`${part.waitingForViews.toLocaleString('en-US')} waiting for views`]
      : []),
    ...(part.waitingForCompare
      ? [`${part.waitingForCompare.toLocaleString('en-US')} waiting for their revision compare`]
      : []),
  ]
    .map((each) => ` · ${each}`)
    .join('')

/**
 * The scales' line while they run (WO10): "Scales set on 157 sheets · 4 waiting for views", or
 * "Setting scales · 4 waiting for views" before the first; null before anything was heard.
 */
export function intakeScalesProgressText(after: ProjectIntakeAfterWork | null): string | null {
  const scales = after?.scales
  if (!scales) return null
  const head = scales.set ? `Scales set on ${count(scales.set, 'sheet')}` : 'Setting scales'
  return head + waits(scales)
}

/**
 * The links' line while they run (WO10): "Links: 120 sheets linked · 41 waiting for their revision
 * compare", or "Linking callouts · 41 waiting for views" before the first; null before anything
 * was heard.
 */
export function intakeLinksProgressText(after: ProjectIntakeAfterWork | null): string | null {
  const links = after?.links
  if (!links) return null
  const head = links.linked ? `Links: ${count(links.linked, 'sheet')} linked` : 'Linking callouts'
  return head + waits(links)
}

/**
 * The Compare's line while it runs (WO10): "Comparing with 80CD: 33 of 161" ("with their earlier
 * revisions" when they are not of one named issue); null when none runs or all are compared.
 */
export function intakeCompareText(after: ProjectIntakeAfterWork | null): string | null {
  const compare = after?.compare
  if (!compare || compare.done >= compare.total) return null
  const target = compare.with ? `with ${compare.with}` : 'with their earlier revisions'
  return `Comparing ${target}: ${compare.done.toLocaleString('en-US')} of ${compare.total.toLocaleString('en-US')}`
}

/**
 * Whether what the job left running is over, so its issue's alignments and index can be judged
 * (Check 3 sheets…).
 */
export const intakeSettled = (job: IntakeJob): boolean =>
  job.status === 'done' &&
  !job.background &&
  job.links?.status !== 'linking' &&
  !intakeCompareText(job.after)

/** "Check 3 sheets…" (RL7). */
export const intakeLinkCheckText = (problems: number): string =>
  `Check ${count(problems, 'sheet')}…`

const NONE = { done: 0, total: 0 }

/** `job` after a progress report from the runner, heard at `at` (ms). */
export function withProgress(
  job: IntakeJob,
  progress: ProjectIntakeProgress,
  at: number = Date.now(),
): IntakeJob {
  const count = { done: progress.done, total: progress.total }
  return {
    ...job,
    indexingSince:
      progress.stage === 'indexing'
        ? (job.indexingSince ?? { at, done: progress.done })
        : job.indexingSince,
    status: 'running',
    stage: progress.stage,
    stored:
      progress.stage === 'splitting'
        ? count
        : progress.stage === 'reading'
          ? job.stored
          : // Past the split, every file is stored.
            job.stored.total
            ? { done: job.stored.total, total: job.stored.total }
            : job.stored,
    indexed:
      progress.stage === 'indexing'
        ? count
        : progress.stage === 'register' || progress.stage === 'records'
          ? job.indexed.total
            ? { done: job.indexed.total, total: job.indexed.total }
            : job.indexed
          : job.indexed,
  }
}

/**
 * "302 sheets added, 6 received again (comparing with their earlier revisions)." / "281 spec
 * sections added, 2 revised." Intake cannot tell a drawing revised from one reissued without
 * change: the background Compare does, and its row in the card gives the split ("6 revised, 303
 * reissued without change", `revisionAlignmentResultText`). Spec sections are not compared:
 * received again, they are revised. Sheets of an issue placed before their current revision: "12
 * added as earlier revisions" (issue order, IO17).
 */
export function intakeSummaryText(done: Pick<ProjectIntakeSummary, 'kind' | 'sheets'>): string {
  const specs = done.kind === 'specs'
  const noun = specs ? 'spec section' : 'sheet'
  const parts = [
    `${done.sheets.added} ${noun}${done.sheets.added === 1 ? '' : 's'} added`,
    ...(done.sheets.revised
      ? [
          specs
            ? `${done.sheets.revised} revised`
            : `${done.sheets.revised} received again (comparing with their earlier revisions)`,
        ]
      : []),
    // Placed before their sheet's current revision (issue order, IO13, IO17).
    ...(done.sheets.history ? [`${done.sheets.history} added as earlier revisions`] : []),
    ...(done.sheets.unchanged ? [`${done.sheets.unchanged} already current`] : []),
  ]
  return `${parts.join(', ')}.`
}

/** The job's sheets are in and something it left is still running (`linkingAny`, per job). */
export const intakeAfterWorkRunning = (
  job: Partial<Pick<IntakeJob, 'links' | 'scales' | 'background' | 'after'>>,
): boolean =>
  job.links?.status === 'linking' ||
  job.scales?.status === 'setting' ||
  !!job.background ||
  !!intakeCompareText(job.after ?? null)

/**
 * The panel's title: the PDFs to go while any waits or runs, "Adding sheets" while what they left
 * runs (indexing, scales, links, comparing) or `otherWork` does, then how the drop ended ("Sheets
 * added", "Sheets added; 1 PDF failed", "Sheets not added" when none was, "Adding sheets cancelled"
 * when every PDF was cancelled).
 */
export function intakePanelTitle(
  jobs: readonly (Pick<IntakeJob, 'status'> &
    Partial<Pick<IntakeJob, 'links' | 'scales' | 'background' | 'after'>>)[],
  otherWork = false,
): string {
  const of = (status: IntakeJobStatus) => jobs.filter((job) => job.status === status).length
  const pdfs = (n: number) => `${n} PDF${n === 1 ? '' : 's'}`
  const running = of('waiting') + of('running')
  if (running) return `Adding sheets: ${pdfs(running)} to go`
  if (otherWork || jobs.some(intakeAfterWorkRunning)) return 'Adding sheets'
  const failed = of('failed')
  if (of('done')) return failed ? `Sheets added; ${pdfs(failed)} failed` : 'Sheets added'
  if (failed) return 'Sheets not added'
  return of('cancelled') ? 'Adding sheets canceled' : 'Sheets added'
}

/** The stage as the panel names it. */
export const INTAKE_STAGE_LABELS: Readonly<Record<ProjectIntakeProgress['stage'], string>> = {
  reading: 'Reading',
  splitting: 'Splitting into sheets',
  indexing: 'Reading sheet numbers',
  register: 'Adding to the register',
  records: 'Adding markups',
}

const part = (count: { done: number; total: number }) =>
  count.total ? Math.min(1, count.done / count.total) : 0

/**
 * The job's share done, 0 to 1, weighted by the stages' measured time (see the file comment): the
 * split a small part, the index nearly all of it.
 */
export function intakeShare(job: IntakeJob): number {
  if (job.status === 'done') return 1
  switch (job.stage) {
    case null:
    case 'reading':
      return 0.01
    case 'splitting':
      return 0.01 + 0.39 * part(job.stored)
    case 'indexing':
      return 0.4 + 0.55 * part(job.indexed)
    case 'register':
      return 0.96
    case 'records':
      return 0.98
  }
}

/** Sheets indexed since the index started before the row says the time left. */
const TIME_LEFT_MIN_SHEETS = 8
/** And the least time since then, ms: a few seconds' pace is too unsteady to tell. */
const TIME_LEFT_MIN_MS = 10_000

/**
 * The time the index has left, as the row says it ("About 2 min left", "Less than a minute
 * left"), from the pace since its first report; null before there is enough to tell, or outside
 * the index.
 */
export function intakeTimeLeft(job: IntakeJob, now: number = Date.now()): string | null {
  const since = job.indexingSince
  if (job.status !== 'running' || job.stage !== 'indexing' || !since) return null
  return timeLeft(since, job.indexed, now)
}

/** The time left at the pace since `since`, or null before there is enough to tell. */
function timeLeft(
  since: { at: number; done: number },
  count: { done: number; total: number },
  now: number,
): string | null {
  const sheets = count.done - since.done
  const elapsed = now - since.at
  const left = count.total - count.done
  if (sheets < TIME_LEFT_MIN_SHEETS || elapsed < TIME_LEFT_MIN_MS || left <= 0) return null
  const minutes = Math.round((left * elapsed) / sheets / 60_000)
  return minutes < 1 ? 'Less than a minute left' : `About ${minutes} min left`
}

/**
 * The background index's line once the run ended: "Indexing sheets 40 of 165 · About 6 min left";
 * null when none runs.
 */
export function intakeBackgroundText(job: IntakeJob, now: number = Date.now()): string | null {
  const index = job.background
  if (!index) return null
  const head = `Indexing sheets ${index.done.toLocaleString('en-US')} of ${index.total.toLocaleString('en-US')}`
  const left = timeLeft(index.since, index, now)
  return left ? `${head} · ${left}` : head
}

/** The time the background index has left, as its line says it; null before there is enough to tell. */
export function intakeBackgroundTimeLeft(job: IntakeJob, now: number = Date.now()): string | null {
  const index = job.background
  return index ? timeLeft(index.since, index, now) : null
}

export interface IntakeJobs {
  /** `ended`: it arrives already over, in one change (an old failure a resume lists again). */
  add(
    projectId: string,
    fileName: string,
    options?: {
      resumed?: boolean
      quiet?: boolean
      ended?: { status: 'failed' | 'cancelled'; message: string }
    },
  ): string
  progress(id: string, progress: ProjectIntakeProgress): void
  finish(id: string, summary: ProjectIntakeSummary): void
  fail(id: string, message: string, cancelled?: boolean): void
  /** A PDF of a resumed drop that was added before the cut: done, with `message`. */
  doneBefore(id: string, message: string): void
  /** The job's callouts are being linked. */
  linking(id: string): void
  /** They were (null: not made, the line goes). */
  linked(id: string, links: ProjectIntakeLinks | null): void
  /** Its sheets' background index: `done` of `total` (heard only when the count moved). */
  backgroundIndex(id: string, done: number, total: number): void
  /** Its sheets' background index settled: the line goes. */
  backgroundIndexed(id: string): void
  /** The job's after-work as it goes (WO10, the summary's `after`). */
  afterWork(id: string, after: ProjectIntakeAfterWork): void
  /** The job's scales are being set. */
  settingScales(id: string): void
  /** They were, on `scaled` sheets (0 or null: the line goes). */
  scalesSet(id: string, scaled: number | null): void
  /** Forgets the jobs that ended (the panel's Close). */
  clearEnded(): void
  /** Whether any job waits or runs. */
  busy(): boolean
  /**
   * Whether a job's callouts are still being linked, its scales set, its sheets indexed or its
   * revised sheets compared.
   */
  linkingAny(): boolean
  snapshot(): readonly IntakeJob[]
  subscribe(listener: () => void): () => void
}

/** The least time between two progress updates the panel hears, ms. */
export const INTAKE_PROGRESS_INTERVAL_MS = 250

/**
 * Runs `run` once, on the first animation frame at least `INTAKE_PROGRESS_INTERVAL_MS` from now.
 * Without `requestAnimationFrame` (Node), after the interval alone.
 */
export function nextProgressFrame(run: () => void): void {
  setTimeout(() => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => run())
    else run()
  }, INTAKE_PROGRESS_INTERVAL_MS)
}

/**
 * The store. `frame` schedules the coalesced progress updates (default `nextProgressFrame`):
 * progress reports wait until it runs, the latest per job wins.
 */
export function createIntakeJobs(
  newId: () => string = () => globalThis.crypto.randomUUID(),
  frame: (run: () => void) => void = nextProgressFrame,
  now: () => number = Date.now,
): IntakeJobs {
  let jobs: readonly IntakeJob[] = []
  const listeners = new Set<() => void>()
  const emit = () => {
    for (const listener of listeners) listener()
  }
  /** Progress reports not heard yet, per job, in arrival order. */
  let waiting = new Map<string, { progress: ProjectIntakeProgress; at: number }[]>()
  let scheduled = false
  /** Applies the waiting reports, without telling the listeners; whether there were any. */
  const applyWaiting = () => {
    if (!waiting.size) return false
    const reports = waiting
    waiting = new Map()
    jobs = jobs.map((job) => {
      const forJob = reports.get(job.id)
      // Each report is applied in turn: a stage change carries the earlier counts on.
      return forJob
        ? forJob.reduce((next, report) => withProgress(next, report.progress, report.at), job)
        : job
    })
    return true
  }
  const flush = () => {
    scheduled = false
    if (applyWaiting()) emit()
  }
  const update = (id: string, change: (job: IntakeJob) => IntakeJob) => {
    applyWaiting()
    jobs = jobs.map((job) => (job.id === id ? change(job) : job))
    emit()
  }
  const store: IntakeJobs = {
    add(projectId, fileName, options = {}) {
      const id = newId()
      applyWaiting()
      jobs = [
        ...jobs,
        {
          id,
          projectId,
          fileName,
          status: options.ended?.status ?? 'waiting',
          resumed: !!options.resumed,
          ...(options.quiet ? { quiet: true as const } : {}),
          stage: null,
          stored: NONE,
          indexed: NONE,
          indexingSince: null,
          background: null,
          message: options.ended?.message ?? null,
          createdIssueId: null,
          links: null,
          scales: null,
          after: null,
        },
      ]
      emit()
      return id
    },
    progress(id, progress) {
      // Only the stage's last report matters; earlier stages are kept for what they carry on.
      const forJob = waiting.get(id) ?? []
      const last = forJob[forJob.length - 1]
      const report = { progress, at: now() }
      // The stage's first report keeps its time (the index's pace starts there).
      if (last?.progress.stage === progress.stage)
        forJob[forJob.length - 1] = { ...report, at: last.at }
      else forJob.push(report)
      waiting.set(id, forJob)
      if (scheduled) return
      scheduled = true
      frame(flush)
    },
    finish: (id, summary) =>
      update(id, (job) => ({
        ...job,
        status: 'done',
        stored: { done: summary.files, total: summary.files },
        indexed: { done: summary.files, total: summary.files },
        message: intakeSummaryText(summary),
        createdIssueId: summary.createdIssueId ?? null,
      })),
    fail: (id, message, cancelled = false) =>
      update(id, (job) => ({ ...job, status: cancelled ? 'cancelled' : 'failed', message })),
    doneBefore: (id, message) => update(id, (job) => ({ ...job, status: 'done', message })),
    linking: (id) => update(id, (job) => ({ ...job, links: { status: 'linking' } })),
    linked: (id, links) =>
      update(id, (job) => ({
        ...job,
        links: links ? { status: 'done', message: intakeLinksText(links) } : null,
      })),
    backgroundIndex(id, done, total) {
      const held = jobs.find((job) => job.id === id)?.background
      if (held && held.done === done && held.total === total) return
      update(id, (job) => ({
        ...job,
        background: {
          done,
          total,
          since: job.background?.since ?? { at: now(), done },
        },
      }))
    },
    backgroundIndexed: (id) => update(id, (job) => ({ ...job, background: null })),
    afterWork: (id, after) => update(id, (job) => ({ ...job, after })),
    settingScales: (id) => update(id, (job) => ({ ...job, scales: { status: 'setting' } })),
    scalesSet: (id, scaled) =>
      update(id, (job) => {
        const message = intakeScalesText(scaled ?? 0)
        return { ...job, scales: message ? { status: 'done', message } : null }
      }),
    clearEnded() {
      applyWaiting()
      jobs = jobs.filter((job) => job.status === 'waiting' || job.status === 'running')
      emit()
    },
    busy: () => jobs.some((job) => job.status === 'waiting' || job.status === 'running'),
    linkingAny: () => jobs.some(intakeAfterWorkRunning),
    snapshot: () => jobs,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  return store
}

/** The app's one list of intake jobs. */
export const intakeJobs: IntakeJobs = createIntakeJobs()
