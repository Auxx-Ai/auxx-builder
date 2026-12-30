/**
 * The documents opened last (File › Open, `src/shell/actions/open-menu.ts`). Desktop: the recent
 * files of the platform (`documentFiles.recentFiles`). Elsewhere the library keeps no order of
 * opening, so the shown documents are remembered per browser, as ids; their names are the
 * library's, and a document in Trash or deleted is left out. A cloud document's working copy is a
 * library document too: opening it from the list first takes the server's latest revision when the
 * working copy is behind (`openRecentEntry`). On desktop such working copies have no file, so the
 * remembered cloud working copies are listed too, before the files and at most half of the rows,
 * and open the same way. The Estimator's estimates and cost books (library documents, never files)
 * are remembered the same way everywhere, so every app's Recent is one list.
 *
 * Recent follows the window's active workspace: the stored list stays one list for every workspace
 * and this device, and the filter is applied on reading (no migration). In Personal the rows are
 * the personal organization's cloud documents and this device's; in a team workspace that
 * workspace's. Desktop recent files are Personal's (WS2): shown in Personal, hidden in a team
 * workspace. Inside a project the list stays the project's members.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AppKind, CloudLink, LibraryEntry } from '../persistence/library-entry'
import type { CloudDocuments } from '../platform/platform'
import { usePlatform } from '../platform/platform-context'
import { RECENT_SLOTS } from '../shell/actions/open-menu'
import {
  type WorkspaceId,
  activeWorkspace,
  entryInWorkspace,
  isPersonalWorkspace,
  useActiveWorkspace,
} from '../shell/active-workspace'
import { libraryEntriesStore, useLibraryEntries } from '../shell/library-store'
import { useShownProject } from '../shell/shown-project'
import { useCloudSignedOut } from './cloud-document'
import { safeLocalStorage } from './lib/safe-storage'
import { usePersonalOrganizationIds } from './workspace-of'
import { toast } from './components/sonner'

export const RECENT_DOCUMENTS_KEY = 'auxx-lift-builder:recent-documents:v1'
/** Kept beyond the shown rows, so documents moved to Trash do not empty the list. */
const KEPT = 12
/** The rows of the welcome screens' recent column (File › Open shows `RECENT_SLOTS`). */
export const WELCOME_RECENT_LIMIT = 8

/**
 * The kinds the recent list holds: the design and PDF apps' documents, and the Estimator's
 * estimates and cost books (one list for every app's Recent, the Estimator's sidebar among them).
 */
export type RecentKind = AppKind | 'estimate' | 'cost-book'
const RECENT_KINDS: readonly RecentKind[] = ['design', 'pdf', 'estimate', 'cost-book']

/** Whether `kind` is an Estimator document: in the library only, never a desktop file. */
export const isEstimatorRecentKind = (kind: RecentKind): kind is 'estimate' | 'cost-book' =>
  kind === 'estimate' || kind === 'cost-book'

export interface RecentDocumentRef {
  kind: RecentKind
  id: string
  /** When it was last opened (ISO 8601; SF16); absent: remembered before it was kept. */
  openedAt?: string
}

/**
 * One row of File › Open and the welcome screens: the document's name and kind, where it is
 * (desktop: its folder) and how it opens.
 */
export interface RecentDocument {
  key: string
  name: string
  kind: RecentKind
  detail?: string
  /** The library document (a cloud working copy's icon carries the cloud badge); absent: a file. */
  libraryId?: string
  /** A family document: the family icon and "3D family". */
  role?: 'family'
  open(): void
  /** Takes it off the list (the document itself stays). */
  remove(): void
  /** The shown document (only with `includeShown`). */
  current?: boolean
  /** Its open runs (a cloud document asks the server first): a spinner; other clicks wait. */
  opening?: boolean
}

/** Why a recent cloud document did not open: its organization has it in Trash, or deleted it. */
export const RECENT_CLOUD_GONE_MESSAGE =
  'This document is in its workspace’s Trash or was deleted. Restore it from the Library’s Trash to open it.'

/** The folder of a file path (either separator); the path itself when it has none. */
export const folderOfPath = (path: string): string => {
  const end = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return end > 0 ? path.slice(0, end) : path
}

/** `list` with `shown` first, once. */
export const withRecentDocument = (
  list: readonly RecentDocumentRef[],
  shown: RecentDocumentRef,
): RecentDocumentRef[] => [shown, ...list.filter((entry) => entry.id !== shown.id)].slice(0, KEPT)

/** `list` without the document `id`. */
export const withoutRecentDocument = (
  list: readonly RecentDocumentRef[],
  id: string,
): RecentDocumentRef[] => list.filter((entry) => entry.id !== id)

/** The remembered list as stored; empty when missing, unreadable or malformed. */
export function parseRecentDocuments(raw: string | null): RecentDocumentRef[] {
  try {
    const value: unknown = JSON.parse(raw ?? '[]')
    if (!Array.isArray(value)) return []
    return value.flatMap((entry): RecentDocumentRef[] => {
      if (!entry || typeof entry.id !== 'string' || !RECENT_KINDS.includes(entry.kind)) return []
      const { kind, id, openedAt } = entry
      return [{ kind, id, ...(typeof openedAt === 'string' && { openedAt }) }]
    })
  } catch {
    return []
  }
}

/**
 * Opens library document `id` from a recent list. A cloud working copy first lists its
 * organization again and takes the latest revision when it is behind (`CloudDocuments.open`, as the
 * library dialog's Open; a working copy with changes waiting is kept and pushes, or pauses on a
 * conflict); offline, signed out or without access it opens as it is and its status says why.
 * One the listing has in Trash or no more does not open: the result is why (the working copy
 * stays for the library's Trash). Resolves once `openDocument`'s promise does; null: opened.
 */
export async function openRecentEntry(
  cloud: CloudDocuments | undefined,
  kind: RecentKind,
  id: string,
  openDocument: (kind: RecentKind, id: string) => unknown,
): Promise<string | null> {
  const status = cloud?.status(id)
  let shown = id
  // Signed out the server answers nothing but 401: the working copy opens as it is.
  if (cloud && status && !cloud.signedOut()) {
    try {
      await cloud.refresh(status.orgId)
    } catch {
      // Not listed: the working copy as it is.
    }
    if (cloudDocumentGone(cloud, id)) return RECENT_CLOUD_GONE_MESSAGE
    try {
      shown = (await cloud.open(status.orgId, status.documentId)).id
    } catch {
      // The working copy as it is.
    }
  }
  await openDocument(kind, shown)
  return null
}

/**
 * Whether the cloud document of working copy `id` is in its organization's Trash or deleted, as
 * the organization's last listing says (the library's Recents leaves it out the same way). A
 * working copy whose organization is not listed (offline, not loaded yet) is kept.
 */
export function cloudDocumentGone(cloud: CloudDocuments | undefined, id: string): boolean {
  const status = cloud?.status(id)
  if (!cloud || !status) return false
  const listing = cloud.organizations().find((o) => o.organization.id === status.orgId)
  if (!listing || (listing.state !== 'ready' && !listing.documents.length)) return false
  const document = listing.documents.find((d) => d.id === status.documentId)
  return !document || document.trashedAt !== null
}

/**
 * The remembered documents still listed, in order, with their library names: not in Trash, not a
 * design template (the library's Design Templates lists them), of the kind remembered, the shown
 * one (`id`) only with `includeShown` (marked `current`), and only those `keep` keeps (cloud and
 * file rules).
 */
export function listedRecentDocuments(
  remembered: readonly RecentDocumentRef[],
  entries: readonly (Pick<LibraryEntry, 'id' | 'name' | 'kind' | 'trashed' | 'cloud'> &
    Pick<Partial<LibraryEntry>, 'role'>)[],
  id: string | null | undefined,
  includeShown: boolean,
  keep: (ref: RecentDocumentRef, row: Pick<LibraryEntry, 'cloud'>) => boolean,
): (RecentDocumentRef & { name: string; current: boolean; role?: 'family' })[] {
  const listed = new Map(entries.map((entry) => [entry.id, entry]))
  return remembered.flatMap((entry) => {
    const row = listed.get(entry.id)
    const current = entry.id === id
    return row &&
      !row.trashed &&
      row.role !== 'template' &&
      row.kind === entry.kind &&
      (includeShown || !current) &&
      keep(entry, row)
      ? [
          {
            ...entry,
            name: row.name,
            current,
            ...(row.kind === 'design' && row.role === 'family' && { role: 'family' as const }),
          },
        ]
      : []
  })
}

/**
 * Whether a recent library row shows in workspace `workspace` (WS13): a document on this device or
 * of a personal organization in Personal, a team workspace's own documents there. A cloud row whose
 * workspace is not known yet (`personalIds` null: the organizations not listed) is kept.
 */
export const recentInWorkspace = (
  row: { cloud?: Pick<CloudLink, 'orgId'> },
  workspace: WorkspaceId,
  personalIds: ReadonlySet<string> | null,
): boolean => entryInWorkspace(row, workspace, personalIds)

/** Whether the desktop's recent files show in workspace `workspace`: files are Personal's (WS2). */
export const recentFilesShown = (workspace: WorkspaceId): boolean => isPersonalWorkspace(workspace)

/**
 * The library rows of a Recent list as workspace `workspace` shows them (WS13), in order: inside
 * a project (`inProject`, its members' ids) the project's members whatever their workspace, as
 * before the switcher; elsewhere the rows of the workspace.
 */
export function recentRowsShown<T extends { id: string; cloud?: Pick<CloudLink, 'orgId'> }>(
  rows: readonly T[],
  inProject: ReadonlySet<string> | null,
  workspace: WorkspaceId,
  personalIds: ReadonlySet<string> | null,
): T[] {
  return inProject
    ? rows.filter((row) => inProject.has(row.id))
    : rows.filter((row) => recentInWorkspace(row, workspace, personalIds))
}

const readRemembered = (): RecentDocumentRef[] =>
  parseRecentDocuments(safeLocalStorage.get(RECENT_DOCUMENTS_KEY))

/**
 * The library ids remembered as opened last in this browser, newest first: the library dialog's
 * Recents. On desktop only cloud working copies and the Estimator's documents are remembered (files
 * have the platform's own recent list).
 */
export const rememberedRecentDocuments = (): string[] => readRemembered().map((entry) => entry.id)

/** When each remembered document was last opened, by library id (SF16: the Recents view's date). */
export const rememberedRecentOpenedAt = (): ReadonlyMap<string, string> =>
  new Map(
    readRemembered().flatMap(({ id, openedAt }): [string, string][] =>
      openedAt ? [[id, openedAt]] : [],
    ),
  )

/**
 * The remembered documents with their kinds, newest first, left to those the library still lists
 * outside Trash with that kind: the home screen's Resume and its startup rule. Only those of
 * workspace `workspace` (WS13, WS4: Continue points at the workspace's last item), the window's
 * active one by default; without `personalIds` a cloud document's workspace is not known and it is
 * kept, while a document on this device is Personal's.
 */
export const rememberedRecentRefs = (
  entries: readonly (Pick<LibraryEntry, 'id' | 'kind' | 'trashed' | 'cloud'> &
    Pick<Partial<LibraryEntry>, 'role'>)[],
  workspace: WorkspaceId = activeWorkspace(),
  personalIds: ReadonlySet<string> | null = null,
): RecentDocumentRef[] => rememberedRefsIn(readRemembered(), entries, workspace, personalIds)

/** `rememberedRecentRefs` over list `remembered` (pure); a design template is left out (DTM17). */
export function rememberedRefsIn(
  remembered: readonly RecentDocumentRef[],
  entries: readonly (Pick<LibraryEntry, 'id' | 'kind' | 'trashed'> &
    Pick<Partial<LibraryEntry>, 'role'> & {
      cloud?: Pick<CloudLink, 'orgId'>
    })[],
  workspace: WorkspaceId,
  personalIds: ReadonlySet<string> | null,
): RecentDocumentRef[] {
  const listed = new Map(entries.map((entry) => [entry.id, entry]))
  return remembered.filter((ref) => {
    const row = listed.get(ref.id)
    return (
      !!row &&
      !row.trashed &&
      row.role !== 'template' &&
      row.kind === ref.kind &&
      recentInWorkspace(row, workspace, personalIds)
    )
  })
}

/** Remembers `list`; with storage blocked it lasts as long as it is not read again. */
const writeRemembered = (list: readonly RecentDocumentRef[]) =>
  safeLocalStorage.set(RECENT_DOCUMENTS_KEY, JSON.stringify(list))

/**
 * The recent documents for File › Open and the welcome screen, newest first and at most `limit`,
 * without the shown one (`kind`, `id`), which is remembered as the newest. `openDocument` opens a
 * library document in this app or the other one; `refresh` changes when names may have (the library
 * was edited). `includeShown` keeps the shown one in the list, marked `current` (the PDF sidebar's
 * Recent section, which stays the same list whichever tab is active). Inside a project the list is
 * the project's documents only, unless `allProjects`. Outside a project (and with `allProjects`)
 * the list is the active workspace's documents only, desktop files in Personal only.
 */
export function useRecentDocuments(
  kind: RecentKind,
  id: string | null | undefined,
  openDocument: (kind: RecentKind, id: string) => unknown,
  refresh?: unknown,
  limit: number = RECENT_SLOTS.length,
  includeShown = false,
  /** Lists every project's documents also inside a project (the home screen's overview). */
  allProjects = false,
  /** Lists documents of this kind only (an app's welcome screen); absent: every kind. */
  onlyKind?: RecentKind,
): readonly RecentDocument[] {
  const platform = usePlatform()
  const { documentFiles, library } = platform
  const openRef = useRef(openDocument)
  openRef.current = openDocument
  const [files, setFiles] = useState<readonly { path: string; name: string; current: boolean }[]>(
    [],
  )
  const [changes, setChanges] = useState(0)
  const changed = useCallback(() => setChanges((n) => n + 1), [])
  // Signed out, cloud working copies are left out (they stay in the library for the next sign-in).
  const cloudSignedOut = !!useCloudSignedOut()
  // The names come from the shared listing, which follows the library's changes itself; every app's
  // Recent reads the same one.
  const listing = useLibraryEntries(library)
  // Desktop: a file's change too, as a document moved to Trash takes its file off the list.
  useEffect(() => documentFiles?.subscribe(changed), [documentFiles, changed])
  // `refresh` (the library may have been edited) and those changes list the library again; the
  // first listing is the store's.
  const listedOnce = useRef(false)
  useEffect(() => {
    if (!listedOnce.current) {
      listedOnce.current = true
      return
    }
    void libraryEntriesStore(library).refresh()
  }, [library, refresh, changes])
  // Cloud working copies are known once their links are read, and leave the list when their cloud
  // document goes to Trash.
  useEffect(() => platform.cloudDocuments?.subscribe(changed), [platform, changed])
  // Inside a project (the project the shell shows) the list is the project's documents only:
  // documents outside it belong to the regular apps, after Close project.
  const currentProject = useShownProject()
  // The active workspace's documents only (WS13); a switch lists again.
  const workspace = useActiveWorkspace()
  const personalIds = usePersonalOrganizationIds()
  const filesShown = recentFilesShown(workspace)
  const projectId = allProjects ? null : currentProject
  const [projectMembers, setProjectMembers] = useState<{
    id: string
    members: ReadonlySet<string>
  } | null>(null)
  useEffect(() => {
    if (!projectId) return
    let live = true
    library.readProject(projectId).then(
      (project) =>
        live &&
        setProjectMembers({
          id: projectId,
          members: new Set(project.members.map((member) => member.documentId)),
        }),
      () => live && setProjectMembers(null),
    )
    return () => {
      live = false
    }
  }, [library, projectId, listing])
  const inProject = projectId && projectMembers?.id === projectId ? projectMembers.members : null
  // The row whose open runs (one at a time: a click while it runs does nothing).
  const [opening, setOpening] = useState<string | null>(null)
  const openingRef = useRef(false)
  const runOpen = useCallback((key: string, open: () => Promise<unknown>) => {
    if (openingRef.current) return
    openingRef.current = true
    setOpening(key)
    void open()
      .catch(() => {})
      .finally(() => {
        openingRef.current = false
        setOpening(null)
      })
  }, [])
  // The shown document is remembered as the newest (desktop: a cloud working copy or an
  // Estimator document only; files have the platform's list), once each time it is opened.
  // `changes` only re-reads the list: moving it up on a cloud or library change too would make two
  // tabs with different documents take the top of the shared list in turn.
  const [remembered, setRemembered] = useState<readonly RecentDocumentRef[]>(readRemembered)
  const rememberedShown = useRef<string | null>(null)
  useEffect(() => {
    let list = readRemembered()
    const shownKey = id ? `${kind}:${id}` : null
    if (!shownKey) rememberedShown.current = null
    if (
      id &&
      shownKey !== rememberedShown.current &&
      (!documentFiles || isEstimatorRecentKind(kind) || platform.cloudDocuments?.status(id))
    ) {
      rememberedShown.current = shownKey
      list = withRecentDocument(list, { kind, id, openedAt: new Date().toISOString() })
      writeRemembered(list)
    }
    setRemembered(list)
  }, [platform, documentFiles, kind, id, changes])
  // `refresh` and `changes` only run it again.
  useEffect(() => {
    if (!documentFiles) return
    let live = true
    const shownPath = id ? documentFiles.status(id).file?.path : undefined
    void documentFiles.recentFiles().then(
      (recent) =>
        live &&
        setFiles(
          recent.flatMap((file) => {
            const current = file.path === shownPath
            return current && !includeShown ? [] : [{ ...file, current }]
          }),
        ),
      () => {},
    )
    return () => {
      live = false
    }
  }, [documentFiles, id, refresh, changes, includeShown])
  const found = useMemo(() => {
    const cloud = platform.cloudDocuments
    const cloudOf = new Map(listing.entries.map((entry) => [entry.id, entry.cloud]))
    const listed = listedRecentDocuments(
      remembered,
      listing.entries,
      id,
      includeShown,
      documentFiles
        ? // Cloud working copies and the Estimator's documents (library only, never a
          // file): remembered as in the browser, listed beside the files.
          (entry, row) => {
            if (cloudSignedOut && row.cloud) return false
            if (cloudDocumentGone(cloud, entry.id)) return false
            if (isEstimatorRecentKind(entry.kind)) return true
            return !!cloud?.status(entry.id) && !documentFiles.status(entry.id).file
          }
        : (entry, row) => !(cloudSignedOut && row.cloud) && !cloudDocumentGone(cloud, entry.id),
    )
    const rows = listed.map((entry) => ({ ...entry, cloud: cloudOf.get(entry.id) }))
    return recentRowsShown(rows, inProject, workspace, personalIds)
    // `changes`: a cloud document's status moved.
  }, [
    platform,
    documentFiles,
    remembered,
    listing,
    id,
    includeShown,
    cloudSignedOut,
    changes,
    inProject,
    workspace,
    personalIds,
  ])
  // A cloud document moved to its organization's Trash leaves the list once the organization is
  // listed (`cloudDocumentGone`), and listings otherwise load only with the library dialog: the
  // organizations of the cloud rows shown are listed once (the cloud's change runs the list again).
  const listedOrganizations = useRef(new Set<string>())
  useEffect(() => {
    const cloud = platform.cloudDocuments
    if (!cloud || cloudSignedOut) return
    for (const entry of found) {
      const orgId = cloud.status(entry.id)?.orgId
      if (!orgId || listedOrganizations.current.has(orgId)) continue
      const listing = cloud.organizations().find((o) => o.organization.id === orgId)
      // Not known before the session is: tried again when the cloud's change runs this again.
      if (!listing) continue
      listedOrganizations.current.add(orgId)
      if (listing.state === 'loading') void cloud.refresh(orgId)
    }
  }, [platform, found, cloudSignedOut])
  return useMemo(() => {
    const shown = onlyKind ? found.filter((entry) => entry.kind === onlyKind) : found
    const fileKind = (path: string): RecentKind =>
      path.toLowerCase().endsWith('.pdf') ? 'pdf' : 'design'
    const shownFiles = onlyKind ? files.filter((file) => fileKind(file.path) === onlyKind) : files
    const libraryRows = (rows: typeof found) =>
      rows.map(
        (entry): RecentDocument => ({
          key: entry.id,
          name: entry.name,
          kind: entry.kind,
          libraryId: entry.id,
          ...(entry.role && { role: entry.role }),
          open: () =>
            runOpen(entry.id, async () => {
              const refusal = await openRecentEntry(
                platform.cloudDocuments,
                entry.kind,
                entry.id,
                (kind, id) => openRef.current(kind, id),
              )
              if (refusal) toast.info(refusal)
            }),
          remove: () => {
            writeRemembered(withoutRecentDocument(readRemembered(), entry.id))
            changed()
          },
          current: entry.current,
          opening: opening === entry.id,
        }),
      )
    if (!documentFiles) return libraryRows(shown.slice(0, limit))
    // Files are not project members by path: inside a project only its library rows show.
    if (inProject) return libraryRows(shown.slice(0, limit))
    // Files are Personal's (WS2, WS13): a team workspace lists its library rows only.
    if (!filesShown) return libraryRows(shown.slice(0, limit))
    const cloudRows = libraryRows(shown.slice(0, Math.ceil(limit / 2)))
    return [
      ...cloudRows,
      ...shownFiles.slice(0, limit - cloudRows.length).map(
        (file): RecentDocument => ({
          key: file.path,
          name: file.name,
          kind: fileKind(file.path),
          detail: folderOfPath(file.path),
          open: () => runOpen(file.path, () => documentFiles.openPaths([file.path])),
          remove: () => void documentFiles.removeRecentFile(file.path).catch(() => {}),
          current: file.current,
          opening: opening === file.path,
        }),
      ),
    ]
  }, [
    platform,
    documentFiles,
    files,
    found,
    limit,
    changed,
    opening,
    runOpen,
    inProject,
    filesShown,
    onlyKind,
  ])
}
