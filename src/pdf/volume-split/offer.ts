/**
 * Whether a split by discipline is offered for a PDF: Auto-setup's row, the intake toast and
 * `get_auto_setup`'s `split` read the same offer. Pure over what it is given, but for the reads of
 * the PDF's home project through `library`.
 *
 * - **Offered** when `volumeSplitOf` is ready with two or more groups and, given a library, the PDF
 *   is a member of a project of its own that does not refuse the split (`volumeSplitRefusal`: not
 *   already split, not a reference). Without a library (the agent's `get_auto_setup` on a PDF
 *   alone) the project is not checked.
 * - **Blocked** (VS5): the volume carries work (`volumeHasWork`, with the project's findings and
 *   sheet links when read): the offer stands, with `blocked: 'work'`, so the row can say why.
 */
import type { ProjectDocument } from '../../persistence/project-document'
import type { LibraryStore } from '../../platform/platform'
import type { DocumentIndex } from '../drawing-index/index-view'
import type { PdfDocument } from '../model/document'
import { volumeSplitRefusal } from './apply'
import { type VolumeSplitGroup, volumeHasWork, volumeSplitOf } from './detect'

export interface VolumeSplitOffer {
  /** The PDF's home project (its own, not a reference); null when no library was given. */
  projectId: string | null
  /** In volume order; two or more. */
  groups: readonly VolumeSplitGroup[]
  /** VS5: the volume carries work, so it cannot be split yet. */
  blocked?: 'work'
}

export interface VolumeSplitOfferDeps {
  library?: Pick<LibraryStore, 'projectsContaining' | 'readProject'>
  /**
   * Reads a project (default `library.readProject`): the shared set editor's `read`, which sees an
   * edit the Set panel has not saved yet.
   */
  readProject?(id: string): Promise<ProjectDocument>
  /** The index's run of the PDF is going. */
  indexing?: boolean
}

/** The home project of `documentId` (the first project of its own holding it), or null. */
export async function volumeHomeProject(
  library: Pick<LibraryStore, 'projectsContaining' | 'readProject'>,
  documentId: string,
  readProject: (id: string) => Promise<ProjectDocument> = (id) => library.readProject(id),
): Promise<ProjectDocument | null> {
  const containing = await library.projectsContaining(documentId).catch(() => [])
  const home = containing.find((entry) => !entry.reference)
  if (!home) return null
  return readProject(home.id).catch(() => null)
}

/** The split offered for `document` (see the file comment), or null. */
export async function volumeSplitOffer(
  document: PdfDocument,
  index: DocumentIndex,
  deps: VolumeSplitOfferDeps = {},
): Promise<VolumeSplitOffer | null> {
  const split = volumeSplitOf(document, index, { indexing: deps.indexing })
  if (!split || split.state !== 'ready' || split.groups.length < 2) return null
  if (!deps.library)
    return { projectId: null, groups: split.groups, ...(split.blocked && { blocked: 'work' }) }
  const project = await volumeHomeProject(deps.library, document.documentId, deps.readProject)
  if (!project || volumeSplitRefusal(project, document.documentId)) return null
  const blocked = split.blocked || volumeHasWork(document, project)
  return {
    projectId: project.documentId,
    groups: split.groups,
    ...(blocked && { blocked: 'work' as const }),
  }
}

/** "Split by discipline: 5 files". */
export const volumeSplitOfferText = (offer: Pick<VolumeSplitOffer, 'groups'>) =>
  `Split by discipline: ${offer.groups.length} files`

/** What new work the offer is (AS3): its groups' keys and sizes; empty when blocked. */
export const volumeSplitOfferSignature = (offer: VolumeSplitOffer | null): string =>
  offer && !offer.blocked
    ? `split=${offer.groups.map((group) => `${group.key}:${group.pageIds.length}`).join(',')}`
    : ''
