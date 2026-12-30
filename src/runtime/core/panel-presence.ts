/**
 * The side panels' open state across opening and closing a design, decided in the render that
 * shows the change (no layout effect re-rendering the whole editor afterwards).
 *
 * Each time a design appears or goes, a new epoch starts with its default: the panels that have room
 * beside the drawing open with a design (`PanelRoom`), closed without one. A panel's choice (`PanelChoice`) holds
 * for the epoch it was made in; an older choice gives way to the epoch's default. So manual toggles
 * survive switching between designs, and opening a design after closing one opens the panels again.
 */

/** How many side panels have room beside the drawing: none, the Tools panel alone, or both. */
export type PanelRoom = 0 | 1 | 2

export interface PanelPresence {
  /** Whether a design was open at the last render that observed it; null before the first. */
  hasDesign: boolean | null
  /** Incremented each time `hasDesign` changes. */
  epoch: number
  /** The Properties panel's state in this epoch until one is chosen. */
  defaultOpen: boolean
  /** The Tools panel's. */
  toolsDefaultOpen: boolean
}

/** What a panel's choice is read against: the epoch and the panel's default in it. */
export type PanelDefault = Pick<PanelPresence, 'epoch' | 'defaultOpen'>

/** The Tools panel's default, as `panelOpen` and `choosePanel` take it. */
export const toolsPresence = ({ epoch, toolsDefaultOpen }: PanelPresence): PanelDefault => ({
  epoch,
  defaultOpen: toolsDefaultOpen,
})

/** A panel's open state as chosen in `epoch` (-1: never chosen). */
export interface PanelChoice {
  readonly open: boolean
  readonly epoch: number
}

export const UNCHOSEN_PANEL: PanelChoice = Object.freeze({ open: false, epoch: -1 })

export function createPanelPresence(): PanelPresence {
  return { hasDesign: null, epoch: 0, defaultOpen: false, toolsDefaultOpen: false }
}

/**
 * Follows whether a design is open; a change starts a new epoch, its default decided now
 * (`room` is read only then). Idempotent for the same `hasDesign`, so a render may call it.
 */
export function observePanelPresence(
  presence: PanelPresence,
  hasDesign: boolean,
  room: () => PanelRoom,
): void {
  if (presence.hasDesign === hasDesign) return
  presence.hasDesign = hasDesign
  presence.epoch += 1
  const fits = hasDesign ? room() : 0
  presence.defaultOpen = fits === 2
  presence.toolsDefaultOpen = fits > 0
}

/** Whether a panel with `choice` is open now. */
export function panelOpen(choice: PanelChoice, presence: PanelDefault): boolean {
  return choice.epoch === presence.epoch ? choice.open : presence.defaultOpen
}

/** The choice that sets a panel to `next` (or flips it from what it shows now) in this epoch. */
export function choosePanel(
  current: PanelChoice,
  next: boolean | ((open: boolean) => boolean),
  presence: PanelDefault,
): PanelChoice {
  const open = typeof next === 'function' ? next(panelOpen(current, presence)) : next
  return { open, epoch: presence.epoch }
}
