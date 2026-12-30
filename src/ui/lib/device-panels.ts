import { type DeviceLayout, deviceLayout, mainWindowWidth } from './device-layout'

/**
 * The side panels of an app's frame on a phone or a tablet (phone and tablet layout, PT2, PT7):
 * they cover or squeeze the document there, so a document starts with it in view and one panel
 * is open at a time. A desktop window keeps its saved panels.
 */
export interface FramePanels {
  leftOpen: boolean
  rightOpen: boolean
}

/** Narrower than this a tablet has no room for a panel beside the document at the start. */
const TABLET_ONE_PANEL_PX = 900
/** Narrower than this a tablet shows one panel at a time: the builder, the PDF app and the Estimator. */
export const TABLET_TWO_PANELS_PX = 1200

/** How many side panels fit beside the document. */
export function panelRoom(layout: DeviceLayout, width: number): 0 | 1 | 2 {
  if (layout === 'desktop') return 2
  if (layout === 'phone' || width < TABLET_ONE_PANEL_PX) return 0
  return width < TABLET_TWO_PANELS_PX ? 1 : 2
}

const roomNow = () => panelRoom(deviceLayout(), mainWindowWidth())

/** Whether an open side panel covers the document: choosing something to see in it closes it. */
export const panelCovers = (): boolean => roomNow() === 0

/** The saved panels as the app starts: closed where none fits, the right one closed where one does. */
export function panelsAtStart<T extends FramePanels>(saved: T, room = roomNow()): T {
  if (room === 2) return saved
  return { ...saved, leftOpen: room === 1 && saved.leftOpen, rightOpen: false }
}

/**
 * The panels to save after `patch`: `saved` with what the person opened or closed where both fit.
 * Neither the start state nor a panel opened in a small window reaches the next wide one.
 */
export function panelsToSave(
  saved: FramePanels,
  patch: Partial<FramePanels>,
  room = roomNow(),
): FramePanels {
  const { leftOpen, rightOpen } = saved
  if (room < 2) return { leftOpen, rightOpen }
  return { leftOpen: patch.leftOpen ?? leftOpen, rightOpen: patch.rightOpen ?? rightOpen }
}

/** `patch` over `current`: opening one panel closes the other where both do not fit. */
export function withPanels<T extends FramePanels>(
  current: T,
  patch: Partial<T>,
  room = roomNow(),
): T {
  const next = { ...current, ...patch }
  if (room === 2) return next
  if (patch.leftOpen) return { ...next, rightOpen: false }
  if (patch.rightOpen) return { ...next, leftOpen: false }
  return next
}
