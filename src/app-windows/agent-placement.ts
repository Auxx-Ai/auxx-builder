/**
 * Where an agent's "open" or "show" goes in the desktop app's document windows: like a Finder open
 * (DW2) through the registry's `placeOpen` (the window that has the document comes forward, an
 * empty focused window is reused, else a new window), instead of replacing what this window shows.
 * The local endpoint's `open_document` and a remote agent's `open` (`agent-open.ts`) ask it first.
 *
 * Only a visible document window places: the hidden window (no document window registered) keeps
 * opening in itself, since a new window would be that window revealed with a new page. React-free;
 * nothing outside `src/app-windows`.
 */
import type { DocumentWindowHost, DocumentWindowTarget } from './document-window-host'

/** How a placed open went for this window. */
export type AgentPlacement =
  /** This window shows it (it has it already, or it was empty and is reused): open it here. */
  | 'here'
  /** Another window had it and came forward. */
  | 'existing'
  /** Another window (a reused empty one, or a new one) opens it. */
  | 'elsewhere'

export interface AgentPlacer {
  /** Places `target`; null when this window does not place (no registry, the hidden window). */
  place(target: DocumentWindowTarget): Promise<AgentPlacement | null>
  dispose(): void
}

/** The placer of the window `host` is; places nothing without one. */
export function agentPlacer(host: DocumentWindowHost | null | undefined): AgentPlacer {
  if (!host) return { place: async () => null, dispose: () => {} }
  let registered = false
  const off = host.onWindowsChanged((windows) => {
    registered = windows.some((window) => window.windowId === host.windowId)
  })
  return {
    async place(target) {
      if (!registered) return null
      const placement = await host.openInNewWindow(target)
      if (placement.windowId === host.windowId) return 'here'
      return placement.kind === 'existing' ? 'existing' : 'elsewhere'
    },
    dispose: off,
  }
}

/** The target of a library document of `kind` (a project opens as itself). */
export function agentOpenTarget(
  kind: string,
  libraryId: string,
  projectId?: string | null,
): DocumentWindowTarget {
  return kind === 'project'
    ? { kind: 'project', projectId: libraryId }
    : {
        kind: 'document',
        libraryId,
        documentKind: kind,
        ...(projectId ? { projectId } : {}),
      }
}
