/**
 * The editor's feedback channels: the viewport `message`, the gesture error (`gestureError`) and
 * the constraint notice of the last commit. `showError` and `reportOrClear` are the FE-1 helpers
 * (`editor-features/editor-helpers`), bound to a channel of the runtime.
 */
import { type Setter, settableCell } from './cell-setter'
import type { Store, StoreCell } from './store'

/** The two text channels. */
export type FeedbackChannel = 'gestureError' | 'message'

export interface FeedbackSlice<Notice = unknown> {
  readonly message: StoreCell<string>
  readonly gestureError: StoreCell<string>
  readonly constraintNotice: StoreCell<Notice | null>
  readonly setMessage: Setter<string>
  readonly setGestureError: Setter<string>
  readonly setConstraintNotice: Setter<Notice | null>
  /**
   * `if (error) set(error)`: a non-empty error is shown on `channel` (default the gesture error);
   * on success the channel keeps what it showed.
   */
  showError(error: string | null | undefined, channel?: FeedbackChannel): void
  /** `set(error ?? '')`: the error, or an empty channel on success (default the gesture error). */
  reportOrClear(error: string | null | undefined, channel?: FeedbackChannel): void
}

export function createFeedback<Notice = unknown>(store: Store): FeedbackSlice<Notice> {
  const [message, setMessage] = settableCell(store, '', 'feedback.message')
  const [gestureError, setGestureError] = settableCell(store, '', 'feedback.gestureError')
  const [constraintNotice, setConstraintNotice] = settableCell<Notice | null>(
    store,
    null,
    'feedback.constraintNotice',
  )
  const setterOf = (channel: FeedbackChannel) =>
    channel === 'message' ? setMessage : setGestureError
  return {
    message,
    gestureError,
    constraintNotice,
    setMessage,
    setGestureError,
    setConstraintNotice,
    showError(error, channel = 'gestureError') {
      if (error) setterOf(channel)(error)
    },
    reportOrClear(error, channel = 'gestureError') {
      setterOf(channel)(error ?? '')
    },
  }
}
