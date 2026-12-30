/**
 * The organizations in the library dialog: the rows of a cloud document and of an organization
 * folder, shared by the smart views (each row naming its organization), an organization picked in
 * the sidebar (`CloudLocationRows`, its folders and documents) and Trash
 * (`CloudOrganizationTrashRows`); open, rename, move to folder, new folder, Download, Make local
 * copy, Trash and restore as the person's role allows (viewers open and download only, and open
 * read-only). The local rows' Move to organization and Save a copy to organization are here too.
 * Everything goes through `Platform.cloudDocuments`; without it nothing renders. A document's own
 * actions run in its row (`RowBusyTracker`): a spinner of the button's size stands in for its one
 * three-dot menu (`LibraryRowMenu`) and only that row is disabled. Each cloud document's icon
 * carries the cloud badge (`DocumentIcon`); on hover a checkbox takes its place, as on a local row
 * (`CloudRowContext.selection`).
 */
import { type ReactNode, useEffect, useState } from 'react'
import {
  BookOpen,
  Building2,
  Calculator,
  CloudUpload,
  Copy,
  CornerLeftUp,
  Download,
  Files,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  HardDriveDownload,
  History,
  LayoutTemplate,
  BookMarked,
  LayoutDashboard,
  Pencil,
  PencilRuler,
  RotateCcw,
  Trash2,
} from 'lucide-react'
import type { DocumentKind, LibraryEntry } from '../persistence/library-entry'
import type {
  CloudDocuments,
  CloudOrganizationListing,
  LocalDocumentRef,
} from '../platform/platform'
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from './components/dropdown-menu'
import { IconButton } from './components/icon-button'
import { moveToOrganizationAsking } from './move-set-to-organization'
import { useOpenProjectMove } from './project-move-dialog'
import { toast } from './components/sonner'
import { type RowCheckModifiers, TreeRow } from './components/tree-row'
import { cloudBadge, DocumentIcon } from './document-icon'
import { RenameActions, RenameField } from './rename-input'
import { RowMenu } from './row-menu'
import {
  cloudFolderContents,
  isFamilyCloudDocument,
  type LibraryLists,
  listsKind,
} from './library-places'
import { FamilyDocumentIcon } from './family-document-icon'
import type { RowBusyMap } from './row-busy'

type CloudDocument = CloudOrganizationListing['documents'][number]
type CloudFolder = CloudOrganizationListing['folders'][number]
type Role = CloudOrganizationListing['organization']['role']
type Section = 'all' | 'trash'

/**
 * A count that grows whenever the cloud documents change (links read, states, listings) while
 * `active`: a library dialog's owner reads its entries again on it, so a document moved to an
 * organization leaves the local rows at once, whichever document is open. Without a cloud: 0.
 */
export function useCloudChanges(cloud: CloudDocuments | undefined, active: boolean): number {
  const [changes, setChanges] = useState(0)
  useEffect(
    () => (active && cloud ? cloud.subscribe(() => setChanges((n) => n + 1)) : undefined),
    [cloud, active],
  )
  return changes
}

/**
 * Members and above write (C3); viewers open and download. An Estimator (PA13) writes the kinds
 * the cloud's `mayWrite` gives it: with `kind` (and `cloud`) the rule for that kind, without it
 * (folders, a choice of documents) members and above only.
 */
export const canWriteCloud = (
  role: Role,
  kind?: string,
  cloud?: Pick<CloudDocuments, 'mayWrite'> | null,
): boolean =>
  kind !== undefined && cloud?.mayWrite
    ? cloud.mayWrite(role, kind)
    : role === 'member' || role === 'admin' || role === 'owner'
/**
 * Creating, renaming and deleting the organization's folders: members and above, and an Estimator,
 * as the server's `refuseNonWriter`.
 */
export const canWriteCloudFolders = (role: Role): boolean =>
  role === 'estimator' || canWriteCloud(role)
/** Deleting a cloud document for good (only from Trash) is for admins and owners. */
export const canDeleteCloud = (role: Role): boolean => role === 'admin' || role === 'owner'

const ROLE_LABELS: Readonly<Record<Role, string>> = {
  viewer: 'Viewer',
  estimator: 'Estimator',
  member: 'Member',
  admin: 'Admin',
  owner: 'Owner',
}

/** Whether cloud document `document` is listed in `section` (as `inLibrarySection` for local rows). */
export function inCloudSection(
  document: CloudDocument,
  section: Section,
  lists: LibraryLists,
): boolean {
  // Cost books and estimates are listed where the local library lists them.
  if (!listsKind(document.kind, lists)) return false
  const trashed = document.trashedAt !== null
  if (section === 'trash') return trashed
  return !trashed
}

/**
 * The rows of one organization in one section: each folder (in its order) with its documents,
 * then the documents at the top level. A search keeps the documents whose name matches and the
 * folders holding one (a folder whose own name matches keeps all of its documents); Trash is flat.
 */
export function cloudLibraryTree(
  listing: Pick<CloudOrganizationListing, 'folders' | 'documents'>,
  section: Section,
  query: string,
  lists: LibraryLists,
): { groups: { folder: CloudFolder; documents: CloudDocument[] }[]; top: CloudDocument[] } {
  const text = query.trim().toLowerCase()
  const matches = (name: string) => name.toLowerCase().includes(text)
  const documents = listing.documents.filter((d) => inCloudSection(d, section, lists))
  if (section === 'trash') return { groups: [], top: documents.filter((d) => matches(d.name)) }
  const folders = [...listing.folders].sort((a, b) => a.position - b.position)
  const known = new Set(folders.map((folder) => folder.id))
  const groups = folders.flatMap((folder) => {
    const inside = documents.filter((d) => d.folderId === folder.id)
    const shown = matches(folder.name) ? inside : inside.filter((d) => matches(d.name))
    return !text || matches(folder.name) || shown.length ? [{ folder, documents: shown }] : []
  })
  const top = documents.filter(
    (d) => !(d.folderId !== null && known.has(d.folderId)) && matches(d.name),
  )
  return { groups, top }
}

/** "Oct 14, 14:32" in the user's clock: a document's last saved revision. */
export function modifiedText(iso: string, locale?: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

const kindIcon = (kind: DocumentKind, family = false) =>
  family ? (
    <FamilyDocumentIcon />
  ) : kind === 'pdf' ? (
    <FileText aria-label="PDF" />
  ) : kind === 'project' ? (
    <Files aria-label="Project" />
  ) : kind === 'template' ? (
    <LayoutTemplate aria-label="Template" />
  ) : kind === 'estimate' ? (
    <Calculator aria-label="Estimate" />
  ) : kind === 'cost-book' ? (
    <BookOpen aria-label="Cost book" />
  ) : kind === 'guide' ? (
    <BookMarked aria-label="Guide" />
  ) : kind === 'board' ? (
    <LayoutDashboard aria-label="Detail board" />
  ) : (
    <PencilRuler aria-label="Design" />
  )

const fail = (error: unknown) => toast.error(error instanceof Error ? error.message : String(error))

/**
 * Runs a row's action with progress in that row (`RowBusyTracker.run`): `key` the row, `label`
 * what the spinner says; `close` closes the dialog after a success.
 */
export type RunInRow = (
  key: string,
  label: string,
  action: () => Promise<boolean>,
  close?: boolean,
) => void

/** The library row key of cloud document `documentId` (local rows use their library id). */
export const cloudRowKey = (documentId: string) => `cloud:${documentId}`

/**
 * The spinner that stands in for a row's three-dot menu while the row's action runs: the same
 * `icon-xs` box (no layout shift), disabled, named by what runs ("Moving to Smith Garages…").
 */
export function RowBusyButton({ label }: { label: string }) {
  return (
    <IconButton label={label} size="icon-xs" loading disabled data-row-busy="">
      {null}
    </IconButton>
  )
}

/**
 * A library row's one action button: its three-dot menu (`RowMenu`, shown on row hover), or the
 * spinner of the action the row runs (`running`) in its place.
 */
export function LibraryRowMenu({
  label,
  disabled,
  running,
  children,
}: {
  label: string
  disabled?: boolean
  running?: string
  children: ReactNode
}) {
  if (running !== undefined) return <RowBusyButton label={running} />
  return (
    <RowMenu label={label} disabled={disabled}>
      {children}
    </RowMenu>
  )
}

/**
 * The library dialog's rename in place, shared by its local and cloud rows: one row (or folder)
 * at a time, by id (local and cloud ids never collide).
 */
export interface LibraryRename {
  id: string | null
  name: string
  setName: (name: string) => void
  start: (id: string, name: string) => void
  stop: () => void
}

/** What every cloud row of the library dialog reads: the cloud, the dialog's state and actions. */
export interface CloudRowContext {
  cloud: CloudDocuments
  activeId?: string
  disabled: boolean
  /** The dialog's busy wrapper (folders); `close` closes the dialog after a success. */
  perform: (action: () => Promise<boolean>, close?: boolean) => void
  /** The rows running an action (`cloudRowKey`) and what each runs. */
  busy: RowBusyMap
  /** Runs a document's action in its row. */
  runInRow: RunInRow
  /** Opens the working copy the cloud made (as a local row does). */
  onOpen: (id: string, kind: DocumentKind) => Promise<boolean>
  /** Renames that working copy as well. */
  onRenameLocal: (id: string, name: string, kind: DocumentKind) => Promise<boolean>
  rename: LibraryRename
  /**
   * Opens a document's version history (the person's and the agents' revisions, Restore for
   * writers); absent: not offered.
   */
  onVersionHistory?: (listing: CloudOrganizationListing, document: CloudDocument) => void
  /**
   * The dialog's checked rows, by `cloudRowKey`, shared with its local rows: each document row's
   * checkbox (on hover, as a local row's), a Shift-click range, and while several are checked a
   * row click checks. Absent: no checkboxes.
   */
  selection?: {
    selecting: boolean
    checked: (key: string) => boolean
    onChange: (key: string, checked: boolean, modifiers: RowCheckModifiers) => void
  }
  /** Asks before a cost book goes to Trash, naming what uses it; true to go ahead. */
  confirmBookTrash?: (
    listing: CloudOrganizationListing,
    document: CloudDocument,
  ) => Promise<boolean>
  /** Asks before a destructive action (Delete permanently); true to go ahead. */
  confirm: (options: {
    title: string
    description: string
    confirmText: string
    destructive: true
  }) => Promise<unknown>
}

/** Runs a cloud action through the dialog's busy wrapper; a refusal is a toast. */
const act = (ctx: CloudRowContext, action: () => Promise<unknown>, close = false) =>
  ctx.perform(async () => {
    try {
      await action()
      return true
    } catch (error) {
      fail(error)
      return false
    }
  }, close)

/** Runs a document's cloud action in its row; a refusal is a toast. */
const actOn = (
  ctx: CloudRowContext,
  document: CloudDocument,
  label: string,
  action: () => Promise<unknown>,
  close = false,
) =>
  ctx.runInRow(
    cloudRowKey(document.id),
    label,
    async () => {
      try {
        await action()
        return true
      } catch (error) {
        fail(error)
        return false
      }
    },
    close,
  )

/** New folder in an organization (the dialog's New Folder there), named in place. */
export function createCloudFolder(ctx: CloudRowContext, orgId: string): void {
  act(ctx, async () => {
    const folder = await ctx.cloud.createFolder(orgId, 'New folder')
    ctx.rename.start(folder.id, folder.name)
  })
}

/** Opens a cloud document in its row: its working copy here, made first when there is none. */
export function openCloudDocument(ctx: CloudRowContext, orgId: string, document: CloudDocument) {
  ctx.runInRow(
    cloudRowKey(document.id),
    `Opening ${document.name}…`,
    async () => {
      let opened: LocalDocumentRef
      try {
        opened = await ctx.cloud.open(orgId, document.id)
      } catch (error) {
        fail(error)
        return false
      }
      return ctx.onOpen(opened.id, opened.kind)
    },
    true,
  )
}

/**
 * What a cloud document's row is made of, for the tree row and the Cost books table alike: opening,
 * its rename field while renaming, and its menu (Move to folder, Download, Make local copy, Move to
 * Trash) or Restore and Delete permanently in Trash, as the role allows.
 */
export function cloudDocumentRowParts(
  ctx: CloudRowContext,
  listing: CloudOrganizationListing,
  document: CloudDocument,
) {
  const { cloud, rename } = ctx
  const { organization } = listing
  const orgId = organization.id
  const writable = canWriteCloud(organization.role, document.kind, cloud)
  const trashed = document.trashedAt !== null
  const local = cloud.localId(document.id)
  // This row's action, if one runs: its other actions wait, the other rows do not.
  const running = ctx.busy.get(cloudRowKey(document.id))
  const rowDisabled = ctx.disabled || running !== undefined
  const renaming = rename.id === document.id
  const renameDocument = () => {
    const next = rename.name.trim()
    if (!next || next === document.name) return rename.stop()
    actOn(ctx, document, `Renaming ${document.name}…`, async () => {
      await cloud.rename(orgId, document.id, next)
      const local = cloud.localId(document.id)
      if (local) await ctx.onRenameLocal(local, next, document.kind)
      rename.stop()
    })
  }
  const openDocument = () => openCloudDocument(ctx, orgId, document)
  const titleContent = renaming ? (
    <RenameField
      label="Document name"
      value={rename.name}
      disabled={rowDisabled}
      canAccept={!rowDisabled}
      onChange={rename.setName}
      onAccept={renameDocument}
      onCancel={rename.stop}
    />
  ) : undefined
  const actions = renaming ? (
    <RenameActions
      value={rename.name}
      acceptDisabled={rowDisabled}
      cancelDisabled={rowDisabled}
      busy={running}
      onAccept={renameDocument}
      onCancel={rename.stop}
    />
  ) : trashed ? (
    writable && (
      <LibraryRowMenu label={`${document.name} menu`} disabled={rowDisabled} running={running}>
        <DropdownMenuItem
          onSelect={() =>
            actOn(ctx, document, `Restoring ${document.name}…`, () =>
              cloud.restore(orgId, document.id),
            )
          }
        >
          <RotateCcw /> Restore
        </DropdownMenuItem>
        {canDeleteCloud(organization.role) && (
          <DropdownMenuItem
            variant="destructive"
            onSelect={() =>
              void ctx
                .confirm({
                  title: `Permanently delete ${document.name}?`,
                  description: `This removes the document from ${organization.name} for everyone. This cannot be undone.`,
                  confirmText: 'Delete permanently',
                  destructive: true,
                })
                .then((accepted) => {
                  if (accepted !== true) return
                  actOn(ctx, document, `Deleting ${document.name}…`, () =>
                    cloud.permanentlyDelete(orgId, document.id),
                  )
                })
            }
          >
            <Trash2 /> Delete permanently
          </DropdownMenuItem>
        )}
      </LibraryRowMenu>
    )
  ) : (
    <LibraryRowMenu label={`${document.name} menu`} disabled={rowDisabled} running={running}>
      {writable && (
        <DropdownMenuItem onSelect={() => rename.start(document.id, document.name)}>
          <Pencil /> Rename
        </DropdownMenuItem>
      )}
      {writable && listing.folders.length > 0 && (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <FolderInput /> Move to folder
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            {listing.folders.map((folder) => (
              <DropdownMenuItem
                key={folder.id}
                disabled={document.folderId === folder.id}
                onSelect={() =>
                  actOn(ctx, document, `Moving ${document.name} to ${folder.name}…`, () =>
                    cloud.moveToFolder(orgId, [document.id], folder.id),
                  )
                }
              >
                <Folder /> {folder.name}
              </DropdownMenuItem>
            ))}
            {document.folderId !== null && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() =>
                    actOn(ctx, document, `Moving ${document.name}…`, () =>
                      cloud.moveToFolder(orgId, [document.id], null),
                    )
                  }
                >
                  <CornerLeftUp /> Top of workspace
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      )}
      <DropdownMenuItem
        onSelect={() =>
          actOn(ctx, document, `Downloading ${document.name}…`, () =>
            cloud.download(orgId, document.id),
          )
        }
      >
        <Download /> Download
      </DropdownMenuItem>
      <DropdownMenuItem
        onSelect={() =>
          actOn(ctx, document, `Copying ${document.name} to this browser…`, async () => {
            await cloud.makeLocalCopy(orgId, document.id)
            toast.success(`“${document.name}” was copied to this browser.`)
          })
        }
      >
        <HardDriveDownload /> Make local copy
      </DropdownMenuItem>
      {ctx.onVersionHistory && cloud.versionHistory && (
        <DropdownMenuItem onSelect={() => ctx.onVersionHistory?.(listing, document)}>
          <History /> Version history
        </DropdownMenuItem>
      )}
      {writable && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              const moveToTrash = () =>
                actOn(ctx, document, `Moving ${document.name} to Trash…`, () =>
                  cloud.trash(orgId, document.id),
                )
              if (document.kind !== 'cost-book' || !ctx.confirmBookTrash) return moveToTrash()
              void ctx.confirmBookTrash(listing, document).then((accepted) => {
                if (accepted) moveToTrash()
              })
            }}
          >
            <Trash2 /> Move to Trash
          </DropdownMenuItem>
        </>
      )}
    </LibraryRowMenu>
  )
  return { actions, local, openDocument, renaming, rowDisabled, titleContent, trashed }
}

/**
 * One cloud document's row (`cloudDocumentRowParts`); its icon badged with its organization.
 * `location` (smart views) names the organization before the date, the time modified unless `date`
 * says another (SF16: Recents, the time opened).
 */
export function CloudDocumentRow({
  ctx,
  listing,
  document,
  depth,
  location,
  date,
}: {
  ctx: CloudRowContext
  listing: CloudOrganizationListing
  document: CloudDocument
  depth: number
  location?: string
  date?: string
}) {
  const { organization } = listing
  const { actions, local, openDocument, renaming, rowDisabled, titleContent, trashed } =
    cloudDocumentRowParts(ctx, listing, document)
  const modified = modifiedText(date ?? document.updatedAt)
  return (
    <TreeRow
      depth={depth}
      compact
      className="design-library-entry cloud-library-entry"
      title={document.name}
      titleContent={titleContent}
      icon={
        // The working copy's sync state when this browser has one; else the organization's.
        <DocumentIcon {...(local ? { id: local } : { cloud: cloudBadge(organization.name) })}>
          {trashed ? <Trash2 /> : kindIcon(document.kind, isFamilyCloudDocument(document))}
        </DocumentIcon>
      }
      secondary={
        local && local === ctx.activeId
          ? location
            ? `${location} · Current`
            : 'Current'
          : location
            ? [location, modified].filter(Boolean).join(' · ')
            : modified + (document.updatedByName ? ` · ${document.updatedByName}` : '')
      }
      selectable={!!ctx.selection}
      selecting={ctx.selection?.selecting}
      selected={ctx.selection?.checked(cloudRowKey(document.id)) ?? false}
      onSelectChange={(on, modifiers) =>
        ctx.selection?.onChange(cloudRowKey(document.id), on, modifiers)
      }
      // A document in Trash cannot be opened: its row checks it, as every row while some are checked.
      toggleSelectionOnRowClick={
        !!ctx.selection && (ctx.selection.selecting || trashed) && !renaming
      }
      onClick={() => {
        if (!rowDisabled && !trashed && !renaming) openDocument()
      }}
      actions={actions}
    />
  )
}

/**
 * One organization folder's row: the disclosure arrow lists its documents in place, a double-click
 * enters it (`onEnter`); rename and delete as the role allows.
 */
export function CloudFolderRow({
  ctx,
  listing,
  folder,
  documents,
  isOpen,
  onToggleOpen,
  onEnter,
  depth = 0,
}: {
  ctx: CloudRowContext
  listing: CloudOrganizationListing
  folder: CloudFolder
  documents: readonly CloudDocument[]
  isOpen: boolean
  onToggleOpen: () => void
  onEnter?: () => void
  depth?: number
}) {
  const { cloud, rename, disabled } = ctx
  const orgId = listing.organization.id
  const writable = canWriteCloudFolders(listing.organization.role)
  const renaming = rename.id === folder.id
  const renameFolder = () =>
    act(ctx, async () => {
      const next = rename.name.trim()
      if (next && next !== folder.name) await cloud.renameFolder(orgId, folder.id, next)
      rename.stop()
    })
  return (
    <TreeRow
      depth={depth}
      compact
      className="design-library-folder cloud-library-folder"
      title={folder.name}
      titleContent={
        renaming ? (
          <RenameField
            label="Folder name"
            value={rename.name}
            disabled={disabled}
            canAccept={!disabled}
            onChange={rename.setName}
            onAccept={renameFolder}
            onCancel={rename.stop}
          />
        ) : undefined
      }
      icon={isOpen ? <FolderOpen /> : <Folder />}
      secondary={String(documents.length)}
      expandable
      isOpen={isOpen}
      onToggleOpen={onToggleOpen}
      onDoubleClick={onEnter}
      active={false}
      rowProps={{ 'data-library-folder': folder.id }}
      actions={
        renaming ? (
          <RenameActions
            value={rename.name}
            acceptDisabled={disabled}
            cancelDisabled={disabled}
            onAccept={renameFolder}
            onCancel={rename.stop}
          />
        ) : (
          writable && (
            <LibraryRowMenu label={`Folder ${folder.name} menu`} disabled={disabled}>
              <DropdownMenuItem onSelect={() => rename.start(folder.id, folder.name)}>
                <Pencil /> Rename folder
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => act(ctx, () => cloud.deleteFolder(orgId, folder.id))}
              >
                <Trash2 /> Delete folder
              </DropdownMenuItem>
            </LibraryRowMenu>
          )
        )
      }
    >
      {documents.map((document) => (
        <CloudDocumentRow
          key={document.id}
          ctx={ctx}
          listing={listing}
          document={document}
          depth={depth + 1}
        />
      ))}
    </TreeRow>
  )
}

/**
 * An organization picked in the sidebar: its real folders with their documents (the dialog draws
 * the smart folder rows above them), or the documents of the folder entered (`folderId`), with the
 * listing's loading, error and empty states. `flat`: the dialog lists a smart folder or a search's
 * documents itself, only the states are here. `filled`: the dialog has listed rows above, so the
 * location is not empty. Folders closed in place are `closed`.
 */
export function CloudLocationRows({
  ctx,
  listing,
  folderId,
  query,
  lists,
  closed,
  onToggleFolder,
  onEnterFolder,
  flat,
  filled,
  emptyText,
}: {
  ctx: CloudRowContext
  listing: CloudOrganizationListing
  folderId: string | null
  query: string
  lists: LibraryLists
  closed: readonly string[]
  onToggleFolder: (id: string) => void
  onEnterFolder: (id: string) => void
  flat: boolean
  filled: boolean
  /** What to say with nothing listed, in place of this list's own words. */
  emptyText?: string
}) {
  const inFolder = !flat && folderId !== null && listing.folders.some((f) => f.id === folderId)
  const tree = flat
    ? { groups: [], top: [] }
    : inFolder
      ? { groups: [], top: cloudFolderContents(listing, folderId, query, lists) }
      : { groups: cloudLibraryTree(listing, 'all', '', lists).groups, top: [] }
  const count = tree.groups.length + tree.top.length + (filled ? 1 : 0)
  return (
    <>
      {listing.state === 'loading' && !listing.documents.length && (
        <p className="panel-empty">Loading…</p>
      )}
      {listing.state === 'error' && <p className="panel-empty">{listing.error}</p>}
      {tree.groups.map(({ folder, documents }) => (
        <CloudFolderRow
          key={folder.id}
          ctx={ctx}
          listing={listing}
          folder={folder}
          documents={documents}
          isOpen={!!query.trim() || !closed.includes(folder.id)}
          onToggleOpen={() => onToggleFolder(folder.id)}
          onEnter={() => onEnterFolder(folder.id)}
        />
      ))}
      {tree.top.map((document) => (
        <CloudDocumentRow
          key={document.id}
          ctx={ctx}
          listing={listing}
          document={document}
          depth={0}
        />
      ))}
      {listing.state === 'ready' && !count && (
        <p className="panel-empty">
          {emptyText ??
            (query.trim()
              ? 'No matching documents.'
              : inFolder
                ? 'This folder is empty.'
                : `No documents in ${listing.organization.name} yet.`)}
        </p>
      )}
    </>
  )
}

/**
 * One organization's trashed documents under its name, in the library's Trash (LF-1 keeps the
 * Trash of before the sidebar; LF-2 merges it into one list with a Location column).
 */
export function CloudOrganizationTrashRows({
  ctx,
  listing,
  query,
  lists,
}: {
  ctx: CloudRowContext
  listing: CloudOrganizationListing
  query: string
  lists: LibraryLists
}) {
  const { organization } = listing
  const [open, setOpen] = useState(true)
  const { top } = cloudLibraryTree(listing, 'trash', query, lists)
  return (
    <TreeRow
      compact
      className="cloud-library-organization"
      title={organization.name}
      ariaLabel={`Workspace ${organization.name}`}
      icon={<Building2 />}
      secondary={
        listing.state === 'loading'
          ? 'Loading…'
          : listing.state === 'error'
            ? 'Not available'
            : `${ROLE_LABELS[organization.role]} · ${top.length}`
      }
      description={listing.error}
      expandable
      isOpen={open}
      onToggleOpen={() => setOpen((value) => !value)}
      active={false}
    >
      {listing.state === 'error' && <p className="panel-empty">{listing.error}</p>}
      {top.map((document) => (
        <CloudDocumentRow
          key={document.id}
          ctx={ctx}
          listing={listing}
          document={document}
          depth={1}
        />
      ))}
      {listing.state === 'ready' && !top.length && (
        <p className="panel-empty pl-6">Trash is empty.</p>
      )}
    </TreeRow>
  )
}

/**
 * A local row's cloud entries, for its three-dot menu: Move to organization and Save a copy to
 * organization, each a submenu of the organizations where the person can create documents.
 * Nothing without one. The action runs in the row (`runInRow`, keyed by the entry's id).
 */
export function LocalCloudMenuItems({
  cloud,
  entry,
  runInRow,
  confirm,
}: {
  cloud: CloudDocuments
  entry: LibraryEntry
  /** Runs the action in this row (`key` the entry's id). */
  runInRow: RunInRow
  /** Asks before a set moves with its members (Move members to organization, owner decision 5). */
  confirm: Parameters<typeof moveToOrganizationAsking>[3]
}) {
  const openProjectMove = useOpenProjectMove()
  // A takeoff guide goes only where the person is an admin or owner (TG2: admins write guides).
  const targets = cloud
    .organizations()
    .filter((o) =>
      entry.kind === 'guide'
        ? canDeleteCloud(o.organization.role)
        : canWriteCloud(o.organization.role, entry.kind, cloud),
    )
  // The Company directory syncs on its own (one per organization), never moved by hand. Detail
  // boards are cloud documents since `BA-6`.
  if (!targets.length || entry.kind === 'directory') return null
  const ref: LocalDocumentRef = { id: entry.id, kind: entry.kind }
  // A project moves through the Move project dialog (references, storage, progress).
  const projectMove = entry.kind === 'project' ? openProjectMove : null
  const run = (label: string, action: () => Promise<unknown>, done: string) =>
    runInRow(entry.id, label, async () => {
      try {
        if ((await action()) === false) return false
        toast.success(done)
        return true
      } catch (error) {
        fail(error)
        return false
      }
    })
  return (
    <>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <CloudUpload /> Move to workspace
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {targets.map(({ organization }) => (
            <DropdownMenuItem
              key={organization.id}
              onSelect={() =>
                projectMove
                  ? projectMove({ projectId: entry.id, targetId: organization.id })
                  : run(
                      `Moving to ${organization.name}…`,
                      () =>
                        moveToOrganizationAsking(
                          cloud,
                          ref,
                          organization.id,
                          confirm,
                          organization.name,
                        ),
                      `“${entry.name}” was moved to ${organization.name}.`,
                    )
              }
            >
              <Building2 /> {organization.name}
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <Copy /> Save a copy to workspace
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {targets.map(({ organization }) => (
            <DropdownMenuItem
              key={organization.id}
              onSelect={() =>
                run(
                  `Saving a copy to ${organization.name}…`,
                  () => cloud.saveCopyToOrganization(ref, organization.id),
                  `A copy of “${entry.name}” was saved to ${organization.name}.`,
                )
              }
            >
              <Building2 /> {organization.name}
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    </>
  )
}
