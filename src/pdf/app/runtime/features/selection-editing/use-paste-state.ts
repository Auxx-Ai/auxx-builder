/** Paste Special's state, React side: the open paste menu the root renders with. */
import { useEditor } from '../../../../../runtime/react/use-editor'
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import type { PdfAppRuntime } from '../../core'
import { pasteStateFeature } from './paste-state'

export function usePasteState(runtime: PdfAppRuntime) {
  const api = useRuntimeFeature(runtime, pasteStateFeature, undefined)
  const pasteSpecialMenu = useEditor(api.pasteSpecialMenuCell)
  return {
    pasteSpecialMenu,
    setPasteSpecialMenu: api.setPasteSpecialMenu,
    clientPointer: api.clientPointer,
    pasteSpecialPressed: api.pasteSpecialPressed,
    pasteAltHeld: api.pasteAltHeld,
    pastePaperSizePressed: api.pastePaperSizePressed,
  }
}
