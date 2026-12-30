/**
 * The operating system's menus of the desktop app, as pure functions of a state object so
 * `native-menus.test.ts` runs them without Electron:
 *
 * - **Application menu** (macOS only; Windows and Linux have no menu bar): the app menu, File with
 *   New window (⇧⌘N) and Close window (⇧⌘W), Edit, View with Reload, and the Window menu (Minimize,
 *   Zoom, New window, Close window, Bring All to Front, Merge All Windows; the `windowMenu` role
 *   makes macOS list the open windows itself), then the native tab commands (DW4): Show Previous
 *   Tab (⌃⇧⇥), Show Next Tab (⌃⇥), Move Tab to New Window, Merge All Windows, Show Tab Bar and
 *   Show All Tabs, as Electron's roles so AppKit adds none of its own beside them.
 * - **Dock menu** (macOS, `app.dock.setMenu`): recent projects and documents, New window, New
 *   design, New PDF, New estimate, Open…; the system adds the open windows.
 * - **Jump List** (Windows, `app.setJumpList`): Recent projects (a custom category), the system's
 *   Recent and the Tasks, each starting the app with a launch argument (`arguments.ts`).
 *
 * The tray's menu (DW10) is `trayMenuTemplate` in `tray.ts`, from the same state.
 *
 * Accelerators: the apps' own keys stay the renderer's. ⌘N, ⌘W, ⌘R and the other `RESERVED_KEYS`
 * are not taken here except Reload (⌘R, kept free for it). ⇧⌘N and ⇧⌘W are bound by no action;
 * the renderer sees a key first, and a key it handles never reaches the menu, so the in-app
 * Windows section binding the same keys (DW9) does not open two windows.
 */
import { PDF_ONLY } from './app-edition.ts'
import type { JumpListCategory, JumpListItem, MenuItemConstructorOptions } from 'electron'
import { launchArgument, type LaunchRequest, type NewDocumentKind } from './arguments.ts'

/** An open document window, as the menus list it. */
export interface NativeMenuWindow {
  readonly windowId: string
  readonly title: string
  /** The document window focused last. */
  readonly current: boolean
}

/**
 * A recent project or document: a project of the library (by id; the renderer reports them), or a
 * file (main's recent files: designs, PDFs and project files written to disk).
 */
export type NativeRecent =
  | { readonly kind: 'project'; readonly projectId: string; readonly name: string }
  | { readonly kind: 'file'; readonly path: string; readonly name: string }

export interface NativeMenuState {
  /** The open document windows, oldest first. */
  readonly windows: readonly NativeMenuWindow[]
  /** Recent projects, newest first. */
  readonly projects: readonly NativeRecent[]
  /** Recent files, newest first. */
  readonly files: readonly NativeRecent[]
}

export const EMPTY_NATIVE_MENU_STATE: NativeMenuState = Object.freeze({
  windows: [],
  projects: [],
  files: [],
})

/** What the menus ask the app to do. */
export interface NativeMenuActions {
  /** A new window on Home. */
  newWindow(): void
  /** A new window starting a new document of `kind`. */
  newDocument(kind: NewDocumentKind): void
  /** The native open dialog, then the files by DW2. */
  openFiles(): void
  /** A recent project or file by DW2 (its window, the focused empty one, or a new one). */
  openRecent(recent: NativeRecent): void
  /** Brings window `windowId` forward. */
  focusWindow(windowId: string): void
  /** Reloads the focused window (View › Reload). */
  reload(): void
}

/** The recent items the Dock menu lists at most. */
export const DOCK_RECENT_LIMIT = 8
/** The recent items the tray menu lists at most (DW10). */
export const TRAY_RECENT_LIMIT = 5
/** The projects the Jump List's Recent projects lists at most. */
export const JUMP_LIST_PROJECT_LIMIT = 8

export const NEW_DOCUMENT_LABELS: Readonly<Record<NewDocumentKind, string>> = Object.freeze({
  design: 'New design',
  pdf: 'New PDF',
  estimate: 'New estimate',
})
const NEW_KINDS: readonly NewDocumentKind[] = PDF_ONLY ? ['pdf'] : ['design', 'pdf', 'estimate']

/**
 * The recent projects and documents together, at most `limit`: projects first, then files (the
 * two lists have no common clock), a file of the same name as a listed project left out.
 */
export function recentItems(state: NativeMenuState, limit: number): NativeRecent[] {
  const names = new Set(state.projects.map((project) => project.name))
  const files = state.files.filter((file) => !names.has(file.name.replace(/\.auxx$/i, '')))
  return [...state.projects, ...files].slice(0, limit)
}

const recentLabel = (recent: NativeRecent): string => recent.name

/** The keys of Show Previous Tab and Show Next Tab (DW4; macOS's own, Control and Tab). */
export const TAB_KEYS = Object.freeze({ previous: 'Ctrl+Shift+Tab', next: 'Ctrl+Tab' })

/** The application menu (macOS). */
export function applicationMenuTemplate(actions: NativeMenuActions): MenuItemConstructorOptions[] {
  return [
    { role: 'appMenu' },
    {
      label: 'File',
      submenu: [
        { label: 'New window', accelerator: 'Shift+CmdOrCtrl+N', click: () => actions.newWindow() },
        { type: 'separator' },
        { label: 'Close window', role: 'close', accelerator: 'Shift+CmdOrCtrl+W' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [{ label: 'Reload', accelerator: 'CmdOrCtrl+R', click: () => actions.reload() }],
    },
    // ⌘M from the roles, as every Mac app. ⌘W is the apps' Close (the renderer takes it), so
    // closing the window is ⇧⌘W. The keys are File's; shown here too, registered once.
    {
      role: 'windowMenu',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        {
          label: 'New window',
          accelerator: 'Shift+CmdOrCtrl+N',
          registerAccelerator: false,
          click: () => actions.newWindow(),
        },
        {
          label: 'Close window',
          role: 'close',
          accelerator: 'Shift+CmdOrCtrl+W',
          registerAccelerator: false,
        },
        { type: 'separator' },
        // DW4: the native tab commands. ⌃⇥ and ⌃⇧⇥ as Finder and Terminal; not ⇧⌘[ and ⇧⌘],
        // which are the PDF app's Bring to front and Send to back. `main.ts` also takes the two
        // keys in `before-input-event` (`windowTabKey`), so they switch tabs whichever way the
        // key reaches the window.
        // Electron gives these roles no label (an item would show blank): macOS's names.
        { label: 'Show Previous Tab', role: 'selectPreviousTab', accelerator: TAB_KEYS.previous },
        { label: 'Show Next Tab', role: 'selectNextTab', accelerator: TAB_KEYS.next },
        { label: 'Move Tab to New Window', role: 'moveTabToNewWindow' },
        { label: 'Merge All Windows', role: 'mergeAllWindows' },
        { type: 'separator' },
        { label: 'Show Tab Bar', role: 'toggleTabBar' },
        { label: 'Show All Tabs', role: 'showAllTabs' },
        { type: 'separator' },
        { role: 'front' },
      ],
    },
  ]
}

/** The New window, New design, New PDF and New estimate items. */
const newItems = (actions: NativeMenuActions): MenuItemConstructorOptions[] => [
  { label: 'New window', click: () => actions.newWindow() },
  ...NEW_KINDS.map(
    (kind): MenuItemConstructorOptions => ({
      label: NEW_DOCUMENT_LABELS[kind],
      click: () => actions.newDocument(kind),
    }),
  ),
]

/** The Dock menu (macOS, DW8); the system adds the open windows above it. */
export function dockMenuTemplate(
  state: NativeMenuState,
  actions: NativeMenuActions,
): MenuItemConstructorOptions[] {
  const recent = recentItems(state, DOCK_RECENT_LIMIT).map(
    (item): MenuItemConstructorOptions => ({
      label: recentLabel(item),
      click: () => actions.openRecent(item),
    }),
  )
  return [
    ...recent,
    ...(recent.length ? [{ type: 'separator' } as const] : []),
    ...newItems(actions),
    { type: 'separator' },
    { label: 'Open…', click: () => actions.openFiles() },
  ]
}

/** How a Jump List entry starts the app: the executable and the arguments before the request's. */
export interface JumpListLaunch {
  /** `process.execPath`. */
  readonly program: string
  /** The app folder in a development run (`electron <app> --new-window`); empty when packaged. */
  readonly leadingArgs: readonly string[]
  /** The executable's icon (`process.execPath`). */
  readonly iconPath?: string
}

/** One command-line argument for Windows: quoted when it has spaces or quotes. */
export const quoteWindowsArgument = (argument: string): string =>
  /[\s"]/.test(argument) ? `"${argument.replace(/(\\*)"/g, '$1$1\\"')}"` : argument

function task(
  launch: JumpListLaunch,
  title: string,
  request: LaunchRequest,
  description?: string,
): JumpListItem {
  return {
    type: 'task',
    title,
    program: launch.program,
    args: [...launch.leadingArgs, launchArgument(request)].map(quoteWindowsArgument).join(' '),
    ...(description ? { description } : {}),
    ...(launch.iconPath ? { iconPath: launch.iconPath, iconIndex: 0 } : {}),
  }
}

/**
 * The Jump List (Windows, DW8): Recent projects (only when there is one; an empty custom category
 * is an error), the system's Recent (files from `app.addRecentDocument`) and the Tasks.
 */
export function jumpListTemplate(
  state: Pick<NativeMenuState, 'projects'>,
  launch: JumpListLaunch,
): JumpListCategory[] {
  const projects = state.projects
    .flatMap((project) => (project.kind === 'project' ? [project] : []))
    .slice(0, JUMP_LIST_PROJECT_LIMIT)
  return [
    ...(projects.length
      ? [
          {
            type: 'custom' as const,
            name: 'Recent projects',
            items: projects.map((project) =>
              task(launch, project.name, { kind: 'open-project', projectId: project.projectId }),
            ),
          },
        ]
      : []),
    { type: 'recent' },
    {
      type: 'tasks',
      items: [
        task(launch, 'New window', { kind: 'new-window' }, 'Open a new window on Home'),
        ...NEW_KINDS.map((kind) =>
          task(launch, NEW_DOCUMENT_LABELS[kind], { kind: 'new-document', documentKind: kind }),
        ),
      ],
    },
  ]
}

/** The most recent projects kept from a renderer's report. */
const REPORTED_PROJECT_LIMIT = 12

/**
 * The recent projects of a renderer's report (`DocumentWindowRecentReport`, sent over
 * `auxx:windows:report-recent`), checked: anything malformed is left out.
 */
export function recentProjectsFromReport(value: unknown): NativeRecent[] {
  const projects =
    typeof value === 'object' && value !== null ? (value as { projects?: unknown }).projects : null
  if (!Array.isArray(projects)) return []
  const seen = new Set<string>()
  const out: NativeRecent[] = []
  for (const project of projects) {
    if (typeof project !== 'object' || project === null) continue
    const { id, name } = project as { id?: unknown; name?: unknown }
    if (typeof id !== 'string' || !id || typeof name !== 'string' || !name || seen.has(id)) continue
    seen.add(id)
    out.push({ kind: 'project', projectId: id, name })
    if (out.length === REPORTED_PROJECT_LIMIT) break
  }
  return out
}
