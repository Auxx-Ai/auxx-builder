/**
 * Edits on sheets not loaded (docs/tasks/project-sheets-limits): a project's view holds the records
 * of its loaded sheets only, so a command that writes on a sheet not loaded (a scale copied to
 * every page, a takeoff copied to other sheets, Detect scales over the set) is refused by `run`.
 * These load the sheets it reaches (`SheetStore.unloadedReach`, `ensureLoaded`), then run it again
 * on the loaded records: one commit, one undo step.
 *
 * A single PDF's store reaches nothing: its commands run once, as before.
 */
import type { CommitOptions, HistoryMutation } from '../../shell/history/document-history'
import type { PdfCommandResult } from '../commands/history'
import type { PdfDocument } from '../model/document'
import type { SheetStore } from './types'

/** How many times a command loads the sheets it reaches and runs again before it is refused. */
export const LOADING_ROUNDS = 2

type LoadingStore = Pick<SheetStore, 'run' | 'unloadedReach' | 'ensureLoaded'>

/**
 * `result` (a refused `run` of `mutate`) followed through: the sheets it reaches loaded and the
 * command run again, up to `LOADING_ROUNDS` times; the last result.
 */
export async function runAfterLoading(
  store: LoadingStore,
  mutate: HistoryMutation<PdfDocument>,
  result: PdfCommandResult,
  options?: CommitOptions,
): Promise<PdfCommandResult> {
  let last = result
  for (let round = 0; round < LOADING_ROUNDS && last.status === 'rejected'; round++) {
    const reach = store.unloadedReach(mutate)
    if (!reach.length) break
    await store.ensureLoaded(reach)
    last = store.run(mutate, options)
  }
  return last
}

/**
 * `store.run`, and when it is refused for writing on sheets not loaded, `pending`: the same
 * command run again once they are (`runAfterLoading`). The result at once, else the pending one.
 */
export function runOrLoad(
  store: LoadingStore,
  mutate: HistoryMutation<PdfDocument>,
  options?: CommitOptions,
): { result: PdfCommandResult } | { pending: Promise<PdfCommandResult> } {
  const result = store.run(mutate, options)
  if (result.status !== 'rejected' || !store.unloadedReach(mutate).length) return { result }
  return { pending: runAfterLoading(store, mutate, result, options) }
}

/**
 * The view `store.run` edits, with no change: a project's every loaded sheet, wider than the pane's
 * `viewOf()`; a single PDF's document. What a plan of a command reads, so it answers as the run does.
 */
export function runViewOf(store: Pick<SheetStore, 'viewOf' | 'preview'>): PdfDocument {
  let view = store.viewOf()
  store.preview?.((_candidate, base) => {
    view = base
  })
  return view
}
