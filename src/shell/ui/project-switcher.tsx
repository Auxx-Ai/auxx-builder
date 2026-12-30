/**
 * The project part of the app bar's one switcher (projects plan): the app dropdown (`AppSwitcher`)
 * lists recent projects (the open one checked), All projects…, Project settings… (disabled while no
 * project is open) and People and roles… (the one settings dialog's Project pages; a cloud project
 * only) above the apps. Inside a project its trigger is the project's name, and choosing an app
 * shows that app in the project (reversing `PRM-2`'s leave); Close project leaves it. Outside one
 * it is the app's brand.
 *
 * `ShellFrame` provides the value wherever it has a library; the ribbon row's workspace tile and
 * crumb read it. Without a value (the embed, the frame outside the shell) the dropdown lists the
 * apps only.
 */
import { createContext, useContext } from 'react'
import type { KeptAppKind } from '../app-visibility'

/** A project as the switcher lists it. */
export interface ProjectChoice {
  id: string
  name: string
}

export interface ProjectSwitcherValue {
  /** The project shown; null outside a project. */
  current: ProjectChoice | null
  /** Recent projects, newest first (the current one included). */
  recent: readonly ProjectChoice[]
  /** Opens All projects… (the Projects dialog in the shell's context). */
  onAllProjects: () => void
  onOpenProject: (id: string) => void
  /** Opens project `id`'s settings, shown or not (the cog on the workspace tile's project rows). */
  onProjectSettings: (id: string) => void
  /**
   * Shows app `app` inside the project shown (its app tab's document, else where it starts in the
   * project, `projectAppStart`); absent outside a project.
   */
  onSwitchApp?: (app: KeptAppKind) => void
  /** Leaves the project shown for app `app`'s plain view; absent outside a project. */
  onLeave?: (app: KeptAppKind) => void
  /** Opens the project shown's overview; absent outside a project. */
  onOverview?: () => void
  /** Close project: leaves the project shown for the focused app's plain view; absent outside one. */
  onClose?: () => void
  /** Project settings…; absent: the item is disabled. */
  onSettings?: () => void
  /** People and roles…; absent: the item is hidden. */
  onPeople?: () => void
}

const ProjectSwitcherContext = createContext<ProjectSwitcherValue | null>(null)
export const ProjectSwitcherProvider = ProjectSwitcherContext.Provider

/** The project switcher's value (null: no projects, the apps only). */
export function useProjectSwitcher(): ProjectSwitcherValue | null {
  return useContext(ProjectSwitcherContext)
}

/** The labels of each app inside a project (its tab, the shell's menus). */
export const PROJECT_APP_LABELS = {
  design: 'Builder',
  pdf: 'PDF',
  estimator: 'Estimator',
} as const
