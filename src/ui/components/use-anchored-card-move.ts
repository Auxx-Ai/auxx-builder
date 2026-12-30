import { type KeyboardEvent, type PointerEvent, useState } from 'react'

export interface CardPoint {
  x: number
  y: number
}

const ARROW_STEPS: Record<string, CardPoint> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
}
const ARROW_PX = 8

const ZERO: CardPoint = { x: 0, y: 0 }

/** Handlers for an `AnchoredCardGrip`. */
export interface AnchoredCardGripHandlers {
  onPointerDown(event: PointerEvent<HTMLElement>): void
  onPointerMove(event: PointerEvent<HTMLElement>): void
  onPointerUp(event: PointerEvent<HTMLElement>): void
  onPointerCancel(): void
  onLostPointerCapture(): void
  onKeyDown(event: KeyboardEvent<HTMLElement>): void
}

/**
 * A card moved a little from its place by its grip (Anchored cards): an offset in screen px from
 * where the caller puts it, so it still follows what it describes. `owner` is what the card
 * describes; another owner starts from no offset. `clamp` keeps the offset where it may go.
 */
export function useAnchoredCardMove(
  owner: string | null,
  clamp: (offset: CardPoint) => CardPoint,
): { offset: CardPoint; grip: AnchoredCardGripHandlers } {
  const [moved, setMoved] = useState<{ owner: string | null; offset: CardPoint } | null>(null)
  const [drag, setDrag] = useState<{ x: number; y: number; start: CardPoint } | null>(null)
  const offset = clamp(moved?.owner === owner ? moved.offset : ZERO)
  return {
    offset,
    grip: {
      onPointerDown(event) {
        if (event.button !== 0) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        setDrag({ x: event.clientX, y: event.clientY, start: offset })
      },
      onPointerMove(event) {
        if (!drag) return
        const wanted = {
          x: drag.start.x + event.clientX - drag.x,
          y: drag.start.y + event.clientY - drag.y,
        }
        setMoved({ owner, offset: clamp(wanted) })
      },
      onPointerUp(event) {
        if (!drag) return
        event.currentTarget.releasePointerCapture(event.pointerId)
        setDrag(null)
      },
      onPointerCancel: () => setDrag(null),
      onLostPointerCapture: () => setDrag(null),
      onKeyDown(event) {
        const step = ARROW_STEPS[event.key]
        if (!step) return
        event.preventDefault()
        event.stopPropagation()
        const px = ARROW_PX * (event.shiftKey ? 5 : 1)
        setMoved({
          owner,
          offset: clamp({ x: offset.x + step.x * px, y: offset.y + step.y * px }),
        })
      },
    },
  }
}
