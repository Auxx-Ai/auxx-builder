/**
 * Adjustable limits of the worker job runner (`src/jobs`). Jobs are CPU-bound (page rendering,
 * diffs, text scans), so the pool leaves one core to the page and stays small: more workers than
 * cores only adds memory, and each holds its own pdf.js.
 */

/** Workers for a machine with `cores` logical cores: one fewer than the cores, between 1 and 4. */
export function jobWorkerLimit(cores: number | undefined): number {
  const known = cores !== undefined && Number.isFinite(cores) && cores > 0 ? cores : 4
  return Math.max(1, Math.min(4, Math.floor(known) - 1))
}

export const JOBS = Object.freeze({
  /** Web Workers the browser runner keeps at most, across every job kind. */
  maxWorkers: jobWorkerLimit(globalThis.navigator?.hardwareConcurrency),
  /** An idle worker is terminated after this long without a job, ms. */
  idleMs: 30_000,
  /**
   * After a cancel the worker gets this long to stop on its own (its handler sees the signal) and
   * stay loaded for the next job; one that does not answer in time is terminated, ms.
   */
  abortGraceMs: 500,
})
