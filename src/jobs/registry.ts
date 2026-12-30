/**
 * Job kinds by name (L9). The module that owns a kind registers it, with the worker module that
 * serves it and, for the in-process runner, a loader of the same handler. The worker URL stays in
 * the registering module, where Vite finds it:
 *
 * ```ts
 * registerJobKind('pdf.text-scan', {
 *   worker: () => new Worker(new URL('./text-scan.worker.ts', import.meta.url), { type: 'module' }),
 *   handler: () => import('./text-scan').then((module) => module.textScanJob),
 *   // needs: { offscreenCanvas: true } for a worker that draws.
 * })
 * ```
 */
import type { JobNeeds } from './capabilities'
import type { JobWorkerPort } from './protocol'
import type { JobHandler, JobKind } from './types'

export interface JobRegistration<K extends JobKind> {
  /** Starts a worker that serves this kind (`serveJobs`); absent, the kind runs in process. */
  worker?: () => JobWorkerPort
  /**
   * Loads the handler for the in-process runner: on the main thread where the worker cannot run
   * (no `Worker`, a need not met), and in unit tests.
   */
  handler?: () => Promise<JobHandler<K>> | JobHandler<K>
  /** What the worker needs besides `Worker`; where the page lacks it, the handler runs instead. */
  needs?: JobNeeds
  /**
   * A worker of this kind ends once it has run this many jobs, and the next job starts a fresh
   * one: for a kind whose worker keeps memory from job to job (a pdf.js heap that grows). Absent,
   * a worker is reused until it is idle for `idleMs`.
   */
  jobsPerWorker?: number
}

export class JobRegistry {
  private readonly kinds = new Map<string, JobRegistration<JobKind>>()

  /** Registers `kind`; registering it again replaces the earlier registration (hot reload). */
  register<K extends JobKind>(kind: K, registration: JobRegistration<K>): void {
    this.kinds.set(kind, registration as unknown as JobRegistration<JobKind>)
  }

  get<K extends JobKind>(kind: K): JobRegistration<K> | undefined {
    return this.kinds.get(kind) as unknown as JobRegistration<K> | undefined
  }
}

/** The registry the default runner reads (`./index.ts`). */
export const jobRegistry = new JobRegistry()

export const registerJobKind = <K extends JobKind>(kind: K, registration: JobRegistration<K>) =>
  jobRegistry.register(kind, registration)

export const unknownJobKind = (kind: string) => new Error(`No job kind "${kind}" is registered.`)
