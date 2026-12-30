/**
 * The project workspace's own pieces (projects plan): the tab bar across kinds, the project rail
 * and the overview, drawn by the shell's frame (`shell-frame.tsx`) while a project is shown. What
 * they list comes from `project-workspace.ts`; every row opens its document through the frame's
 * `onOpen` (the router's navigation).
 */
import { PDF_ONLY } from '../config/app-edition'
import { BackgroundWorkRailButton } from './background-work/background-work-rail-button'
import { ProjectExportMenu } from './project-home/project-mode-actions'
import { type ProjectTrashGroup, projectTrashGroups, trashProject } from './delete-project'
import {
  BookOpen,
  Building2,
  Calculator,
  ChevronDown,
  Columns2,
  Contact,
  FileSpreadsheet,
  FileUp,
  Files,
  FolderSync,
  House,
  LayoutGrid,
  Layers,
  Library,
  ListChecks,
  LogOut,
  PanelLeft,
  Plus,
  Ruler,
  Settings,
  UsersRound,
  X,
} from 'lucide-react'
import { SidebarIcon } from './icons/sidebar-icon'
import { ProjectTab } from './project-tab'
import { AnimatePresence, MotionConfig, motion } from 'motion/react'
import { DismissableLayer } from 'radix-ui/internal'
import {
  type ComponentType,
  Fragment,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { sharedSetEditor } from '../persistence/set-editor'
import { hasLegacyContacts, migrateProjectContacts } from '../persistence/project-contacts'
import { hasUnresolvedGuides, migrateProjectGuides } from '../persistence/project-guides-migration'
import { requestProjectDialog } from '../shell/project-dialog-request'
import { useCompanyDirectory } from './company-picker'
import { ProjectContactsPage } from './project-contacts-page'
import type { LibraryEntry } from '../persistence/library-entry'
import {
  usePlatform,
  useCloudDocumentsHost,
  useProjectFolderHost,
} from '../platform/platform-context'
import type {
  ProjectSettingsPageId,
  SettingsCommit,
  SettingsPageEntry,
} from '../shell/settings-pages'
import {
  ProjectCostBooksPage,
  ProjectGeneralPage,
  ProjectMeasuresPage,
  type ProjectSettingsPageProps,
  ProjectTeamPage,
  ProjectUnitsPage,
  ProjectSheetsPage,
  withoutTeamMember,
} from './project-settings-page'
import { ProjectLevelsPage } from './project-levels-page'
import { ProjectFoldersPage } from './project-folders/project-folders-page'
import { libraryPdfImport } from './library-pdf-import'
import { SetsDialog } from './sets-dialog'
import { useDocumentRename } from './document-rename'
import type { ProjectDocument, ProjectMemberKind } from '../persistence/project-document'
import { takeoffPorts } from '../takeoff/contract/ports'
import { type TakeoffElement, type TakeoffSummary, tradeHeadings } from '../takeoff/contract/reader'
import { openInWorkbook, TAKEOFF_LABEL, type TakeoffTabRef } from '../takeoff/contract/tile'
import { openConditionCount } from '../takeoff/contract/row-status'
import { Button } from './components/button'
import { ICON_PANEL_HEADER_CLASS, PANEL_HEADER_TITLE_CLASS } from './components/panel-header'
import { TreeRow } from './components/tree-row'
import { createDockResizeDrag } from './components/dock-panel'
import { RESIZE_HANDLE_X, RESIZE_LINE_AT_RIGHT } from './lib/resize-handle'
import { browserStorage, readStored, writeStored } from '../shell/preference-values'
import { IconButton } from './components/icon-button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from './components/dropdown-menu'
import { useFileDropTarget } from '../shell/ui/file-drop/targets'
import { projectHomeDropTarget } from './project-home-drop'
import { cn } from './lib/utils'
import { type EstimateOverview, estimateLinkSource } from '../shell/estimate-link'
import type { KeptAppKind } from '../shell/app-visibility'
import { useLibraryEntries } from '../shell/library-store'
import { PRESENCE, railPanel } from '../shell/motion'
import { toast } from './components/sonner'
import { AgentRailButton } from '../shell/agent/agent-buttons'
import { ProjectItemsPanel } from './project-files-panel'
import { useProjectLocationActions } from './project-location-actions'
import { ProjectLocationChip } from './project-location-chip'
import { openProjectSheets, projectOfSheetsTab } from '../shell/project-sheets-route'
import {
  sheetsTabName,
  subscribeSheetsTabNames,
  sheetsTabNamesSnapshot,
} from '../shell/sheets-tab-names'
import type { NewInProjectKind } from './project-home/new-in-project'
import { useProjectNewBoard } from './project-home/new-board'
import { useProjectFileActions } from './project-home/project-files'
import { ChecklistCard, FindingsCard } from './project-home/checklist-card'
import { DocumentsCard } from './project-home/documents-card'
import { NewInFolderRow } from './project-folders/new-in-folder-view'
import { CHECKLIST_STATUS_LABELS, CHECKLIST_STATUSES } from '../guides/project-state'
import { InfoCard } from './project-home/info-card'
import { KpiTile } from './project-home/kpi-tile'
import { NotesCard } from './project-home/notes-card'
import { FieldsUpgradeNoteCard } from './project-home/fields-upgrade-note-card'
import { NextStepCard, useNextStepHidden } from './project-home/next-step-card'
import { Empty, formatMoney, PROJECT_RAMP } from './project-home/parts'
import { GuidesCard } from './project-home/guides-card'
import { useProjectEdit, useProjectGuides } from './project-home/use-project-guides'
import { ScopeCard } from './project-home/scope-card'
import { TeamCard, type TeamCardPerson } from './project-home/team-card'
import { ProjectStatusChip } from './project-home/status-chip'
import { TimelineCard } from './project-home/timeline-card'
import {
  PROJECT_RAIL_LABELS,
  PROJECT_RAIL_SECTIONS,
  type ProjectAppTab,
  type ProjectDocumentRef,
  type ProjectEstimateRow,
  type ProjectLibraryEntry,
  type ProjectOverview,
  type ProjectRailPanelSection,
  type ProjectRow,
  NO_PDF_DOCUMENT,
} from './project-workspace'
import {
  type CloudTeamAccount,
  type ProjectTeamMember,
  teamFromCloud,
  teamMemberLine,
} from '../project-records/team'
import { reviseProjectDocument } from '../persistence/project-document'

/** What a row, a tab or a rail button opens. */
export type ProjectOpenTarget =
  | { kind: 'overview'; setId: string }
  /**
   * The project's checklist, findings and links (the PDF app's Set panel, today; Home's Checklist
   * and Findings cards, H14).
   */
  | { kind: 'set'; setId: string; section?: 'checklist' | 'findings' }
  /**
   * A member in its project; `pageId`: a PDF's sheet, opened at that page; `sheetId`: the register
   * sheet that page is a revision of, so the PDF app can follow the sheet.
   */
  | (ProjectDocumentRef & { setId: string; pageId?: string; sheetId?: string })

const RAIL_ICONS: Readonly<Record<ProjectRailPanelSection, typeof Files>> = {
  sheets: LayoutGrid,
  takeoff: FileSpreadsheet,
  estimate: Calculator,
  items: Files,
}

// ── Data ─────────────────────────────────────────────────────────────────────────────────────

/** The library calls the workspace reads (`Platform['library']`). */
export interface ProjectLibrary {
  listLibrary(): Promise<ProjectLibraryEntry[]>
  subscribe(listener: () => void): () => void
  readProject(id: string): Promise<ProjectDocument>
  /** The projects holding a document (its home and the ones referencing it). */
  projectsContaining(documentId: string): Promise<{ id: string; name: string; reference?: true }[]>
}

/**
 * The last read of each project: `useProjectData` returns it at once for a known id, so a project
 * shown again (a tab switch, a plain route's lookup answering) never shows as unread on the way.
 * Refreshed by every read (a library change reads again); a project gone is dropped.
 */
const projectReads = new Map<string, ProjectDocument>()

/** The last read of project `setId`, or null when none was read here (the router's routes). */
export function cachedProject(setId: string): ProjectDocument | null {
  return projectReads.get(setId) ?? null
}

/**
 * The set of project `setId` and the library's entries, read again when the library changes; `set`
 * null while unread (and never read before, `cachedProject`), gone or unreadable. Between two ids
 * `set` is the new id's last read, never null on the way. `gone`: its read failed and the library's
 * listing has no such project outside Trash (moved to Trash or deleted), so it will not come; not
 * while the listing is unread or failed.
 */
export function useProjectData(
  library: ProjectLibrary | null,
  setId: string | null,
): { set: ProjectDocument | null; entries: readonly ProjectLibraryEntry[]; gone: boolean } {
  const listing = useLibraryEntries(setId ? library : null)
  const [read, setRead] = useState<{ id: string; set: ProjectDocument | null } | null>(null)
  const [changed, setChanged] = useState(0)
  useEffect(() => library?.subscribe(() => setChanged((count) => count + 1)), [library])
  useEffect(() => {
    if (!library || !setId) return
    let current = true
    library.readProject(setId).then(
      (project) => {
        projectReads.set(setId, project)
        if (current) setRead({ id: setId, set: project })
      },
      () => {
        projectReads.delete(setId)
        if (current) setRead({ id: setId, set: null })
      },
    )
    return () => {
      current = false
    }
  }, [library, setId, listing.entries, changed])
  const set = !setId ? null : read?.id === setId ? read.set : (projectReads.get(setId) ?? null)
  const gone =
    !!setId &&
    read?.id === setId &&
    !read.set &&
    listing.loaded &&
    !listing.failed &&
    !listing.entries.some(
      (entry) => entry.id === setId && entry.kind === 'project' && !entry.trashed,
    )
  return { set: set && set.documentId === setId ? set : null, entries: listing.entries, gone }
}

// ── Tab bar ──────────────────────────────────────────────────────────────────────────────────

/**
 * The project's tab bar: the overview, then one tab per app with project documents open, labelled
 * with the app's mark and name and its last focused document's name. The apps' own tabs list the
 * documents (the PDF app's tile tabs), so no document is listed twice. A tab switch re-renders no
 * tab of its own accord: only the active tab's indicator (its raised background) moves, sliding to
 * the new tab (`layoutId`, project routes plan; under reduced motion it moves at once).
 */
export function ProjectTabBar({
  setId,
  name,
  tabs,
  apps,
  names,
  focusedApp,
  onOpen,
  onClose,
  canShowBeside,
  onShowBeside,
  besideApp,
  onEndSplit,
  onCloseProject,
}: {
  setId: string
  name: string
  /** The apps' tabs (`projectAppTabs`). */
  tabs: readonly ProjectAppTab[]
  /** Each app's name and mark. */
  apps: Readonly<Record<KeptAppKind, { label: string; mark: ReactNode }>>
  /** Document names by id. */
  names: ReadonlyMap<string, string>
  /** The focused document's app; null: the overview. */
  focusedApp: KeptAppKind | null
  /** Opens the overview or an app tab's document (its project route). */
  onOpen: (target: ProjectOpenTarget) => void
  /** Closes an app's tab: its project documents leave the bar (the app's own tabs stay its own). */
  onClose: (tab: ProjectAppTab) => void
  /** Whether `tab`'s app can show beside the focused document (another app). */
  canShowBeside?: (tab: ProjectAppTab) => boolean
  /** Shows `tab`'s document beside the focused document (a split across apps). */
  onShowBeside?: (tab: ProjectAppTab) => void
  /** The app shown beside the focused one, or null. */
  besideApp?: KeptAppKind | null
  onEndSplit?: () => void
  /** Close project: leaves the project for the regular apps. */
  onCloseProject?: () => void
}) {
  // STB6: a further Sheets tab is named after its sheet in view, which the PDF app reports.
  useSyncExternalStore(subscribeSheetsTabNames, sheetsTabNamesSnapshot)
  return (
    <MotionConfig reducedMotion="user">
      <motion.div
        role="tablist"
        aria-label="Project apps"
        data-project-tabs={setId}
        // The indicator's travel accounts for the bar's horizontal scroll.
        layoutScroll
        className="flex shrink-0 items-center gap-0.5 overflow-x-auto bg-muted px-1.5 pb-1.5"
      >
        <ProjectTab
          indicator={`project-tab-indicator-${setId}`}
          selected={focusedApp === null}
          icon={<House />}
          label={name}
          title="Project overview"
          onSelect={() => onOpen({ kind: 'overview', setId })}
        />
        {tabs.map((tab) => {
          const app = apps[tab.app]
          // A project's sheets tab has no library entry: the first is named after the project,
          // which renaming it renames, a further one after its sheet in view.
          const label = projectOfSheetsTab(tab.document.id)
            ? sheetsTabName(tab.document.id, name)
            : tab.document.id === NO_PDF_DOCUMENT
              ? app.label
              : `${app.label} · ${names.get(tab.document.id) ?? 'Untitled'}`
          return (
            <ProjectTab
              key={tab.app}
              app={tab.app}
              indicator={`project-tab-indicator-${setId}`}
              selected={focusedApp === tab.app}
              icon={app.mark}
              label={label}
              closeLabel={app.label}
              onSelect={() => onOpen({ ...tab.document, setId })}
              onClose={() => onClose(tab)}
              beside={besideApp === tab.app}
              onShowBeside={
                onShowBeside && canShowBeside?.(tab) ? () => onShowBeside(tab) : undefined
              }
            />
          )
        })}
        <span className="ml-auto" />
        {besideApp && onEndSplit && (
          <Button
            variant="ghost"
            size="xs"
            className="self-center"
            aria-label="End split"
            onClick={onEndSplit}
          >
            <Columns2 />
            End split
          </Button>
        )}
        {onCloseProject && (
          <Button
            variant="ghost"
            size="xs"
            className="self-center text-muted-foreground"
            title="Close the project and return to the regular apps"
            data-project-close=""
            onClick={onCloseProject}
          >
            <LogOut />
            Close project
          </Button>
        )}
      </motion.div>
    </MotionConfig>
  )
}

// ── Rail ─────────────────────────────────────────────────────────────────────────────────────

/**
 * The rail's strip on the muted ground: its 6 px margin and the 40 px rounded panel. The rail's
 * section panel and the docked Agent panel open right of it.
 */
export const PROJECT_RAIL_STRIP_WIDTH = 46

/** What the rail's Items panel offers in its ⋯ menu: the shell's own entries. */
export interface ProjectFilesActions {
  /** Manage project…: the Projects dialog on this project. */
  onManage: () => void
  /** Project settings…: the settings dialog on Project › General. */
  onSettings: () => void
  /** People and roles… of a cloud project; absent: not offered. */
  onPeople?: () => void
  /** New PDF…, New design…, New estimate…: the app's New dialog, into this project. */
  onNew?: (kind: NewInProjectKind) => void
}

/** The rail panel's width: its default, bounds, one arrow key's step and its per-browser key. */
const RAIL_PANEL_WIDTH = { initial: 320, min: 240, max: 560, step: 20 }
const RAIL_PANEL_WIDTH_KEY = 'auxx-project-rail-panel-width'

function storedRailPanelWidth(): number {
  return readStored(
    browserStorage(),
    RAIL_PANEL_WIDTH_KEY,
    (raw) => {
      const value = Number(raw)
      return raw && Number.isFinite(value)
        ? Math.max(RAIL_PANEL_WIDTH.min, Math.min(RAIL_PANEL_WIDTH.max, value))
        : RAIL_PANEL_WIDTH.initial
    },
    () => RAIL_PANEL_WIDTH.initial,
  )
}

/**
 * The rail panel's width, resized like a docked sidebar (`DockPanel`): a drag shows a draft and
 * the release saves it per browser.
 */
function useRailPanelWidth() {
  const [width, setWidth] = useState(storedRailPanelWidth)
  const [draft, setDraft] = useState<number | null>(null)
  const commit = useCallback((value: number) => {
    const next = Math.max(RAIL_PANEL_WIDTH.min, Math.min(RAIL_PANEL_WIDTH.max, value))
    setWidth(next)
    writeStored(browserStorage(), RAIL_PANEL_WIDTH_KEY, () => String(next))
  }, [])
  const [drag] = useState(() =>
    createDockResizeDrag(
      () => ({ side: 'left', minWidth: RAIL_PANEL_WIDTH.min, maxWidth: RAIL_PANEL_WIDTH.max }),
      setDraft,
      commit,
    ),
  )
  return { width, shownWidth: draft ?? width, resizing: draft !== null, drag, commit }
}

/**
 * What the rail says of a tab: its open conditions, else its rows. The rail has no bid in hand, so
 * it reads as with no bid chosen: what the sorting and sizing leave open (WB74).
 */
function takeoffRailNote(element: TakeoffElement): string {
  const open = openConditionCount(element, null)
  return open ? `${open} open` : String(element.rowCount)
}

/**
 * The rail's Estimate panel, for a project with no estimate or several; the button opens a lone
 * estimate itself. With none it says how one comes about.
 */
function ProjectEstimatePanel({
  estimates,
  onOpen,
  onNew,
  onClose,
}: {
  estimates: readonly ProjectEstimateRow[]
  onOpen: (id: string) => void
  onNew?: () => void
  onClose: () => void
}) {
  return (
    <div data-project-estimate-panel="">
      <header className={ICON_PANEL_HEADER_CLASS} data-slot="panel-header">
        <h2 className={cn(PANEL_HEADER_TITLE_CLASS, 'px-1')}>Estimate</h2>
        <IconButton label="Close" className="ml-auto" onClick={onClose}>
          <X />
        </IconButton>
      </header>
      <div className="p-1">
        {!estimates.length && (
          <Empty>
            No estimate yet. Drawing on a priced takeoff condition makes one, or start one here.
          </Empty>
        )}
        {estimates.map((row) => (
          <TreeRow
            key={row.id}
            title={row.name}
            icon={<SidebarIcon id="doc-estimate" />}
            secondary={row.total === undefined ? undefined : formatMoney(row.total, row.currency)}
            onClick={() => onOpen(row.id)}
          />
        ))}
        {onNew && (
          <Button
            variant="ghost"
            size="xs"
            className="mt-1"
            data-testid="project-estimate-panel-new"
            onClick={onNew}
          >
            <Plus />
            New estimate
          </Button>
        )}
      </div>
    </div>
  )
}

/**
 * The rail's Takeoff panel: the Summary, the elements with their status and the saved tables, as
 * the reader answers; a row opens its tab of the workbook tile. Tabs are the reader's, each trade's
 * under its name (WB44): nothing here names a trade.
 */
function ProjectTakeoffPanel({
  setId,
  onOpen,
  onClose,
}: {
  setId: string
  onOpen: (tab: TakeoffTabRef) => void
  onClose: () => void
}) {
  const [read, setRead] = useState<{ id: string; summary: TakeoffSummary } | null>(null)
  useEffect(() => {
    let current = true
    let unsubscribe = () => {}
    void takeoffPorts().then(({ reader }) => {
      if (!current) return
      const ask = () =>
        void reader.summary(setId).then((summary) => {
          if (current && 'elements' in summary) setRead({ id: setId, summary })
        })
      unsubscribe = reader.subscribe(setId, ask)
      ask()
    })
    return () => {
      current = false
      unsubscribe()
    }
  }, [setId])
  const summary = read?.id === setId ? read.summary : null
  const trades = summary ? tradeHeadings(summary.elements) : null
  return (
    <div data-project-takeoff-panel={setId}>
      <header className={ICON_PANEL_HEADER_CLASS} data-slot="panel-header">
        <h2 className={cn(PANEL_HEADER_TITLE_CLASS, 'px-1')}>{TAKEOFF_LABEL}</h2>
        <IconButton label="Close" className="ml-auto" onClick={onClose}>
          <X />
        </IconButton>
      </header>
      <div className="p-1">
        <TreeRow
          title="Summary"
          icon={<SidebarIcon id="est-variables" />}
          onClick={() => onOpen({ kind: 'summary' })}
          data-project-takeoff-row="summary"
        />
        {summary?.elements.map((element, at) => (
          <Fragment key={element.id}>
            {trades?.has(at) ? (
              <div
                className="truncate px-2 pt-2 text-xs text-muted-foreground"
                title={trades.get(at)}
                data-project-takeoff-trade={trades.get(at)}
              >
                {trades.get(at)}
              </div>
            ) : null}
            <TreeRow
              title={element.label}
              icon={<SidebarIcon id="takeoff" />}
              secondary={takeoffRailNote(element)}
              onClick={() => onOpen({ kind: 'element', elementId: element.id })}
            />
          </Fragment>
        ))}
        {summary?.tables.map((table) => (
          <TreeRow
            key={table.id}
            title={table.label}
            icon={<SidebarIcon id="new-table" />}
            onClick={() => onOpen({ kind: 'table', tableId: table.id })}
          />
        ))}
      </div>
    </div>
  )
}

export function ProjectRail({
  setId,
  set,
  entries,
  overview,
  overviewShown,
  section,
  onSection,
  focused,
  onOpen,
  appPanel,
  files,
}: {
  setId: string
  /** The project as read (the Items panel's tree and files). */
  set: ProjectDocument
  /** The library's entries (members' names, the project's archived flag). */
  entries: readonly ProjectLibraryEntry[]
  overview: ProjectOverview
  overviewShown: boolean
  /**
   * P13: the focused app's own left panel, below a divider. A section's panel opens over it; the
   * app icon closes an open section and shows the app's panel.
   */
  appPanel?: { label: string; open: boolean; onToggle: () => void }
  /** The section whose panel is open; null: none. */
  section: ProjectRailPanelSection | null
  onSection: (section: ProjectRailPanelSection | null) => void
  /** The route's document; null: the overview. */
  focused: ProjectDocumentRef | null
  onOpen: (target: ProjectOpenTarget) => void
  files: ProjectFilesActions
}) {
  const panelWidth = useRailPanelWidth()
  return (
    <>
      {/* The rail is the panel's branch: a pointer down on it (its toggle) is not outside. */}
      <DismissableLayer.Branch asChild>
        <nav
          aria-label="Project"
          data-project-rail={setId}
          className="mb-1.5 ml-1.5 flex w-10 shrink-0 flex-col items-center gap-1 rounded-lg border border-border bg-background py-2 shadow-xs"
        >
          <IconButton
            label="Project overview"
            data-rail-label="Overview"
            side="right"
            aria-pressed={overviewShown}
            onClick={() => onOpen({ kind: 'overview', setId })}
          >
            <House />
          </IconButton>
          <span className="my-1 h-px w-6 bg-border" />
          {PROJECT_RAIL_SECTIONS.map((entry) => {
            if (PDF_ONLY && (entry === 'estimate' || entry === 'agent')) return null
            // IA23: Agent opens the Agent panel (its own placement and state, shown while on).
            if (entry === 'agent')
              return <AgentRailButton key={entry} label={PROJECT_RAIL_LABELS[entry]} />
            const Icon = RAIL_ICONS[entry]
            // EF10: Estimate opens a lone estimate; with none or several, its panel.
            const lone = entry === 'estimate' && overview.estimates.length === 1
            if (lone)
              return (
                <IconButton
                  key={entry}
                  label={PROJECT_RAIL_LABELS[entry]}
                  data-rail-label={PROJECT_RAIL_LABELS[entry]}
                  side="right"
                  aria-pressed={focused?.kind === 'estimate'}
                  data-project-rail-estimate=""
                  onClick={() => {
                    onSection(null)
                    onOpen({ kind: 'estimate', id: overview.estimates[0].id, setId })
                  }}
                >
                  <Icon />
                </IconButton>
              )
            // SR16: Sheets opens the project's sheets tab, its Sheets section open (no panel).
            if (entry === 'sheets')
              return (
                <IconButton
                  key={entry}
                  label={PROJECT_RAIL_LABELS[entry]}
                  data-rail-label={PROJECT_RAIL_LABELS[entry]}
                  side="right"
                  // Any of the project's Sheets tabs.
                  aria-pressed={projectOfSheetsTab(focused?.id) === setId}
                  data-project-rail-sheets=""
                  onClick={() => {
                    onSection(null)
                    if (!openProjectSheets({ projectId: setId }))
                      toast.error('Project sheets cannot be opened here.')
                  }}
                >
                  <Icon />
                </IconButton>
              )
            return (
              <IconButton
                key={entry}
                label={PROJECT_RAIL_LABELS[entry]}
                data-rail-label={PROJECT_RAIL_LABELS[entry]}
                side="right"
                aria-pressed={section === entry}
                onClick={() => onSection(section === entry ? null : entry)}
              >
                <Icon />
              </IconButton>
            )
          })}
          {appPanel && (
            <>
              <span className="my-1 h-px w-6 bg-border" />
              <IconButton
                label={appPanel.label}
                data-rail-label="Panel"
                side="right"
                aria-pressed={appPanel.open}
                data-project-rail-app=""
                onClick={appPanel.onToggle}
              >
                <PanelLeft />
              </IconButton>
            </>
          )}
          {/* FLT17: pinned to the bottom, so nothing else moves. */}
          <BackgroundWorkRailButton />
        </nav>
      </DismissableLayer.Branch>
      {/*
       * The panel slides in from under the rail and out the same way; swapping sections crossfades
       *           its content only. Under reduced motion the slide goes, the fade stays.
       */}
      <MotionConfig reducedMotion="user">
        <AnimatePresence>
          {section && (
            // R5: over the layout (positioned against the workspace, `data-project-workspace`),
            // just right of the rail's strip and the layout's full height, so nothing beside it
            // moves. A Radix layer, so it closes on Escape and on a pointer down outside it and the
            // rail, and stacks with its menus and dialogs: while one is open, the pointer down that
            // dismisses it does not close the panel, and content portalled from the panel is inside
            // it (the React tree). The pointer down still reaches what it was on (the canvas), so
            // the click is not lost; focus leaving does not close it.
            <DismissableLayer.Root
              key="rail-panel"
              asChild
              onDismiss={() => onSection(null)}
              onFocusOutside={(event) => event.preventDefault()}
            >
              <motion.aside
                aria-label={PROJECT_RAIL_LABELS[section]}
                data-project-rail-panel={section}
                // Items lists sheets with thumbnails and the members' names beside them: wide by
                // default, and resized by its right edge like a docked sidebar.
                className="absolute top-0 bottom-1.5 left-[52px] z-40 flex flex-col overflow-hidden rounded-lg border border-border bg-background shadow-lg"
                style={{ width: panelWidth.shownWidth }}
                variants={railPanel}
                {...PRESENCE}
              >
                <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
                  {section === 'takeoff' ? (
                    <ProjectTakeoffPanel
                      setId={setId}
                      onOpen={(tab) => {
                        onSection(null)
                        if (!openInWorkbook({ projectId: setId, tab }))
                          toast.error('The takeoff cannot be opened here.')
                      }}
                      onClose={() => onSection(null)}
                    />
                  ) : section === 'estimate' ? (
                    <ProjectEstimatePanel
                      estimates={overview.estimates}
                      onOpen={(id) => {
                        onSection(null)
                        onOpen({ kind: 'estimate', id, setId })
                      }}
                      onNew={
                        files.onNew &&
                        (() => {
                          onSection(null)
                          files.onNew?.('estimate')
                        })
                      }
                      onClose={() => onSection(null)}
                    />
                  ) : (
                    <ProjectItemsPanel
                      set={set}
                      entries={entries}
                      overview={overview}
                      focused={focused}
                      onOpen={(target) => {
                        // Opening a document or a sheet from a row closes the panel.
                        onSection(null)
                        onOpen(target)
                      }}
                      onClose={() => onSection(null)}
                      {...files}
                    />
                  )}
                </div>
                <div
                  role="separator"
                  aria-label={`Resize ${PROJECT_RAIL_LABELS[section].toLowerCase()}`}
                  aria-orientation="vertical"
                  aria-valuenow={panelWidth.shownWidth}
                  aria-valuemin={RAIL_PANEL_WIDTH.min}
                  aria-valuemax={RAIL_PANEL_WIDTH.max}
                  tabIndex={0}
                  data-resizing={panelWidth.resizing || undefined}
                  data-project-rail-panel-resize=""
                  className={cn(
                    'absolute inset-y-0 right-0 z-10 w-[5px] touch-none cursor-col-resize',
                    RESIZE_HANDLE_X,
                    RESIZE_LINE_AT_RIGHT,
                  )}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                      event.preventDefault()
                      panelWidth.commit(
                        panelWidth.width +
                          (event.key === 'ArrowRight' ? 1 : -1) * RAIL_PANEL_WIDTH.step,
                      )
                    }
                  }}
                  onPointerDown={(event) => {
                    event.preventDefault()
                    panelWidth.drag.start(event.clientX, panelWidth.width)
                    event.currentTarget.setPointerCapture(event.pointerId)
                  }}
                  onPointerMove={(event) => {
                    if (
                      panelWidth.drag.active &&
                      event.currentTarget.hasPointerCapture(event.pointerId)
                    )
                      panelWidth.drag.move(event.clientX)
                  }}
                  onPointerUp={(event) => {
                    panelWidth.drag.end()
                    if (event.currentTarget.hasPointerCapture(event.pointerId))
                      event.currentTarget.releasePointerCapture(event.pointerId)
                  }}
                  onLostPointerCapture={() => panelWidth.drag.end()}
                />
              </motion.aside>
            </DismissableLayer.Root>
          )}
        </AnimatePresence>
      </MotionConfig>
    </>
  )
}

// ── Overview ─────────────────────────────────────────────────────────────────────────────────

/**
 * The project's Home (P2; project Home, H3, H8 to H10, H14 to H20; project overview design): the
 * project's name and status (`ProjectStatusChip`) over a dashboard of cards of one look (`Card`):
 * the Timeline as the hero under the tape stripe, beside the Project card (Project › General's
 * info, contacts, job); four figure tiles (sheets, findings, checklist, source changes), each
 * opening where it is listed; the Checklist and Findings cards, each with Open (the PDF app's Set
 * panel, H14), and under them the Takeoff guides card (the guides the project uses, Add, Remove and
 * Open); the Documents table (estimates, designs and boards, newest change first); and in the right
 * column the Scope and Notes cards (edited here, each change one step of the project's history
 * through the tab's shared project editor, as Project settings write). Rows are the sidebar's
 * (`TreeRow`, `SectionRow`); a long card shows its first rows, then Show all.
 *
 * Files dropped on Home are added to the project (`useProjectFileActions().drop`: PDFs as
 * drawings, images as its files); on the Sheets tile, PDFs as drawings. Add drawings adds PDFs
 * from the computer or (`onAddFromLibrary`) from the library. The Documents table's New opens the
 * Estimator's or Builder's New dialog, the document made joining this project (`onNew`, as the
 * rail's Items do), or makes an empty board at once, its row a rename field (`new-board.ts`).
 */
export function ProjectOverviewPage({
  setId,
  name,
  overview,
  onOpen,
  onAddFromLibrary,
  onNew,
}: {
  setId: string
  name: string
  overview: ProjectOverview
  onOpen: (target: ProjectOpenTarget) => void
  /** Drawings › Add › From library…: the Projects dialog's Add PDFs page; absent: not offered. */
  onAddFromLibrary?: () => void
  /** Estimate's and Model's New: the app's New dialog, into this project; absent: not offered. */
  onNew?: (kind: NewInProjectKind) => void
}) {
  const open = (row: ProjectRow) => () => onOpen({ kind: row.kind, id: row.id, setId })
  // The estimates' live totals and source changes, through the Estimator's link (when lent).
  const [live, setLive] = useState<ReadonlyMap<string, EstimateOverview | null>>(new Map())
  const estimateIds = overview.estimates.map((row) => row.id).join(',')
  useEffect(() => {
    const ids = estimateIds ? estimateIds.split(',') : []
    const source = estimateLinkSource()
    if (!ids.length || !source) return
    let current = true
    void source
      .then((link) =>
        Promise.all(ids.map(async (id) => [id, (await link.overview?.(id)) ?? null] as const)),
      )
      .then((rows) => current && setLive(new Map(rows)))
      .catch(() => {
        /* the header totals stay */
      })
    return () => {
      current = false
    }
  }, [estimateIds])
  const { counts, total } = overview.takeoff
  // The project itself (its Home records), read as the shell reads it (`useProjectData`, cached).
  const { library } = usePlatform()
  const { set: project, entries } = useProjectData(library, setId)
  const edit = useProjectEdit(library, setId)
  const projectGuides = useProjectGuides(library, setId)
  // Schema 14's contacts move into the Company directory once, as one step of the project; the
  // Contacts card reads the directory for its picks' companies and people.
  const legacyContacts = !!project && hasLegacyContacts(project)
  useEffect(() => {
    if (!legacyContacts) return
    sharedSetEditor(library)
      .edit(setId, 'Move contacts to the company directory', (current) =>
        migrateProjectContacts(library, current),
      )
      .catch(() => {
        /* tried again the next time Home shows the project */
      })
  }, [library, setId, legacyContacts])
  // A project saved before its list of guides gets one, once, from the guides that applied (a
  // starter it changed becomes a workspace guide), as one step of the project.
  const unresolvedGuides = !!project && hasUnresolvedGuides(project)
  useEffect(() => {
    if (!unresolvedGuides) return
    sharedSetEditor(library)
      .edit(setId, 'List the project’s guides', (current) => migrateProjectGuides(library, current))
      .catch(() => {
        /* tried again the next time Home shows the project */
      })
  }, [library, setId, unresolvedGuides])
  const { directory } = useCompanyDirectory(library, useCloudDocumentsHost()?.status(setId)?.orgId)
  const names = useMemo(() => new Map(entries.map((entry) => [entry.id, entry.name])), [entries])
  const outcomes = useMemo(() => {
    const status = new Map(entries.map((entry) => [entry.id, entry.bid?.status]))
    return overview.estimates.map((row) => status.get(row.id))
  }, [entries, overview.estimates])
  // The Team card: a cloud project's team as the cloud lists it (with roles), else the body's rows.
  const cloudMembers = useCloudTeamMembers(setId)
  const teamPeople = useMemo<TeamCardPerson[]>(
    () =>
      cloudMembers
        ? cloudMembers.map((member) => ({
            key: member.userId,
            name: member.name.trim() || member.email,
            email: member.email,
            ...(member.jobRole && { jobRole: member.jobRole }),
            ...(member.role && { role: member.role }),
          }))
        : (project?.team ?? []).map((member) => ({
            key: member.id,
            name: member.name,
            ...(member.email && { email: member.email }),
            ...(member.jobRole && { jobRole: member.jobRole }),
          })),
    [cloudMembers, project?.team],
  )
  const fileActions = useProjectFileActions(setId)
  const newBoard = useProjectNewBoard(setId)
  const [nextStepHidden, setNextStepHidden] = useNextStepHidden(setId)
  const locationActions = useProjectLocationActions(setId)
  const homeRef = useRef<HTMLDivElement | null>(null)
  const drawingsRef = useRef<HTMLElement | null>(null)
  const [dropMenu, setDropMenu] = useState<ReactNode | null>(null)
  useFileDropTarget(
    homeRef,
    projectHomeDropTarget({
      projectId: setId,
      name,
      showMenu: setDropMenu,
      drop: (rest) => fileActions.drop(rest),
    }),
  )
  useFileDropTarget(drawingsRef, {
    accepts: ['pdf'],
    label: 'Add as drawings',
    onDrop: (dropped) => fileActions.addDrawings(dropped),
  })
  const addDrawings = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="xs" data-testid="project-home-add-drawings">
          <Plus />
          Add
          <ChevronDown />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem
          onSelect={fileActions.importDrawings}
          data-testid="project-home-add-drawings-disk"
        >
          <FileUp />
          From computer…
        </DropdownMenuItem>
        {onAddFromLibrary && (
          <DropdownMenuItem
            onSelect={onAddFromLibrary}
            data-testid="project-home-add-drawings-library"
          >
            <Library />
            From library…
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
  // H14: Open goes to the PDF app's Set panel, on the Checklist section or the Drawing index (the
  // set's findings).
  const openSet = (section: 'checklist' | 'findings') => () =>
    onOpen({ kind: 'set', setId, section })
  const openSheets = () => {
    if (!openProjectSheets({ projectId: setId }))
      toast.error('Project sheets cannot be opened here.')
  }
  // The figures of the four tiles, each with its parts (the dot chart's columns).
  const sheetCount = overview.sheets.length
    ? overview.sheets.reduce((sum, group) => sum + group.count, 0)
    : overview.drawings.reduce((sum, group) => sum + group.rows.length, 0)
  const sheetParts = overview.sheets.length
    ? overview.sheets.map((group) => ({ label: group.label, value: group.count }))
    : overview.drawings.map((group) => ({ label: group.label, value: group.rows.length }))
  const findingCount = overview.findings.reduce((sum, group) => sum + group.count, 0)
  const confirmedCount = overview.findings.reduce((sum, group) => sum + group.confirmed, 0)
  const pending = overview.estimates.map((row) => ({
    id: row.id,
    label: row.name,
    value: live.get(row.id)?.pendingChanges ?? 0,
  }))
  const pendingCount = pending.reduce((sum, row) => sum + row.value, 0)
  const pendingFirst = pending.find((row) => row.value > 0) ?? pending[0]
  const resolved = total - counts.open
  const settings = (dialog: 'settings' | 'contacts' | 'people') => () =>
    requestProjectDialog({ projectId: setId, dialog })
  return (
    <div
      ref={homeRef}
      data-project-overview={setId}
      className="h-full overflow-y-auto bg-muted p-4"
      aria-label={`${name} overview`}
    >
      {dropMenu}
      <div className="mx-auto mb-3 flex max-w-6xl items-center gap-2">
        <h1 className="flex min-w-0 items-baseline gap-2 text-base font-semibold">
          {project?.info?.number?.trim() && (
            <span className="shrink-0 font-normal text-muted-foreground tabular-nums">
              {project.info.number.trim()}
            </span>
          )}
          <span className="truncate">{name}</span>
        </h1>
        {project && <ProjectStatusChip project={project} outcomes={outcomes} edit={edit} />}
        {/* Where the project lives (nothing without a cloud). */}
        <ProjectLocationChip projectId={setId} actions={locationActions} className="shrink-0" />
        {overview.missing > 0 && (
          <span className="truncate text-xs text-muted-foreground">
            {overview.missing} member{overview.missing === 1 ? ' is' : 's are'} not in the library.
          </span>
        )}
        <div className="ml-auto flex items-center gap-0.5">
          {addDrawings}
          {/* Export the project's sheets and its archive. */}
          <ProjectExportMenu
            projectId={setId}
            extra={
              nextStepHidden && (
                <DropdownMenuItem
                  onSelect={() => setNextStepHidden(false)}
                  data-testid="project-next-step-show"
                >
                  <ListChecks /> Show next step
                </DropdownMenuItem>
              )
            }
          />
          <Button
            variant="ghost"
            size="xs"
            data-testid="project-home-settings"
            onClick={settings('settings')}
          >
            <Settings />
            Project settings
          </Button>
        </div>
      </div>
      {/* PF6: what the project's bound folders offer; nothing while nothing is new. */}
      <NewInFolderRow projectId={setId} />
      {/* takeoff-fields.md M1: what the fields upgrade could not move, until dismissed. */}
      {project && <FieldsUpgradeNoteCard project={project} edit={edit} />}
      {/* NS1: the project's four stages and its one next step; hidden only by the person (NS9). */}
      {project && !nextStepHidden && !PDF_ONLY && (
        <NextStepCard
          key={setId}
          projectId={setId}
          project={project}
          sheets={sheetCount}
          estimates={overview.estimates}
          live={live}
          templateNames={names}
          onHide={() => setNextStepHidden(true)}
          onAddSheets={fileActions.importDrawings}
          onOpenSheets={openSheets}
          onOpenEstimate={(id) => onOpen({ kind: 'estimate', id, setId })}
          onNew={onNew}
        />
      )}
      <div className="mx-auto grid max-w-6xl grid-cols-1 gap-3 lg:grid-cols-3">
        {project && (
          <TimelineCard
            project={project}
            library={library}
            estimates={overview.estimates}
            entries={entries}
            onOpenEstimate={(id) => onOpen({ kind: 'estimate', id, setId })}
            className="lg:col-span-2"
          />
        )}
        {project && (
          <InfoCard
            project={project}
            directory={directory}
            onEdit={settings('settings')}
            onContacts={settings('contacts')}
          />
        )}
        <div className="flex min-w-0 flex-col gap-3 lg:col-span-2">
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <KpiTile
              ref={drawingsRef}
              testId="project-overview-sheets"
              label="Sheets"
              value={sheetCount}
              detail={
                sheetParts.length
                  ? `${sheetParts.length} discipline${sheetParts.length === 1 ? '' : 's'}`
                  : 'No drawings yet'
              }
              parts={sheetParts}
              color={PROJECT_RAMP[0]}
              onOpen={overview.sheets.length ? openSheets : undefined}
              openLabel="Open sheets"
            />
            <KpiTile
              label="Findings"
              value={findingCount}
              detail={`${confirmedCount} confirmed`}
              parts={overview.findings.map((group) => ({ label: group.label, value: group.count }))}
              color={PROJECT_RAMP[1]}
              onOpen={openSet('findings')}
            />
            <KpiTile
              label="Checklist"
              value={total ? `${resolved}/${total}` : 0}
              detail={total ? `${counts.open} open` : 'No checklist yet'}
              parts={CHECKLIST_STATUSES.map((status) => ({
                label: CHECKLIST_STATUS_LABELS[status],
                value: counts[status],
              }))}
              color={PROJECT_RAMP[2]}
              onOpen={openSet('checklist')}
            />
            {!PDF_ONLY && (
              <KpiTile
                label="Source changes"
                value={pendingCount}
                detail={
                  pending.length
                    ? `Across ${pending.length} estimate${pending.length === 1 ? '' : 's'}`
                    : 'No estimate yet'
                }
                parts={pending}
                color={PROJECT_RAMP[3]}
                onOpen={
                  pendingFirst
                    ? () => onOpen({ kind: 'estimate', id: pendingFirst.id, setId })
                    : onNew && (() => onNew('estimate'))
                }
                openLabel={pendingFirst ? 'Open the estimate' : 'New estimate'}
              />
            )}
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <ChecklistCard overview={overview} onOpen={openSet('checklist')} />
            <FindingsCard overview={overview} onOpen={openSet('findings')} />
            {/* PG13: the project's takeoff guides, Add, Remove and Open (PG14). */}
            {project && (
              <GuidesCard
                project={project}
                guides={projectGuides.all}
                offered={projectGuides.offered}
                readOnly={projectGuides.readOnly}
                edit={edit}
                wide
              />
            )}
          </div>
          <DocumentsCard
            overview={overview}
            live={live}
            onOpen={(row) => open(row)()}
            onNew={onNew}
            newBoard={newBoard}
          />
        </div>
        {project && (
          <div className="flex min-w-0 flex-col gap-3">
            <TeamCard people={teamPeople} onManage={settings('people')} />
            <ScopeCard project={project} edit={edit} />
            <NotesCard project={project} names={names} edit={edit} className="flex-1" />
          </div>
        )}
      </div>
    </div>
  )
}

/** A page of the project's section with its element (drawn by the shell's settings dialog). */
export interface ProjectSettingsPageView extends SettingsPageEntry {
  id: ProjectSettingsPageId
  element: ReactNode
}

/** The Project section of the settings dialog, over its draft (`useProjectSettingsSection`). */
export interface ProjectSettingsSection {
  name: string
  pages: readonly ProjectSettingsPageView[]
  /** The draft in the dialog's OK and Cancel. */
  commit: SettingsCommit
  /** The documents homed in the project, by kind, Delete project… offers (`projectTrashGroups`). */
  trashGroups: readonly ProjectTrashGroup[]
  /**
   * Moves the project to Trash (the dialog's Delete project…) with documents `ids` of
   * `trashGroups`; the others stay in the library. A refusal's reason, else null.
   */
  trash: (ids: readonly string[]) => Promise<string | null>
}

/** A change of the project's draft: one of the pages' edits, replayed at OK. */
interface ProjectDraftChange {
  label: string
  change: (project: ProjectDocument) => ProjectDocument
}

/**
 * The Project section of the one settings dialog (project routes and motion) for project `setId`
 * (null: none): General, Team, People and roles (a cloud project's, the cloud's page through
 * `CloudDocuments`), Measures and Cost books, split from `PJ-4`'s Project settings page with its
 * fields, and Levels and grids (`./project-levels-page.tsx`). Null while unread.
 *
 * **A draft**: the pages' edits are kept, in order, and shown over the project as read (so a change
 * made elsewhere meanwhile still shows under them); OK replays them on the project as it is then,
 * as one step of its history through the tab's shared project editor (`commit`). The draft lives as
 * long as the calling component (the open dialog). A page that is invalid (a measure's name taken)
 * says so through `onInvalid`, and OK waits. Roles (People and roles) are written to the cloud at
 * once, as the page says. `leave`: out of the dialog for somewhere else, asking about pending edits
 * first (Levels and grids' Go to, LR9).
 */
export function useProjectSettingsSection(
  setId: string | null,
  /** Open on a row of Project › Cost books (SF13); absent: no such button. */
  onOpenCostBook?: (id: string) => void,
  /** A page's Go to (LR9): out of the dialog, asking first over pending edits. */
  leave?: (go: () => void) => void,
): ProjectSettingsSection | null {
  const platform = usePlatform()
  const cloudDocuments = useCloudDocumentsHost()
  // Folders where folders can be bound (desktop with the bridge's group), and elsewhere while the
  // project has folder hints to show read-only (PF13).
  const folderHost = useProjectFolderHost()
  const library = platform.library
  const { set, entries } = useProjectData(setId ? library : null, setId)
  const [draft, setDraft] = useState<{ id: string | null; changes: ProjectDraftChange[] }>({
    id: setId,
    changes: [],
  })
  const [refusals, setRefusals] = useState<Readonly<Record<string, string>>>({})
  // Another project (the dialog asked for another one) starts a new draft.
  const changes = draft.id === setId ? draft.changes : NO_CHANGES
  const project = useMemo(
    () => (set ? changes.reduce((current, step) => step.change(current), set) : null),
    [set, changes],
  )
  const invalid = Object.values(refusals)[0] ?? null
  const apply = async (): Promise<string | null> => {
    if (!setId || !changes.length) return null
    const label = changes.length === 1 ? changes[0].label : 'Project settings'
    const outcome = await sharedSetEditor(library).edit(setId, label, (current) =>
      changes.reduce((next, step) => step.change(next), current),
    )
    if (!outcome.ok) return outcome.reason
    setDraft({ id: setId, changes: [] })
    return null
  }
  if (!setId || !set || !project) return null
  const props: ProjectSettingsPageProps = {
    project,
    entries: entries as LibraryEntry[],
    ...(onOpenCostBook && { onOpenCostBook }),
    markupTemplatesOf: async (bookId: string) => {
      const book = await library.readEstimatorDocument('cost-book', bookId)
      const records = book.records as { markupTemplates?: unknown } | undefined
      const list = Array.isArray(records?.markupTemplates)
        ? (records.markupTemplates as { id: string; name: string }[])
        : []
      return list.map(({ id, name }) => ({ id, name }))
    },
    edit: (label, change) =>
      setDraft((before) => ({
        id: setId,
        changes: [...(before.id === setId ? before.changes : []), { label, change }],
      })),
    onInvalid: (key, reason) =>
      setRefusals((before) => {
        if ((before[key] ?? null) === reason) return before
        const { [key]: _, ...rest } = before
        return reason ? { ...rest, [key]: reason } : rest
      }),
  }
  const ProjectPeoplePage = cloudDocuments?.ProjectPeoplePage as
    | ComponentType<{
        libraryId: string
        unlinked?: readonly ProjectTeamMember[]
        onRemoveUnlinked?: (id: string) => void
        onTeam?: (members: CloudTeamAccount[]) => void
      }>
    | undefined
  const cloud = !!ProjectPeoplePage && !!cloudDocuments?.status(setId)
  // PA1: one Team page; for a cloud project its rows are the cloud team's, saved at once.
  const cloudTeam =
    cloud && ProjectPeoplePage ? (
      <ProjectPeoplePage
        libraryId={setId}
        unlinked={(set.team ?? []).filter((member) => !member.userId)}
        onRemoveUnlinked={(id) => {
          const row = set.team?.find((member) => member.id === id)
          void sharedSetEditor(library)
            .edit(setId, `Remove ${row?.name ?? 'person'} from team`, (current) =>
              withoutTeamMember(current, id),
            )
            .then((outcome) => !outcome.ok && toast.error(outcome.reason))
        }}
        onTeam={(members) => void keepTeamInStep(library, setId, members)}
      />
    ) : undefined
  const pages: ProjectSettingsPageView[] = [
    {
      id: 'general',
      label: 'General',
      icon: <Building2 />,
      element: <ProjectGeneralPage {...props} />,
    },
    {
      id: 'team',
      label: 'Team',
      icon: <UsersRound />,
      element: <ProjectTeamPage {...props} cloud={cloud} cloudTeam={cloudTeam} />,
    },
    {
      id: 'measures',
      label: 'Measures',
      icon: <Ruler />,
      element: <ProjectMeasuresPage {...props} />,
    },
    {
      id: 'contacts',
      label: 'Contacts',
      icon: <Contact />,
      element: <ProjectContactsPage {...props} />,
    },
    ...(PDF_ONLY
      ? []
      : [
          {
            id: 'cost-books' as const,
            label: 'Cost books',
            icon: <BookOpen />,
            element: <ProjectCostBooksPage {...props} />,
          },
        ]),
    {
      id: 'levels',
      label: 'Levels and grids',
      icon: <Layers />,
      element: <ProjectLevelsPage {...props} {...(leave && { leave })} />,
    },
    {
      id: 'units',
      label: 'Units and boards',
      icon: <Ruler />,
      element: <ProjectUnitsPage {...props} />,
    },
    {
      id: 'sheets',
      label: 'Sheets',
      icon: <Files />,
      element: <ProjectSheetsPage {...props} />,
    },
    ...(folderHost || project.folderHints?.length
      ? [
          {
            id: 'folders' as const,
            label: 'Folders',
            icon: <FolderSync />,
            element: <ProjectFoldersPage project={project} />,
          },
        ]
      : []),
  ]
  return {
    name: project.name,
    pages,
    commit: { dirty: changes.length > 0, invalid, apply },
    trashGroups: projectTrashGroups(set, entries),
    trash: (ids) => trashProject(library, set, ids),
  }
}

const NO_CHANGES: ProjectDraftChange[] = []

/**
 * All projects… and Open project… (project routes and motion): the Projects dialog (`SetsDialog`)
 * in the shell's context, on the shown project. Its footer's Open project, and a double-click on a
 * project, go to the project's overview (`onOpenProject`); ⋯ › Project settings… opens the one
 * settings dialog on Project › General (`requestProjectDialog`). PDFs dropped on a project's
 * members are copied into the library and added (`libraryPdfImport`). A member's ⋯ › Rename renames
 * it in place, through its app when open (`useDocumentRename`).
 */
export function ShellProjectsDialog({
  open,
  onOpenChange,
  initialPage,
  shownSetId,
  document,
  onOpenProject,
  onOpenDocument,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Opens on Add PDFs (Home's Drawings › Add › From library…); absent: the projects. */
  initialPage?: 'add-pdf' | null
  shownSetId: string | null
  /** The focused document (the sidebar's dots); null: none (the overview, a board). */
  document: { id: string; kind: ProjectMemberKind; name: string } | null
  onOpenProject: (setId: string) => void
  /** A member's Open, inside its project. */
  onOpenDocument: (target: ProjectOpenTarget) => void
}) {
  const platform = usePlatform()
  const library = platform.library
  const importPdfs = libraryPdfImport()
  const renameDocument = useDocumentRename(library)
  return (
    <SetsDialog
      open={open}
      onOpenChange={onOpenChange}
      initialPage={initialPage ?? null}
      {...(importPdfs && { importPdfs })}
      context="shell"
      library={library}
      editor={sharedSetEditor(library)}
      document={document}
      shownSetId={shownSetId}
      onOpenSet={onOpenProject}
      onOpenDocument={(documentId, kind, setId) => onOpenDocument({ kind, id: documentId, setId })}
      onRenameDocument={renameDocument}
    />
  )
}

/**
 * The team of project `setId` for the Agent panel's context (in-app agent plan): its team rows
 * `team` as "Name (Job role)" lines; a cloud project without rows yet its team members
 * (`projectTeam`). A cloud project's rows are kept in step with its cloud team here too
 * (`keepTeamInStep`), so an estimate's picks get the rows' ids without the Team page opened. Empty
 * for a local project without rows, or while loading.
 */
export function useProjectTeam(
  setId: string | null,
  team?: readonly ProjectTeamMember[],
): readonly string[] {
  const rows = useMemo(() => (team?.length ? team.map(teamMemberLine) : null), [team])
  const cloudTeam = useCloudProjectTeam(setId)
  return rows ?? cloudTeam
}

/**
 * The team of cloud project `setId` as lines (`projectTeam`), its body's rows kept in step when
 * the person may edit it; empty locally or while loading.
 */
function useCloudProjectTeam(setId: string | null): readonly string[] {
  const found = useCloudTeamMembers(setId, true)
  return useMemo(
    () =>
      found
        ? found.map((member) =>
            teamMemberLine({
              name: member.name.trim() || member.email,
              ...(member.jobRole ? { jobRole: member.jobRole } : {}),
            }),
          )
        : NO_TEAM,
    [found],
  )
}

/**
 * The members of cloud project `setId`'s team as `projectTeam` lists them (with their role on it),
 * or null locally, while loading or when it cannot be read; with `keep`, the body's rows are kept
 * in step when the person may edit the project (`keepTeamInStep`).
 */
export function useCloudTeamMembers(
  setId: string | null,
  keep = false,
): readonly CloudTeamAccount[] | null {
  const cloudDocuments = useCloudDocumentsHost()
  const { library } = usePlatform()
  const [team, setTeam] = useState<{ id: string; members: readonly CloudTeamAccount[] } | null>(
    null,
  )
  useEffect(() => {
    if (!setId || !cloudDocuments?.projectTeam || !cloudDocuments.status(setId)) return
    let current = true
    cloudDocuments.projectTeam(setId).then(
      (found) => {
        if (!current) return
        const members = found?.members ?? []
        setTeam({ id: setId, members })
        if (keep && found?.canEdit) void keepTeamInStep(library, setId, members)
      },
      () => {
        if (current) setTeam({ id: setId, members: [] })
      },
    )
    return () => {
      current = false
    }
  }, [setId, cloudDocuments, library, keep])
  return team && team.id === setId ? team.members : null
}
const NO_TEAM: readonly string[] = []

/** The step in flight per project (`keepTeamInStep`), so two readers do not write it twice. */
const teamSteps = new Map<string, Promise<void>>()

/**
 * Keeps project `setId`'s body rows in step with its cloud team `members` (project-team-and-
 * access.md; `teamFromCloud`) through the project's ordinary edit path, one step "Team from the
 * cloud" when they differ, none when they agree.
 */
export function keepTeamInStep(
  library: Parameters<typeof sharedSetEditor>[0],
  setId: string,
  members: readonly CloudTeamAccount[],
): Promise<void> {
  const before = teamSteps.get(setId) ?? Promise.resolve()
  const step = before.then(async () => {
    await sharedSetEditor(library).edit(setId, 'Team from the cloud', (current) => {
      const rows = teamFromCloud(current.team ?? [], members)
      if (!rows) return current
      return reviseProjectDocument(current, (draft) => {
        if (rows.length) draft.team = rows
        else delete draft.team
      })
    })
  })
  const settled = step.catch(() => {})
  teamSteps.set(setId, settled)
  void settled.then(() => {
    if (teamSteps.get(setId) === settled) teamSteps.delete(setId)
  })
  return settled
}

/** Whether project `setId` is a cloud project (People and roles… is offered only then). */
export function useCloudProject(setId: string | null): boolean {
  const cloudDocuments = useCloudDocumentsHost()
  return !!setId && !!cloudDocuments?.ProjectPeople && !!cloudDocuments.status(setId)
}
