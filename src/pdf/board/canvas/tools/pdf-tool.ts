/**
 * A PDF markup tool on the board's canvas. The running tool is the pane's (`useBoardPdfTools`, the
 * PDF tool host on the board page document), reached through `BoardCanvasEvents.pdfTool`; this
 * canvas tool turns the canvas's presses, moves and releases into the host's events as the page
 * view's pointer does (`usePdfToolPointer`: a press that travels past the drag threshold is a drag,
 * else a click; the second press of a run is also a double-click) and paints the tool's preview
 * (its drafts with the PDF's markup painter, the snap guides and the point markers). The board's
 * page is page mm = board mm, so the board pointer is the tool's stack point as it is. Keys: Enter
 * and Escape go to the tool; Backspace, Delete and ⌘/Ctrl Z take its last point back while it has
 * one.
 */
import { DRAG_START_PX } from '../../../../config/editor-policy'
import { beyondDragThreshold } from '../../../../scene/interaction/pointer-drag'
import type { PdfToolEvent, PdfToolPointer, PdfToolPreview } from '../../../tools/common'
import { clickEvents, type CountedPress, pressCount } from '../../../tools/host/use-pdf-tool-host'
import type { BoardPoint } from '../../../../board/model'
import { paintClipSketchPreview } from './clip-sketch-tool'
import type { BoardCanvasTool, BoardPointer } from './tool'

/** What the canvas reads of the running PDF tool (made by `useBoardPdfTools`). */
export interface BoardPdfToolBridge {
  /** The running tool's id (`pdf-text-box`, …). */
  toolId: string
  send(event: PdfToolEvent): void
  preview(): PdfToolPreview | null
  /** The run takes a step back now (its last placed point). */
  stepsBack(): boolean
  /** The canvas's cursor while the tool runs. */
  cursor?: string
}

/** A board pointer as the tool's pointer: board mm is the tool's stack mm. */
export const boardToolPointer = (
  pointer: Pick<BoardPointer, 'board' | 'shiftKey' | 'altKey'>,
  mmPerPixel: number,
): PdfToolPointer => ({
  stack: { x: pointer.board.x, y: pointer.board.y },
  mmPerPixel,
  ...(pointer.shiftKey ? { shift: true } : {}),
  ...(pointer.altKey ? { alt: true } : {}),
})

export function createPdfToolBridgeTool(): BoardCanvasTool {
  let press: { at: BoardPoint; board: BoardPoint; dragging: boolean; count: number } | null = null
  let last: CountedPress | null = null
  return {
    id: 'pdf-tool',
    cursor: 'crosshair',
    hovers: false,
    down(pointer, host) {
      if (!host.events.pdfTool) return false
      const time = performance.now()
      const count = pressCount(last, time, pointer.at)
      last = { time, screen: pointer.at, count }
      press = { at: pointer.at, board: pointer.board, dragging: false, count }
      return true
    },
    move(pointer, host) {
      const bridge = host.events.pdfTool
      if (!bridge) return
      const sample = boardToolPointer(pointer, host.mmPerPixel())
      if (!press) {
        bridge.send({ type: 'move', pointer: sample })
        return host.schedule()
      }
      if (!press.dragging) {
        if (!beyondDragThreshold(press.at, pointer.at, { px: DRAG_START_PX.item, touch: true })) {
          bridge.send({ type: 'move', pointer: sample })
          return host.schedule()
        }
        press.dragging = true
        bridge.send({
          type: 'drag-start',
          ...(press.count > 1 ? { presses: press.count } : {}),
          pointer: { ...sample, stack: { ...press.board } },
        })
      }
      bridge.send({ type: 'drag', pointer: sample })
      host.schedule()
    },
    up(pointer, host) {
      const bridge = host.events.pdfTool
      const was = press
      press = null
      if (!bridge || !was) return
      const sample = boardToolPointer(pointer, host.mmPerPixel())
      if (was.dragging) bridge.send({ type: 'drag-end', pointer: sample })
      else for (const event of clickEvents(sample, 1, was.count)) bridge.send(event)
      host.schedule()
    },
    keyDown(event, host) {
      const bridge = host.events.pdfTool
      if (!bridge || event.altKey) return false
      const mod = event.metaKey || event.ctrlKey
      const take = (sent: PdfToolEvent) => {
        bridge.send(sent)
        event.preventDefault()
        event.stopPropagation()
        host.schedule()
        return true
      }
      if (event.key === 'Escape') return take({ type: 'escape' })
      if (event.key === 'Enter' && !mod) return take({ type: 'enter' })
      if (!bridge.stepsBack()) return false
      if (!mod && (event.key === 'Delete' || event.key === 'Backspace'))
        return take({ type: 'step-back' })
      if (mod && !event.shiftKey && event.key.toLowerCase() === 'z')
        return take({ type: 'step-back' })
      return false
    },
    cancel(host) {
      const bridge = host.events.pdfTool
      if (!bridge) return false
      bridge.send({ type: 'escape' })
      return true
    },
    busy: () => press !== null,
    paint(paint, layer, host) {
      const bridge = host.events.pdfTool
      if (layer !== 'top' || !bridge) return
      const preview = bridge.preview()
      // Page mm is board mm: the board's own mapping to the canvas. The badges are HTML.
      if (preview) paintClipSketchPreview(paint, paint.screen, preview, null, { badges: false })
    },
    reset() {
      press = null
    },
  }
}
