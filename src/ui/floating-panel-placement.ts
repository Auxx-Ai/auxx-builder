/**
 * Where a floating panel sits in its room (the pane, canvas or window it floats over), CSS px from
 * the room's top-left corner: at a corner with a margin, or at saved fractions of the room, moved
 * by a grip and snapped to a corner when dropped near one. Shared by the PDF Navigator overlay
 * (`src/pdf/view/navigator.ts`, N9), the builder's Color by legend and the floating surface
 * (`src/ui/floating/`).
 *
 * A panel stays fully inside the margins unless it is given a `FloatingOverhang` (FLT22). Fractions
 * are always of the panel's travel, the left and top values it may take, so a saved place stays
 * allowed in any room. Corners sit at the margin either way.
 */

/** A room corner: top left, top right, bottom left, bottom right. */
export type FloatingCorner = 'tl' | 'tr' | 'bl' | 'br'

/** Where the panel sits: at `corner`, else at `position` (fractions of the room), else bottom right. */
export interface FloatingPlacement {
  corner: FloatingCorner | null
  position: { x: number; y: number } | null
}

/** A width and height in CSS px. */
export interface FloatingSize {
  width: number
  height: number
}

/** A box in room CSS px from the room's top-left corner. */
export interface FloatingBox {
  left: number
  top: number
  width: number
  height: number
}

/**
 * How far a panel may leave its room, in CSS px (FLT22): its right edge stays at least `left` from
 * the room's left edge, its left edge at least `right` from the right edge, its top edge at least
 * `bottom` from the bottom edge, and its top edge at `top` or below (its header stays reachable).
 */
export interface FloatingOverhang {
  left: number
  right: number
  top: number
  bottom: number
}

/** The room left around the panel inside the margins, CSS px each way (0 at least). */
function free(room: FloatingSize, extent: FloatingSize, marginPx: number) {
  return {
    x: Math.max(0, room.width - 2 * marginPx - extent.width),
    y: Math.max(0, room.height - 2 * marginPx - extent.height),
  }
}

/** The panel's lowest left and top, and how far each may grow from there (0 at least). */
function travel(
  room: FloatingSize,
  extent: FloatingSize,
  marginPx: number,
  overhang?: FloatingOverhang,
) {
  if (!overhang) {
    const space = free(room, extent, marginPx)
    return { left: marginPx, top: marginPx, x: space.x, y: space.y }
  }
  const left = overhang.left - extent.width
  const top = overhang.top
  return {
    left,
    top,
    x: Math.max(0, room.width - overhang.right - left),
    y: Math.max(0, room.height - overhang.bottom - top),
  }
}

/** A corner as fractions of the free room. */
const CORNER_FRACTIONS: Record<FloatingCorner, { x: number; y: number }> = {
  tl: { x: 0, y: 0 },
  tr: { x: 1, y: 0 },
  bl: { x: 0, y: 1 },
  br: { x: 1, y: 1 },
}

const unit = (value: number) => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 1)

/**
 * The panel's box in the room: at its corner with the margin, else at its saved fractions of the
 * room (kept inside it), else bottom right.
 */
export function floatingBox(
  room: FloatingSize,
  placement: FloatingPlacement,
  extent: FloatingSize,
  marginPx: number,
  overhang?: FloatingOverhang,
): FloatingBox {
  const { width, height } = extent
  if (placement.position && !placement.corner) {
    const range = travel(room, extent, marginPx, overhang)
    return {
      left: range.left + unit(placement.position.x) * range.x,
      top: range.top + unit(placement.position.y) * range.y,
      width,
      height,
    }
  }
  const fractions = CORNER_FRACTIONS[placement.corner ?? 'br']
  const space = free(room, extent, marginPx)
  return {
    left: marginPx + fractions.x * space.x,
    top: marginPx + fractions.y * space.y,
    width,
    height,
  }
}

/** The fractions of a panel with its top-left corner at `topLeft`, kept inside its travel. */
export function floatingPlacementAt(
  room: FloatingSize,
  topLeft: { left: number; top: number },
  extent: FloatingSize,
  marginPx: number,
  overhang?: FloatingOverhang,
): FloatingPlacement {
  const range = travel(room, extent, marginPx, overhang)
  return {
    corner: null,
    position: {
      x: range.x > 0 ? unit((topLeft.left - range.left) / range.x) : 0,
      y: range.y > 0 ? unit((topLeft.top - range.top) / range.y) : 0,
    },
  }
}

/**
 * A resized panel's placement: its corner while it still sits at that corner with its new size,
 * else the fractions of where it is.
 */
export function floatingResizedPlacement(
  room: FloatingSize,
  placement: FloatingPlacement,
  topLeft: { left: number; top: number },
  extent: FloatingSize,
  marginPx: number,
  overhang?: FloatingOverhang,
): FloatingPlacement {
  if (placement.corner) {
    const at = floatingBox(room, placement, extent, marginPx, overhang)
    if (Math.abs(at.left - topLeft.left) < 0.5 && Math.abs(at.top - topLeft.top) < 0.5)
      return placement
  }
  return floatingPlacementAt(room, topLeft, extent, marginPx, overhang)
}

/**
 * Where a panel dropped with its top-left corner at `topLeft` stays: the nearest corner whose place
 * lies within `snapPx` each way, else the drop's fractions of the room, kept inside it.
 */
export function floatingDropPlacement(
  room: FloatingSize,
  topLeft: { left: number; top: number },
  extent: FloatingSize,
  snapPx: number,
  marginPx: number,
  overhang?: FloatingOverhang,
): FloatingPlacement {
  let best: FloatingCorner | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (const corner of Object.keys(CORNER_FRACTIONS) as FloatingCorner[]) {
    const at = floatingBox(room, { corner, position: null }, extent, marginPx)
    const dx = Math.abs(topLeft.left - at.left)
    const dy = Math.abs(topLeft.top - at.top)
    if (dx > snapPx || dy > snapPx) continue
    const distance = Math.hypot(dx, dy)
    if (distance < bestDistance) {
      best = corner
      bestDistance = distance
    }
  }
  if (best) return { corner: best, position: null }
  return floatingPlacementAt(room, topLeft, extent, marginPx, overhang)
}

/** The panel's top-left corner while its grip is dragged by `delta` from `start`, inside its travel. */
export function floatingDraggedTopLeft(
  room: FloatingSize,
  extent: FloatingSize,
  start: { left: number; top: number },
  delta: { x: number; y: number },
  marginPx: number,
  overhang?: FloatingOverhang,
): { left: number; top: number } {
  const range = travel(room, extent, marginPx, overhang)
  const clamp = (value: number, min: number, grow: number) =>
    Math.min(min + grow, Math.max(min, value))
  return {
    left: clamp(start.left + delta.x, range.left, range.x),
    top: clamp(start.top + delta.y, range.top, range.y),
  }
}
