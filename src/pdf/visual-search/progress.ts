/**
 * The progress of the Visual Search running across the set, for the status bar
 * (`./status-item.tsx`) and the section: one search at a time is shown, the newest. Pure, so the
 * set walk (`./run.ts`) and the agent tools write it without React.
 */

export interface VisualSearchProgress {
  /** Increases with each search started. */
  id: number
  /** What is searched for ("Visual Search", "Legend: 12 symbols"). */
  label: string
  /** Pages searched of `total`. */
  done: number
  total: number
  /** Hits found so far, counted ones (not excluded) of every band. */
  found: number
  /** Cancels the search. */
  cancel(): void
}

let current: VisualSearchProgress | null = null
let nextId = 1
const listeners = new Set<() => void>()
const emit = () => {
  for (const listener of [...listeners]) listener()
}

/** The search shown, or null when none runs. */
export const visualSearchProgress = (): VisualSearchProgress | null => current

/** Calls `listener` on every change; returns the unsubscribe (`useSyncExternalStore`). */
export function subscribeVisualSearchProgress(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** Shows a search starting; the handle updates it and ends it (only while it is the one shown). */
export function startVisualSearchProgress(
  label: string,
  total: number,
  cancel: () => void,
): { update(done: number, total: number, found: number): void; end(): void } {
  const id = nextId++
  current = { id, label, done: 0, total, found: 0, cancel }
  emit()
  return {
    update(done, total, found) {
      if (current?.id !== id) return
      current = { ...current, done, total, found }
      emit()
    },
    end() {
      if (current?.id !== id) return
      current = null
      emit()
    },
  }
}
