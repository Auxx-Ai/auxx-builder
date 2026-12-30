/**
 * The paste event and the pointer notes.
 *
 * - ⌘/Ctrl V: the `paste` event carries the system clipboard, so an image copied elsewhere is
 *   placed and the app's markups are pasted otherwise. With neither the event keeps its default,
 *   as a disabled Paste did.
 * - ⇧⌘/Ctrl V: the keydown notes the press and keeps the browser's default; its `paste` event then
 *   opens the paste options with the event's image files instead of pasting.
 * - ⌥⌘/Ctrl V: the same paste at paper size.
 *
 * `onPaste` reads `deps()` when the event comes, which replaces the root's `onPasteRef` and
 * `latestFormWiring`.
 */
import type { FeatureInstance } from '../../../../../runtime/feature'
import { listenAppWindows } from '../../../../../app-windows/listen'
import { ownerDocument } from '../../../../../app-windows/owner'
import { foreignImages, pastedImageFiles, pastedText } from '../../../../clipboard/system-clipboard'
import { formClipboardHasFields } from '../../../../forms/authoring/form-clipboard'
import type { PdfActionState } from '../../../actions'
import { pdfKeyIgnored } from '../../../keys'
import { definePdfAppFeature } from '../feature'
import type { TabPointer } from './groups-images'
import type { ClientPointer } from './paste-state'

/** What the paste event reads from the root's render. */
export interface PasteEventsDeps {
  actionState: Pick<PdfActionState, 'hasDocument' | 'modifying' | 'form'>
  /** Edit form's wiring: it pastes the copied field boxes (FA21). */
  formWiring: { paste(): void }
  pointer: { readonly current: TabPointer }
  pasteSpecialPressed: { current: number }
  pastePaperSizePressed: { current: number }
  openPasteSpecial: (images: File[], at: TabPointer) => void
  pasteFrom: (images: readonly File[], at: TabPointer, keepPaperSize?: boolean) => boolean
}

export interface PasteEventsApi extends FeatureInstance {
  onPaste: (event: ClipboardEvent) => void
}

/** The images of a `paste` event, without the picture of the app's own copy (a snapshot's). */
export const pastedImages = (event: ClipboardEvent) =>
  foreignImages(pastedImageFiles(event.clipboardData), pastedText(event.clipboardData))

/**
 * Keeps the pointer in client coordinates (the paste menu opens there) and ⌥ at the last press (a
 * paste row chosen with it keeps paper size), in the capture phase of every app window. Returns
 * the stop.
 */
export function trackPastePointer(
  clientPointer: { current: ClientPointer },
  pasteAltHeld: { current: boolean },
): () => void {
  const track = (event: PointerEvent) => {
    clientPointer.current = { x: event.clientX, y: event.clientY, document: ownerDocument(event) }
    if (event.type === 'pointerdown') pasteAltHeld.current = event.altKey
  }
  const key = (event: KeyboardEvent) => {
    pasteAltHeld.current = event.altKey
  }
  const stops = [
    listenAppWindows('window', 'pointermove', track, true),
    listenAppWindows('window', 'pointerdown', track, true),
    listenAppWindows('window', 'keydown', key, true),
    listenAppWindows('window', 'keyup', key, true),
  ]
  return () => {
    for (const stop of stops) stop()
  }
}

export const pasteEventsFeature = definePdfAppFeature<PasteEventsDeps, PasteEventsApi>(
  'selection-editing.paste-events',
  ({ deps }) => {
    const onPaste = (event: ClipboardEvent) => {
      const {
        actionState,
        formWiring,
        pointer,
        pasteSpecialPressed,
        pastePaperSizePressed,
        openPasteSpecial,
        pasteFrom,
      } = deps()
      if (pdfKeyIgnored(event) || !actionState.hasDocument || actionState.modifying) return
      // Edit form pastes the copied field boxes (FA21); the system clipboard is not read.
      if (actionState.form?.session) {
        if (formClipboardHasFields()) {
          event.preventDefault()
          formWiring.paste()
        }
        return
      }
      if (pasteSpecialPressed.current) {
        pasteSpecialPressed.current = 0
        event.preventDefault()
        openPasteSpecial(pastedImages(event), pointer.current)
        return
      }
      // ⌥⌘/Ctrl V: the same paste at paper size.
      const keepPaperSize = pastePaperSizePressed.current !== 0
      pastePaperSizePressed.current = 0
      if (pasteFrom(pastedImages(event), pointer.current, keepPaperSize)) event.preventDefault()
    }
    return { onPaste }
  },
)
