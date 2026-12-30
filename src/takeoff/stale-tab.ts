/**
 * The takeoff sheet's stale tab (WE23): a tab the summary no longer lists (a link, a saved tile,
 * Unsorted once emptied) opens the Summary. A summary asked before a person clicked a tab cannot
 * say that tab is gone: it was asked while the tab was listed, and its answer may land just after
 * the click (a refresh in flight), which bounced the click back to Summary. Only a summary asked
 * after the click does.
 */

/** A tab a person clicked, with the number of the last summary asked by then. */
export interface ClickedTab {
  elementId: string
  asked: number
}

/** Whether the sheet leaves tab `elementId` for the Summary. */
export function staleTabBounce(input: {
  elementId: string | null
  /** Whether the shown summary lists `elementId`. */
  listed: boolean
  /** The number of the ask the shown summary answered. */
  summaryAsked: number
  clicked: ClickedTab | null
}): boolean {
  const { elementId, listed, summaryAsked, clicked } = input
  if (!elementId || listed) return false
  return !(clicked?.elementId === elementId && summaryAsked <= clicked.asked)
}
