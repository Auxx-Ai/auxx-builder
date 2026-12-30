/**
 * The paste event's React side: the pointer notes for the paste menu (`[]`, every app window,
 * capture phase; effects-review.md §1(e) M, kept a React effect) and then the `paste` listener
 * while the app is shown (`[shown]`, stays React until PA-6g), in the root's order.
 */
import { useEffect } from 'react'
import { listenAppWindows } from '../../../../../app-windows/listen'
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import type { PdfAppRuntime } from '../../core'
import {
  type PasteEventsDeps,
  pastedImages,
  pasteEventsFeature,
  trackPastePointer,
} from './paste-events'
import type { ClientPointer } from './paste-state'

export interface PasteEventsInput extends PasteEventsDeps {
  shown: boolean
  clientPointer: { current: ClientPointer }
  pasteAltHeld: { current: boolean }
}

export function usePasteEvents(runtime: PdfAppRuntime, input: PasteEventsInput) {
  const api = useRuntimeFeature(runtime, pasteEventsFeature, input)
  const { shown, clientPointer, pasteAltHeld } = input
  // The pointer in client coordinates, for the paste menu; ⌥ at the last press, for its rows.
  useEffect(() => trackPastePointer(clientPointer, pasteAltHeld), [])
  useEffect(() => {
    if (!shown) return
    const listener = (event: ClipboardEvent) => api.onPaste(event)
    return listenAppWindows('window', 'paste', listener)
  }, [shown])
  return { pastedImages, onPaste: api.onPaste }
}
