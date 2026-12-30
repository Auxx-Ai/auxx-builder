/**
 * New PDF, New design and New estimate from the rail's Items (project Home, H13): Items asks the
 * app for its own New dialog and leaves word here of the project it was asked from; the app's
 * create (`joinNewInProject`) then adds the document it made to that project, as one step of the
 * project's history, before it opens the document. The word is taken once, by the next create of
 * that kind; a dialog closed without a create drops it (`dropNewInProject`), so a later New of the
 * same kind elsewhere joins nothing. New estimate is asked over the project
 * (`NewEstimateInProject`), and what it makes opens on its lines (`opensOnLines`).
 */
import { sharedSetEditor } from '../../persistence/set-editor'
import { addSetMembers, type SetLibrary, setMemberOf } from '../../persistence/set-members'
import { toast } from '../components/sonner'

export type NewInProjectKind = 'pdf' | 'design' | 'estimate'

let pending: {
  projectId: string
  kind: NewInProjectKind
  /** After the document joined: shows it on its project route. */
  joined: (documentId: string) => void
} | null = null

/** Estimates made in a project this session: each opens on its lines. */
const onLines = new Set<string>()

/** Estimate `documentId` was made in a project: it opens on its lines, not its template's view. */
export function openOnLines(documentId: string): void {
  onLines.add(documentId)
}

export const opensOnLines = (documentId: string): boolean => onLines.has(documentId)

/** Items asks for a new document of `kind` in project `projectId`. */
export function askNewInProject(
  projectId: string,
  kind: NewInProjectKind,
  joined: (documentId: string) => void,
): void {
  pending = { projectId, kind, joined }
}

type NewInProject = (projectId: string, kind: NewInProjectKind) => void
let starter: NewInProject | null = null

/** The shell's own way to start a document in a project, lent to screens outside one (Home, H28). */
export function lendNewInProject(start: NewInProject): () => void {
  starter = start
  return () => {
    if (starter === start) starter = null
  }
}

/** Starts a new document of `kind` in project `projectId`, as its Items do; false: not here. */
export function startNewInProject(projectId: string, kind: NewInProjectKind): boolean {
  starter?.(projectId, kind)
  return !!starter
}

/**
 * The project a New dialog of `kind` was asked from, or null: its Location row defaults to the
 * project's place. Read only; the create still takes the word.
 */
export function newInProjectTarget(kind: string | undefined): string | null {
  return pending && pending.kind === kind ? pending.projectId : null
}

/**
 * A board just made for project `projectId` moved to the project's workspace, as a workspace
 * project takes only documents of its workspace; resolves to the refusal, or null. Nothing to do
 * for a project on this device. A new board shows nothing yet: a PDF a clip adds later follows on
 * its own (`CloudDocumentsHost.joinBoardSources`).
 */
export async function moveNewBoardToProject(
  host:
    | {
        status(id: string): { orgId: string } | null
        moveToOrganization(
          local: { id: string; kind: 'board' },
          orgId: string,
          options: { sources: 'skip' },
        ): Promise<void>
      }
    | undefined,
  projectId: string,
  boardId: string,
): Promise<string | null> {
  const orgId = host?.status(projectId)?.orgId
  if (!host || !orgId) return null
  try {
    await host.moveToOrganization({ id: boardId, kind: 'board' }, orgId, { sources: 'skip' })
    return null
  } catch (error) {
    return error instanceof Error && error.message
      ? error.message
      : 'The board could not be moved to the project’s workspace.'
  }
}

/** The New dialog of `kind` closed without a create: the word is dropped. */
export function dropNewInProject(kind: NewInProjectKind): void {
  if (pending?.kind === kind) pending = null
}

/**
 * Adds the document just made (`document`, of `kind`) to the project Items asked from, if any;
 * resolves to whether it joined. A refusal is told, the document stays in the library.
 */
export async function joinNewInProject(
  library: SetLibrary,
  kind: NewInProjectKind,
  document: { id: string; name: string },
): Promise<boolean> {
  const asked = pending
  if (asked?.kind !== kind) return false
  pending = null
  try {
    const member = await setMemberOf(library, { ...document, kind })
    const done = await sharedSetEditor(library).edit(
      asked.projectId,
      `Add ${document.name}`,
      (current) => addSetMembers(current, [member]),
    )
    if (!done.ok) {
      toast.error(done.reason)
      return false
    }
  } catch (error) {
    toast.error(
      error instanceof Error && error.message
        ? error.message
        : `${document.name} could not be added to the project.`,
    )
    return false
  }
  asked.joined(document.id)
  return true
}
