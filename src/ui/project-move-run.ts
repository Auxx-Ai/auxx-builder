/**
 * What the Move project dialog and the agent's `move_project` do alike: read the library for the
 * model (`project-move-model.ts`) and run its moves through the cloud host.
 */
import { boardSourceDocumentIds } from '../board/document'
import { storedAssetIds } from '../persistence/asset-release'
import type { AssetStore } from '../persistence/asset-store'
import type { ProjectDocument } from '../persistence/project-document'
import { estimateCostBookIds, projectUsedDocumentIds } from '../persistence/project-join'
import { registerAssetIds } from '../persistence/project-register'
import type { ProjectSheetStorage } from '../persistence/project-sheet-storage'
import { moveToProjectInLibrary } from '../persistence/set-members'
import type { CloudDocuments, LibraryStore } from '../platform/platform'
import type { ProjectMoveEntry, ProjectMoveProgress, ProjectMoveStep } from './project-move-model'
import {
  projectMoveCandidates,
  projectMoveStart,
  projectMoveSteps,
  runProjectMove,
} from './project-move-model'

export type ProjectMoveLibrary = Pick<
  LibraryStore,
  'readLibrary' | 'readProject' | 'saveProject' | 'createProject' | 'listProjects'
>

/** The library as a move reads it. */
export interface ProjectMoveRead {
  project: ProjectDocument
  entries: Map<string, ProjectMoveEntry>
  assetBytes: Map<string, number>
  /** Documents another project of this device is the home of (PW9). */
  homedElsewhere: Set<string>
  /** The cost books and guides the project names (PW10). */
  usedIds: string[]
}

/** The other projects' homes among `ids`. An unreadable project says nothing. */
async function homesInOtherProjects(
  library: Pick<ProjectMoveLibrary, 'readProject' | 'listProjects'>,
  projectId: string,
  ids: ReadonlySet<string>,
): Promise<Set<string>> {
  const homed = new Set<string>()
  if (!ids.size) return homed
  const others = (await library.listProjects({ archived: 'include' })).filter(
    ({ id }) => id !== projectId,
  )
  const read = await Promise.all(others.map(({ id }) => library.readProject(id).catch(() => null)))
  for (const project of read)
    for (const member of project?.members ?? [])
      if (member.role !== 'reference' && ids.has(member.documentId)) homed.add(member.documentId)
  return homed
}

/** Reads what a move of project `projectId` needs. */
export async function readProjectMove(
  library: ProjectMoveLibrary,
  assets: Pick<AssetStore, 'list'> | undefined,
  projectId: string,
  /** The project's sheet files outside the asset store (desktop's working folder) are sized here. */
  sheets?: Pick<ProjectSheetStorage, 'local' | 'sheetFileSizes'>,
): Promise<ProjectMoveRead> {
  const [collection, project, sizes] = await Promise.all([
    library.readLibrary(),
    library.readProject(projectId),
    assets?.list().catch(() => []) ?? Promise.resolve([]),
  ])
  const assetBytes = new Map(sizes.map((asset) => [asset.id, asset.bytes]))
  const sized = sheets?.local ?? sheets
  if (sized?.sheetFileSizes) {
    const files = registerAssetIds(project.sheets).filter((id) => !assetBytes.has(id))
    const bytes = files.length
      ? await sized.sheetFileSizes(project.documentId, files).catch(() => null)
      : null
    for (const [id, size] of bytes ?? []) assetBytes.set(id, size)
  }
  const entries = new Map<string, ProjectMoveEntry>()
  for (const [id, stored] of Object.entries(collection.documents)) {
    const name = (stored.document as { name?: unknown }).name
    const sheetFiles = stored.kind === 'project' ? registerAssetIds(stored.document.sheets) : []
    const sheetFileIds = new Set(sheetFiles)
    entries.set(id, {
      id,
      kind: stored.kind,
      name: typeof name === 'string' ? name : '',
      trashed: stored.trashed,
      ...(stored.cloud && { cloud: stored.cloud }),
      documentBytes: JSON.stringify(stored.document).length,
      assetIds: storedAssetIds(stored).filter((asset) => !sheetFileIds.has(asset)),
      ...(stored.kind === 'board' && { boardSources: boardSourceDocumentIds(stored.document) }),
      ...(sheetFiles.length > 0 && { sheetFiles }),
      ...(stored.kind === 'estimate' && {
        costBooks: estimateCostBookIds(stored.document),
      }),
    })
  }
  const references = new Set(
    project.members
      .filter((member) => member.role === 'reference')
      .map((member) => member.documentId),
  )
  return {
    project,
    entries,
    assetBytes,
    homedElsewhere: await homesInOtherProjects(library, projectId, references),
    usedIds: projectUsedDocumentIds(project),
  }
}

type MovableKind = 'pdf' | 'design' | 'estimate' | 'board'

/** What `runProjectMove` calls, over the library and the cloud host. */
export function projectMoveActions(
  deps: { host: Pick<CloudDocuments, 'moveToOrganization'>; library: ProjectMoveLibrary },
  projectId: string,
  orgId: string,
  steps: readonly ProjectMoveStep[],
  report: (progress: ProjectMoveProgress) => void,
): Parameters<typeof runProjectMove>[2] {
  return {
    adopt: async (ids) => {
      const documents = steps
        .filter((step) => ids.includes(step.id))
        .map((step) => ({ id: step.id, name: step.name, kind: step.kind as MovableKind }))
      const refusal = await moveToProjectInLibrary(deps.library, projectId, documents, true)
      if (refusal) throw new Error(refusal)
    },
    move: (step) =>
      deps.host.moveToOrganization(
        {
          id: step.id,
          kind: step.kind as Parameters<CloudDocuments['moveToOrganization']>[0]['kind'],
        },
        orgId,
        step.kind === 'board' ? { sources: 'skip' } : {},
      ),
    report,
  }
}

/**
 * After a move between workspaces (L12, one request that takes only cloud documents): the documents
 * of the project still only on this device follow it (PW9), as Fix… would move them. Answers the
 * names of those that did not, which the chip's Fix… lists from then on.
 */
export async function moveDeviceDocumentsAfter(
  deps: {
    host: Pick<CloudDocuments, 'moveToOrganization' | 'pushProjectHomes'>
    library: ProjectMoveLibrary
    assets?: Pick<AssetStore, 'list'>
  },
  projectId: string,
  orgId: string,
): Promise<string[]> {
  const read = await readProjectMove(deps.library, deps.assets, projectId)
  const steps = projectMoveSteps(
    projectMoveCandidates({
      mode: 'fix',
      projectId,
      targetOrgId: orgId,
      entries: read.entries,
      members: read.project.members,
      assetBytes: read.assetBytes,
      homedElsewhere: read.homedElsewhere,
      usedIds: read.usedIds,
    }),
  )
  if (!steps.length) return []
  const done = await runProjectMove(
    steps,
    projectMoveStart(steps),
    projectMoveActions(deps, projectId, orgId, steps, () => {}),
  )
  await deps.host.pushProjectHomes?.(projectId).catch(() => false)
  return steps.filter((step) => done.states[step.id] !== 'done').map((step) => step.name)
}
