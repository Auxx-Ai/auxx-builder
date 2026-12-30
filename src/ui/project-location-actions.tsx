/**
 * The location chip's actions: one context every chip placement reads, so the packages that own the
 * actions (the Move dialog `LOC-4`, Make local copy `LOC-6`) supply them from one provider above
 * the app instead of each placement wiring them.
 *
 * The context's value is a function of the project id: a provider returns the actions for that
 * project, or none. Without a provider no chip has a menu (read-only, L7).
 */
import { createContext, useContext, useMemo } from 'react'
import type { ProjectLocationActions } from './project-location-chip'

/** The actions for project `projectId` (each shown only where the location allows it). */
export type ProjectLocationActionsProvider = (projectId: string) => ProjectLocationActions

const NONE: ProjectLocationActions = {}

export const ProjectLocationActionsContext = createContext<ProjectLocationActionsProvider | null>(
  null,
)

/** The chip's actions for project `projectId` from the nearest provider; none without one. */
export function useProjectLocationActions(
  projectId: string | null | undefined,
): ProjectLocationActions {
  const provider = useContext(ProjectLocationActionsContext)
  return useMemo(() => (provider && projectId ? provider(projectId) : NONE), [provider, projectId])
}
