/**
 * Arrange: where a parent's unplaced references land around it. Pure; board mm, Y up.
 *
 * Each child goes to the side of the parent its callout is nearest to (a callout near the right
 * edge of a plan puts its detail on the right), so a connector stays short and does not cross the
 * parent. On each side the children are packed along the side in the order of their callouts:
 * right and left in a column from the top down, top and bottom in a row from the left, the column
 * or row centred on the parent's side. A child that would overlap anything already on the board
 * (or a child placed before it) moves outward, away from the parent, until it is clear. Nothing
 * ever overlaps; the layout is a readable ring, not an optimum.
 */
import type { BoardBox, BoardPoint } from './model'

/** Adjustable constants of Arrange. */
export const BOARD_ARRANGE = Object.freeze({
  /** Space between the parent and the first ring, and between neighbours, board mm. */
  gapMm: 20,
  /** How many steps outward a child takes at most before it is put beyond everything. */
  maxSteps: 200,
})

/** A child to place: its size on the board and the board point of the callout it came from. */
export interface ArrangeChild {
  id: string
  width: number
  height: number
  /** The callout's point on the board (where its connector starts). */
  toward: BoardPoint
}

export type ArrangeSide = 'right' | 'top' | 'left' | 'bottom'

/** The side of `box` nearest to `p`, measured in units of the box's half sizes. */
export function sideToward(box: BoardBox, p: BoardPoint): ArrangeSide {
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  const dx = (p.x - cx) / Math.max(box.width / 2, 1e-6)
  const dy = (p.y - cy) / Math.max(box.height / 2, 1e-6)
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'right' : 'left'
  return dy >= 0 ? 'top' : 'bottom'
}

const overlaps = (a: BoardBox, b: BoardBox, gap: number) =>
  a.x < b.x + b.width + gap &&
  b.x < a.x + a.width + gap &&
  a.y < b.y + b.height + gap &&
  b.y < a.y + a.height + gap

const OUTWARD: Record<ArrangeSide, BoardPoint> = {
  right: { x: 1, y: 0 },
  left: { x: -1, y: 0 },
  top: { x: 0, y: 1 },
  bottom: { x: 0, y: -1 },
}

/**
 * The centres of `children` arranged around `parent` (DB7), by id. `obstacles` are the boxes of
 * everything else on the board (the parent's own box is added). No two results overlap, and no
 * result overlaps an obstacle (with `gap` between them).
 */
export function arrangeAround(
  parent: BoardBox,
  children: readonly ArrangeChild[],
  obstacles: readonly BoardBox[],
  gap: number = BOARD_ARRANGE.gapMm,
): Map<string, BoardPoint> {
  const out = new Map<string, BoardPoint>()
  const taken: BoardBox[] = [parent, ...obstacles]
  const sides: Record<ArrangeSide, ArrangeChild[]> = { right: [], top: [], left: [], bottom: [] }
  for (const child of children) sides[sideToward(parent, child.toward)].push(child)
  for (const side of ['right', 'top', 'left', 'bottom'] as const) {
    const list = sides[side]
    if (!list.length) continue
    const vertical = side === 'right' || side === 'left'
    // Along the side: columns top down (callouts highest first), rows left to right.
    const sorted = [...list].sort((a, b) =>
      vertical ? b.toward.y - a.toward.y : a.toward.x - b.toward.x,
    )
    const along = sorted.reduce(
      (sum, child) => sum + (vertical ? child.height : child.width),
      gap * (sorted.length - 1),
    )
    // The row or column centred on the parent's side.
    let cursor = vertical
      ? parent.y + parent.height / 2 + along / 2
      : parent.x + parent.width / 2 - along / 2
    for (const child of sorted) {
      let box: BoardBox
      if (side === 'right')
        box = {
          x: parent.x + parent.width + gap,
          y: cursor - child.height,
          width: child.width,
          height: child.height,
        }
      else if (side === 'left')
        box = {
          x: parent.x - gap - child.width,
          y: cursor - child.height,
          width: child.width,
          height: child.height,
        }
      else if (side === 'top')
        box = {
          x: cursor,
          y: parent.y + parent.height + gap,
          width: child.width,
          height: child.height,
        }
      else
        box = {
          x: cursor,
          y: parent.y - gap - child.height,
          width: child.width,
          height: child.height,
        }
      cursor = vertical ? cursor - child.height - gap : cursor + child.width + gap
      box = clearOf(box, taken, OUTWARD[side], gap)
      taken.push(box)
      out.set(child.id, { x: box.x + box.width / 2, y: box.y + box.height / 2 })
    }
  }
  return out
}

/** `box` moved along `direction` until it overlaps nothing of `taken`. */
function clearOf(
  box: BoardBox,
  taken: readonly BoardBox[],
  direction: BoardPoint,
  gap: number,
): BoardBox {
  let current = box
  for (let step = 0; step < BOARD_ARRANGE.maxSteps; step++) {
    const hit = taken.find((other) => overlaps(current, other, gap / 2))
    if (!hit) return current
    // Just past the box it hit, outward.
    const shift =
      direction.x > 0
        ? hit.x + hit.width + gap - current.x
        : direction.x < 0
          ? current.x + current.width - (hit.x - gap)
          : direction.y > 0
            ? hit.y + hit.height + gap - current.y
            : current.y + current.height - (hit.y - gap)
    const by = Math.max(shift, 1)
    current = { ...current, x: current.x + direction.x * by, y: current.y + direction.y * by }
  }
  // Beyond everything along the direction.
  const far = taken.reduce(
    (edge, other) =>
      direction.x > 0
        ? Math.max(edge, other.x + other.width)
        : direction.x < 0
          ? Math.min(edge, other.x)
          : direction.y > 0
            ? Math.max(edge, other.y + other.height)
            : Math.min(edge, other.y),
    direction.x + direction.y > 0 ? -Infinity : Infinity,
  )
  if (direction.x > 0) return { ...current, x: far + gap }
  if (direction.x < 0) return { ...current, x: far - gap - current.width }
  if (direction.y > 0) return { ...current, y: far + gap }
  return { ...current, y: far - gap - current.height }
}
