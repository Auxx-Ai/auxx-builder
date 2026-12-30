import { Kbd } from './components/kbd'
import { cn } from './lib/utils'
import { newWindowOffered, openInNewWindow, windowTargetOf } from '../shell/document-windows'
import {
  type MouseEvent,
  type ReactNode,
  useCallback,
  useState,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react'
import type { CloudOrganizationListing } from '../platform/platform'
import { useCloudDocumentsHost, usePlatform } from '../platform/platform-context'
import {
  CloudDocumentRow,
  cloudDocumentRowParts,
  CloudLocationRows,
  CloudOrganizationTrashRows,
  type CloudRowContext,
  canDeleteCloud,
  canWriteCloud,
  canWriteCloudFolders,
  cloudLibraryTree,
  cloudRowKey,
  createCloudFolder,
  openCloudDocument,
  LibraryRowMenu,
  LocalCloudMenuItems,
  type LibraryRename,
  modifiedText,
  type RunInRow,
} from './cloud-library'
import { useRowBusy } from './row-busy'
import { useCheckRange } from './row-selection'
import { prefetchDocumentApp } from '../shell/app-prefetch'
import type { DocumentKind, LibraryEntry, LibraryFolder } from '../persistence/library-entry'
import { InputGroup, InputGroupAddon, InputGroupInput } from './components/input-group'
import { ScrollArea } from './components/scroll-area'
import { EmptySection } from './components/section'
import { toast } from './components/sonner'
import { Button } from './components/button'
import { DialogNav } from './components/dialog-nav'
import { TooltipProvider } from './components/tooltip'
import { RowSelectionBar } from './components/row-selection-bar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from './components/dropdown-menu'
import { type RowCheckModifiers, RowLead, TreeRow } from './components/tree-row'
import { useConfirm } from './hooks/use-confirm'
import { UnreadableGroup } from './library/unreadable-group'
import { moveToOrganizationAsking } from './move-set-to-organization'
import { useCloudWriteTargets } from './move-to-organization-dialog'
import { useOpenProjectMove } from './project-move-dialog'
import { newProjectPlace } from './project-saved-in'
import { isSetCandidateKind } from '../persistence/set-members'
import {
  AppWindow,
  Archive,
  ArchiveRestore,
  BookOpen,
  Building2,
  Calculator,
  ChevronDown,
  CloudUpload,
  Import,
  Plus,
  Files,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  CornerLeftUp,
  PencilRuler,
  Trash2,
  Copy,
  RotateCcw,
  Pencil,
  LayoutTemplate,
  LayoutDashboard,
  RefreshCw,
  Star,
  Download,
  Columns2,
  FolderKanban,
} from 'lucide-react'
import { SidebarIcon } from './icons/sidebar-icon'
import { useFileDropTarget } from '../shell/ui/file-drop/targets'
import { moveTargetsToProject, newProjectFromTargets, useLibraryProjects } from './library-projects'
import { ProjectLocationChipView } from './project-location-chip'
import { useProjectLocations } from './project-locations'
import { EditorDialog, DialogActions } from './editor-dialog-frame'
import { VersionHistoryDialog } from './version-history-dialog'
import { RenameActions, RenameField } from './rename-input'
import { LibraryBreadcrumb } from './library-breadcrumb'
import {
  availablePlace,
  BID_STATUS_LABELS,
  costBookGroups,
  costBookTrashWarning,
  newMenuOrder,
  newRowInFolder,
  isFamilyCloudDocument,
  isFamilyEntry,
  canGoBack,
  canGoForward,
  currentLocation,
  folderContents,
  goBack,
  goForward,
  isLocationPlace,
  isProjectMemberKind,
  isSmartView,
  isTemplateEntry,
  type LibraryItem,
  type LibraryProjectSummary,
  projectContents,
  type LibraryLists,
  type LibraryLocation,
  type LibraryPlace,
  libraryCrumbs,
  libraryItemKey,
  cloudFolderContents,
  librarySidebar,
  listingWithoutRevisions,
  liveEstimateIds,
  LOCATION_SEARCH,
  locationSmartFolders,
  localPlaceEntries,
  localPlaceLabel,
  navigate,
  offersAllWorkspaces,
  placeLocation,
  placeOrgId,
  smartFolderEntries,
  smartFolderItems,
  smartFolderOf,
  startNav,
  workspaceLibrary,
} from './library-places'
import { useLibraryAllWorkspaces } from './library-all-workspaces'
import { useActiveWorkspace } from '../shell/active-workspace'
import { Switch } from './components/switch'
import { LibraryPlaceSelect, LibrarySidebar, placeIcon } from './library-sidebar'
import { DialogSidebarColumn } from './dialog-sidebar'
import { rememberedRecentDocuments, rememberedRecentOpenedAt } from './recent-documents'
import { CostBooksTable } from './library-cost-books-table'
import { exportProjectArchive, projectArchivesAvailable } from './project-home/project-archive'
import {
  ImportProjectArchiveMenuItem,
  LentAddToProjectDialog,
  projectModeOffered,
} from './project-home/project-mode-actions'
import { SearchClearButton } from './components/search-clear'
import { FAMILY_DOCUMENT_LABEL } from './family-document-icon'
import { entryIcon } from './library/entry-icon'
import { bidTotal } from './library/bid-total'
import { libraryTree } from './library/library-tree'
import {
  useLibraryBuilderParts,
  type UseLibraryBuilder,
  useNoLibraryBuilder,
} from './library/builder-parts'

export type { LibraryPlace } from './library-places'

const kindNoun = (kind: DocumentKind) =>
  kind === 'pdf'
    ? 'PDF'
    : kind === 'project' || kind === 'template' || kind === 'estimate' || kind === 'guide'
      ? kind
      : kind === 'cost-book'
        ? 'cost book'
        : kind === 'board'
          ? 'detail board'
          : kind === 'directory'
            ? 'company directory'
            : 'design'

/** One thing the library's New menu makes (SF13), and the button an empty place shows for it. */
interface NewEntry {
  kind: DocumentKind
  /** New › 3D family (FL37): a design of the family role. */
  role?: 'family'
  key: string
  icon: ReactNode
  /** The New menu's row. */
  label: string
  /** The empty place's button ("New estimate"). */
  action: string
  /** Why it cannot run now; it shows disabled with this as its tooltip. */
  disabledTitle?: string
  run: () => void
}

/** The Estimator's part of the library (`ES-1`): Estimates, Bids, Cost books, New › Estimate and Cost book. */
export interface LibraryEstimatorActions {
  /**
   * New › Estimate or Cost book (the library closes; the Estimator's New dialog opens). `from`: the
   * place the library showed, where a cancelled New dialog takes the person back to.
   */
  onNew(kind: 'estimate' | 'cost-book', from: LibraryPlace): void
  /** New › Cost book from company data… (the Estimator's import of company files). */
  onCompanyData?(): void
}

/**
 * How a confirmation names `entries`: one by its name and kind, several by their count
 * ("3 designs"; "3 documents" when the kinds differ).
 */
export function librarySubject(entries: readonly LibraryEntry[]): {
  name: string
  noun: string
  several: boolean
} {
  const [first] = entries
  if (entries.length === 1 && first)
    return { name: first.name, noun: kindNoun(first.kind), several: false }
  const oneKind = first && entries.every((entry) => entry.kind === first.kind)
  const noun = oneKind ? `${kindNoun(first.kind)}s` : 'documents'
  return { name: `${entries.length} ${noun}`, noun, several: true }
}

/** What the library dialog does with folders (`LibraryStore`'s folder methods, wrapped by its owner). */
export interface LibraryFolderActions {
  list: readonly LibraryFolder[]
  /** The new folder, or null when it could not be created. */
  create: (name: string) => Promise<LibraryFolder | null>
  rename: (id: string, name: string) => Promise<boolean>
  /** Deletes a folder; its documents go to the top of the library. */
  remove: (id: string) => Promise<boolean>
  /** Lists documents in a folder, or at the top of the library (null). */
  move: (ids: readonly string[], folderId: string | null) => Promise<boolean>
}
const NO_FOLDERS: readonly LibraryFolder[] = []
type CloudDocument = CloudOrganizationListing['documents'][number]
/** A cloud document of the list with its organization's listing (a checked cloud row). */
type CloudPick = { listing: CloudOrganizationListing; document: CloudDocument }
const NO_ORGANIZATIONS: readonly CloudOrganizationListing[] = []
const noSubscription = () => () => {}

/**
 * What the library does with PDF templates; Rename, Move to folder and Delete go through the
 * dialog's kind-neutral actions.
 */
export interface LibraryTemplateActions {
  /** The labels of a template's sections (its chips), by id. */
  sections(id: string): readonly string[]
  /** New template from PDF… (the PDF open in the app); null: no PDF is open. */
  newFromPdf: (() => void) | null
  duplicate(id: string): Promise<boolean>
  /** Update from current PDF…; null: no PDF is open. */
  updateFromPdf: ((id: string) => void) | null
  /** Marks a template the default for new PDFs, or none (null). */
  setDefault(id: string | null): Promise<boolean>
  /** Export `.auxx`. */
  exportAuxx(id: string): Promise<boolean>
}
/**
 * The library as a picker (Insert › Load family…, F-1 decision 1): the opening place only (no
 * sidebar, no New, no row menus), every row with its check box, a click on a row checking it, and
 * the confirm button in the footer instead of Done.
 */
export interface LibraryPicker {
  title: string
  description: string
  /**
   * What a row says and allows: `note` at its end ("rev 3"), `refusal` (it cannot be checked;
   * its tooltip), `action` (a button on the row, such as Open family).
   */
  row(item: LibraryItem): {
    note?: string
    refusal?: string | null
    action?: { label: string; run: () => void }
  }
  /** The confirm button's label for `count` checked rows ("Load (3)"). */
  confirmLabel(count: number): string
  /** The checked rows that can be picked, in list order; true closes the dialog. */
  onPick(items: readonly LibraryItem[]): Promise<boolean>
}
const NO_PDF_OPEN = 'Open a PDF first.'
const CHIP = 'rounded-sm border px-1 text-[10px] leading-4 text-muted-foreground'

interface DesignLibraryProps {
  entries: readonly LibraryEntry[]
  activeId?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The place shown when the dialog opens: Designs in the design app, PDFs in the PDF app. */
  initialView?: LibraryPlace
  onOpen: (id: string, kind: DocumentKind) => Promise<boolean>
  onRestore: (id: string, kind: DocumentKind) => Promise<boolean>
  onPermanentDelete: (id: string, kind: DocumentKind) => Promise<boolean>
  /**
   * Several local documents (Delete all, a selection), in one write: one by one takes seconds each
   * in a large library. Absent: `onPermanentDelete` for each.
   */
  onPermanentDeleteMany?: (ids: readonly string[]) => Promise<boolean>
  onTrash: (id: string, kind: DocumentKind) => Promise<boolean>
  onRename: (id: string, name: string, kind: DocumentKind) => Promise<boolean>
  /** Duplicates a design; absent: no Duplicate (the PDF app). */
  onDuplicate?: (id: string) => Promise<boolean>
  /** Switches to the New Design dialog (New › Design). */
  onNewDesign: () => void
  /** New › PDF: the PDF app's New PDF dialog (the library closes); absent: not offered. */
  onNewPdf?: () => void
  /** New › Detail board: a new board opens in the PDF app. */
  onNewBoard?: () => void
  /** Import: picks a design or PDF file to import (the app's own Import); absent: no button. */
  onImport?: () => void
  /** PDF documents are listed and opened (not in the embed). */
  pdfs?: boolean
  /**
   * Sets are listed in their own view and handed to `onOpen` with kind `set`; only where the caller
   * can open them. Absent: sets are not listed.
   */
  sets?: boolean
  busy?: boolean
  /** The library's folders and their actions; absent: no folders (documents are listed flat). */
  folders?: LibraryFolderActions
  /** PDF templates and takeoff guides are listed, templates with their menu; absent: not listed (the embed). */
  templates?: LibraryTemplateActions
  /**
   * Shows a PDF in a tile beside the open design (IL-8 step 3): Open beside on PDF rows; absent
   * (no design open, the PDF app): no button.
   */
  onOpenBeside?: (id: string) => Promise<boolean>
  /**
   * Add to project… on PDF, design and estimate rows (a set holds all three, set schemas 2 and 3);
   * absent: not offered.
   */
  onAddToSet?: (entry: LibraryEntry) => void
  /**
   * Archive and Unarchive on set rows (sets dialog): `archived` true archives the set (it moves to
   * Archived sets), false brings it back; absent: not offered.
   */
  onArchiveSet?: (id: string, archived: boolean) => Promise<boolean>
  /**
   * The Estimator's estimates and cost books are listed (Estimates, Bids, Cost books) and New offers
   * them; absent: not listed (the embed).
   */
  estimates?: LibraryEstimatorActions
  /** The library as a picker (`LibraryPicker`); absent: the library itself. */
  picker?: LibraryPicker
}

/**
 * The library of every kind (PDF editor plan), as a Finder-style dialog: a sidebar of smart folders
 * (Favorites, Documents, Resources; the same in every app but the embed), with the cloud the
 * locations (this browser, then each organization), and Trash; the shown place in the main area
 * under a breadcrumb bar (Back, Forward, Location › Folder). A smart view lists the matching
 * documents of every location, flat and newest first, each naming its location; a location shows
 * its smart folders as rows with counts (a double-click enters one: Location › Cost books, that
 * location's alone, SF8) and its real folders as tree rows (the arrow opens one in place, a
 * double-click enters it), with no loose documents, and a search there lists the matching documents
 * flat (SF9). Without the cloud there are no locations: the kind views show this browser's folders
 * (SF14). Below 40rem the sidebar is a select in the search field.
 *
 * A click on a row opens it (a PDF leaves the design app for the PDF route, the caller's
 * `onOpen`); with rows checked, and in Trash, it checks the row instead, and a bar over the foot of
 * the list acts on every checked local row. Duplicate is for designs only (absent without
 * `onDuplicate`, the PDF app). Without `pdfs` (the embed) PDF documents are not listed.
 */
export function DesignLibrary(props: DesignLibraryProps) {
  // The builder's part loads on its own (`builder-parts.ts`); the library shows once it is there.
  const useBuilder = useLibraryBuilderParts()
  return useBuilder && <DesignLibraryBody {...props} useBuilder={useBuilder} />
}

function DesignLibraryBody({
  entries,
  activeId,
  open,
  onOpenChange,
  initialView = 'designs',
  onOpen,
  onRestore,
  onPermanentDelete,
  onPermanentDeleteMany,
  onTrash,
  onDuplicate,
  onRename,
  onNewDesign,
  onNewPdf,
  onNewBoard,
  onImport,
  pdfs = true,
  sets = false,
  busy = false,
  folders,
  templates,
  onOpenBeside,
  onAddToSet,
  onArchiveSet,
  estimates,
  picker,
  useBuilder,
}: DesignLibraryProps & {
  /** The builder's part, the same for as long as the library is mounted (it is a hook). */
  useBuilder: UseLibraryBuilder
}) {
  // The signed-in person's organizations: the sidebar's Locations.
  const cloud = useCloudDocumentsHost()
  const projectWorkspaces = useCloudWriteTargets('project')
  const platform = usePlatform()
  // Add to project… of a PDF into a project's sheets (the lent dialog): its library id.
  const [addToProjectId, setAddToProjectId] = useState<string | null>(null)
  const closeAddToProject = useCallback(() => setAddToProjectId(null), [])
  const { target } = platform
  const organizations = useSyncExternalStore(
    cloud ? cloud.subscribe.bind(cloud) : noSubscription,
    () => cloud?.organizations() ?? NO_ORGANIZATIONS,
  )
  useEffect(() => {
    if (open && cloud) void cloud.refresh()
  }, [open, cloud])
  // Without the builder (the open Auxx PDF) its documents and New rows are left out.
  const designs = useBuilder !== useNoLibraryBuilder
  const lists: LibraryLists = {
    ...{ designs, pdfs, sets },
    ...{ templates: !!templates, estimates: !!estimates },
  }
  // Recents and the smart views list the window's workspace unless All workspaces is on (WS13);
  // the choice is remembered per browser (`library-all-workspaces.ts`).
  const workspace = useActiveWorkspace()
  const [allWorkspaces, setAllWorkspaces] = useLibraryAllWorkspaces()
  // Projects first: the projects with their members, each document's home.
  const projectsOn = pdfs && sets
  const { projects, homes, owned } = useLibraryProjects(
    projectsOn ? platform.library : undefined,
    entries,
    open && projectsOn,
  )
  // Where each project lives, its row's icon (empty without a cloud).
  const projectLocations = useProjectLocations(projects, entries)
  const localLabel = localPlaceLabel(
    target === 'desktop',
    typeof navigator === 'undefined' ? '' : navigator.userAgent,
  )
  const sidebar = librarySidebar({
    lists,
    cloud: !!cloud,
    organizations: organizations.map((listing) => listing.organization),
    localLabel,
  })
  const placeLabel = (place: LibraryPlace) =>
    sidebar.find((entry) => entry.place === place)?.label ?? ''
  const [nav, setNav] = useState(() => startNav(initialView))
  useEffect(() => {
    if (open) setNav(startNav(initialView))
  }, [open, initialView])
  const asked = currentLocation(nav)
  // A place no longer listed (an organization left, signed out) shows the opening view.
  const place = availablePlace(asked.place, sidebar, initialView, designs ? 'designs' : 'pdfs')
  const orgId = placeOrgId(place)
  const listedOrganization = orgId
    ? organizations.find((candidate) => candidate.organization.id === orgId)
    : undefined
  // A saved revision whose estimate reaches it is no document of its own, in a real folder either
  // (SF7). Asked of the whole library: a view narrowed to a workspace may not hold the estimate.
  const liveEstimates = useMemo(
    () => liveEstimateIds(entries, organizations),
    [entries, organizations],
  )
  const listing =
    listedOrganization && listingWithoutRevisions(listedOrganization, entries, liveEstimates)
  // The location shown, and the smart folder entered in it (SF8): that location alone, so All
  // workspaces is not offered there (`offersAllWorkspaces`) and it reads the whole library.
  const locationScope = isLocationPlace(place) ? place : null
  const locationSmartId = locationScope && asked.place === place ? asked.smart : null
  const locationSmart = locationSmartId && smartFolderOf(locationSmartId)
  // The switch shows where it changes something; where it is not offered the views are the
  // workspace's (with only Personal, that is everything).
  const allOffered = offersAllWorkspaces({
    cloud: !!cloud,
    place,
    organizations: organizations.map((candidate) => candidate.organization),
    workspace,
  })
  const scoped = workspaceLibrary(
    { entries, organizations: cloud ? organizations : NO_ORGANIZATIONS },
    allOffered && allWorkspaces ? null : workspace,
  )
  const go = (to: LibraryLocation) => setNav((before) => navigate(before, to))
  const [renaming, setRenaming] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [checked, setChecked] = useState<readonly string[]>([])
  /** The folders shown closed; a search opens every folder it lists. */
  const [closed, setClosed] = useState<readonly string[]>([])
  /** The project rows opened in place. */
  const [openProjects, setOpenProjects] = useState<readonly string[]>([])
  const toggleFolder = (id: string) =>
    setClosed((before) =>
      before.includes(id) ? before.filter((other) => other !== id) : [...before, id],
    )
  /**
   * A location's smart folder rows opened in place (`<place>:<folder id>`). Closed until opened:
   * they overlap (Unfiled holds what the kind rows hold), so all open would list documents twice.
   */
  const [openSmart, setOpenSmart] = useState<readonly string[]>([])
  const toggleSmart = (key: string) =>
    setOpenSmart((before) =>
      before.includes(key) ? before.filter((other) => other !== key) : [...before, key],
    )
  const folderList = folders?.list ?? NO_FOLDERS
  // The folder entered, while it exists. A project entered from Projects is the location's folder
  // `project:<id>`.
  const projectFolders = useMemo(
    () => projects.map((project) => ({ id: `project:${project.id}`, name: project.name })),
    [projects],
  )
  const folderId =
    asked.place !== place || asked.folderId === null
      ? null
      : (listing ? listing.folders : [...folderList, ...projectFolders]).some(
            (f) => f.id === asked.folderId,
          )
        ? asked.folderId
        : null
  const enteredProject: LibraryProjectSummary | undefined =
    (place === 'sets' || locationSmartId === 'sets' || locationSmartId === 'archived') &&
    folderId?.startsWith('project:')
      ? projects.find((project) => `project:${project.id}` === folderId)
      : undefined
  /** Enters a project: inside the location's Projects when there (its crumbs), else Projects. */
  const enterProject = (id: string) =>
    go({
      place: locationSmartId ? place : 'sets',
      smart: locationSmartId,
      folderId: `project:${id}`,
    })
  const shownKey = `${place}/${locationSmartId ?? ''}/${folderId ?? ''}`
  // A project just made is named in place once its view shows (New project).
  const renameNext = useRef<{ id: string; name: string } | null>(null)
  const mainRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const next = renameNext.current
    renameNext.current = null
    if (next) setName(next.name)
    setRenaming(next?.id ?? null)
    setChecked([])
  }, [open, shownKey])
  const [query, setQuery] = useState('')
  const [confirm, ConfirmDialog] = useConfirm()
  // A project moves through the Move project dialog (references, storage, progress).
  const openProjectMove = useOpenProjectMove()
  const [pending, setPending] = useState(false)
  // The version history open from a cloud document's menu.
  const [versionHistory, setVersionHistory] = useState<{
    orgId: string
    role: CloudOrganizationListing['organization']['role']
    document: CloudOrganizationListing['documents'][number]
  } | null>(null)
  const disabled = busy || pending
  // The local rows: the whole dialog's busy state; a row adds its own (`rowBusy`).
  const rowsDisabled = disabled
  const perform = async (action: () => Promise<boolean>, close = false) => {
    setPending(true)
    try {
      if ((await action()) && close) onOpenChange(false)
    } finally {
      setPending(false)
    }
  }
  // A row's cloud action runs in its row: its spinner, its actions disabled, the dialog usable.
  const { busy: rowBusy, tracker } = useRowBusy()
  const runInRow: RunInRow = (key, label, action, close = false) =>
    void tracker.run(key, label, action).then((ok) => {
      if (ok && close) onOpenChange(false)
    })
  const libraryRename: LibraryRename = {
    id: renaming,
    name,
    setName,
    start: (id, value) => {
      setName(value)
      setRenaming(id)
    },
    stop: () => setRenaming(null),
  }
  const cloudRows: CloudRowContext | null = cloud
    ? {
        cloud,
        activeId,
        disabled,
        perform: (action, close) => void perform(action, close),
        busy: rowBusy,
        runInRow,
        onOpen,
        onRenameLocal: onRename,
        rename: libraryRename,
        confirm,
        confirmBookTrash: (bookListing, document) =>
          confirmTrash([], [{ listing: bookListing, document }]),
        onVersionHistory: (listing, document) =>
          setVersionHistory({
            orgId: listing.organization.id,
            role: listing.organization.role,
            document,
          }),
      }
    : null
  const recents = useMemo(
    () => (open ? rememberedRecentDocuments() : []),
    // Read again with every new list (a document opened elsewhere since).
    [open, entries],
  )
  // When each was opened (SF16): what Recents' rows show, the time modified without one.
  const recentsOpenedAt = useMemo(
    () => (open ? rememberedRecentOpenedAt() : new Map<string, string>()),
    [open, entries],
  )
  const rename = (entry: LibraryEntry) =>
    void perform(async () => {
      const ok = await onRename(entry.id, name.trim(), entry.kind)
      if (ok) setRenaming(null)
      return ok
    })
  /** Runs `action` on each of `targets` in turn, stopping at the first that fails. */
  const each = async (
    targets: readonly LibraryEntry[],
    action: (entry: LibraryEntry) => Promise<boolean>,
  ) => {
    for (const entry of targets) if (!(await action(entry))) return false
    setChecked((ids) => ids.filter((id) => !targets.some((entry) => entry.id === id)))
    return true
  }
  /** Permanently deletes local `targets`, several in one write where it can; those done are unchecked. */
  const deleteLocal = async (targets: readonly LibraryEntry[]) => {
    if (!onPermanentDeleteMany || targets.length < 2)
      return each(targets, (entry) => onPermanentDelete(entry.id, entry.kind))
    if (!(await onPermanentDeleteMany(targets.map((entry) => entry.id)))) return false
    setChecked((ids) => ids.filter((id) => !targets.some((entry) => entry.id === id)))
    return true
  }
  /**
   * Runs `run` on each checked cloud document in turn (the selection bar), stopping at the first
   * refusal (a toast); the documents done are unchecked.
   */
  const eachCloud = async (
    targets: readonly CloudPick[],
    run: (orgId: string, documentId: string) => Promise<unknown>,
  ) => {
    for (const { listing, document } of targets)
      try {
        await run(listing.organization.id, document.id)
      } catch (error) {
        toast.error(error instanceof Error ? error.message : `Could not change ${document.name}.`)
        return false
      }
    const keys = new Set(targets.map(({ document }) => cloudRowKey(document.id)))
    setChecked((ids) => ids.filter((id) => !keys.has(id)))
    return true
  }
  /** How a confirmation names checked local `targets` and cloud `remote` together. */
  const subjectOf = (targets: readonly LibraryEntry[], remote: readonly CloudPick[]) => {
    const count = targets.length + remote.length
    if (!remote.length) return librarySubject(targets)
    if (count === 1)
      return {
        name: remote[0].document.name,
        noun: kindNoun(remote[0].document.kind),
        several: false,
      }
    return { name: `${count} documents`, noun: 'documents', several: true }
  }
  const restore = (targets: readonly LibraryEntry[], remote: readonly CloudPick[] = []) =>
    void perform(
      async () =>
        (await each(targets, (entry) => onRestore(entry.id, entry.kind))) &&
        (!cloud || eachCloud(remote, (orgId, id) => cloud.restore(orgId, id))),
    )
  const duplicate = (targets: readonly LibraryEntry[]) =>
    void perform(() => each(targets, (entry) => onDuplicate?.(entry.id) ?? Promise.resolve(false)))
  /** Asks before `targets` and `remote` go to Trash, warning of what uses any cost books among them. */
  const confirmTrash = async (targets: readonly LibraryEntry[], remote: readonly CloudPick[]) => {
    const { name, noun, several } = subjectOf(targets, remote)
    const books: LibraryItem[] = [
      ...targets
        .filter((entry) => entry.kind === 'cost-book')
        .map((entry): LibraryItem => ({ source: 'local', entry, modified: null })),
      ...remote
        .filter(({ document }) => document.kind === 'cost-book')
        .map(
          ({ listing, document }): LibraryItem => ({
            source: 'cloud',
            listing,
            document,
            modified: document.updatedAt,
          }),
        ),
    ]
    const warning = costBookTrashWarning(
      costBookGroups(books, { entries, organizations, projects }).flatMap(({ rows }) => rows),
    )
    return (
      (await confirm({
        title: `Move ${name} to Trash?`,
        description:
          warning ?? `You can restore ${several ? 'these' : 'this'} ${noun} from Trash later.`,
        confirmText: 'Move to Trash',
        destructive: true,
      })) === true
    )
  }
  const trash_ = (targets: readonly LibraryEntry[], remote: readonly CloudPick[] = []) =>
    void perform(async () => {
      const accepted = await confirmTrash(targets, remote)
      return (
        accepted &&
        (await each(targets, (entry) => onTrash(entry.id, entry.kind))) &&
        (!cloud || eachCloud(remote, (orgId, id) => cloud.trash(orgId, id)))
      )
    })
  const permanentlyDelete = (targets: readonly LibraryEntry[], remote: readonly CloudPick[] = []) =>
    void perform(async () => {
      const { name, noun } = subjectOf(targets, remote)
      const accepted = await confirm({
        title: `Permanently delete ${name}?`,
        description: remote.length
          ? `This removes the ${noun} for good, from your workspaces for everyone. This cannot be undone.`
          : `This removes the ${noun} from this browser. This cannot be undone.`,
        confirmText: 'Delete permanently',
        destructive: true,
      })
      return (
        accepted === true &&
        (await deleteLocal(targets)) &&
        (!cloud || eachCloud(remote, (orgId, id) => cloud.permanentlyDelete(orgId, id)))
      )
    })
  /** Delete all's progress, shown on its button; null: not running. */
  const [emptying, setEmptying] = useState<{ done: number; total: number } | null>(null)
  /**
   * Empties Trash (the header's Delete all): every local document in it of the kinds the library
   * lists, and the trashed documents of each organization the person may delete from (admins and
   * owners), whatever the search shows. One confirmation; stops at the first that fails.
   */
  const emptyTrash = () =>
    void perform(async () => {
      const { local, remote } = trashTargets
      const count = local.length + remote.length
      if (!count) return false
      const subject =
        local.length && !remote.length
          ? librarySubject(local).name
          : `${count} document${count === 1 ? '' : 's'}`
      const accepted = await confirm({
        title: `Permanently delete everything in Trash?`,
        description: `This deletes ${subject} for good${remote.length ? ', including those in your workspaces, for everyone' : ''}. This cannot be undone.`,
        confirmText: 'Delete all',
        destructive: true,
      })
      if (accepted !== true) return false
      setEmptying({ done: 0, total: count })
      try {
        const localDone =
          local.length === 0 ||
          (onPermanentDeleteMany
            ? await onPermanentDeleteMany(local.map((entry) => entry.id))
            : await each(local, async (entry) => {
                const ok = await onPermanentDelete(entry.id, entry.kind)
                setEmptying((now) => now && { ...now, done: now.done + 1 })
                return ok
              }))
        if (!localDone) return false
        setChecked((ids) => ids.filter((id) => !local.some((entry) => entry.id === id)))
        setEmptying({ done: local.length, total: count })
        for (const { orgId, document } of remote) {
          try {
            await cloud?.permanentlyDelete(orgId, document.id)
          } catch (error) {
            toast.error(
              error instanceof Error ? error.message : `Could not delete ${document.name}.`,
            )
            return false
          }
          setEmptying((now) => now && { ...now, done: now.done + 1 })
        }
        return true
      } finally {
        setEmptying(null)
      }
    })
  const toggleChecked = (ids: readonly string[], on: boolean) =>
    setChecked((before) => [...before.filter((id) => !ids.includes(id)), ...(on ? ids : [])])
  const move = (targets: readonly LibraryEntry[], folderId: string | null) =>
    void perform(async () => {
      const ok =
        (await folders?.move(
          targets.map((entry) => entry.id),
          folderId,
        )) ?? false
      if (ok)
        toggleChecked(
          targets.map((entry) => entry.id),
          false,
        )
      return ok
    })
  const newFolder = () =>
    void perform(async () => {
      const folder = await folders?.create('New folder')
      if (!folder) return false
      // Named in place, as a new folder is in a file manager.
      setName(folder.name)
      setRenaming(folder.id)
      return true
    })
  const renameFolder = (folder: LibraryFolder) =>
    void perform(async () => {
      const ok = (await folders?.rename(folder.id, name.trim())) ?? false
      if (ok) setRenaming(null)
      return ok
    })
  const deleteFolder = (folder: LibraryFolder) =>
    void perform(async () => {
      const count = entries.filter((entry) => entry.folderId === folder.id).length
      const accepted =
        count === 0 ||
        (await confirm({
          title: `Delete folder ${folder.name}?`,
          description: `Its ${count === 1 ? 'document moves' : `${count} documents move`} to the top of the library. Nothing is moved to Trash.`,
          confirmText: 'Delete folder',
          destructive: true,
        })) === true
      return accepted && ((await folders?.remove(folder.id)) ?? false)
    })
  // On desktop a project is a folder (P8): New project asks for it, Move to project offers to move
  // the files into it.
  const projectFiles = target === 'desktop' ? platform.documentFiles : undefined
  /** The projects a document can move to: every project outside the archive. */
  const projectTargets = projects.filter((project) => !project.archived)
  /** Move to project…: `targets` at home in `project`. */
  const moveToProject = (targets: readonly LibraryEntry[], project: LibraryProjectSummary) =>
    void perform(async () => {
      const result = await moveTargetsToProject(
        platform.library,
        targets,
        project,
        homes,
        confirm,
        projectFiles,
      )
      if (result === 'cancelled') return false
      if (result) {
        toast.error(result)
        return false
      }
      toggleChecked(
        targets.map((entry) => entry.id),
        false,
      )
      return true
    })
  /** New project from `targets` (P8): on desktop in a folder the person picks. */
  const newProject = (targets: readonly LibraryEntry[]) =>
    void perform(async () => {
      // L6: into the targets' one workspace when they are all there, else on this device.
      const orgId = newProjectPlace({
        remembered: null,
        workspaces: projectWorkspaces.map(({ organization }) => organization),
        signedIn: !!cloud,
        documents: targets.map((entry) => entry.cloud?.orgId ?? null),
      })
      const result = await newProjectFromTargets(
        platform.library,
        targets,
        projectFiles,
        confirm,
        cloud && orgId
          ? (id) =>
              cloud.moveToOrganization({ id, kind: 'project' }, orgId).then(
                () => null,
                (error: unknown) => (error instanceof Error ? error.message : String(error)),
              )
          : undefined,
      )
      if (!result) return false
      if ('refusal' in result) {
        toast.error(result.refusal)
        return false
      }
      setChecked([])
      renameNext.current = { id: result.id, name: 'New project' }
      go(placeLocation('sets'))
      if (place === 'sets' && folderId === null) {
        renameNext.current = null
        setName('New project')
        setRenaming(result.id)
      }
      return true
    })
  /** The Move to project items: each project (its home disabled), then New project. */
  const projectItems = (targets: readonly LibraryEntry[]) => (
    <>
      {projectTargets.map((project) => (
        <DropdownMenuItem
          key={project.id}
          disabled={targets.every((entry) => homes.get(entry.id) === project.id)}
          onSelect={() => moveToProject(targets, project)}
        >
          <FolderKanban /> {project.name}
        </DropdownMenuItem>
      ))}
      {projectTargets.length > 0 && <DropdownMenuSeparator />}
      <DropdownMenuItem onSelect={() => newProject(targets)}>
        <Plus /> New project
      </DropdownMenuItem>
    </>
  )
  /** Moves `targets` to `organization`, each in its row (its spinner); the selection clears. */
  const moveToOrganization = (
    targets: readonly LibraryEntry[],
    organization: { id: string; name: string },
  ) => {
    if (!cloud) return
    setChecked([])
    for (const entry of targets) {
      const kind = entry.kind
      // The Company directory syncs on its own; detail boards move since `BA-6`.
      if (kind === 'directory') continue
      if (kind === 'project' && openProjectMove) {
        openProjectMove({ projectId: entry.id, targetId: organization.id })
        continue
      }
      runInRow(entry.id, `Moving to ${organization.name}…`, async () => {
        try {
          return await moveToOrganizationAsking(
            cloud,
            { id: entry.id, kind },
            organization.id,
            confirm,
            organization.name,
          )
        } catch (error) {
          toast.error(error instanceof Error ? error.message : String(error))
          return false
        }
      })
    }
  }
  /** Move to folder: the folders, and the top of the library for documents inside one. */
  const moveMenu = (targets: readonly LibraryEntry[], trigger: ReactNode) =>
    folderList.length > 0 && (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {folderList.map((folder) => (
            <DropdownMenuItem
              key={folder.id}
              disabled={targets.every((entry) => entry.folderId === folder.id)}
              onSelect={() => move(targets, folder.id)}
            >
              <Folder />
              {folder.name}
            </DropdownMenuItem>
          ))}
          {targets.some((entry) => entry.folderId !== undefined) && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => move(targets, null)}>
                <CornerLeftUp />
                Top of library
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  /** Move to folder, as a submenu of a row's menu: the folders, and the top of the library. */
  const moveSubmenu = (entry: LibraryEntry) =>
    folderList.length > 0 && (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <FolderInput /> Move to folder
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {folderList.map((folder) => (
            <DropdownMenuItem
              key={folder.id}
              disabled={entry.folderId === folder.id}
              onSelect={() => move([entry], folder.id)}
            >
              <Folder />
              {folder.name}
            </DropdownMenuItem>
          ))}
          {entry.folderId !== undefined && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => move([entry], null)}>
                <CornerLeftUp />
                Top of library
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    )
  // The builder's part: design template rows (DTM17), New › 3D family, Revit and DWG drops; null
  // where no builder is (the open Auxx PDF).
  const builder = useBuilder({
    ...{ place, orgId, workspace, platform, entries, organizations, perform, onOpen },
    ...{ moveSubmenu, rowsDisabled },
    close: () => onOpenChange(false),
    rename: (id, title) => (setName(title), setRenaming(id)),
    trash: trash_,
  })
  const templateRows = builder?.templateRows
  useFileDropTarget(mainRef, open && !picker && builder?.drop)
  /**
   * A local document's one menu: in Trash Rename, Restore and Delete permanently; a template's
   * Rename, Duplicate, Update from current PDF…, default, Export, Move, Delete; any other
   * document's Rename, Open beside the design (PDFs, with a design open), Duplicate (designs), Move to folder, the cloud's Move to organization and
   * Save a copy to organization, and Move to Trash.
   */
  const entryMenu = (entry: LibraryEntry, trash: boolean, disabled: boolean, running?: string) => {
    if (!trash && templateRows && isTemplateEntry(entry))
      return templateRows.entryMenu(entry, disabled, running)
    const renameItem = (
      <DropdownMenuItem
        onSelect={() => {
          setName(entry.name)
          setRenaming(entry.id)
        }}
      >
        <Pencil /> Rename
      </DropdownMenuItem>
    )
    return (
      <LibraryRowMenu label={`${entry.name} menu`} disabled={disabled} running={running}>
        {renameItem}
        {trash ? (
          <>
            <DropdownMenuItem onSelect={() => restore([entry])}>
              <RotateCcw /> Restore
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => permanentlyDelete([entry])}>
              <Trash2 /> Delete permanently
            </DropdownMenuItem>
          </>
        ) : entry.kind === 'template' && templates ? (
          <>
            <DropdownMenuItem onSelect={() => void perform(() => templates.duplicate(entry.id))}>
              <Copy /> Duplicate
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!templates.updateFromPdf}
              title={templates.updateFromPdf ? undefined : NO_PDF_OPEN}
              onSelect={() => {
                templates.updateFromPdf?.(entry.id)
                onOpenChange(false)
              }}
            >
              <RefreshCw /> Update from current PDF…
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() =>
                void perform(() => templates.setDefault(entry.defaultForNewPdfs ? null : entry.id))
              }
            >
              <Star />{' '}
              {entry.defaultForNewPdfs ? 'Remove as default' : 'Set as default for new PDFs'}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void perform(() => templates.exportAuxx(entry.id))}>
              <Download /> Export .auxx
            </DropdownMenuItem>
            {moveSubmenu(entry)}
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => trash_([entry])}>
              <Trash2 /> Delete
            </DropdownMenuItem>
          </>
        ) : (
          <>
            {newWindowOffered() && windowTargetOf(entry.kind, entry.id) && (
              // document-windows.md, DW13: its window, or a browser tab on the web.
              <DropdownMenuItem
                data-library-open-new-window={entry.id}
                onSelect={() => {
                  const target = windowTargetOf(entry.kind, entry.id)
                  onOpenChange(false)
                  if (target) void openInNewWindow(target)
                }}
              >
                <AppWindow /> Open in new window
              </DropdownMenuItem>
            )}
            {entry.kind === 'pdf' && onOpenBeside && (
              <DropdownMenuItem onSelect={() => void perform(() => onOpenBeside(entry.id), true)}>
                <Columns2 /> Open beside the design
              </DropdownMenuItem>
            )}
            {entry.kind === 'design' && onDuplicate && (
              <DropdownMenuItem onSelect={() => duplicate([entry])}>
                <Copy /> Duplicate
              </DropdownMenuItem>
            )}
            {entry.kind === 'pdf' && projectModeOffered() ? (
              // Project sheets: the PDF is split into a project's sheets.
              <DropdownMenuItem onSelect={() => setAddToProjectId(entry.id)}>
                <Files /> Add to project…
              </DropdownMenuItem>
            ) : (
              isSetCandidateKind(entry.kind) &&
              onAddToSet && (
                <DropdownMenuItem onSelect={() => onAddToSet(entry)}>
                  <Files /> Add to project…
                </DropdownMenuItem>
              )
            )}
            {entry.kind === 'project' && projectArchivesAvailable(platform.documentFiles) && (
              <DropdownMenuItem
                onSelect={() =>
                  void exportProjectArchive({
                    documentFiles: platform.documentFiles,
                    projectId: entry.id,
                  })
                }
              >
                <Download /> Export project archive…
              </DropdownMenuItem>
            )}
            {projectsOn && isProjectMemberKind(entry.kind) && !entry.cloud && (
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <FolderKanban /> Move to project
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>{projectItems([entry])}</DropdownMenuSubContent>
              </DropdownMenuSub>
            )}
            {moveSubmenu(entry)}
            {entry.kind === 'project' &&
              enteredProject === undefined &&
              projects.some((p) => p.id === entry.id) && (
                <DropdownMenuItem onSelect={() => enterProject(entry.id)}>
                  <FolderOpen /> Show documents
                </DropdownMenuItem>
              )}
            {entry.kind === 'project' && onArchiveSet && (
              <DropdownMenuItem
                onSelect={() => void perform(() => onArchiveSet(entry.id, !entry.archived))}
              >
                {entry.archived ? (
                  <>
                    <ArchiveRestore /> Unarchive
                  </>
                ) : (
                  <>
                    <Archive /> Archive
                  </>
                )}
              </DropdownMenuItem>
            )}
            {cloud && (
              <LocalCloudMenuItems
                cloud={cloud}
                entry={entry}
                runInRow={runInRow}
                confirm={confirm}
              />
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => trash_([entry])}>
              <Trash2 /> Move to Trash
            </DropdownMenuItem>
          </>
        )}
      </LibraryRowMenu>
    )
  }
  /**
   * A template's sections, after Default when it is the default for new PDFs: one line that
   * truncates (the row's name keeps its room), every section in its tooltip.
   */
  const templateSections = (entry: LibraryEntry, location?: string) => {
    const sections = templates?.sections(entry.id) ?? []
    return (
      <span
        className="flex min-w-0 items-center gap-1"
        data-template-chips={entry.name}
        title={sections.join(', ') || undefined}
      >
        {location && <span className="shrink-0">{location} ·</span>}
        {entry.defaultForNewPdfs && <span className={`${CHIP} shrink-0 font-medium`}>Default</span>}
        {sections.length > 0 && <span className="min-w-0 truncate">{sections.join(', ')}</span>}
      </span>
    )
  }
  const entryRenameField = (entry: LibraryEntry, disabled: boolean) => (
    <RenameField
      label={
        entry.kind === 'pdf'
          ? 'PDF name'
          : entry.kind === 'project'
            ? 'Project name'
            : entry.kind === 'template' || isTemplateEntry(entry)
              ? 'Template name'
              : entry.kind === 'estimate'
                ? 'Estimate name'
                : entry.kind === 'cost-book'
                  ? 'Cost book name'
                  : entry.kind === 'guide'
                    ? 'Guide name'
                    : entry.kind === 'board'
                      ? 'Board name'
                      : 'Design name'
      }
      value={name}
      disabled={disabled}
      canAccept={!disabled}
      onChange={setName}
      onAccept={() => rename(entry)}
      onCancel={() => setRenaming(null)}
    />
  )
  /** A local document's row; `location` (smart views) names this browser beside it. */
  const entryRow = (
    entry: LibraryEntry,
    trash: boolean,
    selecting: boolean,
    depth: number,
    location?: string,
    /** The project lists the document only as a reference: a badge. */
    reference = false,
    /** The date to show whatever the row's place (SF16: Recents, the time opened). */
    date?: string | null,
  ) => {
    if (picker)
      return pickerRow(
        { source: 'local', entry, modified: entry.modifiedAt ?? null },
        depth,
        location,
      )
    const running = rowBusy.get(entry.id)
    const disabled = rowsDisabled || running !== undefined
    // A project row lists its documents in place; a double-click enters the project.
    const project =
      entry.kind === 'project' && !trash ? projects.find((p) => p.id === entry.id) : undefined
    const projectOpen = project !== undefined && openProjects.includes(project.id)
    const secondaryText =
      [
        location,
        entry.id === activeId
          ? 'Current'
          : date
            ? modifiedText(date)
            : location && entry.modifiedAt
              ? modifiedText(entry.modifiedAt)
              : undefined,
      ]
        .filter(Boolean)
        .join(' · ') || undefined
    return (
      <TreeRow
        {...(project && {
          expandable: true,
          isOpen: projectOpen,
          onToggleOpen: () =>
            setOpenProjects((before) =>
              before.includes(project.id)
                ? before.filter((id) => id !== project.id)
                : [...before, project.id],
            ),
          onDoubleClick: () => enterProject(project.id),
          children: projectOpen
            ? projectContents(project, entries, '').flatMap((group) =>
                group.folders.flatMap(({ rows }) =>
                  rows.map((row) =>
                    entryRow(row.entry, false, selecting, depth + 1, undefined, row.reference),
                  ),
                ),
              )
            : undefined,
        })}
        depth={depth}
        compact
        className="design-library-entry"
        key={entry.id}
        title={entry.name}
        titleContent={renaming === entry.id ? entryRenameField(entry, disabled) : undefined}
        icon={entryIcon(
          isTemplateEntry(entry) ? 'template' : entry.kind,
          trash,
          isFamilyEntry(entry),
        )}
        // Pointed at: the app that opens it is loaded ahead.
        onPreviewChange={(active) => active && !trash && prefetchDocumentApp(entry.kind)}
        // A template's sections give way to its name: at most about half the row, truncated.
        secondaryClassName={
          entry.kind === 'template' && !trash ? 'min-w-0 max-w-[55%] shrink' : undefined
        }
        secondary={
          entry.kind === 'template' && !trash && templates ? (
            templateSections(entry, location)
          ) : !trash && templateRows?.isAppliedDefault(entry.id) ? (
            templateRows.withDefaultChip(entry.id, secondaryText)
          ) : project && projectLocations.has(project.id) ? (
            <span className="flex min-w-0 items-center gap-1">
              <ProjectLocationChipView
                location={projectLocations.get(project.id) ?? null}
                compact
              />
              {secondaryText}
            </span>
          ) : reference ? (
            <span className="flex items-center gap-1">
              <span className={CHIP} data-project-reference={entry.name}>
                Reference
              </span>
              {secondaryText}
            </span>
          ) : (
            secondaryText
          )
        }
        selectable
        selecting={selecting}
        selected={checked.includes(entry.id)}
        onSelectChange={(on, modifiers) =>
          toggleChecked(checkRange.rows(entry.id, on, modifiers), on)
        }
        // A document in Trash cannot be opened, nor a template (it opens nowhere): its row checks
        // it. A guide opens in the guide editor.
        toggleSelectionOnRowClick={
          (selecting || trash || entry.kind === 'template') && renaming !== entry.id
        }
        onClick={() => {
          if (!disabled) void perform(() => onOpen(entry.id, entry.kind), true)
        }}
        actions={
          renaming === entry.id ? (
            <RenameActions
              value={name}
              acceptDisabled={disabled}
              cancelDisabled={pending}
              onAccept={() => rename(entry)}
              onCancel={() => setRenaming(null)}
            />
          ) : (
            entryMenu(entry, trash, disabled, running)
          )
        }
      />
    )
  }
  /** A local folder's row: the arrow lists its documents in place, a double-click enters it. */
  const folderRow = (
    folder: LibraryFolder,
    inside: readonly LibraryEntry[],
    selecting: boolean,
    /** A double-click enters it; not for a folder listed inside a project. */
    enter = true,
  ) => {
    // In a picker the folder's check box checks the documents in it that can be picked.
    const ids = inside
      .filter((entry) => !picker?.row({ source: 'local', entry, modified: null }).refusal)
      .map((entry) => entry.id)
    const count = ids.filter((id) => checked.includes(id)).length
    const isOpen = !!query.trim() || !closed.includes(folder.id)
    return (
      <TreeRow
        compact
        className="design-library-folder"
        key={folder.id}
        title={folder.name}
        titleContent={
          renaming === folder.id ? (
            <RenameField
              label="Folder name"
              value={name}
              disabled={disabled}
              canAccept={!disabled}
              onChange={setName}
              onAccept={() => renameFolder(folder)}
              onCancel={() => setRenaming(null)}
            />
          ) : undefined
        }
        icon={<SidebarIcon id={isOpen ? 'doc-folder-open' : 'doc-folder'} />}
        secondary={String(inside.length)}
        expandable
        isOpen={isOpen}
        onToggleOpen={() => toggleFolder(folder.id)}
        {...(enter && {
          onDoubleClick: () => go({ ...placeLocation(place), folderId: folder.id }),
        })}
        rowProps={{ 'data-library-folder': folder.id }}
        // The folder's checkbox checks every document listed in it.
        selectable={ids.length > 0}
        selecting={selecting}
        selected={count === 0 ? false : count === ids.length ? true : 'indeterminate'}
        active={false}
        selectionLabel={`Select everything in ${folder.name}`}
        onSelectChange={(on) => toggleChecked(ids, on)}
        actions={
          picker ? undefined : renaming === folder.id ? (
            <RenameActions
              value={name}
              acceptDisabled={disabled}
              cancelDisabled={pending}
              onAccept={() => renameFolder(folder)}
              onCancel={() => setRenaming(null)}
            />
          ) : (
            <LibraryRowMenu label={`Folder ${folder.name} menu`} disabled={disabled}>
              <DropdownMenuItem
                onSelect={() => {
                  setName(folder.name)
                  setRenaming(folder.id)
                }}
              >
                <Pencil /> Rename folder
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={() => deleteFolder(folder)}>
                <Trash2 /> Delete folder
              </DropdownMenuItem>
            </LibraryRowMenu>
          )
        }
      >
        {inside.map((entry) => entryRow(entry, false, selecting, 1))}
      </TreeRow>
    )
  }
  // The smart folder shown, or null in a location.
  const smartFolder = smartFolderOf(place)
  const trash = place === 'trash'
  // Bids (CQ13): the estimates of this browser and, with the cloud, of the organizations (ES-X), as
  // a table of their bid summaries.
  const bids = smartFolder?.columns === 'bids'
  // The sidebar's Bids and Cost books are tables of every location's documents, with no folders; a
  // location's Cost books is the same table of that location's (SF12).
  const sidebarTable = !!smartFolder && smartFolder.columns !== 'plain'
  const costBooks = (locationSmart ?? smartFolder)?.columns === 'cost-books'
  // Recents is flat everywhere; the kind views and Unfiled only with the cloud (more than one
  // location; a cloud document's home is in its listing, SF11). A project entered from Projects
  // lists its documents by kind.
  const unfiled = !!smartFolder?.rule.homeless
  const smart =
    !sidebarTable &&
    !enteredProject &&
    isSmartView(place) &&
    (!!cloud || smartFolder?.order === 'opened')
  // A location lists documents flat inside a smart folder, and while searching at its top (SF9).
  const locationFlat =
    !!locationScope && !enteredProject && (!!locationSmart || (folderId === null && !!query.trim()))
  const flat = smart || locationFlat
  // Without the cloud a kind view stands for this browser, with its folders (SF14). Unfiled there:
  // this browser's documents with no home project.
  const localFolder =
    !sidebarTable && !enteredProject && isSmartView(place) && !smart ? smartFolder : null
  const localTree = (place === 'local' && !enteredProject) || localFolder !== null
  const localSource = localFolder
    ? smartFolderEntries(localFolder, unfiled ? scoped.entries : entries, {
        homes,
        lists,
        liveEstimates,
      })
    : localPlaceEntries(entries, lists, liveEstimates)
  // A library folder that lives in a project is listed in that project, not at a location's top.
  const localFolders =
    unfiled || place === 'local' ? folderList.filter((folder) => !owned.has(folder.id)) : folderList
  // The library folders that live in the entered project (`folderProjects`) are listed first,
  // with their documents; the rest of its documents by kind.
  const projectLibraryFolders = enteredProject
    ? libraryTree(
        entries.filter(
          (entry) =>
            !entry.trashed &&
            !entry.cloud &&
            entry.folderId !== undefined &&
            owned.get(entry.folderId) === enteredProject.id,
        ),
        folderList.filter((folder) => owned.get(folder.id) === enteredProject.id),
        query,
      ).groups
    : []
  const inProjectFolder = new Set(
    projectLibraryFolders.flatMap((group) =>
      entries.filter((entry) => entry.folderId === group.folder.id).map((entry) => entry.id),
    ),
  )
  const projectGroups = enteredProject
    ? projectContents(
        enteredProject,
        entries.filter((entry) => !inProjectFolder.has(entry.id)),
        query,
      )
    : []
  const items: LibraryItem[] =
    smartFolder && (smart || sidebarTable)
      ? smartFolderItems(smartFolder, 'all', {
          entries: scoped.entries,
          organizations: scoped.organizations,
          recents,
          homes,
          lists,
          query,
          liveEstimates,
        })
      : locationScope && locationFlat
        ? smartFolderItems(locationSmart ?? LOCATION_SEARCH, locationScope, {
            entries,
            organizations,
            recents,
            homes,
            lists,
            query,
            liveEstimates,
          })
        : []
  // A location's smart folder rows, above its real folders (SF9).
  const locationRows =
    locationScope && !flat && !enteredProject && folderId === null
      ? locationSmartFolders(locationScope, {
          entries,
          organizations,
          homes,
          lists,
          liveEstimates,
        })
      : []
  // What the smart folder rows opened in place list, by folder id, in their order.
  const openSmartItems = new Map(
    locationScope
      ? locationRows.flatMap(({ folder }): [string, LibraryItem[]][] =>
          folder.id !== 'trash' && openSmart.includes(`${place}:${folder.id}`)
            ? [
                [
                  folder.id,
                  smartFolderItems(folder, locationScope, {
                    entries,
                    organizations,
                    recents: [],
                    homes,
                    lists,
                    query: '',
                    liveEstimates,
                  }),
                ],
              ]
            : [],
        )
      : [],
  )
  // Each once (the rows overlap: Unfiled holds what the kind rows hold).
  const openSmartShown = [
    ...new Map(
      [...openSmartItems.values()].flat().map((item) => [libraryItemKey(item), item]),
    ).values(),
  ]
  const tree =
    trash && smartFolder
      ? libraryTree(smartFolderEntries(smartFolder, entries, { lists }), [], query)
      : localTree && !locationFlat
        ? folderId !== null
          ? {
              groups: [],
              top: folderContents(localSource, (entry) => entry.folderId === folderId, query),
            }
          : {
              ...libraryTree(localSource, localFolders, query),
              // No loose documents at a location's top level (SF9).
              ...(locationScope && { top: [] }),
            }
        : { groups: [], top: [] }
  const listed =
    flat || sidebarTable
      ? items.flatMap((item) => (item.source === 'local' ? [item.entry] : []))
      : enteredProject
        ? [
            ...projectLibraryFolders.flatMap((group) => group.entries),
            ...projectGroups.flatMap((group) =>
              group.folders.flatMap(({ rows }) => rows.map((row) => row.entry)),
            ),
          ]
        : [
            ...tree.groups.flatMap((group) => group.entries),
            ...tree.top,
            ...openSmartShown.flatMap((item) => (item.source === 'local' ? [item.entry] : [])),
          ]
  // The cloud documents shown, in their rows' order: a smart view's, an organization's (its open
  // folders, then its top level; or the folder entered), Trash's under each organization.
  const pick = (listing: CloudOrganizationListing) => (document: CloudDocument) => ({
    listing,
    document,
  })
  const openCloudRows = ({ groups, top }: ReturnType<typeof cloudLibraryTree>) => [
    ...groups.flatMap(({ folder, documents }) =>
      query.trim() || !closed.includes(folder.id) ? documents : [],
    ),
    ...top,
  ]
  const cloudShown: CloudPick[] = !cloud
    ? []
    : flat || costBooks || sidebarTable
      ? items.flatMap((item) =>
          item.source === 'cloud' ? [pick(item.listing)(item.document)] : [],
        )
      : listing
        ? folderId !== null
          ? cloudFolderContents(listing, folderId, query, lists).map(pick(listing))
          : [
              ...openSmartShown.flatMap((item) =>
                item.source === 'cloud' ? [pick(item.listing)(item.document)] : [],
              ),
              ...openCloudRows({ ...cloudLibraryTree(listing, 'all', '', lists), top: [] }).map(
                pick(listing),
              ),
            ]
        : trash
          ? organizations.flatMap((org) =>
              cloudLibraryTree(org, 'trash', query, lists).top.map(pick(org)),
            )
          : []
  // Shift-click checks the rows shown between the last checked row and it (not those in a closed
  // folder), local and cloud alike (a cloud row by `cloudRowKey`).
  const bookGroups = costBooks ? costBookGroups(items, { entries, organizations, projects }) : []
  const itemKey = (item: LibraryItem) =>
    item.source === 'local' ? item.entry.id : cloudRowKey(item.document.id)
  const checkRange = useCheckRange(
    costBooks
      ? // The table's order, by trade.
        bookGroups.flatMap(({ rows }) => rows.map(({ item }) => itemKey(item)))
      : flat || sidebarTable
        ? items.map(itemKey)
        : enteredProject
          ? listed.map((entry) => entry.id)
          : [
              // Its cloud rows come first in `cloudShown`.
              ...openSmartShown.flatMap((item) => (item.source === 'local' ? [item.entry.id] : [])),
              ...tree.groups.flatMap(({ folder, entries: inside }) =>
                query.trim() || !closed.includes(folder.id) ? inside.map((entry) => entry.id) : [],
              ),
              ...tree.top.map((entry) => entry.id),
              ...cloudShown.map(({ document }) => cloudRowKey(document.id)),
            ],
  )
  // A Bids row checks as a Cost books row does (`CostBooksTable`): its icon gives way to its
  // checkbox on hover, and while rows are checked a click on the row checks it.
  const bidChange = (item: LibraryItem, on: boolean, modifiers: RowCheckModifiers) =>
    toggleChecked(checkRange.rows(itemKey(item), on, modifiers), on)
  const bidRowProps = (item: LibraryItem) => {
    const on = checked.includes(itemKey(item))
    return {
      className: cn(
        'design-library-bid group/tree-row h-7 border-t hover:bg-accent',
        on && 'bg-accent',
      ),
      onClick: (event: MouseEvent<HTMLTableRowElement>) => {
        if (selecting && !rowsDisabled) bidChange(item, !on, { shift: event.shiftKey })
      },
    }
  }
  const bidLead = (item: LibraryItem, name: string, icon: ReactNode) => (
    <RowLead
      compact
      selectable
      icon={icon}
      selecting={selecting}
      selected={checked.includes(itemKey(item))}
      disabled={rowsDisabled}
      selectionLabel={`Select ${name}`}
      onSelectChange={(on, modifiers) => bidChange(item, on, modifiers)}
    />
  )
  // What Delete all deletes: this browser's Trash and the organizations' the person may empty.
  const trashTargets = {
    local: trash && smartFolder ? smartFolderEntries(smartFolder, entries, { lists }) : [],
    remote:
      trash && cloud
        ? organizations.flatMap((listing) =>
            canDeleteCloud(listing.organization.role)
              ? cloudLibraryTree(listing, 'trash', '', lists).top.map((document) => ({
                  orgId: listing.organization.id,
                  document,
                }))
              : [],
          )
        : [],
  }
  const trashCount = trashTargets.local.length + trashTargets.remote.length
  // Only rows in view are acted on: a search can hide a checked row.
  const selection = listed.filter((entry) => checked.includes(entry.id))
  const cloudSelection = cloudShown.filter(({ document }) =>
    checked.includes(cloudRowKey(document.id)),
  )
  /**
   * The organizations the checked local documents can move to (the selection bar): those where
   * the person writes every checked kind (an Estimator's PDFs, not designs, PA13).
   */
  const cloudTargets = organizations.filter(
    (listing) =>
      selection.length > 0 &&
      selection.every((entry) => canWriteCloud(listing.organization.role, entry.kind, cloud)),
  )
  const checkedCount = selection.length + cloudSelection.length
  // A picker shows every row's check box.
  const selecting = !!picker || checkedCount > 0
  // What the person may do to every checked cloud document (the selection bar).
  const cloudWritable = cloudSelection.every(({ listing, document }) =>
    canWriteCloud(listing.organization.role, document.kind, cloud),
  )
  const cloudDeletable = cloudSelection.every(({ listing }) =>
    canDeleteCloud(listing.organization.role),
  )
  // The cloud rows check with the local ones.
  const cloudCtx: CloudRowContext | null = cloudRows && {
    ...cloudRows,
    selection: {
      selecting,
      checked: (key) => checked.includes(key),
      onChange: (key, on, modifiers) => toggleChecked(checkRange.rows(key, on, modifiers), on),
    },
  }
  // The picker's rows (`LibraryPicker`): the rows in view, in their order, and those it takes.
  const pickerItems: LibraryItem[] = !picker
    ? []
    : flat || sidebarTable
      ? items
      : listed.map((entry) => ({ source: 'local', entry, modified: entry.modifiedAt ?? null }))
  const picked = picker
    ? pickerItems.filter((item) => checked.includes(itemKey(item)) && !picker.row(item).refusal)
    : []
  /** A row of the picker: its check box (none while refused), its note, and its action. */
  const pickerRow = (item: LibraryItem, depth: number, location?: string) => {
    const key = itemKey(item)
    const name = item.source === 'local' ? item.entry.name : item.document.name
    const row = picker?.row(item) ?? {}
    const refused = !!row.refusal
    const family =
      item.source === 'local' ? isFamilyEntry(item.entry) : isFamilyCloudDocument(item.document)
    return (
      <TreeRow
        key={key}
        depth={depth}
        compact
        className="design-library-entry"
        title={name}
        icon={entryIcon(
          item.source === 'local' ? item.entry.kind : item.document.kind,
          false,
          family,
        )}
        secondary={[location, row.note].filter(Boolean).join(' · ') || undefined}
        selectable
        selecting
        selected={!refused && checked.includes(key)}
        selectionLabel={`Select ${name}`}
        disabled={refused || rowsDisabled}
        description={row.refusal ?? undefined}
        toggleSelectionOnRowClick
        onSelectChange={(on, modifiers) =>
          toggleChecked(
            checkRange
              .rows(key, on, modifiers)
              .filter(
                (other) =>
                  !pickerItems.some(
                    (candidate) => itemKey(candidate) === other && picker?.row(candidate).refusal,
                  ),
              ),
            on,
          )
        }
        rowProps={{ 'data-library-pick': name, 'data-library-pick-refused': refused || undefined }}
        actions={
          row.action && (
            <Button
              size="xs"
              variant="ghost"
              disabled={disabled}
              onClick={(event) => {
                event.stopPropagation()
                row.action?.run()
              }}
            >
              {row.action.label}
            </Button>
          )
        }
      />
    )
  }
  const crumbs = libraryCrumbs(
    { place, folderId, smart: locationSmart ? locationSmartId : null },
    placeLabel,
    listing ? listing.folders : [...folderList, ...projectFolders],
  )
  const nothing =
    flat || sidebarTable
      ? !items.length
      : !listed.length && !tree.groups.length && !locationRows.length
  const searching = !!query.trim()
  const shownFolder = locationSmart || smartFolder
  const builtinTemplates = templateRows?.builtins(query, !picker && !enteredProject) ?? []
  const empty =
    (trash && cloud && organizations.length) || (searching && builtinTemplates.length)
      ? null
      : !nothing || listing
        ? null
        : folderId !== null
          ? searching
            ? 'No matching documents.'
            : 'This folder is empty.'
          : enteredProject
            ? searching
              ? 'No matching documents.'
              : 'No documents in this project yet. Move one here with Move to project.'
            : unfiled && !searching && allOffered && !allWorkspaces
              ? 'No unfiled documents in this workspace.'
              : !shownFolder
                ? searching
                  ? 'No matching documents.'
                  : `No documents in ${localLabel} yet.`
                : searching
                  ? shownFolder.noMatch
                  : shownFolder.empty
  // New folder in the location shown, at its top (SF10: folders hold no folders, a smart folder
  // holds none); not in smart views, except that a kind view stands for this browser without the
  // cloud (SF14).
  const folderTarget = listing
    ? canWriteCloudFolders(listing.organization.role)
    : localTree && !!folders
  const canNewFolder = folderTarget && folderId === null && !locationSmart && !disabled
  // New: one menu of everything the library can make, what the shown folder holds first (SF13).
  const closeThen = (run: () => void) => () => {
    onOpenChange(false)
    run()
  }
  // Each entry is a row of the New menu and, in an empty place of its kind, a button (`action`).
  const newEntries = newMenuOrder<NewEntry>(
    [
      ...(designs
        ? [
            {
              kind: 'design' as const,
              key: 'design',
              icon: <PencilRuler />,
              label: 'Design',
              action: 'New design',
              run: onNewDesign,
            },
          ]
        : []),
      ...(builder
        ? [
            {
              kind: 'design' as const,
              role: 'family' as const,
              key: 'family',
              icon: <SidebarIcon id="family-editor" />,
              label: FAMILY_DOCUMENT_LABEL,
              action: 'New 3D family',
              run: () => void perform(async () => (await builder.newFamily(), false)),
            },
          ]
        : []),
      ...(onNewPdf
        ? [
            {
              kind: 'pdf' as const,
              key: 'pdf',
              icon: <FileText />,
              label: 'PDF',
              action: 'New PDF',
              run: closeThen(onNewPdf),
            },
          ]
        : []),
      ...(onNewBoard
        ? [
            {
              kind: 'board' as const,
              key: 'board',
              icon: <LayoutDashboard />,
              label: 'Detail board',
              action: 'New detail board',
              run: closeThen(onNewBoard),
            },
          ]
        : []),
      ...(estimates
        ? [
            {
              kind: 'estimate' as const,
              key: 'estimate',
              icon: <Calculator />,
              label: 'Estimate',
              action: 'New estimate',
              run: closeThen(() => estimates.onNew('estimate', place)),
            },
            {
              kind: 'cost-book' as const,
              key: 'cost-book',
              icon: <BookOpen />,
              label: 'Cost book',
              action: 'New cost book',
              run: closeThen(() => estimates.onNew('cost-book', place)),
            },
            ...(estimates.onCompanyData
              ? [
                  {
                    kind: 'cost-book' as const,
                    key: 'cost-book-data',
                    icon: <BookOpen />,
                    label: 'Cost book from company data…',
                    action: 'From company data…',
                    run: closeThen(() => estimates.onCompanyData?.()),
                  },
                ]
              : []),
          ]
        : []),
      ...(templates
        ? [
            {
              kind: 'template' as const,
              key: 'template',
              icon: <LayoutTemplate />,
              label: 'Template from PDF…',
              action: 'Template from PDF…',
              disabledTitle: templates.newFromPdf ? undefined : NO_PDF_OPEN,
              run: () => {
                templates.newFromPdf?.()
                onOpenChange(false)
              },
            },
          ]
        : []),
    ],
    shownFolder,
  )
  // An empty kind place offers what the New menu makes of its kinds: "No estimates yet" with New
  // estimate under it. Not a search with no match, a folder, a project, Unfiled or Trash.
  const emptyKinds =
    empty && shownFolder && !searching && folderId === null && !enteredProject && !trash
      ? shownFolder.rule.homeless
        ? []
        : (shownFolder.rule.kinds ?? [])
      : []
  const emptyActions = newEntries.filter(
    (entry) =>
      !picker &&
      emptyKinds.includes(entry.kind) &&
      !!shownFolder &&
      newRowInFolder(entry, shownFolder),
  )
  /** Recents' date for library document `id` (SF16): when it was opened, else when modified. */
  const openedDate = (id: string, modified: string | null) =>
    smartFolder?.date === 'opened' ? (recentsOpenedAt.get(id) ?? modified) : undefined
  const costBookNameClass = 'block min-w-0 truncate px-1 text-left text-sm'
  const costBookName = (item: LibraryItem) => {
    if (item.source === 'local') {
      const { entry } = item
      const rowDisabled = rowsDisabled || rowBusy.get(entry.id) !== undefined
      return renaming === entry.id ? (
        entryRenameField(entry, rowDisabled)
      ) : selecting ? (
        <span className={costBookNameClass}>{entry.name}</span>
      ) : (
        <button
          type="button"
          className={costBookNameClass}
          disabled={rowDisabled}
          onClick={() => void perform(() => onOpen(entry.id, entry.kind), true)}
        >
          {entry.name}
        </button>
      )
    }
    if (!cloudCtx) return item.document.name
    const parts = cloudDocumentRowParts(cloudCtx, item.listing, item.document)
    return (
      parts.titleContent ??
      (selecting ? (
        <span className={costBookNameClass}>{item.document.name}</span>
      ) : (
        <button
          type="button"
          className={costBookNameClass}
          disabled={parts.rowDisabled}
          onClick={parts.openDocument}
        >
          {item.document.name}
        </button>
      ))
    )
  }
  const costBookMenu = (item: LibraryItem) => {
    if (item.source === 'local') {
      const running = rowBusy.get(item.entry.id)
      return entryMenu(item.entry, false, rowsDisabled || running !== undefined, running)
    }
    return cloudCtx ? cloudDocumentRowParts(cloudCtx, item.listing, item.document).actions : null
  }
  const libraryTitle = designs ? 'Design library' : 'Library'
  const documents = designs ? 'designs and PDFs' : 'PDFs'
  return (
    <>
      <TooltipProvider>
        <EditorDialog
          open={open}
          onOpenChange={onOpenChange}
          size="3xl"
          innerClassName="p-0 overflow-hidden"
          onEscapeKeyDown={(event) => {
            if (pending) {
              event.preventDefault()
              return
            }
            if (renaming) {
              event.preventDefault()
              setRenaming(null)
            }
          }}
        >
          <DialogNav
            title={picker ? picker.title : libraryTitle}
            description={
              picker
                ? picker.description
                : cloud
                  ? `Your ${documents} in this browser and in your workspaces.`
                  : pdfs
                    ? `Your ${documents} are saved in this browser. Export one to a file to keep a portable copy.`
                    : 'Your designs are saved in this browser. Export a design to a file to keep a portable copy.'
            }
            crumbs={[{ label: picker ? picker.title : libraryTitle }]}
          />
          <div className="design-library-body flex h-[min(60vh,26rem)] min-h-0">
            {!picker && (
              <DialogSidebarColumn
                resizeId="design-library"
                className="flex-col [&>nav]:min-h-0 [&>nav]:flex-1"
              >
                <LibrarySidebar
                  entries={sidebar}
                  value={place}
                  onValueChange={(next) => go(placeLocation(next))}
                />
              </DialogSidebarColumn>
            )}
            <div
              ref={mainRef}
              className="library-main relative flex min-w-0 flex-1 flex-col"
              data-library-place={place}
              data-library-location-smart={locationSmart ? locationSmart.id : undefined}
            >
              {/* The header: 30px, the breadcrumb and search sized to it; its border sets off the list. */}
              <div className="library-header flex h-[30px] shrink-0 items-center gap-2 border-b pl-2">
                <LibraryBreadcrumb
                  crumbs={crumbs}
                  canBack={canGoBack(nav)}
                  canForward={canGoForward(nav)}
                  onBack={() => setNav(goBack)}
                  onForward={() => setNav(goForward)}
                  onGo={go}
                />
                {allOffered && (
                  <label
                    className="flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-muted-foreground"
                    data-testid="library-all-workspaces"
                  >
                    <Switch
                      size="xs"
                      checked={allWorkspaces}
                      onCheckedChange={setAllWorkspaces}
                      disabled={disabled}
                    />
                    All workspaces
                  </label>
                )}
                {trash && trashCount > 0 && (
                  <Button
                    variant="destructive-ghost"
                    size="xs"
                    className="shrink-0"
                    disabled={disabled}
                    onClick={emptyTrash}
                  >
                    <Trash2 />{' '}
                    {emptying ? `Deleting ${emptying.done} of ${emptying.total}…` : 'Delete all'}
                  </Button>
                )}
                {/* Search: no box, only a left border dividing it from the breadcrumb. */}
                <InputGroup className="library-search h-full w-36 shrink-0 rounded-none border-0 border-l border-border bg-transparent shadow-none focus-within:border-border dark:focus-within:border-border max-sm:w-48 sm:w-40 dark:border-border dark:bg-transparent">
                  <InputGroupInput
                    aria-label={pdfs ? 'Search the library' : 'Search designs'}
                    className="px-2 text-xs sm:text-xs"
                    placeholder="Search…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                  <SearchClearButton value={query} />
                  {/* A narrow screen has no room for the sidebar: its entries in a select. */}
                  <InputGroupAddon className={picker ? 'hidden' : 'sm:hidden'}>
                    <LibraryPlaceSelect
                      entries={sidebar}
                      value={place}
                      onValueChange={(next) => go(placeLocation(next))}
                    />
                  </InputGroupAddon>
                </InputGroup>
              </div>
              <ScrollArea
                className="library-scroll library-list min-h-0 flex-1"
                viewportClassName="h-full"
              >
                {/* The foot is kept free for the selection bar, so the last row scrolls clear of it. */}
                <div className="library-rows px-3 pt-1.5 pb-16">
                  {/* Stored entries this build cannot open, of any kind (SU12): first, in every view. */}
                  {!picker && (
                    <UnreadableGroup
                      platform={platform}
                      refreshKey={entries}
                      confirm={confirm}
                      disabled={disabled}
                    />
                  )}
                  {builtinTemplates}
                  {/* Inside a location the crumbs name it: its rows do not (a sidebar view's do). */}
                  {flat &&
                    !costBooks &&
                    items.map((item) =>
                      item.source === 'local' ? (
                        entryRow(
                          item.entry,
                          false,
                          selecting,
                          0,
                          smart && cloud ? localLabel : undefined,
                          false,
                          openedDate(item.entry.id, item.modified),
                        )
                      ) : picker ? (
                        pickerRow(item, 0, smart ? item.listing.organization.name : undefined)
                      ) : cloudCtx ? (
                        <CloudDocumentRow
                          key={libraryItemKey(item)}
                          ctx={cloudCtx}
                          listing={item.listing}
                          document={item.document}
                          depth={0}
                          location={smart ? item.listing.organization.name : undefined}
                          date={
                            openedDate(cloud?.localId(item.document.id) ?? '', item.modified) ??
                            undefined
                          }
                        />
                      ) : null,
                    )}
                  {costBooks && items.length > 0 && (
                    <CostBooksTable
                      groups={bookGroups}
                      // A location's rows name no location, the crumbs do; one location: none.
                      locationOf={
                        cloud && !locationSmart
                          ? (item) =>
                              item.source === 'local' ? localLabel : item.listing.organization.name
                          : undefined
                      }
                      modifiedOf={(item) => (item.modified ? modifiedText(item.modified) : '')}
                      iconOf={(item) =>
                        entryIcon(
                          item.source === 'local' ? item.entry.kind : item.document.kind,
                          false,
                          item.source === 'local'
                            ? isFamilyEntry(item.entry)
                            : isFamilyCloudDocument(item.document),
                        )
                      }
                      nameCell={costBookName}
                      menuCell={costBookMenu}
                      selection={{
                        selecting,
                        disabled: rowsDisabled,
                        checked: (item) => checked.includes(itemKey(item)),
                        renaming: (item) =>
                          renaming === (item.source === 'local' ? item.entry.id : item.document.id),
                        onChange: (item, on, modifiers) =>
                          toggleChecked(checkRange.rows(itemKey(item), on, modifiers), on),
                      }}
                    />
                  )}
                  {/*
                   * A smart folder row opens in place and a double-click enters it, as a real
                   * folder's does; not a drop target, no menu (SF10).
                   */}
                  {locationRows.map(({ folder, count }) => {
                    const id = folder.id
                    if (id === 'trash' || !locationScope) return null
                    const key = `${place}:${id}`
                    const isOpen = openSmart.includes(key)
                    const inside = openSmartItems.get(id) ?? []
                    return (
                      <TreeRow
                        compact
                        key={id}
                        className="design-library-smart-folder"
                        title={folder.label}
                        icon={placeIcon(id)}
                        secondary={String(count)}
                        active={false}
                        expandable
                        isOpen={isOpen}
                        onToggleOpen={() => toggleSmart(key)}
                        onDoubleClick={() => go({ ...placeLocation(place), smart: id })}
                        rowProps={{ 'data-library-smart-folder': id }}
                      >
                        {inside.map((item) =>
                          item.source === 'local' ? (
                            entryRow(item.entry, false, selecting, 1)
                          ) : cloudCtx ? (
                            <CloudDocumentRow
                              key={libraryItemKey(item)}
                              ctx={cloudCtx}
                              listing={item.listing}
                              document={item.document}
                              depth={1}
                            />
                          ) : null,
                        )}
                      </TreeRow>
                    )
                  })}
                  {!flat &&
                    tree.groups.map(({ folder, entries: inside }) =>
                      folderRow(folder, inside, selecting),
                    )}
                  {!flat && tree.top.map((entry) => entryRow(entry, trash, selecting, 0))}
                  {projectLibraryFolders.map(({ folder, entries: inside }) =>
                    folderRow(folder, inside, selecting, false),
                  )}
                  {projectGroups.map((group) => {
                    const key = `kind:${group.label}`
                    const groupOpen = !!query.trim() || !closed.includes(key)
                    const count = group.folders.reduce((n, { rows }) => n + rows.length, 0)
                    return (
                      <TreeRow
                        compact
                        key={key}
                        className="design-library-project-group"
                        title={group.label}
                        icon={<SidebarIcon id={groupOpen ? 'doc-folder-open' : 'doc-folder'} />}
                        secondary={String(count)}
                        expandable
                        isOpen={groupOpen}
                        onToggleOpen={() => toggleFolder(key)}
                        active={false}
                        rowProps={{ 'data-project-group': group.label }}
                      >
                        {group.folders.map(({ folder, rows }) =>
                          folder ? (
                            <TreeRow
                              compact
                              depth={1}
                              key={folder.id}
                              title={folder.name}
                              icon={<SidebarIcon id="doc-folder" />}
                              secondary={String(rows.length)}
                              expandable
                              isOpen={!!query.trim() || !closed.includes(`${key}/${folder.id}`)}
                              onToggleOpen={() => toggleFolder(`${key}/${folder.id}`)}
                              active={false}
                            >
                              {rows.map((row) =>
                                entryRow(row.entry, false, selecting, 2, undefined, row.reference),
                              )}
                            </TreeRow>
                          ) : (
                            rows.map((row) =>
                              entryRow(row.entry, false, selecting, 1, undefined, row.reference),
                            )
                          ),
                        )}
                      </TreeRow>
                    )
                  })}
                  {bids && items.length > 0 && (
                    <table className="library-bids w-full text-xs" aria-label="Bids">
                      <thead className="text-muted-foreground">
                        <tr className="h-7 text-left">
                          <th className="font-medium">Estimate</th>
                          <th className="font-medium">Bid date</th>
                          <th className="font-medium">Client</th>
                          <th className="font-medium">Status</th>
                          <th className="font-medium">Estimator</th>
                          <th className="text-right font-medium">Total</th>
                          <th>
                            <span className="sr-only">Menu</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((item) => {
                          if (item.source === 'cloud') {
                            const { document, listing } = item
                            const bid = document.bid
                            const running = rowBusy.get(cloudRowKey(document.id))
                            return (
                              <tr
                                key={libraryItemKey(item)}
                                {...bidRowProps(item)}
                                data-library-bid={document.name}
                                data-library-bid-location={listing.organization.name}
                              >
                                <td className="max-w-48">
                                  <div className="flex min-w-0 items-center">
                                    {bidLead(
                                      item,
                                      document.name,
                                      entryIcon(
                                        document.kind,
                                        false,
                                        isFamilyCloudDocument(document),
                                      ),
                                    )}
                                    <button
                                      type="button"
                                      className="flex min-w-0 items-center gap-1.5 truncate text-left text-sm"
                                      disabled={rowsDisabled || running !== undefined || !cloudRows}
                                      onClick={(event) => {
                                        // While rows are checked the row's click checks it.
                                        if (selecting) return
                                        event.stopPropagation()
                                        if (cloudRows)
                                          openCloudDocument(
                                            cloudRows,
                                            listing.organization.id,
                                            document,
                                          )
                                      }}
                                    >
                                      <span className="truncate">{document.name}</span>
                                      <span className="truncate text-xs text-muted-foreground">
                                        {listing.organization.name}
                                      </span>
                                    </button>
                                  </div>
                                </td>
                                <td className="tabular-nums">{bid?.bidDate ?? ''}</td>
                                <td className="max-w-32 truncate">{bid?.client ?? ''}</td>
                                <td>{BID_STATUS_LABELS[bid?.status ?? 'pending']}</td>
                                <td className="max-w-28 truncate">{bid?.estimator ?? ''}</td>
                                <td className="text-right tabular-nums">
                                  {bidTotal(bid?.total, bid?.currency)}
                                </td>
                                <td className="w-8" />
                              </tr>
                            )
                          }
                          const { entry } = item
                          const bid = entry.bid
                          const running = rowBusy.get(entry.id)
                          const rowDisabled = rowsDisabled || running !== undefined
                          return (
                            <tr key={entry.id} {...bidRowProps(item)} data-library-bid={entry.name}>
                              <td className="max-w-48">
                                <div className="flex min-w-0 items-center">
                                  {bidLead(
                                    item,
                                    entry.name,
                                    entryIcon(entry.kind, false, isFamilyEntry(entry)),
                                  )}
                                  <button
                                    type="button"
                                    className="min-w-0 truncate text-left text-sm"
                                    disabled={rowDisabled}
                                    onClick={(event) => {
                                      // While rows are checked the row's click checks it.
                                      if (selecting) return
                                      event.stopPropagation()
                                      void perform(() => onOpen(entry.id, entry.kind), true)
                                    }}
                                  >
                                    {entry.name}
                                  </button>
                                </div>
                              </td>
                              <td className="tabular-nums">{bid?.bidDate ?? ''}</td>
                              <td className="max-w-32 truncate">{bid?.client ?? ''}</td>
                              <td>{BID_STATUS_LABELS[bid?.status ?? 'pending']}</td>
                              <td className="max-w-28 truncate">{bid?.estimator ?? ''}</td>
                              <td className="text-right tabular-nums">
                                {bidTotal(bid?.total, bid?.currency)}
                              </td>
                              {/* The menu's clicks reach here through its portal: they do not check the row. */}
                              <td className="w-8" onClick={(event) => event.stopPropagation()}>
                                {entryMenu(entry, false, rowDisabled, running)}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  )}
                  {listing && cloudCtx && (
                    <CloudLocationRows
                      ctx={cloudCtx}
                      listing={listing}
                      folderId={folderId}
                      query={query}
                      lists={lists}
                      closed={closed}
                      onToggleFolder={toggleFolder}
                      onEnterFolder={(id) => go({ ...placeLocation(place), folderId: id })}
                      flat={locationFlat}
                      filled={locationFlat ? items.length > 0 : locationRows.length > 0}
                      emptyText={
                        locationSmart
                          ? searching
                            ? locationSmart.noMatch
                            : locationSmart.empty
                          : undefined
                      }
                    />
                  )}
                  {trash &&
                    cloudCtx &&
                    organizations.map((org) => (
                      <CloudOrganizationTrashRows
                        key={org.organization.id}
                        ctx={cloudCtx}
                        listing={org}
                        query={query}
                        lists={lists}
                      />
                    ))}
                  {empty &&
                    (emptyActions.length && shownFolder ? (
                      <EmptySection
                        className="m-4"
                        icon={placeIcon(shownFolder.id, 24)}
                        title={empty}
                        action={emptyActions.map((entry, index) => (
                          <Button
                            key={entry.key}
                            variant={index ? 'ghost' : 'outline'}
                            size="sm"
                            disabled={disabled || !!entry.disabledTitle}
                            title={entry.disabledTitle}
                            onClick={entry.run}
                          >
                            {entry.icon} {entry.action}
                          </Button>
                        ))}
                      />
                    ) : (
                      <p className="panel-empty">{empty}</p>
                    ))}
                </div>
              </ScrollArea>
              {selecting && !picker && (
                <RowSelectionBar
                  label="Selected documents"
                  count={checkedCount}
                  onClear={() => setChecked([])}
                >
                  {trash ? (
                    <>
                      {cloudWritable && (
                        <Button
                          variant="ghost"
                          disabled={disabled}
                          onClick={() => restore(selection, cloudSelection)}
                        >
                          <RotateCcw /> Restore
                        </Button>
                      )}
                      {cloudDeletable && (
                        <Button
                          variant="destructive-ghost"
                          disabled={disabled}
                          onClick={() => permanentlyDelete(selection, cloudSelection)}
                        >
                          <Trash2 /> Delete permanently
                        </Button>
                      )}
                    </>
                  ) : (
                    <>
                      {onDuplicate &&
                        !cloudSelection.length &&
                        selection.every((entry) => entry.kind === 'design') && (
                          <Button
                            variant="ghost"
                            disabled={disabled}
                            onClick={() => duplicate(selection)}
                          >
                            <Copy /> Duplicate
                          </Button>
                        )}
                      {!cloudSelection.length &&
                        moveMenu(
                          selection,
                          <Button variant="ghost" disabled={disabled}>
                            <FolderInput /> Move
                          </Button>,
                        )}
                      {projectsOn &&
                        !cloudSelection.length &&
                        selection.every(
                          (entry) => isProjectMemberKind(entry.kind) && !entry.cloud,
                        ) && (
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" disabled={disabled}>
                                <FolderKanban /> Project
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              {projectItems(selection)}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        )}
                      {cloud && cloudTargets.length > 0 && !cloudSelection.length && (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" disabled={disabled}>
                              <CloudUpload /> To workspace
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {cloudTargets.map(({ organization }) => (
                              <DropdownMenuItem
                                key={organization.id}
                                onSelect={() => moveToOrganization(selection, organization)}
                              >
                                <Building2 /> {organization.name}
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                      {cloudWritable && (
                        <Button
                          variant="destructive-ghost"
                          disabled={disabled}
                          onClick={() => trash_(selection, cloudSelection)}
                        >
                          <Trash2 /> Trash
                        </Button>
                      )}
                    </>
                  )}
                </RowSelectionBar>
              )}
            </div>
          </div>
          {picker ? (
            <DialogActions>
              <Button variant="ghost" className="sm:ml-auto" onClick={() => onOpenChange(false)}>
                Cancel <Kbd shortcut="esc" variant="ghost" size="sm" />
              </Button>
              <Button
                data-dialog-submit
                data-library-pick-confirm=""
                disabled={disabled || picked.length === 0}
                onClick={() => void perform(() => picker.onPick(picked), true)}
              >
                {picker.confirmLabel(picked.length)}
              </Button>
            </DialogActions>
          ) : (
            <DialogActions>
              {/* New: one menu of everything the library can make, in either app. */}
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" disabled={disabled}>
                    <Plus /> New <ChevronDown className="-mr-1 text-muted-foreground" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" side="top">
                  {newEntries.map((entry) => (
                    <DropdownMenuItem
                      key={entry.key}
                      disabled={!!entry.disabledTitle}
                      title={entry.disabledTitle}
                      onSelect={entry.run}
                    >
                      {entry.icon} {entry.label}
                    </DropdownMenuItem>
                  ))}
                  <ImportProjectArchiveMenuItem
                    onImported={(id) => void perform(() => onOpen(id, 'project'), true)}
                  />
                  {(folders || cloud) && (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        disabled={!canNewFolder}
                        title={
                          folderTarget
                            ? undefined
                            : 'Pick a location in the sidebar to add a folder.'
                        }
                        onSelect={() =>
                          listing && cloudRows
                            ? createCloudFolder(cloudRows, listing.organization.id)
                            : newFolder()
                        }
                      >
                        <FolderPlus /> Folder
                      </DropdownMenuItem>
                    </>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
              {onImport && (
                <Button variant="outline" disabled={disabled} onClick={onImport}>
                  <Import /> Import
                </Button>
              )}
              <Button variant="ghost" className="sm:ml-auto" onClick={() => onOpenChange(false)}>
                Done <Kbd shortcut="esc" variant="ghost" size="sm" />
              </Button>
            </DialogActions>
          )}
        </EditorDialog>
      </TooltipProvider>
      {ConfirmDialog()}
      <LentAddToProjectDialog documentId={addToProjectId} onClose={closeAddToProject} />
      {cloud && versionHistory && (
        <VersionHistoryDialog
          cloud={cloud}
          orgId={versionHistory.orgId}
          document={versionHistory.document}
          canWrite={canWriteCloud(versionHistory.role, versionHistory.document.kind, cloud)}
          onClose={() => setVersionHistory(null)}
          onOpenReadOnly={(copy) => {
            setVersionHistory(null)
            void perform(() => onOpen(copy.id, copy.kind), true)
          }}
        />
      )}
    </>
  )
}
