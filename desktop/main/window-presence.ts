/**
 * Whether the app's windows are on screen and focused: the one seam every module goes through. Free
 * of Electron so `window-presence.test.ts` runs it with `node --test`; `main.ts` adopts every
 * `BrowserWindow` the moment it is made (`browser-window-created`).
 *
 * - **Normal**: nothing changes; `bringToFront` is the restore, show and focus every module used.
 * - **Quiet** (`AUXX_DESKTOP_QUIET_WINDOWS=1`, the desktop end-to-end tests): windows stay hidden
 *   and never take focus, so a test run interrupts nothing on the person's screen. Each adopted
 *   window's `show`, `showInactive`, `hide`, `focus`, `blur`, `moveTop`, `maximize`,
 *   `unmaximize` and `setFullScreen` only change a visibility and focus the seam keeps, emitting
 *   `show`, `hide`, `focus` and `blur` as Electron would; `isVisible`, `isFocused`,
 *   `isMaximized` and `isFullScreen` read it back, and `focused()` (installed as
 *   `BrowserWindow.getFocusedWindow`) is the window focused last by the app's own calls. Bounds,
 *   titles and the edited state are the real window's. Pages still run and draw
 *   (`paintWhenInitiallyHidden`, no background throttling).
 */

/** What the seam needs of a window (a `BrowserWindow`). */
export interface PresenceWindow {
  show(): void
  showInactive(): void
  hide(): void
  focus(): void
  blur(): void
  moveTop(): void
  maximize(): void
  unmaximize(): void
  setFullScreen(flag: boolean): void
  isVisible(): boolean
  isFocused(): boolean
  isMaximized(): boolean
  isFullScreen(): boolean
  isMinimized(): boolean
  restore(): void
  isDestroyed(): boolean
  emit(event: string, ...args: unknown[]): boolean
  once(event: 'closed', listener: () => void): unknown
}

export interface WindowPresence<W extends PresenceWindow> {
  readonly quiet: boolean
  /** Follows a window just made; quiet, its presence becomes the seam's. */
  adopt(window: W): void
  /** Quiet: the window focused last by the app (null: none); otherwise null (ask Electron). */
  focused(): W | null
}

/** Brings `window` forward: out of minimized, shown, focused (quiet: only as the seam keeps it). */
export function bringToFront(
  window: Pick<PresenceWindow, 'isMinimized' | 'restore' | 'show' | 'focus'>,
): void {
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

export function createWindowPresence<W extends PresenceWindow>(quiet: boolean): WindowPresence<W> {
  let focused: W | null = null
  const event = (window: W, name: string) => {
    if (!window.isDestroyed()) window.emit(name, { preventDefault() {} })
  }
  const focus = (window: W) => {
    if (focused === window || window.isDestroyed()) return
    const previous = focused
    focused = window
    if (previous) event(previous, 'blur')
    event(window, 'focus')
  }
  const blur = (window: W) => {
    if (focused !== window) return
    focused = null
    event(window, 'blur')
  }

  return {
    quiet,
    focused: () => (focused && !focused.isDestroyed() ? focused : null),
    adopt(window) {
      if (!quiet) return
      let visible = false
      let maximized = false
      let fullScreen = false
      const reveal = () => {
        if (visible) return
        visible = true
        event(window, 'show')
      }
      Object.assign(window, {
        show() {
          reveal()
          focus(window)
        },
        showInactive: reveal,
        hide() {
          blur(window)
          if (!visible) return
          visible = false
          event(window, 'hide')
        },
        focus: () => focus(window),
        blur: () => blur(window),
        moveTop() {},
        maximize() {
          maximized = true
          reveal()
        },
        unmaximize() {
          maximized = false
        },
        setFullScreen(flag: boolean) {
          fullScreen = flag
        },
        isVisible: () => visible,
        isFocused: () => focused === window,
        isMaximized: () => maximized,
        isFullScreen: () => fullScreen,
      } satisfies Partial<PresenceWindow>)
      window.once('closed', () => {
        if (focused === window) focused = null
      })
    },
  }
}
