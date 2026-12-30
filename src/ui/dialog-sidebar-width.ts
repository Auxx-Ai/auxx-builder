/**
 * The width of a sidebar + content dialog's sidebar (`DialogSidebarPane`, project routes plan
 * `PRM-7`): from 160 to 360 px, 176 px (`w-44`) by default, never more than half the dialog;
 * remembered per dialog (`resizeId`) in local storage, as `FieldPanel`'s label width.
 */
import { createWidthPersistence } from './resizable-width'

/** The default width, the former `w-44` column. */
export const DIALOG_SIDEBAR_DEFAULT_WIDTH = 176
export const DIALOG_SIDEBAR_MIN_WIDTH = 160
export const DIALOG_SIDEBAR_MAX_WIDTH = 360
/** What ←/→ on the focused handle step by. */
export const DIALOG_SIDEBAR_STEP = 16

/** The widest the sidebar can be in a dialog body `containerWidth` wide (0: not measured). */
export function dialogSidebarMaxWidth(containerWidth: number): number {
  if (!(containerWidth > 0)) return DIALOG_SIDEBAR_MAX_WIDTH
  return Math.max(
    DIALOG_SIDEBAR_MIN_WIDTH,
    Math.min(DIALOG_SIDEBAR_MAX_WIDTH, Math.floor(containerWidth / 2)),
  )
}

const dialogSidebarWidth = createWidthPersistence({
  prefix: 'auxx:dialog-sidebar:w:',
  min: DIALOG_SIDEBAR_MIN_WIDTH,
  maxWidth: dialogSidebarMaxWidth,
  defaultWidth: DIALOG_SIDEBAR_DEFAULT_WIDTH,
})

/** `width` within the limits, in a dialog body `containerWidth` wide (0: not measured). */
export const clampDialogSidebarWidth: (width: number, containerWidth?: number) => number =
  dialogSidebarWidth.clamp

/** The remembered width of the dialog `resizeId`, or the default. */
export const readDialogSidebarWidth: (resizeId: string | undefined) => number =
  dialogSidebarWidth.read

/** Remembers the width of the dialog `resizeId`; the default (a reset) forgets it. */
export const storeDialogSidebarWidth: (resizeId: string | undefined, width: number) => void =
  dialogSidebarWidth.store
