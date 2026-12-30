/**
 * Document windows in the shell: the commands New window, Close window and Open in new window,
 * ⌘/Ctrl W closing the window with its last tab, the opening rules of "What a window shows", the
 * window's title and the list of open windows for the workspace tile's Windows section.
 *
 * - **Desktop** (`installDocumentWindows({ kind: 'desktop', host })`): the main process's registry
 *   through `Platform.documentWindows`. A project route entered while this window shows another
 *   project, or anything at all (a loose window), goes to `host.openInNewWindow` (DW2: the window
 *   that has it, the focused empty one, or a new one; `routeProjectInWindow`); targets the main
 *   process sends this window (`onOpenTarget`) are shown here (`showTarget`).
 * - **Web** (`{ kind: 'web' }`, DW13): Open in new window opens a browser tab on the document's or
 *   project's address; when another tab has it open (`openElsewhere`, the tabs' presence locks) a
 *   notice says so instead, since a browser cannot bring the other tab forward. New window is a
 *   browser tab on Home; there is no Close window and no window list.
 * - **Nothing installed** (the Shopify embed, a test): every command is hidden.
 *
 * React-free except the list hook; the routes (`src/app/app-routes.tsx`) install it with the
 * router's navigation and the platform's library.
 */
import { useSyncExternalStore } from 'react'
import {
  type DocumentWindowHost,
  type DocumentWindowSummary,
  type DocumentWindowTarget,
  documentWindowRoute,
} from '../app-windows/document-window-host'
import { windowDocuments } from '../app-windows/window-documents'
import { shownProject } from './shown-project'

/** How the web build opens a tab and asks about the other tabs (tests pass their own). */
export interface WebWindowOpener {
  /** Opens `href` in a new browser tab. */
  openTab(href: string): void
  /** Whether another tab of this browser has `target` open (its presence lock). */
  openElsewhere(target: DocumentWindowTarget): Promise<boolean>
}

export type DocumentWindowsMode =
  | { readonly kind: 'desktop'; readonly host: DocumentWindowHost }
  | { readonly kind: 'web'; readonly opener: WebWindowOpener }

/** What the shell gives the module (the router's navigation, the library, the toasts). */
export interface DocumentWindowsShell {
  /** Navigates this window to an address of the app. */
  navigate(href: string): void
  /** Goes to Home (`goHome`). */
  home(): void
  /** The project document `libraryId` belongs to (its home project), if any. */
  projectOf?(libraryId: string): Promise<string | null>
  /** A short notice (the web's "open in another tab"). */
  notice(message: string): void
  /** Starts a new document of `kind` (the New dialog or route); absent: Home instead. */
  create?(kind: 'design' | 'pdf' | 'estimate'): void
}

let mode: DocumentWindowsMode | null = null
let shell: DocumentWindowsShell | null = null
const listeners = new Set<() => void>()
let windows: readonly DocumentWindowSummary[] = []
let stopWindows: (() => void) | null = null
let stopTargets: (() => void) | null = null

function changed(): void {
  for (const listener of [...listeners]) listener()
}

/**
 * Installs the window commands for this page; returns the uninstall. Desktop: starts listening for
 * the open windows and for the targets the main process sends this window.
 */
export function installDocumentWindows(
  next: DocumentWindowsMode | null,
  nextShell: DocumentWindowsShell | null,
): () => void {
  stopWindows?.()
  stopTargets?.()
  stopWindows = stopTargets = null
  mode = next
  shell = nextShell
  windows = []
  pendingOpens.clear()
  echoes.clear()
  allowedHere.clear()
  if (next?.kind === 'desktop') {
    const host = next.host
    stopWindows = host.onWindowsChanged((list) => {
      windows = list
      changed()
    })
    stopTargets = host.onOpenTarget((target) => receiveTarget(target))
  }
  changed()
  return () => {
    if (mode !== next) return
    installDocumentWindows(null, null)
  }
}

/** Where the commands are offered: `desktop`, `web` or null (the embed, nothing installed). */
export function documentWindowsMode(): 'desktop' | 'web' | null {
  return mode?.kind ?? null
}

/** New window and Open in new window are offered (desktop and the web, never the embed). */
export const newWindowOffered = (): boolean => mode !== null
/** Close window and the Windows list are offered (desktop only: a browser shows its own tabs). */
export const closeWindowOffered = (): boolean => mode?.kind === 'desktop'

export function subscribeDocumentWindows(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The open document windows (desktop), this one marked `current`; empty elsewhere. */
export function openDocumentWindows(): readonly DocumentWindowSummary[] {
  return windows
}

/** The open document windows, following their changes (the workspace tile's Windows section). */
export function useOpenDocumentWindows(): readonly DocumentWindowSummary[] {
  return useSyncExternalStore(subscribeDocumentWindows, openDocumentWindows, () => windows)
}

/** Whether the commands are offered, following installs (the workspace tile). */
export function useDocumentWindowsMode(): 'desktop' | 'web' | null {
  return useSyncExternalStore(subscribeDocumentWindows, documentWindowsMode, () => null)
}

// ── Commands ───────────────────────────────────────────────────────────────────────────────────

/** New window (⇧⌘N, DW9): a window on Home; on the web a browser tab on Home. */
export function newWindow(): void {
  if (mode?.kind === 'desktop') mode.host.newWindow()
  else if (mode?.kind === 'web') mode.opener.openTab('/')
}

/** Close window (⇧⌘W, DW13): this window, its files written first. Desktop only. */
export function closeWindow(): void {
  if (mode?.kind === 'desktop') mode.host.closeWindow()
}

/** Brings window `windowId` forward (the Windows section). */
export function focusDocumentWindow(windowId: string): void {
  if (mode?.kind === 'desktop') mode.host.focusWindow(windowId)
}

/** The text of the web's notice (DW13). */
export const OPEN_IN_ANOTHER_TAB_TEXT = (what: 'project' | 'document') =>
  `This ${what} is already open in another tab. Switch to that tab to see it.`

/**
 * Open in new window (library rows, Recent rows, project rows; DW13): desktop, the window that has
 * it, an empty focused one or a new one (DW2; a member goes to its project's window); web, a
 * browser tab on its address unless another tab has it open (a notice then).
 */
export async function openInNewWindow(target: DocumentWindowTarget): Promise<void> {
  const resolved = await withProject(target)
  if (mode?.kind === 'desktop') {
    await mode.host.openInNewWindow(resolved).catch(() => undefined)
    return
  }
  if (mode?.kind !== 'web') return
  const opener = mode.opener
  if (await opener.openElsewhere(resolved).catch(() => false)) {
    shell?.notice(OPEN_IN_ANOTHER_TAB_TEXT(resolved.kind === 'project' ? 'project' : 'document'))
    return
  }
  opener.openTab(documentWindowRoute(resolved))
}

/** A document target with its home project filled in, so it opens in its project (R2). */
async function withProject(target: DocumentWindowTarget): Promise<DocumentWindowTarget> {
  if (target.kind !== 'document' || target.projectId || !shell?.projectOf) return target
  const projectId = await shell.projectOf(target.libraryId).catch(() => null)
  return projectId ? { ...target, projectId } : target
}

// ── ⌘/Ctrl W (DW13) ──────────────────────────────────────────────────────────────────────────────

/**
 * Whether the window has nothing left to show: no project's document and no loose document open
 * (a project shown with only its overview counts as nothing left; its Sheets tab reports the
 * project's id, which counts as a document).
 */
export function windowHasNoTabs(
  documents: readonly { libraryId: string }[] = windowDocuments(),
): boolean {
  return documents.length === 0
}

/** How long ⌘W waits for the apps to publish what is left after closing a tab. */
export const CLOSE_SETTLE_MS = 150

/**
 * ⌘/Ctrl W on desktop (DW13): `closeTab` closes the active tab (the app's Close), then, when the
 * window has no tab left, the window closes (its files written first by the main process). With no
 * tab to close (`closeTab` null) the window closes at once. Elsewhere only `closeTab` runs.
 */
export async function closeTabThenWindow(
  closeTab: (() => unknown) | null,
  settle: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => globalThis.setTimeout(resolve, ms)),
): Promise<void> {
  const desktop = mode?.kind === 'desktop' ? mode.host : null
  if (closeTab) {
    const before = windowDocuments().length
    await closeTab()
    if (!desktop) return
    // The apps publish their remaining documents after the close re-renders them.
    await settle(CLOSE_SETTLE_MS)
    // Nothing closed (refused, kept for unsaved changes): the window stays.
    if (before > 0 && windowDocuments().length === before) return
  }
  if (desktop && windowHasNoTabs()) desktop.closeWindow()
}

// ── Opening rules (What a window shows) ─────────────────────────────────────────────────────────

/**
 * Where a project route about to show project `projectId` belongs (desktop): `here` when this
 * window shows that project already, or shows nothing yet on its first route; else `ask`: the
 * registry decides (DW2: a project window opening another project, a loose window opening a
 * project or one of its members, an empty window whose project is open elsewhere).
 */
export function projectRoutePlacement(input: {
  projectId: string
  shownProject: string | null
  /** The page's first route (a window made for this target starts on its route). */
  firstRoute: boolean
  /** The main process asked this window to show it (`onOpenTarget`). */
  allowed: boolean
}): 'here' | 'ask' {
  if (input.allowed || input.firstRoute) return 'here'
  if (input.shownProject === input.projectId) return 'here'
  return 'ask'
}

const keyOf = (target: DocumentWindowTarget): string =>
  target.kind === 'project'
    ? `project:${target.projectId}`
    : target.kind === 'document'
      ? `document:${target.projectId ?? ''}:${target.libraryId}`
      : target.kind === 'file'
        ? `file:${target.path}`
        : 'home'

/** Projects this window was asked to show (`onOpenTarget`): their route enters without asking. */
const allowedHere = new Set<string>()
/** Opens asked of the registry now: their echo to this window (`reuse`) is not shown twice. */
const pendingOpens = new Map<string, number>()
/** Echoes still expected after the registry answered `reuse` / `existing` with this window. */
const echoes = new Map<string, number>()
/** How long an expected echo is waited for. */
const ECHO_MS = 5000

/**
 * The route guard (desktop): before a project route shows project `projectId` (at member
 * `document`), resolves `here` to go on, or `elsewhere` when another window took it (the route
 * then stays where it was). Web and the embed: always `here`.
 */
export async function routeProjectInWindow(
  projectId: string,
  document: { kind: string; id: string } | null,
  firstRoute: boolean,
): Promise<'here' | 'elsewhere'> {
  if (mode?.kind !== 'desktop') return 'here'
  const host = mode.host
  const allowed = allowedHere.delete(projectId)
  const placement = projectRoutePlacement({
    projectId,
    shownProject: shownProject(),
    firstRoute,
    allowed,
  })
  if (placement === 'here') return 'here'
  const target: DocumentWindowTarget = {
    kind: 'project',
    projectId,
    ...(document ? { documentId: document.id, documentKind: document.kind } : {}),
  }
  const key = keyOf(target)
  pendingOpens.set(key, (pendingOpens.get(key) ?? 0) + 1)
  try {
    const answer = await host.openInNewWindow(target)
    if (answer.windowId !== host.windowId) return 'elsewhere'
    // This window (an empty one reused): the registry also sends the target here; it is shown by
    // this route, so that echo is passed over.
    echoes.set(key, Date.now() + ECHO_MS)
    return 'here'
  } catch {
    return 'here'
  } finally {
    const left = (pendingOpens.get(key) ?? 1) - 1
    if (left > 0) pendingOpens.set(key, left)
    else pendingOpens.delete(key)
  }
}

/** A target the main process sent this window (`onOpenTarget`). */
function receiveTarget(target: DocumentWindowTarget): void {
  const key = keyOf(target)
  // Echo of this window's own open (`reuse`): the route is already on its way.
  if (pendingOpens.has(key)) {
    echoes.delete(key)
    return
  }
  const echo = echoes.get(key)
  if (echo !== undefined) {
    echoes.delete(key)
    if (echo >= Date.now()) return
  }
  showTarget(target)
}

/** Shows `target` in this window: its route (allowed past the guard), or Home. */
export function showTarget(target: DocumentWindowTarget): void {
  if (!shell) return
  if (target.kind === 'home') {
    // DW-5's Dock and Jump List tasks add `create` (New design, New PDF, New estimate).
    const create = (target as { create?: unknown }).create
    if ((create === 'design' || create === 'pdf' || create === 'estimate') && shell.create)
      shell.create(create)
    else shell.home()
    return
  }
  // Files reach the window through the desktop's open-file queue (`DesktopDocumentFiles`).
  if (target.kind === 'file') return
  const projectId = target.projectId
  if (projectId) allowedHere.add(projectId)
  shell.navigate(documentWindowRoute(target))
}

// ── Title (DW-2 formats it) ─────────────────────────────────────────────────────────────────────

/**
 * The window's title text: the project's name in a project window, the focused tab's name before it
 * on a project's sheet; the loose document's name outside a project; empty on Home (the main
 * process adds " — Auxx Builder" and the default).
 */
export function windowTitleText(input: {
  project: string | null | undefined
  document: string | null | undefined
  /** The shown document is the project's Sheets tab (its name is the focused sheet tab's). */
  projectSheet: boolean
}): string {
  const project = input.project?.trim() || ''
  const document = input.document?.trim() || ''
  if (project) return input.projectSheet && document ? `${document} — ${project}` : project
  return document
}

let lastTitle: string | null = null

/** Sets the native window's title (desktop), once per change. */
export function setWindowTitle(title: string): void {
  if (mode?.kind !== 'desktop' || title === lastTitle) return
  lastTitle = title
  mode.host.setTitle(title)
}

/** Test support: forgets the last title and every pending open. */
export function resetDocumentWindowsForTests(): void {
  installDocumentWindows(null, null)
  lastTitle = null
}

/** The library kinds Open in new window offers (a route of their own, or a project). */
const WINDOW_KINDS: ReadonlySet<string> = new Set([
  'design',
  'pdf',
  'board',
  'estimate',
  'cost-book',
  'guide',
])

/**
 * The window target of a library entry or recent row (`kind`, `id`): a project, a document with a
 * route of its own; null for anything else (a template, a set, a file without a library entry).
 */
export function windowTargetOf(kind: string, id: string): DocumentWindowTarget | null {
  if (kind === 'project') return { kind: 'project', projectId: id }
  if (WINDOW_KINDS.has(kind)) return { kind: 'document', libraryId: id, documentKind: kind }
  return null
}
