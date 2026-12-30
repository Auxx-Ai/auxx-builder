/**
 * Split tiles across kinds (projects plan; the shell's form of the PDF tile in the builder): two
 * documents of different apps side by side in the shell's canvas column, a design and a PDF, a PDF
 * and an estimate, a design and an estimate.
 *
 * - The **focused** tile is the route's document: its app is the shown app, so its toolbar, left
 *   and right panels (Inspector), status bar, keys, clipboard, agent host and file drops apply
 *   (P2, P6).
 * - The other tile's app is **visible**: it keeps drawing (its render loop and page tiles run) but
 *   hears no keys; a press in it focuses it (the router goes to its document).
 * - Each tile is that app's one instance, so a PDF beside a design is the PDF app's own session:
 *   one session per PDF in the page (P5) with no second host.
 *
 * Pure: no React, no router. One split per browser tab, kept in memory.
 */
import type { KeptAppKind } from './app-visibility'

/** A document a tile shows: its library kind and id. */
export interface SplitDocument {
  kind: 'pdf' | 'board' | 'design' | 'estimate'
  id: string
}

export interface ShellSplit {
  left: SplitDocument
  right: SplitDocument
}

/** The app that shows a document of `kind`. */
export function appOfDocument(kind: SplitDocument['kind']): KeptAppKind {
  return kind === 'design' ? 'design' : kind === 'estimate' ? 'estimator' : 'pdf'
}

/**
 * The split with `beside` next to `focused`: `focused` on the left (it hosts the left panel),
 * `beside` on the right; null when both are shown by the same app (that app's own tiles split it).
 */
export function splitBeside(focused: SplitDocument, beside: SplitDocument): ShellSplit | null {
  if (appOfDocument(focused.kind) === appOfDocument(beside.kind)) return null
  return { left: { ...focused }, right: { ...beside } }
}

/** What the split shows for the route's document `focusedId`: null when it is in neither tile. */
export function shownSplit(
  split: ShellSplit | null,
  focusedId: string | null,
): (ShellSplit & { focused: 'left' | 'right'; other: SplitDocument }) | null {
  if (!split || !focusedId) return null
  if (split.left.id === focusedId) return { ...split, focused: 'left', other: split.right }
  if (split.right.id === focusedId) return { ...split, focused: 'right', other: split.left }
  return null
}

type Listener = () => void
const listeners = new Set<Listener>()
let current: ShellSplit | null = null

/** The tab's split, or null. */
export function shellSplit(): ShellSplit | null {
  return current
}

/** Sets (null: ends) the tab's split. */
export function setShellSplit(split: ShellSplit | null): void {
  if (split === current) return
  current = split
  for (const listener of listeners) listener()
}

export function subscribeShellSplit(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

// ── The tiles' sizes ───────────────────────────────────────────────────────────────────────────

/** The narrowest a split's tile is dragged to, in CSS pixels. */
export const SPLIT_TILE_MIN_WIDTH = 240

/**
 * The left tile's share of the split's width for a divider at `x` pixels from the split's left
 * edge in a split `width` wide: each tile keeps `SPLIT_TILE_MIN_WIDTH` (half each when the split
 * is narrower than both).
 */
export function splitRatioAt(x: number, width: number): number {
  if (!(width > 0)) return 0.5
  const min = Math.min(SPLIT_TILE_MIN_WIDTH, width / 2)
  return Math.max(min, Math.min(width - min, x)) / width
}

let ratio = 0.5

/** The left tile's share of the split's width (one per browser tab, kept with the split). */
export function shellSplitRatio(): number {
  return ratio
}

export function setShellSplitRatio(next: number): void {
  if (next === ratio || !Number.isFinite(next)) return
  ratio = Math.max(0, Math.min(1, next))
  for (const listener of listeners) listener()
}

/** An app's side panels as its layout lends them (`ShellLayout`'s panel fields). */
export interface SplitPanels {
  leftOpen: boolean
  rightOpen: boolean
  leftWidth?: number
  rightWidth?: number
  setLeftOpen?: (open: boolean) => void
  setRightOpen?: (open: boolean) => void
  setLeftWidth?: (width: number) => void
  setRightWidth?: (width: number) => void
}

/**
 * The focus moving from `from`'s tile to `to`'s in a split: `to` takes `from`'s side panels (open
 * and width) where it can set them, so the panels and the canvases keep their place. A width is
 * carried only for a panel that is open (a closed one's width is not seen).
 */
export function carrySplitPanels(from: SplitPanels, to: SplitPanels): void {
  if (from.leftOpen !== to.leftOpen) to.setLeftOpen?.(from.leftOpen)
  if (from.rightOpen !== to.rightOpen) to.setRightOpen?.(from.rightOpen)
  if (from.leftOpen && from.leftWidth !== undefined && from.leftWidth !== to.leftWidth)
    to.setLeftWidth?.(from.leftWidth)
  if (from.rightOpen && from.rightWidth !== undefined && from.rightWidth !== to.rightWidth)
    to.setRightWidth?.(from.rightWidth)
}
