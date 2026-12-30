import type { KeyboardEvent, PointerEvent } from 'react'
import type { PdfBox, PdfPoint } from '../../../integrations/pdf'
import { INSPECT_CARD_WIDTH } from '../../../ui/components/inspect-card-model'

export type InspectCorner = 'nw' | 'ne' | 'sw' | 'se'

/** The inspection card kit's (`src/ui/components/inspect-card.tsx`) width and grip context. */
export {
  INSPECT_CARD_WIDTH,
  InspectCardGripContext,
} from '../../../ui/components/inspect-card-model'
/** The least height the card keeps inside the canvas; its body scrolls the rest. */
export const INSPECT_CARD_MIN_HEIGHT = 120
const CARD_MARGIN = 8
/** Evidence longer than this on screen is drawn as a thin outline, so it does not cover the sheet. */
export const INSPECT_EVIDENCE_FILLED_PX = 120

/** Handlers for the grip in the card's header; the overlay owns where the card sits. */
export interface InspectCardGrip {
  onPointerDown(event: PointerEvent<HTMLElement>): void
  onPointerMove(event: PointerEvent<HTMLElement>): void
  onPointerUp(event: PointerEvent<HTMLElement>): void
  onPointerCancel(): void
  onLostPointerCapture(): void
  onKeyDown(event: KeyboardEvent<HTMLElement>): void
}

/** Screen px: a column zoomed in on outlines as a long wall does, as both would hide the drawing. */
export const inspectEvidenceOutlined = (box: PdfBox) =>
  Math.max(box.maxX - box.minX, box.maxY - box.minY) > INSPECT_EVIDENCE_FILLED_PX

/** The fixed opposite corner anchors resizing, even when a grip crosses over it. */
export function resizeInspectionBox(box: PdfBox, corner: InspectCorner, point: PdfPoint): PdfBox {
  const anchor = {
    x: corner.endsWith('w') ? box.maxX : box.minX,
    y: corner.startsWith('n') ? box.maxY : box.minY,
  }
  return {
    minX: Math.min(anchor.x, point.x),
    minY: Math.min(anchor.y, point.y),
    maxX: Math.max(anchor.x, point.x),
    maxY: Math.max(anchor.y, point.y),
  }
}

/** Place beside the inspection, flip left at the edge, then clamp to the available pane. */
export function inspectCardPlace(
  box: PdfBox,
  room: { width: number; height: number },
  card = { width: INSPECT_CARD_WIDTH, height: 560 },
) {
  const margin = CARD_MARGIN
  const width = Math.min(card.width, Math.max(0, room.width - margin * 2))
  const height = Math.min(card.height, Math.max(0, room.height - margin * 2))
  const beside =
    box.maxX + margin + width <= room.width - margin ? box.maxX + margin : box.minX - margin - width
  return {
    left: Math.max(margin, Math.min(beside, room.width - width - margin)),
    top: Math.max(margin, Math.min(box.minY, room.height - height - margin)),
    width,
  }
}

/**
 * The offset of a card moved by its grip, from `place`, kept inside the canvas. Screen px, so the
 * card follows its window through pan and zoom and stays as far from it as it was dropped.
 */
export function inspectCardOffset(
  place: { left: number; top: number; width: number },
  offset: PdfPoint,
  room: { width: number; height: number },
): PdfPoint {
  const clamp = (value: number, max: number) =>
    Math.max(CARD_MARGIN, Math.min(value, Math.max(CARD_MARGIN, max)))
  return {
    x: clamp(place.left + offset.x, room.width - place.width - CARD_MARGIN) - place.left,
    y: clamp(place.top + offset.y, room.height - INSPECT_CARD_MIN_HEIGHT - CARD_MARGIN) - place.top,
  }
}
