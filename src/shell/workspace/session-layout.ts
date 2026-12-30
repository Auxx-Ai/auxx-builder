/**
 * Per-design workspace layout session in `sessionStorage`:
 * - Survives page reloads and switching apps inside an open project (including when the design
 *   has an explicit Starting View).
 * - Cleared when the user explicitly closes a design, closes a project, or closes the Design app
 *   tab in a project so the next open starts cleanly in a single view.
 *
 * Lives in `src/shell/workspace/` so both the shell (`ShellFrame`, `ProjectOverviewBar`) and the
 * design editor (`useWorkspace`, `useEditorShell`) can coordinate without crossing layer
 * boundaries.
 */
import { browserTabStorage, removeStored } from '../preference-values'

/** The key keeps its `v1` name: entries saved before version 2 are upgraded in place under it. */
export const workspacePreferenceKey = (documentId: string): string =>
  `auxx-builder-workspace-v1:${documentId}`

type ClearListener = (documentId: string) => void

const listeners = new Set<ClearListener>()
const closedSessions = new Set<string>()

/**
 * Clears the stored session workspace layout for `documentId`, suppresses any in-flight flush
 * (such as an unmount cleanup) from immediately writing it back, and notifies mounted workspaces
 * (including hidden kept-alive instances) so they reset to a fresh single-view state.
 */
export function clearWorkspaceSession(
  documentId: string,
  storage: Pick<Storage, 'removeItem'> = browserTabStorage(),
): void {
  if (!documentId) return
  closedSessions.add(documentId)
  removeStored(storage, workspacePreferenceKey(documentId))
  for (const listener of [...listeners]) listener(documentId)
}

/** Clears the session workspace layout for each design id in `documentIds`. */
export function clearWorkspaceSessions(
  documentIds: Iterable<string>,
  storage: Pick<Storage, 'removeItem'> = browserTabStorage(),
): void {
  for (const id of new Set(documentIds)) clearWorkspaceSession(id, storage)
}

/** Whether `documentId`'s workspace session was explicitly closed and has not resumed yet. */
export function isWorkspaceSessionClosed(documentId: string): boolean {
  return closedSessions.has(documentId)
}

/** Marks `documentId`'s workspace session active again so edits persist to `sessionStorage`. */
export function markWorkspaceSessionActive(documentId: string): void {
  if (!documentId) return
  closedSessions.delete(documentId)
}

/** Subscribes to explicit session clears; returns the unsubscribe callback. */
export function onWorkspaceSessionCleared(listener: ClearListener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Resets in-memory closed-session markers (tests). */
export function forgetClosedWorkspaceSessions(): void {
  closedSessions.clear()
}
