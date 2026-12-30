/**
 * The one shell above the apps (projects plan), drawn by the root route around the kept apps:
 *
 * - one ribbon row (`ShellRibbonRow`, in place of the app bar of `PRM-3`): the workspace tile
 *   (projects and apps), the shown app's ribbon with File, Undo, Redo and its document's crumb, the
 *   settings tile with the account and agent connection, mounted across every route; the apps lend
 *   it values (`menus`, `title`, `brand`, `ribbon`); over a project's overview, the same row with
 *   no app ribbon and the project's title;
 * - while a project is shown (`projectShown`: the route's project, `/project/:pid` and its members'
 *   routes; on a plain route the document's project): under the ribbon row, one tab bar across apps
 *   (one tab per app; the apps' own tabs list the documents) and the project rail, kept while the
 *   next document's project is looked up; the app of the focused tab brings its toolbar, Inspector
 *   and status bar;
 * - the window's one file-drop layer (the shown app's default, `fileDrop` slot), one Toaster and
 *   the background work card beside it (main window only);
 * - the Projects dialog (All projects…, Open project…) and the one settings dialog for the project
 *   and the shown app's document.
 *
 * A document outside the project shows in its app as before: no tabs, no rail.
 *
 * Motion (`src/shell/motion.ts`): a tab switch moves only what belongs to the app (its menus, its
 * document's title, the stripes, the tab indicator, the toolbar row and the status bar); the
 * shell's parts and the canvas stay still.
 */
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { CloudPlanNotices } from '../../ui/cloud-plan-notices'
import { BackgroundWorkCard } from '../../ui/background-work/background-work-card'
import { BackgroundWorkToaster } from '../../ui/background-work/background-work-toaster'
import { toast } from '../../ui/components/sonner'
import type { KeptAppKind } from '../app-visibility'
import { currentSet, forgetSet, recentSets, setCurrentSet, useCurrentSet } from '../document-set'
import { useLibraryEntries } from '../library-store'
import { setShownProject } from '../shown-project'
import {
  clearProjectLeft,
  markProjectLeft,
  projectsLeftSnapshot,
  redirectProjectOf,
  subscribeProjectsLeft,
} from '../project-routes'
import { clearProjectDesignSessions } from '../workspace/project-design-sessions'
import {
  type ShellMenuCommand,
  ShellMenusProvider,
  useShellMenus,
  withShellRibbon,
} from '../shell-menus'
import { onProjectDialogRequest } from '../project-dialog-request'
import { onProjectOpenRequest } from '../project-open-request'
import { onCloseAppRequest, onDocumentTabsClosed } from '../document-tabs-closed'
import { openProjectSheets, projectOfSheetsTab } from '../project-sheets-route'
import { sheetsTabName, sheetsTabNamesSnapshot, subscribeSheetsTabNames } from '../sheets-tab-names'
import type { ProjectSettingsPageId } from '../settings-pages'
import {
  PROJECT_APP_LABELS,
  ProjectSwitcherProvider,
  type ProjectSwitcherValue,
} from './project-switcher'
import {
  type ProjectAppTab,
  type ProjectDocumentRef,
  type ProjectFocus,
  type ProjectRailPanelSection,
  projectAppTabs,
  projectAppStart,
  projectOverview,
  projectShown,
  dropProjectTabs,
  projectTabs,
  projectTabsIn,
  setProjectTabs,
  subscribeProjectTabs,
  closingProjectApp,
  NO_PDF_DOCUMENT,
  withProjectTab,
} from '../../ui/project-workspace'
import {
  createShellSlots,
  ShellSlotOutlet,
  ShellSlotsProvider,
  type ShellLayout,
  type ShellSlotsStore,
  useShownSlotValue,
} from '../shell-slots'
import { FileDropLayer } from './file-drop/file-drop-layer'
import { BrandMark, type SwitchDocumentKind, useHomeAvailable } from './app-switcher'
import { goHome, homeAvailable as homeAvailableNow } from '../home'
import { documentWindowsMode } from '../document-windows'
import { useDocumentWindowKeys } from './document-window-keys'
import {
  activeWorkspace,
  onWorkspaceSwitch,
  switchWorkspace,
  workspaceOfEntry,
  type WorkspaceLink,
} from '../active-workspace'
import {
  landingTargetOf,
  movedWorkspace,
  type PutAsideShell,
  forgetPutAsideWhere,
  putsAside,
  rememberPutAside,
  shellToPutAside,
  takePutAside,
  takePutAsideProject,
} from '../workspace-landing'
import { isGoneWorkspace, onWorkspacesGone, switchWorkspaceResolver } from '../workspace-aside'
import { useInActiveWorkspace, usePersonalOrganizationIds } from '../../ui/workspace-of'
import { AgentMenuButton } from '../agent/agent-buttons'
import { PhoneDock } from './phone/phone-dock'
import { useShownRibbon } from './ribbon/lent-ribbon'
import { ShellRibbonRow } from './ribbon/ribbon-row'
import { useProjectOverviewBar } from '../../ui/project-overview-bar'
import { ShellSettingsDialog } from './shell-settings-dialog'
import { CompanyDirectoryDialogHost } from '../../ui/company-directory/company-directory-dialog'
import { ProjectGuideDialogHost } from '../../ui/project-home/project-guide-dialog'
import { TakeoffSetUpHost } from '../../ui/takeoff-template-picker'
import { openProjectGuide } from '../../ui/project-home/use-project-guides'
import { registerAgentProjectGuideOpener } from '../agent/guide-open'
import { IntakeDialogHost, projectSheetsIntake } from '../../ui/project-intake/intake-ui'
import './project-shell.css'
import {
  appOfDocument,
  carrySplitPanels,
  type SplitDocument,
  setShellSplit,
  setShellSplitRatio,
  shellSplit,
  shellSplitRatio,
  shownSplit,
  splitBeside,
  splitRatioAt,
  subscribeShellSplit,
} from '../shell-split'
import { usePhone } from '../../ui/lib/device-layout'
import { cn } from '../../ui/lib/utils'
import { RESIZE_HANDLE_X } from '../../ui/lib/resize-handle'
import {
  type ProjectLibrary,
  type ProjectOpenTarget,
  ProjectOverviewPage,
  ShellProjectsDialog,
  useCloudProject,
  useProjectTeam,
  ProjectRail,
  PROJECT_RAIL_STRIP_WIDTH,
  ProjectTabBar,
  useProjectData,
} from '../../ui/project-shell'

import { lendNewInProject, type NewInProjectKind } from '../../ui/project-home/new-in-project'
import { LibraryDialog, type LibraryDialogProps } from '../../ui/library-dialog'
import { useProjectFileActions } from '../../ui/project-home/project-files'
import { fileDropKind } from '../file-drop/rules'
import type { FileDropTarget } from './file-drop/targets'
import { ProjectDropMenu, type ProjectDropRequest } from './file-drop/project-drop-menu'
import { AgentPanelHost } from '../agent/agent-panel-host'
import { useAgentAvailability } from '../agent/host'
import { useKnownSourcesFeed } from '../../ui/project-folders/known-sources'
import { installDevAgentHost } from '../agent/dev-host'
import { installAgentContextSource, setAgentProjectContext } from '../agent/context'
import {
  agentPanelState,
  agentPersonId,
  closeAgentPanel,
  setAgentWorkspace,
  subscribeAgentPanel,
} from '../agent/store'

export type { ProjectOpenTarget } from '../../ui/project-shell'

/** A library entry as the workspace rules read it (`entryInWorkspace`, `switchWorkspaceResolver`). */
type WorkspaceEntry = { id: string; cloud?: WorkspaceLink }

/**
 * A project document's name: a project's sheets tab has no library entry: the first is named after
 * its project, a further one after its sheet in view, as the project tab bar names them; else its
 * library name, or null.
 */
const documentName = (
  id: string,
  names: ReadonlyMap<string, string>,
  projectName?: string | null,
): string | null =>
  projectOfSheetsTab(id) ? sheetsTabName(id, projectName) : (names.get(id) ?? null)

/** A project app tab's label; the Sheets tab's is its name alone. */
const appTabLabel = (
  appLabel: string,
  id: string,
  names: ReadonlyMap<string, string>,
  projectName?: string | null,
): string => {
  if (id === NO_PDF_DOCUMENT) return appLabel
  const name = documentName(id, names, projectName) ?? 'Untitled'
  return projectOfSheetsTab(id) ? name : `${appLabel} · ${name}`
}

/** What the shell's library dialog asks of the router (`ShellFrameProps.libraryActions`). */
export interface ShellLibraryActions {
  /** Opens a document of any kind in its app; false keeps the dialog open. */
  onOpen: (kind: Parameters<LibraryDialogProps['onOpen']>[0], id: string) => boolean
  /** New › Estimate or Cost book: the Estimator's New dialog. */
  onNew: (kind: 'estimate' | 'cost-book') => void
  onNewDesign: () => void
  onNewPdf: () => void
}

export interface ShellFrameProps {
  /** The app the route shows; null for none (the project overview, a redirect). */
  shownApp: KeptAppKind | null
  /** The split across kinds the route shows (`shell-split.ts`), or null. */
  split?: ReturnType<typeof shownSplit>
  /** Focuses a split's other document (the router goes to it). */
  onFocusDocument?: (document: SplitDocument) => void
  /** What the route shows of a project. */
  focus: ProjectFocus
  /** The library, for the project's members (absent: no project workspace). */
  library: ProjectLibrary | null
  /** Opens a document, the overview or the set (the router's navigation). */
  onOpen: (target: ProjectOpenTarget) => void
  /**
   * Leaving the project for app `app` (the switcher's apps): the focused document's plain route if
   * that app shows it (`document`), else the app's plain view. The project is marked left for the
   * tab before.
   */
  onLeave?: (document: ProjectDocumentRef | null, app: KeptAppKind) => void
  /**
   * New PDF…, New design… and New estimate… of the rail's Items: the app's New dialog, the document
   * made joining project `setId` (`new-in-project.ts`); absent: not offered.
   */
  onNewInProject?: (setId: string, kind: NewInProjectKind) => void
  /**
   * The library dialog on the project overview (the switcher's Design Library…, no app shown to
   * open its own): opening a document and its New items (the router's navigation).
   */
  libraryActions?: ShellLibraryActions
  /** The home screen is shown (`/`): the bar's switcher reads Auxx. */
  home?: boolean
  /** The switcher's apps on the home screen (the router's navigation). */
  onSwitchApp?: (kind: SwitchDocumentKind) => void
  /** The kept apps and the route's outlet. */
  children: ReactNode
}

function ShellFileDrop({
  store,
  app,
  project,
  onOpen,
}: {
  store: ShellSlotsStore
  app: KeptAppKind | null
  /** The project shown: PDFs the app's default takes ask Add to it or Library only. */
  project: { id: string; name: string } | null
  onOpen: (target: ProjectOpenTarget) => void
}) {
  const fallback = useShownSlotValue(store, app, 'fileDrop')
  const fileActions = useProjectFileActions(project?.id ?? '')
  const [request, setRequest] = useState<(ProjectDropRequest & { library: FileDropTarget }) | null>(
    null,
  )
  // With no app shown (the project overview) the layer still takes every drop, refusing it.
  if (!app) return <FileDropLayer fallback={null} />
  if (fallback === undefined) return null
  // In a project, PDFs the app would open ask first (at the drop point): Add to the project, or
  // Library only (the app's own drop); the other files go to the app as they are.
  const asking: FileDropTarget | null =
    project && fallback?.accepts.includes('pdf')
      ? {
          ...fallback,
          label: (guess) =>
            guess.includes('pdf')
              ? 'Drop for options'
              : typeof fallback.label === 'function'
                ? fallback.label(guess)
                : fallback.label,
          onDrop: (files, at) => {
            const pdfs = files.filter((file) => fileDropKind(file) === 'pdf')
            const others = files.filter((file) => !pdfs.includes(file))
            if (others.length) fallback.onDrop(others, at)
            if (pdfs.length)
              setRequest({ x: at.clientX, y: at.clientY, files: pdfs, library: fallback })
          },
        }
      : fallback
  return (
    <>
      <FileDropLayer fallback={asking} />
      {project && (
        <ProjectDropMenu
          request={request}
          projectName={project.name}
          onClose={() => setRequest(null)}
          onLibrary={(files) =>
            request?.library.onDrop([...files], {
              clientX: request.x,
              clientY: request.y,
              target: null,
            })
          }
          onProject={(files) => {
            // Split into sheets (intake): the project's sheets open, not the hidden source volume.
            const intake = !!projectSheetsIntake()
            void fileActions.addDrawings(files).then((ids) => {
              const first = ids?.[0]
              if (!first) return
              if (intake && openProjectSheets({ projectId: project.id })) return
              if (ids.length > 1) toast.info(`${ids.length} PDFs were added to ${project.name}.`)
              onOpen({ kind: 'pdf', id: first, setId: project.id })
            })
          }}
        />
      )}
    </>
  )
}

/**
 * The layout the shown app fills (`ShellLayout`): its left panel, the canvas column (toolbar row,
 * canvas area, status bar) and its right panel, in the classes `AppFrame` always drew. Hidden while
 * the shown app has drawn no layout (its chunk loading, the project overview). Its element is the
 * shown app's `layoutRef`.
 */
function ShellLayoutFrame({
  store,
  app,
  layout,
  inProject,
  split,
  onFocusDocument,
}: {
  store: ShellSlotsStore
  app: KeptAppKind | null
  layout: ShellLayout | undefined
  inProject: boolean
  split: ReturnType<typeof shownSplit>
  onFocusDocument?: (document: SplitDocument) => void
}) {
  const phone = usePhone()
  const main = useRef<HTMLElement | null>(null)
  const setMain = useCallback(
    (element: HTMLElement | null) => {
      main.current = element
      store.layout.current = element
    },
    [store],
  )
  const drawn = !!layout
  // The layout fills the window below the frame's top region (as `AppFrame` measured its own).
  // Measured against the page, not `offsetTop`: inside a project the workspace is positioned (the
  // rail's panel), so `offsetTop` would read 0 and push the status bar below the window.
  useLayoutEffect(() => {
    const element = main.current
    if (!element || !drawn) return
    const update = () =>
      element.style.setProperty(
        '--editor-top',
        `${Math.round(element.getBoundingClientRect().top + window.scrollY)}px`,
      )
    update()
    const observer = new ResizeObserver(update)
    if (store.chrome.current) observer.observe(store.chrome.current)
    window.addEventListener('resize', update)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [store, drawn])
  const capture = layout?.onPointerDownCapture
  useEffect(() => {
    const element = main.current
    if (!element || !capture) return
    element.addEventListener('pointerdown', capture, true)
    return () => element.removeEventListener('pointerdown', capture, true)
  }, [capture])
  return (
    <main
      ref={setMain}
      data-shell-layout={app ?? ''}
      className={`editor-layout ${layout && !layout.leftOpen ? 'tools-closed' : ''} ${layout && !layout.rightOpen ? 'properties-closed' : ''} ${inProject ? 'min-w-0 flex-1' : ''}`}
      style={drawn ? undefined : { display: 'none' }}
    >
      {/* In a split too: the focused app brings its left panel with the rest. */}
      <ShellSlotOutlet store={store} app={app} name="left" />
      <div className="scene-area">
        {/* The toolbar row and the status bar crossfade between apps; the canvas does not. */}
        <ShellSlotOutlet store={store} app={app} name="toolbar" crossfade />
        {split ? (
          <SplitTiles>
            {(['left', 'right'] as const).map((side) => {
              const document = split[side]
              const focused = split.focused === side
              return (
                <SplitTile
                  key={side}
                  side={side}
                  focused={focused}
                  // A press in the other tile focuses it (its app becomes the shown app).
                  onFocus={
                    focused || !onFocusDocument ? undefined : () => onFocusDocument(document)
                  }
                >
                  <ShellSlotOutlet store={store} app={appOfDocument(document.kind)} name="canvas" />
                </SplitTile>
              )
            })}
          </SplitTiles>
        ) : (
          <ShellSlotOutlet store={store} app={app} name="canvas" />
        )}
        {/* A phone shows it in the dock's View sheet (`ShellPhoneDock`). */}
        {!phone && <ShellSlotOutlet store={store} app={app} name="status" crossfade />}
      </div>
      <ShellSlotOutlet store={store} app={app} name="right" />
    </main>
  )
}

/**
 * The phone's dock from what the shown app lends. Drawn while its document is open, and while a
 * document is on its way (`expected`), so the canvas does not jump.
 */
function ShellPhoneDock({
  store,
  app,
  layout,
  expected,
}: {
  store: ShellSlotsStore
  app: KeptAppKind | null
  layout: ShellLayout | undefined
  expected: boolean
}) {
  const lent = useShownRibbon(store, app)
  const title = useShownSlotValue(store, app, 'title')
  const menus = useShownSlotValue(store, app, 'menus')
  const shellMenus = useShellMenus()
  const ribbon = useMemo(() => lent && withShellRibbon(lent, shellMenus), [lent, shellMenus])
  if (!app || !(title ? title.hasDocument : expected)) return null
  return (
    <PhoneDock
      ribbon={ribbon}
      layout={layout}
      status={<ShellSlotOutlet store={store} app={app} name="status" />}
      people={
        <>
          {title?.people}
          <AgentMenuButton />
        </>
      }
      captureFocus={menus?.captureFocus}
    />
  )
}

/**
 * A split's two tiles with the divider between them: dragged (or the arrow keys) to share the width
 * (`shellSplitRatio`, each tile at least `SPLIT_TILE_MIN_WIDTH`). The divider is the seam itself, so
 * the tiles stay one panel with one rule between them.
 */
function SplitTiles({ children }: { children: readonly ReactNode[] }) {
  const ratio = useSyncExternalStore(subscribeShellSplit, shellSplitRatio, shellSplitRatio)
  const container = useRef<HTMLDivElement | null>(null)
  const [resizing, setResizing] = useState(false)
  const moveTo = (clientX: number) => {
    const rect = container.current?.getBoundingClientRect()
    if (rect) setShellSplitRatio(splitRatioAt(clientX - rect.left, rect.width))
  }
  return (
    <div ref={container} className="flex min-h-0 flex-1" data-shell-split="">
      <div className="flex min-w-0" style={{ flex: `0 0 ${ratio * 100}%` }}>
        {children[0]}
      </div>
      <div className="relative z-[calc(var(--z-control-toolbar)_+_2)] w-0 shrink-0">
        <div
          role="separator"
          aria-label="Resize split"
          aria-orientation="vertical"
          aria-valuenow={Math.round(ratio * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
          tabIndex={0}
          data-resizing={resizing || undefined}
          data-shell-split-resize=""
          className={cn(
            'absolute inset-y-0 -left-[3px] w-[6px] touch-none cursor-col-resize',
            RESIZE_HANDLE_X,
          )}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
            event.preventDefault()
            const width = container.current?.getBoundingClientRect().width ?? 0
            const step = event.key === 'ArrowRight' ? SPLIT_KEY_STEP : -SPLIT_KEY_STEP
            setShellSplitRatio(splitRatioAt(ratio * width + step, width))
          }}
          onPointerDown={(event) => {
            event.preventDefault()
            event.currentTarget.setPointerCapture(event.pointerId)
            setResizing(true)
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) moveTo(event.clientX)
          }}
          onPointerUp={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId))
              event.currentTarget.releasePointerCapture(event.pointerId)
          }}
          onLostPointerCapture={() => setResizing(false)}
        />
      </div>
      <div className="flex min-w-0 flex-1">{children[1]}</div>
    </div>
  )
}

/** One arrow key's move of the split's divider, in CSS pixels. */
const SPLIT_KEY_STEP = 20

/**
 * A split's tile. Its canvas is the app's slot host, moved in by the outlet, so React events from it
 * never reach this element's handlers: the focusing listener is a native capture one. It focuses on
 * the pointer's release, so the press completes where it was aimed (a tab's close button) before the
 * focus swaps the left panel and toolbar and moves the tile. The focused tile's app draws the one
 * active ring (its active tile's); the other app's ring is off (`styles.css`).
 */
function SplitTile({
  side,
  focused,
  onFocus,
  children,
}: {
  side: 'left' | 'right'
  focused: boolean
  onFocus?: () => void
  children: ReactNode
}) {
  const tile = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    const element = tile.current
    if (!element || !onFocus) return
    element.addEventListener('pointerup', onFocus, true)
    return () => element.removeEventListener('pointerup', onFocus, true)
  }, [onFocus])
  return (
    <div
      ref={tile}
      data-shell-split-tile={side}
      data-focused={focused || undefined}
      className="relative flex min-w-0 flex-1 flex-col"
    >
      {children}
    </div>
  )
}

/** The project tab bar's app tabs: each app's name and mark. */
const APP_TABS = {
  pdf: { label: PROJECT_APP_LABELS.pdf, mark: <BrandMark kind="pdf" /> },
  design: { label: PROJECT_APP_LABELS.design, mark: <BrandMark kind="design" /> },
  estimator: { label: PROJECT_APP_LABELS.estimator, mark: <BrandMark kind="estimate" /> },
} as const

/** The background work card, its place the person's as the Agent's. */
function ShellBackgroundWork({ top }: { top: number }) {
  useAgentAvailability()
  return <BackgroundWorkCard top={top} personId={agentPersonId()} />
}

export function ShellFrame({
  shownApp,
  split = null,
  onFocusDocument,
  focus,
  library,
  onOpen,
  onLeave,
  onNewInProject,
  libraryActions,
  home = false,
  onSwitchApp,
  children,
}: ShellFrameProps) {
  const [store] = useState(createShellSlots)
  const phone = usePhone()
  const current = useCurrentSet()
  // The project: the route's (the overview, `/project/:pid/pdf/:id`), else on a plain route the
  // project of its document (`projectOf`: its home, else a referencing project it was opened from
  // or that is shown, unless left in this tab), read again when the library, the tab's current
  // project or the projects left change. A design on `/`, and a document that joined a project
  // while shown, are found so.
  const routeSetId = focus?.setId ?? null
  const focusedId = focus && focus.kind !== 'overview' && !routeSetId ? focus.id : null
  const [documentProject, setDocumentProject] = useState<{ id: string | null; of: string } | null>(
    null,
  )
  const [libraryChanged, setLibraryChanged] = useState(0)
  const left = useSyncExternalStore(
    subscribeProjectsLeft,
    projectsLeftSnapshot,
    projectsLeftSnapshot,
  )
  useEffect(() => library?.subscribe(() => setLibraryChanged((count) => count + 1)), [library])
  // PG15: the Agent panel opens a guide as the project sees it, in the dialog drawn below.
  useEffect(() => registerAgentProjectGuideOpener(openProjectGuide), [])
  useEffect(() => onNewInProject && lendNewInProject(onNewInProject), [onNewInProject])
  useEffect(() => {
    if (!library || !focusedId) return
    let live = true
    library.projectsContaining(focusedId).then(
      (projects) => {
        if (live)
          setDocumentProject({ id: redirectProjectOf(focusedId, projects, current), of: focusedId })
      },
      () => live && setDocumentProject({ id: null, of: focusedId }),
    )
    return () => {
      live = false
    }
  }, [library, focusedId, current, libraryChanged, left])
  // The project shown stays while the next document's project is looked up; it changes only when
  // the answer names another project or none, so a tab switch never drops it on the way.
  const shownSetId = useRef<string | null>(null)
  const setId = routeSetId
    ? routeSetId
    : !focusedId
      ? null
      : documentProject?.of === focusedId
        ? documentProject.id
        : shownSetId.current
  shownSetId.current = setId
  const { set, entries, gone } = useProjectData(library, setId)
  const shown = projectShown(set, focus)
  // The project shown, for the apps (`shown-project.ts`): what is outside it stays out of them.
  const shownProjectId = shown && set && setId ? setId : null
  // PF7, PF9: its source records handed to its bound folders, moved records followed.
  useKnownSourcesFeed(shownProjectId, set)
  useLayoutEffect(() => setShownProject(shownProjectId), [shownProjectId])
  const overview = useMemo(() => (set ? projectOverview(set, entries) : null), [set, entries])
  const names = useMemo(() => new Map(entries.map((entry) => [entry.id, entry.name])), [entries])
  // STB6: further Sheets tabs are named after their sheet in view, which the PDF app reports.
  const sheetsTabNames = useSyncExternalStore(subscribeSheetsTabNames, sheetsTabNamesSnapshot)
  const storedTabs = useSyncExternalStore(
    subscribeProjectTabs,
    () => projectTabs(setId),
    () => projectTabs(setId),
  )
  const tabs = useMemo(() => (set ? projectTabsIn(storedTabs, set) : storedTabs), [storedTabs, set])
  const focusedDocument = focus && focus.kind !== 'overview' ? focus : null
  // A document the PDF app closed in its tile tabs leaves every project's list. Until the focus
  // moves on (the app opens its next document's route) the closed one is not kept again.
  const closedTabs = useRef({ ids: new Set<string>(), focused: null as string | null })
  useEffect(
    () =>
      onDocumentTabsClosed((closed) => {
        for (const ref of closed) closedTabs.current.ids.add(ref.id)
        dropProjectTabs(closed)
      }),
    [],
  )
  // A member shown while the project is shown is kept, the last focused last: its app's tab names it.
  useEffect(() => {
    const closed = closedTabs.current
    if (focusedDocument?.id !== closed.focused) {
      closed.focused = focusedDocument?.id ?? null
      closed.ids.clear()
    }
    if (!setId || !shown || !focusedDocument || closed.ids.has(focusedDocument.id)) return
    // The PDF app's placeholder (`NO_PDF_DOCUMENT`) goes once the app shows a document again.
    const placeholder = tabs.some((tab) => tab.kind === 'pdf' && tab.id === NO_PDF_DOCUMENT)
    setProjectTabs(
      setId,
      withProjectTab(
        placeholder &&
          appOfDocument(focusedDocument.kind) === 'pdf' &&
          focusedDocument.id !== NO_PDF_DOCUMENT
          ? tabs.filter((tab) => tab.id !== NO_PDF_DOCUMENT)
          : tabs,
        focusedDocument,
      ),
    )
  }, [setId, shown, focusedDocument?.id, focusedDocument?.kind, tabs])
  const appTabs = useMemo(() => projectAppTabs(tabs), [tabs])
  const focusedApp = focusedDocument ? appOfDocument(focusedDocument.kind) : null
  // Closing an app's tab drops that app's project documents from the bar and goes to the next app's
  // tab, else the overview. The app keeps its own tabs (the PDF app's tile tabs decide what closes
  // in it); a split with the app ends, the focus going to its other tile.
  const closeAppTab = useCallback(
    (tab: Pick<ProjectAppTab, 'app'>) => {
      if (!setId) return
      if (tab.app === 'design')
        clearProjectDesignSessions({ members: set?.members, tabs, focus: focusedDocument })
      const landing = closingProjectApp(tabs, tab.app, focusedApp, split)
      // Not kept again while the route still shows it (until the focus moves on): the closed app's
      // documents, and its focused one.
      for (const ref of tabs)
        if (appOfDocument(ref.kind) === tab.app) closedTabs.current.ids.add(ref.id)
      if (focusedDocument && appOfDocument(focusedDocument.kind) === tab.app)
        closedTabs.current.ids.add(focusedDocument.id)
      setProjectTabs(setId, landing.tabs)
      if (landing.endSplit) setShellSplit(null)
      if (!landing.open) return
      onOpen(
        landing.open === 'overview'
          ? { kind: 'overview', setId }
          : { kind: landing.open.kind, id: landing.open.id, setId },
      )
    },
    [setId, set, tabs, focusedApp, focusedDocument, onOpen, split],
  )
  // Tile close (TC1, TC3): an app that closed what it was showing goes as its app tab's close does,
  // inside a project. A project route counts while its project is still being read: closing never
  // leaves a project.
  const closeAppTabRef = useRef(closeAppTab)
  closeAppTabRef.current = closeAppTab
  const inProjectRef = useRef(false)
  inProjectRef.current = !!setId && (shown || !!routeSetId)
  useEffect(
    () =>
      onCloseAppRequest((app) => {
        if (!inProjectRef.current) return false
        closeAppTabRef.current({ app })
        return true
      }),
    [],
  )
  const [section, setSection] = useState<ProjectRailPanelSection | null>(null)
  // IA23: the Agent panel docks where the rail's panels open; one of them at a time. Opening the
  // docked Agent closes Items, and opening Items closes the docked Agent (a floating one stays).
  useEffect(() => {
    let wasDocked = false
    return subscribeAgentPanel(() => {
      const panel = agentPanelState()
      const docked = panel.open && panel.placement === 'docked'
      if (docked && !wasDocked) setSection(null)
      wasDocked = docked
    })
  }, [])
  useEffect(() => {
    const panel = agentPanelState()
    if (section && panel.open && panel.placement === 'docked') closeAgentPanel()
  }, [section])
  useEffect(installDevAgentHost, [])

  // The frame's top region, measured by the apps (`AppFrame`) and by the overview below.
  const chromeRef = useRef<HTMLDivElement | null>(null)
  const [chromeHeight, setChromeHeight] = useState(40)
  const setChrome = useCallback(
    (element: HTMLDivElement | null) => {
      chromeRef.current = element
      store.chrome.current = element
    },
    [store],
  )
  useEffect(() => {
    const element = chromeRef.current
    if (!element) return
    const observer = new ResizeObserver(() => setChromeHeight(element.offsetHeight))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const layout = useShownSlotValue(store, shownApp, 'layout')
  // A split across apps: the focus moving to the other tile's app gives that app the panels the
  // previous one had (open and width), so the canvases do not move with the focus.
  // The tab's split itself (`shellSplit`), not the route's: while the focus moves the route names
  // the next document before the split is shown again. The last app shown, not none: between two
  // routes no app may be shown for a render.
  const previousShownApp = useRef(shownApp)
  useLayoutEffect(() => {
    if (!shownApp) return
    const from = previousShownApp.current
    previousShownApp.current = shownApp
    const tabSplit = shellSplit()
    if (!tabSplit || !from || from === shownApp) return
    const apps = [appOfDocument(tabSplit.left.kind), appOfDocument(tabSplit.right.kind)]
    if (!apps.includes(from) || !apps.includes(shownApp)) return
    const before = store.value(from, 'layout')
    const after = store.value(shownApp, 'layout')
    if (before && after) carrySplitPanels(before, after)
  }, [shownApp, store])
  // P13, one left panel, as changed by R5: a rail section's panel opens over the layout and covers
  // the shown app's own left panel instead of closing it.
  const appLeftOpen = !!layout?.leftOpen
  // The app opening its own panel (its toolbar's toggle) closes a project section.
  const wasLeftOpen = useRef(appLeftOpen)
  useEffect(() => {
    if (appLeftOpen && !wasLeftOpen.current) setSection(null)
    wasLeftOpen.current = appLeftOpen
  }, [appLeftOpen])
  const appPanel =
    shownApp && layout?.setLeftOpen
      ? {
          label: `${PROJECT_APP_LABELS[shownApp]} panel`,
          open: appLeftOpen && section === null,
          // An open section closes and the app's panel shows; else the app's panel toggles.
          onToggle: () => {
            if (section !== null) {
              setSection(null)
              layout.setLeftOpen?.(true)
            } else layout.setLeftOpen?.(!appLeftOpen)
          },
        }
      : undefined
  // P12: the project switcher in the app bar while the project is shown. All projects… and Open
  // project… are the Projects dialog.
  const [allProjectsOpen, setAllProjectsOpen] = useState(false)
  // The switcher's Design Library… on the project overview: the shell's library dialog.
  const [libraryOpen, setLibraryOpen] = useState(false)
  // Home's Drawings › Add › From library…: the dialog opens on its Add PDFs page.
  const [projectsPage, setProjectsPage] = useState<'add-pdf' | null>(null)
  // Project settings… and People and roles… (cloud projects only): the one settings dialog on that
  // page of its Project section, with the shown app's document section beside it.
  const openProjectSettings = useCallback(
    (page: ProjectSettingsPageId, projectId: string | null = null) =>
      store.settings.set({
        open: true,
        app: shownApp,
        section: 'project',
        projectPage: page,
        documentPage: null,
        projectId,
      }),
    [store, shownApp],
  )
  // An app asks for them for its document's home project (Edit in project settings, Add to team…),
  // also when it is not the project shown.
  useEffect(
    () =>
      onProjectDialogRequest((request) => {
        if (request.dialog === 'revision-links') {
          // LR4: the dialog is the PDF app's, on the project's Sheets tab.
          const opened = openProjectSheets({
            projectId: request.projectId,
            revisionLinks: { issueId: request.issueId ?? null },
          })
          if (opened) store.settings.set({ open: false })
          else toast.error('Check revision links cannot be opened here.')
          return
        }
        openProjectSettings(
          request.dialog === 'settings'
            ? 'general'
            : request.dialog === 'people'
              ? 'team'
              : request.dialog,
          request.projectId,
        )
      }),
    [openProjectSettings, store],
  )
  // An app's Show project (the Projects dialog in the design app and the Estimator): its document
  // in that project's route, also a project that only references it (R18).
  useEffect(() => onProjectOpenRequest((request) => onOpen(request)), [onOpen])
  const cloudProject = useCloudProject(setId)
  // The library's listing (shared with the project's, `useProjectData`): the switcher names the
  // recent projects outside a project too.
  const listing = useLibraryEntries(library)
  // WS13: the project button's and the Project menu's recent projects are the active workspace's
  // (Personal: personal cloud and local projects); the project shown keeps its name (`switcher`).
  const inActiveWorkspace = useInActiveWorkspace()
  const allProjects = useMemo(
    () =>
      listing.entries
        .filter(
          (entry) =>
            entry.kind === 'project' &&
            !entry.trashed &&
            !(entry as { archived?: true }).archived &&
            inActiveWorkspace(entry as WorkspaceEntry),
        )
        .map((entry) => ({ id: entry.id, name: entry.name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [listing.entries, inActiveWorkspace],
  )
  // The switcher's app `app` leaves the project, marked left for the tab, so the plain route the
  // focused document goes to does not redirect back into it: the focused document if that app shows
  // it, else the app's plain view.
  const leaveProject = useCallback(
    (app: KeptAppKind) => {
      if (!setId) return
      setShellSplit(null)
      setCurrentSet(null)
      markProjectLeft(setId)
      const document =
        focus && focus.kind !== 'overview' && appOfDocument(focus.kind) === app
          ? { kind: focus.kind, id: focus.id }
          : null
      onLeave?.(document, app)
    },
    [setId, focus, onLeave],
  )
  // Close project: the project is left for the regular apps, its documents closing with it (the PDF
  // app closes its tabs of a left project): the focused app's plain view, from the overview Home
  // where there is one.
  const homeAvailable = useHomeAvailable()
  const closeProject = useCallback(() => {
    if (!setId) return
    setShellSplit(null)
    setCurrentSet(null)
    markProjectLeft(setId)
    clearProjectDesignSessions({ members: set?.members, tabs, focus })
    // A desktop document window stays on Home, then empty for the next open (DW13).
    if ((!focusedApp || documentWindowsMode() === 'desktop') && homeAvailable) goHome()
    else onLeave?.(null, focusedApp ?? 'design')
  }, [setId, set, tabs, focus, homeAvailable, focusedApp, onLeave])
  // ── Workspace switches ──────────────────────────────────────
  const personalIds = usePersonalOrganizationIds()
  const entryById = useMemo(
    () => new Map(listing.entries.map((entry) => [entry.id, entry as WorkspaceEntry])),
    [listing.entries],
  )
  // Restores what was put aside (WS3): the project's tabs, split and rail section, then its route
  // (the overview or the member in its project) or the plain document's route.
  const restorePutAside = useCallback(
    (shell: PutAsideShell) => {
      const target = landingTargetOf(shell)
      if (!target) return
      if (target.kind !== 'document') {
        clearProjectLeft(target.setId)
        if (shell.tabs.length) setProjectTabs(target.setId, shell.tabs)
        setSection(shell.section as ProjectRailPanelSection | null)
      }
      setShellSplitRatio(shell.splitRatio)
      setShellSplit(shell.split)
      if (target.kind === 'document')
        onLeave?.(target.document, appOfDocument(target.document.kind))
      else onOpen(target)
    },
    [onOpen, onLeave],
  )
  // The listener reads the frame as it is when the switch happens.
  const switchState = useRef({
    setId,
    current,
    focus,
    tabs,
    section,
    focusedApp,
    entryById,
    personalIds,
    onLeave,
    restorePutAside,
  })
  switchState.current = {
    setId,
    current,
    focus,
    tabs,
    section,
    focusedApp,
    entryById,
    personalIds,
    onLeave,
    restorePutAside,
  }
  // WS1, WS3, WS4, WS12: on a switch the project shown (or the plain document) of the workspace
  // left is put aside for it, cleared as Close project clears it but not marked left, so opening it
  // again brings it back; then the window lands where the switch says. An entry whose workspace is
  // not known yet stays (nothing put aside on a guess). A moved project (WS15) puts nothing aside.
  useEffect(
    () =>
      onWorkspaceSwitch((change) => {
        const state = switchState.current
        // Signed out or a workspace lost, by the personal organizations last known (WS7, WS16).
        const workspaceOf = switchWorkspaceResolver(
          [...state.entryById.values()],
          state.personalIds,
          change,
        )
        const stays = (id: string) => {
          const workspace = workspaceOf(id)
          return workspace === null || workspace === change.to
        }
        if (putsAside(change)) {
          const aside = shellToPutAside(
            {
              projectId: state.setId,
              focus: state.focus,
              tabs: state.setId ? projectTabs(state.setId) : [],
              split: shellSplit(),
              splitRatio: shellSplitRatio(),
              section: state.section,
            },
            stays,
          )
          // Every switch that puts aside overwrites the memory of the workspace left: nothing put
          // aside (Home, a route that stays) forgets an older one, so Back lands where the person
          // was (its Home), not on a route left earlier.
          rememberPutAside(change.from, aside)
          if (aside) {
            setShellSplit(null)
            if (aside.focus.setId) setSection(null)
          }
          // The tab's current project, also one a plain document set quietly.
          const currentId = currentSet()
          if (currentId && (currentId === aside?.focus.setId || !stays(currentId)))
            setCurrentSet(null)
        }
        if (change.land === 'stay') return
        const back = change.land === 'restore' ? takePutAside(change.to) : null
        if (back) state.restorePutAside(back)
        else if (homeAvailableNow()) goHome()
        else {
          // No Home (a target without the other apps): the app's plain view, as Close project;
          // a project put aside is marked left so that view's document does not bring it back
          // (opening it again clears the mark).
          if (state.setId && !stays(state.setId)) markProjectLeft(state.setId)
          state.onLeave?.(null, state.focusedApp ?? 'design')
        }
      }),
    [],
  )
  // WS7, WS16: what was put aside for workspaces that are no longer the person's is forgotten.
  useEffect(
    () =>
      onWorkspacesGone((gone) => {
        forgetPutAsideWhere((workspace) => isGoneWorkspace(gone, workspace))
      }),
    [],
  )
  // WS3 after WS4: a project put aside, opened again in its workspace (Home, the switcher) rather
  // than by Back, gets its split and rail section back.
  useEffect(() => {
    if (!shown || !setId) return
    const back = takePutAsideProject(activeWorkspace(), setId)
    if (!back) return
    if (back.split && !shellSplit()) {
      setShellSplitRatio(back.splitRatio)
      setShellSplit(back.split)
    }
    if (back.section) setSection(back.section as ProjectRailPanelSection)
  }, [shown, setId])
  // WS15: the project shown moved to another workspace (Move to workspace…, Move to another
  // workspace…): it stays open and the window's workspace follows it, a switch that puts nothing
  // aside (`putsAside`) and goes nowhere.
  const shownEntry = shown && setId ? entryById.get(setId) : undefined
  const shownWorkspace = shownEntry ? workspaceOfEntry(shownEntry, personalIds) : null
  const followedProject = useRef<{ projectId: string; workspace: string } | null>(null)
  useEffect(() => {
    const before = followedProject.current
    const now = setId && shownWorkspace ? { projectId: setId, workspace: shownWorkspace } : null
    followedProject.current = now
    const to = movedWorkspace(before, now, activeWorkspace())
    if (to) void switchWorkspace(to, { land: 'stay', reason: 'moved' })
  }, [setId, shownWorkspace])
  // The workspace tile's apps inside a project (reversing `PRM-2`'s leave): the app shows in the
  // project, at its app tab's document (the split's other tile when it is that app's), else where
  // it starts in the project (`projectAppStart`), else its New dialog there.
  const switchProjectApp = useCallback(
    (app: KeptAppKind) => {
      if (!setId || !set) return
      setSection(null)
      if (focusedApp === app) return
      if (split && appOfDocument(split.other.kind) === app) {
        onOpen({ kind: split.other.kind, id: split.other.id, setId })
        return
      }
      const start = projectAppStart(set, tabs, app)
      if (start.kind === 'document') onOpen({ ...start.document, setId })
      else if (start.kind === 'sheets') {
        if (!openProjectSheets({ projectId: setId }))
          toast.error('Project sheets cannot be opened here.')
      } else if (onNewInProject) onNewInProject(setId, app === 'estimator' ? 'estimate' : app)
      else onOpen({ kind: 'overview', setId })
    },
    [setId, set, focusedApp, split, tabs, onOpen, onNewInProject],
  )
  // The route's project moved to Trash or deleted (here or in another tab): nothing of it is left to
  // show, so the route leaves it as the switcher would, a member for its plain route and the
  // overview for the start (`/`), and the project is forgotten (the tab's current one, Recent).
  const goneSetId = gone && routeSetId === setId ? routeSetId : null
  useEffect(() => {
    if (!goneSetId) return
    setShellSplit(null)
    forgetSet(goneSetId)
    const document = focus && focus.kind !== 'overview' ? { kind: focus.kind, id: focus.id } : null
    onLeave?.(document, document ? appOfDocument(document.kind) : 'design')
    // Once per project gone: the focus is the route's at that moment.
  }, [goneSetId])
  // P12: the app bar's switcher lists the projects above the apps, in a project and outside one.
  const switcher = useMemo((): ProjectSwitcherValue | null => {
    if (!library) return null
    const inProject = shown && !!set && !!setId
    const byId = new Map(allProjects.map((entry) => [entry.id, entry.name]))
    return {
      current: inProject ? { id: setId, name: set.name } : null,
      recent: recentSets().flatMap((id) => {
        const name = inProject && id === setId ? set.name : byId.get(id)
        return name ? [{ id, name }] : []
      }),
      onAllProjects: () => setAllProjectsOpen(true),
      onOpenProject: (id) => onOpen({ kind: 'overview', setId: id }),
      onProjectSettings: (id) => openProjectSettings('general', id),
      ...(inProject && {
        onSwitchApp: switchProjectApp,
        onOverview: () => onOpen({ kind: 'overview', setId }),
        onLeave: leaveProject,
        onClose: closeProject,
        onSettings: () => openProjectSettings('general'),
        ...(cloudProject && { onPeople: () => openProjectSettings('team') }),
      }),
    }
  }, [
    library,
    shown,
    set,
    setId,
    allProjects,
    onOpen,
    switchProjectApp,
    leaveProject,
    closeProject,
    cloudProject,
    openProjectSettings,
  ])
  // P14: the shell's menu items around the focused app's own menus while the project is shown.
  const shellMenus = useMemo((): ShellMenuCommand[] | null => {
    if (!switcher?.current || !setId) return null
    const items: ShellMenuCommand[] = [
      {
        id: 'shell.file.open-project',
        label: 'Open project…',
        menu: 'File',
        run: switcher.onAllProjects,
      },
      {
        id: 'shell.project.overview',
        label: 'Project overview',
        menu: 'Project',
        run: () => onOpen({ kind: 'overview', setId }),
        checked: focus?.kind === 'overview',
      },
      ...switcher.recent.map(
        (project, index): ShellMenuCommand => ({
          id: `shell.project.recent.${project.id}`,
          label: project.name,
          menu: 'Project',
          run: () => project.id !== setId && switcher.onOpenProject(project.id),
          checked: project.id === setId,
          separator: index === 0,
        }),
      ),
      {
        id: 'shell.project.all',
        label: 'All projects…',
        menu: 'Project',
        run: switcher.onAllProjects,
        separator: true,
      },
      ...(switcher.onSettings
        ? [
            {
              id: 'shell.project.settings',
              label: 'Project settings…',
              menu: 'Project' as const,
              run: switcher.onSettings,
            },
          ]
        : []),
      ...(switcher.onPeople
        ? [
            {
              id: 'shell.project.people',
              label: 'People and roles…',
              menu: 'Project' as const,
              run: switcher.onPeople,
            },
          ]
        : []),
      ...(switcher.onClose
        ? [
            {
              id: 'shell.project.close',
              label: 'Close project',
              menu: 'Project' as const,
              run: switcher.onClose,
              separator: true,
            },
          ]
        : []),
      // The project tab bar's app tabs.
      ...appTabs.map(
        (tab, index): ShellMenuCommand => ({
          id: `shell.window.tab.${tab.app}`,
          label: appTabLabel(PROJECT_APP_LABELS[tab.app], tab.document.id, names, set?.name),
          menu: 'Window',
          run: () => onOpen({ ...tab.document, setId }),
          checked: focusedApp === tab.app,
          separator: index === 0,
        }),
      ),
      {
        id: 'shell.window.end-split',
        label: 'End split',
        menu: 'Window',
        run: () => setShellSplit(null),
        disabled: !split,
        separator: true,
      },
    ]
    return items
  }, [switcher, setId, focus, onOpen, appTabs, names, sheetsTabNames, focusedApp, split, set?.name])
  const overviewShown = shown && focus?.kind === 'overview' && !!set && !!overview
  // The overview's own File, Edit and Help, Go to and the project's name in the app bar.
  const overviewBar = useProjectOverviewBar({
    active: overviewShown && !shownApp,
    setId,
    set,
    overview,
    onOpen,
    onLibrary: library && libraryActions ? () => setLibraryOpen(true) : undefined,
    onNew:
      onNewInProject && setId ? (kind: NewInProjectKind) => onNewInProject(setId, kind) : undefined,
    onSettings: () => openProjectSettings('general'),
  })
  // The Agent panel's project (its conversation list, IA20) and document chip (IA10).
  // The PDF app showing no document (`NO_PDF_DOCUMENT`) names none to the agent or the dialogs.
  const namedDocument = focusedDocument?.id === NO_PDF_DOCUMENT ? null : focusedDocument
  const agentDocumentName = namedDocument
    ? (documentName(namedDocument.id, names, set?.name) ??
      listing.entries.find((entry) => entry.id === namedDocument.id)?.name ??
      null)
    : null
  useEffect(
    () =>
      setAgentWorkspace({
        projectId: shown && set && setId ? setId : null,
        ...(shown && set && { projectName: set.name }),
        document: namedDocument
          ? {
              id: namedDocument.id,
              kind: namedDocument.kind,
              name: agentDocumentName ?? 'Untitled',
            }
          : null,
      }),
    [shown, set, setId, namedDocument?.id, namedDocument?.kind, agentDocumentName],
  )
  // IA10: the ambient context the transport sends with each message, the project's documents
  // (for "@" and their agent addresses) and its members.
  useEffect(() => installAgentContextSource(), [])
  const projectTeam = useProjectTeam(
    shown && set && setId ? setId : null,
    shown && setId ? set?.team : undefined,
  )
  useEffect(() => {
    const cloudIds = new Map(
      listing.entries.map((entry) => [
        entry.id,
        (entry as { cloud?: { documentId?: string } }).cloud?.documentId ?? null,
      ]),
    )
    const rows =
      shown && overview
        ? [
            ...overview.drawings.flatMap((group) => group.rows),
            ...overview.models,
            ...overview.estimates,
            ...overview.boards,
          ]
        : []
    setAgentProjectContext(
      rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        name: row.name,
        cloudId: cloudIds.get(row.id) ?? null,
      })),
      projectTeam,
    )
  }, [shown, overview, listing.entries, projectTeam])
  // Docked beside the rail in a project, at the layout's left edge outside one.
  const workspaceRef = useRef<HTMLDivElement | null>(null)
  const inProjectWorkspace = shown && !!set && !!overview && !!setId
  const agentAnchor = useCallback(
    () => (inProjectWorkspace ? workspaceRef.current : store.layout.current),
    [inProjectWorkspace, store],
  )
  // The rail's Files section's ⋯ menu: Manage project… (the Projects dialog, shown on this
  // project), Project settings… and People and roles… (the one settings dialog). The switcher's
  // apps leave the project.
  const filesActions = useMemo(
    () => ({
      onManage: () => setAllProjectsOpen(true),
      onSettings: () => openProjectSettings('general'),
      ...(cloudProject && { onPeople: () => openProjectSettings('team') }),
      ...(onNewInProject &&
        setId && { onNew: (kind: NewInProjectKind) => onNewInProject(setId, kind) }),
    }),
    [openProjectSettings, cloudProject, onNewInProject, setId],
  )
  // Home and a project's overview have no app keymap: the shell takes the window keys (DW9, DW13).
  useDocumentWindowKeys(!shownApp)
  return (
    <ProjectSwitcherProvider value={switcher}>
      <ShellMenusProvider value={shellMenus}>
        <ShellSlotsProvider value={store}>
          <div ref={setChrome} data-shell-chrome="">
            {/*
             * R3a, R17: the ribbon row across the window's width, in place of the app bar; the
             *                 project's tab bar and rail sit under it (the brief's RB-1c notes).
             */}
            <ShellRibbonRow
              store={store}
              app={shownApp}
              overview={focus?.kind === 'overview'}
              home={home}
              onSwitchApp={onSwitchApp}
              onLibrary={library && libraryActions ? () => setLibraryOpen(true) : undefined}
              overviewBar={overviewBar}
            />
            {overviewBar?.palette}
            <ShellSlotOutlet store={store} app={shownApp} name="notices" />
            <CloudPlanNotices />
            {shown && set && setId && (
              <ProjectTabBar
                setId={setId}
                name={set.name}
                tabs={appTabs}
                apps={APP_TABS}
                names={names}
                focusedApp={focusedApp}
                onOpen={onOpen}
                onClose={closeAppTab}
                // A split across apps, the app tab's document beside the focused one.
                canShowBeside={(tab) =>
                  !!focusedApp &&
                  tab.app !== focusedApp &&
                  (!split || appOfDocument(split.other.kind) !== tab.app)
                }
                onShowBeside={(tab) =>
                  focusedDocument && setShellSplit(splitBeside(focusedDocument, tab.document))
                }
                besideApp={split ? appOfDocument(split.other.kind) : null}
                onEndSplit={() => setShellSplit(null)}
                onCloseProject={closeProject}
              />
            )}
          </div>
          {/* The rail's section panel is positioned against this element (R5). */}
          <div
            ref={workspaceRef}
            className={shown ? 'relative flex bg-muted' : 'contents'}
            data-project-workspace={shown && setId ? setId : undefined}
          >
            {shown && set && overview && setId && (
              <ProjectRail
                setId={setId}
                set={set}
                entries={entries}
                overview={overview}
                overviewShown={focus?.kind === 'overview'}
                section={section}
                onSection={setSection}
                appPanel={appPanel}
                focused={
                  focusedDocument ? { kind: focusedDocument.kind, id: focusedDocument.id } : null
                }
                onOpen={onOpen}
                // The Files section's ⋯ menu, the shell's own entries.
                files={filesActions}
              />
            )}
            <ShellLayoutFrame
              store={store}
              app={shownApp}
              layout={layout}
              inProject={shown}
              split={split}
              onFocusDocument={onFocusDocument}
            />
            {phone && (
              <ShellPhoneDock
                store={store}
                app={shownApp}
                layout={layout}
                expected={!!focusedDocument}
              />
            )}
            <div
              className={shown && !layout ? 'min-w-0 flex-1' : 'contents'}
              style={
                overviewShown
                  ? { height: `calc(var(--shell-height) - ${chromeHeight}px)` }
                  : undefined
              }
            >
              {overviewShown && setId && (
                <ProjectOverviewPage
                  setId={setId}
                  name={set.name}
                  overview={overview}
                  onOpen={onOpen}
                  onAddFromLibrary={() => {
                    setProjectsPage('add-pdf')
                    setAllProjectsOpen(true)
                  }}
                  onNew={filesActions.onNew}
                />
              )}
              {focus?.kind === 'overview' && !set && (
                <p role="status" className="p-4 text-muted-foreground">
                  Opening the project…
                </p>
              )}
              {children}
            </div>
          </div>
          <ShellFileDrop
            store={store}
            app={shownApp}
            project={shown && set && setId ? { id: setId, name: set.name } : null}
            onOpen={onOpen}
          />
          <ShellBackgroundWork top={chromeHeight} />
          <AgentPanelHost
            anchor={agentAnchor}
            inset={inProjectWorkspace ? PROJECT_RAIL_STRIP_WIDTH : 0}
          />
          <BackgroundWorkToaster />
        </ShellSlotsProvider>
        {library && (
          <ShellProjectsDialog
            open={allProjectsOpen}
            onOpenChange={(open) => {
              setAllProjectsOpen(open)
              if (!open) setProjectsPage(null)
            }}
            initialPage={projectsPage}
            shownSetId={setId}
            // A project's Sheets tab is the project's own view, never a document to add; the shell
            // holds no sheet store, so it reads the tab's id.
            document={
              namedDocument && !projectOfSheetsTab(namedDocument.id)
                ? {
                    id: namedDocument.id,
                    kind: namedDocument.kind,
                    name: names.get(namedDocument.id) ?? 'Untitled',
                  }
                : null
            }
            onOpenProject={(id) => onOpen({ kind: 'overview', setId: id })}
            onOpenDocument={onOpen}
          />
        )}
        {library && libraryActions && (
          <LibraryDialog
            open={libraryOpen}
            onOpenChange={setLibraryOpen}
            onOpen={async (kind, id) => libraryActions.onOpen(kind, id)}
            onNew={(kind) => {
              setLibraryOpen(false)
              libraryActions.onNew(kind)
            }}
            onNewDesign={libraryActions.onNewDesign}
            onNewPdf={() => {
              setLibraryOpen(false)
              libraryActions.onNewPdf()
            }}
          />
        )}
        <ShellSettingsDialog
          store={store}
          projectId={shown ? setId : null}
          shownApp={shownApp}
          onOpenCostBook={
            libraryActions ? (id) => void libraryActions.onOpen('cost-book', id) : undefined
          }
        />
        <CompanyDirectoryDialogHost />
        {/* PG14: a guide as the project sees it (Home's Takeoff guides, Guide adjustments). */}
        <ProjectGuideDialogHost />
        {/* WB71, WB81: Set up's picker, from the overview, the Summary or a first takeoff action. */}
        <TakeoffSetUpHost />
        {/* The intake dialog (drawings or specs, the issue) of PDFs added as sheets. */}
        <IntakeDialogHost />
      </ShellMenusProvider>
    </ProjectSwitcherProvider>
  )
}
