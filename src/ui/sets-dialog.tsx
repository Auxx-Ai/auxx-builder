/**
 * The Sets dialog, shared by the PDF app, the design app and the Estimator, in the Design library
 * layout (`DialogSidebarPane`): every set in the sidebar, grouped by library folder with a member
 * count and a dot on the sets holding the open document, Archived pinned to the bottom, collapsed,
 * and **+ New project** and **New folder** under it at the sidebar's foot; the chosen set's members
 * in the pane, in their set folders and set order. A library folder's heading renames in place and
 * has a ⋯ menu (Rename, Delete folder while nothing is in it); a set drags onto a folder's group or
 * No folder on the drag session.
 *
 * In the pane a set folder is a row of the members' table: its checkbox checks its members, a
 * click elsewhere on it opens or closes it, the chevron follows its name. Members drag to a new
 * place, or into and out of a folder, on the shared list drag (`useListDrag` as a tree; checked
 * rows drag together), each drop one step of the set's history; Move up / Move down in the row's
 * menu stay the keyboard's way.
 *
 * Every edit of a set, open or not, goes through the shared `SetEditor`
 * (`src/persistence/set-editor.ts`, SD2): the set the PDF app shows is edited through its Set
 * session, so its panel shows the edit at once, any other through the library, each one step of
 * the set's own history, which ⌘Z / ⇧⌘Z in the dialog undo and redo. Creating, archiving, moving to
 * a library folder (and making, renaming and deleting one) and Move to Trash are library actions,
 * as in the library.
 *
 * What differs per app comes in through props (`context` and the callbacks): Open project (PDF app,
 * the shell) or Show project (design app, Estimator) in the footer, Slip sheet…, Open project,
 * Export project…, From disk… and the open PDFs. ⋯ › Project settings… opens the shell's one
 * settings dialog on Project › General, or, where no shell listens, a page here. The library
 * pickers open as pages of the dialog (`DialogNavPage`), with the picker of the PDF app's Add PDFs
 * dialog. Design-free: the Estimator chunk loads it.
 */
import {
  Archive,
  ArchiveRestore,
  Building2,
  Calculator,
  ChevronDown,
  Copy,
  Ellipsis,
  ExternalLink,
  FileDown,
  FilePlus,
  FileText,
  Files,
  Folder,
  FolderInput,
  FolderMinus,
  FolderPlus,
  HardDriveUpload,
  Layers,
  LayoutDashboard,
  Library,
  Plus,
  Redo2,
  Search,
  Settings2,
  TextCursorInput,
  Trash2,
  Undo2,
  X,
} from 'lucide-react'
import {
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { ownerDocument } from '../app-windows/owner'
import { PDF_ONLY } from '../config/app-edition'
import { AddFromFullApp } from './sets-dialog-add'
import { useCloudDocumentsHost } from '../platform/platform-context'
import { DRAWING_PHASE_LABELS, DRAWING_PHASES, type DrawingPhase } from '../guides/phase'
import type { LibraryEntry, LibraryFolder } from '../persistence/library-entry'
import {
  SET_DISCIPLINE_LABELS,
  SET_DISCIPLINES,
  type SetDiscipline,
} from '../persistence/set-disciplines'
import {
  createProjectDocument,
  projectMemberKind,
  reviseProjectDocument,
  type ProjectDocument,
  type ProjectMember,
  type ProjectMemberKind,
} from '../persistence/project-document'
import {
  addSetFolder,
  moveSetMembers,
  removeSetFolder,
  renameSet,
  renameSetFolder,
  setMembersDiscipline,
  setMembersFolder,
  setMemberMoveIndex,
  setMemberPlace,
  setMembersPhase,
  setSetPhase,
} from '../persistence/set-edits'
import type { SetEditor, SetEditOutcome } from '../persistence/set-editor'
import {
  isSetLibraryChoice,
  removeSetMembers,
  type SetCandidate,
  type SetLibrary,
  setMemberOf,
} from '../persistence/set-members'
import { Button } from './components/button'
import { Checkbox } from './components/checkbox'
import { CollapsibleChevron } from './components/collapsible'
import { TREE_ROW_INDENT_PX } from './components/tree-row'
import { DialogNavPage } from './components/dialog-nav'
import { ProjectSettingsPage } from './project-settings-page'
import { DragCard, DragGhost } from './components/drag-ghost'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './components/dropdown-menu'
import { IconButton } from './components/icon-button'
import { InsertionLine } from './components/insertion-line'
import { toast } from './components/sonner'
import { RowSelectionBar } from './components/row-selection-bar'
import { TooltipProvider } from './components/tooltip'
import {
  DATA_TABLE_LABEL_CLASS,
  DATA_TABLE_TEXT_CLASS,
  DataTable,
  DataTableCell,
  type DataTableColumn,
  DataTableLastCell,
  DataTableRow,
  DataTableRowLabel,
} from './data-table'
import { SelectCell } from './data-table-cells'
import { SelectItem } from './components/select'
import { useProjectLocationActions } from './project-location-actions'
import { useProjectSavedIn } from './store-in-row'
import type { ProjectLocation } from './project-location'
import { ProjectLocationChipView } from './project-location-chip'
import { NewInFolderBadge } from './project-folders/new-in-folder-view'
import { useLocationWorkspaces, useProjectLocations } from './project-locations'
import {
  DialogSidebar,
  DialogSidebarFilter,
  DialogSidebarPane,
  DialogSidebarSearch,
  DialogSidebarSelect,
} from './dialog-sidebar'
import { DocumentDialog, DocumentDialogActions } from './document-dialog-parts'
import { DragSessionProvider, useDragSource, useDropRows } from './drag/drag-session'
import { fileDropKind } from '../shell/file-drop/rules'
import {
  intakePdfsOf,
  pickPdfFiles,
  projectSheetsIntake,
  runProjectIntake,
} from './project-intake/intake-ui'
import { requestProjectDialog } from '../shell/project-dialog-request'
import {
  canOpenProjectSheets,
  openProjectSheets,
  type ProjectSheetsFilter,
} from '../shell/project-sheets-route'
import { useFileDropTarget } from '../shell/ui/file-drop/targets'
import { projectTrashGroups, trashProject } from './delete-project'
import { DeleteProjectDialog } from './delete-project-dialog'
import {
  type InsertionMark,
  type TreeDropTarget,
  treeDropMark,
  treeDropTarget,
  useListDrag,
} from './hooks/use-list-drag'
import { cn } from './lib/utils'
import { useRowRename } from './rename-input'
import './dialog-layout-touch.css'
import { SetsDialogRegisterRows } from './sets-dialog-register'
import {
  moveMenuEntries,
  RowMenu,
  RowMenuEntries,
  RowMenuItem,
  RowMenuSeparator,
  RowMenuSub,
} from './row-menu'
import {
  SetDocumentChoiceList,
  type SetDocumentChoices,
  useSetDocumentChoice,
} from './set-document-choices'
import {
  initialSetsDialogSet,
  newSetName,
  SETS_ARCHIVED_GROUP,
  SETS_NO_FOLDER_GROUP,
  type SetsDialogMemberGroup,
  type SetsDialogMemberRow,
  type SetsDialogSet,
  setsDialogAddMembers,
  setsDialogEmpty,
  setsDialogFolderChecked,
  setsDialogFolderOfRow,
  setsDialogFolderRowId,
  setsDialogItemCount,
  setsDialogMemberDrop,
  setsDialogMemberGroups,
  setsDialogRegister,
  type SetsLocationFilter,
  setsLocationFilterIn,
  setsLocationFilterOptions,
  setsSidebarGroups,
} from './sets-dialog-model'

/**
 * The app the dialog is open in; `shell`: the shell's All projects… and Open project… (project
 * routes and motion), whose Open project goes to the project's overview.
 */
type SetsDialogContext = 'pdf' | 'design' | 'estimate' | 'shell'

/** A document kind a set lists. */
export type SetsDialogDocumentKind = 'pdf' | 'design' | 'estimate'

/** The open document: its library id, kind and name (a detail board too). */
interface SetsDialogDocument {
  id: string
  kind: ProjectMemberKind
  name: string
}

/** The library methods the dialog reads and edits with (the platform's `LibraryStore`). */
export interface SetsDialogLibrary extends SetLibrary {
  subscribe(listener: () => void): () => void
  /** This page's own committed writes; returns the unsubscribe. */
  subscribeOwnWrites?(listener: () => void): () => void
  listLibrary(): Promise<LibraryEntry[]>
  listFolders(): Promise<LibraryFolder[]>
  /** The sets outside Trash; `include` lists archived sets too. */
  listProjects(options?: { archived?: 'exclude' | 'include' | 'only' }): Promise<LibraryEntry[]>
  moveToFolder(ids: readonly string[], folderId: string | null): Promise<void>
  createFolder(name: string): Promise<LibraryFolder>
  renameFolder(id: string, name: string): Promise<void>
  deleteFolder(id: string): Promise<void>
  archiveProject(id: string, archived: boolean): Promise<void>
  trash(id: string, baseRevisionId: string): Promise<void>
  /** Every document's revision outside Trash; absent: Move to Trash… offers no documents. */
  documentRevisions?(): Promise<Record<string, string>>
  /** A cost book's stored document (Project settings' markup templates); absent: none. */
  readEstimatorDocument?(kind: 'cost-book', id: string): Promise<Record<string, unknown>>
}

/** The editor the dialog's edits go through: the tab's shared one (`sharedSetEditor`). */
export type SetsDialogEditor = Pick<SetEditor, 'read' | 'edit' | 'undo' | 'nextStep'>

export interface SetsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The app: Open set and Slip sheet… in the PDF app, Show set and Open in PDF app elsewhere. */
  context: SetsDialogContext
  library: SetsDialogLibrary
  editor: SetsDialogEditor
  /** The open document (Add this PDF / design / estimate, the sidebar's dots); null: none. */
  document: SetsDialogDocument | null
  /** The PDFs open in tabs (PDF app: Add › Open PDFs and the PDF picker's Open group). */
  openPdfs?: readonly { id: string; name: string; folderId?: string }[]
  /** Files from the computer in the PDF picker (Browse…, drop); absent: none. */
  upload?: SetDocumentChoices['upload']
  /** The set the app shows (the Set panel's, the Set section's); chosen when the dialog opens. */
  shownSetId?: string | null
  /** The set to open on (Manage set…); wins over `shownSetId`. */
  initialSetId?: string | null
  /** The page to open on: an Add from library page (Home's Drawings › Add › From library…). */
  initialPage?: `add-${SetsDialogDocumentKind}` | null
  /**
   * PDF app footer: shows the set in the Set panel; the shell's: opens the project's overview, also
   * on a double-click of a project. The dialog closes.
   */
  onOpenSet?: (setId: string) => void
  /** Design app and Estimator footer (SD7): makes the set the tab's current set; the dialog closes. */
  onShowSet?: (setId: string) => void
  /**
   * Design app and Estimator: the set's ⋯ › Open project (its overview since `PRM-2`); the dialog
   * closes.
   */
  onOpenInPdfApp?: (setId: string) => void
  /** The set's ⋯ › Export project…; the dialog closes. Absent: not offered. */
  onExport?: (setId: string) => void
  /** PDF app: the set's ⋯ › Slip sheet…; the dialog closes. */
  onSlipSheet?: (setId: string) => void
  /** PDF app: Add › From disk…, files imported and added to the set; resolves to the refusal. */
  onAddFromDisk?: (setId: string) => Promise<string | null>
  /**
   * PDFs dropped on the pane copied into the library (the design app and the Estimator, through
   * the PDF app's import the router lends); the PDF app's `upload` imports them otherwise. Neither:
   * the pane takes no drop.
   */
  importPdfs?: (files: readonly File[]) => Promise<readonly { id: string; name: string }[]>
  /** A member's Open (of set `setId`, which goes with it); the dialog closes. Absent: not offered. */
  onOpenDocument?: (documentId: string, kind: ProjectMemberKind, setId: string) => void
  /** A member's Locate file… (the app finds a moved file). Absent: not offered. */
  onLocateMember?: (setId: string, documentId: string) => void
  /**
   * A member's Rename, in place on its row (`useDocumentRename`): rejects with the reason it was
   * refused. Absent: not offered.
   */
  onRenameDocument?: (documentId: string, kind: ProjectMemberKind, name: string) => Promise<void>
  /**
   * A set made with + New set, once its name is settled (the in-place rename accepted or left,
   * another set chosen, or the dialog closed): desktop writes its `.auxx` in the Save in folder.
   * Absent: nothing more.
   */
  onSetCreated?: (setId: string, name: string) => void
}

const KIND_LABELS: Readonly<Record<ProjectMemberKind, string>> = {
  pdf: 'PDF',
  design: 'Design',
  estimate: 'Estimate',
  board: 'Board',
}
const KIND_NOUNS: Readonly<Record<ProjectMemberKind, string>> = {
  pdf: 'PDF',
  design: 'design',
  estimate: 'estimate',
  board: 'board',
}

type Page = 'sets' | 'settings' | `add-${SetsDialogDocumentKind}`

const kindIcon = (kind: ProjectMemberKind) =>
  kind === 'design' ? (
    <Building2 aria-hidden />
  ) : kind === 'estimate' ? (
    <Calculator aria-hidden />
  ) : kind === 'board' ? (
    <LayoutDashboard aria-hidden />
  ) : (
    <FileText aria-hidden />
  )

const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback

/** What the dialog has read: the sets (with their documents), folders and the library. */
interface SetsDialogData {
  entries: LibraryEntry[]
  folders: LibraryFolder[]
  /** The sets' entries, archived included. */
  sets: LibraryEntry[]
  /** Each set as read (`SetEditor.read`: the Set panel's when shown); absent: not readable. */
  documents: ReadonlyMap<string, ProjectDocument>
}

/** Reads the library on open and after every change, while the dialog is open. */
function useSetsDialogData(library: SetsDialogLibrary, editor: SetsDialogEditor, open: boolean) {
  const [data, setData] = useState<SetsDialogData | null>(null)
  const generation = useRef(0)
  /** The projects listed last, so this page's own writes read again only when they change. */
  const listedIds = useRef<ReadonlySet<string>>(new Set())
  listedIds.current = new Set(data?.sets.map((entry) => entry.id))
  const refresh = useCallback(async () => {
    const mine = ++generation.current
    try {
      const [sets, folders, entries] = await Promise.all([
        library.listProjects({ archived: 'include' }),
        library.listFolders(),
        library.listLibrary(),
      ])
      const read = await Promise.all(sets.map((entry) => editor.read(entry.id).catch(() => null)))
      if (mine !== generation.current) return
      const documents = new Map<string, ProjectDocument>()
      for (const set of read) if (set) documents.set(set.documentId, set)
      setData({ entries, folders, sets, documents })
    } catch {
      // The library could not be read: what was read last stays.
    }
  }, [library, editor])
  useEffect(() => {
    if (!open) return
    void refresh()
    const others = library.subscribe(() => void refresh())
    // This page's own writes change the list of projects only from outside the dialog (a project
    // deleted from the settings dialog over it): read again then, not on the dialog's own edits,
    // which it shows itself (`put`).
    const own = library.subscribeOwnWrites?.(
      () =>
        void library.listProjects({ archived: 'include' }).then((sets) => {
          const listed = listedIds.current
          if (sets.length !== listed.size || sets.some((entry) => !listed.has(entry.id)))
            void refresh()
        }),
    )
    return () => {
      others()
      own?.()
    }
  }, [open, library, refresh])
  /** Puts a set as an edit left it, before the library's change notice reads it again. */
  const put = useCallback((set: ProjectDocument) => {
    setData((current) => {
      if (!current) return current
      const documents = new Map(current.documents)
      documents.set(set.documentId, set)
      return { ...current, documents }
    })
  }, [])
  return { data, refresh, put }
}

/** The drag session's payload type of sets dragged in the sidebar onto a library folder. */
const SETS_PAYLOAD = 'sets-dialog-sets'

/**
 * The dialog in its own drag session (sets dragged onto a library folder), so it drags alike in
 * every app.
 */
export function SetsDialog(props: SetsDialogProps) {
  return (
    <DragSessionProvider>
      <SetsDialogContent {...props} />
    </DragSessionProvider>
  )
}

const NO_ENTRIES: readonly LibraryEntry[] = []

/** A project's place as the sidebar's filter reads it (`SetsDialogSet.location`). */
const placeOf = (location: ProjectLocation): NonNullable<SetsDialogSet['location']> =>
  location.workspace
    ? { place: 'workspace', workspaceId: location.workspace.id }
    : { place: 'device' }

function SetsDialogContent({
  open,
  onOpenChange,
  context,
  library,
  editor,
  document,
  openPdfs = [],
  upload,
  importPdfs,
  shownSetId = null,
  initialSetId = null,
  initialPage = null,
  onOpenSet,
  onShowSet,
  onOpenInPdfApp,
  onExport,
  onSlipSheet,
  onAddFromDisk,
  onOpenDocument,
  onLocateMember,
  onRenameDocument,
  onSetCreated,
}: SetsDialogProps) {
  const { data, refresh, put } = useSetsDialogData(library, editor, open)
  // The listing brings working copies in and out of Trash with their documents (`followTrash`).
  const cloudDocuments = useCloudDocumentsHost()
  useEffect(() => {
    if (open) void cloudDocuments?.refresh()
  }, [open, cloudDocuments])
  // Where each project lives: its row's icon, the pane header's chip and the sidebar's location
  // filter; nothing without a cloud.
  const locationProjects = useMemo(
    () =>
      (data?.sets ?? []).map((entry) => ({
        id: entry.id,
        members: data?.documents.get(entry.id)?.members ?? null,
      })),
    [data],
  )
  const locations = useProjectLocations(locationProjects, data?.entries ?? NO_ENTRIES)
  const locationWorkspaces = useLocationWorkspaces()
  const locationOptions = useMemo(
    () => setsLocationFilterOptions(locationWorkspaces),
    [locationWorkspaces],
  )
  const [locationFilterChosen, setLocationFilter] = useState<SetsLocationFilter>('all')
  const locationFilter = setsLocationFilterIn(locationFilterChosen, locationOptions)
  const [chosen, setChosen] = useState<string | null>(null)
  const [setQuery, setSetQuery] = useState('')
  const [filter, setFilter] = useState('')
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set())
  const [closedGroups, setClosedGroups] = useState<ReadonlySet<string>>(new Set())
  const [archivedOpen, setArchivedOpen] = useState(false)
  const [closedFolders, setClosedFolders] = useState<ReadonlySet<string>>(new Set())
  // The library folders made in the dialog: listed while empty, until it closes.
  const [madeFolders, setMadeFolders] = useState<ReadonlySet<string>>(new Set())
  const [page, setPage] = useState<Page>('sets')
  const [error, setError] = useState<string | null>(null)
  const [, setHistoryVersion] = useState(0)
  // The set is chosen (`initialSetsDialogSet`) once the library is read after opening.
  const opening = useRef(false)
  // The set + New set made whose name is not settled yet (`onSetCreated`).
  const unnamed = useRef<{ id: string; name: string } | null>(null)
  const settleNewSet = (name?: string) => {
    const made = unnamed.current
    if (!made) return
    unnamed.current = null
    onSetCreated?.(made.id, name ?? made.name)
  }

  useEffect(() => {
    if (!open) {
      settleNewSet()
      return
    }
    opening.current = true
    setSetQuery('')
    setFilter('')
    setChecked(new Set())
    setMadeFolders(new Set())
    setPage(initialPage ?? 'sets')
    setError(null)
  }, [open])

  const sidebarSets: SetsDialogSet[] = (data?.sets ?? []).map((entry) => {
    const set = data?.documents.get(entry.id)
    return {
      id: entry.id,
      name: set?.name ?? entry.name,
      ...(entry.folderId !== undefined && { folderId: entry.folderId }),
      archived: entry.archived === true,
      itemCount: set ? setsDialogItemCount(set) : null,
      holdsDocument:
        !!document && !!set?.members.some((member) => member.documentId === document.id),
      ...(locations.get(entry.id) && {
        location: placeOf(locations.get(entry.id) as ProjectLocation),
      }),
    }
  })
  const folders = data?.folders ?? []

  useEffect(() => {
    if (!data || !opening.current) return
    opening.current = false
    setChosen(initialSetsDialogSet(sidebarSets, folders, { initialSetId, shownSetId }))
    // Only once the library is read after opening.
  }, [data])

  const entryOf = (id: string | null) => data?.sets.find((entry) => entry.id === id) ?? null
  // A set gone meanwhile (Trash, another tab) falls back to the first listed.
  const chosenEntry =
    entryOf(chosen) ?? entryOf(initialSetsDialogSet(sidebarSets, folders, { shownSetId }))
  const set = chosenEntry ? (data?.documents.get(chosenEntry.id) ?? null) : null
  const chosenLocationActions = useProjectLocationActions(chosenEntry?.id)
  const archived = chosenEntry?.archived === true

  const choose = (id: string) => {
    if (unnamed.current && unnamed.current.id !== id) settleNewSet()
    setChosen(id)
    setChecked(new Set())
    setFilter('')
    setError(null)
  }
  const close = () => onOpenChange(false)
  const bump = () => setHistoryVersion((version) => version + 1)

  /** The outcome of an edit or undo: its refusal in the footer, the set as it left it. */
  const settle = (outcome: SetEditOutcome) => {
    if (!outcome.ok) setError(outcome.reason)
    else {
      setError(null)
      if (outcome.changed) put(outcome.set)
    }
    bump()
    return outcome
  }
  /** One step of set `id`'s history (SD2). */
  const editSet = async (
    id: string,
    label: string,
    change: (set: ProjectDocument) => ProjectDocument,
  ) => settle(await editor.edit(id, label, change))
  const undo = async (redo: boolean) => {
    if (!chosenEntry) return
    settle(await editor.undo(chosenEntry.id, redo))
  }
  /** A library action (create, archive, folder, Trash): the refusal in the footer, read again. */
  const libraryAction = async (run: () => Promise<unknown>, fallback: string) => {
    try {
      await run()
      setError(null)
      await refresh()
      return true
    } catch (caught) {
      setError(messageOf(caught, fallback))
      return false
    }
  }

  const rename = useRowRename(
    (id, name) => {
      void editSet(id, 'Rename project', (current) => renameSet(current, name)).then((outcome) => {
        if (unnamed.current?.id === id) settleNewSet(outcome.ok ? name : undefined)
      })
      return null
    },
    (id) => {
      if (unnamed.current?.id === id) settleNewSet()
    },
  )

  // ⌘Z / ⇧⌘Z (and Ctrl+Y) undo and redo the chosen set's last edit, outside text fields.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const mod = event.metaKey || event.ctrlKey
    const key = event.key.toLowerCase()
    if (!mod || (key !== 'z' && key !== 'y') || event.altKey) return
    const target = event.target as HTMLElement | null
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
    event.preventDefault()
    event.stopPropagation()
    void undo(key === 'y' || event.shiftKey)
  }

  // L6: opened from a document, a new project goes where that document is (it is usually the
  // project's first member, and a workspace project refuses one only on this device).
  const documentEntry = document ? data?.entries.find((entry) => entry.id === document.id) : null
  const savedIn = useProjectSavedIn(
    useMemo(
      () => (document ? [documentEntry?.cloud?.orgId ?? null] : undefined),
      [document, documentEntry],
    ),
  )
  const newSet = async () => {
    const name = newSetName(sidebarSets.map((item) => item.name))
    const folderId = chosenEntry?.folderId ?? null
    let created: ProjectDocument | null = null
    const done = await libraryAction(async () => {
      created = await library.createProject(name)
      if (folderId) await library.moveToFolder([created.documentId], folderId)
    }, 'The project could not be created.')
    const made = created as ProjectDocument | null
    if (!done || !made) return
    // L6: saved where the last new project was (Saved in, remembered per person).
    const refusal = savedIn ? await savedIn.create(made.documentId, 'project') : null
    if (refusal) setError(`The project was made on this device. ${refusal}`)
    choose(made.documentId)
    unnamed.current = { id: made.documentId, name: made.name }
    rename.start(made.documentId, made.name)
  }

  const duplicate = async (entry: LibraryEntry, source: ProjectDocument) => {
    const name = newSetName(
      sidebarSets.map((item) => item.name),
      `${source.name} copy`,
    )
    let copy: ProjectDocument | null = null
    const done = await libraryAction(async () => {
      const fresh = createProjectDocument({ name, members: source.members })
      const draft = reviseProjectDocument(fresh, (next) => {
        if (source.folders) next.folders = structuredClone(source.folders)
        if (source.phase) next.phase = source.phase
        // PG8: a duplicate keeps the source's guides and their project changes.
        if (source.guides) next.guides = structuredClone(source.guides)
      })
      copy = await library.saveProject(draft, null)
      if (entry.folderId) await library.moveToFolder([copy.documentId], entry.folderId)
    }, 'The project could not be duplicated.')
    const made = copy as ProjectDocument | null
    if (done && made) choose(made.documentId)
  }

  const archive = (id: string, on: boolean) =>
    libraryAction(
      () => library.archiveProject(id, on),
      on ? 'The project could not be archived.' : 'The project could not be unarchived.',
    )

  // Move to Trash… asks in `DeleteProjectDialog`, which offers the project's own documents too.
  const [trashing, setTrashing] = useState<{ source: ProjectDocument; busy: boolean } | null>(null)
  const moveToTrash = (_entry: LibraryEntry, source: ProjectDocument) =>
    setTrashing({ source, busy: false })
  const confirmTrash = async (ids: readonly string[]) => {
    if (!trashing) return
    setTrashing({ ...trashing, busy: true })
    const refusal = await trashProject(library, trashing.source, ids)
    if (refusal) {
      setError(refusal)
      setTrashing({ ...trashing, busy: false })
      return
    }
    setError(null)
    setTrashing(null)
    setChosen(null)
    await refresh()
  }

  /** Adds `documents` as one step: at the end, or at `target` of the members' tree (a drop). */
  const addDocuments = async (
    documents: readonly SetCandidate[],
    target: TreeDropTarget | null = null,
  ) => {
    if (!set || !documents.length) return null
    let members: ProjectMember[]
    try {
      members = await Promise.all(documents.map((candidate) => setMemberOf(library, candidate)))
    } catch (caught) {
      const reason = messageOf(caught, 'The documents could not be read.')
      setError(reason)
      return reason
    }
    const outcome = await editSet(
      set.documentId,
      documents.length === 1 ? `Add ${documents[0].name}` : `Add ${documents.length} documents`,
      (current) => setsDialogAddMembers(current, members, target),
    )
    return outcome.ok ? null : outcome.reason
  }

  // What can be added: the open document, the open PDFs and the library's documents of each kind.
  const memberIds = new Set(set?.members.map((member) => member.documentId) ?? [])
  const thisDocument = document && !memberIds.has(document.id) ? document : null
  const openToAdd = context === 'pdf' ? openPdfs.filter((item) => !memberIds.has(item.id)) : []
  const libraryOf = (kind: SetsDialogDocumentKind) =>
    data?.entries.filter((entry) => isSetLibraryChoice(entry, kind, memberIds)) ?? null
  const choicesOf = (kind: SetsDialogDocumentKind): SetDocumentChoices => {
    const open = kind === 'pdf' ? openToAdd : []
    const openIds = new Set(open.map((item) => item.id))
    return {
      open,
      library:
        libraryOf(kind)
          ?.filter((entry) => !openIds.has(entry.id))
          .map((entry) => ({
            id: entry.id,
            name: entry.name,
            ...(entry.folderId !== undefined && { folderId: entry.folderId }),
          })) ?? null,
      folders,
      ...(kind === 'pdf' && upload && { upload }),
    }
  }
  const nameOf = (id: string) =>
    data?.entries.find((entry) => entry.id === id)?.name ??
    openPdfs.find((item) => item.id === id)?.name ??
    id
  const addThis = () =>
    thisDocument &&
    void addDocuments([{ id: thisDocument.id, name: thisDocument.name, kind: thisDocument.kind }])
  const addOpen = () =>
    void addDocuments(openToAdd.map((item) => ({ id: item.id, name: item.name, kind: 'pdf' })))
  /** Where intake is lent, PDFs from the computer are taken in as sheets. */
  const addDrawings = () => {
    const sheets = projectSheetsIntake()
    if (!set || !sheets) return false
    const projectId = set.documentId
    void pickPdfFiles()
      .then((files) => runProjectIntake(projectId, intakePdfsOf(files), sheets))
      .finally(() => void refresh())
    return true
  }
  const fromDisk = () => {
    if (!set || !onAddFromDisk || addDrawings()) return
    void onAddFromDisk(set.documentId).then((refusal) => {
      if (refusal) setError(refusal)
      void refresh()
    })
  }
  const newFolder = () => {
    if (!set) return
    const taken = new Set((set.folders ?? []).map((folder) => folder.name.toLowerCase()))
    let name = 'New folder'
    for (let number = 2; taken.has(name.toLowerCase()); number++) name = `New folder ${number}`
    const id = globalThis.crypto.randomUUID()
    void editSet(set.documentId, 'New folder', (current) => addSetFolder(current, name, id)).then(
      (outcome) => {
        if (outcome.ok && outcome.changed) renameFolder.start(id, name)
      },
    )
  }
  const renameFolder = useRowRename((id, name) => {
    if (set)
      void editSet(set.documentId, 'Rename folder', (current) => renameSetFolder(current, id, name))
    return null
  })
  const renameMember = useRowRename((id, name) => {
    const member = set?.members.find((entry) => entry.documentId === id)
    if (member && onRenameDocument)
      void libraryAction(
        () => onRenameDocument(id, projectMemberKind(member), name),
        'The document could not be renamed.',
      )
    return null
  })

  // Library folders: New folder (the sidebar's foot, Move to folder › New folder…), renamed in
  // place on their heading, deleted while nothing is in them.
  const renameLibraryFolder = useRowRename((id, name) => {
    void libraryAction(() => library.renameFolder(id, name), 'The folder could not be renamed.')
    return null
  })
  const newLibraryFolder = async (moveSetId?: string) => {
    const name = newSetName(
      folders.map((folder) => folder.name),
      'New folder',
    )
    let made: LibraryFolder | null = null
    const done = await libraryAction(async () => {
      made = await library.createFolder(name)
      if (moveSetId) await library.moveToFolder([moveSetId], made.id)
    }, 'The folder could not be created.')
    const folder = made as LibraryFolder | null
    if (!done || !folder) return
    setMadeFolders((current) => new Set(current).add(folder.id))
    renameLibraryFolder.start(folder.id, folder.name)
  }
  /** Whether library folder `id` holds nothing (no document, set or Trash entry). */
  const folderEmpty = (id: string) => !data?.entries.some((entry) => entry.folderId === id)
  const deleteLibraryFolder = (id: string) =>
    void libraryAction(() => library.deleteFolder(id), 'The folder could not be deleted.')
  // Sets dragged onto a folder's group (or No folder) on the drag session.
  const { startDrag } = useDragSource()
  const setDrop = useDropRows({
    type: SETS_PAYLOAD,
    accepts: () => null,
    onDrop: (groupId, payload) =>
      void libraryAction(
        () => library.moveToFolder(payload.ids, groupId === SETS_NO_FOLDER_GROUP ? null : groupId),
        'The project could not be moved.',
      ),
  })

  /**
   * A project's ⋯ entries, the same in the pane header (the chosen project, with Undo and Redo in
   * `history`) and on each project's sidebar row: Project settings…, Rename, Duplicate, Move to
   * folder, Export, Slip sheet, Open project, Archive and Move to Trash…. Built of `RowMenu*` parts,
   * so they draw in the header's menu, the row's ⋯ and its right-click menu alike.
   */
  const projectMenuItems = (entry: LibraryEntry, source: ProjectDocument, history?: ReactNode) => (
    <>
      <RowMenuItem
        data-testid="sets-dialog-settings"
        onSelect={() => {
          // The one settings dialog, over this one; a page here without a shell.
          if (!requestProjectDialog({ projectId: entry.id, dialog: 'settings' })) {
            if (entry.id !== chosenEntry?.id) choose(entry.id)
            setPage('settings')
          }
        }}
      >
        <Settings2 />
        Project settings…
      </RowMenuItem>
      <RowMenuItem
        data-testid="sets-dialog-rename"
        onSelect={() => {
          // The rename field is the pane header's: the project is chosen first.
          if (entry.id !== chosenEntry?.id) choose(entry.id)
          rename.start(entry.id, source.name)
        }}
      >
        <TextCursorInput />
        Rename
      </RowMenuItem>
      <RowMenuItem
        data-testid="sets-dialog-duplicate"
        onSelect={() => void duplicate(entry, source)}
      >
        <Copy />
        Duplicate
      </RowMenuItem>
      <RowMenuSub
        label={
          <>
            <FolderInput />
            Move to folder
          </>
        }
      >
        {[{ id: '', name: 'No folder' }, ...folders].map((folder) => (
          <RowMenuItem
            key={folder.id}
            disabled={(entry.folderId ?? '') === folder.id}
            onSelect={() =>
              void libraryAction(
                () => library.moveToFolder([entry.id], folder.id || null),
                'The project could not be moved.',
              )
            }
          >
            {folder.id ? <Folder /> : <FolderMinus />}
            {folder.name}
          </RowMenuItem>
        ))}
        <RowMenuSeparator />
        <RowMenuItem
          data-testid="sets-dialog-move-new-folder"
          onSelect={() => void newLibraryFolder(entry.id)}
        >
          <FolderPlus />
          New folder…
        </RowMenuItem>
      </RowMenuSub>
      <RowMenuSeparator />
      {onExport && (
        <RowMenuItem
          data-testid="sets-dialog-export"
          onSelect={() => {
            onExport(entry.id)
            close()
          }}
        >
          <FileDown />
          Export project…
        </RowMenuItem>
      )}
      {context === 'pdf' && onSlipSheet && (
        <RowMenuItem
          data-testid="sets-dialog-slip-sheet"
          onSelect={() => {
            onSlipSheet(entry.id)
            close()
          }}
        >
          <Layers />
          Slip sheet…
        </RowMenuItem>
      )}
      {context !== 'pdf' && onOpenInPdfApp && (
        <RowMenuItem
          data-testid="sets-dialog-open-in-pdf"
          onSelect={() => {
            onOpenInPdfApp(entry.id)
            close()
          }}
        >
          <ExternalLink />
          Open project
        </RowMenuItem>
      )}
      {history && (
        <>
          <RowMenuSeparator />
          {history}
        </>
      )}
      <RowMenuSeparator />
      <RowMenuItem
        data-testid="sets-dialog-archive"
        onSelect={() => void archive(entry.id, entry.archived !== true)}
      >
        {entry.archived ? <ArchiveRestore /> : <Archive />}
        {entry.archived ? 'Unarchive' : 'Archive'}
      </RowMenuItem>
      <RowMenuItem
        variant="destructive"
        data-testid="sets-dialog-trash"
        onSelect={() => void moveToTrash(entry, source)}
      >
        <Trash2 />
        Move to Trash…
      </RowMenuItem>
    </>
  )
  // The sidebar.
  const groups = setsSidebarGroups(sidebarSets, folders, {
    query: setQuery,
    closed: closedGroups,
    archivedOpen,
    keep: madeFolders,
    dragging: setDrop.dragging,
    location: locationFilter,
  })
  const sidebarItems = groups.flatMap((group) =>
    group.sets.map((item) => ({
      value: item.id,
      label: item.name,
      icon: <Files aria-hidden />,
      group: group.id,
      secondary: (
        <span className="flex items-center gap-1.5">
          <ProjectLocationChipView location={locations.get(item.id) ?? null} compact />
          {item.holdsDocument && (
            <span
              className="size-1.5 rounded-full bg-primary"
              role="img"
              aria-label={`Holds this ${document ? KIND_NOUNS[document.kind] : 'document'}`}
              data-testid={`sets-dialog-holds-${item.id}`}
            />
          )}
          {/* PF6: files new in the project's bound folders. */}
          <NewInFolderBadge projectId={item.id} />
          {item.itemCount ?? ''}
        </span>
      ),
      data: { 'data-testid': `sets-dialog-set-${item.id}` } as const,
      ...(entryOf(item.id) &&
        data?.documents.get(item.id) && {
          menu: {
            label: `Project actions ${item.name}`,
            items: projectMenuItems(
              entryOf(item.id) as LibraryEntry,
              data.documents.get(item.id) as ProjectDocument,
            ),
          },
        }),
    })),
  )
  const sidebarGroups = groups.map((group) => {
    const renamingFolder = group.folder ? renameLibraryFolder.row(group.id, 'Folder name') : null
    return {
      id: group.id,
      ...(group.label !== undefined && { label: group.label }),
      ...(group.archived && { pinBottom: true }),
      ...(!group.archived && { dropProps: setDrop.dropRowProps(group.id) }),
      ...(group.sets.length === 0 && { keepEmpty: true }),
      ...(group.folder && {
        titleContent: renamingFolder?.titleContent,
        actions: renamingFolder?.actions ?? (
          <RowMenu label={`Folder actions ${group.label}`}>
            <RowMenuItem onSelect={() => renameLibraryFolder.start(group.id, group.label ?? '')}>
              <TextCursorInput />
              Rename
            </RowMenuItem>
            {folderEmpty(group.id) && (
              <RowMenuItem
                variant="destructive"
                data-testid="sets-dialog-delete-folder"
                onSelect={() => deleteLibraryFolder(group.id)}
              >
                <Trash2 />
                Delete folder
              </RowMenuItem>
            )}
          </RowMenu>
        ),
      }),
      ...(group.label !== undefined && {
        collapse: {
          open: group.open,
          count: group.archived ? group.count : undefined,
          onOpenChange: (next: boolean) => {
            if (group.id === SETS_ARCHIVED_GROUP) setArchivedOpen(next)
            else {
              const closed = new Set(closedGroups)
              if (next) closed.delete(group.id)
              else closed.add(group.id)
              setClosedGroups(closed)
            }
          },
        },
      }),
    }
  })
  const sidebar = (
    <>
      <DialogSidebarSearch
        label="Search projects"
        placeholder="Search projects…"
        value={setQuery}
        testId="sets-dialog-search"
        onChange={setSetQuery}
      />
      {locationOptions.length > 0 && (
        // The location filter (L5): All, This device and each workspace.
        <DialogSidebarFilter<SetsLocationFilter>
          label="Saved in"
          value={locationFilter}
          testId="sets-dialog-location-filter"
          onValueChange={setLocationFilter}
        >
          {locationOptions.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </DialogSidebarFilter>
      )}
      <DialogSidebar
        aria-label="Projects"
        items={sidebarItems}
        groups={sidebarGroups}
        value={chosenEntry?.id ?? ''}
        onValueChange={choose}
        addAction={[
          { label: 'New project', onClick: () => void newSet() },
          {
            label: 'New folder',
            icon: <FolderPlus />,
            onClick: () => void newLibraryFolder(),
            data: { 'data-testid': 'sets-dialog-new-library-folder' },
          },
        ]}
        {...(context === 'shell' &&
          onOpenSet && {
            // A double-click opens the project, as the footer's Open project.
            onItemDoubleClick: (id: string) => {
              onOpenSet(id)
              close()
            },
          })}
        onItemPointerDown={(id, event) => {
          const item = sidebarSets.find((candidate) => candidate.id === id)
          if (!item) return
          startDrag(event, {
            type: SETS_PAYLOAD,
            ids: [id],
            cards: [<DragCard key={id} icon={<Files />} name={item.name} />],
          })
        }}
      />
    </>
  )

  // The pane.
  const names = new Map(
    (data?.entries ?? []).filter((entry) => !entry.trashed).map((entry) => [entry.id, entry.name]),
  )
  const memberGroups = set ? setsDialogMemberGroups(set, names, filter) : []
  const rows = memberGroups.flatMap((group) => group.rows)
  const checkedRows = rows.filter((row) => checked.has(row.documentId))
  const toggle = (ids: readonly string[], on: boolean) => {
    const next = new Set(checked)
    for (const id of ids)
      if (on) next.add(id)
      else next.delete(id)
    setChecked(next)
  }
  const folderOpen = (folderId: string) => !closedFolders.has(folderId) || !!filter.trim()
  const setFolderOpen = (folderId: string, on: boolean) =>
    setClosedFolders((current) => {
      const next = new Set(current)
      if (on) next.delete(folderId)
      else next.add(folderId)
      return next
    })
  // The members' drag (`useListDrag` as a tree): the open rows in table order, a folder row taking
  // drops into it and opening when held; checked rows drag together.
  const treeIds = memberGroups.flatMap((group) => [
    ...(group.folder ? [setsDialogFolderRowId(group.folder.id)] : []),
    ...(!group.folder || folderOpen(group.folder.id)
      ? group.rows.map((row) => row.documentId)
      : []),
  ])
  const folderRowOf = new Map(
    memberGroups.flatMap((group) =>
      group.folder
        ? group.rows.map((row) => [row.documentId, setsDialogFolderRowId(group.folder?.id ?? '')])
        : [],
    ),
  )
  /** A member in a folder is one step in (its icon and name, and the drop line beside it). */
  const memberDepth = (id: string) => (folderRowOf.has(id) ? 1 : 0)
  const memberDrag = useListDrag({
    ids: treeIds,
    selectedIds: [...checked],
    disabled: !set,
    tree: {
      parentOf: (id) => folderRowOf.get(id) ?? null,
      depthOf: memberDepth,
      acceptsInto: (id) => setsDialogFolderOfRow(id) !== null,
    },
    canDrop: (movingIds, target) =>
      !!set && target.kind !== 'slot' && setsDialogMemberDrop(set, movingIds, target) !== set,
    onDrop: (movingIds, target) => {
      if (!set || target.kind === 'slot') return
      // "Move to folder" when a dragged member changes folder, else a move within its group.
      const folderOf = (from: ProjectDocument, id: string) =>
        from.members.find((member) => member.documentId === id)?.folderId ?? null
      const moved = setsDialogMemberDrop(set, movingIds, target)
      const label = movingIds.some((id) => folderOf(set, id) !== folderOf(moved, id))
        ? 'Move to folder'
        : movingIds.length === 1
          ? `Move ${nameOf(movingIds[0])}`
          : `Move ${movingIds.length} documents`
      void editSet(set.documentId, label, (current) =>
        setsDialogMemberDrop(current, movingIds, target),
      )
    },
    onHoverOpen: (id) => {
      const folderId = setsDialogFolderOfRow(id)
      if (folderId === null || folderOpen(folderId)) return false
      setFolderOpen(folderId, true)
      return true
    },
    onHoverClose: (id) => {
      const folderId = setsDialogFolderOfRow(id)
      if (folderId !== null) setFolderOpen(folderId, false)
    },
  })
  const dragged = new Set(memberDrag.drag?.phase === 'dragging' ? memberDrag.drag.movingIds : [])

  // Files from the computer dropped on the pane (the window's drop layer hands them over and
  // outlines the pane): PDFs are imported into the library and added as one step, where the
  // insertion line shows (between rows or into a folder row; the end in the empty state). `.auxx`
  // designs and estimates are added from the library, not from a file.
  const importDropped = importPdfs ?? upload?.importFiles
  const dropRef = useRef<HTMLDivElement | null>(null)
  const [fileDrop, setFileDrop] = useState<{
    target: TreeDropTarget
    mark: InsertionMark | null
  } | null>(null)
  /** Where files dropped at `clientY` land in the members' tree; null: at the end. */
  const fileDropAt = (clientY: number) => {
    const list = memberDrag.listRef.current
    if (!list) return null
    const box = list.getBoundingClientRect()
    const rows = [...list.querySelectorAll<HTMLElement>('[data-list-drag-row]')].map((row) => {
      const rect = row.getBoundingClientRect()
      return { id: row.dataset.listDragRow ?? '', top: rect.top - box.top, height: rect.height }
    })
    const target = treeDropTarget(
      rows,
      clientY - box.top,
      (id) => setsDialogFolderOfRow(id) !== null,
    )
    return target && { target, mark: treeDropMark(rows, target, memberDepth, box.height) }
  }
  useFileDropTarget(
    dropRef,
    !!set &&
      !!importDropped && {
        accepts: ['pdf', 'auxx'],
        label: `Add to ${set.name}`,
        onDrop: (files, at) => {
          setFileDrop(null)
          const place = fileDropAt(at.clientY)?.target ?? null
          const skipped = files.filter((file) => fileDropKind(file) !== 'pdf')
          if (skipped.length)
            toast.error(
              `Not added: ${skipped.map((file) => file.name).join(', ')}. ${PDF_ONLY ? 'Only PDFs can be dropped here.' : 'Add designs and estimates from the library.'}`,
            )
          const pdfs = files.filter((file) => fileDropKind(file) === 'pdf')
          if (!pdfs.length) return
          // Where intake is lent, dropped PDFs are taken in as sheets.
          const sheets = projectSheetsIntake()
          if (sheets) {
            void runProjectIntake(set.documentId, intakePdfsOf(pdfs), sheets).finally(
              () => void refresh(),
            )
            return
          }
          void importDropped(pdfs).then(async (imported) => {
            if (!imported.length) return
            await addDocuments(
              imported.map((item) => ({ id: item.id, name: item.name, kind: 'pdf' as const })),
              place,
            )
            void refresh()
          })
        },
      },
  )
  const fileDragProps = {
    onDragOver: (event: DragEvent<HTMLDivElement>) => {
      if (!importDropped || !event.dataTransfer.types.includes('Files')) return
      const next = fileDropAt(event.clientY)
      setFileDrop((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next))
    },
    onDragLeave: (event: DragEvent<HTMLDivElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFileDrop(null)
    },
  }
  const undoLabel = chosenEntry ? editor.nextStep(chosenEntry.id) : null
  const redoLabel = chosenEntry ? editor.nextStep(chosenEntry.id, true) : null
  const renaming = chosenEntry ? rename.row(chosenEntry.id, 'Project name') : null
  const header =
    chosenEntry && set ? (
      <div className="flex min-w-0 flex-1 items-center gap-1.5 pe-1">
        {renaming ? (
          renaming.titleContent
        ) : (
          <button
            type="button"
            className="min-w-0 truncate text-left text-sm font-medium"
            title="Rename"
            data-testid="sets-dialog-name"
            onDoubleClick={() => rename.start(chosenEntry.id, set.name)}
          >
            {set.name}
          </button>
        )}
        {renaming?.actions}
        <ProjectLocationChipView
          location={locations.get(chosenEntry.id) ?? null}
          actions={chosenLocationActions}
          className="shrink-0"
        />
        {archived && (
          <>
            <span
              className="shrink-0 rounded-sm bg-muted px-1.5 py-0.5 text-xs text-muted-foreground"
              data-testid="sets-dialog-archived"
            >
              Archived
            </span>
            <Button
              size="xs"
              variant="outline"
              data-testid="sets-dialog-unarchive"
              onClick={() => void archive(chosenEntry.id, false)}
            >
              <ArchiveRestore />
              Unarchive
            </Button>
          </>
        )}
        <span className="flex-1" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="xs" variant="ghost" data-testid="sets-dialog-phase">
              Phase: {set.phase ? DRAWING_PHASE_LABELS[set.phase] : 'Not set'}
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuRadioGroup
              value={set.phase ?? ''}
              onValueChange={(value) =>
                void editSet(set.documentId, 'Set phase', (current) =>
                  setSetPhase(current, (value || null) as DrawingPhase | null),
                )
              }
            >
              <DropdownMenuRadioItem value="">Not set</DropdownMenuRadioItem>
              {DRAWING_PHASES.map((phase) => (
                <DropdownMenuRadioItem
                  key={phase}
                  value={phase}
                  data-testid={`sets-dialog-phase-${phase}`}
                >
                  {DRAWING_PHASE_LABELS[phase]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="xs" variant="ghost" data-testid="sets-dialog-add">
              <Plus />
              Add
              <ChevronDown />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {thisDocument && (
              <DropdownMenuItem data-testid="sets-dialog-add-this" onSelect={addThis}>
                <FilePlus />
                This {KIND_NOUNS[thisDocument.kind]}
              </DropdownMenuItem>
            )}
            {context === 'pdf' && (
              <DropdownMenuItem
                disabled={!openToAdd.length}
                data-testid="sets-dialog-add-open"
                onSelect={addOpen}
              >
                <Files />
                Open PDFs
              </DropdownMenuItem>
            )}
            {(thisDocument || context === 'pdf') && <DropdownMenuSeparator />}
            <DropdownMenuItem
              data-testid="sets-dialog-add-pdfs"
              onSelect={() => setPage('add-pdf')}
            >
              <Library />
              PDFs from library…
            </DropdownMenuItem>
            {!PDF_ONLY && <AddFromFullApp onPage={setPage} />}
            {context === 'pdf' && onAddFromDisk && (
              <DropdownMenuItem data-testid="sets-dialog-add-disk" onSelect={fromDisk}>
                <HardDriveUpload />
                From disk…
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem data-testid="sets-dialog-new-folder" onSelect={newFolder}>
              <FolderPlus />
              New folder
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton
              label={`Project actions ${set.name}`}
              size="icon-xs"
              data-testid="sets-dialog-menu"
            >
              <Ellipsis />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            // The rename field Rename opened takes the focus, not the menu's button.
            onCloseAutoFocus={(event) => {
              const field = ownerDocument(event).querySelector<HTMLElement>('[data-rename-field]')
              if (!field) return
              event.preventDefault()
              field.focus()
            }}
          >
            {projectMenuItems(
              chosenEntry,
              set,
              <>
                <RowMenuItem disabled={!undoLabel} onSelect={() => void undo(false)}>
                  <Undo2 />
                  {undoLabel ? `Undo ${undoLabel}` : 'Undo'}
                </RowMenuItem>
                <RowMenuItem disabled={!redoLabel} onSelect={() => void undo(true)}>
                  <Redo2 />
                  {redoLabel ? `Redo ${redoLabel}` : 'Redo'}
                </RowMenuItem>
              </>,
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    ) : (
      <span className="muted">{data ? 'No projects' : ''}</span>
    )

  const memberActions = {
    setDiscipline: (ids: readonly string[], discipline: SetDiscipline | null) =>
      set &&
      void editSet(set.documentId, 'Set discipline', (current) =>
        setMembersDiscipline(current, ids, discipline),
      ),
    setPhase: (ids: readonly string[], phase: DrawingPhase | null) =>
      set &&
      void editSet(set.documentId, 'Set phase', (current) => setMembersPhase(current, ids, phase)),
    setFolder: (ids: readonly string[], folderId: string | null) =>
      set &&
      void editSet(set.documentId, 'Move to folder', (current) =>
        setMembersFolder(current, ids, folderId),
      ),
    move: (id: string, toIndex: number) =>
      set &&
      void editSet(set.documentId, `Move ${nameOf(id)}`, (current) => {
        const index = setMemberMoveIndex(current, id, toIndex)
        return index === null ? current : moveSetMembers(current, [id], index)
      }),
    remove: (ids: readonly string[]) =>
      set &&
      void editSet(
        set.documentId,
        ids.length === 1 ? `Remove ${nameOf(ids[0])}` : `Remove ${ids.length} documents`,
        (current) => removeSetMembers(current, ids),
      ).then((outcome) => {
        if (outcome.ok) setChecked(new Set())
      }),
  }

  const columns: DataTableColumn[] = [
    { key: 'name', heading: 'Name', width: 260 },
    { key: 'kind', heading: 'Kind', width: 80 },
    { key: 'discipline', heading: 'Discipline', width: 130 },
    { key: 'phase', heading: 'Phase', width: 150 },
  ]
  const empty = set && setsDialogEmpty(set)
  // Filter files looks at documents, so the register's rows step aside while it is on.
  const register = set && !filter.trim() ? setsDialogRegister(set) : null
  const openSheets = (sheetsFilter: ProjectSheetsFilter) => {
    if (!set) return
    if (openProjectSheets({ projectId: set.documentId, filter: sheetsFilter })) close()
    else setError('Project sheets cannot be opened here.')
  }
  const body = !data ? null : !chosenEntry || !set ? (
    <p className="muted p-2 text-sm" data-testid="sets-dialog-no-set">
      {chosenEntry
        ? 'This project could not be read.'
        : 'No projects yet. Make one with New project.'}
    </p>
  ) : empty ? (
    <div className="flex flex-col items-start gap-2 p-2" data-testid="sets-dialog-empty">
      <p className="muted m-0 text-sm">{set.name} has no documents yet.</p>
      <div className="flex flex-wrap gap-2">
        {thisDocument && (
          <Button
            size="sm"
            variant="outline"
            data-testid="sets-dialog-empty-this"
            onClick={addThis}
          >
            <FilePlus />
            Add this {KIND_NOUNS[thisDocument.kind]}
          </Button>
        )}
        {context === 'pdf' && openToAdd.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            data-testid="sets-dialog-empty-open"
            onClick={addOpen}
          >
            <Files />
            Add open PDFs
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          data-testid="sets-dialog-empty-library"
          onClick={() =>
            setPage(
              context === 'design'
                ? 'add-design'
                : context === 'estimate'
                  ? 'add-estimate'
                  : 'add-pdf',
            )
          }
        >
          <Library />
          Add from library…
        </Button>
      </div>
    </div>
  ) : (
    <div ref={memberDrag.listRef} {...memberDrag.listProps} className="relative">
      <DataTable
        label={`Documents of ${set.name}`}
        columns={columns}
        last={{ heading: '', minWidth: 40 }}
        storageKey="auxx.sets-dialog.columns"
        data-testid="sets-dialog-members"
      >
        {register && (
          <SetsDialogRegisterRows
            key={set.documentId}
            register={register}
            {...(canOpenProjectSheets() && { onOpenSheets: openSheets })}
            {...(projectSheetsIntake() && { onAddDrawings: addDrawings })}
          />
        )}
        {memberGroups.map((group) => (
          <MemberGroup
            key={group.folder?.id ?? 'top'}
            group={group}
            open={!group.folder || folderOpen(group.folder.id)}
            onToggleOpen={() =>
              group.folder && setFolderOpen(group.folder.id, !folderOpen(group.folder.id))
            }
            checked={setsDialogFolderChecked(group.rows, checked)}
            onCheck={(on) =>
              toggle(
                group.rows.map((row) => row.documentId),
                on,
              )
            }
            renaming={group.folder ? renameFolder.row(group.folder.id, 'Folder name') : null}
            onRenameFolder={(id, name) => renameFolder.start(id, name)}
            onRemoveFolder={(id) =>
              void editSet(set.documentId, 'Remove folder', (current) =>
                removeSetFolder(current, id),
              )
            }
          >
            {group.rows.map((row) => (
              <MemberRow
                key={row.documentId}
                set={set}
                row={row}
                checked={checked.has(row.documentId)}
                dragged={dragged.has(row.documentId)}
                nested={!!group.folder}
                onCheck={(on) => toggle([row.documentId], on)}
                actions={memberActions}
                onOpen={
                  onOpenDocument && !row.missing
                    ? () => {
                        onOpenDocument(row.documentId, row.kind, set.documentId)
                        close()
                      }
                    : undefined
                }
                onLocate={
                  onLocateMember ? () => onLocateMember(set.documentId, row.documentId) : undefined
                }
                renaming={renameMember.row(row.documentId, `Name of ${row.name}`)}
                onRename={
                  onRenameDocument && !row.missing
                    ? () => renameMember.start(row.documentId, row.name)
                    : undefined
                }
              />
            ))}
          </MemberGroup>
        ))}
      </DataTable>
      {memberDrag.drag?.phase === 'dragging' && memberDrag.drag.mark && (
        <InsertionLine mark={memberDrag.drag.mark} />
      )}
      {fileDrop?.mark && <InsertionLine mark={fileDrop.mark} />}
      {memberDrag.drag && (
        <DragGhost
          pointer={memberDrag.pointer}
          grab={memberDrag.drag.grab}
          count={memberDrag.drag.movingIds.length}
          settleTo={memberDrag.drag.settleTo}
          onSettled={memberDrag.settled}
          cards={[
            memberDrag.drag.grabId,
            ...memberDrag.drag.movingIds.filter((id) => id !== memberDrag.drag?.grabId),
          ]
            .slice(0, 4)
            .flatMap((id) => {
              const row = rows.find((candidate) => candidate.documentId === id)
              return row ? [<DragCard key={id} icon={kindIcon(row.kind)} name={row.name} />] : []
            })}
        />
      )}
    </div>
  )

  const folderChoices = (onPick: (folderId: string | null) => void) => (
    <>
      <DropdownMenuItem onSelect={() => onPick(null)}>Top of the project</DropdownMenuItem>
      {(set?.folders ?? []).map((folder) => (
        <DropdownMenuItem key={folder.id} onSelect={() => onPick(folder.id)}>
          {folder.name}
        </DropdownMenuItem>
      ))}
    </>
  )
  const checkedIds = checkedRows.map((row) => row.documentId)
  const selectionBar = checkedRows.length > 0 && set && (
    <RowSelectionBar
      label="Selected documents"
      count={checkedRows.length}
      onClear={() => setChecked(new Set())}
    >
      <BarMenu label="Discipline" testId="sets-dialog-bulk-discipline">
        <DropdownMenuItem onSelect={() => memberActions.setDiscipline(checkedIds, null)}>
          None
        </DropdownMenuItem>
        {SET_DISCIPLINES.map((discipline) => (
          <DropdownMenuItem
            key={discipline}
            data-testid={`sets-dialog-bulk-discipline-${discipline}`}
            onSelect={() => memberActions.setDiscipline(checkedIds, discipline)}
          >
            {SET_DISCIPLINE_LABELS[discipline]}
          </DropdownMenuItem>
        ))}
      </BarMenu>
      <BarMenu label="Phase" testId="sets-dialog-bulk-phase">
        <DropdownMenuItem onSelect={() => memberActions.setPhase(checkedIds, null)}>
          Same as the project
        </DropdownMenuItem>
        {DRAWING_PHASES.map((phase) => (
          <DropdownMenuItem key={phase} onSelect={() => memberActions.setPhase(checkedIds, phase)}>
            {DRAWING_PHASE_LABELS[phase]}
          </DropdownMenuItem>
        ))}
      </BarMenu>
      <BarMenu label="Move to folder" testId="sets-dialog-bulk-folder">
        {folderChoices((folderId) => memberActions.setFolder(checkedIds, folderId))}
      </BarMenu>
      <Button
        variant="destructive-ghost"
        data-testid="sets-dialog-bulk-remove"
        onClick={() => memberActions.remove(checkedIds)}
      >
        <Trash2 /> Remove
      </Button>
    </RowSelectionBar>
  )

  const addKind = page.startsWith('add-') ? (page.slice(4) as SetsDialogDocumentKind) : null
  const subTitle = page === 'settings' ? 'Project settings' : null
  const addTitle =
    addKind === 'design' ? 'Add designs' : addKind === 'estimate' ? 'Add estimate' : 'Add PDFs'
  const primary =
    chosenEntry && (context === 'pdf' || context === 'shell')
      ? onOpenSet && { label: 'Open project', run: () => onOpenSet(chosenEntry.id) }
      : chosenEntry && onShowSet && { label: 'Show project', run: () => onShowSet(chosenEntry.id) }

  return (
    <TooltipProvider>
      <DocumentDialog
        open={open}
        onOpenChange={onOpenChange}
        title="Projects"
        description={`Every project of the library. A project lists PDFs${PDF_ONLY ? ' and boards' : ', designs and estimates'} together; each document keeps its own content.`}
        crumbs={
          addKind || subTitle
            ? [
                { label: 'Projects', onClick: () => setPage('sets') },
                { label: subTitle ?? addTitle },
              ]
            : [{ label: 'Projects' }]
        }
        onBack={addKind || subTitle ? () => setPage('sets') : undefined}
        page={page}
      >
        <DialogNavPage value="sets" size="3xl">
          <div onKeyDown={onKeyDown} data-testid="sets-dialog">
            <DialogSidebarPane
              resizeId="projects"
              sidebar={sidebar}
              narrowSidebar={
                chosenEntry ? (
                  <DialogSidebarSelect
                    aria-label="Project"
                    items={sidebarItems}
                    value={chosenEntry.id}
                    onValueChange={choose}
                  />
                ) : undefined
              }
              header={header}
              search={
                set
                  ? {
                      value: filter,
                      onChange: setFilter,
                      label: 'Filter files',
                      placeholder: 'Filter files…',
                    }
                  : undefined
              }
              contentClassName="flex flex-1 flex-col px-3 py-2"
              overlay={selectionBar}
            >
              <div
                ref={dropRef}
                className="relative flex-1"
                data-testid="sets-dialog-drop"
                {...fileDragProps}
              >
                {body}
              </div>
            </DialogSidebarPane>
            <DocumentDialogActions
              error={error}
              cancelLabel="Done"
              onCancel={close}
              {...(primary && {
                submitLabel: primary.label,
                onSubmit: () => {
                  primary.run()
                  close()
                },
              })}
            />
          </div>
        </DialogNavPage>
        <DialogNavPage value="settings" size="md">
          {page === 'settings' && set && (
            <ProjectSettingsPage
              project={set}
              entries={data?.entries ?? []}
              {...(library.readEstimatorDocument && {
                markupTemplatesOf: async (bookId: string) => {
                  const book = await library.readEstimatorDocument!('cost-book', bookId)
                  const records = book.records as { markupTemplates?: unknown } | undefined
                  const list = Array.isArray(records?.markupTemplates)
                    ? (records.markupTemplates as { id: string; name: string }[])
                    : []
                  return list.map(({ id, name }) => ({ id, name }))
                },
              })}
              edit={(label, change) => void editSet(set.documentId, label, change)}
            />
          )}
        </DialogNavPage>
        {(['pdf', 'design', 'estimate'] as const).map((kind) => (
          <DialogNavPage key={kind} value={`add-${kind}`} size="md">
            {addKind === kind && set && (
              <AddFromLibraryPage
                kind={kind}
                choices={choicesOf(kind)}
                nameOf={nameOf}
                onAdd={async (documents) => {
                  const refusal = await addDocuments(documents)
                  if (!refusal) setPage('sets')
                  return refusal
                }}
                onCancel={() => setPage('sets')}
              />
            )}
          </DialogNavPage>
        ))}
      </DocumentDialog>
      <DeleteProjectDialog
        open={!!trashing}
        name={trashing?.source.name ?? ''}
        groups={
          trashing && library.documentRevisions
            ? projectTrashGroups(trashing.source, data?.entries ?? [])
            : []
        }
        busy={trashing?.busy}
        onCancel={() => setTrashing(null)}
        onConfirm={(ids) => void confirmTrash(ids)}
      />
    </TooltipProvider>
  )
}

/** A dropdown of the selection bar ("Discipline ▾"). */
function BarMenu({
  label,
  testId,
  children,
}: {
  label: string
  testId: string
  children: ReactNode
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" data-testid={testId}>
          {label}
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" side="top">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A library picker page: the documents of `kind` to add at the end of the set. */
function AddFromLibraryPage({
  kind,
  choices,
  nameOf,
  onAdd,
  onCancel,
}: {
  kind: SetsDialogDocumentKind
  choices: SetDocumentChoices
  nameOf: (id: string) => string
  onAdd: (documents: SetCandidate[]) => Promise<string | null>
  onCancel: () => void
}) {
  // Nothing checked to start with: the open PDFs have their own Add item.
  const { chosen, setChosen } = useSetDocumentChoice(choices, [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async () => {
    if (busy || !chosen.size) return
    setBusy(true)
    const refusal = await onAdd([...chosen].map((id) => ({ id, name: nameOf(id), kind })))
    setBusy(false)
    setError(refusal)
  }
  return (
    <div data-testid={`sets-dialog-picker-${kind}`}>
      <div className="max-h-[min(60dvh,28rem)] overflow-y-auto">
        <SetDocumentChoiceList
          choices={choices}
          chosen={chosen}
          setChosen={setChosen}
          disabled={busy}
          noun={KIND_NOUNS[kind]}
        />
      </div>
      <DocumentDialogActions
        error={error}
        cancelLabel="Back"
        onCancel={onCancel}
        submitLabel={chosen.size ? `Add ${chosen.size}` : 'Add'}
        submitDisabled={busy || !chosen.size}
        busy={busy}
        onSubmit={() => void submit()}
      />
    </div>
  )
}

interface MemberActions {
  setDiscipline: (ids: readonly string[], discipline: SetDiscipline | null) => void
  setPhase: (ids: readonly string[], phase: DrawingPhase | null) => void
  setFolder: (ids: readonly string[], folderId: string | null) => void
  /** Member `id` to `toIndex` of its group's order (RO3). */
  move: (id: string, toIndex: number) => void
  remove: (ids: readonly string[]) => void
}

/**
 * The rows of one set folder under the folder's own row, or of the top of the set (no folder row).
 * The folder's row is drawn as a member's: its checkbox checks every row of the folder (mixed while
 * some are), a click elsewhere on it opens or closes it, the chevron follows its name and count (as
 * `TreeRow`'s, `chevronPosition="end"`), and its ⋯ menu renames (in place) or removes it. It is a
 * drop row of the members' drag (into the folder), never dragged itself.
 */
function MemberGroup({
  group,
  open,
  onToggleOpen,
  checked,
  onCheck,
  renaming,
  onRenameFolder,
  onRemoveFolder,
  children,
}: {
  group: SetsDialogMemberGroup
  open: boolean
  onToggleOpen: () => void
  checked: boolean | 'indeterminate'
  onCheck: (on: boolean) => void
  renaming: { titleContent: ReactNode; actions: ReactNode } | null
  onRenameFolder: (id: string, name: string) => void
  onRemoveFolder: (id: string) => void
  children: ReactNode
}) {
  const { folder } = group
  return (
    <tbody data-set-folder={folder?.id ?? ''}>
      {folder && (
        <DataTableRow
          selected={checked === true}
          className="group/tree-row cursor-default"
          data-testid={`sets-dialog-folder-${folder.id}`}
          data-list-drag-row={setsDialogFolderRowId(folder.id)}
          data-list-drag-ignore
          aria-expanded={open}
          onClick={(event) => {
            // The row's controls (checkbox, chevron, menu, rename field) do their own thing.
            if (renaming || (event.target as Element).closest('button, input, [role="menu"]'))
              return
            onToggleOpen()
          }}
        >
          <DataTableRowLabel>
            <div className={DATA_TABLE_LABEL_CLASS}>
              <Checkbox
                aria-label={`Select ${folder.name}`}
                checked={checked}
                disabled={!group.rows.length}
                onCheckedChange={(on) => onCheck(on === true)}
              />
              <span className="text-muted-foreground [&_svg]:size-4">
                <Folder aria-hidden />
              </span>
              {renaming ? (
                <div className="min-w-0 flex-1">{renaming.titleContent}</div>
              ) : (
                <span className={cn(DATA_TABLE_TEXT_CLASS, 'w-auto min-w-0 shrink pe-0')}>
                  <span className="truncate" title={folder.name}>
                    {folder.name}
                  </span>
                  <span className="shrink-0 text-muted-foreground tabular-nums">
                    {group.rows.length}
                  </span>
                </span>
              )}
              {!renaming && (
                <button
                  type="button"
                  aria-label={`${open ? 'Collapse' : 'Expand'} ${folder.name}`}
                  aria-expanded={open}
                  className="flex size-6 shrink-0 items-center justify-center rounded hover:bg-muted"
                  onClick={onToggleOpen}
                >
                  <CollapsibleChevron open={open} className="size-3.5" />
                </button>
              )}
            </div>
          </DataTableRowLabel>
          <DataTableCell />
          <DataTableCell />
          <DataTableCell />
          <DataTableLastCell>
            {renaming?.actions ?? (
              <RowMenu label={`Folder actions ${folder.name}`}>
                <RowMenuItem onSelect={() => onRenameFolder(folder.id, folder.name)}>
                  <TextCursorInput />
                  Rename folder
                </RowMenuItem>
                <RowMenuSeparator />
                <RowMenuItem variant="destructive" onSelect={() => onRemoveFolder(folder.id)}>
                  <Trash2 />
                  Remove folder
                </RowMenuItem>
              </RowMenu>
            )}
          </DataTableLastCell>
        </DataTableRow>
      )}
      {open && children}
    </tbody>
  )
}

/** One member: checkbox, icon and name, kind, discipline, phase and its menu. */
function MemberRow({
  set,
  row,
  checked,
  dragged,
  nested,
  onCheck,
  actions,
  onOpen,
  onLocate,
  renaming,
  onRename,
}: {
  set: ProjectDocument
  row: SetsDialogMemberRow
  checked: boolean
  /** Being dragged: dimmed in its place. */
  dragged: boolean
  /** In a set folder: its icon and name one tree step in. */
  nested: boolean
  onCheck: (on: boolean) => void
  actions: MemberActions
  onOpen?: () => void
  onLocate?: () => void
  /** The name's rename field with its Accept and Cancel (`useRowRename`'s `row`), or null. */
  renaming: { titleContent: ReactNode; actions: ReactNode } | null
  /** Rename: the name becomes a field; absent: not offered. */
  onRename?: () => void
}) {
  const ids = [row.documentId]
  const index = set.members.findIndex((member) => member.documentId === row.documentId)
  const place = setMemberPlace(set, row.documentId)
  return (
    <DataTableRow
      selected={checked}
      className={cn('group/tree-row', dragged && 'opacity-40')}
      data-testid={`sets-dialog-member-${row.documentId}`}
      data-member-index={index}
      data-list-drag-row={row.documentId}
    >
      <DataTableRowLabel>
        <div className={DATA_TABLE_LABEL_CLASS}>
          <Checkbox
            aria-label={`Select ${row.name}`}
            checked={checked}
            onCheckedChange={(on) => onCheck(on === true)}
          />
          {/* In a folder the icon and name step in; the checkbox keeps its column. */}
          <span
            className="text-muted-foreground [&_svg]:size-4"
            style={nested ? { marginInlineStart: TREE_ROW_INDENT_PX } : undefined}
          >
            {kindIcon(row.kind)}
          </span>
          {renaming ? (
            <div className="min-w-0 flex-1">{renaming.titleContent}</div>
          ) : (
            <span
              className={cn(
                DATA_TABLE_TEXT_CLASS,
                'truncate',
                row.missing && 'text-muted-foreground',
              )}
              title={row.missing ? `${row.name} (not in the library)` : row.name}
            >
              {row.name}
            </span>
          )}
        </div>
      </DataTableRowLabel>
      <DataTableCell>
        <span className={DATA_TABLE_TEXT_CLASS}>{KIND_LABELS[row.kind]}</span>
      </DataTableCell>
      <DataTableCell>
        <SelectCell
          label={`Discipline of ${row.name}`}
          value={row.discipline ?? ''}
          onValueChange={(value) =>
            actions.setDiscipline(ids, (value || null) as SetDiscipline | null)
          }
        >
          <option value="">—</option>
          {SET_DISCIPLINES.map((discipline) => (
            <option key={discipline} value={discipline}>
              {SET_DISCIPLINE_LABELS[discipline]}
            </option>
          ))}
        </SelectCell>
      </DataTableCell>
      <DataTableCell>
        <SelectCell
          label={`Phase of ${row.name}`}
          value={row.phase ?? ''}
          onValueChange={(value) => actions.setPhase(ids, (value || null) as DrawingPhase | null)}
        >
          <option value="">Same as the project</option>
          {DRAWING_PHASES.map((phase) => (
            <option key={phase} value={phase}>
              {DRAWING_PHASE_LABELS[phase]}
            </option>
          ))}
        </SelectCell>
      </DataTableCell>
      <DataTableLastCell>
        {renaming?.actions ?? (
          <RowMenu label={`Document actions ${row.name}`}>
            {onOpen && (
              <RowMenuItem data-testid="sets-dialog-member-open" onSelect={onOpen}>
                <ExternalLink />
                Open
              </RowMenuItem>
            )}
            {onLocate && (
              <RowMenuItem data-testid="sets-dialog-member-locate" onSelect={onLocate}>
                <Search />
                Locate file…
              </RowMenuItem>
            )}
            {onRename && (
              <RowMenuItem data-testid="sets-dialog-member-rename" onSelect={onRename}>
                <TextCursorInput />
                Rename
              </RowMenuItem>
            )}
            {(set.folders ?? []).length > 0 && (
              <RowMenuSub
                label={
                  <>
                    <FolderInput />
                    Move to folder
                  </>
                }
              >
                <RowMenuItem onSelect={() => actions.setFolder(ids, null)}>
                  Top of the project
                </RowMenuItem>
                {(set.folders ?? []).map((folder) => (
                  <RowMenuItem key={folder.id} onSelect={() => actions.setFolder(ids, folder.id)}>
                    {folder.name}
                  </RowMenuItem>
                ))}
              </RowMenuSub>
            )}
            <RowMenuEntries
              entries={moveMenuEntries({
                index: place?.index ?? 0,
                count: place?.count ?? 1,
                onMove: (toIndex) => actions.move(row.documentId, toIndex),
              })}
            />
            <RowMenuSeparator />
            <RowMenuItem
              variant="destructive"
              data-testid="sets-dialog-member-remove"
              onSelect={() => actions.remove(ids)}
            >
              <X />
              Remove from project
            </RowMenuItem>
          </RowMenu>
        )}
      </DataTableLastCell>
    </DataTableRow>
  )
}
