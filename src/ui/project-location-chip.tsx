/**
 * The project location chip: an icon and a label saying where a project lives, `HardDrive` On this
 * device, `User` Personal, `Building2` a team workspace (the compact form shows the icon only, the
 * label in its tooltip). A workspace project holding documents not in the workspace, or with sheets
 * that could not go up, shows a warning dot (L9, PW13), and its sheets going up read "Uploading
 * sheets, 412 of 1,280". With actions it opens a menu (L8): Move to workspace…, Move to another
 * workspace…, Make local copy, Download, Show in Finder / Explorer and Fix…; without any it is
 * read-only. Without the cloud (the Shopify embed, a build without `VITE_AUXX_CLOUD`) it renders
 * nothing (L10).
 *
 * The actions are the caller's (the Move dialog is `LOC-4`'s, Make local copy `LOC-6`'s); an
 * action shows only where the location allows it (`moveTargets`, `canMakeLocalCopy`, `mixed`).
 *
 * Stable API:
 * - `useProjectLocation(projectId, options?): ProjectLocation | null` (the model, `project-location.ts`)
 * - `<ProjectLocationChip projectId compact? actions? className? />`
 * - `<ProjectLocationChipView location compact? actions? folderPath? className? />` for lists that
 *   compute `projectLocation` themselves (one read for many rows)
 * - `ProjectLocationIcon` for a row's icon alone
 */
import {
  AlertTriangle,
  ArrowRightLeft,
  Building2,
  CloudUpload,
  Download,
  FolderOpen,
  HardDrive,
  HardDriveDownload,
  User,
} from 'lucide-react'
import { projectUsedDocumentIds } from '../persistence/project-join'
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { CloudOrganizationListing } from '../platform/platform'
import { useDocumentFiles, usePlatformLibrary } from '../platform/platform-context'
import { useLibraryEntries } from '../shell/library-store'
import { useCloudDocuments } from './cloud-document'
import { Button } from './components/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './components/dropdown-menu'
import { SimpleTooltip } from './components/tooltip'
import { cn } from './lib/utils'
import {
  type ProjectLocation,
  type ProjectLocationMemberInput,
  projectLocation,
  projectLocationTooltip,
  projectLocationWorkspaces,
} from './project-location'

/** What the chip's menu does (L8); each is shown only when given and allowed by the location. */
export interface ProjectLocationActions {
  /** Move to workspace… (a project on this device; opens the Move dialog's picker, L11). */
  onMove?: () => void
  /** Move to another workspace… (a workspace project, L3). */
  onMoveToAnotherWorkspace?: () => void
  /** Make local copy (a workspace project, L2). */
  onMakeLocalCopy?: () => void
  /** Download the project document (a workspace project, where documents offer it). */
  onDownload?: () => void
  /** Show in Finder / Explorer (desktop, a project on this device). */
  onShowInFolder?: () => void
  /** Fix… (a mixed workspace project: the Move dialog limited to its documents, L9). */
  onFix?: () => void
}

const NO_LISTINGS: readonly CloudOrganizationListing[] = []
const noSubscription = () => () => {}

/** The folder of a file path (`/a/b/c.auxx` → `/a/b`), either separator. */
const folderOf = (path: string) => path.replace(/[\\/][^\\/]*$/, '')

/** The desktop project folder of library entry `id`, or undefined (web, no file yet). */
function useProjectFolderPath(id: string | null | undefined): string | undefined {
  const files = useDocumentFiles()
  if (!files || !id) return undefined
  try {
    const path = files.status(id).file?.path
    return path ? folderOf(path) : undefined
  } catch {
    return undefined
  }
}

/**
 * Where project `projectId` lives, again whenever the library or the cloud's workspaces change;
 * null without a cloud, signed-out listings giving no workspace names. `members` given (a caller
 * that holds the project document) skips reading the project.
 */
export function useProjectLocation(
  projectId: string | null | undefined,
  options: { members?: readonly ProjectLocationMemberInput[] } = {},
): ProjectLocation | null {
  const host = useCloudDocuments()
  const library = usePlatformLibrary()
  const listing = useLibraryEntries(host && projectId ? library : null)
  const given = options.members
  const [read, setRead] = useState<{
    id: string
    members: readonly ProjectLocationMemberInput[]
    usedIds: readonly string[]
  } | null>(null)
  useEffect(() => {
    if (!host || !library || !projectId) return
    let live = true
    library.readProject(projectId).then(
      (project) =>
        live &&
        setRead({
          id: projectId,
          members: project.members,
          usedIds: projectUsedDocumentIds(project),
        }),
      () => live && setRead(null),
    )
    return () => {
      live = false
    }
    // Read again with every library listing: a member added, moved or made a reference.
  }, [host, library, projectId, listing.entries])
  const subscribe = useCallback(
    (listener: () => void) => (host ? host.subscribe(listener) : noSubscription()),
    [host],
  )
  // `organizations()` keeps its array until the listing changes, so it is a stable snapshot.
  const listings = useSyncExternalStore(subscribe, () => host?.organizations() ?? NO_LISTINGS)
  const subscribeSheets = useCallback(
    (listener: () => void) => host?.subscribeSheetSync?.(listener) ?? noSubscription(),
    [host],
  )
  // A new object per change, and the same one otherwise (PW13).
  const sheets = useSyncExternalStore(subscribeSheets, () =>
    projectId ? (host?.sheetSyncProgress?.(projectId) ?? null) : null,
  )
  const current = read && read.id === projectId ? read : null
  const members = given ?? current?.members ?? null
  const usedIds = current?.usedIds
  return useMemo(() => {
    if (!host || !projectId) return null
    const cloudDocumentIds = new Set<string>()
    for (const { documents } of listings)
      for (const document of documents) if (!document.trashedAt) cloudDocumentIds.add(document.id)
    return projectLocation({
      projectId,
      entries: listing.entries,
      members,
      ...(usedIds && { usedIds }),
      workspaces: projectLocationWorkspaces(listings),
      cloudDocumentIds,
      fallbackWorkspaceName: host.status(projectId)?.organizationName,
      ...(host.mayWrite && {
        mayWriteProject: (role) => host.mayWrite!(role, 'project'),
      }),
      sheets,
    })
  }, [host, projectId, listing.entries, members, usedIds, listings, sheets])
}

/** The location's icon (L7): `HardDrive`, `User` (Personal) or `Building2`. */
export function ProjectLocationIcon({
  location,
  className,
}: {
  location: ProjectLocation
  className?: string
}) {
  const Icon =
    location.place === 'device' ? HardDrive : location.workspace?.personal ? User : Building2
  return <Icon aria-hidden className={cn('size-4 shrink-0', className)} />
}

/** The chip of project `projectId` (its location read by `useProjectLocation`). */
export function ProjectLocationChip({
  projectId,
  ...props
}: {
  projectId: string | null | undefined
  compact?: boolean
  actions?: ProjectLocationActions
  className?: string
}) {
  const location = useProjectLocation(projectId)
  const folderPath = useProjectFolderPath(projectId)
  return <ProjectLocationChipView location={location} folderPath={folderPath} {...props} />
}

/** The chip for a location computed by the caller; nothing for null (no cloud). */
export function ProjectLocationChipView({
  location,
  compact = false,
  actions = {},
  folderPath,
  className,
}: {
  location: ProjectLocation | null
  /** Icon only, the label in the tooltip (L7). */
  compact?: boolean
  actions?: ProjectLocationActions
  /** Desktop: the project folder, in the tooltip of a project on this device. */
  folderPath?: string
  className?: string
}) {
  if (!location) return null
  const device = location.place === 'device'
  const items = {
    move: device && location.moveTargets.length > 0 ? actions.onMove : undefined,
    moveOther:
      !device && location.moveTargets.length > 0 ? actions.onMoveToAnotherWorkspace : undefined,
    localCopy: location.canMakeLocalCopy ? actions.onMakeLocalCopy : undefined,
    download: device ? undefined : actions.onDownload,
    showInFolder: device ? actions.onShowInFolder : undefined,
    fix: location.mixed ? actions.onFix : undefined,
  }
  const hasMenu = Object.values(items).some(Boolean)
  const tooltip = projectLocationTooltip(location, folderPath)
  const uploading = location.sheets?.state === 'uploading' || location.sheets?.state === 'waiting'
  const content = (
    <>
      <span className="relative inline-flex">
        <ProjectLocationIcon location={location} className={compact ? 'size-3.5' : undefined} />
        {location.mixed && (
          <span
            aria-hidden
            data-testid="project-location-warning"
            className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-[var(--severity-warning-fg)] ring-1 ring-background"
          />
        )}
        {!location.mixed && uploading && compact && (
          <span
            aria-hidden
            className="absolute -top-0.5 -right-0.5 size-1.5 animate-pulse rounded-full bg-info ring-1 ring-background"
          />
        )}
      </span>
      {!compact && <span className="min-w-0 truncate">{location.label}</span>}
      {!compact && uploading && (
        <span className="min-w-0 truncate text-muted-foreground tabular-nums">
          {location.sheets?.line}
        </span>
      )}
    </>
  )
  const common = {
    'aria-label': `Saved in: ${location.label}${location.mixed ? ' (some of it not in the workspace)' : ''}`,
    'data-testid': 'project-location-chip',
    'data-place': location.place,
    ...(location.mixed && { 'data-mixed': '' }),
    ...(location.sheets && { 'data-sheets': location.sheets.state }),
  }
  const tip = <span className="whitespace-pre-line">{tooltip}</span>
  if (!hasMenu)
    return (
      <SimpleTooltip contentComponent={tip}>
        <span
          role="img"
          {...common}
          className={cn(
            'inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground',
            className,
          )}
        >
          {content}
        </span>
      </SimpleTooltip>
    )
  // Menu items run after the menu closed, so a dialog they open takes the focus.
  const later = (action: () => void) => () => window.setTimeout(action, 0)
  const flagged =
    location.onDeviceOnly.length + location.notFound.length + location.otherWorkspace.length
  return (
    <DropdownMenu>
      <SimpleTooltip contentComponent={tip} allowInteraction>
        <DropdownMenuTrigger asChild>
          <Button
            {...common}
            variant="ghost"
            size={compact ? 'icon-xs' : 'xs'}
            className={cn('min-w-0 text-muted-foreground', className)}
          >
            {content}
          </Button>
        </DropdownMenuTrigger>
      </SimpleTooltip>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel className="flex items-center gap-2 font-normal text-muted-foreground">
          <ProjectLocationIcon location={location} />
          {device ? location.label : `In ${location.label}`}
        </DropdownMenuLabel>
        {flagged > 0 && (
          <p className="px-2 pb-1.5 text-xs text-muted-foreground">
            {flagged} {flagged === 1 ? 'document is' : 'documents are'} not in this workspace.
          </p>
        )}
        {location.sheets?.line && (
          <p className="px-2 pb-1.5 text-xs text-muted-foreground tabular-nums">
            {location.sheets.line}
          </p>
        )}
        <DropdownMenuSeparator />
        {items.fix && (
          <DropdownMenuItem onSelect={later(items.fix)}>
            <AlertTriangle /> Fix…
          </DropdownMenuItem>
        )}
        {items.move && (
          <DropdownMenuItem onSelect={later(items.move)}>
            <CloudUpload /> Move to workspace…
          </DropdownMenuItem>
        )}
        {items.moveOther && (
          <DropdownMenuItem onSelect={later(items.moveOther)}>
            <ArrowRightLeft /> Move to another workspace…
          </DropdownMenuItem>
        )}
        {items.localCopy && (
          <DropdownMenuItem onSelect={later(items.localCopy)}>
            <HardDriveDownload /> Make local copy
          </DropdownMenuItem>
        )}
        {items.download && (
          <DropdownMenuItem onSelect={later(items.download)}>
            <Download /> Download
          </DropdownMenuItem>
        )}
        {items.showInFolder && (
          <DropdownMenuItem onSelect={later(items.showInFolder)}>
            <FolderOpen /> {showInFolderLabel()}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Show in Finder on macOS, Show in Explorer elsewhere (the desktop's reveal). */
function showInFolderLabel(): string {
  const platform = typeof navigator === 'undefined' ? '' : navigator.platform
  return /mac/i.test(platform) ? 'Show in Finder' : 'Show in Explorer'
}
