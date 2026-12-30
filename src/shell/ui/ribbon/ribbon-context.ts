import { createContext, useContext } from 'react'
import type { RibbonButtonMode } from './ribbon-layout'

/**
 * What the ribbon's parts read of the ribbon around them: the button mode, the row size, whether
 * the ribbon is collapsed to its tab row (the tiles of `RB-1b` shrink with it), the tooltip card's
 * descriptions and a callback after a button runs (the collapsed ribbon's overlay closes, R9).
 */
export interface RibbonChrome {
  mode: RibbonButtonMode
  /** The regular 32 px tab row (Large buttons); else the dense 28 px row (R18). */
  largeRow: boolean
  /** A tablet's ribbon: small buttons 40 px high, stacked two high. */
  touch?: boolean
  /** Shown collapsed (saved, or by itself under 800 px). */
  collapsed: boolean
  /** The Shopify embed (R14): no collapse control. */
  embed: boolean
  /**
   * Each button shows its chord as a badge, from the `general.ribbonShortcutBadges` preference.
   * Absent: off, as before the badges.
   */
  badges?: boolean
  describe?: (id: string) => string | undefined
  /** Called after a button or a group list row runs its action. */
  afterRun?: () => void
}

const DEFAULT_CHROME: RibbonChrome = {
  mode: 'dense',
  largeRow: false,
  collapsed: false,
  embed: false,
}

export const RibbonChromeContext = createContext<RibbonChrome>(DEFAULT_CHROME)

/**
 * The ribbon's sizes and collapsed state for parts drawn in or beside it: the workspace and
 * settings tiles (compact while collapsed), File and the crumb (the row height).
 */
export const useRibbonChrome = (): RibbonChrome => useContext(RibbonChromeContext)

/** The ribbon button whose click is running its action right now (`ribbonInvoker`). */
let invoking: HTMLElement | null = null

/**
 * Runs `run` as the click of ribbon button `button`: while it runs, `ribbonInvoker()` returns the
 * button, so an action that opens a menu of its own can anchor it there (Add ▾'s Insert catalog
 * popover) and open it elsewhere when started by a key or Search.
 */
export function runFromRibbon(button: HTMLElement, run: () => void) {
  invoking = button
  try {
    run()
  } finally {
    invoking = null
  }
}

/** The ribbon button being clicked while its action runs (`runFromRibbon`); else null. */
export const ribbonInvoker = (): HTMLElement | null => invoking
