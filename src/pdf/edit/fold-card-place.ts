import type { Point2 } from '../../geometry/vec2'

export const FOLD_CARD_WIDTH = 300
export const FOLD_CARD_HEIGHT = 190
const MARGIN = 8
const GAP = 12

export interface FoldCardRoom {
  width: number
  height: number
}

/** The sheet's floating toolbar, in the card's coordinates. */
export interface FoldCardBar {
  top: number
  left: number
  right: number
}

/**
 * Where the fold prompt opens: beside the area, on its right, else its left, inside the view, and
 * above the sheet's floating toolbar where it would run under it. In a view too short for that it
 * stays inside the view, drawn over the toolbar.
 */
export function foldCardPlace(
  corners: readonly Point2[],
  room: FoldCardRoom,
  bar: FoldCardBar | null,
): { left: number; top: number } {
  const xs = corners.map((point) => point.x)
  const right = Math.max(...xs) + GAP
  const x = right + FOLD_CARD_WIDTH <= room.width ? right : Math.min(...xs) - GAP - FOLD_CARD_WIDTH
  const left = Math.max(MARGIN, Math.min(x, room.width - FOLD_CARD_WIDTH - MARGIN))
  const lowest = room.height - FOLD_CARD_HEIGHT - MARGIN
  const overBar = bar && left < bar.right && left + FOLD_CARD_WIDTH > bar.left
  const bottom = overBar ? Math.min(lowest, bar.top - FOLD_CARD_HEIGHT - MARGIN) : lowest
  const top = Math.min(...corners.map((point) => point.y))
  return { left, top: Math.max(MARGIN, Math.min(top, bottom)) }
}

/** The offset of a card moved by its grip, kept inside the view; the toolbar does not stop it. */
export function foldCardOffset(
  place: { left: number; top: number },
  offset: Point2,
  room: FoldCardRoom,
): Point2 {
  const clamp = (value: number, max: number) =>
    Math.max(MARGIN, Math.min(value, Math.max(MARGIN, max)))
  return {
    x: clamp(place.left + offset.x, room.width - FOLD_CARD_WIDTH - MARGIN) - place.left,
    y: clamp(place.top + offset.y, room.height - FOLD_CARD_HEIGHT - MARGIN) - place.top,
  }
}
