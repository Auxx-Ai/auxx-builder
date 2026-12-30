/**
 * Where many projects live at once: the library's Projects rows and the Projects dialog's sidebar
 * compute every row's location from one read of the library and the cloud's workspaces, instead of
 * one `useProjectLocation` per row.
 */
import { useCallback, useEffect, useMemo, useReducer, useSyncExternalStore } from 'react'
import type { CloudOrganizationListing } from '../platform/platform'
import { useCloudDocuments } from './cloud-document'
import {
  type ProjectLocation,
  type ProjectLocationEntry,
  type ProjectLocationMemberInput,
  type ProjectLocationWorkspace,
  projectLocation,
  projectLocationWorkspaces,
} from './project-location'
import type { SheetUploadProgress } from './project-sheet-upload'

type OrganizationRole = CloudOrganizationListing['organization']['role']

/** A project as `projectLocationsOf` reads it: its id and members (null while unread). */
export interface ProjectLocationsProject {
  id: string
  members: readonly ProjectLocationMemberInput[] | null
}

/** The location of each project in `projects`; empty without a cloud (`listings` null, L10). */
export function projectLocationsOf(input: {
  projects: readonly ProjectLocationsProject[]
  entries: readonly ProjectLocationEntry[]
  listings: readonly CloudOrganizationListing[] | null
  mayWriteProject?: (role: OrganizationRole) => boolean
  /** The workspace name of a project's sync status, for a workspace that is not listed. */
  fallbackWorkspaceName?: (projectId: string) => string | undefined
  /** A project's sheet sync (`CloudDocuments.sheetSyncProgress`, PW13). */
  sheetsOf?: (projectId: string) => SheetUploadProgress | null
}): ReadonlyMap<string, ProjectLocation> {
  const out = new Map<string, ProjectLocation>()
  if (!input.listings) return out
  const workspaces = projectLocationWorkspaces(input.listings)
  const cloudDocumentIds = new Set<string>()
  for (const { documents } of input.listings)
    for (const document of documents) if (!document.trashedAt) cloudDocumentIds.add(document.id)
  for (const project of input.projects) {
    const location = projectLocation({
      projectId: project.id,
      entries: input.entries,
      members: project.members,
      workspaces,
      cloudDocumentIds,
      ...(input.fallbackWorkspaceName && {
        fallbackWorkspaceName: input.fallbackWorkspaceName(project.id),
      }),
      ...(input.mayWriteProject && { mayWriteProject: input.mayWriteProject }),
      ...(input.sheetsOf && { sheets: input.sheetsOf(project.id) }),
    })
    if (location) out.set(project.id, location)
  }
  return out
}

const NO_LISTINGS: readonly CloudOrganizationListing[] = []
const noSubscription = () => () => {}
const NONE: ReadonlyMap<string, ProjectLocation> = new Map()

/** The cloud's workspace listings, again whenever they change; null without a cloud. */
function useWorkspaceListings(): readonly CloudOrganizationListing[] | null {
  const host = useCloudDocuments()
  const subscribe = useCallback(
    (listener: () => void) => (host ? host.subscribe(listener) : noSubscription()),
    [host],
  )
  // `organizations()` keeps its array until the listing changes, so it is a stable snapshot.
  const listings = useSyncExternalStore(subscribe, () => host?.organizations() ?? NO_LISTINGS)
  return host ? listings : null
}

/** The signed-in person's workspaces as the location names them; null without a cloud. */
export function useLocationWorkspaces(): readonly ProjectLocationWorkspace[] | null {
  const listings = useWorkspaceListings()
  return useMemo(() => (listings ? projectLocationWorkspaces(listings) : null), [listings])
}

/**
 * The locations of `projects` over library `entries`, again whenever the cloud's workspaces
 * change; empty without a cloud.
 */
export function useProjectLocations(
  projects: readonly ProjectLocationsProject[],
  entries: readonly ProjectLocationEntry[],
): ReadonlyMap<string, ProjectLocation> {
  const host = useCloudDocuments()
  const listings = useWorkspaceListings()
  const [sheetsChanged, sheetsChange] = useReducer((n: number) => n + 1, 0)
  useEffect(() => host?.subscribeSheetSync?.(sheetsChange), [host])
  // `sheetsChanged` stands for `sheetSyncProgress`, read inside.
  return useMemo(() => {
    if (!host || !listings) return NONE
    return projectLocationsOf({
      projects,
      entries,
      listings,
      ...(host.mayWrite && { mayWriteProject: (role) => host.mayWrite!(role, 'project') }),
      fallbackWorkspaceName: (id) => host.status(id)?.organizationName,
      sheetsOf: (id) => host.sheetSyncProgress?.(id) ?? null,
    })
  }, [host, projects, entries, listings, sheetsChanged])
}
