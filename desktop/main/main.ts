/**
 * The desktop app's main process (desktop app plan): one window showing the builder from the
 * `app://` protocol, a single-instance lock, Electron's security defaults and the minimal macOS
 * menu. DT-3 adds documents as files (`documents.ts`): working copies, file writes, the flush on
 * close and quit, and the files the system asks the app to open. Imports come with DT-4; the
 * updater (`updater.ts`) runs in packaged builds only. AG-3 adds the MCP endpoint for AI agents
 * (`agent-ipc.ts`, `agent-server.ts`). CL-4 adds the cloud account (`cloud-ipc.ts`): sign-in
 * through the system browser, the token in the keychain, API requests sent from here. HL-6 keeps
 * the app running after its last window closes (`background.ts`): a hidden window serves agents, a
 * menu bar or tray item (`tray.ts`) opens a window again and quits. Tile windows
 * (`tile-windows.ts`): a tab popped out of an app window into a window of its own, a child of that
 * window's renderer; background throttling is off for both. Document windows
 * (`document-windows.ts`): a window per project or loose document, each with its own renderer;
 * opens from outside the app go through the registry (DW2), and files are written per window
 * (`documents.ts`). `DW-2`: each window's native title, edited state, represented file and recent
 * documents (`document-windows.ts`), native tabs on macOS. `DW-5`: the native menus (`menu.ts`,
 * templates in `native-menus.ts`): the macOS Window and Dock menus, the Windows Jump List with its
 * launch arguments (`arguments.ts`) and the tray's open windows and recent items. `DW-6`: the
 * windows of the last session reopen at launch (`window-restore.ts`). `PF-1`: project folders on
 * disk (`project-folders.ts`), listed by the folder scanner utility process
 * (`desktop/folder-scanner/`).
 *
 * Built by `scripts/desktop-build.mjs` into `dist-desktop/main/main.cjs`; the renderer build sits
 * beside it in `dist-desktop/renderer/` and the preload in `dist-desktop/preload/preload.cjs`.
 * Set `AUXX_DESKTOP_DEV_URL` (as `pnpm dev:desktop` does) to load the Vite dev server instead.
 */
import { createReadStream, existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  protocol,
  session,
  shell,
  Tray,
} from 'electron'
import { installAgentEndpoint } from './agent-ipc.ts'
import { APP_VERSION_ARGUMENT, type LaunchRequest, launchRequestFromArgv } from './arguments.ts'
import {
  activateOpens,
  BACKGROUND_PATH,
  createWindowKeeper,
  startsInBackground,
  type WindowRole,
} from './background.ts'
import { APP_NAME, desktopParts, PDF_ONLY } from './app-edition.ts'
import { API_BASE_ARGUMENT } from './cloud-channels.ts'
import { type DesktopDocuments, installDocuments } from './documents.ts'
import {
  documentWindowStartPath,
  type DocumentWindowTarget,
} from '../../src/app-windows/document-window-host.ts'
import { type DocumentWindows, installDocumentWindows } from './document-windows.ts'
import { DOCUMENT_WINDOW_CHANNELS, WINDOW_ID_ARGUMENT } from './document-window-channels.ts'
import { documentWindowChrome, windowTabKey } from './document-window-native-policy.ts'
import { installWindowRestore } from './window-restore.ts'
import {
  DOCUMENT_WINDOW_SIZE,
  type RestoreEntry,
  restoredBounds,
  shouldRestore,
  WINDOWS_FILE_NAME,
  windowsToRestore,
} from './window-restore-policy.ts'
import { hasDefaultPdfApp, installDefaultPdfApp } from './default-app.ts'
import { DEFAULT_APP_ARGUMENT } from './default-app-policy.ts'
import { installApplicationMenu, installNativeMenus } from './menu.ts'
import {
  type NativeMenuActions,
  type NativeRecent,
  recentProjectsFromReport,
} from './native-menus.ts'
import { isReloadKey } from './reload-keys.ts'
import { appOrigins, decideNavigation } from './navigation.ts'
import { filePathsFromArgv, OPENABLE_EXTENSIONS } from './open-requests.ts'
import {
  APP_ORIGIN,
  APP_SCHEME,
  APP_START_URL,
  byteRange,
  contentSecurityPolicy,
  contentTypeFor,
  resolveAppRequest,
} from './protocol.ts'
import { installProjectFolders, type ProjectFolders } from './project-folders.ts'
import { installTileWindows, screenDisplays } from './tile-windows.ts'
import {
  clickOpens,
  TRAY_TOOLTIP,
  type TrayMenuState,
  trayIconPng,
  trayMenuTemplate,
} from './tray.ts'
import { NEW_VERSION_ARGUMENT } from './new-version-policy.ts'
import { UPDATES_ARGUMENT } from './update-policy.ts'
import {
  createWindowOpenGuard,
  overWindowCap,
  quietWindowsFromEnv,
  windowCapFromEnv,
} from './window-guard.ts'
import { bringToFront, createWindowPresence } from './window-presence.ts'

const RENDERER_ROOT = join(__dirname, '..', 'renderer')
const PRELOAD = join(__dirname, '..', 'preload', 'preload.cjs')
const DEV_URL = process.env.AUXX_DESKTOP_DEV_URL || undefined
const ORIGINS = appOrigins(DEV_URL)
// --- The full app's cloud, solver and updates: `builder-parts.ts`; Auxx PDF's: `pdf-parts.ts` ---
const PARTS = desktopParts()
const API_BASE = PARTS?.apiBase ?? null
const CSP = contentSecurityPolicy(API_BASE)
const UPDATES = PARTS?.updates ?? false
/** The default PDF app card's helper is the full app's (its bundle id and registry entries). */
const DEFAULT_PDF_APP = !PDF_ONLY && hasDefaultPdfApp(process.platform)

// --- Test switches ---
/** `AUXX_DESKTOP_QUIET_WINDOWS=1`: windows hidden and never focused (the end-to-end tests). */
const QUIET_WINDOWS = quietWindowsFromEnv(process.env)
/** `AUXX_DESKTOP_MAX_WINDOWS`: more app windows alive than this ends the app (the tests: 8). */
const WINDOW_CAP = windowCapFromEnv(process.env)
/** Every window's presence goes through this one seam (`window-presence.ts`). */
const presence = createWindowPresence<BrowserWindow>(QUIET_WINDOWS)
if (QUIET_WINDOWS) BrowserWindow.getFocusedWindow = () => presence.focused()
// Quiet tests: no Dock icon and never the active app, from the start, so nothing takes focus.
if (QUIET_WINDOWS && process.platform === 'darwin') app.setActivationPolicy('accessory')
/** Windows nobody asked for this moment (restore, agents, routes, files) come in bounded bursts. */
const openGuard = createWindowOpenGuard()
app.on('browser-window-created', (_event, window) => {
  presence.adopt(window)
  const alive = BrowserWindow.getAllWindows().length
  if (overWindowCap(alive, WINDOW_CAP)) {
    console.error(
      `${APP_NAME}: ${alive} windows open, more than AUXX_DESKTOP_MAX_WINDOWS=${WINDOW_CAP}; quitting.`,
    )
    app.exit(3)
  }
})

// A separate data folder (working copies, settings, recent files) for tests and side-by-side runs.
// An unpackaged app (`pnpm dev:desktop`, `pnpm start:desktop`) keeps its own, "Auxx Builder Dev",
// so it never takes over the installed app's MCP endpoint file, settings or cloud session.
if (process.env.AUXX_DESKTOP_USER_DATA) app.setPath('userData', process.env.AUXX_DESKTOP_USER_DATA)
else if (!app.isPackaged) app.setPath('userData', join(app.getPath('appData'), `${APP_NAME} Dev`))

/**
 * Permissions the builder uses; every other request (camera, location, …) is refused. Walk
 * captures the mouse (`pointerLock`) for its mouse look and centre dot.
 */
const ALLOWED_PERMISSIONS = new Set([
  'clipboard-sanitized-write',
  'clipboard-read',
  'fullscreen',
  'pointerLock',
])

// Must run before `ready`: `app://` behaves as a secure, standard origin, so `fetch`, workers,
// IndexedDB, `navigator.locks` and relative and absolute URLs work as on https.
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      codeCache: true,
    },
  },
])

async function fileResponse(
  path: string,
  rangeHeader: string | null,
): Promise<Response | undefined> {
  const info = await stat(path).catch(() => undefined)
  if (!info?.isFile()) return undefined
  const range = byteRange(rangeHeader, info.size)
  if (range === 'unsatisfiable')
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${info.size}` },
    })
  const body = Readable.toWeb(
    createReadStream(path, range ?? undefined),
  ) as ReadableStream<Uint8Array>
  return new Response(body, {
    status: range ? 206 : 200,
    headers: {
      'Content-Type': contentTypeFor(path),
      'Content-Length': String(range ? range.end - range.start + 1 : info.size),
      ...(range ? { 'Content-Range': `bytes ${range.start}-${range.end}/${info.size}` } : {}),
      'Accept-Ranges': 'bytes',
      'Content-Security-Policy': CSP,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-cache',
    },
  })
}

async function handleAppRequest(request: Request): Promise<Response> {
  const target = resolveAppRequest(request.url, RENDERER_ROOT)
  if (target.kind === 'refused') return new Response('Forbidden', { status: 403 })
  const range = request.headers.get('Range')
  const found =
    (await fileResponse(target.path, range)) ??
    (target.kind === 'route' ? await fileResponse(target.entry, null) : undefined)
  if (found) return found
  console.warn(`${APP_NAME}: not found: ${request.url} (${target.kind}: ${target.path})`)
  return new Response('Not found', { status: 404 })
}

function guardContents(contents: Electron.WebContents): void {
  contents.on('will-navigate', (event, url) => {
    const decision = decideNavigation(url, ORIGINS)
    if (decision === 'allow') return
    event.preventDefault()
    if (decision === 'open-external') void shell.openExternal(url)
  })
  contents.on('will-redirect', (event, url) => {
    if (decideNavigation(url, ORIGINS) !== 'allow') event.preventDefault()
  })
  contents.setWindowOpenHandler((details) => {
    // TW13: `about:blank` as `auxx-tile-<id>` from an app window is a tile window.
    const tile = tileWindows.handleOpen(contents, details)
    if (tile) return tile
    if (decideNavigation(details.url, ORIGINS) === 'open-external')
      void shell.openExternal(details.url)
    return { action: 'deny' }
  })
  contents.on('will-attach-webview', (event) => event.preventDefault())
}

let documents: DesktopDocuments | undefined
/** Project folders, installed with the single-instance lock. */
let projectFolders: ProjectFolders | undefined
/** Windows whose documents were written for this close; their next close goes ahead. */
const flushedWindows = new WeakSet<BrowserWindow>()
/** Every window's documents were written for this quit; the next quit goes ahead. */
let flushedForQuit = false

/**
 * The start page of a window: the hidden window's (`BACKGROUND_PATH`), the launch window's (the
 * app's start, `/`, which may open the last document), or a document window's on its target
 * (`documentWindowStartPath`: a route, or `/` with `auxxOpen` / `auxxStart=home`).
 */
function startUrl(
  role: WindowRole,
  windowId?: string,
  target?: DocumentWindowTarget | null,
  workspaceId?: string,
): string {
  if (role === 'background')
    return DEV_URL ? new URL(BACKGROUND_PATH, DEV_URL).href : `${APP_ORIGIN}${BACKGROUND_PATH}`
  if (!windowId || target === undefined) return DEV_URL ?? APP_START_URL
  const path = documentWindowStartPath(windowId, target, workspaceId ? { workspaceId } : {})
  return DEV_URL ? new URL(path, DEV_URL).href : `${APP_ORIGIN}${path}`
}

// The app keeps running after its last window closes, with a hidden window serving agents.
const keeper = createWindowKeeper<BrowserWindow, DocumentWindowTarget>({
  // The launch window starts on a Jump List entry's target, once.
  create: (role, target) =>
    createWindow(role, target ?? (role === 'visible' ? takeLaunchTarget() : undefined)),
  reveal(window, target) {
    // Its documents written first (a runner saved each call already), then the app's start page
    // or the target's (document windows: the window opens on what it was revealed for).
    documentWindows.reveal(window, target ?? null)
    void (documents?.flush('quit', window) ?? Promise.resolve()).finally(() => {
      if (window.isDestroyed()) return
      const windowId = documentWindows.idOf(window)
      void window.loadURL(target ? startUrl('visible', windowId, target) : startUrl('visible'))
    })
  },
  onVisibility(visible) {
    // macOS: a menu bar app while only the hidden window is left. Quiet tests: never in the Dock.
    if (process.platform !== 'darwin' || !app.dock || QUIET_WINDOWS) return
    if (visible) void app.dock.show()
    else app.dock.hide()
  },
})
/**
 * The document window focused last, else the keeper's (the hidden one with every window closed):
 * documents' sheets with no request, the cloud's sign-in focus with no sender, reload.
 */
const mainWindow = (): BrowserWindow | undefined => documentWindows.mostRecent() ?? keeper.main()
// Tile windows: only the keeper's visible windows open them.
const tileWindows = installTileWindows({
  isAppWindow(contents) {
    const window = BrowserWindow.fromWebContents(contents)
    return !!window && keeper.roleOf(window) === 'visible'
  },
  isQuitting: () => keeper.quitting,
  reload: (window) => reloadWindow(window),
  quiet: QUIET_WINDOWS,
})
// Document windows: the registry, and where an open goes (DW2).
const documentWindows: DocumentWindows = installDocumentWindows({
  openNew: (target) => keeper.openNew(target),
  pushFiles: (window, paths) => documents?.openRequestsFor(window).push(paths),
  unwrittenFiles: () => documents?.unwrittenFiles() ?? Promise.resolve([]),
  ownerOf: (window) => tileWindows.ownerOf(window),
  // DW7: every file a window opens is in the system's recent documents (Dock, Jump List).
  addRecentDocument: (path) => app.addRecentDocument(path),
  mayOpenNew: (trigger) => openGuard.allow(trigger),
})
// The windows of the last session, written as they change and at quit.
const windowRestore = installWindowRestore({
  path: join(app.getPath('userData'), WINDOWS_FILE_NAME),
  documentWindows,
})
/**
 * The window whose tab bar's + was clicked (DW4, `new-window-for-tab`), set around the open: the
 * next visible window made joins its tab group.
 */
let tabGroupOf: BrowserWindow | null = null
/** The last session's window the next `createWindow` reopens, set around the call. */
let restoring: RestoreEntry | null = null
let tray: Tray | undefined
let nextWindowId = 1

/** The window a launch request opens (the Jump List's tasks and Recent projects). */
function launchTarget(request: LaunchRequest): DocumentWindowTarget {
  switch (request.kind) {
    case 'new-window':
      return { kind: 'home' }
    case 'new-document':
      return { kind: 'home', create: request.documentKind }
    case 'open-project':
      return { kind: 'project', projectId: request.projectId }
  }
}
/** The first launch's request, taken by the launch window when no file is to open. */
let pendingLaunchTarget: DocumentWindowTarget | undefined
const takeLaunchTarget = (): DocumentWindowTarget | undefined => {
  const target = pendingLaunchTarget
  pendingLaunchTarget = undefined
  return target
}

/**
 * An app window. `target` undefined: the launch window (or the hidden one), on the app's start;
 * null: a new window on Home; else a document window opening on it (DW2).
 */
function createWindow(
  role: WindowRole = 'visible',
  target?: DocumentWindowTarget | null,
): BrowserWindow {
  const windowId = `w${nextWindowId++}`
  // A window of the last session (DW5): its target, workspace and place, on a display still there.
  const restored = role === 'visible' ? restoring : null
  restoring = null
  if (restored) target = restored.target
  const place = restored ? restoredBounds(restored, screenDisplays()) : DOCUMENT_WINDOW_SIZE
  const window = new BrowserWindow({
    ...place,
    // DW4: macOS native tabs for every keeper window (the hidden one tabs once revealed; tile
    // windows are made elsewhere and never do).
    ...documentWindowChrome(process.platform),
    minWidth: 800,
    minHeight: 560,
    show: false,
    // Quiet tests: a window never shown still loads, runs and draws.
    paintWhenInitiallyHidden: true,
    title: APP_NAME,
    webPreferences: {
      preload: PRELOAD,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webviewTag: false,
      spellcheck: false,
      // TW10: a popped-out tile keeps drawing while this window is minimized, and the other way.
      backgroundThrottling: false,
      additionalArguments: [
        `${APP_VERSION_ARGUMENT}${app.getVersion()}`,
        ...(UPDATES ? [UPDATES_ARGUMENT] : []),
        ...(PARTS?.newVersion ? [NEW_VERSION_ARGUMENT] : []),
        ...(DEFAULT_PDF_APP ? [DEFAULT_APP_ARGUMENT] : []),
        ...(API_BASE ? [`${API_BASE_ARGUMENT}${API_BASE}`] : []),
        `${WINDOW_ID_ARGUMENT}${windowId}`,
      ],
    },
  })
  // DW4: a window opened by a tab bar's + is a tab of that window's group (before it is shown,
  // so it appears as the selected tab rather than a window of its own).
  const tabOf = role === 'visible' ? tabGroupOf : null
  tabGroupOf = null
  if (tabOf && !tabOf.isDestroyed()) tabOf.addTabbedWindow(window)
  if (role === 'visible')
    window.once('ready-to-show', () => {
      if (restored?.maximized) window.maximize()
      window.show()
      if (restored?.fullScreen) window.setFullScreen(true)
    })
  documentWindows.attach(window, windowId, role === 'visible', target ?? null)
  windowRestore.track(window)
  // The hidden window shown (a consent question) is a window the person sees from then on.
  window.on('show', () => {
    if (keeper.roleOf(window) === 'background') documentWindows.reveal(window, null)
    keeper.shown(window)
  })
  // Closing the window closes its documents: they are written first (D5), this window's only
  // while others stay open (`assignFlush`); a quit wrote every window's already.
  window.on('close', (event) => {
    if (flushedWindows.has(window) || flushedForQuit || !documents) return
    event.preventDefault()
    void documents.flush('quit', window).finally(() => {
      flushedWindows.add(window)
      window.close()
    })
  })
  // The last window gone, a hidden one takes over (decision 3), unless the app is quitting.
  window.on('closed', () => keeper.closed(window))
  tileWindows.attach(window)
  // DW4: the tab bar's + opens a new window (Home) as a tab of this window's group; Electron does
  // nothing with the click unless the app answers it.
  window.on('new-window-for-tab', () => {
    tabGroupOf = window
    try {
      documentWindows.open({ kind: 'home' }, window)
    } finally {
      tabGroupOf = null
    }
  })
  window.webContents.on('before-input-event', (event, input) => {
    // DW4, macOS: ⌃⇥ and ⌃⇧⇥ switch the window's native tabs (also the Window menu's keys; taken
    // here as well so the key works however it reaches the window).
    const tab = windowTabKey(process.platform, input)
    if (tab) {
      event.preventDefault()
      if (tab === 'next') window.selectNextTab()
      else window.selectPreviousTab()
      return
    }
    // Windows and Linux have no View menu: Ctrl+R and F5 reload there.
    if (!isReloadKey(process.platform, input)) return
    event.preventDefault()
    reloadWindow(window)
  })
  void window.loadURL(startUrl(role, windowId, target, restored?.workspaceId))
  return window
}

/** Reload (View › Reload, Ctrl+R, F5): the window's documents are written to their files first. */
function reloadWindow(window: BrowserWindow | null | undefined): void {
  if (!window || window.isDestroyed()) return
  void (documents ? documents.flush('quit', window) : Promise.resolve()).finally(() => {
    if (!window.isDestroyed()) window.webContents.reload()
  })
}

/** Quit from the tray or the app menu: no hidden window replaces the last one. */
function quitApp(): void {
  keeper.beginQuit()
  app.quit()
}

/** Brings a document window forward (a menu's open window). */
function focusWindow(windowId: string): void {
  const window = documentWindows.windowOf(windowId)
  if (!window || window.isDestroyed()) return
  bringToFront(window)
}

/** Open… from the Dock menu: the system's open dialog, then each file by DW2. */
async function openFilesFromDialog(): Promise<void> {
  const result = await dialog.showOpenDialog({
    properties: ['openFile', 'multiSelections'],
    filters: [
      {
        name: PDF_ONLY
          ? 'Auxx documents and PDFs'
          : 'Auxx documents, PDFs, Revit files and AutoCAD drawings',
        extensions: OPENABLE_EXTENSIONS.map((extension) => extension.slice(1)),
      },
    ],
  })
  if (!result.canceled && result.filePaths.length)
    documentWindows.openPaths(result.filePaths, 'user')
}

/** What the native menus (app menu, Dock, Jump List, tray) do. */
const menuActions: NativeMenuActions = {
  newWindow: () => void documentWindows.open({ kind: 'home' }),
  newDocument: (kind) => void documentWindows.open({ kind: 'home', create: kind }),
  openFiles: () => void openFilesFromDialog(),
  openRecent(recent: NativeRecent) {
    if (recent.kind === 'project')
      documentWindows.open({ kind: 'project', projectId: recent.projectId })
    else documentWindows.openPaths([recent.path], 'user')
  },
  focusWindow,
  // From a tile window, its opener reloads (the tile window closes with it).
  reload: () => {
    const focused = BrowserWindow.getFocusedWindow()
    reloadWindow(tileWindows.ownerOf(focused) ?? focused ?? mainWindow())
  },
}
/** The recent projects the renderers last reported; recent files are `documents`'. */
let recentProjects: NativeRecent[] = []

/** The tray's menu: the open windows and recent items (DW10), Open Auxx Builder and Quit. */
function setTrayMenu(state: TrayMenuState): void {
  tray?.setContextMenu(
    Menu.buildFromTemplate(
      trayMenuTemplate(
        {
          open: () => keeper.open(),
          quit: quitApp,
          focusWindow,
          openRecent: menuActions.openRecent,
        },
        state,
      ),
    ),
  )
}

/** The Dock menu, the Jump List and the tray's menu, rebuilt on every change they show. */
function installMenus(): void {
  const refresh = installNativeMenus({
    platform: process.platform,
    actions: menuActions,
    async state() {
      const current = documentWindows.mostRecent()
      const files = (await documents?.recentFiles().catch(() => [])) ?? []
      return {
        windows: documentWindows.summaries(current).map(({ windowId, title, current }) => ({
          windowId,
          title,
          current,
        })),
        projects: recentProjects,
        files: files.map((file) => ({ kind: 'file' as const, path: file.path, name: file.name })),
      }
    },
    setTrayMenu,
    launch: {
      program: process.execPath,
      leadingArgs: app.isPackaged ? [] : [app.getAppPath()],
      iconPath: process.execPath,
    },
  })
  documentWindows.onChange(refresh)
  documents?.onRecentFilesChanged(refresh)
  ipcMain.on(DOCUMENT_WINDOW_CHANNELS.reportRecent, (_event, value: unknown) => {
    const next = recentProjectsFromReport(value)
    if (JSON.stringify(next) === JSON.stringify(recentProjects)) return
    recentProjects = next
    refresh()
  })
}

/** The menu bar (macOS) or system tray (Windows) item: its menu is `setTrayMenu`'s. */
function installTray(): void {
  const image = nativeImage.createFromBuffer(Buffer.from(trayIconPng(16, process.platform)), {
    scaleFactor: 1,
  })
  image.addRepresentation({
    scaleFactor: 2,
    buffer: Buffer.from(trayIconPng(32, process.platform)),
  })
  if (process.platform === 'darwin') image.setTemplateImage(true)
  tray = new Tray(image)
  tray.setToolTip(TRAY_TOOLTIP)
  setTrayMenu({ windows: [], recent: [] })
  if (clickOpens(process.platform)) tray.on('click', () => keeper.open())
}

if (!app.requestSingleInstanceLock()) {
  // Another instance owns the app; it gets `second-instance` and comes to the front.
  app.quit()
} else {
  // Save, Open and message sheets attach to the window that asked, or to its tile window the
  // person is using (its requests come through the window's bridge); flush requests go to each
  // window's renderer, which holds its documents (a tile window has no bridge to answer them).
  documents = installDocuments({
    all: () => documentWindows.all(),
    idOf: (window) => documentWindows.idOf(window),
    fromContents: (contents) => documentWindows.fromContents(contents),
    assignFlush: (listening, only) => documentWindows.assignFlush(listening, only),
    mostRecent: mainWindow,
    sheetParent(window) {
      const focused = BrowserWindow.getFocusedWindow()
      return focused && tileWindows.ownerOf(focused) === window ? focused : window
    },
  })
  // DW6: the edited dot follows the file writer's unwritten files.
  documents.onFilesChanged(() => documentWindows.refreshFileState())
  // The MCP endpoint for AI agents, listening only while "Allow AI agents" is on. With every window
  // closed the hidden window answers. DW-4: calls go to the window holding their document, and one
  // renderer joins the user room.
  const agentEndpoint = installAgentEndpoint({
    all: () => documentWindows.all(),
    documentWindows: () => documentWindows.documentWindows(),
    idOf: (window) => documentWindows.idOf(window),
    windowOf: (windowId) => documentWindows.windowOf(windowId),
    fromContents: (contents) => documentWindows.fromContents(contents),
    focused: () => documentWindows.focused(),
    holderOf: (libraryId) =>
      documentWindows.registry.windowFor({ kind: 'document', libraryId, documentKind: '' }),
    // RY5: a project's id (or its Sheets tab's) goes to the window that has the project.
    projectHolderOf: (projectId) =>
      documentWindows.registry.windowFor({ kind: 'project', projectId }),
    entries: () => documentWindows.registry.entries(),
    onChange: (listener) => documentWindows.onChange(listener),
  })
  // The full app's cloud account and solver (AMS-6A); Auxx PDF's new version notice.
  PARTS?.install({
    origins: ORIGINS,
    getWindow: mainWindow,
    windows: () => documentWindows.all(),
  })
  // Project folders on disk, scanned by a utility process for the projects open in a window (the
  // registry's `projectId`s) and the folders watched in the background.
  projectFolders = installProjectFolders({
    origins: ORIGINS,
    windows: () => documentWindows.all(),
    fromContents: (contents) => documentWindows.fromContents(contents),
    entries: () => documentWindows.registry.entries(),
    onWindowsChange: (listener) => documentWindows.onChange(listener),
  })
  app.on('will-quit', () => {
    agentEndpoint.removeEndpointFile()
    projectFolders?.stop()
  })
  /** Files to open that came before the app was ready: the launch window takes the first. */
  const launchPaths: string[] = filePathsFromArgv(process.argv, process.cwd())
  let launched = false
  // The Jump List's tasks and Recent projects at first launch: the launch window starts on their
  // target, unless files are to open (they win).
  const launchRequest = launchRequestFromArgv(process.argv)
  if (launchRequest) pendingLaunchTarget = launchTarget(launchRequest)
  // A second launch (Windows and Linux pass files as arguments) hands its files to this one: each
  // goes where DW2 says (its window, the focused empty one, or a new one). A Jump List entry
  // (`--new-window`, `--new=<kind>`, `--open-project=<id>`) opens its target the same way. A launch
  // for an agent (the shim's `--background`) leaves the windows as they are.
  app.on('second-instance', (_event, argv, workingDirectory) => {
    const paths = filePathsFromArgv(argv, workingDirectory)
    const request = launchRequestFromArgv(argv)
    if (!app.isReady() || !launched) {
      launchPaths.push(...paths)
      if (request && !paths.length) pendingLaunchTarget = launchTarget(request)
      return
    }
    if (paths.length) documentWindows.openPaths(paths, 'system')
    else if (request) documentWindows.open(launchTarget(request), undefined, 'system')
    else if (!startsInBackground(argv)) keeper.open()
  })
  // macOS: a double-click, Open With or a drop on the Dock icon, also before the window exists.
  app.on('open-file', (event, path) => {
    event.preventDefault()
    if (app.isReady() && launched) documentWindows.openPaths([path], 'system')
    else launchPaths.push(path)
  })
  app.on('web-contents-created', (_event, contents) => guardContents(contents))
  // Quitting writes every window's documents first, in parallel (`assignFlush`), and the window
  // list for the next launch before the windows close.
  app.on('before-quit', (event) => {
    keeper.beginQuit()
    if (flushedForQuit) return
    event.preventDefault()
    const writes: Promise<unknown>[] = [windowRestore.freeze()]
    if (documents && documentWindows.all().length) writes.push(documents.flush('quit'))
    void Promise.allSettled(writes).finally(() => {
      flushedForQuit = true
      app.quit()
    })
  })

  void app.whenReady().then(async () => {
    // Quiet tests: again once ready (the call at start may come before the app can take it).
    if (QUIET_WINDOWS && process.platform === 'darwin') app.setActivationPolicy('accessory')
    protocol.handle(APP_SCHEME, handleAppRequest)
    session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) =>
      callback(ALLOWED_PERMISSIONS.has(permission)),
    )
    session.defaultSession.setPermissionCheckHandler((_contents, permission) =>
      ALLOWED_PERMISSIONS.has(permission),
    )
    installApplicationMenu(process.platform, menuActions)
    if (UPDATES)
      PARTS?.startUpdates(async () => {
        keeper.beginQuit()
        // The update closes the windows before `before-quit`: the window list is taken first.
        await Promise.allSettled([windowRestore.freeze(), documents?.flush('quit')])
        flushedForQuit = true
      })
    if (DEFAULT_PDF_APP) installDefaultPdfApp()
    void projectFolders
      ?.start()
      .catch((error: unknown) => console.warn(`${APP_NAME}: project folders did not start.`, error))
    installTray()
    installMenus()
    // Files to open win over a Jump List entry's target.
    if (launchPaths.length) pendingLaunchTarget = undefined
    // DW5: the last session's windows, while "Open the last document at startup" is on; not for a
    // launch in the background. A file gone since opens its window on Home.
    const background = startsInBackground(process.argv)
    const saved = await windowRestore.read()
    // One window per target, at most `MAX_RESTORED_WINDOWS` (`windowsToRestore`).
    const reopen = shouldRestore(saved, { background })
      ? windowsToRestore(saved.windows, (path) => existsSync(path))
      : []
    // With windows restored, a Jump List entry's target opens after them in a window of its own.
    const requested = reopen.length ? takeLaunchTarget() : undefined
    // The shim starts the app for an agent in the background, with no window shown.
    restoring = reopen[0] ?? null
    const launch = keeper.start(process.argv)
    restoring = null
    pendingLaunchTarget = undefined
    for (const entry of reopen.slice(1)) {
      if (!openGuard.allow('restore')) {
        console.warn(`${APP_NAME}: refused restoring more windows: too many at once.`)
        break
      }
      restoring = entry
      keeper.openNew(entry.target)
      restoring = null
    }
    if (requested) void documentWindows.open(requested, undefined, 'system')
    launched = true
    if (reopen.length) {
      // Restored first, then the files to open by DW2 (their window, an empty one, or a new one).
      documentWindows.openPaths(launchPaths.splice(0), 'system')
    }
    // Files to open at launch (Finder, Open With, the command line): the launch window takes them
    // through its queue (it is empty, DW2), the next ones by DW2 once it holds the first.
    const [first, ...rest] = reopen.length ? [] : launchPaths.splice(0)
    if (first !== undefined) {
      if (keeper.roleOf(launch) === 'visible') {
        documentWindows.registry.retarget(documentWindows.idOf(launch) ?? '', {
          kind: 'file',
          path: first,
        })
        documents?.openRequestsFor(launch).push([first])
      } else documentWindows.openPaths([first], 'system')
    }
    if (rest.length) documentWindows.openPaths(rest, 'system')
    // macOS: a click on the Dock icon opens a window (the hidden one counts for nothing); the
    // launch's own `activate` after a background start does not.
    const readyAt = Date.now()
    app.on('activate', () => {
      if (activateOpens(background, readyAt, Date.now())) keeper.open()
    })
  })

  // The app keeps running with every window closed, on every platform (decision 3): the hidden
  // window `keeper.closed` made serves agents; Quit ends it.
  app.on('window-all-closed', () => {})
}
