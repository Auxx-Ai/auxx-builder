/**
 * Deleting a project (the settings dialog's Delete project… and the Projects dialog's Move to
 * Trash…): the project moves to Trash, and with it, if the person ticks them, the documents homed
 * in it, by kind (drawings, designs, estimates, boards). A document homed in another project (a
 * `reference` member) is never offered: it is that project's. Everything goes to Trash, so each is
 * restored from the library. Design-free.
 */
import type { LibraryEntry } from '../persistence/library-entry'
import type { ProjectDocument, ProjectMemberKind } from '../persistence/project-document'

/** One kind of the project's own documents, offered for Trash with the project. */
export interface ProjectTrashGroup {
  kind: ProjectMemberKind
  /** "Drawings (PDFs)", "Designs", … */
  label: string
  ids: readonly string[]
}

const GROUP_LABELS: Readonly<Record<ProjectMemberKind, string>> = {
  pdf: 'Drawings (PDFs)',
  design: 'Designs',
  estimate: 'Estimates',
  board: 'Boards',
}
const GROUP_ORDER: readonly ProjectMemberKind[] = ['pdf', 'design', 'estimate', 'board']

/**
 * The documents homed in `project` that are still in the library outside Trash, by kind in the
 * order above (kinds with none left out). Hidden members (a split's source, an issue) are homed
 * here too and go with the drawings.
 */
export function projectTrashGroups(
  project: Pick<ProjectDocument, 'members'>,
  entries: readonly Pick<LibraryEntry, 'id' | 'trashed'>[],
): ProjectTrashGroup[] {
  const listed = new Set(entries.filter((entry) => !entry.trashed).map((entry) => entry.id))
  const byKind = new Map<ProjectMemberKind, Set<string>>()
  for (const member of project.members) {
    if (member.role === 'reference' || !listed.has(member.documentId)) continue
    const kind = member.kind ?? 'pdf'
    const ids = byKind.get(kind) ?? new Set<string>()
    ids.add(member.documentId)
    byKind.set(kind, ids)
  }
  return GROUP_ORDER.flatMap((kind) => {
    const ids = byKind.get(kind)
    return ids ? [{ kind, label: GROUP_LABELS[kind], ids: [...ids] }] : []
  })
}

/** What moving a project and its chosen documents to Trash goes through. */
export interface ProjectTrashLibrary {
  trash(id: string, baseRevisionId: string): Promise<void>
  documentRevisions?(): Promise<Record<string, string>>
}

/**
 * Moves documents `ids` to Trash, then the project (so a refusal on the way leaves the project to
 * try again). A document gone meanwhile is skipped. The refusal's reason, else null.
 */
export async function trashProject(
  library: ProjectTrashLibrary,
  project: Pick<ProjectDocument, 'documentId' | 'revisionId'>,
  ids: readonly string[],
): Promise<string | null> {
  try {
    if (ids.length) {
      if (!library.documentRevisions) return 'The documents could not be read.'
      const revisions = await library.documentRevisions()
      for (const id of ids) {
        const revision = revisions[id]
        if (revision) await library.trash(id, revision)
      }
    }
    await library.trash(project.documentId, project.revisionId)
    return null
  } catch (error) {
    return error instanceof Error ? error.message : 'The project could not be moved to Trash.'
  }
}
