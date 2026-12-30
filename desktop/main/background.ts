/**
 * The desktop app keeps running after its last window closes (headless document tools; owner
 * decision 3 of October 19): for everyone, not a setting. It stays in the menu bar (macOS) or the
 * system tray (Windows) with a hidden window that serves agents: that window loads the app like any
 * other, so it lends the agent tools to the desktop MCP endpoint (while "Allow AI agents" is on,
 * unchanged) and joins the person's user room, where its in-app runner works on closed library
 * documents. Open Auxx Builder (the tray, the Dock, a second launch, a file to open) shows a window
 * again; Quit from the tray or the app menu ends the app.
 *
 * The app also starts in the background, with no window shown, when the stdio shim starts it for
 * an agent (`BACKGROUND_ARGUMENT`, `desktop/agent-shim/launch.ts`).
 *
 * This module is the decision logic only, over windows it is given, so `background.test.ts` runs it
 * without Electron; `main.ts` wires it to `BrowserWindow`, `Tray` and the app's events.
 */

import { bringToFront } from './window-presence.ts'

/** The argument that starts the app in the background (no window shown). */
export const BACKGROUND_ARGUMENT = '--background'

/**
 * Where the hidden window starts: the Estimator's start page, which restores no design and draws
 * no 3D view, so a window nobody sees costs little.
 */
export const BACKGROUND_PATH = '/estimator'

/** What the keeper needs of a window. */
export interface KeptWindow {
  isDestroyed(): boolean
  isVisible(): boolean
  show(): void
  focus(): void
  close(): void
  isMinimized(): boolean
  restore(): void
}

export type WindowRole = 'visible' | 'background'

/**
 * `T` is what a new window opens on (document windows: a `DocumentWindowTarget`); the keeper only
 * hands it through.
 */
export interface WindowKeeperOptions<W extends KeptWindow, T = never> {
  /**
   * Makes a window: shown when ready (`visible`), or never shown (`background`); a visible one
   * starts on `target` when given.
   */
  create(role: WindowRole, target?: T): W
  /**
   * Turns the hidden window into the window the person sees: its documents written, the app's
   * start page (or `target`'s) loaded (the hidden one shows the Estimator's), shown.
   */
  reveal(window: W, target?: T): void
  /** Told whether a window is shown (the Dock icon follows it on macOS). */
  onVisibility?(visible: boolean): void
}

export interface WindowKeeper<W extends KeptWindow, T = never> {
  /**
   * The window the app's documents and agents are served from: the most recent visible one, else
   * the hidden one.
   */
  main(): W | undefined
  /** At launch: a visible window, or a hidden one with `BACKGROUND_ARGUMENT`. */
  start(argv: readonly string[]): W
  /**
   * Open Auxx Builder (the tray, the Dock, a second launch, a file to open): brings a visible
   * window to the front, else shows the hidden one (`reveal`), else makes one.
   */
  open(): W
  /**
   * A new window on `target` (document windows, DW2): the hidden one revealed with it when no
   * window is visible, else a new visible window.
   */
  openNew(target?: T): W
  /** A window was shown (the hidden one shows itself for a consent question): it counts as open. */
  shown(window: W): void
  /** A window closed: with none left and no quit under way, a hidden window takes over. */
  closed(window: W): void
  /** A quit began (the tray's Quit, the app menu's, an update): no hidden window replaces the last. */
  beginQuit(): void
  readonly quitting: boolean
  /** The role of `window`, or undefined when it is not one of the keeper's. */
  roleOf(window: W): WindowRole | undefined
}

/**
 * Adjustable policy: macOS sends `activate` when the app launches; after a launch in the
 * background, an `activate` this soon is that one, not the person clicking the Dock icon.
 */
export const BACKGROUND_ACTIVATE_GRACE_MS = 2000

/** Whether an `activate` at `now` opens a window: not the launch's own after a background start. */
export const activateOpens = (background: boolean, readyAt: number, now: number): boolean =>
  !background || now - readyAt > BACKGROUND_ACTIVATE_GRACE_MS

/** Whether the app was started for an agent, in the background. */
export const startsInBackground = (argv: readonly string[]): boolean =>
  argv.includes(BACKGROUND_ARGUMENT)

export function createWindowKeeper<W extends KeptWindow, T = never>(
  options: WindowKeeperOptions<W, T>,
): WindowKeeper<W, T> {
  /** Every window the keeper made, oldest first, with its role. */
  const windows = new Map<W, WindowRole>()
  let quitting = false
  let lastVisible: boolean | null = null

  const live = (role?: WindowRole) =>
    [...windows].filter(
      ([window, kept]) => !window.isDestroyed() && (role === undefined || kept === role),
    )
  const tellVisibility = () => {
    const visible = live('visible').length > 0
    if (visible === lastVisible) return
    lastVisible = visible
    options.onVisibility?.(visible)
  }
  const make = (role: WindowRole, target?: T) => {
    const window = target === undefined ? options.create(role) : options.create(role, target)
    windows.set(window, role)
    tellVisibility()
    return window
  }
  const front = (window: W) => bringToFront(window)

  const revealHidden = (hidden: W, target?: T) => {
    windows.set(hidden, 'visible')
    if (target === undefined) options.reveal(hidden)
    else options.reveal(hidden, target)
    front(hidden)
    tellVisibility()
    return hidden
  }

  const keeper: WindowKeeper<W, T> = {
    main() {
      const visible = live('visible').at(-1)
      return (visible ?? live().at(-1))?.[0]
    },
    start(argv) {
      return make(startsInBackground(argv) ? 'background' : 'visible')
    },
    open() {
      const visible = live('visible').at(-1)?.[0]
      if (visible) {
        front(visible)
        return visible
      }
      const hidden = live('background').at(-1)?.[0]
      if (!hidden) return make('visible')
      return revealHidden(hidden)
    },
    openNew(target) {
      const hidden = live('visible').length ? undefined : live('background').at(-1)?.[0]
      if (hidden) return revealHidden(hidden, target)
      return make('visible', target)
    },
    shown(window) {
      if (windows.get(window) === 'background') {
        windows.set(window, 'visible')
        tellVisibility()
      }
    },
    closed(window) {
      windows.delete(window)
      if (!quitting && live().length === 0) make('background')
      else tellVisibility()
    },
    beginQuit() {
      quitting = true
    },
    get quitting() {
      return quitting
    },
    roleOf: (window) => windows.get(window),
  }
  return keeper
}
