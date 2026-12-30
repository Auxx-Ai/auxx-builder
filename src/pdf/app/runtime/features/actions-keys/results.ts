/**
 * The `actions-keys` feature's results on the PDF app's results board (`../../results.ts`).
 *
 * Each slot is published by the root (`pdf-app.tsx`) right after the call it is named after. A
 * read of a slot during render before its publisher ran in that render gives the previous
 * render's value (or throws on the first render); read such a slot only at event time.
 */
import type { PdfActionState } from '../../../actions'
import type { pdfContextMenuParts } from './context-menu'
import type { pdfSelectionBarActions } from './selection-bar-actions'
import type { usePdfActions } from './use-pdf-actions'
import type { usePdfKeyboard } from './use-pdf-keyboard'

declare module '../../results' {
  interface PdfAppFeatureResults {
    /** Published by the root after `pdfActionStateOf`. */
    pdfActionState: PdfActionState
    /** Published by the root after `usePdfActions`. */
    pdfActions: ReturnType<typeof usePdfActions>
    /** Published by the root after `pdfSelectionBarActions`. */
    pdfSelectionBarActions: ReturnType<typeof pdfSelectionBarActions>
    /** Published by the root after `pdfContextMenuParts`. */
    pdfContextMenu: ReturnType<typeof pdfContextMenuParts>
    /** Published by the root after `usePdfKeyboard`. */
    pdfKeyboard: ReturnType<typeof usePdfKeyboard>
  }
}
