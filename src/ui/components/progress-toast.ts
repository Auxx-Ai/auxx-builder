/**
 * A sticky progress toast with Cancel, shared by the design app and the PDF app: `toast.loading`
 * under one id, its line changed at most every 120 ms (a large export reports per page), then
 * handed over to the result (`done`) under the same id, so the result replaces the progress where
 * it stands. The result drops the Cancel and stays for the toast's usual time.
 */
import { toast } from './sonner'

export type ProgressToastLevel = 'success' | 'warning' | 'error'

export interface ProgressToastAction {
  label: string
  onClick: () => void
}

export interface ProgressToast {
  readonly id: string
  /**
   * Changes the progress line, and the smaller line under it when `description` is given
   * (throttled; the last line of a burst may be skipped).
   */
  update(text: string, description?: string): void
  /** Ends the progress: the result toast, with an optional action (Details…). */
  done(level: ProgressToastLevel, text: string, action?: ProgressToastAction): void
  /** Ends the progress with no result (a cancelled run). */
  dismiss(): void
}

/** Milliseconds between two shown progress lines. */
export const PROGRESS_TOAST_INTERVAL_MS = 120

let sequence = 0

/**
 * Shows `text` as a sticky loading toast; `onCancel`, when given, is its Cancel action. `id`
 * names the toast (default: a fresh `progress-<n>`). `now` is for tests.
 */
export function progressToast(
  text: string,
  options: { id?: string; onCancel?: () => void; now?: () => number } = {},
): ProgressToast {
  const id = options.id ?? `progress-${++sequence}`
  const now = options.now ?? Date.now
  const shown = {
    id,
    duration: Number.POSITIVE_INFINITY,
    ...(options.onCancel ? { action: { label: 'Cancel', onClick: options.onCancel } } : {}),
  }
  let ended = false
  let last = 0
  toast.loading(text, shown)
  return {
    id,
    update(line, description) {
      if (ended) return
      const at = now()
      if (at - last < PROGRESS_TOAST_INTERVAL_MS) return
      last = at
      toast.loading(line, description === undefined ? shown : { ...shown, description })
    },
    done(level, line, action) {
      if (ended) return
      ended = true
      // An update merges into the shown toast: the Cancel and the progress line go explicitly.
      toast[level](line, { id, duration: undefined, description: undefined, action })
    },
    dismiss() {
      if (ended) return
      ended = true
      toast.dismiss(id)
    },
  }
}
