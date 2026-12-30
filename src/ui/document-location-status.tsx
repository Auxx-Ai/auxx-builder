/**
 * The app bar's save status as a menu about where the document lives: a local document's "Saved"
 * offers Move to organization… (when the cloud has an organization to move it to); a cloud
 * document's status names its organization and offers Download and Make local copy. Without the
 * cloud the apps show the plain status instead.
 *
 * A paused cloud document (a conflict, the document in the organization's Trash, no access) shows
 * no banner: its status reads Cloud conflict or No access and this menu holds the way out (Reload
 * their version or Delete this copy, Save a copy of mine, Download my version). A cloud document
 * waiting for storage reads Cloud storage full and offers Manage storage (Workspace settings ›
 * Storage) and, in Personal, Create team workspace (PP34).
 */
import {
  Building2,
  CloudUpload,
  Copy,
  Download,
  HardDrive,
  HardDriveDownload,
  RotateCcw,
  Trash2,
  TriangleAlert,
} from 'lucide-react'
import type { ReactNode } from 'react'
import { openCreateWorkspace, openOrganizationSettings } from '../shell/account-settings'
import { saveStatusText } from '../shell/ui/ribbon/document-crumb'
import { CLOUD_PAUSING_STATES, type CloudDocumentView, cloudViewOnlyReason } from './cloud-document'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './components/dropdown-menu'
import { toast } from './components/sonner'
import { useConfirm } from './hooks/use-confirm'

/** The app bar's status as the button of a menu (also the PDF's open-in-another-tab status). */
export function StatusMenu({
  status,
  label = 'Document location',
  children,
}: {
  status: ReactNode
  label?: string
  children: ReactNode
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="save-status-button" aria-label={label}>
          {status}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A local document's status: Saved in this browser, and Move to organization…. */
export function LocalDocumentStatusMenu({
  saveState,
  onMove,
}: {
  saveState?: string
  onMove: () => void
}) {
  const text = saveStatusText(saveState)
  return (
    <StatusMenu
      status={
        <span role="status" className={`save-status ${saveState ?? ''}`} title={text}>
          <span className="save-status-text">{text}</span>
        </span>
      }
    >
      <DropdownMenuLabel className="flex items-center gap-2 font-normal text-muted-foreground">
        <HardDrive className="size-4" /> In this browser
      </DropdownMenuLabel>
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={() => window.setTimeout(onMove, 0)}>
        <CloudUpload /> Move to workspace…
      </DropdownMenuItem>
    </StatusMenu>
  )
}

/**
 * A failed or paused save (another tab saved first, storage refused the write): no banner, the
 * status reads Saving paused or Couldn't save and its menu says why and holds the ways out
 * (`children`: Reload latest, Download my version, …), as a paused cloud document's does.
 */
export function SaveProblemStatusMenu({
  saveState,
  message,
  children,
}: {
  saveState?: string
  message: string
  children: ReactNode
}) {
  const text = saveStatusText(saveState)
  return (
    <StatusMenu
      label={text}
      status={
        <span
          role="status"
          className={`save-status ${saveState ?? ''}`}
          title={message}
          data-testid="save-problem-status"
        >
          <span className="save-status-text">{text}</span>
        </span>
      }
    >
      <DropdownMenuLabel className="flex items-center gap-2 font-normal text-muted-foreground">
        <TriangleAlert className="size-4" /> {text}
      </DropdownMenuLabel>
      <p className="px-2 pb-1.5 text-xs text-muted-foreground">{message}</p>
      <DropdownMenuSeparator />
      {children}
    </StatusMenu>
  )
}

/** What the app does for a paused cloud document's actions (the shown document's session). */
export interface CloudPausedActions {
  /** Reload their version: the server's latest revision replaces this one. */
  reload(): void
  /** Save a copy of mine: the shown version as a new document of the organization. */
  saveCopy(): void
  /** Download my version: the shown version as a file. */
  downloadMine(): void
  /**
   * Delete this copy (the document is in the organization's Trash): closes the document without
   * saving, then deletes its working copy from this browser.
   */
  deleteCopy(): Promise<void>
}

/** A cloud document's status (`CloudStatusText` as `status`): its organization, Download, Make local copy. */
export function CloudDocumentStatusMenu({
  cloud,
  name,
  status,
  paused,
}: {
  cloud: CloudDocumentView
  /** The document's name, for the toasts. */
  name: string
  status: ReactNode
  /** The ways out of a paused cloud document (no banner shows for it). */
  paused?: CloudPausedActions
}) {
  const { host } = cloud
  const { orgId, documentId, organizationName, state, trashed, message } = cloud.status
  const [confirm, ConfirmDialog] = useConfirm()
  // Cloud storage full in Personal offers a team workspace.
  const personal =
    state === 'storage-full' &&
    !!host.organizations().find((listing) => listing.organization.id === orgId)?.organization
      .personal
  const run = async (action: () => Promise<unknown>, done?: string) => {
    try {
      await action()
      if (done) toast.success(done)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
  }
  // A viewer's copy is paused too, but has nothing to resolve: View only says it.
  const stuck =
    paused && CLOUD_PAUSING_STATES.has(state) && state !== 'read-only' ? paused : undefined
  const deleteCopy = async () => {
    const ok = await confirm({
      title: 'Delete this copy?',
      description: `“${name}” is in the workspace’s Trash. This deletes its copy in this browser, with any changes not saved to the cloud.`,
      confirmText: 'Delete',
      destructive: true,
    })
    if (ok) await run(() => stuck!.deleteCopy(), `“${name}” was deleted from this browser.`)
  }
  return (
    <>
      <StatusMenu status={status}>
        <DropdownMenuLabel className="flex items-center gap-2 font-normal text-muted-foreground">
          <Building2 className="size-4" /> In {organizationName || 'a workspace'}
          {cloudViewOnlyReason(cloud.status, !!cloud.reviewerMode) ? ' · View only' : ''}
        </DropdownMenuLabel>
        {stuck && message && <p className="px-2 pb-1.5 text-xs text-muted-foreground">{message}</p>}
        <DropdownMenuSeparator />
        {stuck && (
          <>
            {state === 'conflict' && !trashed && (
              <DropdownMenuItem onSelect={() => stuck.reload()}>
                <RotateCcw /> Reload their version
              </DropdownMenuItem>
            )}
            {state === 'conflict' && (
              <DropdownMenuItem onSelect={() => stuck.saveCopy()}>
                <Copy /> Save a copy of mine
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onSelect={() => stuck.downloadMine()}>
              <Download /> Download my version
            </DropdownMenuItem>
            {trashed && (
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => window.setTimeout(() => void deleteCopy(), 0)}
              >
                <Trash2 /> Delete this copy…
              </DropdownMenuItem>
            )}
          </>
        )}
        {state === 'storage-full' && (
          <>
            {message && <p className="px-2 pb-1.5 text-xs text-muted-foreground">{message}</p>}
            <DropdownMenuItem
              onSelect={() =>
                window.setTimeout(() => openOrganizationSettings(orgId, 'storage'), 0)
              }
            >
              <HardDrive /> Manage storage…
            </DropdownMenuItem>
            {personal && (
              <DropdownMenuItem onSelect={() => window.setTimeout(openCreateWorkspace, 0)}>
                <Building2 /> Create team workspace…
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
          </>
        )}
        {!stuck && (
          <>
            <DropdownMenuItem onSelect={() => void run(() => host.download(orgId, documentId))}>
              <Download /> Download
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() =>
                void run(
                  () => host.makeLocalCopy(orgId, documentId),
                  `“${name}” was copied to this browser.`,
                )
              }
            >
              <HardDriveDownload /> Make local copy
            </DropdownMenuItem>
          </>
        )}
      </StatusMenu>
      {ConfirmDialog()}
    </>
  )
}
