/**
 * Adding documents to a Set and taking them out (PDF-5 plan; set schema 2): the pure member edits
 * of a `ProjectDocument`, each one new revision (`reviseProjectDocument`), and the same edits
 * through the library for the apps that hold no set session (builder sidebar plan: the builder's
 * Set section and the libraries' Add to set…). The PDF app's set edits (`src/pdf/project/model.ts`)
 * re-export the pure ones.
 *
 * Members are documents named by id: adding one never copies it and removing one never deletes
 * it. An edit that would change nothing returns the set unchanged (the same object), so callers
 * can skip the save.
 */
import { guessDiscipline, memberDisciplinesOf } from './set-disciplines'
import { reviseProjectDocument, type ProjectDocument, type ProjectMember } from './project-document'
import { referenceNotice, referencedOnSave } from './library-store'
import type { LibraryEntry } from './library-entry'

/** What a member is made from: a stored document's id and name, a PDF's source and sheets. */
export interface SetMemberSource {
  documentId: string
  name: string
  source?: { fileName?: string }
  pages?: readonly { label?: string }[]
}

/**
 * A member for a stored PDF document (its id, its source file's name and, on desktop, its path),
 * or with `kind` `design` for a design (set schema 2: its name). A PDF's discipline (set schema 5,
 * A11) is guessed from its sheet numbers (`pages[].label`) or, without them, its file name; a PDF
 * whose sheets name two or more disciplines also saves them all (`disciplines`, project schema 19,
 * VS11).
 */
export function setMemberFor(
  document: SetMemberSource,
  relativePath?: string | null,
  kind: 'pdf' | 'design' | 'estimate' | 'board' = 'pdf',
): ProjectMember {
  const fileName = document.source?.fileName || document.name
  const sheetNumbers = (document.pages ?? []).flatMap((page) => page.label ?? [])
  const discipline =
    kind === 'pdf' ? guessDiscipline({ sheetNumbers, fileName: fileName || document.name }) : null
  const disciplines = kind === 'pdf' ? memberDisciplinesOf(sheetNumbers) : []
  return {
    documentId: document.documentId,
    fileName,
    ...(kind !== 'pdf' && { kind }),
    ...(discipline && { discipline }),
    ...(disciplines.length > 1 && { disciplines }),
    ...(relativePath && { relativePath }),
  }
}

/**
 * The set with `members` added at `index` (the end by default); members already in the set (by
 * document id) are left where they are. A member naming a folder the set does not have is added
 * at the top.
 */
export function addSetMembers(
  set: ProjectDocument,
  members: readonly ProjectMember[],
  index = set.members.length,
): ProjectDocument {
  const present = new Set(set.members.map((member) => member.documentId))
  const folders = new Set(set.folders?.map((folder) => folder.id))
  const added: ProjectMember[] = []
  for (const member of members) {
    if (present.has(member.documentId) || member.documentId === set.documentId) continue
    present.add(member.documentId)
    const copy = structuredClone(member)
    if (copy.folderId !== undefined && !folders.has(copy.folderId)) delete copy.folderId
    added.push(copy)
  }
  if (!added.length) return set
  const at = Math.max(0, Math.min(index, set.members.length))
  return reviseProjectDocument(set, (draft) => {
    draft.members.splice(at, 0, ...added)
  })
}

/** The set without the members of `documentIds`; the documents themselves are untouched. */
export function removeSetMembers(
  set: ProjectDocument,
  documentIds: Iterable<string>,
): ProjectDocument {
  const removed = new Set(documentIds)
  if (!set.members.some((member) => removed.has(member.documentId))) return set
  return reviseProjectDocument(set, (draft) => {
    draft.members = draft.members.filter((member) => !removed.has(member.documentId))
  })
}

/** A document added to a set from a library row or an open document. */
export interface SetCandidate {
  id: string
  name: string
  kind: 'pdf' | 'design' | 'estimate' | 'board'
}

/** Whether a library document of `kind` can join a set (Add to set…). */
export const isSetCandidateKind = (kind: string): kind is SetCandidate['kind'] =>
  kind === 'pdf' || kind === 'design' || kind === 'estimate' || kind === 'board'

/**
 * Whether library `entry` is offered to add to a set as a document of `kind`: live, no saved
 * revision, not already a member (`memberIds`), and no design template.
 */
export const isSetLibraryChoice = (
  entry: Pick<LibraryEntry, 'id' | 'kind' | 'trashed' | 'revisionOf' | 'role'>,
  kind: string,
  memberIds: ReadonlySet<string>,
): boolean =>
  entry.kind === kind &&
  !entry.trashed &&
  !entry.revisionOf &&
  entry.role !== 'template' &&
  !memberIds.has(entry.id)

/** The library's set methods the edits below use (`LibraryStore`'s, structurally). */
export interface SetLibrary {
  readProject(id: string): Promise<ProjectDocument>
  saveProject(document: unknown, baseRevisionId: string | null): Promise<ProjectDocument>
  createProject(name: string, members?: readonly ProjectMember[]): Promise<ProjectDocument>
  /** A PDF's source and sheets, for its discipline; absent or failing: guessed from its name. */
  readPdf?(id: string): Promise<{ source?: { fileName?: string }; pages?: unknown }>
}

const refusalOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback

/** The member for `document`: a PDF's stored source and sheet numbers read for its discipline. */
export async function setMemberOf(
  library: SetLibrary,
  document: SetCandidate,
): Promise<ProjectMember> {
  const stored =
    document.kind === 'pdf' && library.readPdf
      ? await library.readPdf(document.id).catch(() => null)
      : null
  return setMemberFor(
    {
      documentId: document.id,
      name: document.name,
      ...(stored && {
        ...(stored.source && { source: stored.source }),
        ...(Array.isArray(stored.pages) && {
          pages: stored.pages as readonly { label?: string }[],
        }),
      }),
    },
    null,
    document.kind,
  )
}

/**
 * `documents` added at the end of set `setId`, saved over the revision read (another tab's edit in
 * between is the library's conflict, never overwritten). Resolves to the refusal, or null; a
 * document already in the set is no change and no refusal.
 */
export async function addToSetInLibrary(
  library: SetLibrary,
  setId: string,
  documents: readonly SetCandidate[],
  notice?: (message: string) => void,
): Promise<string | null> {
  try {
    const members = await Promise.all(documents.map((document) => setMemberOf(library, document)))
    const set = await library.readProject(setId)
    const next = addSetMembers(set, members)
    if (next !== set) tellReferences(await library.saveProject(next, set.revisionId), notice)
    return null
  } catch (error) {
    return refusalOf(error, 'The project could not be saved.')
  }
}

/** Tells `notice` of the documents the library added as references. */
function tellReferences(saved: ProjectDocument, notice?: (message: string) => void) {
  const message = referenceNotice(referencedOnSave(saved))
  if (message) notice?.(message)
}

/** `documentIds` taken out of set `setId`, as `addToSetInLibrary`; resolves to the refusal, or null. */
export async function removeFromSetInLibrary(
  library: SetLibrary,
  setId: string,
  documentIds: readonly string[],
): Promise<string | null> {
  try {
    const set = await library.readProject(setId)
    const next = removeSetMembers(set, documentIds)
    if (next !== set) await library.saveProject(next, set.revisionId)
    return null
  } catch (error) {
    return refusalOf(error, 'The project could not be saved.')
  }
}

/** A new set named `name` holding `documents`; resolves to it, or to the refusal. */
export async function createProjectInLibrary(
  library: SetLibrary,
  name: string,
  documents: readonly SetCandidate[],
  notice?: (message: string) => void,
): Promise<ProjectDocument | string> {
  try {
    const members = await Promise.all(documents.map((document) => setMemberOf(library, document)))
    const created = await library.createProject(name.trim(), members)
    tellReferences(created, notice)
    return created
  } catch (error) {
    return refusalOf(error, 'The project could not be created.')
  }
}

// Move to project ------------------------------------------------------------

/**
 * The projects changed by moving `members` (by document id) to project `targetId` as their home
 * (P1, P8): each other project that is a moved document's home lets it go, or keeps it as a
 * reference when `keepReference`; in the target a reference becomes the home and a document not
 * yet there is added at the end. In save order: the old homes first, the target last, so the
 * library's one home rule never sees two homes. Pure; unchanged projects are left out.
 */
export function moveToProjectEdits(
  projects: readonly ProjectDocument[],
  targetId: string,
  members: readonly ProjectMember[],
  keepReference = false,
): ProjectDocument[] {
  const target = projects.find((project) => project.documentId === targetId)
  if (!target) return []
  const moved = new Set(members.map((member) => member.documentId))
  const edits: ProjectDocument[] = []
  for (const project of projects) {
    if (project.documentId === targetId) continue
    const homed = project.members.filter(
      (member) => moved.has(member.documentId) && member.role !== 'reference',
    )
    if (!homed.length) continue
    const ids = new Set(homed.map((member) => member.documentId))
    edits.push(
      keepReference
        ? reviseProjectDocument(project, (draft) => {
            for (const member of draft.members)
              if (ids.has(member.documentId)) member.role = 'reference'
          })
        : removeSetMembers(project, ids),
    )
  }
  const references = target.members.filter(
    (member) => moved.has(member.documentId) && member.role === 'reference',
  )
  const promoted = references.length
    ? reviseProjectDocument(target, (draft) => {
        for (const member of draft.members) if (moved.has(member.documentId)) delete member.role
      })
    : target
  const added = addSetMembers(
    promoted,
    members.map(({ role: _role, folderId: _folder, ...member }) => member),
  )
  if (added !== target) edits.push(added)
  return edits
}

/** The library's project methods `moveToProjectInLibrary` uses (`LibraryStore`'s, structurally). */
export interface ProjectMoveLibrary extends SetLibrary {
  listProjects(options?: {
    archived?: 'exclude' | 'include' | 'only'
  }): Promise<readonly { id: string }[]>
}

/**
 * `documents` moved to project `targetId` as their home (`moveToProjectEdits`), every changed
 * project saved over the revision read; resolves to the refusal, or null. A save that fails stops
 * the move (the projects saved before it keep their change: each is a whole, valid project).
 */
export async function moveToProjectInLibrary(
  library: ProjectMoveLibrary,
  targetId: string,
  documents: readonly SetCandidate[],
  keepReference = false,
): Promise<string | null> {
  try {
    const projects = await Promise.all(
      (await library.listProjects({ archived: 'include' })).map(({ id }) =>
        library.readProject(id),
      ),
    )
    const members = await Promise.all(documents.map((document) => setMemberOf(library, document)))
    const read = new Map(projects.map((project) => [project.documentId, project.revisionId]))
    for (const edit of moveToProjectEdits(projects, targetId, members, keepReference))
      await library.saveProject(edit, read.get(edit.documentId) ?? null)
    return null
  } catch (error) {
    return refusalOf(error, 'The project could not be saved.')
  }
}

/** A new project named `name` that becomes the home of `documents`; resolves to it, or the refusal. */
export async function newProjectFromDocuments(
  library: ProjectMoveLibrary,
  name: string,
  documents: readonly SetCandidate[],
): Promise<ProjectDocument | string> {
  try {
    const created = await library.createProject(name.trim())
    const refusal = await moveToProjectInLibrary(library, created.documentId, documents)
    return refusal ?? (await library.readProject(created.documentId))
  } catch (error) {
    return refusalOf(error, 'The project could not be created.')
  }
}
