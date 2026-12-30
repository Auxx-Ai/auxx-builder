/**
 * What a project tab tells the person about the store's background jobs once they end: a setup
 * cascade, or the Undo/Redo of one (a patch job), that was refused on some sheets or met a markup
 * changed since ("left as it is"), or could not write a sheet. The project store keeps those in the
 * job's `failures()` (`ProjectCascadeJob`); without this they were only in memory.
 */
import type { CascadeJob } from '../store/types'

export interface JobFailure {
  sheetId: string
  message: string
}

/** The store's jobs as the tab reads them (`ProjectSheetStore.jobs`, `indexJobs`, `subscribe`). */
export interface JobSource {
  jobs(): readonly CascadeJob[]
  indexJobs?(): readonly CascadeJob[]
  subscribe(listener: () => void): () => void
}

const failuresOf = (job: CascadeJob): readonly JobFailure[] =>
  (job as CascadeJob & { failures?(): readonly JobFailure[] }).failures?.() ?? []

/**
 * The message of a job's failures ("Updating other sheets: 2 sheets were left as they were: …");
 * null without any. `numberOf` names a sheet by its number.
 */
export function jobFailureMessage(
  failures: readonly JobFailure[],
  numberOf: (sheetId: string) => string | null,
): string | null {
  if (!failures.length) return null
  const sheets = [
    ...new Set(failures.flatMap((failure) => (failure.sheetId ? [failure.sheetId] : []))),
  ]
  const names = sheets.map((id) => numberOf(id) ?? id)
  const shown = names.slice(0, 5).join(', ') + (names.length > 5 ? ', …' : '')
  const first = failures[0].message
  if (!sheets.length) return `A change to other sheets did not finish: ${first}`
  const count = sheets.length === 1 ? '1 sheet was' : `${sheets.length} sheets were`
  return `A change to other sheets did not reach every sheet: ${count} left as they were (${shown}). ${first}`
}

/**
 * Watches `source`'s jobs: each one seen is awaited, and its failures reported once
 * (`report`). Returns the stop.
 */
export function watchJobFailures(
  source: JobSource,
  report: (failures: readonly JobFailure[]) => void,
): () => void {
  const seen = new WeakSet<CascadeJob>()
  let stopped = false
  const look = () => {
    for (const job of [...source.jobs(), ...(source.indexJobs?.() ?? [])]) {
      if (seen.has(job)) continue
      seen.add(job)
      void job.finished.then(
        () => {
          const failures = failuresOf(job)
          if (!stopped && failures.length) report(failures)
        },
        (error: unknown) => {
          if (!stopped)
            report([
              { sheetId: '', message: error instanceof Error ? error.message : String(error) },
            ])
        },
      )
    }
  }
  look()
  const unsubscribe = source.subscribe(look)
  return () => {
    stopped = true
    unsubscribe()
  }
}
