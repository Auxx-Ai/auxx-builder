/**
 * Opening the Sheets section: every `openProjectSheets` request (the rail's Sheets, Home's Drawings
 * card, the Drawing register, a link) opens the project tab with the Sheets section open. The app
 * asks here when it applies a request; the left panel takes the ask when it is drawn (now, or once
 * the panel opens).
 */

let pending = false
const listeners = new Set<() => void>()

/** Asks the left panel to show the Sheets section. */
export function requestSheetsSection(): void {
  pending = true
  for (const listener of [...listeners]) listener()
}

/** Whether an ask is waiting; taking it clears it. */
export function takeSheetsSectionRequest(): boolean {
  const was = pending
  pending = false
  return was
}

/** Calls `listener` on each ask; returns the unsubscribe. */
export function onSheetsSectionRequest(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
