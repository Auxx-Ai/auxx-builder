/**
 * The list of guides of a project saved before project schema 31. A project's upgrade cannot read
 * the library's guides, so schema 31 leaves the list unresolved (read as before) and this writes it
 * once the library is at hand: `resolveProjectGuides` (`src/guides/project-guides.ts`) picks the
 * guides, and a starter a project layer changed becomes a workspace guide saved here first.
 * Idempotent: a project whose list is resolved is returned as it is.
 *
 * Where it runs: inside a `SetEditor` edit (`set-editor.ts`) when the project shell shows a
 * project with its list unresolved (`hasUnresolvedGuides`), as the contacts' move does
 * (`project-contacts.ts`), so the step saves and undoes as any other. Undoing it keeps the created
 * guides (other documents); the next resolution lists them again, as the library has them.
 */
import type { GuideDocument } from '../guides/document'
import { resolveProjectGuides } from '../guides/project-guides'
import { type ProjectDocument, reviseProjectDocument } from './project-document'

/** What `migrateProjectGuides` needs of the library. */
export interface ProjectGuidesLibrary {
  readGuides(): Promise<GuideDocument[]>
  saveGuide(document: unknown, baseRevisionId: string | null): Promise<GuideDocument>
}

/** Whether `project`'s list of guides is still to be written (a project saved before schema 31). */
export const hasUnresolvedGuides = (project: Pick<ProjectDocument, 'guides'>): boolean =>
  project.guides?.used === undefined

/**
 * `project` with its list of guides resolved against the library's guides (one revision; the same
 * project when it is resolved already). Guides made from a starter are saved to the library
 * before; a failed save throws, and nothing of the project changed then.
 */
export async function migrateProjectGuides(
  library: ProjectGuidesLibrary,
  project: ProjectDocument,
  now = new Date(),
): Promise<ProjectDocument> {
  if (!hasUnresolvedGuides(project)) return project
  const resolved = resolveProjectGuides(project.guides, await library.readGuides(), { now })
  if (!resolved) return project
  for (const guide of resolved.created) await library.saveGuide(guide, null)
  return reviseProjectDocument(
    project,
    (draft) => {
      draft.guides = resolved.state
    },
    now,
  )
}
