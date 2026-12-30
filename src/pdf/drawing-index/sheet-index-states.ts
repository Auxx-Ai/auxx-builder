/**
 * Each sheet file's place in the app's background index queue, for the views: the Sheets section's
 * "Indexing…" and "Index failed · Retry" badges and the Inspect card's notice. The queue's module
 * (`../intake/index-queue.ts`) is loaded on demand with the analysis it runs, so the views do not
 * import it: it registers its queue here once made, and the views read and follow it here. With no
 * queue made yet, no sheet file is queued.
 */
import type { SheetIndexQueue, SheetIndexState } from './sheet-queue'

let current: SheetIndexQueue | null = null
let unsubscribe: (() => void) | null = null
const listeners = new Set<() => void>()

const emit = () => {
  for (const listener of listeners) listener()
}

/** The app's queue, from its module once made (`projectSheetIndexQueue`). */
export function registerSheetIndexQueue(queue: SheetIndexQueue | null): void {
  if (queue === current) return
  unsubscribe?.()
  current = queue
  unsubscribe = queue ? queue.subscribe(emit) : null
  emit()
}

/** Sheet file `sha256`'s state in the app's queue, or null (not queued, running or failed). */
export const sheetIndexState = (sha256: string): SheetIndexState | null =>
  current?.stateOf(sha256) ?? null

/** Calls `listener` after each change of the queue; returns the unsubscribe. */
export function subscribeSheetIndexStates(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Queues failed sheet file `sha256` again (Retry). */
export function retrySheetIndex(sha256: string): void {
  current?.retry([sha256])
}
