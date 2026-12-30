/**
 * An app asking the shell for a project's settings (project routes and motion): the Estimator's
 * "Edit in project settings" and "Add to team…" of a cloud project, the Projects dialog's ⋯ ›
 * Project settings… and the apps' People and roles… open the shell's one settings dialog
 * (`ShellSettingsDialog`) on Project › General or Project › Team (`people`, PA1) of that project
 * (also when it is not the one shown), so no app draws a copy of them. Kind-neutral and
 * design-free: the Estimator chunk imports it.
 */

/**
 * Which of the project's dialogs: its settings, its Team (`people`: People and roles… opens it),
 * its Contacts page (Home's Contacts card's Edit), Levels and grids (the Drawing index's Edit
 * levels; the Next step card's levels chip) or Cost books (Project settings). `revision-links`:
 * Check revision links… on its Levels tab, the one kind outside the settings dialog: asked from
 * Levels and grids, it closes the settings and goes to the PDF app, in any app
 * (`ProjectSheetsTarget.revisionLinks`).
 */
export type ProjectDialogKind =
  | 'settings'
  | 'people'
  | 'contacts'
  | 'levels'
  | 'cost-books'
  | 'revision-links'

export interface ProjectDialogRequest {
  projectId: string
  dialog: ProjectDialogKind
  /** `revision-links`: the newer issue it opens on; absent: the latest. */
  issueId?: string | null
}

type Listener = (request: ProjectDialogRequest) => void

const listeners = new Set<Listener>()

/** The shell listens while it is mounted; returns the unlisten. */
export function onProjectDialogRequest(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Asks the shell to open `request`; false when no shell listens (the embed, a test). */
export function requestProjectDialog(request: ProjectDialogRequest): boolean {
  if (!listeners.size) return false
  for (const listener of [...listeners]) listener(request)
  return true
}
