/**
 * The steps behind Apply takeoff template and Template changes, one path for Project settings and
 * the Estimator's ribbons: each goes to the PDF chunk through `projectMode`, which alone writes the
 * project, as one step of its history. Nothing here moves a bid: only `acceptTemplateChanges` does,
 * on a person's Accept. And which projects a book's ribbon offers, read from the library.
 */
import type { LibraryEntry } from '../persistence/library-entry'
import type { CloudDocuments } from '../platform/platform'
import type { ProjectDocument } from '../persistence/project-document'
import {
  type ProjectMode,
  projectMode,
  type TakeoffTemplateChangeList,
  type TakeoffTemplatePreview,
  type TemplateFromProjectOutcome,
  type TemplateFromProjectPreview,
  type TemplateFromProjectTarget,
} from '../platform/project-mode'
import { estimateLinkSource } from '../shell/estimate-link'
import {
  oneTemplatePerTradeRefusal,
  type TakeoffBookTemplate,
  takeoffTemplateCounts,
  type TakeoffTemplateCounts,
} from '../takeoff/contract/template'
import { takeoffTemplateChoices } from '../shell/takeoff-template-choices'

export const TEMPLATES_NOT_AVAILABLE = 'Takeoff templates are not available here.'

const lentMode = async (): Promise<ProjectMode | null> => (await projectMode()?.()) ?? null

/** What applying book `bookId` would do to the project; changes nothing. */
export async function readTemplatePreview(
  projectId: string,
  bookId: string,
): Promise<TakeoffTemplatePreview> {
  const mode = await lentMode()
  if (!mode) throw new Error(TEMPLATES_NOT_AVAILABLE)
  return mode.previewTakeoffTemplate(projectId, bookId)
}

/** What a starter's template would do; nothing is made (WB71). */
export async function readStarterPreview(
  projectId: string,
  starterId: string,
): Promise<TakeoffTemplatePreview> {
  const mode = await lentMode()
  if (!mode) throw new Error(TEMPLATES_NOT_AVAILABLE)
  return mode.previewTakeoffStarter(projectId, starterId)
}

/**
 * Applies book `bookId`'s template to the project, after its preview, with the matched folders of
 * `moves` going to their families (WB72); the refusal, or null.
 */
export async function applyTemplate(
  projectId: string,
  bookId: string,
  moves: readonly string[] = [],
): Promise<string | null> {
  const mode = await lentMode()
  return mode ? mode.applyTakeoffTemplate(projectId, bookId, { moves }) : TEMPLATES_NOT_AVAILABLE
}

/** Why a row of the picker cannot be picked: the row's short word and the whole reason. */
export interface TemplateOfferBlock {
  badge: string
  reason: string
}

/**
 * What a project can pick (WB71, WB81): a company book, or a starter, which makes one on Apply.
 * `counts` are the template's own; `onProject`: the project names this book; `blocked`: shown, but
 * refused beforehand (WB36).
 */
export type TemplateOffer = {
  name: string
  trade?: string
  counts?: TakeoffTemplateCounts
  onProject?: true
  blocked?: TemplateOfferBlock
} & ({ kind: 'book'; bookId: string } | { kind: 'starter'; starterId: string })

export const offerKey = (offer: TemplateOffer) =>
  offer.kind === 'book' ? `book:${offer.bookId}` : `starter:${offer.starterId}`

/** What the picker needs of the project: the books it names and the templates it uses. */
export type TemplateOfferProject = Pick<ProjectDocument, 'costBookIds' | 'takeoffTemplates'>

const ALREADY_APPLIED =
  'This project already uses this template. Project settings can add what is new in it.'

/** Why `offer` is refused beforehand, by the rule the apply itself holds (WB36); null: it is not. */
export function offerBlock(
  offer: Pick<TemplateOffer, 'trade'> & { bookId?: string },
  project: TemplateOfferProject | null,
  picked: readonly TakeoffBookTemplate[],
): TemplateOfferBlock | null {
  if (project?.takeoffTemplates?.some((pick) => pick.bookId === offer.bookId))
    return { badge: 'Already applied', reason: ALREADY_APPLIED }
  const clash = oneTemplatePerTradeRefusal(offer, picked)
  return clash ? { badge: 'One per trade', reason: clash } : null
}

/** A section's order: the project's named books first, what cannot be picked last. */
const offerRank = (offer: TemplateOffer) => (offer.blocked ? 2 : offer.onProject ? 0 : 1)
const byRank = (a: TemplateOffer, b: TemplateOffer) => offerRank(a) - offerRank(b)

/**
 * The books among `bookIds` with a template, then the starters, each with its totals. A starter
 * stays on offer beside a book of its name: the section and the counts tell them apart.
 */
export async function readTemplateOffers(
  bookIds: readonly string[],
  project: TemplateOfferProject | null = null,
): Promise<TemplateOffer[]> {
  const link = await estimateLinkSource()
  if (!link) return []
  const [choices, picked, starters] = await Promise.all([
    takeoffTemplateChoices(bookIds, link),
    Promise.all(
      (project?.takeoffTemplates ?? []).map(
        (pick) => link.takeoffBookTemplate?.(pick.bookId).catch(() => null) ?? null,
      ),
    ).then((read) => read.filter((book) => book !== null)),
    link.takeoffStarters?.().catch(() => []) ?? [],
  ])
  const books = choices.map(({ bookId, bookName, trade, counts }): TemplateOffer => {
    const blocked = offerBlock(
      { bookId, ...(trade === undefined ? {} : { trade }) },
      project,
      picked,
    )
    return {
      kind: 'book',
      bookId,
      name: bookName,
      ...(trade === undefined ? {} : { trade }),
      ...(counts ? { counts } : {}),
      ...(project?.costBookIds?.includes(bookId) ? { onProject: true as const } : {}),
      ...(blocked ? { blocked } : {}),
    }
  })
  const fromStarters = await Promise.all(
    starters.map(async ({ starterId, name, trade }): Promise<TemplateOffer> => {
      const held = await link.takeoffStarterTemplate?.(starterId).catch(() => null)
      const blocked = offerBlock(trade === undefined ? {} : { trade }, null, picked)
      return {
        kind: 'starter',
        starterId,
        name,
        ...(trade === undefined ? {} : { trade }),
        ...(held ? { counts: takeoffTemplateCounts(held.template) } : {}),
        ...(blocked ? { blocked } : {}),
      }
    }),
  )
  return [...books.sort(byRank), ...fromStarters.sort(byRank)]
}

/** A starter's book made on an earlier try: a second try applies it and makes no other. */
export interface MadeStarterBook {
  bookId: string
  bookName: string
  /** It reached the project's workspace, so that step is not run again. */
  moved: boolean
}

/** How applying a starter went: the refusal, or null; and the book, once made. */
export interface StarterApplied {
  refusal: string | null
  made?: MadeStarterBook
}

const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback

/**
 * Applies a starter: its book is made here, stored where the project is, then applied as a book
 * is. The preview's refusal is asked first, so a refused starter makes no book (one template per
 * trade, a template the project's takeoff cannot hold). What is only known at the apply (a project
 * changed meanwhile, a move of a matched family, a failed move of the book to the workspace) leaves
 * the book in the library, and the refusal says so; a second try with `earlier` makes no other.
 */
export async function applyStarter(
  projectId: string,
  starterId: string,
  moves: readonly string[],
  cloud: Pick<CloudDocuments, 'status' | 'moveToOrganization'> | undefined,
  earlier?: MadeStarterBook,
): Promise<StarterApplied> {
  const link = await estimateLinkSource()
  if (!link?.takeoffBookFromStarter) return { refusal: TEMPLATES_NOT_AVAILABLE }
  let made = earlier
  if (!made) {
    try {
      const { refusal } = await readStarterPreview(projectId, starterId)
      if (refusal) return { refusal }
    } catch (error) {
      return { refusal: messageOf(error, TEMPLATES_NOT_AVAILABLE) }
    }
    const fresh = await link.takeoffBookFromStarter(starterId)
    if ('refusal' in fresh) return { refusal: fresh.refusal }
    made = { bookId: fresh.bookId, bookName: fresh.bookName, moved: false }
  }
  const { bookName } = made
  const stays = (refusal: string) => `${refusal} The new book ${bookName} stays in the library.`
  const orgId = cloud?.status(projectId)?.orgId
  if (cloud && orgId && !made.moved) {
    try {
      await cloud.moveToOrganization({ id: made.bookId, kind: 'cost-book' }, orgId, {
        sources: 'skip',
      })
    } catch (error) {
      return {
        refusal: stays(messageOf(error, 'The book could not be moved to the project’s workspace.')),
        made,
      }
    }
    made = { ...made, moved: true }
  }
  const refusal = await applyTemplate(projectId, made.bookId, moves)
  return { refusal: refusal && stays(refusal), made }
}

/** What Create a template from this project would make; changes nothing (WB71). */
export async function previewFromProject(
  projectId: string,
  target: { bookId?: string; bookName: string; trade?: string },
): Promise<TemplateFromProjectPreview> {
  const mode = await lentMode()
  if (!mode) throw new Error(TEMPLATES_NOT_AVAILABLE)
  return mode.previewTemplateFromProject(projectId, target)
}

/** Stores the project's folders and conditions as a template on the book (WB71). */
export async function makeTemplateFromProject(
  projectId: string,
  target: TemplateFromProjectTarget,
): Promise<TemplateFromProjectOutcome> {
  const mode = await lentMode()
  return mode ? mode.templateFromProject(projectId, target) : { refusal: TEMPLATES_NOT_AVAILABLE }
}

/** The project's template changes and whether an accept can be undone; null where none is lent. */
export async function readTemplateChanges(
  projectId: string,
): Promise<{ list: TakeoffTemplateChangeList; undoable: boolean } | null> {
  const mode = await lentMode()
  if (!mode) return null
  const list = await mode.listTemplateChanges(projectId)
  return { list, undoable: mode.templateChangesUndoable(projectId) }
}

/** A person's Accept (absent `keys`: all), the one step that moves bids; the refusal, or null. */
export async function acceptTemplateChanges(
  projectId: string,
  keys?: readonly string[],
): Promise<string | null> {
  const mode = await lentMode()
  return mode ? mode.acceptTemplateChanges(projectId, keys) : TEMPLATES_NOT_AVAILABLE
}

/** Undoes the accept, while it is the project's last step; the refusal, or null. */
export async function undoTemplateChanges(projectId: string): Promise<string | null> {
  const mode = await lentMode()
  return mode ? mode.undoTemplateChanges(projectId) : TEMPLATES_NOT_AVAILABLE
}

/** The projects a template goes to: library projects outside Trash and not archived, by name. */
export const templateProjects = (entries: readonly LibraryEntry[]): LibraryEntry[] =>
  entries
    .filter((entry) => entry.kind === 'project' && !entry.trashed && !entry.archived)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))

/** Those of `projects` that picked book `bookId`; a project that cannot be read is left out. */
export async function projectsUsingBook(
  projects: readonly LibraryEntry[],
  bookId: string,
  read: (projectId: string) => Promise<Pick<ProjectDocument, 'takeoffTemplates'>>,
): Promise<LibraryEntry[]> {
  const using = await Promise.all(
    projects.map((entry) =>
      read(entry.id).then(
        (project) => project.takeoffTemplates?.some((pick) => pick.bookId === bookId) ?? false,
        () => false,
      ),
    ),
  )
  return projects.filter((_, index) => using[index])
}
