/**
 * A cost book's Takeoff template in the Estimator. A project's own Set up is
 * `shell/takeoff-setup-request.ts` (WB71). The PDF app and the Estimator do not import each other,
 * so the request waits here, as `openInWorkbook`'s does: the router lends the navigation, and the
 * book's workspace takes the request and shows the tab.
 */

const requests = new Set<string>()
const listeners = new Set<() => void>()
let navigator: ((bookId: string) => void) | null = null

/** Opens cost book `bookId` on its Takeoff template; false where nothing can (the embed). */
export function openTakeoffTemplate(bookId: string): boolean {
  if (!navigator) return false
  requests.add(bookId)
  for (const listener of [...listeners]) listener()
  navigator(bookId)
  return true
}

/** The router lends the navigation; returns the unregistration. */
export function registerTakeoffTemplateNavigator(navigate: (bookId: string) => void): () => void {
  navigator = navigate
  return () => {
    if (navigator === navigate) navigator = null
  }
}

/** Whether book `bookId` was asked to show its template, once. */
export const takeTakeoffTemplateRequest = (bookId: string): boolean => requests.delete(bookId)

/** Calls `listener` when a request is made (a book already open takes it). */
export function onTakeoffTemplateRequest(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
