/**
 * The one Set up of a project's takeoff, for the Summary, the overview, the Family dropdown and a
 * first takeoff action: the shell's host opens the picker of books and starters for a project with
 * no template, else the template as a tile of the project. Word of the project only, so a caller
 * needs nothing of the picker. The overview's Next step card calls `requestTakeoffSetUp({ projectId
 * })`.
 */
import { openInWorkbook } from '../takeoff/contract/tile'

/** What Set up is asked for. */
export interface TakeoffSetUpRequest {
  projectId: string
  /** WB81: the first takeoff action's push, with a small Not now. */
  prompt?: true
  /** The picker even for a project with a template: another trade's (WB36). */
  another?: true
  /** The way was shown and closed, or there was nothing to show: the action goes on. */
  onClosed?(): void
}

const setUpListeners = new Set<(request: TakeoffSetUpRequest) => void>()

/** Asks for Set up; false where nothing listens (the embed). */
export function requestTakeoffSetUp(request: TakeoffSetUpRequest): boolean {
  if (!setUpListeners.size) return false
  for (const listener of [...setUpListeners]) listener(request)
  return true
}

/** The shell listens for Set up; returns the unregistration. */
export function onTakeoffSetUpRequest(
  listener: (request: TakeoffSetUpRequest) => void,
): () => void {
  setUpListeners.add(listener)
  return () => {
    setUpListeners.delete(listener)
  }
}

/** Opens book `bookId`'s template as the project's tile, company-wide; false where nothing can. */
export const openTakeoffTemplateTile = (projectId: string, bookId: string): boolean =>
  openInWorkbook({ projectId, tab: { kind: 'template', bookId } })
