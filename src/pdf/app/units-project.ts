/**
 * Units inside a project (extracted from `pdf-app.tsx` by `SG-21` for its test): the frame reads
 * the shown project's units when no tab is active, when the active tab is that project's own Sheets
 * tab (its project known through `SheetStores.projectIdOf` before the store opens), or when the
 * active PDF or board is one of its members. On a board tab the board counts, not the PDF behind it
 * (BW11). Otherwise null: the frame keeps its own units (a single PDF).
 */
import type { ProjectDocument } from '../../persistence/project-document'

export function unitsProjectOf<P extends Pick<ProjectDocument, 'documentId' | 'members'>>(input: {
  shownProject: P | null
  activeId: string | null
  activeBoardId: string | null
  /** The project whose own view the active tab is, or null. */
  activeProjectId: string | null
}): P | null {
  const { shownProject, activeId, activeBoardId, activeProjectId } = input
  if (!shownProject) return null
  const activeMemberId = activeBoardId ?? activeId
  return !activeMemberId ||
    (!activeBoardId && activeProjectId === shownProject.documentId) ||
    shownProject.members.some((member) => member.documentId === activeMemberId)
    ? shownProject
    : null
}
