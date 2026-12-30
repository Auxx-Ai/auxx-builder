/**
 * What the running markup modify tool's keyed fields run (its bar and its keys), out of
 * `pdf-app.tsx`.
 */
import {
  type PdfModifyStore,
  setPdfMarkupModifyArray,
  setPdfMarkupModifyCopy,
  setPdfMarkupModifyFillet,
  setPdfMarkupModifyLineSwitches,
  setPdfMarkupModifyMirrorAxis,
  setPdfMarkupModifyMirrorCopy,
  setPdfMarkupModifyOffset,
} from '../../edit'
import type { PdfModifyModeHandlers } from '../pdf-modify-fields'

/** The handlers of the active tab's modify tool; null without an active tab. */
export const modifyModeHandlersFor = (
  modifyStore: PdfModifyStore | null,
): PdfModifyModeHandlers | null =>
  modifyStore && {
    onArray: (array) => setPdfMarkupModifyArray(modifyStore, array),
    onCopy: (copy) => setPdfMarkupModifyCopy(modifyStore, copy),
    onMirrorCopy: (copy) => setPdfMarkupModifyMirrorCopy(modifyStore, copy),
    onMirrorAxis: (axis) => setPdfMarkupModifyMirrorAxis(modifyStore, axis),
    onLineSwitches: (change) => setPdfMarkupModifyLineSwitches(modifyStore, change),
    onOffset: (change) => setPdfMarkupModifyOffset(modifyStore, change),
    onFillet: (change) => setPdfMarkupModifyFillet(modifyStore, change),
  }
