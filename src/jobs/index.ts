/**
 * Worker jobs: platform-neutral, imports nothing but `config` (`jobs-platform-neutral` in `pnpm
 * boundaries`). A kind is declared on `JobKinds`, registered by name with `registerJobKind`, served
 * in its worker module by `serveJobs`, and run through `jobRunner()`.
 */
import { reportingJobRunner } from './activity-runner'
import { browserJobRunner } from './browser-runner'
import { inProcessJobRunner } from './in-process-runner'
import type { JobKind, JobRunner, JobSession, JobSessionOptions } from './types'

export { reportingJobRunner } from './activity-runner'
export {
  type BrowserJobRunner,
  type BrowserRunnerOptions,
  browserJobRunner,
} from './browser-runner'
export {
  detectJobCapabilities,
  type JobCapabilities,
  type JobNeeds,
  offscreenCanvasSupported,
  runsInWorker,
} from './capabilities'
export { type InProcessRunnerOptions, inProcessJobRunner } from './in-process-runner'
export { type WorkerSessionOptions, workerJobSession } from './browser-session'
export {
  collectTransferables,
  JOB_WORKER_ERROR,
  type JobWorkerPort,
  type JobWorkerScope,
} from './protocol'
export { type JobRegistration, JobRegistry, jobRegistry, registerJobKind } from './registry'
export { serveJobs } from './serve'
export { announcingEnd, watchedWorker } from './worker-end'
export type {
  JobContext,
  JobHandler,
  JobHandlers,
  JobInput,
  JobKind,
  JobKinds,
  JobOutput,
  JobProgress,
  JobRunner,
  JobRunOptions,
  JobSession,
  JobSessionOptions,
  JobSessionState,
  SessionJobRunner,
} from './types'

let current: JobRunner | null = null
let reporting: JobRunner | null = null

/**
 * The app's runner: Web Workers over `jobRegistry` where the browser has them, else in process
 * (also per kind, where a kind's worker needs what the page lacks), its runs reported to the
 * activity indicator (`reportingJobRunner`, LMA9). Made on first use; the desktop app may replace
 * it with `setJobRunner`.
 */
export function jobRunner(): JobRunner {
  if (!current) {
    current = typeof Worker === 'undefined' ? inProcessJobRunner() : browserJobRunner()
    reporting = null
  }
  reporting ??= reportingJobRunner(current)
  return reporting
}

/** Replaces the app's runner (a desktop runner, a test); null goes back to the default. */
export function setJobRunner(runner: JobRunner | null): void {
  current = runner
  reporting = null
}

/**
 * A session (`JobSession`) of `kind` on `runner`; a runner without sessions (a test's, a desktop
 * runner) runs it in process over `jobRegistry`, so its jobs still share their state.
 */
export function openJobSession(
  runner: JobRunner,
  kind: JobKind,
  options: JobSessionOptions = {},
): JobSession {
  if (runner.openSession) return runner.openSession(kind, options)
  return inProcessJobRunner().openSession(kind, options)
}
