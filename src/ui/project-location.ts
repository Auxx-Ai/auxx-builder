/**
 * Where a project lives: on this device or in a workspace, the workspace's own name (Personal, Acme
 * Builders: as `workspaceName`), the workspaces it may move to, and for a workspace project the
 * members that are only on this device or not found ("mixed", L9). Pure: the chip
 * (`project-location-chip.tsx`) and its hook feed it the library's entries, the project's members
 * and the cloud's workspaces.
 *
 * A document's place is its library entry's cloud link (`LibraryEntry.cloud.orgId`), as
 * `set-membership.ts` reads it: absent, the document is on this device. Without a cloud there is no
 * location at all (L10: every project is on this device, nothing shows).
 *
 * Stable API for the other packages:
 * - `projectLocation(input): ProjectLocation | null`
 * - `projectLocationWorkspaces(listings)` to turn `CloudDocuments.organizations()` into the input's
 *   `workspaces`, and `projectLocationTooltip(location, folderPath?)` for the chip's words.
 */
import type { ProjectMemberRole } from '../persistence/project-document'
import type { CloudOrganizationListing } from '../platform/platform'
import {
  type SheetUploadProgress,
  type SheetUploadView,
  sheetUploadView,
} from './project-sheet-upload'

type OrganizationRole = CloudOrganizationListing['organization']['role']

/**
 * `workspaceName` of `src/cloud/contract/account.ts` (PP1: the personal workspace always reads
 * Personal), repeated here because `src/ui` reaches the cloud only through the platform's types
 * (`pnpm boundaries`: `cloud` already imports `ui`).
 */
const workspaceName = (name: string, personal: boolean) => (personal ? 'Personal' : name)

/** On this device, or in a workspace (L1). */
export type ProjectPlace = 'device' | 'workspace'

/** A workspace as the location needs it (from `CloudOrganizationListing.organization`). */
export interface ProjectLocationWorkspace {
  id: string
  /** As people read it: Personal for the personal workspace (`workspaceName`). */
  name: string
  personal: boolean
  role: OrganizationRole
  /** The workspace's plan lapsed (PP8, PP15): read-only, never a move target. */
  lapsed: boolean
}

/** A library entry as the location reads it (`LibraryEntry`, structurally). */
export interface ProjectLocationEntry {
  id: string
  name: string
  kind: string
  trashed: boolean
  cloud?: { orgId: string }
}

/** A project member as the location reads it (`ProjectMember`, structurally). */
export interface ProjectLocationMemberInput {
  documentId: string
  fileName?: string
  role?: ProjectMemberRole
}

/** A member a workspace project holds that is not in the workspace (L9). */
export interface ProjectLocationMember {
  documentId: string
  name: string
  /** `home` for a document at home in the project (a stopped move), `reference` otherwise. */
  role: 'home' | 'reference'
}

export interface ProjectLocation {
  place: ProjectPlace
  /** The workspace of a workspace project; null on this device. */
  workspace: { id: string; name: string; personal: boolean } | null
  /** On this device, or the workspace's name (L1). */
  label: string
  /** A workspace project's members on this device only (empty for a device project, L9). */
  onDeviceOnly: readonly ProjectLocationMember[]
  /** A workspace project's members neither in the library nor in a listed workspace (L9). */
  notFound: readonly ProjectLocationMember[]
  /**
   * A workspace project's members in another workspace: they cannot move (PW9), so they stay
   * flagged and Fix… offers Remove from project. A device project holding them is normal (L9).
   */
  otherWorkspace: readonly ProjectLocationMember[]
  /** A workspace project's sheets going up (PW13); null with no sheet sync yet. */
  sheets: SheetUploadView | null
  /**
   * `onDeviceOnly`, `notFound` or `otherWorkspace` holds a member, or sheets could not go up: the
   * chip's warning dot and Fix… (L9, PW13).
   */
  mixed: boolean
  /**
   * Where the project may go: for a device project the workspaces the person writes projects in
   * (Move to workspace…, L8); for a workspace project the other workspaces where the person is an
   * admin or owner, when they are one in this one too (Move to another workspace…, L3). Lapsed
   * workspaces are never offered (PP15).
   */
  moveTargets: readonly ProjectLocationWorkspace[]
  /** A workspace project can be copied to this device (Make local copy, L2). */
  canMakeLocalCopy: boolean
}

export interface ProjectLocationInput {
  /** The project's library id. */
  projectId: string
  /** The library's entries (the project's own and its members'). */
  entries: readonly ProjectLocationEntry[]
  /** The project's members; null while unread (nothing is flagged). */
  members: readonly ProjectLocationMemberInput[] | null
  /** The cost books and guides the project uses: on this device, Fix… moves them too (PW10). */
  usedIds?: readonly string[]
  /** The signed-in person's workspaces; null without a cloud (no location). */
  workspaces: readonly ProjectLocationWorkspace[] | null
  /**
   * The ids of documents the listed workspaces hold (outside Trash): a member whose id is one of
   * them is not "not found" though this device has no working copy of it.
   */
  cloudDocumentIds?: ReadonlySet<string>
  /** The workspace name the project's sync status gives, used when the workspace is not listed. */
  fallbackWorkspaceName?: string
  /** Whether role `role` may write a project in a workspace (`CloudDocuments.mayWrite`). */
  mayWriteProject?: (role: OrganizationRole) => boolean
  /** The project's sheet sync (`CloudDocuments.sheetSyncProgress`). */
  sheets?: SheetUploadProgress | null
}

/** The label of a project on this device (L1). */
export const ON_THIS_DEVICE = 'On this device'

const writesByDefault = (role: OrganizationRole) =>
  role === 'member' || role === 'admin' || role === 'owner'
const administers = (role: OrganizationRole) => role === 'admin' || role === 'owner'

/** `CloudDocuments.organizations()` as the location's workspaces. */
export function projectLocationWorkspaces(
  listings: readonly {
    organization: {
      id: string
      name: string
      personal: boolean
      role: OrganizationRole
      plan?: { writable: boolean }
    }
  }[],
): ProjectLocationWorkspace[] {
  return listings.map(({ organization }) => ({
    id: organization.id,
    name: workspaceName(organization.name, organization.personal),
    personal: organization.personal,
    role: organization.role,
    lapsed: organization.plan?.writable === false,
  }))
}

/** Where project `input.projectId` lives, or null without a cloud (L10). */
export function projectLocation(input: ProjectLocationInput): ProjectLocation | null {
  const { workspaces } = input
  if (!workspaces) return null
  const byId = new Map(input.entries.map((entry) => [entry.id, entry]))
  const orgId = byId.get(input.projectId)?.cloud?.orgId
  if (!orgId) {
    const mayWrite = input.mayWriteProject ?? writesByDefault
    return {
      place: 'device',
      workspace: null,
      label: ON_THIS_DEVICE,
      // L9: a device project holding cloud documents is normal, never mixed.
      onDeviceOnly: [],
      notFound: [],
      otherWorkspace: [],
      sheets: null,
      mixed: false,
      moveTargets: workspaces.filter((w) => !w.lapsed && mayWrite(w.role)),
      canMakeLocalCopy: false,
    }
  }
  const listed = workspaces.find((w) => w.id === orgId)
  const name = listed?.name || input.fallbackWorkspaceName || 'a workspace'
  const onDeviceOnly: ProjectLocationMember[] = []
  const notFound: ProjectLocationMember[] = []
  const otherWorkspace: ProjectLocationMember[] = []
  for (const member of input.members ?? []) {
    // Hidden members (a split volume, an issue PDF) are at home here too.
    const role = member.role === 'reference' ? 'reference' : 'home'
    const entry = byId.get(member.documentId)
    if (entry?.trashed) continue
    if (entry) {
      if (!entry.cloud) onDeviceOnly.push({ documentId: member.documentId, name: entry.name, role })
      else if (entry.cloud.orgId !== orgId)
        otherWorkspace.push({ documentId: member.documentId, name: entry.name, role })
      continue
    }
    if (input.cloudDocumentIds?.has(member.documentId)) continue
    notFound.push({
      documentId: member.documentId,
      name: member.fileName || member.documentId,
      role,
    })
  }
  for (const id of input.usedIds ?? []) {
    const entry = byId.get(id)
    if (entry && !entry.trashed && !entry.cloud)
      onDeviceOnly.push({ documentId: id, name: entry.name, role: 'reference' })
  }
  const sheets = sheetUploadView(input.sheets ?? null)
  return {
    place: 'workspace',
    workspace: { id: orgId, name, personal: !!listed?.personal },
    label: name,
    onDeviceOnly,
    notFound,
    otherWorkspace,
    sheets,
    mixed: onDeviceOnly.length + notFound.length + otherWorkspace.length > 0 || !!sheets?.stuck,
    moveTargets:
      listed && administers(listed.role)
        ? workspaces.filter((w) => w.id !== orgId && !w.lapsed && administers(w.role))
        : [],
    canMakeLocalCopy: true,
  }
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/**
 * The chip's tooltip (L7, L9, PW13): the label, on desktop the project folder's path, what makes a
 * workspace project mixed and how its sheets are going up. Lines joined by newlines.
 */
export function projectLocationTooltip(location: ProjectLocation, folderPath?: string): string {
  const lines = [
    location.place === 'device' ? ON_THIS_DEVICE : `In ${location.label}`,
    location.place === 'device' && folderPath ? folderPath : null,
    location.onDeviceOnly.length
      ? `${count(location.onDeviceOnly.length, 'document')} only on this device`
      : null,
    location.notFound.length ? `${count(location.notFound.length, 'document')} not found` : null,
    location.otherWorkspace.length
      ? `${count(location.otherWorkspace.length, 'document')} in another workspace`
      : null,
    location.sheets?.line ?? null,
  ]
  return lines.filter(Boolean).join('\n')
}
