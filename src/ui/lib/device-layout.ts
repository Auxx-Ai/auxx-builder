import { useContext, useSyncExternalStore } from 'react'
import { mainWindow } from '../../app-windows/registry'
import { TileWindowContext } from '../../app-windows/tile-window-context'
import { PHONE_MAX_WIDTH_PX } from '../../config/editor-policy'

/**
 * Which layout the window gets (phone and tablet layout):
 * - `phone`: a narrow window, or a touch window too low for the desktop frame (a phone on its side)
 * - `tablet`: any other window whose primary pointer is a finger
 * - `desktop`: everything else.
 *
 * One rule for React (`useDeviceLayout`), handlers (`deviceLayout`) and CSS: the root element
 * carries it as `data-device`. Layout reads this; whether a control is being touched right now is
 * `pointer-kind.ts`.
 *
 * It is the main window's: a popped-out tile's window is always `desktop` (it has no dock or phone
 * header), which the hook reads from its context and `mirror-styles.ts` keeps off its root.
 */
export type DeviceLayout = 'phone' | 'tablet' | 'desktop'

/** A touch window at most this high is a phone on its side. */
export const PHONE_MAX_HEIGHT_PX = 500

export function deviceLayoutOf(window: {
  width: number
  height: number
  coarse: boolean
}): DeviceLayout {
  if (window.width <= PHONE_MAX_WIDTH_PX) return 'phone'
  if (!window.coarse) return 'desktop'
  return window.height <= PHONE_MAX_HEIGHT_PX ? 'phone' : 'tablet'
}

/**
 * How far a page moves right to stand clear of the toolbar column of a phone on its side, over the
 * page's own fit margin, CSS px; 0 in every other layout, where the bar lies along the bottom.
 */
const PHONE_SIDE_BAR_PX = 40
export const sideBarInsetPx = (
  layout: DeviceLayout,
  window: { width: number; height: number },
): number => (layout === 'phone' && window.width > window.height ? PHONE_SIDE_BAR_PX : 0)

const QUERIES = [
  `(max-width: ${PHONE_MAX_WIDTH_PX}px)`,
  `(max-height: ${PHONE_MAX_HEIGHT_PX}px)`,
  '(pointer: coarse)',
]

/** The main window's width, CSS px; 0 outside a browser. */
export const mainWindowWidth = (): number => mainWindow()?.innerWidth ?? 0

/** `sideBarInsetPx` of the main window now. */
export const sideBarInsetNow = (): number => {
  const win = mainWindow()
  return win
    ? sideBarInsetPx(deviceLayout(), { width: win.innerWidth, height: win.innerHeight })
    : 0
}

function read(): DeviceLayout {
  const win = mainWindow()
  if (!win?.matchMedia) return 'desktop'
  return deviceLayoutOf({
    width: win.innerWidth,
    height: win.innerHeight,
    coarse: win.matchMedia('(pointer: coarse)').matches,
  })
}

let current: DeviceLayout | null = null
const listeners = new Set<() => void>()

/** The layout right now, watching the window from its first read. */
export function deviceLayout(): DeviceLayout {
  if (current) return current
  current = read()
  if (typeof window === 'undefined' || !window.matchMedia) return current
  const publish = () => {
    document.documentElement.dataset.device = current ?? 'desktop'
  }
  publish()
  const update = () => {
    const next = read()
    if (next === current) return
    current = next
    publish()
    listeners.forEach((listener) => listener())
  }
  for (const query of QUERIES) window.matchMedia(query).addEventListener('change', update)
  return current
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The layout of the window the component renders in, re-rendering when it changes. */
export function useDeviceLayout(): DeviceLayout {
  const main = useSyncExternalStore(subscribe, deviceLayout, () => 'desktop' as const)
  return useContext(TileWindowContext) ? 'desktop' : main
}

export const usePhone = (): boolean => useDeviceLayout() === 'phone'
