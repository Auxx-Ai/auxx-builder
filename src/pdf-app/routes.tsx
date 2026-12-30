/**
 * The routes of Auxx PDF as its own app: `/`, the start page, `/pdf/$id` and `/board/$id`,
 * `/project/$pid`, a project's overview, and `/project/$pid/{pdf,board}/$id`, a member in its
 * project, with the addresses of `src/shell/project-routes.ts`. The PDF app is one instance kept
 * mounted behind every route (`AppSlot`), so leaving it for the start page or a project keeps its
 * tabs. The full app's routes (`src/app/app-routes.tsx`) add the other apps, workspaces and the
 * cloud; none of that is here. Navigation is by `href`: the router types belong to the full app's
 * `Register`.
 */
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  redirect,
  RouterProvider,
  useNavigate,
  useRouter,
  useRouterState,
} from '@tanstack/react-router'
import {
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { isSheetFileDocumentId } from '../persistence/sheet-file-ref'
import type { Platform } from '../platform/platform'
import { usePlatform } from '../platform/platform-context'
import { useAppShown, useAppShownRef } from '../shell/app-visibility'
import {
  handOffNewPdf,
  handOffPageToPdf,
  handOffSetToPdf,
  handOffToPdf,
  onPdfHandoff,
  takeMarkupsHandoff,
  takeNewPdfHandoff,
  takePageHandoff,
  takePdfHandoff,
  takeSetHandoff,
} from '../shell/document-handoff'
import { setCurrentSet } from '../shell/document-set'
import { requestCloseApp } from '../shell/document-tabs-closed'
import { installDocumentWindows, routeProjectInWindow } from '../shell/document-windows'
import { firstRunStore } from '../shell/first-run'
import { goHome, registerHomeNavigator, resumeDocument, startRedirect } from '../shell/home'
import { registerKeyTableLoader } from '../shell/keyboard/tables'
import {
  clearProjectLeft,
  decodeProjectTabs,
  encodeProjectTabs,
  projectFocusOf,
  projectOverviewRouteOf,
  projectRouteOf,
  projectRouteSearch,
  projectTabsQuery,
  projectTakeoffParam,
  redirectProjectOf,
  setProjectTakeoffParam,
} from '../shell/project-routes'
import {
  openProjectSheets,
  projectOfSheetsTab,
  projectSheetsRouteOf,
  registerProjectSheetsNavigator,
} from '../shell/project-sheets-route'
import { shownProject } from '../shell/shown-project'
import { AppSkeleton } from '../shell/ui/app-skeleton'
import { AppSlot } from '../shell/ui/app-slot'
import { type ProjectOpenTarget, ShellFrame } from '../shell/ui/shell-frame'
import { toast } from '../ui/components/sonner'
import { askNewInProject } from '../ui/project-home/new-in-project'
import { ProjectLocalCopyProvider } from '../ui/project-local-copy-action'
import { ProjectMoveProvider } from '../ui/project-move-dialog'
import { cachedProject } from '../ui/project-shell'
import {
  NO_PDF_DOCUMENT,
  projectTabs,
  setProjectTabs,
  subscribeProjectTabs,
} from '../ui/project-workspace'
import { rememberedRecentRefs } from '../ui/recent-documents'
import { sheetFileTargetIn } from '../ui/sheet-file-target'
import { AboutHost } from './about-host'
import { AgentTools } from './agent-tools'
import { NewVersionNotice } from './new-version-notice'
import { PdfLends } from './pdf-lends'
import { StartPage } from './start-page'

export const loadPdfApp = () => import('../pdf/index')
const PdfApp = lazy(loadPdfApp)

const NEW_PDF_ROUTE = `/pdf/${NO_PDF_DOCUMENT}`
/** The library lists no designs here; one an older file brings along cannot be shown. */
const refuseDesign = () => {
  toast.info('Auxx PDF opens PDFs and projects. This file holds a building design.')
}

type MemberKind = 'pdf' | 'board'

/** The address of a PDF or board from project `pid`'s route: inside it when it is a member. */
export function documentHref(pid: string | null, kind: MemberKind, id: string): string {
  const sheetsOf = kind === 'pdf' ? projectOfSheetsTab(id) : null
  if (sheetsOf) return projectRouteOf('pdf', id, sheetsOf)
  if (kind === 'pdf' && pid && isSheetFileDocumentId(id)) return projectSheetsRouteOf(pid)
  const member = !!pid && !!cachedProject(pid)?.members.some((entry) => entry.documentId === id)
  return projectRouteOf(kind, id, member ? pid : null)
}

/** The leaf route's id, `id` and `pid` parameters, as one string (a stable selection). */
function useLeafRoute(): readonly [route: string, id: string, pid: string] {
  const leaf = useRouterState({
    select: (state) => {
      const match = state.matches[state.matches.length - 1]
      const params = match?.params as { id?: string; pid?: string } | undefined
      return `${match?.routeId ?? ''}\u0000${params?.id ?? ''}\u0000${params?.pid ?? ''}`
    },
  })
  return useMemo(() => leaf.split('\u0000') as [string, string, string], [leaf])
}

function PdfRoute({ id, board, pid }: { id: string; board: boolean; pid: string | null }) {
  const go = useNavigate()
  const shownRef = useAppShownRef()
  const shown = useAppShown()
  // A hidden app that follows its open document never takes the window from the page shown.
  const navigate = useCallback(
    (href: string, replace = false) => {
      if (shownRef.current) void go({ href, replace })
    },
    [go, shownRef],
  )
  const [initialFiles, setInitialFiles] = useState(takePdfHandoff)
  const [setRequest, setSetRequest] = useState(takeSetHandoff)
  const [newPdfRequest, setNewPdfRequest] = useState(takeNewPdfHandoff)
  const [markupsRequest, setMarkupsRequest] = useState(takeMarkupsHandoff)
  const [pageRequest, setPageRequest] = useState(takePageHandoff)
  useEffect(
    () =>
      onPdfHandoff(() => {
        const files = takePdfHandoff()
        if (files.length) setInitialFiles(files)
        const set = takeSetHandoff()
        if (set) setSetRequest(set)
        const newPdf = takeNewPdfHandoff()
        if (newPdf) setNewPdfRequest(newPdf)
        const markups = takeMarkupsHandoff()
        if (markups) setMarkupsRequest(markups)
        const page = takePageHandoff()
        if (page) setPageRequest(page)
      }),
    [],
  )
  // Shown again on `/pdf/new`, the route goes back to the tab the app still has active.
  const lastActive = useRef<string | null>(null)
  // The address of a closed document stays the route's while the page changes: not opened again.
  const [closed, setClosed] = useState<string | null>(null)
  useEffect(() => {
    if (!shown) return
    setClosed(null)
    if (id === NO_PDF_DOCUMENT && lastActive.current)
      navigate(documentHref(pid, 'pdf', lastActive.current), true)
  }, [shown])
  const open = id === NO_PDF_DOCUMENT || id === closed ? undefined : id
  return (
    <Suspense fallback={<AppSkeleton app="pdf" />}>
      <PdfApp
        documentId={board ? undefined : open}
        boardId={board ? open : undefined}
        initialFiles={initialFiles}
        setRequest={setRequest}
        newPdfRequest={newPdfRequest}
        markupsRequest={markupsRequest}
        pageRequest={pageRequest}
        onActiveBoardChange={(active) => {
          if (active !== id || !board) navigate(documentHref(pid, 'board', active), true)
        }}
        onActiveDocumentChange={(active, options) => {
          lastActive.current = active
          if (options?.follow === false) return
          if (active && (active !== id || board)) navigate(documentHref(pid, 'pdf', active), true)
        }}
        onOpenProjectOverview={(project) => navigate(projectOverviewRouteOf(project))}
        onAllClosed={() => {
          // Inside a project the shell goes on to the project's next place, else the empty app.
          if (requestCloseApp('pdf')) setClosed(id)
          else if (id !== NO_PDF_DOCUMENT || board) navigate(NEW_PDF_ROUTE, true)
        }}
        onCloseRefused={(documentId) => {
          setClosed(null)
          void go({ href: documentHref(pid, 'pdf', documentId) })
        }}
        onRouteTabClosed={() => {
          const project = pid ?? shownProject()
          navigate(project ? projectRouteOf('pdf', NO_PDF_DOCUMENT, project) : NEW_PDF_ROUTE, true)
        }}
        // The library opens with this set (`pdf-notices.tsx`); it lists no designs.
        onOpenDesign={refuseDesign}
        onOpenDesignBackup={refuseDesign}
      />
    </Suspense>
  )
}

/** The PDF app, mounted at its first route and kept behind the others. */
function KeptPdfApp() {
  const [route, id, pid] = useLeafRoute()
  const shown = /\/(pdf|board)\/\$id$/.test(route)
  const last = useRef<{ id: string; board: boolean; pid: string | null } | null>(null)
  if (shown) last.current = { id, board: route.includes('/board/'), pid: pid || null }
  if (!last.current) return null
  return (
    <AppSlot kind="pdf" shown={shown}>
      <PdfRoute {...last.current} />
    </AppSlot>
  )
}

function RootShell({ children }: { children: ReactNode }) {
  const platform = usePlatform()
  const { library } = platform
  const go = useNavigate()
  const navigate = useCallback((href: string) => void go({ href }), [go])
  const [route, id, pid] = useLeafRoute()
  const focus = useMemo(
    () => projectFocusOf(route, { id: id || undefined, pid: pid || undefined }, null),
    [route, id, pid],
  )
  const onOpen = useCallback(
    (target: ProjectOpenTarget) => {
      if (target.kind === 'overview') return navigate(projectOverviewRouteOf(target.setId))
      if (target.kind === 'set')
        return void openProjectSet(platform, target.setId, target.section).then(navigate)
      if (target.kind !== 'pdf' && target.kind !== 'board') return refuseDesign()
      if (target.kind === 'pdf' && isSheetFileDocumentId(target.id)) {
        const { setId, id: documentId, pageId, sheetId } = target
        const sheets = cachedProject(setId)?.sheets
        const sheet = sheetFileTargetIn(setId, sheets, { documentId, pageId, sheetId })
        if (!openProjectSheets(sheet ?? { projectId: setId })) navigate(projectSheetsRouteOf(setId))
        return
      }
      if (target.kind === 'pdf' && target.pageId)
        handOffPageToPdf({
          ...(target.sheetId ? { sheetId: target.sheetId } : {}),
          documentId: target.id,
          pageId: target.pageId,
        })
      navigate(projectRouteOf(target.kind, target.id, target.setId))
    },
    [navigate, platform],
  )
  useEffect(() => registerProjectSheetsNavigator(navigate), [navigate])
  useEffect(() => registerHomeNavigator(() => navigate('/')), [navigate])
  return (
    <ShellFrame
      home={route === '/'}
      onSwitchApp={() => navigate(NEW_PDF_ROUTE)}
      shownApp={/\/(pdf|board)\/\$id$/.test(route) ? 'pdf' : null}
      focus={focus}
      library={library}
      onOpen={onOpen}
      onNewInProject={(setId, kind) => {
        if (kind !== 'pdf') return
        askNewInProject(
          setId,
          kind,
          (made) => void go({ href: projectRouteOf('pdf', made, setId), replace: true }),
        )
        handOffNewPdf()
        navigate(NEW_PDF_ROUTE)
      }}
      onLeave={(document) =>
        navigate(
          document && (document.kind === 'pdf' || document.kind === 'board')
            ? projectRouteOf(document.kind, document.id, null)
            : NEW_PDF_ROUTE,
        )
      }
    >
      {children}
    </ShellFrame>
  )
}

/** Hands project `setId` to the PDF app's Set panel; the address that shows it. */
async function openProjectSet(
  platform: Platform,
  setId: string,
  section?: 'checklist' | 'findings',
): Promise<string> {
  let member: string | undefined
  let sheets = false
  try {
    const [set, entries] = await Promise.all([
      platform.library.readProject(setId),
      platform.library.listLibrary(),
    ])
    const pdfs = new Set(
      entries.filter((entry) => entry.kind === 'pdf' && !entry.trashed).map((entry) => entry.id),
    )
    member = set.members.find((item) => pdfs.has(item.documentId))?.documentId
    sheets = !!set.sheets?.length
  } catch {
    /* a project gone or unreadable: the PDF app's Set panel says so */
  }
  setCurrentSet(setId)
  handOffSetToPdf(setId, section)
  if (sheets) return projectSheetsRouteOf(setId)
  return member ? projectRouteOf('pdf', member, setId) : NEW_PDF_ROUTE
}

/** The project's open tabs, kept in its address so a reload has them (project routes). */
function ProjectTabsInAddress() {
  const router = useRouter()
  const [, , pid] = useLeafRoute()
  const read = useCallback(() => projectTabs(pid || null), [pid])
  const tabs = useSyncExternalStore(subscribeProjectTabs, read, read)
  const settled = useRouterState({ select: (state) => state.status === 'idle' })
  useEffect(() => {
    if (!pid || !settled) return
    const { pathname, hash, search } = router.state.location
    if (encodeProjectTabs(tabs) === ((search as { tabs?: string }).tabs ?? '')) return
    void router.navigate({
      href: `${pathname}${projectTabsQuery(tabs, pid)}${hash ? `#${hash}` : ''}`,
      replace: true,
      state: true,
      resetScroll: false,
    })
  }, [router, pid, settled, tabs])
  return null
}

/** Documents opened from files: Open file, recent files, a double-click, a drop. */
function DocumentOpenRouting() {
  const go = useNavigate()
  const { documentFiles } = usePlatform()
  useEffect(
    () =>
      documentFiles?.onOpen((target) => {
        if (target.kind === 'pdf-files') {
          handOffToPdf(target.files)
          void go({ href: NEW_PDF_ROUTE })
        } else if (target.kind === 'project') void go({ href: projectOverviewRouteOf(target.id) })
        else if (target.kind === 'pdf' || target.kind === 'board')
          void go({ href: projectRouteOf(target.kind, target.id, null) })
      }),
    [documentFiles, go],
  )
  return null
}

function ProjectLocationProviders({ children }: { children: ReactNode }) {
  const go = useNavigate()
  const openProject = useCallback(
    (id: string) => void go({ href: projectOverviewRouteOf(id) }),
    [go],
  )
  return (
    <ProjectLocalCopyProvider onOpenProject={openProject}>
      <ProjectMoveProvider>{children}</ProjectMoveProvider>
    </ProjectLocalCopyProvider>
  )
}

interface RouteOptions {
  context: { platform: Platform }
  params: Record<string, string>
  search?: { tabs?: string; takeoff?: string }
  preload: boolean
  cause: string
  location: { href: string; pathname: string }
}

/** Only the page's first route may open the last document at startup; Back to `/` shows the page. */
let started = false
let shownHref: () => string | undefined = () => undefined

async function isBoard(platform: Platform, id: string): Promise<boolean> {
  try {
    return await platform.library.isBoard(id)
  } catch {
    return false
  }
}

/** A plain document route of a project's member goes on into the project's route. */
async function intoProject(platform: Platform, kind: MemberKind, id: string): Promise<void> {
  const projects = await platform.library.projectsContaining(id).catch(() => [])
  const pid = redirectProjectOf(id, projects)
  if (pid) throw redirect({ href: projectRouteOf(kind, id, pid), replace: true })
}

/** The route's project becomes the window's, unless another window has it (document windows). */
async function enterProject({ params, search, preload, cause, location }: RouteOptions) {
  started = true
  const pid = params.pid!
  if (!preload && cause !== 'stay') {
    const shown = shownHref()
    const [, , , kind, member] = location.pathname.split('/')
    const document = kind && member ? { kind, id: decodeURIComponent(member) } : null
    if ((await routeProjectInWindow(pid, document, !shown)) !== 'here')
      throw redirect({ href: shown && shown !== location.href ? shown : '/', replace: true })
  }
  clearProjectLeft(pid)
  setCurrentSet(pid)
  const tabs = decodeProjectTabs(search?.tabs)
  if (tabs && encodeProjectTabs(tabs) !== encodeProjectTabs(projectTabs(pid)))
    setProjectTabs(pid, tabs)
  setProjectTakeoffParam(pid, search?.takeoff ?? projectTakeoffParam(pid))
}

/** Where the first page load goes instead of the start page: a New PDF window, the last document. */
async function startHref(platform: Platform): Promise<string | null> {
  const start = platform.documentWindows?.start
  if (start?.kind === 'home' && start.create) {
    handOffNewPdf()
    return NEW_PDF_ROUTE
  }
  const { openLastAtStartup } = firstRunStore().current()
  if (start || !openLastAtStartup) return null
  const { library } = platform
  const listed = await Promise.all([library.listLibrary(), library.lastActiveDocument()]).catch(
    () => null,
  )
  if (!listed) return null
  const [entries, lastActive] = listed
  const resume = resumeDocument({
    remembered: rememberedRecentRefs(entries),
    lastActive,
    files: !!platform.documentFiles,
  })
  if (resume?.kind !== 'pdf') return null
  return startRedirect({ homeAvailable: true, first: true, openLastAtStartup, resume })
}

const rootRoute = createRootRouteWithContext<{ platform: Platform }>()({
  component: () => (
    <>
      <ProjectLocationProviders>
        <RootShell>
          <KeptPdfApp />
          <Outlet />
        </RootShell>
      </ProjectLocationProviders>
      <PdfLends />
      <DocumentOpenRouting />
      <ProjectTabsInAddress />
      <AgentTools />
      <AboutHost />
      <NewVersionNotice />
    </>
  ),
  notFoundComponent: StartPage,
})
const startRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: async ({ context }) => {
    const first = !started
    started = true
    const href = first ? await startHref(context.platform) : null
    if (href) throw redirect({ href, replace: true })
  },
  component: StartPage,
})
const pdfRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/pdf/$id',
  beforeLoad: async ({ context: { platform }, params: { id } }) => {
    started = true
    if (id === NO_PDF_DOCUMENT) return
    const sheetsOf = projectOfSheetsTab(id)
    if (sheetsOf) throw redirect({ href: projectRouteOf('pdf', id, sheetsOf), replace: true })
    if (await isBoard(platform, id))
      throw redirect({ href: projectRouteOf('board', id, null), replace: true })
    await intoProject(platform, 'pdf', id)
  },
})
const boardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/board/$id',
  beforeLoad: async ({ context: { platform }, params: { id } }) => {
    started = true
    await intoProject(platform, 'board', id)
  },
})
const projectRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/project/$pid',
  validateSearch: projectRouteSearch,
  beforeLoad: (options) => enterProject(options),
})
const projectPdfRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/project/$pid/pdf/$id',
  validateSearch: projectRouteSearch,
  beforeLoad: async (options) => {
    await enterProject(options)
    const { pid, id } = options.params
    if (await isBoard(options.context.platform, id))
      throw redirect({ href: projectRouteOf('board', id, pid), replace: true })
  },
})
const projectBoardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/project/$pid/board/$id',
  validateSearch: projectRouteSearch,
  beforeLoad: (options) => enterProject(options),
})
const routeTree = rootRoute.addChildren([
  startRoute,
  pdfRoute,
  boardRoute,
  projectRoute,
  projectPdfRoute,
  projectBoardRoute,
])

/** The routed app for `platform`. */
export function pdfAppRoutes(platform: Platform) {
  registerKeyTableLoader('pdf', () => loadPdfApp().then((module) => module.PDF_ACTION_DEFINITIONS))
  const router = createRouter({ routeTree, context: { platform } })
  shownHref = () => router.state.resolvedLocation?.href
  const host = platform.documentWindows
  if (host)
    installDocumentWindows(
      { kind: 'desktop', host },
      {
        navigate: (href) => void router.navigate({ href }),
        home: () => goHome(),
        notice: (message) => toast(message),
        projectOf: async (id) =>
          redirectProjectOf(id, await platform.library.projectsContaining(id)),
        create: () => {
          handOffNewPdf()
          void router.navigate({ href: NEW_PDF_ROUTE })
        },
      },
    )
  return <RouterProvider router={router as never} />
}
