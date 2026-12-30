/**
 * Where the explain card goes: beside the row's list, never over it, its top at the row's top.
 * Pure, in viewport pixels (the card is `position: fixed`).
 */

export interface ExplainRect {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

export interface ExplainSize {
  readonly width: number
  readonly height: number
}

export type ExplainSide = 'left' | 'right'

export interface ExplainPlacement {
  readonly left: number
  readonly top: number
  readonly side: ExplainSide
  /**
   * Neither side had room (a viewport narrower than the list and the card): the card is kept in
   * view on the roomier side and may cover part of the list. It takes no pointer events (EC6), so
   * the list still gets every click.
   */
  readonly overlaps: boolean
}

/** Between the list's edge and the card. */
export const EXPLAIN_CARD_GAP = 6
/** Kept free at the viewport's edges. */
export const EXPLAIN_VIEWPORT_MARGIN = 8

export function explainCardPlacement({
  row,
  list,
  card,
  viewport,
  side = 'right',
  gap = EXPLAIN_CARD_GAP,
  margin = EXPLAIN_VIEWPORT_MARGIN,
}: {
  /** The hovered or focused row. */
  row: ExplainRect
  /** The row's list (menu, listbox): the card is beside it. */
  list: ExplainRect
  card: ExplainSize
  viewport: ExplainSize
  /** Tried first; flipped when the card does not fit there. */
  side?: ExplainSide
  gap?: number
  margin?: number
}): ExplainPlacement {
  const leftOf = (s: ExplainSide) =>
    s === 'right' ? list.right + gap : list.left - gap - card.width
  const fits = (s: ExplainSide) =>
    s === 'right' ? leftOf(s) + card.width <= viewport.width - margin : leftOf(s) >= margin
  const other: ExplainSide = side === 'right' ? 'left' : 'right'

  const maxTop = viewport.height - margin - card.height
  const top = Math.max(margin, Math.min(row.top, maxTop))

  if (fits(side)) return { left: leftOf(side), top, side, overlaps: false }
  if (fits(other)) return { left: leftOf(other), top, side: other, overlaps: false }

  const roomRight = viewport.width - margin - (list.right + gap)
  const roomLeft = list.left - gap - margin
  const roomier: ExplainSide =
    roomRight === roomLeft ? side : roomRight > roomLeft ? 'right' : 'left'
  const maxLeft = viewport.width - margin - card.width
  const left = Math.max(margin, Math.min(leftOf(roomier), maxLeft))
  return { left, top, side: roomier, overlaps: true }
}

/**
 * The side a submenu trigger's card goes (EC4): away from its submenu, which opens beside the same
 * list. `submenu` is the open submenu's rect, or null while it is closed: it then opens on the
 * menus' usual side, `side`, so the card takes the other.
 */
export function explainSideAwayFromSubmenu(
  list: ExplainRect,
  submenu: ExplainRect | null,
  side: ExplainSide,
): ExplainSide {
  const submenuSide: ExplainSide = submenu
    ? (submenu.left + submenu.right) / 2 >= (list.left + list.right) / 2
      ? 'right'
      : 'left'
    : side
  return submenuSide === 'right' ? 'left' : 'right'
}
