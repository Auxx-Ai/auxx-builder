/**
 * Projects first in the library: the library dialog's projects (their members, read from the
 * library whenever its list changes), each document's home, the library folders that live in a
 * project, and Move to project… / New project from the selected documents.
 *
 * On desktop a new project is a folder holding its project file (P8): New project asks for the
 * folder and writes `<name>.auxx` (kind `project`) there; its members keep `relativePath` as set
 * members do.
 */
import { useEffect, useMemo, useState } from 'react'
import type { LibraryEntry } from '../persistence/library-entry'
import { reviseProjectDocument } from '../persistence/project-document'
import {
  isSetCandidateKind,
  moveToProjectInLibrary,
  newProjectFromDocuments,
  type ProjectMoveLibrary,
  type SetCandidate,
} from '../persistence/set-members'
import type { DocumentFileHost } from '../platform/platform'
import type { ConfirmResult } from './hooks/use-confirm'
import {
  folderProjects,
  isTemplateEntry,
  type LibraryProjectSummary,
  projectHomes,
} from './library-places'

const NONE: readonly LibraryProjectSummary[] = []

/** The library methods read here (`LibraryStore`'s, structurally); absent: no projects listed. */
export type ProjectsLibrary = ProjectMoveLibrary

/**
 * A library row as a project member candidate, or null for kinds a project does not hold and for
 * design templates, which are no project's documents.
 */
export const candidateOf = (entry: LibraryEntry): SetCandidate | null =>
  isSetCandidateKind(entry.kind) && !isTemplateEntry(entry)
    ? { id: entry.id, name: entry.name, kind: entry.kind }
    : null

/** The projects of `library` with their members, read again with every new `entries` list. */
export function useLibraryProjects(
  library: ProjectsLibrary | undefined,
  entries: readonly LibraryEntry[],
  enabled: boolean,
) {
  const [projects, setProjects] = useState<readonly LibraryProjectSummary[]>(NONE)
  useEffect(() => {
    if (!enabled || !library?.listProjects) {
      setProjects(NONE)
      return
    }
    let live = true
    void (async () => {
      try {
        const listed = await library.listProjects({ archived: 'include' })
        const read = await Promise.all(
          listed.map(async (row) => {
            const project = await library.readProject(row.id).catch(() => null)
            if (!project) return []
            return [
              {
                id: project.documentId,
                name: project.name,
                archived: !!(row as { archived?: true }).archived,
                members: project.members,
                folders: project.folders ?? [],
                ...(project.costBookIds && { costBookIds: project.costBookIds }),
              } satisfies LibraryProjectSummary,
            ]
          }),
        )
        if (live) setProjects(read.flat())
      } catch {
        if (live) setProjects(NONE)
      }
    })()
    return () => {
      live = false
    }
    // `entries` changes with every library write: a move, a rename, a new project.
  }, [library, entries, enabled])
  const homes = useMemo(() => projectHomes(projects), [projects])
  const owned = useMemo(() => folderProjects(entries, homes), [entries, homes])
  return { projects, homes, owned }
}

/**
 * Move to project…: `targets` become documents at home in `projectId`. When one of them has a home
 * elsewhere the person is asked whether the old home keeps it as a reference (P8). Resolves to the
 * refusal, `cancelled`, or null when moved.
 */
export async function moveTargetsToProject(
  library: ProjectsLibrary,
  targets: readonly LibraryEntry[],
  project: Pick<LibraryProjectSummary, 'id' | 'name'>,
  homes: ReadonlyMap<string, string>,
  confirm: LibraryConfirm,
  files?: ProjectFiles,
): Promise<string | 'cancelled' | null> {
  const documents = targets.flatMap((entry) => candidateOf(entry) ?? [])
  if (!documents.length) return null
  const homedElsewhere = documents.filter((d) => {
    const home = homes.get(d.id)
    return home !== undefined && home !== project.id
  })
  let keepReference = false
  if (homedElsewhere.length) {
    const several = homedElsewhere.length > 1
    const answer = await confirm({
      title: `Move to ${project.name}?`,
      description: `${several ? `${homedElsewhere.length} documents belong` : `${homedElsewhere[0]?.name} belongs`} to another project. ${project.name} becomes ${several ? 'their' : 'its'} home; the old project can keep ${several ? 'them' : 'it'} as a reference.`,
      confirmText: 'Move',
      alternateText: 'Move and keep a reference',
    })
    if (answer === false) return 'cancelled'
    keepReference = answer === 'alternate'
  }
  const refusal = await moveToProjectInLibrary(library, project.id, documents, keepReference)
  if (refusal) return refusal
  return files ? moveFilesIntoProject(library, files, project, documents, confirm) : null
}

/** The library dialog's confirmation (`useConfirm`'s). */
export type LibraryConfirm = (options: {
  title: string
  description: string
  confirmText: string
  cancelText?: string
  alternateText?: string
}) => Promise<ConfirmResult>

/** The desktop file host's methods used here (`DocumentFileHost`'s). */
export type ProjectFiles = Pick<
  DocumentFileHost,
  'chooseFolder' | 'newDocumentFolder' | 'freeFileName' | 'createFile' | 'status' | 'moveBeside'
>

const folderOf = (path: string) => path.replace(/[\\/][^\\/]*$/, '')

/**
 * Desktop (P8): the files of `documents` moved into the folder of the project's file, asked first;
 * each moved member's `relativePath` becomes its file name there. Documents with no file, or
 * already in that folder, are left. Resolves to the refusal, or null.
 */
export async function moveFilesIntoProject(
  library: ProjectsLibrary,
  files: ProjectFiles,
  project: Pick<LibraryProjectSummary, 'id' | 'name'>,
  documents: readonly SetCandidate[],
  confirm: LibraryConfirm,
): Promise<string | null> {
  const projectFile = files.status(project.id).file
  if (!projectFile || !files.moveBeside) return null
  const folder = folderOf(projectFile.path)
  const moving = documents.filter((document) => {
    const file = files.status(document.id).file
    return file !== null && folderOf(file.path) !== folder
  })
  if (!moving.length) return null
  const several = moving.length > 1
  const answer = await confirm({
    title: `Move ${several ? `${moving.length} files` : `“${files.status(moving[0]?.id ?? '').file?.name}”`} into the project's folder?`,
    description: `${project.name} is a folder on this computer (${folder}). Moving keeps the project and its ${several ? 'documents' : 'document'} together; the ${several ? 'files leave their' : 'file leaves its'} current folder.`,
    confirmText: several ? 'Move files' : 'Move file',
    cancelText: 'Leave where they are',
  })
  if (answer !== true) return null
  try {
    const names = new Map<string, string>()
    for (const document of moving) {
      const moved = await files.moveBeside(document.id, project.id)
      if (moved) names.set(document.id, moved.name)
    }
    if (!names.size) return null
    const read = await library.readProject(project.id)
    const next = reviseProjectDocument(read, (draft) => {
      for (const member of draft.members) {
        const name = names.get(member.documentId)
        if (name) member.relativePath = name
      }
    })
    await library.saveProject(next, read.revisionId)
    return null
  } catch (error) {
    return error instanceof Error && error.message ? error.message : 'A file could not be moved.'
  }
}

/**
 * New project from `targets` (P8): a project named "New project" that becomes their home. On
 * desktop the person picks the project's folder first and its file is written there (cancelled:
 * nothing is made). `place` then saves the project where its documents are (their one workspace,
 * `newProjectPlace`). Resolves to the new project's id, or to the refusal.
 */
export async function newProjectFromTargets(
  library: ProjectsLibrary,
  targets: readonly LibraryEntry[],
  files?: ProjectFiles,
  confirm?: LibraryConfirm,
  place?: (projectId: string) => Promise<string | null>,
): Promise<{ id: string } | { refusal: string } | null> {
  const name = 'New project'
  let folder: string | null = null
  if (files) {
    folder = await files.chooseFolder(await files.newDocumentFolder('project'))
    if (folder === null) return null
  }
  const created = await newProjectFromDocuments(
    library,
    name,
    targets.flatMap((entry) => candidateOf(entry) ?? []),
  )
  if (typeof created === 'string') return { refusal: created }
  if (files && folder !== null) {
    const written = await files.createFile(created.documentId, {
      folder,
      fileName: await files.freeFileName(folder, `${name}.auxx`),
    })
    if (written && confirm) {
      const refusal = await moveFilesIntoProject(
        library,
        files,
        { id: created.documentId, name },
        targets.flatMap((entry) => candidateOf(entry) ?? []),
        confirm,
      )
      if (refusal) return { refusal }
    }
  }
  const refusal = place ? await place(created.documentId) : null
  if (refusal) return { refusal: `The project was made on this device. ${refusal}` }
  return { id: created.documentId }
}
