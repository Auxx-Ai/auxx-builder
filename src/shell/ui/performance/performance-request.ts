/**
 * Whether the Performance window is open, from any app's Help › Performance and from the status
 * bar's lag dot: the action tables call `requestPerformance` (a toggle), the lag dot
 * `openPerformance` (only opens, and expands a collapsed window), and one host
 * (`./performance-host.tsx`, mounted with the router beside the About host) shows the shared window
 * over whichever app is open. The state lives here, so a request made before the host mounts is
 * kept. The window closes when the app switches: the host reports each app it shows through
 * `showPerformanceApp`.
 *
 * It also keeps when the window last showed the lags, so the lag dot shows only lags kept since
 * (TEL6: "a small dot … until the panel is opened"). Small and free of React and the window's chunk,
 * so the action tables can import it.
 */
import type { LagSnapshot } from '../../../telemetry'

/** The window's request state: open, and whether an open asked a collapsed window to expand. */
export interface PerformanceWindowState {
  open: boolean
  expand: boolean
}

const CLOSED: PerformanceWindowState = Object.freeze({ open: false, expand: false })

let state: PerformanceWindowState = CLOSED
/** The app the host last showed; null before it first does. */
let shownApp: string | null = null
const listeners = new Set<() => void>()

function set(next: PerformanceWindowState): void {
  if (next.open === state.open && next.expand === state.expand) return
  state = next
  for (const listener of [...listeners]) listener()
}

/** Help › Performance in every app: opens the window, or closes it when open. */
export function requestPerformance(): void {
  set(state.open ? CLOSED : { open: true, expand: false })
}

/** The lag dot: opens the window, and expands it if it is collapsed; never closes it. */
export function openPerformance(): void {
  set({ open: true, expand: true })
}

/** Closes the window (its ×, an app switch). */
export function closePerformance(): void {
  set(CLOSED)
}

/** The window expanded as `openPerformance` asked: the request is done. */
export function takePerformanceExpand(): void {
  if (state.expand) set({ ...state, expand: false })
}

/** The host shows `app` (the route's app): a switch to another app closes the window. */
export function showPerformanceApp(app: string): void {
  const before = shownApp
  shownApp = app
  if (before !== null && before !== app) closePerformance()
}

export function performanceWindowState(): PerformanceWindowState {
  return state
}

/** Calls `listener` when the window's state changes; returns the unsubscribe. */
export function subscribePerformanceWindow(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// ---- Seen lags (the lag dot) -----------------------------------------------------------------------

/** Epoch ms of the last time the window showed this session's lags; 0 before it first opens. */
let seenUntil = 0
const seenListeners = new Set<() => void>()

/** The window showed every lag kept up to `now` (epoch ms). */
export function markLagsSeen(now: number = Date.now()): void {
  if (now <= seenUntil) return
  seenUntil = now
  for (const listener of [...seenListeners]) listener()
}

/** Calls `listener` when lags are marked seen; returns the unsubscribe. */
export function subscribeLagsSeen(listener: () => void): () => void {
  seenListeners.add(listener)
  return () => {
    seenListeners.delete(listener)
  }
}

/** Whether any of `lags` was kept after the window last showed them. */
export function hasUnseenLags(lags: readonly Pick<LagSnapshot, 'time'>[]): boolean {
  return lags.some((lag) => lag.time > seenUntil)
}

/** Tests only: forgets the seen time, the shown app and the window's state. */
export function resetPerformanceRequestForTests(): void {
  seenUntil = 0
  shownApp = null
  state = CLOSED
}
