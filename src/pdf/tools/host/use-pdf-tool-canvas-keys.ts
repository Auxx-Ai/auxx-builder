/**
 * The keys of a running PDF tool that need its canvas (PSM-3 gaps), as the builder's tools have
 * them:
 * - **Digits** (the measurement badge hand-off): while the tool's `typing` names a badge, a digit
 *   or point typed on the canvas opens the badge it shows (`typeIntoBadge`, the badge whose field
 *   ends in `:length`, else `:typed`) with that character, instead of needing Tab first.
 * - **Space**: released without a Space-drag pan (`spacePanUsed`), it goes to a tool that takes it
 *   now (`PdfHostedTool.space`) as typed input under `PDF_SPACE_FIELD`; Shift+Space with `shift`.
 * Neither is taken from a field, dialog or menu, nor with a modifier other than Shift.
 */
import { isElement } from '../../../app-windows/dom-guards'
import { listenAppWindows } from '../../../app-windows/listen'
import { ownerDocument } from '../../../app-windows/owner'
import { useEffect, useRef } from 'react'
import type { ToolTyping } from '../../../shell/tools/hosted-tool-traits'
import { typeIntoBadge } from '../../../ui/badge-hand-off'
import { PDF_SPACE_FIELD, type PdfToolEvent } from '../common'
import { useAppShown } from '../../../shell/app-visibility'

const TYPED: Record<Extract<ToolTyping, { to: 'badge' }>['chars'], RegExp> = {
  digits: /^[0-9.]$/,
  signed: /^[0-9.+-]$/,
  relative: /^[0-9.@]$/,
  'signed-relative': /^[0-9.+-@]$/,
}

const ownedElsewhere = (target: EventTarget | null) =>
  (isElement(target) &&
    !!target.closest(
      'input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"], [role="combobox"]',
    )) ||
  !!ownerDocument(target).querySelector('[role="dialog"], [role="menu"]')

export interface PdfToolCanvasKeys {
  canvas: HTMLCanvasElement | null
  /** What a character typed on the canvas starts now (`PdfHostedTool.typing`); null: nothing. */
  typing: ToolTyping | null
  /** Whether Space goes to the tool now (`PdfHostedTool.space`). */
  space: boolean
  /** A plain Enter on the canvas (Continue count on a selected count); true: it was used. */
  enter?: () => boolean
  send(event: PdfToolEvent): void
}

export function usePdfToolCanvasKeys(options: PdfToolCanvasKeys): void {
  const latest = useRef(options)
  latest.current = options
  const { canvas } = options
  // A hidden PDF app (kept mounted by the router) takes no key.
  const shown = useAppShown()
  useEffect(() => {
    if (!canvas || !shown) return
    const keyDown = (event: KeyboardEvent) => {
      if (event.key === 'Enter' && latest.current.enter) {
        const plain = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
        // A focused button or link takes its own Enter.
        const owned =
          ownedElsewhere(event.target) ||
          (isElement(event.target) && !!event.target.closest('button, a, [role="button"]'))
        if (!plain || event.repeat || event.isComposing || event.defaultPrevented || owned) return
        if (!latest.current.enter()) return
        event.preventDefault()
        event.stopPropagation()
        return
      }
      const { typing } = latest.current
      if (typing?.to !== 'badge') return
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return
      if (event.isComposing || !TYPED[typing.chars].test(event.key)) return
      if (ownedElsewhere(event.target)) return
      if (!typeIntoBadge(canvas, event.key)) return
      event.preventDefault()
      event.stopPropagation()
    }
    const keyUp = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || !latest.current.space) return
      if (event.altKey || event.ctrlKey || event.metaKey) return
      // A Space-drag pan used the key.
      if (canvas.dataset.spacePanUsed === 'true' || ownedElsewhere(event.target)) return
      event.preventDefault()
      latest.current.send({
        type: 'typed',
        input: { field: PDF_SPACE_FIELD, value: true },
        ...(event.shiftKey ? { shift: true } : {}),
      })
    }
    const stops = [
      listenAppWindows('window', 'keydown', keyDown, { capture: true }),
      listenAppWindows('window', 'keyup', keyUp),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }, [canvas, shown])
}
