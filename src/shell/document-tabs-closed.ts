/**
 * An app telling the shell that it closed documents in its own tabs (project routes and motion):
 * the PDF app's tile tabs list and close its PDFs and boards, and the shell drops a closed document
 * from the project tab bar's list, so the PDF app tab never names a document the app no longer has
 * open. Kind-neutral and design-free: the PDF chunk imports it.
 */
import type { KeptAppKind } from './app-visibility'

/** A closed document: its kind as the shell's project tabs keep it. */
export interface ClosedDocumentTab {
  kind: 'pdf' | 'design' | 'estimate' | 'board'
  id: string
}

type Listener = (closed: readonly ClosedDocumentTab[]) => void

const listeners = new Set<Listener>()

/** The shell listens while it is mounted; returns the unlisten. */
export function onDocumentTabsClosed(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Tells the shell that `closed` have no tab in the app any more. */
export function noteDocumentTabsClosed(closed: readonly ClosedDocumentTab[]): void {
  if (!closed.length) return
  for (const listener of [...listeners]) listener(closed)
}

/** The ids of `before` missing from `after`: what closed between two renders of an app's tabs. */
export function closedIds(before: readonly string[], after: readonly string[]): string[] {
  if (!before.length) return []
  const still = new Set(after)
  return before.filter((id) => !still.has(id))
}

// ── An app closed what it was showing ──────────────────────────────────────────────────────────

type CloseAppListener = (app: KeptAppKind) => boolean

const closeAppListeners = new Set<CloseAppListener>()

/** The shell listens while it is mounted; returns the unlisten. */
export function onCloseAppRequest(listener: CloseAppListener): () => void {
  closeAppListeners.add(listener)
  return () => closeAppListeners.delete(listener)
}

/**
 * App `app` closed what it was showing (its last tab, File › Close; tile close, TC1, TC3): inside a
 * shown project the shell closes the app's tab as its `x` does (the split's other side, else the
 * next app tab, else the previous, else the overview) and answers true. False outside a project
 * (or with no shell): the route falls back to the app's welcome screen (TC4). Asked by app, not by
 * document: the document may already have left the project's tabs (`noteDocumentTabsClosed`).
 */
export function requestCloseApp(app: KeptAppKind): boolean {
  let closed = false
  for (const listener of [...closeAppListeners]) closed = listener(app) || closed
  return closed
}
