/**
 * The job contract: work that runs off the main thread, named by kind, with structured-cloneable
 * input and output. It is shared by the PDF app (`pdf.compare`, `pdf.text-scan`, `pdf.overlay`) and
 * the desktop imports; the interface changes only with both plans updated.
 */

/**
 * The job kinds and their input and output, filled in by the modules that own them through
 * declaration merging, so this folder imports none of them:
 *
 * ```ts
 * declare module '../jobs/types' {
 *   interface JobKinds {
 *     'pdf.text-scan': { input: TextScanInput; output: TextScanOutput }
 *   }
 * }
 * ```
 */
// biome-ignore lint/suspicious/noEmptyInterface: filled in by declaration merging.
export interface JobKinds {}

export type JobKind = keyof JobKinds & string
export type JobInput<K extends JobKind> = JobKinds[K] extends { input: infer I } ? I : never
export type JobOutput<K extends JobKind> = JobKinds[K] extends { output: infer O } ? O : never

/**
 * Called as a job advances: `done` of `total` steps (pages, page pairs), in the job's own units;
 * `detail` names the stage it is in, where the job has stages (the Revit import's step label).
 */
export type JobProgress = (done: number, total: number, detail?: string) => void

export interface JobRunOptions {
  /** Cancels the job, queued or running; the promise rejects with an `AbortError`. */
  signal?: AbortSignal
  onProgress?: JobProgress
  /**
   * Buffers of the input handed over to the worker instead of copied; they are detached (empty)
   * in the caller afterwards. Outputs come back transferred always.
   */
  transfer?: Transferable[]
  /**
   * False: the run is not a `job` task in the activity indicator (`reportingJobRunner`), as its
   * caller reports a task of its own (an import reading through several jobs). Default true.
   */
  activity?: boolean
}

export interface JobRunner {
  run<K extends JobKind>(
    kind: K,
    input: JobInput<K>,
    options?: JobRunOptions,
  ): Promise<JobOutput<K>>
  /**
   * Opens a session (`JobSession`) on the worker of `kind`; absent on a runner without sessions
   * (`openJobSession` then runs the session in process).
   */
  openSession?(kind: JobKind, options?: JobSessionOptions): JobSession
}

/** A runner that opens sessions (the browser and in-process runners). */
export type SessionJobRunner = JobRunner & Required<Pick<JobRunner, 'openSession'>>

/**
 * What the jobs of one session keep between them (a read model the next jobs use): one map per
 * session, in its worker, dropped with the session.
 */
export type JobSessionState = Map<string, unknown>

export interface JobSessionOptions {
  /** Closes the session when it aborts, as `close()` does. */
  signal?: AbortSignal
}

/**
 * Jobs run one after another in one dedicated worker that keeps state between them
 * (`JobContext.session`), started on the first job: the Revit import's read model stays in its
 * worker while the dialog plans and applies against it. A session's worker is not one of the
 * pool's: it lives until `close()` (or the session's signal aborts, or the worker dies), which
 * terminates it and frees what it kept. Cancelling a job rejects it at once; the worker is asked to
 * stop and is not terminated (it holds the session's state), so the next job starts once the
 * cancelled one has answered.
 */
export interface JobSession {
  run<K extends JobKind>(
    kind: K,
    input: JobInput<K>,
    options?: JobRunOptions,
  ): Promise<JobOutput<K>>
  /** Ends the session: queued and running jobs reject with an `AbortError`, later runs too. */
  close(): void
  readonly closed: boolean
}

/** What a handler gets besides its input. */
export interface JobContext {
  /** Aborted when the caller cancels; a long handler checks it between steps. */
  signal: AbortSignal
  progress: JobProgress
  /** The session's state when the job runs in a session (`JobRunner.openSession`); else absent. */
  session?: JobSessionState
}

/**
 * The work of one kind: a plain async function, the same in a worker (`serveJobs`), in process
 * (`inProcessJobRunner`) and in a unit test.
 */
export type JobHandler<K extends JobKind> = (
  input: JobInput<K>,
  context: JobContext,
) => Promise<JobOutput<K>> | JobOutput<K>

/** Handlers by kind, as a worker module serves them. */
export type JobHandlers = { [K in JobKind]?: JobHandler<K> }
