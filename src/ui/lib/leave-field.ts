import { flushSync } from 'react-dom'

/**
 * Escape in a text field that is always there (an Inspector row): drops the draft, then leaves the
 * field, as the measurement rows do (`escapeLeavesField`), so the next Escape reaches the editor and
 * clears the selection. The draft is dropped first, so the field's blur commits nothing.
 */
export function leaveFieldOnEscape(input: HTMLElement, dropDraft: () => void): void {
  flushSync(dropDraft)
  input.blur()
}
