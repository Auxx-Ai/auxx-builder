/**
 * Where the Not an edge chip sits in its pane: centred, `EDGE_CHIP_BOTTOM_PX` above the pane's
 * bottom, and above the workspace's floating toolbar where that toolbar lies over the pane, so the
 * chip's buttons are never under it (as the fold prompt, `foldCardPlace`).
 */
export const EDGE_CHIP_BOTTOM_PX = 48
const GAP = 8

/**
 * The chip's distance from the pane's bottom (CSS px). `toolbarTop` is the floating toolbar's top in
 * the pane's coordinates, null where no toolbar lies over the pane.
 */
export function edgeChipBottom(paneHeight: number, toolbarTop: number | null): number {
  if (toolbarTop === null || toolbarTop >= paneHeight) return EDGE_CHIP_BOTTOM_PX
  return Math.max(EDGE_CHIP_BOTTOM_PX, paneHeight - toolbarTop + GAP)
}

/**
 * The top of the workspace's floating toolbar (`.workspace-active-toolbar`'s parts) in `pane`'s
 * coordinates, or null where none of it lies over the pane.
 */
export function floatingToolbarTop(pane: HTMLElement | null): number | null {
  const parts = pane
    ?.closest('.workspace-layout')
    ?.querySelectorAll('.workspace-active-toolbar > :not(.workspace-active-toolbar-inset)')
  if (!pane || !parts?.length) return null
  const view = pane.getBoundingClientRect()
  let top: number | null = null
  for (const part of parts) {
    const rect = part.getBoundingClientRect()
    const over =
      rect.width > 0 &&
      rect.left < view.right &&
      rect.right > view.left &&
      rect.top < view.bottom &&
      rect.bottom > view.top
    if (over) top = Math.min(top ?? Infinity, rect.top - view.top)
  }
  return top
}
