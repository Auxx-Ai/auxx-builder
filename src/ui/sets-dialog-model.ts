/**
 * The Sets dialog's model: pure. The sidebar lists every set once, grouped by its library folder
 * (folders by name, then the sets in no folder), sets by name, with Archived pinned to the bottom,
 * collapsed unless a search hits it. The search matches set names across folders, archived sets
 * included. The dialog opens on the set asked for, else the shown set, else the first set holding
 * the open document, else the first set listed. **+ New set** names its set "New set", numbered
 * past the names taken, and **New folder** its library folder "New folder" the same way; a folder
 * made in the dialog is listed while it is empty, until the dialog closes.
 *
 * The pane lists the chosen set's members in their set folders and set order (`setMemberGroups`,
 * the Set panel's order), each with its library name, kind, discipline and phase. A folder is a
 * row of the table too (its checkbox checks its members); members dragged in the table land
 * before or after a member, or into a folder (`setsDialogMemberDrop`), and so do files dropped on
 * the pane (`setsDialogAddMembers`).
 *
 * Sheets are not members: intake keeps a received PDF as a hidden source and its sheets in the
 * register. So the pane opens with the register's figures (`setsDialogRegister`: drawings by
 * discipline, spec sections, issues), and the sidebar counts sheets where a project has them
 * (`setsDialogItemCount`).
 */
import type { DrawingPhase } from '../guides/phase'
import type { LibraryFolder } from '../persistence/library-entry'
import type { SetDiscipline } from '../persistence/set-disciplines'
import type {
  ProjectDocument,
  ProjectFolder,
  ProjectMember,
  ProjectMemberKind,
} from '../persistence/project-document'
import { visibleMembers } from '../persistence/project-document'
import { currentRevision } from '../persistence/project-register'
import { moveSetMembers, setMemberGroups, setMembersFolder } from '../persistence/set-edits'
import { addSetMembers } from '../persistence/set-members'
import type { ProjectSheetsFilter } from '../shell/project-sheets-route'
import { compareNatural } from '../units/collation'
import { projectSheetCount, type ProjectSheetGroup, projectSheetGroups } from './project-workspace'

/** A set as the sidebar lists it. */
export interface SetsDialogSet {
  id: string
  name: string
  /** Its library folder; absent: none. */
  folderId?: string
  archived: boolean
  /** What the sidebar counts (`setsDialogItemCount`); null while the set is read. */
  itemCount: number | null
  /** It lists the open document (the row's dot). */
  holdsDocument: boolean
  /**
   * Where it lives: on this device, or the workspace's id; absent without a cloud (every filter but
   * All leaves it out then).
   */
  location?: { place: 'device' } | { place: 'workspace'; workspaceId: string }
}

/**
 * The sidebar's location filter (L5): every project, those on this device, or those of one
 * workspace (`workspace:<id>`).
 */
export type SetsLocationFilter = 'all' | 'device' | `workspace:${string}`

/** A choice of the location filter: its value and words. */
export interface SetsLocationFilterOption {
  value: SetsLocationFilter
  label: string
}

/**
 * The location filter's choices (L5): All, This device and each workspace in `workspaces`' order;
 * none without a cloud (`workspaces` null: the filter is not shown).
 */
export function setsLocationFilterOptions(
  workspaces: readonly { id: string; name: string }[] | null,
): SetsLocationFilterOption[] {
  if (!workspaces) return []
  return [
    { value: 'all', label: 'All' },
    { value: 'device', label: 'This device' },
    ...workspaces.map((workspace) => ({
      value: `workspace:${workspace.id}` as const,
      label: workspace.name,
    })),
  ]
}

/** Whether `set` passes location filter `filter` (All: every set). */
export function setsLocationMatches(set: SetsDialogSet, filter: SetsLocationFilter): boolean {
  if (filter === 'all') return true
  if (!set.location) return false
  if (filter === 'device') return set.location.place === 'device'
  return set.location.place === 'workspace' && `workspace:${set.location.workspaceId}` === filter
}

/** `filter`, or All when it is not among `options` (a workspace left, the cloud gone). */
export function setsLocationFilterIn(
  filter: SetsLocationFilter,
  options: readonly SetsLocationFilterOption[],
): SetsLocationFilter {
  return options.some((option) => option.value === filter) ? filter : 'all'
}

/** The sidebar's group ids that are not a library folder. */
export const SETS_NO_FOLDER_GROUP = 'sets:no-folder'
export const SETS_ARCHIVED_GROUP = 'sets:archived'

/** A group of the sidebar: a library folder, the sets in no folder, or Archived. */
export interface SetsSidebarGroup {
  id: string
  /** The heading: the folder's name, "No folder" (only beside folders), "Archived"; none: none. */
  label?: string
  /** Archived: pinned to the bottom. */
  archived: boolean
  /** The group's sets (those matching the search), by name. */
  sets: SetsDialogSet[]
  /** The sets it lists (Archived: its count while collapsed). */
  count: number
  /** Whether its sets are shown (a folder unless closed; Archived when opened or searched). */
  open: boolean
  /** A library folder (not No folder or Archived): renamed and deleted from its heading. */
  folder: boolean
}

const byName = (a: { name: string }, b: { name: string }) => compareNatural(a.name, b.name)

/**
 * The sidebar's groups for `query` (trimmed, case-insensitive; empty: every set). Folders without a
 * matching set are left out; Archived is listed whenever it has a set, its `count` the archived
 * sets that match, and opens while a search hits one of them. `closed` are folder groups the
 * person collapsed; `archivedOpen` whether they opened Archived. `keep` are folders listed even
 * without a set (made in the dialog) unless a search is typed; with `dragging` (sets dragged onto a
 * group) No folder is listed even without a set, as a place to drop them, once a folder is listed.
 */
export function setsSidebarGroups(
  sets: readonly SetsDialogSet[],
  folders: readonly LibraryFolder[],
  options: {
    query?: string
    closed?: ReadonlySet<string>
    archivedOpen?: boolean
    keep?: ReadonlySet<string>
    dragging?: boolean
    /** The location filter (L5); default All. A filter other than All lists no empty folder. */
    location?: SetsLocationFilter
  } = {},
): SetsSidebarGroup[] {
  const text = (options.query ?? '').trim().toLowerCase()
  const location = options.location ?? 'all'
  const matches = (set: SetsDialogSet) =>
    (!text || set.name.toLowerCase().includes(text)) && setsLocationMatches(set, location)
  const live = sets.filter((set) => !set.archived && matches(set))
  const archived = sets.filter((set) => set.archived && matches(set)).sort(byName)
  const known = new Set(folders.map((folder) => folder.id))
  const inFolder = (folderId: string | null) =>
    live
      .filter((set) =>
        folderId === null
          ? set.folderId === undefined || !known.has(set.folderId)
          : set.folderId === folderId,
      )
      .sort(byName)
  const groups: SetsSidebarGroup[] = []
  for (const folder of [...folders].sort(byName)) {
    const list = inFolder(folder.id)
    if (list.length || (!text && location === 'all' && options.keep?.has(folder.id)))
      groups.push({
        id: folder.id,
        label: folder.name,
        archived: false,
        sets: list,
        count: list.length,
        open: !!text || !options.closed?.has(folder.id),
        folder: true,
      })
  }
  const loose = inFolder(null)
  if (loose.length || (options.dragging && groups.length > 0))
    groups.push({
      id: SETS_NO_FOLDER_GROUP,
      ...(groups.length > 0 && { label: 'No folder' }),
      archived: false,
      sets: loose,
      count: loose.length,
      open: !!text || !options.closed?.has(SETS_NO_FOLDER_GROUP),
      folder: false,
    })
  if (archived.length)
    groups.push({
      id: SETS_ARCHIVED_GROUP,
      label: 'Archived',
      archived: true,
      sets: archived,
      count: archived.length,
      open: !!text || !!options.archivedOpen,
      folder: false,
    })
  return groups
}

/** Every set in the sidebar's order (Archived last), whatever is collapsed; no search. */
function setsInListOrder(
  sets: readonly SetsDialogSet[],
  folders: readonly LibraryFolder[],
): SetsDialogSet[] {
  return setsSidebarGroups(sets, folders).flatMap((group) => group.sets)
}

/**
 * The set the dialog opens on: `initialSetId`, else the shown set, else the first set (in list
 * order, archived last) holding the open document, else the first set listed; null without sets.
 */
export function initialSetsDialogSet(
  sets: readonly SetsDialogSet[],
  folders: readonly LibraryFolder[],
  options: { initialSetId?: string | null; shownSetId?: string | null } = {},
): string | null {
  const ids = new Set(sets.map((set) => set.id))
  if (options.initialSetId && ids.has(options.initialSetId)) return options.initialSetId
  if (options.shownSetId && ids.has(options.shownSetId)) return options.shownSetId
  const ordered = setsInListOrder(sets, folders)
  return (ordered.find((set) => set.holdsDocument) ?? ordered[0])?.id ?? null
}

/** `base` ("New set", "New folder"), or "New set 2", 3… past the names in `taken` (any case). */
export function newSetName(taken: Iterable<string>, base = 'New project'): string {
  const names = new Set([...taken].map((name) => name.trim().toLowerCase()))
  if (!names.has(base.toLowerCase())) return base
  for (let number = 2; ; number++) {
    const name = `${base} ${number}`
    if (!names.has(name.toLowerCase())) return name
  }
}

/** A member as the pane lists it. */
export interface SetsDialogMemberRow {
  documentId: string
  /** The library's name of the document, else the member's file name. */
  name: string
  kind: ProjectMemberKind
  discipline: SetDiscipline | null
  /** Its own phase; null: the set's. */
  phase: DrawingPhase | null
  /** The library has no such document (moved, deleted, or not opened yet on desktop). */
  missing: boolean
  member: ProjectMember
}

/** One set folder of the pane (null: the top of the set) with its rows. */
export interface SetsDialogMemberGroup {
  folder: ProjectFolder | null
  rows: SetsDialogMemberRow[]
}

/**
 * The pane's groups of set `set`: the top of the set, then each set folder, members in set order;
 * with `query` (Filter files), only the members whose name matches, and folders without a match
 * left out (the top group stays, maybe empty). `names` are the library's names by document id.
 */
export function setsDialogMemberGroups(
  set: ProjectDocument,
  names: ReadonlyMap<string, string>,
  query = '',
): SetsDialogMemberGroup[] {
  const text = query.trim().toLowerCase()
  return setMemberGroups(set)
    .map(({ folder, members }) => ({
      folder,
      rows: members
        .map(
          (member): SetsDialogMemberRow => ({
            documentId: member.documentId,
            name: names.get(member.documentId) ?? member.fileName,
            kind: member.kind ?? 'pdf',
            discipline: member.discipline ?? null,
            phase: member.phase ?? null,
            missing: !names.has(member.documentId),
            member,
          }),
        )
        .filter((row) => !text || row.name.toLowerCase().includes(text)),
    }))
    .filter((group) => group.folder === null || !text || group.rows.length > 0)
}

/** One issue of the register as the pane lists it, in the project's issue order. */
export interface SetsDialogIssueRow {
  id: string
  name: string
  date: string
  phase: DrawingPhase | null
  /** The sheets whose current revision came with it, as `filter` shows them. */
  count: number
  filter: ProjectSheetsFilter
}

/** The register's figures at the top of the pane. */
export interface SetsDialogRegister {
  /** The drawing sheets by discipline (`projectSheetGroups`, as Home's Sheets tile). */
  disciplines: ProjectSheetGroup[]
  drawingCount: number
  specCount: number
  /** The latest issue's phase, else the project's; null: neither has one. */
  phase: DrawingPhase | null
  issues: SetsDialogIssueRow[]
}

/** The figures of `set`'s register; null without sheets, whatever else the project holds. */
export function setsDialogRegister(
  set: Pick<ProjectDocument, 'sheets' | 'issues' | 'phase'>,
): SetsDialogRegister | null {
  const sheets = set.sheets ?? []
  if (!sheets.length) return null
  const disciplines = projectSheetGroups(set)
  const current = new Map<string, number>()
  for (const sheet of sheets) {
    const { issueId } = currentRevision(sheet)
    current.set(issueId, (current.get(issueId) ?? 0) + 1)
  }
  const issues = (set.issues ?? []).map(
    (issue): SetsDialogIssueRow => ({
      id: issue.id,
      name: issue.name,
      date: issue.date,
      phase: issue.phase ?? null,
      count: current.get(issue.id) ?? 0,
      filter: { issueIds: [issue.id] },
    }),
  )
  return {
    disciplines,
    drawingCount: disciplines.reduce((sum, group) => sum + group.count, 0),
    specCount: sheets.filter((sheet) => sheet.kind === 'spec').length,
    phase: issues.at(-1)?.phase ?? set.phase ?? null,
    issues,
  }
}

/** The sidebar's count: the project's sheets, else its visible documents. */
export const setsDialogItemCount = (set: Pick<ProjectDocument, 'members' | 'sheets'>): number =>
  projectSheetCount(set) || visibleMembers(set).length

/** Whether the pane shows the empty state: no sheets, visible members or folders. */
export const setsDialogEmpty = (set: ProjectDocument): boolean =>
  setsDialogItemCount(set) === 0 && !(set.folders ?? []).length

/** The pane's row id of set folder `folderId` (a member's row id is its document id). */
export const setsDialogFolderRowId = (folderId: string) => `folder:${folderId}`

/** The set folder of pane row `id`, or null for a member's row. */
export const setsDialogFolderOfRow = (id: string): string | null =>
  id.startsWith('folder:') ? id.slice('folder:'.length) : null

/** A folder row's checkbox: every row of the folder checked, some, or none (no rows: none). */
export function setsDialogFolderChecked(
  rows: readonly SetsDialogMemberRow[],
  checked: ReadonlySet<string>,
): boolean | 'indeterminate' {
  const count = rows.filter((row) => checked.has(row.documentId)).length
  return count === 0 ? false : count === rows.length ? true : 'indeterminate'
}

/**
 * The set with the members `movingIds` dropped at `target` of the pane's tree drag (rows by id:
 * members by document id, folders by `setsDialogFolderRowId`), in one edit: before or after a
 * member, in that member's folder; into a folder or after its row (the line drawn after its
 * members), at its end; before a folder's row, at the end of the group above it (the top of the
 * set or the folder before). The same set (unchanged) when the drop changes nothing or lands on a moving row.
 */
export function setsDialogMemberDrop(
  set: ProjectDocument,
  movingIds: readonly string[],
  target: { kind: 'before' | 'after' | 'into'; id: string },
): ProjectDocument {
  const moving = new Set(movingIds)
  if (moving.has(target.id)) return set
  const groups = setMemberGroups(set)
  const staying = (group: (typeof groups)[number]) =>
    group.members.filter((member) => !moving.has(member.documentId))
  const endOf = (group: (typeof groups)[number]) => {
    const last = staying(group).at(-1)
    return last ? set.members.indexOf(last) + 1 : set.members.length
  }
  const folderId = setsDialogFolderOfRow(target.id)
  let into: (typeof groups)[number] | undefined
  let index: number
  if (folderId !== null) {
    const at = groups.findIndex((group) => group.folder?.id === folderId)
    if (at < 0) return set
    if (target.kind === 'before') {
      into = groups[at - 1]
      index = into ? endOf(into) : set.members.length
    } else {
      into = groups[at]
      index = endOf(into)
    }
  } else {
    into = groups.find((group) => group.members.some((member) => member.documentId === target.id))
    const member = set.members.findIndex((item) => item.documentId === target.id)
    if (!into || member < 0) return set
    index = target.kind === 'after' ? member + 1 : member
  }
  if (!into) return set
  return moveSetMembers(setMembersFolder(set, movingIds, into.folder?.id ?? null), movingIds, index)
}

/**
 * The set with `members` added (those it does not list yet) in one edit: at the end, or with
 * `target` (files dropped on the pane at a place of the members' tree) where
 * `setsDialogMemberDrop` puts them.
 */
export function setsDialogAddMembers(
  set: ProjectDocument,
  members: readonly ProjectMember[],
  target: { kind: 'before' | 'after' | 'into'; id: string } | null,
): ProjectDocument {
  const known = new Set(set.members.map((member) => member.documentId))
  const added = addSetMembers(set, members)
  const ids = added.members.map((member) => member.documentId).filter((id) => !known.has(id))
  return target && ids.length ? setsDialogMemberDrop(added, ids, target) : added
}
