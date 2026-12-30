/** Paste, the clipboard base point and Paste Special, React side: no hooks of its own. */
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import type { PdfAppRuntime } from '../../core'
import { type PasteDeps, pasteFeature } from './paste'

export type PasteInput = PasteDeps

export function usePaste(runtime: PdfAppRuntime, input: PasteInput) {
  const api = useRuntimeFeature(runtime, pasteFeature, input)
  return {
    pasteAt: api.pasteAt,
    pasteFrom: api.pasteFrom,
    pasteFromMenu: api.pasteFromMenu,
    clipboardViewOf: api.clipboardViewOf,
    finishClipboardBasePoint: api.finishClipboardBasePoint,
    startClipboardBasePoint: api.startClipboardBasePoint,
    pasteViewsContext: api.pasteViewsContext,
    pasteSpecialRows: api.pasteSpecialRows,
    pasteAnchor: api.pasteAnchor,
    openPasteSpecial: api.openPasteSpecial,
    runPasteSpecial: api.runPasteSpecial,
    choosePasteSpecial: api.choosePasteSpecial,
  }
}
