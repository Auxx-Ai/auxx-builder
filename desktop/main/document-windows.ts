/**
 * Document windows in the main process: the registry of the app's visible windows and what each
 * shows, wired to `BrowserWindow` and IPC. The rules are in `document-windows-policy.ts`.
 *
 * - Every app window the keeper makes (`background.ts`) gets an id (`w1`, `w2`, …), handed to its
 *   preload as `--auxx-window-id=` and in its start URL (`documentWindowStartPath`). A visible one
 *   is registered; the hidden window is not, until it is revealed or shown.
 * - Its renderer reports what it shows (`report`); the registry answers where an open goes
 *   (`open`, DW2) and who holds a file (`claimFile`, one file one window).
 * - Opens from outside the app (`second-instance`, `open-file`, later the Dock and tray menus and
 *   Recent) go through `open`: the window that has it comes forward with it (its open-file queue,
 *   or an `openTarget` event), an empty focused window is reused, or the keeper makes a new window
 *   that starts on the target (`DocumentWindowsOptions.openNew`).
 * - `onChange` tells listeners (DW-2's titles, dots and represented files, DW-5's menus) when a
 *   window opens, closes or reports; `unwrittenFilesByWindow` maps the file writer's unwritten
 *   files to the windows holding them (set by `DW-2`).
 * - `DW-2` (DW4, DW6, DW7; rules in `document-window-native-policy.ts`): the native title from
 *   `setTitle` (`<title> — Auxx Builder`, `• ` before it on Windows and Linux while a file is
 *   unwritten), `setDocumentEdited` on macOS, `setRepresentedFilename` on macOS, and
 *   `addRecentDocument` for every file a window shows. `refreshFileState` re-reads the unwritten
 *   files (`main.ts` calls it on `DesktopDocuments.onFilesChanged`); registry changes refresh too.
 */
import { APP_NAME } from './app-edition.ts'
import { BrowserWindow, ipcMain, type WebContents } from 'electron'
import type {
  DocumentFileClaim,
  DocumentWindowPlacement,
  DocumentWindowState,
  DocumentWindowSummary,
  DocumentWindowTarget,
} from '../../src/app-windows/document-window-host.ts'
import {
  nativeEditedMark,
  nativeWindowTitle,
  newlyOpenedFiles,
  representedFileOf,
  windowEdited,
} from './document-window-native-policy.ts'
import {
  assignFlush,
  DOCUMENT_WINDOW_CHANNELS as C,
  DocumentWindowRegistry,
  type FlushAssignment,
} from './document-windows-policy.ts'
import type { WindowOpenTrigger } from './window-guard.ts'
import { parseTarget } from './window-restore-policy.ts'
import { bringToFront } from './window-presence.ts'
import { isDocumentPath } from './open-requests.ts'

/** The title a document window has until its renderer names it. */
export const DOCUMENT_WINDOW_DEFAULT_TITLE = APP_NAME

/** A burst of reports and file writes is turned into edited states once it has rested this long. */
const FILE_STATE_DELAY_MS = 150

export interface DocumentWindowsOptions {
  /**
   * Makes a visible window that starts on `target` (or reveals the hidden one with it): the
   * keeper's `openNew`. The window is registered through `attach` while it is made.
   */
  openNew(target: DocumentWindowTarget): BrowserWindow
  /** Pushes files to a window's open-file queue (`DesktopDocuments.openRequestsFor`). */
  pushFiles(window: BrowserWindow, paths: string[]): void
  /** The files with unwritten changes (`DesktopDocuments.unwrittenFiles`). */
  unwrittenFiles?(): Promise<string[]>
  /** The tile window a person uses of `window`, if any (`TileWindows`), else `window`. */
  ownerOf?(window: BrowserWindow): BrowserWindow | undefined
  /** DW7: a file a window opened, for the system's recent documents (`app.addRecentDocument`). */
  addRecentDocument?(path: string): void
  /** `process.platform` (tests and the title's rule). */
  platform?: NodeJS.Platform
  /**
   * Whether a new window for `trigger` may be made now (`window-guard.ts`'s burst guard); refused,
   * the open makes no window and answers with no window id. Absent: always.
   */
  mayOpenNew?(trigger: WindowOpenTrigger, target: DocumentWindowTarget): boolean
}

export interface DocumentWindows {
  /** Follows a window the keeper made, with the id it was given; registered when visible. */
  attach(
    window: BrowserWindow,
    windowId: string,
    visible: boolean,
    target: DocumentWindowTarget | null,
  ): void
  /** The hidden window revealed (for `target`, or Home) or shown: a document window from now. */
  reveal(window: BrowserWindow, target: DocumentWindowTarget | null): void
  /** The id of an app window. */
  idOf(window: BrowserWindow): string | undefined
  windowOf(windowId: string): BrowserWindow | undefined
  /** The app window `contents` belongs to: its own, or the owner of a tile window. */
  fromContents(contents: WebContents): BrowserWindow | undefined
  /** Every app window alive, document windows and the hidden one, oldest first. */
  all(): BrowserWindow[]
  /** The registered (visible) document windows, oldest first. */
  documentWindows(): BrowserWindow[]
  /** The document window focused last (the cloud's window for a sign-in with no sender). */
  mostRecent(): BrowserWindow | undefined
  /**
   * The focused document window (a tile window counts as its owner), else the one focused last; the
   * agents' window for a call naming no document.
   */
  focused(): BrowserWindow | undefined
  /**
   * Opens `target` by DW2; `focused` defaults to the focused (or last focused) window; `trigger`
   * (default `user`) is who asked, for the burst guard.
   */
  open(
    target: DocumentWindowTarget,
    focused?: BrowserWindow,
    trigger?: WindowOpenTrigger,
  ): DocumentWindowPlacement
  /** Files from outside the app (Finder, Open With, a second launch), one `open` each. */
  openPaths(paths: readonly string[], trigger?: WindowOpenTrigger): void
  /** Who answers a flush (`assignFlush` over the registry). */
  assignFlush(listening: string[], only?: string): FlushAssignment[]
  /** The open document windows as the in-app list shows them, for `current`'s renderer. */
  summaries(current?: BrowserWindow): DocumentWindowSummary[]
  /** The unwritten files (DW6) by the window holding them; files no window holds are left out. */
  unwrittenFilesByWindow(): Promise<Map<BrowserWindow, string[]>>
  /** Windows opened, closed, retitled or reporting; returns the unsubscribe. */
  onChange(listener: () => void): () => void
  /**
   * DW6: reads the unwritten files again and sets each window's edited state (the dot); call after
   * anything that may change them (`DesktopDocuments.onFilesChanged`).
   */
  refreshFileState(): void
  /** Whether window `window` has a file with unwritten changes, as last read (DW6). */
  isEdited(window: BrowserWindow): boolean
  readonly registry: DocumentWindowRegistry
}

/** Holds values until a listener is attached (a renderer still loading), then delivers them. */
class PendingQueue<T> {
  private pending: T[] = []
  private listener: ((value: T) => void) | null = null
  push(value: T): void {
    if (this.listener) this.listener(value)
    else this.pending.push(value)
  }
  listen(listener: ((value: T) => void) | null): void {
    this.listener = listener
    if (listener) for (const value of this.pending.splice(0)) listener(value)
  }
}

const front = (window: BrowserWindow) => bringToFront(window)

/** Registers the IPC handlers; call once, before the first window opens. */
export function installDocumentWindows(options: DocumentWindowsOptions): DocumentWindows {
  const platform = options.platform ?? process.platform
  const registry = new DocumentWindowRegistry({ platform })
  /** Windows with a file not yet written (DW6), by id. */
  const edited = new Set<string>()
  /** Every app window with its id, in order of creation. */
  const ids = new Map<BrowserWindow, string>()
  const byId = new Map<string, BrowserWindow>()
  /** Most recently focused first. */
  let focusOrder: BrowserWindow[] = []
  const targetQueues = new Map<string, PendingQueue<DocumentWindowTarget>>()
  const listeners = new Set<() => void>()

  let notifyScheduled = false
  const changed = () => {
    if (notifyScheduled) return
    notifyScheduled = true
    // One notice per burst (a report per keystroke of a rename, a window and its first report).
    queueMicrotask(() => {
      notifyScheduled = false
      applyRepresentedFiles()
      scheduleFileState()
      for (const listener of [...listeners]) listener()
      for (const window of documentWindows())
        if (!window.webContents.isDestroyed()) window.webContents.send(C.changed, summaries(window))
    })
  }

  const alive = (window: BrowserWindow | undefined) =>
    window && !window.isDestroyed() ? window : undefined
  const registered = (window: BrowserWindow) => {
    const id = ids.get(window)
    return id !== undefined && registry.get(id) !== undefined
  }
  function documentWindows(): BrowserWindow[] {
    return [...ids.keys()].filter((window) => !window.isDestroyed() && registered(window))
  }
  const queueOf = (windowId: string) => {
    let queue = targetQueues.get(windowId)
    if (!queue) {
      queue = new PendingQueue()
      targetQueues.set(windowId, queue)
    }
    return queue
  }
  function summaries(current?: BrowserWindow): DocumentWindowSummary[] {
    return registry.entries().flatMap((entry) => {
      const window = alive(byId.get(entry.windowId))
      if (!window) return []
      return [
        {
          windowId: entry.windowId,
          title: entry.title || window.getTitle() || DOCUMENT_WINDOW_DEFAULT_TITLE,
          current: window === current,
        },
      ]
    })
  }
  const mostRecent = () =>
    focusOrder.find((window) => !window.isDestroyed() && registered(window)) ??
    documentWindows().at(-1)
  const fromContents = (contents: WebContents) => {
    const window = BrowserWindow.fromWebContents(contents)
    if (!window) return undefined
    if (ids.has(window)) return window
    // A tile window has no bridge of its own, but its owner might be asked through it.
    return [...ids.keys()].find((app) => app.webContents === contents)
  }
  /** The focused document window: a tile window counts as its owner's (`ownerOf`). */
  const focusedWindow = () => {
    const focused = BrowserWindow.getFocusedWindow()
    if (!focused) return mostRecent()
    if (ids.has(focused)) return registered(focused) ? focused : mostRecent()
    const owner = options.ownerOf?.(focused)
    return owner && registered(owner) ? owner : mostRecent()
  }

  // --- Native state ---
  /** The native title of `window`: its renderer's title, the app's name, the edited mark. */
  const applyTitle = (window: BrowserWindow, windowId: string) => {
    if (window.isDestroyed()) return
    const title = nativeWindowTitle(registry.get(windowId)?.title, {
      platform,
      edited: edited.has(windowId),
    })
    if (window.getTitle() !== title) window.setTitle(title)
  }
  /** DW7, macOS: the window's file, the project's, the focused tab's; cleared when none. */
  const applyRepresentedFiles = () => {
    if (platform !== 'darwin') return
    for (const entry of registry.entries()) {
      const window = alive(byId.get(entry.windowId))
      if (!window) continue
      const file =
        representedFileOf(entry, (path) => registry.holderOf(path) === entry.windowId) ?? ''
      if (window.getRepresentedFilename() !== file) window.setRepresentedFilename(file)
    }
  }
  /** Reads run one at a time; a request during a read runs once after it (the latest state). */
  let fileStateRunning = false
  let fileStateAgain = false
  let fileStateTimer: ReturnType<typeof setTimeout> | null = null
  const scheduleFileState = () => {
    if (!options.unwrittenFiles || fileStateTimer) return
    fileStateTimer = setTimeout(() => {
      fileStateTimer = null
      void readFileState()
    }, FILE_STATE_DELAY_MS)
  }
  async function readFileState(): Promise<void> {
    if (fileStateRunning) {
      fileStateAgain = true
      return
    }
    fileStateRunning = true
    try {
      const byWindow = await api.unwrittenFilesByWindow().catch(() => null)
      if (byWindow)
        for (const entry of registry.entries()) {
          const window = alive(byId.get(entry.windowId))
          if (!window) continue
          const on = windowEdited(byWindow.get(window))
          if (on === edited.has(entry.windowId)) continue
          if (on) edited.add(entry.windowId)
          else edited.delete(entry.windowId)
          if (nativeEditedMark(platform)) window.setDocumentEdited(on)
          else applyTitle(window, entry.windowId)
        }
    } finally {
      fileStateRunning = false
      if (fileStateAgain) {
        fileStateAgain = false
        void readFileState()
      }
    }
  }

  /** Shows `target` in the existing or reused window `window`. */
  function showIn(window: BrowserWindow, target: DocumentWindowTarget): void {
    const windowId = ids.get(window)
    if (windowId === undefined) return
    if (target.kind === 'file') {
      // The renderer's `openPaths` shows a file it has open, or opens it. A Revit file goes to the
      // Revit import and an AutoCAD drawing to the DWG route, never held by a window.
      if (isDocumentPath(target.path)) registry.claim(windowId, target.path)
      options.pushFiles(window, [target.path])
    } else if (target.kind !== 'home') queueOf(windowId).push(target)
    front(window)
  }

  const api: DocumentWindows = {
    registry,
    attach(window, windowId, visible, target) {
      ids.set(window, windowId)
      byId.set(windowId, window)
      if (visible) registry.add(windowId, target)
      window.on('focus', () => {
        focusOrder = [window, ...focusOrder.filter((other) => other !== window)]
      })
      window.on('page-title-updated', (event) => {
        // The renderer names the window (`setTitle`); the page's own title is not it. Nor while
        // the title carries the edited mark (Windows, Linux).
        if (registry.get(windowId)?.title !== undefined || edited.has(windowId))
          event.preventDefault()
      })
      window.on('closed', () => {
        ids.delete(window)
        byId.delete(windowId)
        targetQueues.delete(windowId)
        edited.delete(windowId)
        focusOrder = focusOrder.filter((other) => other !== window)
        registry.remove(windowId)
        changed()
      })
      changed()
    },
    reveal(window, target) {
      const windowId = ids.get(window)
      if (windowId === undefined) return
      registry.retarget(windowId, target)
      changed()
    },
    idOf: (window) => ids.get(window),
    windowOf: (windowId) => alive(byId.get(windowId)),
    fromContents,
    all: () => [...ids.keys()].filter((window) => !window.isDestroyed()),
    documentWindows,
    mostRecent,
    focused: () => focusedWindow(),
    open(target, focused, trigger = 'user') {
      const focusedId = (() => {
        const window = focused ?? focusedWindow()
        return window ? ids.get(window) : undefined
      })()
      const placement = registry.placeOpen(target, focusedId)
      if (placement.kind !== 'new') {
        const window = alive(byId.get(placement.windowId))
        if (window) {
          if (placement.kind === 'reuse') registry.retarget(placement.windowId, target)
          showIn(window, target)
          changed()
          return placement
        }
      }
      if (options.mayOpenNew && !options.mayOpenNew(trigger, target)) {
        console.warn(
          `${APP_NAME}: refused a new window (${trigger}) for ${JSON.stringify(target)}: too many windows opened at once.`,
        )
        return { kind: 'new', windowId: '' }
      }
      const window = options.openNew(target)
      return { kind: 'new', windowId: ids.get(window) ?? '' }
    },
    openPaths(paths, trigger = 'system') {
      for (const path of paths) api.open({ kind: 'file', path }, undefined, trigger)
    },
    assignFlush: (listening, only) => assignFlush(registry, listening, only),
    summaries,
    async unwrittenFilesByWindow() {
      const byWindow = new Map<BrowserWindow, string[]>()
      const paths = (await options.unwrittenFiles?.()) ?? []
      for (const [windowId, files] of registry.windowsForFiles(paths)) {
        const window = alive(byId.get(windowId))
        if (window) byWindow.set(window, files)
      }
      return byWindow
    },
    onChange(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    refreshFileState: () => scheduleFileState(),
    isEdited: (window) => {
      const windowId = ids.get(window)
      return windowId !== undefined && edited.has(windowId)
    },
  }

  /** The registered window of a renderer's request, or undefined (the hidden window, a stranger). */
  const sender = (contents: WebContents) => {
    const window = fromContents(contents)
    return window && registered(window) ? window : undefined
  }
  const objectOf = (value: unknown) =>
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
  const text = (value: unknown) => (typeof value === 'string' ? value : undefined)

  /** A reported state, checked: nothing the renderer sent is taken on trust. */
  function stateOf(value: unknown): DocumentWindowState | null {
    const state = objectOf(value)
    if (!state || !Array.isArray(state.documents)) return null
    const documents = state.documents.flatMap((item) => {
      const document = objectOf(item)
      const kind = text(document?.kind)
      const libraryId = text(document?.libraryId)
      if (!kind || !libraryId) return []
      const filePath = text(document?.filePath)
      return [{ kind, libraryId, ...(filePath ? { filePath } : {}) }]
    })
    const workspaceId = text(state.workspaceId)
    const projectId = text(state.projectId)
    const title = text(state.title)
    const activeDocumentId = text(state.activeDocumentId)
    return {
      documents,
      empty: state.empty === true,
      ...(workspaceId ? { workspaceId } : {}),
      ...(projectId ? { projectId } : {}),
      ...(title ? { title } : {}),
      ...(activeDocumentId ? { activeDocumentId } : {}),
    }
  }

  ipcMain.on(C.report, (event, value: unknown) => {
    const window = sender(event.sender)
    const state = stateOf(value)
    if (!window || !state) return
    const windowId = ids.get(window)!
    const before = registry.get(windowId)?.documents ?? []
    registry.update(windowId, state)
    // DW7: every file the window shows now and did not before goes to the system's recent list.
    if (options.addRecentDocument)
      for (const path of newlyOpenedFiles(before, state.documents, platform))
        options.addRecentDocument(path)
    changed()
  })
  ipcMain.on(C.setTitle, (event, value: unknown) => {
    const window = sender(event.sender)
    const title = text(value)
    if (!window || title === undefined) return
    const windowId = ids.get(window)!
    const entry = registry.get(windowId)
    if (entry) registry.update(windowId, { ...entry, title })
    applyTitle(window, windowId)
    changed()
  })
  ipcMain.handle(C.open, (event, value: unknown): DocumentWindowPlacement => {
    const target = parseTarget(value)
    if (!target) throw new Error('Not a window target.')
    // The hidden window places nothing: an open there (an agent's, a route's) would reveal and
    // reload that very window or make one nobody asked for. It opens in itself.
    const window = fromContents(event.sender)
    if (window && !registered(window)) return { kind: 'reuse', windowId: ids.get(window) ?? '' }
    return api.open(target, sender(event.sender), 'renderer')
  })
  ipcMain.on(C.newWindow, () => void api.open({ kind: 'home' }))
  ipcMain.on(C.close, (event) => sender(event.sender)?.close())
  ipcMain.on(C.focus, (_event, windowId: unknown) => {
    const window = typeof windowId === 'string' ? api.windowOf(windowId) : undefined
    if (window && registered(window)) front(window)
  })
  ipcMain.handle(C.list, (event) => summaries(fromContents(event.sender)))
  ipcMain.handle(C.claimFile, (event, path: unknown): DocumentFileClaim => {
    const window = sender(event.sender)
    if (typeof path !== 'string' || !window) return { granted: true }
    const answer = registry.claim(ids.get(window)!, path)
    if (answer.granted) return answer
    // Held by another window: it comes forward with the file shown (DW2).
    const holder = alive(byId.get(answer.windowId))
    if (holder) showIn(holder, { kind: 'file', path })
    return answer
  })
  ipcMain.on(C.releaseFile, (event, path: unknown) => {
    const window = sender(event.sender)
    if (window && typeof path === 'string') registry.release(ids.get(window)!, path)
  })
  ipcMain.on(C.listenOpenTarget, (event, listens: unknown) => {
    const window = fromContents(event.sender)
    const windowId = window ? ids.get(window) : undefined
    if (windowId === undefined) return
    const contents = event.sender
    queueOf(windowId).listen(
      listens === true
        ? (target) => !contents.isDestroyed() && contents.send(C.openTarget, target)
        : null,
    )
  })

  return api
}
