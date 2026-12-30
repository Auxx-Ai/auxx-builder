/**
 * Document windows: on desktop a project, or a document outside any project, has an app window of
 * its own, each with its own renderer (DW3). This is the platform-neutral side the shell and the
 * apps see (`Platform.documentWindows`, desktop only); the desktop platform makes it over the
 * preload bridge's `windows`, and the main process keeps the registry
 * (`desktop/main/document-windows.ts`, rules in `document-windows-policy.ts`).
 *
 * Types and small pure helpers (the start URL's form): the main process compiles against them through
 * `src/platform/desktop/bridge-types.ts`.
 */

/** A document a window holds: a library entry, with the file it is written to on desktop. */
export interface DocumentWindowDocument {
  /** The library kind (`design`, `pdf`, `estimate`, …); `pdf` for a project's Sheets tab. */
  readonly kind: string
  /** The library entry's id (a project's Sheets tab reports the project's id). */
  readonly libraryId: string
  /** The file the document is linked to (absolute path), if any. */
  readonly filePath?: string
}

/** What a window shows, as its renderer reports it whenever it changes. */
export interface DocumentWindowState {
  /** The window's active workspace (DW11, WS6): `personal` or a team workspace's id. */
  readonly workspaceId?: string
  /** The project the window shows (`shownProject()`), if any. */
  readonly projectId?: string
  /** Every document the window's apps have open (every app, shown or kept hidden). */
  readonly documents: readonly DocumentWindowDocument[]
  /** Home with nothing open: DW2 reuses an empty focused window for the next open. */
  readonly empty: boolean
  /** `<project or document> — Auxx Builder` (DW-2 sets it on the native window). */
  readonly title?: string
  /**
   * The library id of the document the focused tab shows, if any (the represented file of a window
   * with several documents: what a loose window reopens on). Absent: the first document.
   */
  readonly activeDocumentId?: string
}

/**
 * What a window opens or is asked to show. `project`: the project's window (DW1), at `documentId`
 * when given. `document`: a library entry; a member of `projectId` opens in the project's window.
 * `file`: an `.auxx` or `.pdf` file on disk. `home`: a new window on Home (New window, DW9).
 */
export type DocumentWindowTarget =
  | {
      readonly kind: 'project'
      readonly projectId: string
      readonly documentId?: string
      readonly documentKind?: string
    }
  | {
      readonly kind: 'document'
      readonly libraryId: string
      readonly documentKind: string
      readonly projectId?: string
    }
  | { readonly kind: 'file'; readonly path: string }
  | {
      readonly kind: 'home'
      /**
       * New design, New PDF, New estimate (the Dock menu, the Jump List's tasks): the new window
       * starts that kind's new document instead of resting on Home.
       */
      readonly create?: DocumentWindowNewKind
      /**
       * A restored window whose file is gone: its path, for the notice on Home (`auxxMissing`).
       */
      readonly missing?: string
    }

/** What a window made by New design, New PDF or New estimate starts. */
export type DocumentWindowNewKind = 'design' | 'pdf' | 'estimate'

/** One open document window, for the in-app Windows section. */
export interface DocumentWindowSummary {
  readonly windowId: string
  readonly title: string
  /** This renderer's own window. */
  readonly current: boolean
}

/**
 * The recent projects a window reports for the native menus (the Dock menu, the Jump List's Recent
 * projects, the tray): the library's projects shown most recently, newest first, with their names,
 * gone ones left out. Recent files are the main process's own list.
 */
export interface DocumentWindowRecentReport {
  readonly projects: readonly { readonly id: string; readonly name: string }[]
}

/** Where `openInNewWindow` / a claim went (`placeOpen`'s answer). */
export type DocumentWindowPlacement =
  /** Already open there: that window came forward with the document. */
  | { readonly kind: 'existing'; readonly windowId: string }
  /** The focused window was empty and opens it. */
  | { readonly kind: 'reuse'; readonly windowId: string }
  /** A new window was made for it. */
  | { readonly kind: 'new'; readonly windowId: string }

/** The answer to `claimFile`: this window may open the file, or another holds it (DW2). */
export type DocumentFileClaim =
  | { readonly granted: true }
  /** `windowId` holds the file; it was brought forward with the file shown. */
  | { readonly granted: false; readonly windowId: string }

/** The desktop app's document windows, as the renderer sees them (`Platform.documentWindows`). */
export interface DocumentWindowHost {
  /** This window's id in the registry (`w1`, `w2`, …). */
  readonly windowId: string
  /**
   * What the window was opened on, read from its start URL (`documentWindowStart`): a file to
   * open, or `home` (no "Open the last document at startup"); null for the launch window.
   */
  readonly start: DocumentWindowStart | null
  /** Reports what the window shows (deduplicated; `window-state.ts` calls it). */
  report(state: DocumentWindowState): void
  /** Sets the native window's title (`DW-2` decides what it reads). */
  setTitle(title: string): void
  /** Opens `target` by DW2: its window, the focused empty one, or a new one. */
  openInNewWindow(target: DocumentWindowTarget): Promise<DocumentWindowPlacement>
  /** A new window on Home (⇧⌘N, DW9). */
  newWindow(): void
  /** Closes this window, its files written first (DW13). */
  closeWindow(): void
  /** Brings window `windowId` to the front. */
  focusWindow(windowId: string): void
  /** The open document windows, at once and whenever they open, close or retitle. */
  onWindowsChanged(listener: (windows: readonly DocumentWindowSummary[]) => void): () => void
  /** Before opening a file from inside the app: may this window, or does another hold it? */
  claimFile(path: string): Promise<DocumentFileClaim>
  /** A claimed file did not open after all (an error, a refusal). */
  releaseFile(path: string): void
  /**
   * A target the main process sends this window to show (another window's open placed here, an
   * empty window reused). The shell routes it; returns the unsubscribe.
   */
  onOpenTarget(listener: (target: DocumentWindowTarget) => void): () => void
  /**
   * Tells the main process "Open the last document at startup" (H15), which also decides whether
   * the session's windows reopen at the next launch.
   */
  setRestoreAtStartup?(on: boolean): void
  /**
   * Reports the recent projects for the native menus (deduplicated; nothing with an older preload).
   */
  reportRecent?(report: DocumentWindowRecentReport): void
}

/** What a window's start URL asks for (`DOCUMENT_WINDOW_QUERY`). */
export type DocumentWindowStart =
  | { kind: 'file'; path: string }
  | { kind: 'home'; create?: DocumentWindowNewKind; missing?: string }

/** `auxxStart` of a window made to start a new document: `new-design` and so on. */
const NEW_START_PREFIX = 'new-'
const NEW_KINDS: readonly DocumentWindowNewKind[] = ['design', 'pdf', 'estimate']

/**
 * The start URL's query (contract of `DW-1`): `auxxWindow=<windowId>` on every document window the
 * registry makes; `auxxOpen=<path>` (URI-encoded) on `/` for a window made for a file;
 * `auxxStart=home` for a window on Home that must not open the last document (New window);
 * `auxxStart=new-design`, `new-pdf` or `new-estimate` for one that starts that kind's new document
 * (the Dock menu's and the Jump List's New design, New PDF, New estimate). A window made for a
 * library target starts on that target's own route (`documentWindowRoute`), so it never shows Home
 * first.
 */
export const DOCUMENT_WINDOW_QUERY = Object.freeze({
  window: 'auxxWindow',
  open: 'auxxOpen',
  start: 'auxxStart',
  /** The workspace a restored window was in. */
  workspace: 'auxxWorkspace',
  /** The file a restored window was showing, gone since (its window starts on Home). */
  missing: 'auxxMissing',
})

/** The start of a window from its URL's search string; null when it names none. */
export function documentWindowStart(search: string): DocumentWindowStart | null {
  const query = new URLSearchParams(search)
  const path = query.get(DOCUMENT_WINDOW_QUERY.open)
  if (path) return { kind: 'file', path }
  const start = query.get(DOCUMENT_WINDOW_QUERY.start)
  const missing = query.get(DOCUMENT_WINDOW_QUERY.missing)
  if (start === 'home') return missing ? { kind: 'home', missing } : { kind: 'home' }
  const create = start?.startsWith(NEW_START_PREFIX)
    ? NEW_KINDS.find((kind) => start === `${NEW_START_PREFIX}${kind}`)
    : undefined
  if (create) return { kind: 'home', create }
  return null
}

/**
 * The workspace a window was restored in (`auxxWorkspace`), or null. *Follow-up:* the workspace
 * switcher's first workspace of a window (WS6) does not read it yet.
 */
export function documentWindowWorkspace(search: string): string | null {
  return new URLSearchParams(search).get(DOCUMENT_WINDOW_QUERY.workspace) || null
}

/** Library kinds with a plain route of their own (`/<kind>/$id`, and `/project/$pid/<kind>/$id`). */
const ROUTED_KINDS: ReadonlySet<string> = new Set([
  'design',
  'pdf',
  'board',
  'estimate',
  'cost-book',
  'guide',
])
const PROJECT_ROUTED_KINDS: ReadonlySet<string> = new Set(['design', 'pdf', 'board', 'estimate'])

/**
 * The app route a window made for `target` starts on: a project's (`/project/<pid>`, or a member's
 * `/project/<pid>/<kind>/<id>`), a loose document's (`/<kind>/<id>`); `/` for a file, Home or a
 * kind without a route of its own.
 */
export function documentWindowRoute(target: DocumentWindowTarget): string {
  const part = encodeURIComponent
  if (target.kind === 'project') {
    if (target.documentId && target.documentKind && PROJECT_ROUTED_KINDS.has(target.documentKind))
      return `/project/${part(target.projectId)}/${target.documentKind}/${part(target.documentId)}`
    return `/project/${part(target.projectId)}`
  }
  if (target.kind === 'document') {
    if (target.projectId && PROJECT_ROUTED_KINDS.has(target.documentKind))
      return `/project/${part(target.projectId)}/${target.documentKind}/${part(target.libraryId)}`
    if (ROUTED_KINDS.has(target.documentKind))
      return `/${target.documentKind}/${part(target.libraryId)}`
  }
  return '/'
}

/**
 * The path and query (no origin) a window made for `target` loads; `workspaceId` is a restored
 * window's workspace.
 */
export function documentWindowStartPath(
  windowId: string,
  target: DocumentWindowTarget | null,
  options: { workspaceId?: string } = {},
): string {
  const query = new URLSearchParams({ [DOCUMENT_WINDOW_QUERY.window]: windowId })
  if (target?.kind === 'file') query.set(DOCUMENT_WINDOW_QUERY.open, target.path)
  if (target?.kind === 'home')
    query.set(
      DOCUMENT_WINDOW_QUERY.start,
      target.create ? `${NEW_START_PREFIX}${target.create}` : 'home',
    )
  if (target?.kind === 'home' && target.missing)
    query.set(DOCUMENT_WINDOW_QUERY.missing, target.missing)
  if (options.workspaceId) query.set(DOCUMENT_WINDOW_QUERY.workspace, options.workspaceId)
  return `${target ? documentWindowRoute(target) : '/'}?${query.toString()}`
}

/** Whether a start URL's query names a document window the registry made (`auxxWindow`). */
export function isDocumentWindowStart(search: string): boolean {
  return new URLSearchParams(search).has(DOCUMENT_WINDOW_QUERY.window)
}

let freshTaken = false
/** The page's start query, read when the module loads (the router drops it on its first redirect). */
const START_SEARCH: string = globalThis.location?.search ?? ''

/**
 * Once per page: true when this page is a document window the registry made for a target or as New
 * window, so the apps start without the tabs remembered in this browser's shared preferences (those
 * are another window's: a window made for one file must not show another window's PDF in front).
 * The launch window (no `auxxWindow`) and every later call: false.
 */
export function takeFreshWindowStart(search: string = START_SEARCH): boolean {
  if (freshTaken) return false
  freshTaken = true
  return isDocumentWindowStart(search)
}
