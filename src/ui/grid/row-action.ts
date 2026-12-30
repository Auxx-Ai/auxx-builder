/**
 * The row action of a host whose plain row activation already does it (`DataGridProps.rowAction`):
 * the PDF tables go to a row on a click, and the grid runs a row action's button as that click
 * (`rowSelection.onActivateRow`, no modifiers) and then the action, in one task. So the activation
 * marks the row it acted on (`did`) and the action runs only when it did not (`run`): the go-to
 * runs once. A mark lasts for the task it was made in, so a click earlier never stops an action.
 */
export interface RowActionOnce {
  /** The row activation did the action for this row (went to it). */
  did(rowId: string): void
  /** Runs `act` for the row unless the activation did it in this same task. */
  run(rowId: string, act: () => void): void
}

export function rowActionOnce(
  later: (clear: () => void) => void = (clear) => queueMicrotask(clear),
): RowActionOnce {
  let done: string | null = null
  return {
    did(rowId) {
      done = rowId
      later(() => {
        if (done === rowId) done = null
      })
    },
    run(rowId, act) {
      const skip = done === rowId
      done = null
      if (!skip) act()
    },
  }
}
