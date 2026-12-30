/**
 * Where the edge badges of the selected area stand, and which shrink to a tick. One pass for the
 * varying and Side slope badges together. Pure and deterministic; pane px; no React or DOM. It
 * reads no pane bounds, so panning changes nothing, and hover is not an input, so moving the
 * pointer can never reshuffle the sheet.
 *
 * Rank 0 and 1 are forced: always full, on the older path (within the ends, then just past one, then
 * least overlap). Ranks 2 to 4 are full only wholly within their edge's ends and clear of what is placed.
 */
import type { Point2 } from '../../geometry/vec2'

/** A rectangle on the pane, px, y down. */
export interface PaneBox {
  left: number
  top: number
  right: number
  bottom: number
}

/** One badge that stands beside an edge and may slide along it; pane px. */
export interface PaneEdgeBadge {
  key: string
  /** The edge's two ends. */
  from: Point2
  to: Point2
  /** Where it stands when nothing is in the way: its centre. */
  home: Point2
  width: number
  height: number
}

/**
 * 0 the open editor; 1 Shift targets and the last picked edge; 2 other picked edges; 3 a value; 4 blank,
 * and a Side slope reading Vertical. 0 and 1 are forced.
 */
export type EdgeBadgeRank = 0 | 1 | 2 | 3 | 4

export interface EdgeBadgeInput extends PaneEdgeBadge {
  /** Namespaced: varying and Side slope keys may not collide. */
  key: string
  /** `${loop}.${index}`: both kinds on one edge share a tick and a peek. Not read by the pass. */
  edge: string
  rank: EdgeBadgeRank
  /** The shown value is worked out, not saved. */
  worked: boolean
}

export interface ArrangedEdgeBadge {
  state: 'full' | 'tick'
  /** The badge's centre if full; else where it would stand: its home. */
  at: Point2
  /** Slide from home as a share of the edge, for the next pass; 0 for a tick. */
  share: number
  /** The rank it had in this pass, so the next can tell a changed rank from a changed camera. */
  rank: EdgeBadgeRank
  /** Its edge's on-screen length in this pass: no tick expands while the edge is shrinking. */
  length: number
}

/** Space kept between a badge and what it slid clear of. */
export const BADGE_CLEARANCE_PX = 2
/** A tick becomes full only with this much spare along its edge, and this much clearance. */
export const EXPAND_MARGIN_PX = 8

const SLIDE_TOLERANCE = 1e-6
const ZERO_LENGTH = 1e-9

/** The box of a badge of this size centred on `center`. */
export const edgeBadgeBox = (
  badge: { width: number; height: number },
  center: Point2,
): PaneBox => ({
  left: center.x - badge.width / 2,
  top: center.y - badge.height / 2,
  right: center.x + badge.width / 2,
  bottom: center.y + badge.height / 2,
})

/** Where on one axis a span of half size `half`, moving `rate` per unit, overlaps `[low, high]`. */
function blockedOnAxis(
  start: number,
  rate: number,
  half: number,
  low: number,
  high: number,
  clearance: number,
): [number, number] | null {
  const [near, far] = [low - half - clearance, high + half + clearance]
  if (Math.abs(rate) < 1e-9) return start > near && start < far ? [-Infinity, Infinity] : null
  const [a, b] = [(near - start) / rate, (far - start) / rate]
  return a < b ? [a, b] : [b, a]
}

/** Which slides along `along` (px from home) leave `badge` over `box`, as an open interval. */
function blockedAlong(
  badge: PaneEdgeBadge,
  along: Point2,
  box: PaneBox,
  clearance: number,
): [number, number] | null {
  const x = blockedOnAxis(badge.home.x, along.x, badge.width / 2, box.left, box.right, clearance)
  if (!x) return null
  const y = blockedOnAxis(badge.home.y, along.y, badge.height / 2, box.top, box.bottom, clearance)
  if (!y) return null
  const [low, high] = [Math.max(x[0], y[0]), Math.min(x[1], y[1])]
  return low < high ? [low, high] : null
}

const overlapArea = (a: PaneBox, b: PaneBox): number =>
  Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
  Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))

/** The nearer to home first; of two as near, the forward one, so the same input gives the same place. */
const nearerSlide = (a: number, b: number): number => Math.abs(a) - Math.abs(b) || b - a

/** How far a slide may go either way. */
type SlideRange = readonly [number, number]
type Blocked = readonly (readonly [number, number])[]

const isClear = (blocked: Blocked, slide: number): boolean =>
  !blocked.some(([a, b]) => slide > a + SLIDE_TOLERANCE && slide < b - SLIDE_TOLERANCE)

/** The clear slide nearest home within `range`, or null. */
function clearSlide(blocked: Blocked, [low, high]: SlideRange): number | null {
  const open = (slide: number) => slide >= low && slide <= high && isClear(blocked, slide)
  return [0, low, high, ...blocked.flat()].filter(open).sort(nearerSlide)[0] ?? null
}

interface Measured {
  badge: EdgeBadgeInput
  length: number
  along: Point2
  /** Spare on each side of the badge along its edge; below 0 the edge is shorter than the badge. */
  room: number
  /** Within the ends, home always allowed: the forced path. */
  forcedWithin: SlideRange
  /** Reaching just past one end: the forced path's second try. */
  forcedPast: SlideRange
  /** Wholly within the ends, home not excepted; means something only when `room` is at least 0. */
  strict: SlideRange
}

function measure(badge: EdgeBadgeInput): Measured {
  const length = Math.hypot(badge.to.x - badge.from.x, badge.to.y - badge.from.y)
  const along =
    length > ZERO_LENGTH
      ? { x: (badge.to.x - badge.from.x) / length, y: (badge.to.y - badge.from.y) / length }
      : { x: 1, y: 0 }
  const half = (Math.abs(along.x) * badge.width + Math.abs(along.y) * badge.height) / 2
  // Home need not stand square to the edge's middle (it leans toward the area's middle).
  const lean =
    (badge.home.x - (badge.from.x + badge.to.x) / 2) * along.x +
    (badge.home.y - (badge.from.y + badge.to.y) / 2) * along.y
  const rangeOf = (reach: number): SlideRange => [
    Math.min(0, -reach - lean),
    Math.max(0, reach - lean),
  ]
  const room = length / 2 - half
  return {
    badge,
    length,
    along,
    room,
    forcedWithin: rangeOf(Math.max(0, room)),
    forcedPast: rangeOf(length / 2 + half),
    strict: [-room - lean, room - lean],
  }
}

/** Rank; saved before worked-out; least room; key. The same input gives the same order in any order. */
const byPriority = (a: Measured, b: Measured): number =>
  a.badge.rank - b.badge.rank ||
  Number(a.badge.worked) - Number(b.badge.worked) ||
  a.room - b.room ||
  (a.badge.key < b.badge.key ? -1 : a.badge.key > b.badge.key ? 1 : 0)

const centerAt = ({ badge, along }: Measured, slide: number): Point2 => ({
  x: badge.home.x + along.x * slide,
  y: badge.home.y + along.y * slide,
})

/** Where a slide kept as a share of the edge now falls. */
const slideOfShare = ({ length }: Measured, share: number): number =>
  length > ZERO_LENGTH ? share * length : 0

/** The box `measured` could cover anywhere in `range`, widened by `clearance`. */
function sweptBox(measured: Measured, range: SlideRange, clearance: number): PaneBox {
  const { width, height } = measured.badge
  const [a, b] = [centerAt(measured, range[0]), centerAt(measured, range[1])]
  const [halfX, halfY] = [width / 2 + clearance, height / 2 + clearance]
  return {
    left: Math.min(a.x, b.x) - halfX,
    top: Math.min(a.y, b.y) - halfY,
    right: Math.max(a.x, b.x) + halfX,
    bottom: Math.max(a.y, b.y) + halfY,
  }
}

/** What `lists` of boxes block of the slides in `range`; a blocked slide outside it may be left out. */
function blockedWithin(
  measured: Measured,
  range: SlideRange,
  clearance: number,
  ...lists: (readonly PaneBox[])[]
): [number, number][] {
  const swept = sweptBox(measured, range, clearance)
  const blocked: [number, number][] = []
  for (const boxes of lists)
    for (const box of boxes) {
      // Cheap, and most boxes on a large outline are nowhere near.
      if (
        box.right <= swept.left ||
        box.left >= swept.right ||
        box.bottom <= swept.top ||
        box.top >= swept.bottom
      )
        continue
      const interval = blockedAlong(measured.badge, measured.along, box, clearance)
      if (interval) blocked.push(interval)
    }
  return blocked
}

/** Whether the badge may stand at `slide`, clear of `lists` at today's clearance. */
const clearAt = (measured: Measured, slide: number, ...lists: (readonly PaneBox[])[]): boolean =>
  isClear(blockedWithin(measured, [slide, slide], BADGE_CLEARANCE_PX, ...lists), slide)

const inRange = (slide: number, [low, high]: SlideRange): boolean =>
  slide >= low - SLIDE_TOLERANCE && slide <= high + SLIDE_TOLERANCE

/** The forced path: within the ends, then just past one, then the least overlap within the ends. */
function forcedSlide(measured: Measured, taken: readonly PaneBox[]): number {
  const { badge, along, forcedWithin: within, forcedPast: past } = measured
  const blocked = taken.flatMap((box) => {
    const interval = blockedAlong(badge, along, box, BADGE_CLEARANCE_PX)
    return interval ? [interval] : []
  })
  const slide = clearSlide(blocked, within) ?? clearSlide(blocked, past)
  if (slide !== null) return slide
  const overlapAt = (candidate: number) =>
    taken.reduce(
      (sum, box) => sum + overlapArea(edgeBadgeBox(badge, centerAt(measured, candidate)), box),
      0,
    )
  return [0, ...within, ...blocked.flat()]
    .filter((candidate) => candidate >= within[0] && candidate <= within[1])
    .sort((a, b) => overlapAt(a) - overlapAt(b) || nearerSlide(a, b))[0]
}

/**
 * Places every badge, full or tick. Given the previous result it stays still: a full badge keeps its
 * slide while clear and within the ends; a tick expands only with `EXPAND_MARGIN_PX` to spare, never
 * while `moving` or while its edge shrinks, and does not push out a full badge unless its own rank has
 * risen. So a pass after a zoom out may leave a tick the next pass at that same zoom expands: run it
 * again when the view comes to rest. Clear `previous` when the selected object or the shown field
 * changes. A forced badge is full even while `moving`.
 *
 * About O(n × (n + fixed)) for ranks 2 to 4 in box comparisons; only forced badges can take the
 * least-overlap sort, near cubic in the worst case.
 */
export function arrangeEdgeBadges(input: {
  badges: readonly EdgeBadgeInput[]
  fixed: readonly PaneBox[]
  previous: ReadonlyMap<string, ArrangedEdgeBadge> | null
  moving: boolean
}): Map<string, ArrangedEdgeBadge> {
  const { previous, moving } = input
  const ordered = input.badges.map(measure).sort(byPriority)
  const forcedCount = ordered.filter(({ badge }) => badge.rank <= 1).length
  const taken: PaneBox[] = [...input.fixed]
  const fixedCount = taken.length
  const arranged = new Map<string, ArrangedEdgeBadge>()
  const placeFull = (measured: Measured, slide: number) => {
    const at = centerAt(measured, slide)
    taken.push(edgeBadgeBox(measured.badge, at))
    arranged.set(measured.badge.key, {
      state: 'full',
      at,
      share: measured.length > ZERO_LENGTH ? slide / measured.length : 0,
      rank: measured.badge.rank,
      length: measured.length,
    })
  }
  const placeTick = ({ badge, length }: Measured) =>
    arranged.set(badge.key, { state: 'tick', at: badge.home, share: 0, rank: badge.rank, length })

  for (const measured of ordered.slice(0, forcedCount)) {
    const before = previous?.get(measured.badge.key)
    const stood = before?.state === 'full' ? slideOfShare(measured, before.share) : null
    if (measured.badge.rank === 0) {
      // The open editor stands where its badge stood, and neighbours under it give way. It keeps
      // apart only from other editors. A point's editor has no edge to slide along.
      if (measured.length <= ZERO_LENGTH) placeFull(measured, 0)
      else if (stood !== null && clearAt(measured, stood, taken.slice(fixedCount)))
        placeFull(measured, stood)
      else placeFull(measured, forcedSlide(measured, taken))
    } else if (
      stood !== null &&
      inRange(stood, measured.forcedWithin) &&
      clearAt(measured, stood, taken)
    ) {
      placeFull(measured, stood)
    } else {
      placeFull(measured, forcedSlide(measured, taken))
    }
  }

  // The full badges that can stay, best first, so that nothing later pushes them out without cause.
  const rest = ordered.slice(forcedCount)
  const holders: number[] = []
  const held: PaneBox[] = []
  rest.forEach((measured, index) => {
    const before = previous?.get(measured.badge.key)
    if (before?.state !== 'full' || before.rank < 2 || measured.room < -SLIDE_TOLERANCE) return
    const stood = slideOfShare(measured, before.share)
    if (inRange(stood, measured.strict) && clearAt(measured, stood, taken, held)) {
      holders.push(index)
      held.push(edgeBadgeBox(measured.badge, centerAt(measured, stood)))
    }
  })

  let nextHolder = 0
  rest.forEach((measured, index) => {
    while (nextHolder < holders.length && holders[nextHolder] <= index) nextHolder++
    if (measured.room < -SLIDE_TOLERANCE) return void placeTick(measured)
    const before = previous?.get(measured.badge.key)
    const { strict } = measured
    /** The nearest clear slide; past the full badges still to come as well, unless `over` them. */
    const nearest = (clearance: number, over = false) =>
      clearSlide(
        over
          ? blockedWithin(measured, strict, clearance, taken)
          : blockedWithin(measured, strict, clearance, taken, held.slice(nextHolder)),
        strict,
      )
    let slide: number | null
    if (before?.state === 'full') {
      const stood = slideOfShare(measured, before.share)
      if (before.rank >= 2) {
        // It stays while clear. Moved off by a higher rank it slides, over a lower one as a last resort.
        slide =
          inRange(stood, measured.strict) && clearAt(measured, stood, taken)
            ? stood
            : (nearest(BADGE_CLEARANCE_PX) ?? nearest(BADGE_CLEARANCE_PX, true))
      } else {
        // No longer forced: it stays if it now fits, and returns to a tick if not.
        slide =
          inRange(stood, measured.strict) && clearAt(measured, stood, taken, held.slice(nextHolder))
            ? stood
            : nearest(BADGE_CLEARANCE_PX)
      }
    } else if (before) {
      // A tick. Its rank having risen, it takes its place over a lower rank, with no margin: that is
      // a change in what matters, not a threshold that a held zoom could flicker over.
      // Otherwise it waits while its edge shrinks: a neighbour that just ticked frees room only for a
      // moment on the way out, so taking it would flip this badge back and forth down one zoom.
      if (moving) slide = null
      else if (before.rank > measured.badge.rank) slide = nearest(BADGE_CLEARANCE_PX, true)
      else if (measured.length < before.length - SLIDE_TOLERANCE) slide = null
      else slide = measured.room * 2 >= EXPAND_MARGIN_PX ? nearest(EXPAND_MARGIN_PX) : null
    } else {
      slide = nearest(BADGE_CLEARANCE_PX)
    }
    if (slide === null) placeTick(measured)
    else placeFull(measured, slide)
  })
  return arranged
}

/**
 * Where each badge stands (item 4), every one forced, with no previous result: at home, or slid
 * along its edge to the nearest place clear of `keepOut` and of the badges placed before it. Those
 * with least room go first, so a short edge keeps its place and a long one moves. A badge stays
 * beside its edge: wholly within its ends if it can; else reaching just past one end; where nothing
 * is clear, at the place within its ends with least overlap.
 */
export function placeEdgeBadges(
  badges: readonly PaneEdgeBadge[],
  keepOut: readonly PaneBox[],
): Map<string, Point2> {
  const arranged = arrangeEdgeBadges({
    badges: badges.map((badge) => ({ ...badge, edge: badge.key, rank: 1, worked: false })),
    fixed: keepOut,
    previous: null,
    moving: false,
  })
  return new Map([...arranged].map(([key, { at }]) => [key, at]))
}
