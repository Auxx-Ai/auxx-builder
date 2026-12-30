/**
 * Levels that look like one, offered in Auto-setup: the saved levels of the PDF's home project that
 * `savedLevelMergeSuggestions` pairs (one number with another prefix, or one height, and
 * complementary disciplines; the dismissed pairs left out). A row of its own before the steps, like
 * the split by discipline: never part of Apply, never merged without a click; its Review… opens
 * Project › Levels and grids, where each pair has Merge… and Dismiss.
 */
import {
  type LevelMergeSuggestion,
  savedLevelMergeSuggestions,
} from '../../persistence/level-merge'
import type { ProjectDocument } from '../../persistence/project-document'
import type { LibraryStore } from '../../platform/platform'
import { volumeHomeProject } from '../volume-split/offer'

export interface LevelMergeOffer {
  /** The PDF's home project, whose levels they are. */
  projectId: string
  /** The pairs, lowest first; one or more. */
  pairs: readonly { ids: [string, string]; text: string; detail: string }[]
}

const pairsOf = (suggestions: readonly LevelMergeSuggestion[]): LevelMergeOffer['pairs'] =>
  suggestions.map(({ levels: [a, b], text, detail }) => ({ ids: [a.id, b.id], text, detail }))

/** The offer over a project already read (`project`), or null when no pair looks like one. */
export function levelMergeOfferOf(project: ProjectDocument): LevelMergeOffer | null {
  const pairs = pairsOf(savedLevelMergeSuggestions(project))
  return pairs.length ? { projectId: project.documentId, pairs } : null
}

/**
 * The offer for the PDF `documentId` through its home project, or null. A project's sheets tab is
 * its project's own: `projectId`, its sheet store's (`SheetStore.projectId`).
 */
export async function levelMergeOffer(
  documentId: string,
  deps: {
    library?: Pick<LibraryStore, 'projectsContaining' | 'readProject'>
    readProject?(id: string): Promise<ProjectDocument>
    /** The project of the document's sheet store, when it is a project's; absent: none known. */
    projectId?: string | null
  },
): Promise<LevelMergeOffer | null> {
  if (!deps.library) return null
  const { library } = deps
  const own = deps.projectId
  const project = own
    ? await (deps.readProject ?? ((id: string) => library.readProject(id)))(own).catch(() => null)
    : await volumeHomeProject(library, documentId, deps.readProject)
  return project ? levelMergeOfferOf(project) : null
}

/** "LEVEL P8 and LEVEL B8 look like the same level", or "3 pairs of levels look like one". */
export const levelMergeOfferText = (offer: LevelMergeOffer): string =>
  offer.pairs.length === 1
    ? offer.pairs[0].text
    : `${offer.pairs.length} pairs of levels look like one`

/** What new work the offer is (AS3): its pairs. */
export const levelMergeOfferSignature = (offer: LevelMergeOffer | null): string =>
  offer ? `levels=${offer.pairs.map((pair) => pair.ids.join('+')).join(',')}` : ''
