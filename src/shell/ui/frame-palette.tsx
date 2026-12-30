/**
 * The command search as the app frame draws it (`CC-6` round 2): the app hands the frame a new
 * palette, ribbon and handlers on every render (a commit included), and a closed dialog shows none
 * of them, so while it stays closed those renders do not render it. Opening it, and every render
 * while it is open, render it with the latest props; Radix calls `onOpenChange` only from the open
 * dialog.
 */
import { memo } from 'react'
import { CommandPaletteDialog } from './application-menu'

/** Whether a render of the dialog can be skipped: it was closed and stays closed. */
export const closedThroughout = (
  prev: { readonly open: boolean },
  next: { readonly open: boolean },
): boolean => !prev.open && !next.open

export const FramePaletteDialog = memo(
  CommandPaletteDialog,
  closedThroughout,
) as unknown as typeof CommandPaletteDialog
