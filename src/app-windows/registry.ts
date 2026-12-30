/**
 * The app's windows (tile windows plan, TW1 and TW11; brief, case 1): the main window and every
 * tile window the main renderer opened, all drawn by one renderer. App-wide listeners (keyboard
 * shortcuts and chords, Escape, the pointerdown and click flushes, focus tracking) attach to each
 * of them through `listenAppWindows`, never to the global `window` alone.
 *
 * The main window is the global `window`, there from the first read (modules that listen at load,
 * before the app starts, see it too); in Node there is none. A tile window is added by the code
 * that opens it, which removes it when it closes.
 */

const added: Window[] = []
const listeners = new Set<() => void>()
let snapshot: readonly Window[] | null = null
/** The main window `snapshot` was built with (a test may stub the global). */
let snapshotMain: Window | undefined

const changed = () => {
  snapshot = null
  for (const listener of [...listeners]) listener()
}

/** The main window: the global `window`, or undefined outside a browser. */
export function mainWindow(): Window | undefined {
  return typeof window === 'undefined' ? undefined : window
}

/** The app window the person used last (`noteAppWindowUse`); undefined before any use. */
let lastUsed: Window | undefined

/**
 * Every app window, the main window first, then the tile windows in the order they were added.
 * The same array between changes (safe for `useSyncExternalStore`).
 */
export function appWindows(): readonly Window[] {
  const main = mainWindow()
  if (!snapshot || main !== snapshotMain) {
    snapshotMain = main
    snapshot = Object.freeze(main ? [main, ...added] : [...added])
  }
  return snapshot
}

/**
 * Adds a tile window; the returned function removes it (once; later calls do nothing). Adding the
 * main window or a window already added changes nothing and returns a function that does nothing.
 */
export function addAppWindow(win: Window): () => void {
  if (win === mainWindow() || added.includes(win)) return () => {}
  added.push(win)
  changed()
  let removed = false
  return () => {
    if (removed) return
    removed = true
    const index = added.indexOf(win)
    if (index < 0) return
    added.splice(index, 1)
    if (lastUsed === win) lastUsed = undefined
    changed()
  }
}

/** Calls `listener` after every addition or removal; the returned function unsubscribes. */
export function subscribeAppWindows(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Notes that the person used window `win` (it took the focus, or a press or key went to it), for
 * `focusedAppWindow` where more than one document reports the focus (a window losing it and one
 * taking it in the same turn, or a test driver that keeps every page focused).
 */
export function noteAppWindowUse(win: Window): void {
  lastUsed = win
}

/**
 * The app window whose document has the focus (a tile window's after a view there was used), the
 * one used last where several report it; the main window when none has it (the app in the
 * background), undefined outside a browser.
 */
export function focusedAppWindow(): Window | undefined {
  const focused = appWindows().filter((win) => win.document.hasFocus())
  return (lastUsed && focused.includes(lastUsed) ? lastUsed : focused[0]) ?? mainWindow()
}
