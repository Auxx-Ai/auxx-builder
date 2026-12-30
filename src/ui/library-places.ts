/**
 * The library dialog's places, without React: the smart folder table, the sidebar's entries
 * (Favorites, Documents, Resources, Locations, Trash; SF6), what a smart folder lists, a location's
 * folder tree, and the breadcrumb's navigation history (back, forward, crumbs).
 *
 * A place is a string key, so it can be a radio's and a select's value and a drop target's data
 * attribute: the smart folders (`recents`, `sets`, `archived`, `unfiled`, `designs`, `pdfs`,
 * `estimates`, `bids`, `design-families`, `design-templates`, `cost-books`, `guides`, `templates`,
 * and `trash`), `local` (this browser; "This Mac" on desktop) and `org:<id>` per organization.
 *
 * Without the cloud there is one location: no Locations group (L2), and the kind views stand for
 * this browser filtered by kind, so they show its folders and allow New folder as before (SF14).
 *
 * A location's top level is its smart folders with counts, then its real folders, and no loose
 * documents (SF9, `locationSmartFolders`); a location plus a smart folder is a place of its own
 * (`LibraryLocation.smart`, SF8), listing what that folder lists there alone (`smartFolderItems`).
 *
 * The smart views follow the window's active workspace: `workspaceLibrary` leaves the entries and
 * organization listings of the workspace (Personal: the personal organization and this device),
 * unless the dialog's **All workspaces** is on. The Locations and Trash stay as they are.
 */
import { PDF_ONLY } from '../config/app-edition'
import type {
  CostBookSummary,
  EstimateBidSummary,
  EstimateRevisionOf,
} from '../persistence/estimator-entry'
import type { DocumentKind, LibraryEntry, LibraryFolder } from '../persistence/library-entry'
import type { ProjectMemberRole } from '../persistence/project-document'
import type { CloudOrganizationListing } from '../platform/platform'
import {
  type WorkspaceId,
  entryInWorkspace,
  isPersonalWorkspace,
  personalOrganizationIds,
  workspaceOfOrganization,
} from '../shell/active-workspace'

type CloudDocument = CloudOrganizationListing['documents'][number]
type CloudFolder = CloudOrganizationListing['folders'][number]

export type LibrarySmartView =
  | 'recents'
  | 'designs'
  | 'pdfs'
  | 'sets'
  | 'unfiled'
  | 'archived'
  | 'templates'
  | 'guides'
  | 'estimates'
  | 'bids'
  | 'design-families'
  | 'design-templates'
  | 'cost-books'
/** A location of the sidebar (L2): this browser, or an organization. */
export type LibraryLocationPlace = 'local' | `org:${string}`
export type LibraryPlace = LibrarySmartView | 'trash' | LibraryLocationPlace

/**
 * What a smart folder lists (SF7): plain data, so the person's own can be saved later (SF15). Every
 * field narrows; left out, it does not.
 */
export interface SmartFolderRule {
  kinds?: readonly DocumentKind[]
  /** Only archived documents (true), or none of them (false). */
  archived?: boolean
  /** Only documents with no home project. */
  homeless?: true
  /**
   * Only family documents (true), or none of them (false): a design entry's `role`, a cloud
   * design's `designRole`.
   */
  family?: boolean
  /**
   * Only design templates (true), or none of them (false): a design entry's `role`, a cloud
   * design's `designRole`.
   */
  template?: boolean
  /** The documents in Trash instead of those outside it. */
  trashed?: true
  /**
   * Default false: a saved revision of an estimate (ES-5) is left out while its estimate is there
   * to reach it from (`isHiddenRevision`). With no such estimate it lists like any other.
   */
  revisions?: boolean
}

/** One smart folder of the library. */
export interface SmartFolder {
  id: LibrarySmartView | 'trash'
  label: string
  group: 'favorites' | 'documents' | 'resources' | 'trash'
  rule: SmartFolderRule
  order: 'newest' | 'opened' | 'bid-date' | 'name'
  /** Which date a row shows (SF16): the time opened in Recents, else the time modified. */
  date: 'opened' | 'modified'
  /** The list's look: tree rows, the Bids table, the Cost books table. */
  columns: 'plain' | 'bids' | 'cost-books'
  groupBy?: 'trade'
  /** Whether a location lists it as a row. Recents, Bids and Trash do not. */
  inLocations: boolean
  /** The `LibraryLists` that must all be on for it to appear. */
  needs?: readonly (keyof LibraryLists)[]
  /** What the list says with nothing in it, and with nothing matching a search. */
  empty: string
  noMatch: string
}

/** The kinds a project holds as members (`isSetCandidateKind`'s, without importing persistence). */
const PROJECT_MEMBER_KINDS: readonly DocumentKind[] = ['pdf', 'design', 'estimate', 'board']

export const isProjectMemberKind = (kind: DocumentKind): boolean =>
  PROJECT_MEMBER_KINDS.includes(kind)

const NO_MATCHING_DOCUMENTS = 'No matching documents.'

/**
 * Every smart folder, in the sidebar's order (SF6). Nothing else keeps a kind rule (SF2): the
 * sidebar, the lists and a location's rows all read this table.
 */
export const SMART_FOLDERS: readonly SmartFolder[] = [
  {
    id: 'recents',
    label: 'Recents',
    group: 'favorites',
    // Templates are left out of recents (DTM17): the library's Templates lists them.
    rule: { template: false },
    order: 'opened',
    date: 'opened',
    columns: 'plain',
    inLocations: false,
    empty: 'No recent documents.',
    noMatch: NO_MATCHING_DOCUMENTS,
  },
  // Projects first.
  {
    id: 'sets',
    label: 'Projects',
    group: 'favorites',
    rule: { kinds: ['project'], archived: false },
    order: 'newest',
    date: 'modified',
    columns: 'plain',
    inLocations: true,
    needs: ['pdfs', 'sets'],
    empty: `No projects. Add a PDF${PDF_ONLY ? '' : ' or design'} to one with Add to project….`,
    noMatch: 'No matching projects.',
  },
  // Archived projects, last but one in Favorites (SF6).
  {
    id: 'archived',
    label: 'Archived projects',
    group: 'favorites',
    rule: { kinds: ['project'], archived: true },
    order: 'newest',
    date: 'modified',
    columns: 'plain',
    inLocations: true,
    needs: ['pdfs', 'sets'],
    empty: 'No archived projects. Archive a project from its menu to put it here.',
    noMatch: 'No matching archived projects.',
  },
  // The documents that can have a home and have none.
  {
    id: 'unfiled',
    label: 'Unfiled',
    group: 'favorites',
    // A template is no project's document (DTM17), so it is never unfiled.
    rule: { kinds: PROJECT_MEMBER_KINDS, homeless: true, template: false },
    order: 'newest',
    date: 'modified',
    columns: 'plain',
    inLocations: true,
    needs: ['pdfs', 'sets'],
    empty: 'Every document belongs to a project.',
    noMatch: NO_MATCHING_DOCUMENTS,
  },
  {
    id: 'designs',
    label: 'Designs',
    group: 'documents',
    // Family documents are in Design Families (FL36), templates in Design Templates (DTM17).
    rule: { kinds: ['design'], family: false, template: false },
    order: 'newest',
    date: 'modified',
    columns: 'plain',
    inLocations: true,
    empty: 'No designs yet.',
    noMatch: 'No matching designs.',
  },
  // Detail boards with the PDFs they clip, in the app they open in.
  {
    id: 'pdfs',
    label: 'PDFs',
    group: 'documents',
    rule: { kinds: ['pdf', 'board'] },
    order: 'newest',
    date: 'modified',
    columns: 'plain',
    inLocations: true,
    needs: ['pdfs'],
    empty: 'No PDFs yet.',
    noMatch: 'No matching PDFs.',
  },
  {
    id: 'estimates',
    label: 'Estimates',
    group: 'documents',
    rule: { kinds: ['estimate'] },
    order: 'newest',
    date: 'modified',
    columns: 'plain',
    inLocations: true,
    needs: ['estimates'],
    empty: 'No estimates yet.',
    noMatch: 'No matching estimates.',
  },
  // The estimates as a table of their bid summaries (CQ13; cloud estimates since `ES-X`).
  {
    id: 'bids',
    label: 'Bids',
    group: 'documents',
    rule: { kinds: ['estimate'] },
    order: 'bid-date',
    date: 'modified',
    columns: 'bids',
    inLocations: false,
    needs: ['estimates'],
    empty: 'No estimates yet.',
    noMatch: 'No matching estimates.',
  },
  // What a company reuses rather than documents of a job (SF3). Family documents first (FL36).
  {
    id: 'design-families',
    label: 'Design Families',
    group: 'resources',
    rule: { kinds: ['design'], family: true },
    order: 'newest',
    date: 'modified',
    columns: 'plain',
    inLocations: true,
    empty: 'No 3D families yet.',
    noMatch: 'No matching families.',
  },
  // Design templates, beside the families; the PDF templates are Templates below. The built-ins are
  // listed above this browser's in the dialog.
  {
    id: 'design-templates',
    label: 'Design Templates',
    group: 'resources',
    rule: { kinds: ['design'], template: true },
    order: 'name',
    date: 'modified',
    columns: 'plain',
    inLocations: true,
    // Not in the embed, whose New design makes shapes rather than copy templates (DTM3).
    needs: ['pdfs'],
    empty: 'No design templates yet. Save one from a design with File › Save as template.',
    noMatch: 'No matching templates.',
  },
  {
    id: 'cost-books',
    label: 'Cost books',
    group: 'resources',
    rule: { kinds: ['cost-book'] },
    order: 'name',
    date: 'modified',
    columns: 'cost-books',
    groupBy: 'trade',
    inLocations: true,
    needs: ['estimates'],
    empty: 'No cost books yet.',
    noMatch: 'No matching cost books.',
  },
  // Takeoff guides in their own place (PG7), no longer beside the templates.
  {
    id: 'guides',
    label: 'Guides',
    group: 'resources',
    rule: { kinds: ['guide'] },
    order: 'newest',
    date: 'modified',
    columns: 'plain',
    inLocations: true,
    needs: ['templates'],
    empty: 'No takeoff guides. Add one in Settings › Takeoff guides.',
    noMatch: 'No matching guides.',
  },
  {
    id: 'templates',
    label: 'Templates',
    group: 'resources',
    rule: { kinds: ['template'] },
    order: 'newest',
    date: 'modified',
    columns: 'plain',
    inLocations: true,
    needs: ['templates'],
    empty: 'No templates. Save one from a PDF with File › Save as template.',
    noMatch: 'No matching templates.',
  },
  // Every kind, saved revisions too: nothing in Trash is out of reach. Merging its rows is LF-2's.
  {
    id: 'trash',
    label: 'Trash',
    group: 'trash',
    rule: { trashed: true, revisions: true },
    order: 'newest',
    date: 'modified',
    columns: 'plain',
    inLocations: false,
    empty: 'Trash is empty.',
    noMatch: 'Trash is empty.',
  },
]

/** The smart folder `place` stands for, Trash among them; null for a location. */
export const smartFolderOf = (place: LibraryPlace): SmartFolder | null =>
  SMART_FOLDERS.find((folder) => folder.id === place) ?? null

/** The place of organization `orgId`. */
export const orgPlace = (orgId: string): `org:${string}` => `org:${orgId}`
/** The organization a place stands for, or null. */
export const placeOrgId = (place: LibraryPlace): string | null =>
  place.startsWith('org:') ? place.slice(4) : null
export const isSmartView = (place: LibraryPlace): place is LibrarySmartView =>
  place !== 'trash' && smartFolderOf(place) !== null
export const isLocationPlace = (place: LibraryPlace): place is LibraryLocationPlace =>
  place === 'local' || place.startsWith('org:')

/**
 * Which kinds the library lists: PDFs, projects, templates with guides, and the Estimator's
 * estimates and cost books (`ES-1`). Every app lists them all; the embed designs alone (SF5).
 */
export interface LibraryLists {
  /** False: no designs, families or design templates (no builder, `library/builder-parts.ts`). */
  designs?: boolean
  pdfs: boolean
  sets: boolean
  templates: boolean
  estimates?: boolean
}

/** Whether a library listing `lists` offers smart folder `folder` (its `needs`). */
const folderListed = (folder: SmartFolder, lists: LibraryLists): boolean =>
  (!folder.needs || folder.needs.every((list) => lists[list])) &&
  (lists.designs !== false || !folder.rule.kinds?.every((kind) => kind === 'design'))

/** Whether a library listing `lists` shows documents of `kind` at all. */
export function listsKind(kind: DocumentKind, lists: LibraryLists): boolean {
  if (kind === 'design') return lists.designs !== false
  if (kind === 'pdf') return lists.pdfs
  if (kind === 'project') return lists.pdfs && lists.sets
  if (kind === 'estimate' || kind === 'cost-book') return !!lists.estimates
  // Detail boards open in the PDF app, beside its PDFs.
  if (kind === 'board') return lists.pdfs
  // The Company directory opens from the settings dialog and Project › Contacts.
  if (kind === 'directory') return false
  return lists.pdfs && lists.templates
}

/** Whether `place` is one of the views **All workspaces** widens (WS13): Recents and the smart views. */
export const followsWorkspace = (place: LibraryPlace): boolean => isSmartView(place)

/**
 * The library as workspace `workspace` sees it (WS13): the organization listings of that workspace
 * (Personal: the personal ones) and the entries of it (this device's documents and the personal
 * organizations' working copies in Personal; a team workspace's working copies there). An entry
 * whose workspace is not known yet (its organization not listed) is kept. `workspace` null: every
 * workspace (All workspaces on), the inputs as they are.
 */
export function workspaceLibrary<
  E extends { cloud?: { orgId: string } },
  L extends { organization: { id: string; personal: boolean } },
>(
  {
    entries,
    organizations,
  }: {
    entries: readonly E[]
    organizations: readonly L[]
  },
  workspace: WorkspaceId | null,
): { entries: readonly E[]; organizations: readonly L[] } {
  if (workspace === null) return { entries, organizations }
  const personalIds = personalOrganizationIds(organizations.map((o) => o.organization))
  return {
    entries: entries.filter((entry) => entryInWorkspace(entry, workspace, personalIds)),
    organizations: organizations.filter(
      (listing) => workspaceOfOrganization(listing.organization) === workspace,
    ),
  }
}

/**
 * Whether the dialog offers **All workspaces** (WS13): with the cloud, in a view that follows the
 * workspace, when there is another workspace to widen to (a team workspace listed, or the window
 * in one).
 */
export function offersAllWorkspaces({
  cloud,
  place,
  organizations,
  workspace,
}: {
  cloud: boolean
  place: LibraryPlace
  organizations: readonly { personal: boolean }[]
  workspace: WorkspaceId
}): boolean {
  if (!cloud || !followsWorkspace(place)) return false
  return (
    !isPersonalWorkspace(workspace) || organizations.some((organization) => !organization.personal)
  )
}

/** One entry of the sidebar (and of the narrow screens' select). */
export interface LibrarySidebarEntry {
  place: LibraryPlace
  label: string
  group: SmartFolder['group'] | 'locations'
}

/** The organizations as the sidebar names them. */
export type LibraryOrganization = Pick<
  CloudOrganizationListing['organization'],
  'id' | 'name' | 'personal'
>

/**
 * The sidebar's entries in order (SF6): the smart folders where listed (Favorites, Documents,
 * Resources), then with the cloud the Locations (this browser, then each organization, the personal
 * one first), then Trash.
 */
export function librarySidebar({
  lists,
  cloud,
  organizations,
  localLabel,
}: {
  lists: LibraryLists
  /** The cloud is on here (`Platform.cloudDocuments`); off: no Locations. */
  cloud: boolean
  organizations: readonly LibraryOrganization[]
  localLabel: string
}): LibrarySidebarEntry[] {
  const entry = (folder: SmartFolder): LibrarySidebarEntry => ({
    place: folder.id,
    label: folder.label,
    group: folder.group,
  })
  const listed = SMART_FOLDERS.filter((folder) => folderListed(folder, lists))
  const locations: LibrarySidebarEntry[] = cloud
    ? [
        { place: 'local', label: localLabel, group: 'locations' },
        // Personal first, the rest in the order listed (by name from the server).
        ...[...organizations]
          .sort((a, b) => Number(b.personal) - Number(a.personal))
          .map(
            (organization): LibrarySidebarEntry => ({
              place: orgPlace(organization.id),
              label: organization.name,
              group: 'locations',
            }),
          ),
      ]
    : []
  return [
    ...listed.filter((folder) => folder.group !== 'trash').map(entry),
    ...locations,
    ...listed.filter((folder) => folder.group === 'trash').map(entry),
  ]
}

/** `place` when the sidebar lists it, else the first of `fallbacks` it lists, else Recents. */
export function availablePlace(
  place: LibraryPlace,
  sidebar: readonly LibrarySidebarEntry[],
  ...fallbacks: LibraryPlace[]
): LibraryPlace {
  for (const candidate of [place, ...fallbacks])
    if (sidebar.some((entry) => entry.place === candidate)) return candidate
  return 'recents'
}

/** "This Mac" in the desktop app on a Mac, "This computer" in it elsewhere, else "This browser". */
export function localPlaceLabel(desktop: boolean, userAgent = ''): string {
  if (!desktop) return 'This browser'
  return /Mac/i.test(userAgent) ? 'This Mac' : 'This computer'
}

/** A row of a smart view: a document of this browser or of an organization. */
export type LibraryItem =
  | { source: 'local'; entry: LibraryEntry; modified: string | null }
  | {
      source: 'cloud'
      listing: CloudOrganizationListing
      document: CloudDocument
      modified: string
    }

/** The row key of a smart view item (the local id, or the cloud document's). */
export const libraryItemKey = (item: LibraryItem): string =>
  item.source === 'local' ? item.entry.id : `cloud:${item.document.id}`

const nameMatches = (name: string, query: string) =>
  name.toLowerCase().includes(query.trim().toLowerCase())

const itemName = (item: LibraryItem) => (item.source === 'local' ? item.entry : item.document).name

/** Newest first; documents without a modified time (designs saved here) after, in list order. */
const newestFirst = (a: LibraryItem, b: LibraryItem) => {
  if (a.modified === b.modified) return 0
  if (a.modified === null) return 1
  if (b.modified === null) return -1
  return a.modified < b.modified ? 1 : -1
}

/** By bid date, soonest first; estimates with no bid date after, by name (CQ13). */
const bidDateFirst = (a: LibraryItem, b: LibraryItem) => {
  const x = bidOf(a)?.bidDate
  const y = bidOf(b)?.bidDate
  if (x && y && x !== y) return x < y ? -1 : 1
  if (!x !== !y) return x ? -1 : 1
  return itemName(a).localeCompare(itemName(b))
}

const ITEM_ORDERS: Readonly<
  Record<Exclude<SmartFolder['order'], 'opened'>, (a: LibraryItem, b: LibraryItem) => number>
> = {
  newest: newestFirst,
  'bid-date': bidDateFirst,
  name: (a, b) => itemName(a).localeCompare(itemName(b)),
}

/** What a rule asks of a document, of either source. */
function matchesRule(
  rule: SmartFolderRule,
  document: {
    kind: DocumentKind
    trashed: boolean
    archived: boolean
    revision: boolean
    homeless: boolean
    family: boolean
    template: boolean
  },
): boolean {
  if (document.trashed !== !!rule.trashed) return false
  if (rule.kinds && !rule.kinds.includes(document.kind)) return false
  if (rule.family !== undefined && document.family !== rule.family) return false
  if (rule.template !== undefined && document.template !== rule.template) return false
  if (rule.archived !== undefined && document.archived !== rule.archived) return false
  if (rule.homeless && !document.homeless) return false
  return !document.revision || !!rule.revisions
}

/** What a list needs to answer for a smart folder. */
interface SmartFolderLibrary {
  /** Each document's home project (`projectHomes`); only a `homeless` rule reads it. */
  homes?: ReadonlyMap<string, string>
  lists: LibraryLists
  /**
   * The estimates a saved revision is reached from (`liveEstimateIds`) when the list is narrower
   * than the library, as a workspace's is. Absent: those of the list itself.
   */
  liveEstimates?: ReadonlySet<string>
}

const NO_HOMES: ReadonlyMap<string, string> = new Map()

/**
 * The ids of the estimates outside Trash: library ids (a working copy's is its body's own id, what
 * a revision's `documentId` names) and cloud ids.
 */
export function liveEstimateIds(
  entries: readonly LibraryEntry[],
  organizations: readonly Pick<CloudOrganizationListing, 'documents'>[] = [],
): ReadonlySet<string> {
  const ids = new Set<string>()
  for (const entry of entries)
    if (entry.kind === 'estimate' && !entry.trashed) {
      ids.add(entry.id)
      if (entry.cloud) ids.add(entry.cloud.documentId)
    }
  for (const { documents } of organizations)
    for (const document of documents)
      if (document.kind === 'estimate' && document.trashedAt === null) ids.add(document.id)
  return ids
}

/**
 * Whether a saved revision is left out of the library's lists: only while its estimate exists
 * outside Trash, whose Revisions section reaches it. Otherwise (the estimate deleted or in Trash, or
 * the revision imported alone from a `.auxx`) that section is out of reach, so it lists as an estimate.
 */
export const isHiddenRevision = (
  revisionOf: Pick<EstimateRevisionOf, 'documentId'> | undefined,
  liveEstimates: ReadonlySet<string>,
): boolean => !!revisionOf && liveEstimates.has(revisionOf.documentId)

/** Whether a library entry is a family document (FL35). */
export const isFamilyEntry = (entry: Pick<LibraryEntry, 'kind' | 'role'>): boolean =>
  entry.kind === 'design' && entry.role === 'family'

/** Whether a library entry is a design template. */
export const isTemplateEntry = (entry: Pick<LibraryEntry, 'kind' | 'role'>): boolean =>
  entry.kind === 'design' && entry.role === 'template'

/**
 * Whether a cloud document is a design template (DTM10): what its listing says (`designRole`), or,
 * before the server says it, what its working copy here says.
 */
export const isTemplateCloudDocument = (
  document: Pick<CloudDocument, 'kind'> & { designRole?: string | null },
  copy?: Pick<LibraryEntry, 'kind' | 'role'>,
): boolean =>
  document.kind === 'design' &&
  (document.designRole === 'template' || (!!copy && isTemplateEntry(copy)))

/**
 * Whether a cloud document is a family document (FL35): what its listing says (`designRole`), or,
 * before the server says it, what its working copy here says.
 */
export const isFamilyCloudDocument = (
  document: Pick<CloudDocument, 'kind' | 'designRole'>,
  copy?: Pick<LibraryEntry, 'kind' | 'role'>,
): boolean =>
  document.kind === 'design' &&
  (document.designRole === 'family' || (!!copy && isFamilyEntry(copy)))

const entryInFolder = (
  { rule }: SmartFolder,
  entry: LibraryEntry,
  { homes = NO_HOMES, lists }: SmartFolderLibrary,
  liveEstimates: ReadonlySet<string>,
) =>
  listsKind(entry.kind, lists) &&
  matchesRule(rule, {
    kind: entry.kind,
    trashed: entry.trashed,
    archived: !!entry.archived,
    revision: isHiddenRevision(entry.revisionOf, liveEstimates),
    homeless: !homes.has(entry.id),
    family: isFamilyEntry(entry),
    template: isTemplateEntry(entry),
  })

/**
 * The projects a cloud document of `listing` can be at home in (SF11): those listed to this person,
 * outside Trash. A home anywhere else counts as none, so nothing disappears.
 */
const liveProjectIds = (listing: Pick<CloudOrganizationListing, 'documents'>): Set<string> =>
  new Set(
    listing.documents.flatMap((document) =>
      document.kind === 'project' && document.trashedAt === null ? [document.id] : [],
    ),
  )

/**
 * This browser's documents in `folder`, in the library's order: what a kind view shows without the
 * cloud, with its folders (SF14), and what Unfiled and Trash show. A cloud document's working copy
 * is not a local document.
 */
export function smartFolderEntries(
  folder: SmartFolder,
  entries: readonly LibraryEntry[],
  library: SmartFolderLibrary,
): LibraryEntry[] {
  const liveEstimates = library.liveEstimates ?? liveEstimateIds(entries)
  return entries.filter(
    (entry) => !entry.cloud && entryInFolder(folder, entry, library, liveEstimates),
  )
}

/**
 * What smart folder `folder` lists in `scope` (SF7, L3), flat: every location (`all`), this browser
 * (`local`) or one organization, each in the folder's order. Recents goes by `recents` (library
 * ids, newest first), a cloud working copy as its organization's row. A search keeps the names that
 * match. A cloud document's working copy is not a local row; what it says of its document (archived,
 * a saved revision) counts for the cloud row. A cloud document's home is what the listing says
 * (`homeProjectId`, SF11), a project in Trash or not listed counting as none.
 */
export function smartFolderItems(
  folder: SmartFolder,
  scope: 'all' | 'local' | `org:${string}`,
  {
    entries,
    organizations,
    recents,
    homes,
    lists,
    query,
    liveEstimates = liveEstimateIds(entries, organizations),
  }: SmartFolderLibrary & {
    entries: readonly LibraryEntry[]
    organizations: readonly CloudOrganizationListing[]
    /** The library ids opened last, newest first (`rememberedRecentDocuments`). */
    recents: readonly string[]
    query: string
  },
): LibraryItem[] {
  const library = { homes, lists, liveEstimates }
  const inScope = (organizationId: string | null) =>
    scope === 'all' || scope === (organizationId === null ? 'local' : orgPlace(organizationId))
  const copies = new Map(
    entries.flatMap((entry): [string, LibraryEntry][] =>
      entry.cloud ? [[`${entry.cloud.orgId}/${entry.cloud.documentId}`, entry]] : [],
    ),
  )
  const projectIds = new Map<string, Set<string>>()
  const liveProjectsOf = (listing: CloudOrganizationListing) => {
    const id = listing.organization.id
    const known = projectIds.get(id) ?? liveProjectIds(listing)
    projectIds.set(id, known)
    return known
  }
  const cloudInFolder = (listing: CloudOrganizationListing, document: CloudDocument) => {
    const copy = copies.get(`${listing.organization.id}/${document.id}`)
    const { homeProjectId } = document
    return (
      listsKind(document.kind, lists) &&
      matchesRule(folder.rule, {
        kind: document.kind,
        trashed: document.trashedAt !== null,
        // A cloud project is archived when its working copy here is.
        archived: !!copy?.archived,
        revision: isHiddenRevision(copy?.revisionOf, liveEstimates),
        homeless: !homeProjectId || !liveProjectsOf(listing).has(homeProjectId),
        family: isFamilyCloudDocument(document, copy),
        template: isTemplateCloudDocument(document, copy),
      }) &&
      nameMatches(document.name, query)
    )
  }
  const cloudItem = (listing: CloudOrganizationListing, document: CloudDocument): LibraryItem => ({
    source: 'cloud',
    listing,
    document,
    modified: document.updatedAt,
  })
  if (folder.order === 'opened') {
    const byId = new Map(entries.map((entry) => [entry.id, entry]))
    const seen = new Set<string>()
    return recents.flatMap((id): LibraryItem[] => {
      const entry = byId.get(id)
      if (!entry || seen.has(id)) return []
      seen.add(id)
      if (!entry.cloud)
        return inScope(null) &&
          entryInFolder(folder, entry, library, liveEstimates) &&
          nameMatches(entry.name, query)
          ? [{ source: 'local', entry, modified: entry.modifiedAt }]
          : []
      const { orgId, documentId } = entry.cloud
      const listing = organizations.find((o) => o.organization.id === orgId)
      const document = listing?.documents.find((d) => d.id === documentId)
      // Signed out, or no longer in the organization: not listed.
      return listing && document && inScope(orgId) && cloudInFolder(listing, document)
        ? [cloudItem(listing, document)]
        : []
    })
  }
  const local = inScope(null)
    ? smartFolderEntries(folder, entries, library)
        .filter((entry) => nameMatches(entry.name, query))
        .map((entry): LibraryItem => ({ source: 'local', entry, modified: entry.modifiedAt }))
    : []
  const cloud = organizations.flatMap((listing) =>
    inScope(listing.organization.id)
      ? listing.documents
          .filter((document) => cloudInFolder(listing, document))
          .map((document) => cloudItem(listing, document))
      : [],
  )
  return [...local, ...cloud].sort(ITEM_ORDERS[folder.order])
}

/** What a location's search lists (SF9): its documents of every kind, flat, newest first. */
export const LOCATION_SEARCH: SmartFolder = {
  id: 'recents',
  label: '',
  group: 'favorites',
  rule: {},
  order: 'newest',
  date: 'modified',
  columns: 'plain',
  inLocations: false,
  empty: NO_MATCHING_DOCUMENTS,
  noMatch: NO_MATCHING_DOCUMENTS,
}

/** A smart folder row at a location's top level, with what it lists there (SF9). */
export interface LocationSmartFolder {
  folder: SmartFolder
  count: number
}

/**
 * A location's smart folder rows (SF9), in the table's order: those it lists as rows and has
 * something in. The counts come from what is already listed; they add no read.
 */
export function locationSmartFolders(
  scope: LibraryLocationPlace,
  {
    entries,
    organizations,
    homes,
    lists,
    liveEstimates,
  }: SmartFolderLibrary & {
    entries: readonly LibraryEntry[]
    organizations: readonly CloudOrganizationListing[]
  },
): LocationSmartFolder[] {
  return SMART_FOLDERS.filter(
    (folder) => folder.inLocations && folderListed(folder, lists),
  ).flatMap((folder) => {
    const count = smartFolderItems(folder, scope, {
      entries,
      organizations,
      recents: [],
      homes,
      lists,
      query: '',
      ...(liveEstimates && { liveEstimates }),
    }).length
    return count ? [{ folder, count }] : []
  })
}

/**
 * The documents a location of this browser holds in its real folders (not trashed, no cloud copies,
 * no saved revision its estimate reaches: `isHiddenRevision`).
 */
export function localPlaceEntries(
  entries: readonly LibraryEntry[],
  lists: LibraryLists,
  liveEstimates: ReadonlySet<string> = liveEstimateIds(entries),
): LibraryEntry[] {
  return entries.filter(
    (entry) =>
      !entry.cloud &&
      !entry.trashed &&
      !isHiddenRevision(entry.revisionOf, liveEstimates) &&
      listsKind(entry.kind, lists),
  )
}

/**
 * `listing` without the saved revisions its documents' working copies here name, where their
 * estimates reach them, as every smart folder leaves them out: what a location's real folders list.
 */
export function listingWithoutRevisions(
  listing: CloudOrganizationListing,
  entries: readonly LibraryEntry[],
  liveEstimates: ReadonlySet<string> = liveEstimateIds(entries, [listing]),
): CloudOrganizationListing {
  const revisions = new Set(
    entries.flatMap((entry) =>
      entry.cloud?.orgId === listing.organization.id &&
      isHiddenRevision(entry.revisionOf, liveEstimates)
        ? [entry.cloud.documentId]
        : [],
    ),
  )
  return revisions.size
    ? { ...listing, documents: listing.documents.filter((d) => !revisions.has(d.id)) }
    : listing
}

/** The documents listed inside folder `folderId` (entered with a double-click), by name search. */
export function folderContents<T extends { name: string }>(
  documents: readonly T[],
  inFolder: (document: T) => boolean,
  query: string,
): T[] {
  return documents.filter((document) => inFolder(document) && nameMatches(document.name, query))
}

/** A location's documents inside a cloud folder (not trashed, of the listed kinds). */
export function cloudFolderContents(
  listing: Pick<CloudOrganizationListing, 'documents'>,
  folderId: string,
  query: string,
  lists: LibraryLists,
): CloudDocument[] {
  return folderContents(
    listing.documents.filter((d) => d.trashedAt === null && listsKind(d.kind, lists)),
    (d) => d.folderId === folderId,
    query,
  )
}

// Projects first -----------------------------------------------------------

/** What the library dialog reads of a project: its members' ids, roles and folders. */
export interface LibraryProjectSummary {
  id: string
  name: string
  archived: boolean
  members: readonly { documentId: string; role?: ProjectMemberRole; folderId?: string }[]
  folders: readonly LibraryFolder[]
  /** The cost books the project names (P5). */
  costBookIds?: readonly string[]
}

/** Each document's home project id (P1): the project listing it without `role: 'reference'`. */
export function projectHomes(projects: readonly LibraryProjectSummary[]): Map<string, string> {
  const homes = new Map<string, string>()
  for (const project of projects)
    for (const member of project.members)
      if (member.role !== 'reference' && !homes.has(member.documentId))
        homes.set(member.documentId, project.id)
  return homes
}

/**
 * The library folders that live in a project (P8, least code: derived, not saved): a folder whose
 * documents outside Trash are all at home in one project is that project's; an empty folder, or
 * one mixing homes or holding a document with none, stays in Unfiled.
 */
export function folderProjects(
  entries: readonly LibraryEntry[],
  homes: ReadonlyMap<string, string>,
): Map<string, string> {
  const seen = new Map<string, string | null>()
  for (const entry of entries) {
    if (entry.folderId === undefined || entry.trashed || entry.cloud) continue
    const home = homes.get(entry.id) ?? null
    const before = seen.get(entry.folderId)
    seen.set(entry.folderId, before === undefined || before === home ? home : null)
  }
  const owned = new Map<string, string>()
  for (const [folderId, home] of seen) if (home) owned.set(folderId, home)
  return owned
}

const KIND_GROUPS: readonly { kinds: readonly DocumentKind[]; label: string }[] = [
  { kinds: ['pdf'], label: 'Drawings' },
  { kinds: ['design'], label: 'Models' },
  { kinds: ['estimate'], label: 'Estimates' },
  { kinds: ['board'], label: 'Boards' },
]

/** A document listed in a project: its entry, and whether the project only references it. */
export interface ProjectRow {
  entry: LibraryEntry
  reference: boolean
}

/**
 * A project's documents as the library lists it (P8): grouped by kind (Drawings, Models,
 * Estimates, Boards), each group's documents by the project's folders (in their order, then the
 * documents at the project's top). Members the library does not hold (missing, in Trash) and split
 * sources (VS6) are left out; issue PDFs (VS16) are listed, in their folder (Issues); a search keeps the names that match, or every document of a matching folder.
 */
export function projectContents(
  project: LibraryProjectSummary,
  entries: readonly LibraryEntry[],
  query: string,
): { label: string; folders: { folder: LibraryFolder | null; rows: ProjectRow[] }[] }[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  const known = new Set(project.folders.map((folder) => folder.id))
  const rows = project.members.flatMap((member) => {
    const entry = byId.get(member.documentId)
    if (!entry || entry.trashed || member.role === 'source') return []
    const folderId =
      member.folderId !== undefined && known.has(member.folderId) ? member.folderId : null
    return [{ entry, reference: member.role === 'reference', folderId }]
  })
  return KIND_GROUPS.flatMap(({ kinds, label }) => {
    const ofKind = rows.filter((row) => kinds.includes(row.entry.kind))
    const folders = [...project.folders, null].flatMap((folder) => {
      const inside = ofKind.filter((row) => row.folderId === (folder?.id ?? null))
      const shown =
        folder && nameMatches(folder.name, query)
          ? inside
          : inside.filter((row) => nameMatches(row.entry.name, query))
      return shown.length
        ? [{ folder, rows: shown.map(({ entry, reference }) => ({ entry, reference })) }]
        : []
    })
    return folders.length ? [{ label, folders }] : []
  })
}

// Navigation ------------------------------------------------------------------------------------

/**
 * Where the main area is: a sidebar place and, in a location, the smart folder (SF8) or the folder
 * entered (each or null). `Personal › Cost books` is a location with `smart: 'cost-books'`; a project
 * entered from a location's Projects has both (`folderId: 'project:<id>'`).
 */
export interface LibraryLocation {
  place: LibraryPlace
  folderId: string | null
  smart: LibrarySmartView | null
}

/** A sidebar place itself, with nothing entered. */
export const placeLocation = (place: LibraryPlace): LibraryLocation => ({
  place,
  folderId: null,
  smart: null,
})

/** The breadcrumb's history: the locations visited and the shown one (back and forward). */
export interface LibraryNav {
  history: readonly LibraryLocation[]
  index: number
}

export const startNav = (place: LibraryPlace): LibraryNav => ({
  history: [placeLocation(place)],
  index: 0,
})

export const currentLocation = (nav: LibraryNav): LibraryLocation =>
  nav.history[nav.index] ?? placeLocation('recents')

/** Goes to `to`, dropping the forward history; the same location changes nothing. */
export function navigate(nav: LibraryNav, to: LibraryLocation): LibraryNav {
  const here = currentLocation(nav)
  if (here.place === to.place && here.folderId === to.folderId && here.smart === to.smart)
    return nav
  const history = [...nav.history.slice(0, nav.index + 1), to]
  return { history, index: history.length - 1 }
}

export const canGoBack = (nav: LibraryNav): boolean => nav.index > 0
export const canGoForward = (nav: LibraryNav): boolean => nav.index < nav.history.length - 1
export const goBack = (nav: LibraryNav): LibraryNav =>
  canGoBack(nav) ? { ...nav, index: nav.index - 1 } : nav
export const goForward = (nav: LibraryNav): LibraryNav =>
  canGoForward(nav) ? { ...nav, index: nav.index + 1 } : nav

/** One crumb of the breadcrumb bar: its words and where a click goes. */
export interface LibraryCrumb {
  label: string
  location: LibraryLocation
}

/**
 * The crumbs of `location` (L4, SF8): the place, the smart folder inside a location, then the folder
 * entered. A folder that is gone (deleted elsewhere) leaves the crumbs before it; smart views and
 * Trash have no folders.
 */
export function libraryCrumbs(
  location: LibraryLocation,
  placeLabel: (place: LibraryPlace) => string,
  folders: readonly (LibraryFolder | CloudFolder)[],
): LibraryCrumb[] {
  const crumbs: LibraryCrumb[] = [
    { label: placeLabel(location.place), location: placeLocation(location.place) },
  ]
  const smart = location.smart && smartFolderOf(location.smart)
  if (location.smart && smart)
    crumbs.push({
      label: smart.label,
      location: { ...placeLocation(location.place), smart: location.smart },
    })
  const folder =
    location.folderId === null ? undefined : folders.find((f) => f.id === location.folderId)
  if (folder) crumbs.push({ label: folder.name, location })
  return crumbs
}

// Bids (CQ13) ------------------------------------------------------------------------------------

export const BID_STATUS_LABELS = {
  pending: 'Pending',
  won: 'Won',
  lost: 'Lost',
  noBid: 'No bid',
} as const

/** A Bids view row's summary: a local entry's header, a cloud estimate's document (`ES-X`). */
export const bidOf = (item: LibraryItem): EstimateBidSummary | undefined =>
  item.source === 'local' ? item.entry.bid : item.document.bid

// Cost books ---------------------------------------------------------------------

/** One row of the Cost books table. */
export interface CostBookRow {
  item: LibraryItem
  /** Its trade and counts; absent on a book not saved since `LSF-3`. */
  summary?: CostBookSummary
  /** The estimates and projects naming the book: the sum of the two lists below. */
  usedBy: number
  /** The estimates that name the book, outside Trash, revisions their estimates reach not counted. */
  usedByEstimates: readonly string[]
  /** The projects this library lists that name the book; a project with no copy here is not known. */
  usedByProjects: readonly string[]
}

/** The rows of one trade; `trade` null is "No trade". */
export interface CostBookGroup {
  trade: string | null
  rows: CostBookRow[]
}

/**
 * The Cost books table (SF12): `items`, a cost book folder's rows in their order, by trade, the
 * trades by name (one trade whatever its case, spelled as its first book does) and books without one
 * last. Used by counts every estimate of `entries` and `organizations`, in any location: an
 * estimate's `books` name a book by its library id, its cloud id or its body's own id (a working
 * copy's library id is that body id), and a cloud estimate and its working copy count once. A cloud
 * book not pushed since `LSF-3` takes the summary its working copy here has.
 */
export function costBookGroups(
  items: readonly LibraryItem[],
  {
    entries,
    organizations,
    projects = [],
  }: {
    entries: readonly LibraryEntry[]
    organizations: readonly CloudOrganizationListing[]
    projects?: readonly LibraryProjectSummary[]
  },
): CostBookGroup[] {
  const copies = new Map(
    entries.flatMap((entry): [string, LibraryEntry][] =>
      entry.cloud ? [[`${entry.cloud.orgId}/${entry.cloud.documentId}`, entry]] : [],
    ),
  )
  const liveEstimates = liveEstimateIds(entries, organizations)
  // Which estimates name each book id; an estimate's key is its cloud document's where it has one.
  const namedBy = new Map<string, Set<string>>()
  const name = (ids: readonly string[] | undefined, estimate: string) => {
    for (const id of ids ?? []) {
      const known = namedBy.get(id) ?? new Set<string>()
      known.add(estimate)
      namedBy.set(id, known)
    }
  }
  for (const entry of entries)
    if (
      entry.kind === 'estimate' &&
      !entry.trashed &&
      !isHiddenRevision(entry.revisionOf, liveEstimates)
    )
      name(entry.bookIds, entry.cloud ? `${entry.cloud.orgId}/${entry.cloud.documentId}` : entry.id)
  for (const { organization, documents } of organizations)
    for (const document of documents) {
      if (document.kind !== 'estimate' || document.trashedAt !== null) continue
      const key = `${organization.id}/${document.id}`
      if (!isHiddenRevision(copies.get(key)?.revisionOf, liveEstimates)) name(document.bookIds, key)
    }
  const usedBy = (ids: readonly (string | undefined)[]) => {
    const estimates = new Set<string>()
    for (const id of ids)
      for (const estimate of (id && namedBy.get(id)) || []) estimates.add(estimate)
    const known = new Set(ids)
    const naming = projects.filter((project) => project.costBookIds?.some((id) => known.has(id)))
    return {
      usedBy: estimates.size + naming.length,
      usedByEstimates: [...estimates],
      usedByProjects: naming.map((project) => project.id),
    }
  }
  const rows = items.map((item): CostBookRow => {
    if (item.source === 'local') {
      const { entry } = item
      return {
        item,
        ...(entry.bookSummary && { summary: entry.bookSummary }),
        ...usedBy([entry.id, entry.cloud?.documentId]),
      }
    }
    const { document, listing } = item
    const copy = copies.get(`${listing.organization.id}/${document.id}`)
    const summary = document.bookSummary ?? copy?.bookSummary
    return {
      item,
      ...(summary && { summary }),
      ...usedBy([document.id, document.bookSummary?.documentId, copy?.id]),
    }
  })
  const groups = new Map<string, CostBookGroup>()
  for (const row of rows) {
    const trade = row.summary?.trade?.trim() || null
    const key = trade?.toLowerCase() ?? ''
    const group = groups.get(key) ?? { trade, rows: [] }
    group.rows.push(row)
    groups.set(key, group)
  }
  return [...groups.values()].sort((a, b) =>
    a.trade === null ? 1 : b.trade === null ? -1 : a.trade.localeCompare(b.trade),
  )
}

/**
 * What moving `rows` to Trash puts at risk, for its confirmation; null when nothing is known to use
 * them. An estimate or project naming two of the books counts once. Condition pricing is not
 * counted: it is in each PDF's body, which the library does not read.
 */
export function costBookTrashWarning(rows: readonly CostBookRow[]): string | null {
  const estimates = new Set(rows.flatMap((row) => row.usedByEstimates)).size
  const projects = new Set(rows.flatMap((row) => row.usedByProjects)).size
  if (!estimates && !projects) return null
  const users = [
    estimates && `${estimates} ${estimates === 1 ? 'estimate' : 'estimates'}`,
    projects && `${projects} ${projects === 1 ? 'project' : 'projects'}`,
  ]
    .filter(Boolean)
    .join(' and ')
  return rows.length === 1
    ? `Used by ${users}. While it is in Trash they can't use this book, and prices that rely on it may change.`
    : `These cost books are used by ${users}. While they are in Trash they can't be used, and prices that rely on them may change.`
}

// New ----------------------------------------------------------------------------

/** What the New menu's order reads of a row: its kind, and `family` for New › 3D family (FL37). */
export interface NewMenuRow {
  kind: DocumentKind
  role?: 'family'
}

/**
 * Whether New menu row `row` makes what `folder` lists (its kinds, and its family rule: Design
 * Families takes 3D family, not Design; Designs the reverse): the rows an empty place offers.
 */
export function newRowInFolder(row: NewMenuRow, folder: SmartFolder): boolean {
  const { kinds, family, template } = folder.rule
  if (!kinds?.includes(row.kind)) return false
  // A template is made from a design (Save as template) or New design's Create › Template (DTM14).
  if (template) return false
  return family === undefined || (row.role === 'family') === family
}

/**
 * The New menu's rows with those of `folder`'s kinds first (SF13), in the order of its rule, the
 * others as they were. A folder with no kinds of its own keeps the order, and so does one that holds
 * what has no home (Unfiled): it is no one kind's.
 */
export function newMenuOrder<T extends NewMenuRow>(
  rows: readonly T[],
  folder: SmartFolder | null,
): T[] {
  const kinds = folder && !folder.rule.homeless ? (folder.rule.kinds ?? []) : []
  const rank = (row: T) => {
    const at = folder && newRowInFolder(row, folder) ? kinds.indexOf(row.kind) : -1
    return at < 0 ? kinds.length : at
  }
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => rank(a.row) - rank(b.row) || a.index - b.index)
    .map(({ row }) => row)
}
