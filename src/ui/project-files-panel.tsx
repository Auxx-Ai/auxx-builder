/**
 * The project rail's Items panel (project Home; was the Files section of project routes and
 * motion): the project's documents and files, by kind (`ItemsByKind`: Drawings, Models, Estimates,
 * Boards, Files) or by folder, as the header's switch says (kept per person,
 * `useProjectItemsView`). By folder is what the apps' own Project panel and sections showed before
 * the project workspace hid them: the project's members in the Set tree every app shares
 * (`SetMembersTree`: PDFs, designs, estimates, boards, folders, the set's order). A click opens the
 * member on its project route. PDFs can open to their sheets (labels and thumbnails through the
 * shell's sheet port, a sheet opening that page in the PDF app), off for now
 * (`PDF_SHEETS_IN_PANEL`).
 *
 * A document's ⋯ and right-click offer Rename, in both views: its row becomes a name field, and the
 * document is renamed as an open app renames it, else in the library (`useDocumentRename`).
 *
 * Files are added from the ⋯ menu (Add files…) or by dropping them on the panel (`project-files.ts`).
 * Every kind's group shows, an empty one too, and its ⋯ makes one of its kind in the project (the
 * header's ⋯ › New the same): New PDF…, New design… and New estimate… open their app's New dialog,
 * the document made joining this project (`onNew`, `new-in-project.ts`); Import PDFs… copies PDFs
 * from the computer in as drawings; New board makes an empty board at once, its row a rename field
 * (`new-board.ts`); Add files… adds files.
 *
 * The header's ⋯ menu is the old Project panel's where it applies outside the PDF app: Manage
 * project… (the Projects dialog on this project), Project settings… and People and roles… (the one
 * settings dialog), Phase ▸, Show thumbnails, Show project ▸ (the focused document's projects)
 * and Undo and Redo of the project's own history (the tab's shared project editor). The app bar's
 * switcher leaves the project (its apps).
 * An archived project says so under the header, with Unarchive; "Belongs to" and "Referenced in"
 * name the focused document's other projects.
 */
import { PDF_ONLY } from '../config/app-edition'
import {
  ArchiveRestore,
  Box,
  Calculator,
  Check,
  ChevronDown,
  FilePlus2,
  FileText,
  FileUp,
  FolderKanban,
  LayoutDashboard,
  Milestone,
  Plus,
  Redo2,
  Settings2,
  Undo2,
  Users,
  X,
} from 'lucide-react'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { DRAWING_PHASE_LABELS, DRAWING_PHASES } from '../guides/phase'
import type { LibraryEntry } from '../persistence/library-entry'
import {
  pdfMembers,
  type ProjectDocument,
  type ProjectMemberKind,
  projectMemberKind,
} from '../persistence/project-document'
import { revisionLabel, sheetOfPage } from '../persistence/project-register'
import { sharedSetEditor } from '../persistence/set-editor'
import { setSetPhase } from '../persistence/set-edits'
import { usePlatform } from '../platform/platform-context'
import { prefetchApp } from '../shell/app-prefetch'
import { projectReferences } from '../shell/document-set-rule'
import { hasSheetPageRenderer } from '../shell/sheet-beside'
import { useFileDropTarget } from '../shell/ui/file-drop/targets'
import { Button } from './components/button'
import { Count, countText } from './components/count'
import { ICON_PANEL_HEADER_CLASS, PANEL_HEADER_TITLE_CLASS } from './components/panel-header'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from './components/dropdown-menu'
import { toast } from './components/sonner'
import { useDocumentRename } from './document-rename'
import { DocumentProjectMenuItems, ProjectReferencesLine } from './project-controls'
import { ItemsByKind } from './project-home/items-by-kind'
import { NewInFolderSection } from './project-folders/new-in-folder-view'
import { type ProjectItemsView, useProjectItemsView } from './project-home/items-view-preference'
import { useProjectNewBoard } from './project-home/new-board'
import type { NewInProjectKind } from './project-home/new-in-project'
import { useProjectFileActions } from './project-home/project-files'
import {
  projectSheetCount,
  type ProjectDocumentRef,
  type ProjectItemGroupId,
  type ProjectLibraryEntry,
  type ProjectOverview,
} from './project-workspace'
import { cn } from './lib/utils'
import { useRowRename } from './rename-input'
import { RowMenu, RowMenuItem, RowMenuRename } from './row-menu'
import { LibrarySheetRows, SetMembersTree, splitByDisciplineItem } from './set-members-tree'
import { requestVolumeSplit } from '../shell/volume-split-request'
import { libraryMemberLookup, type SetTreeMemberRow } from './set-tree-model'

/** A member, or one of a PDF's sheets (`pageId`), to open on its project route. */
export type ProjectFilesTarget = ProjectDocumentRef & { setId: string; pageId?: string }

export interface ProjectItemsPanelProps {
  set: ProjectDocument
  entries: readonly ProjectLibraryEntry[]
  /** The members by kind (`projectOverview`), for By kind. */
  overview: ProjectOverview
  /** The route's document (marked in the tree, its projects in Also in); null: the overview. */
  focused: ProjectDocumentRef | null
  onOpen: (target: ProjectFilesTarget) => void
  /** Closes the panel (its ×). */
  onClose: () => void
  /** Manage project…: the Projects dialog on this project. */
  onManage: () => void
  /** Project settings…: the settings dialog on Project › General. */
  onSettings: () => void
  /** People and roles… of a cloud project; absent: not offered. */
  onPeople?: () => void
  /** New PDF…, New design…, New estimate…: the app's New dialog, into this project; absent: none. */
  onNew?: (kind: NewInProjectKind) => void
}

/** The kind each group of Items by kind makes (Files: Add files…). */
const GROUP_KINDS: Readonly<Record<ProjectItemGroupId, ProjectMemberKind | 'file'>> = {
  drawings: 'pdf',
  models: 'design',
  estimates: 'estimate',
  boards: 'board',
  files: 'file',
}

const OPEN_ICONS = {
  pdf: FileText,
  design: Box,
  estimate: Calculator,
  board: LayoutDashboard,
} as const

const OPEN_LABELS = {
  pdf: 'Open',
  design: 'Open design',
  estimate: 'Open estimate',
  board: 'Open board',
} as const

const VIEW_LABELS: Readonly<Record<ProjectItemsView, string>> = {
  kind: 'By kind',
  folder: 'By folder',
}

/**
 * Whether a PDF's row opens to its sheets (`LibrarySheetRows`, with Show thumbnails in the ⋯).
 * Off: a PDF's row only opens the PDF. The sheet rows stay wired for when they come back.
 */
const PDF_SHEETS_IN_PANEL = false

const messageOf = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback

export function ProjectItemsPanel({
  set,
  entries,
  overview,
  focused,
  onOpen,
  onClose,
  onManage,
  onSettings,
  onPeople,
  onNew,
}: ProjectItemsPanelProps) {
  const { library } = usePlatform()
  const editor = sharedSetEditor(library)
  const setId = set.documentId
  const [view, setView] = useProjectItemsView()
  const fileActions = useProjectFileActions(setId)
  const newBoard = useProjectNewBoard(setId)
  const renameDocument = useDocumentRename(library)
  const rename = useRowRename((id, name) => {
    const member = set.members.find((entry) => entry.documentId === id)
    if (member)
      void renameDocument(id, projectMemberKind(member), name).catch((error: unknown) =>
        toast.error(messageOf(error, 'The document could not be renamed.')),
      )
    return null
  })
  // One row is a name field at a time: the board New board made, or a document's Rename.
  const renameRow = (id: string, label: string) => newBoard.row(id, label) ?? rename.row(id, label)
  // Files dropped on the panel become the project's files (H20), not the app's drop.
  // TODO(PH-8): the window's drop layer takes PDFs and images only (`FileDropKind`); other files
  // are added with Add files….
  const dropRef = useRef<HTMLDivElement | null>(null)
  useFileDropTarget(dropRef, {
    accepts: ['pdf', 'image'],
    label: 'Add to the project’s files',
    onDrop: (dropped) => fileActions.add(dropped),
  })
  const [thumbnails, setThumbnails] = useState(true)
  // The undo and redo labels are the editor's; read again after each step taken here.
  const [, setSteps] = useState(0)
  const step = (outcome: Promise<{ ok: true } | { ok: false; reason: string }>) =>
    void outcome.then(
      (done) => {
        if (!done.ok) toast.error(done.reason)
        setSteps((count) => count + 1)
      },
      (error: unknown) => toast.error(messageOf(error, 'The project could not be saved.')),
    )
  const edit = (label: string, change: (current: ProjectDocument) => ProjectDocument) =>
    step(editor.edit(setId, label, change))
  const undoLabel = editor.nextStep(setId)
  const redoLabel = editor.nextStep(setId, true)

  const lookup = useMemo(() => libraryMemberLookup(entries as LibraryEntry[]), [entries])
  const byId = useMemo(() => new Map(entries.map((entry) => [entry.id, entry])), [entries])
  const archived = !!(byId.get(setId) as { archived?: true } | undefined)?.archived
  const [sheetCounts, setSheetCounts] = useState<ReadonlyMap<string, number>>(new Map())

  // The focused document's projects: Belongs to / Referenced in, and Show project ▸.
  const focusedId = focused?.id ?? null
  const [projects, setProjects] = useState<{
    of: string
    list: readonly { id: string; name: string; reference?: true }[]
  } | null>(null)
  useEffect(() => {
    if (!focusedId) return
    let live = true
    library.projectsContaining(focusedId).then(
      (list) => live && setProjects({ of: focusedId, list }),
      () => live && setProjects(null),
    )
    return () => {
      live = false
    }
  }, [library, focusedId, entries])
  const focusedProjects = focusedId && projects?.of === focusedId ? projects.list : []
  const references = projectReferences(focusedProjects, setId)

  const openerOf = (row: SetTreeMemberRow) =>
    row.found ? () => onOpen({ kind: row.kind, id: row.id, setId }) : undefined
  const openItems = (row: SetTreeMemberRow) => {
    const open = openerOf(row)
    if (!open) return null
    const Icon = OPEN_ICONS[row.kind]
    return (
      <RowMenuItem onSelect={open}>
        <Icon />
        {OPEN_LABELS[row.kind]}
      </RowMenuItem>
    )
  }
  const sheetsShown = PDF_SHEETS_IN_PANEL && hasSheetPageRenderer()
  // A project with a register counts its sheets, not the hidden source volumes.
  const sheetCount = projectSheetCount(set)
  const pdfCount = sheetCount || pdfMembers(set).length

  const unarchive = () =>
    void library.archiveProject(setId, false).catch((error: unknown) => {
      toast.error(messageOf(error, 'The project could not be unarchived.'))
    })

  /** What a group's ⋯ makes: one of its kind in this project (or files); null: nothing. */
  const newItems = (kind: ProjectMemberKind | 'file'): ReactNode => {
    if (kind === 'file')
      return (
        <RowMenuItem onSelect={fileActions.pick} data-testid="project-files-add">
          <FilePlus2 />
          Add files…
        </RowMenuItem>
      )
    if (kind === 'board')
      return (
        <RowMenuItem onSelect={newBoard.create} data-testid="project-new-board">
          <LayoutDashboard />
          New board
        </RowMenuItem>
      )
    if (kind === 'pdf')
      return (
        <>
          {onNew && (
            <RowMenuItem onSelect={() => onNew('pdf')} data-testid="project-new-pdf">
              <FileText />
              New PDF…
            </RowMenuItem>
          )}
          <RowMenuItem onSelect={fileActions.importDrawings} data-testid="project-import-pdfs">
            <FileUp />
            Import PDFs…
          </RowMenuItem>
        </>
      )
    if (!onNew || PDF_ONLY) return null
    const Icon = OPEN_ICONS[kind]
    return (
      <RowMenuItem onSelect={() => onNew(kind)} data-testid={`project-new-${kind}`}>
        <Icon />
        {kind === 'design' ? 'New design…' : 'New estimate…'}
      </RowMenuItem>
    )
  }

  const menu = (
    <>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger data-testid="project-files-new">
          <Plus />
          New
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {newItems('pdf')}
          {newItems('design')}
          {newItems('estimate')}
          {newItems('board')}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      {newItems('file')}
      <DropdownMenuSeparator />
      <DropdownMenuItem onSelect={onManage} data-testid="project-files-manage">
        <FolderKanban />
        Manage project…
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={onSettings} data-testid="project-files-settings">
        <Settings2 />
        Project settings…
      </DropdownMenuItem>
      {onPeople && (
        <DropdownMenuItem onSelect={onPeople}>
          <Users />
          People and roles…
        </DropdownMenuItem>
      )}
      {/* How complete the project's drawings are (TG3); a PDF can have its own (its menu › Phase). */}
      <DropdownMenuSub>
        <DropdownMenuSubTrigger data-testid="project-files-phase">
          <Milestone />
          Phase
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent>
          {[null, ...DRAWING_PHASES].map((phase) => (
            <DropdownMenuItem
              key={phase ?? 'none'}
              data-testid={`project-files-phase-${phase ?? 'none'}`}
              onSelect={() => edit('Set phase', (current) => setSetPhase(current, phase))}
            >
              {(set.phase ?? null) === phase ? <Check /> : <span className="size-4" />}
              {phase ? DRAWING_PHASE_LABELS[phase] : 'Not set'}
            </DropdownMenuItem>
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      {sheetsShown && view === 'folder' && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem
            checked={thumbnails}
            onCheckedChange={(checked) => setThumbnails(checked === true)}
            onSelect={(event) => event.preventDefault()}
          >
            Show thumbnails
          </DropdownMenuCheckboxItem>
        </>
      )}
      {focusedProjects.length > 1 && <DropdownMenuSeparator />}
      <DocumentProjectMenuItems
        documentId={focused?.id ?? null}
        projects={focusedProjects}
        shownProjectId={setId}
        onShow={(id) => focused && onOpen({ ...focused, setId: id })}
      />
      <DropdownMenuSeparator />
      <DropdownMenuItem
        disabled={!undoLabel}
        onSelect={() => step(editor.undo(setId))}
        data-testid="project-files-undo"
      >
        <Undo2 />
        {undoLabel ? `Undo ${undoLabel}` : 'Undo'}
      </DropdownMenuItem>
      <DropdownMenuItem
        disabled={!redoLabel}
        onSelect={() => step(editor.undo(setId, true))}
        data-testid="project-files-redo"
      >
        <Redo2 />
        {redoLabel ? `Redo ${redoLabel}` : 'Redo'}
      </DropdownMenuItem>
    </>
  )

  return (
    <div
      className="flex min-h-full w-full flex-col"
      data-testid="project-items"
      data-project-items-view={view}
      ref={dropRef}
    >
      {/* The Agent panel's header: 44px, the panel title type, `icon-xs` actions. */}
      <header className={ICON_PANEL_HEADER_CLASS} data-slot="panel-header">
        <h2 className={cn(PANEL_HEADER_TITLE_CLASS, 'px-1')}>Items</h2>
        {set.phase && (
          <span
            className="shrink-0 rounded-sm border px-1 text-[10px] leading-4 font-normal text-muted-foreground"
            data-testid="project-files-phase-chip"
            title="The project's phase: guide entries for other phases do not apply"
          >
            {DRAWING_PHASE_LABELS[set.phase]}
          </span>
        )}
        <Count
          value={pdfCount}
          title={
            sheetCount ? countText(pdfCount, 'sheet', 'sheets') : countText(pdfCount, 'PDF', 'PDFs')
          }
        />
        <span className="ml-auto flex items-center">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="xs"
                className="font-normal text-muted-foreground"
                aria-label={`Show items: ${VIEW_LABELS[view]}`}
                data-testid="project-items-view"
              >
                {VIEW_LABELS[view]}
                <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuRadioGroup
                value={view}
                onValueChange={(value) => setView(value === 'folder' ? 'folder' : 'kind')}
              >
                {(['kind', 'folder'] as const).map((entry) => (
                  <DropdownMenuRadioItem key={entry} value={entry}>
                    {VIEW_LABELS[entry]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <RowMenu label="Items options" visible>
            {menu}
          </RowMenu>
          <Button variant="ghost" size="icon-xs" aria-label="Close panel" onClick={onClose}>
            <X />
          </Button>
        </span>
      </header>
      {archived && (
        // SD11: an archived project says so, with Unarchive.
        <div
          data-testid="project-files-archived"
          className="flex min-w-0 items-center gap-2 px-3 py-1 text-xs text-muted-foreground"
        >
          <span>Archived</span>
          <Button variant="outline" size="xs" onClick={unarchive}>
            <ArchiveRestore />
            Unarchive
          </Button>
        </div>
      )}
      <ProjectReferencesLine
        home={references.home}
        referencedIn={references.referencedIn}
        onShow={(id) => focused && onOpen({ ...focused, setId: id })}
      />
      {/* PF6: the files the project's bound folders offer; nothing without folders. */}
      <NewInFolderSection projectId={setId} />
      {view === 'kind' ? (
        <ItemsByKind
          setId={setId}
          overview={overview}
          files={set.files ?? []}
          focused={focused}
          onOpen={onOpen}
          fileActions={fileActions}
          groupMenu={(group) => newItems(GROUP_KINDS[group])}
          renameRow={renameRow}
          onRename={(row) => rename.start(row.id, row.name)}
        />
      ) : (
        <div className="flex flex-col py-1">
          <SetMembersTree
            set={set}
            lookup={lookup}
            currentId={focusedId}
            edit={edit}
            openerOf={openerOf}
            openItems={openItems}
            memberItems={(row) => {
              const split = splitByDisciplineItem(row, () => {
                // The review is the PDF app's: shown with the PDF, which takes the request.
                requestVolumeSplit({ documentId: row.id, projectId: setId })
                onOpen({ kind: 'pdf', id: row.id, setId })
              })
              if (!row.found) return split
              return (
                <>
                  <RowMenuRename onSelect={() => rename.start(row.id, row.name)} />
                  {split}
                </>
              )
            }}
            allKinds
            groupMenu={newItems}
            renameRow={renameRow}
            sheets={
              sheetsShown
                ? (row, depth) => (
                    <LibrarySheetRows
                      documentId={row.id}
                      depth={depth}
                      onShow={(pageId) => onOpen({ kind: 'pdf', id: row.id, setId, pageId })}
                      onPages={(count) =>
                        setSheetCounts((counts) =>
                          counts.get(row.id) === count
                            ? counts
                            : new Map(counts).set(row.id, count),
                        )
                      }
                      describe={(sheet) => `Open ${sheet} of ${row.name} in the PDF app`}
                      thumbnails={
                        thumbnails ? { version: byId.get(row.id)?.modifiedAt ?? '' } : null
                      }
                      badge={(pageId) => (
                        <RegisterRevision set={set} documentId={row.id} pageId={pageId} />
                      )}
                    />
                  )
                : undefined
            }
            sheetCount={(row) => sheetCounts.get(row.id) ?? null}
            onPreviewKind={(kind) =>
              prefetchApp(kind === 'design' ? 'design' : kind === 'estimate' ? 'estimator' : 'pdf')
            }
          />
        </div>
      )}
    </div>
  )
}

/**
 * A sheet's place in the project's drawing register, as the PDF app's Set panel shows it: its
 * revision ("Rev 3") when current and revised, else "Superseded".
 */
function RegisterRevision({
  set,
  documentId,
  pageId,
}: {
  set: ProjectDocument
  documentId: string
  pageId: string
}): ReactNode {
  const found = sheetOfPage(set.sheets, documentId, pageId)
  if (!found) return null
  if (!found.current)
    return (
      <span
        className="shrink-0 text-[10px] text-muted-foreground"
        data-register-superseded
        title="A later revision of this sheet is in the register"
      >
        Superseded
      </span>
    )
  if (found.sheet.revisions.length < 2 && !found.sheet.revisions[found.index].revision) return null
  return (
    <span className="shrink-0 rounded-sm border px-1 text-[10px] leading-4 text-muted-foreground">
      {revisionLabel(found.sheet, found.index)}
    </span>
  )
}
