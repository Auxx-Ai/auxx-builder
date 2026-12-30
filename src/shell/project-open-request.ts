/**
 * An app asking the shell to show one of its documents inside a given project (project routes and
 * motion, the apps' Project sections among them). The Projects dialog's Show project in the design
 * app and the Estimator sends it: the shell navigates to the document's route in that project
 * (`projectRouteOf`), so a project that only references the document is shown too (a plain route
 * shows the document's home). Kind-neutral and design-free: the Estimator chunk imports it.
 */
import type { ProjectRouteKind } from './project-routes'

export interface ProjectOpenRequest {
  kind: ProjectRouteKind
  id: string
  setId: string
  /** A PDF opened at this page. */
  pageId?: string
}

type Listener = (request: ProjectOpenRequest) => void

const listeners = new Set<Listener>()

/** The shell listens while it is mounted; returns the unlisten. */
export function onProjectOpenRequest(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Asks the shell to open `request`; false when no shell listens (the embed, a test). */
export function requestProjectOpen(request: ProjectOpenRequest): boolean {
  if (!listeners.size) return false
  for (const listener of [...listeners]) listener(request)
  return true
}
