/**
 * A clip's outline edited by hand: the checks Finish of Edit sketch and the agent's
 * `edit_clip_outline` run (`outlineIssues`), and the clip after the edit (`withOutline`: the new
 * region with the page kept in place, the masks, and `outlineEdited`). Pure; page mm.
 *
 * The rules: every loop of the outline and of each mask is a closed simple loop (no part of it
 * crossing, touching or running back over another part); no two loops of the outline, or of one
 * mask, cross or touch (a loop inside another is a hole, even-odd: DB22); a mask lies inside the
 * outline's area, not across its edge nor in a hole (DB23). Masks may overlap each other.
 */
import { boundsOf, type Box2, classifySegments, type Point2 } from '../geometry/vec2'
import { withRegion } from './geometry'
import { flattenLoop, regionLoops, ringsContain } from './loops'
import type { BoardLoop, BoardMask, BoardPlacement, BoardRegion } from './model'

/** Where an issue is: the outline, or a mask by id; `loop` is the loop's index there. */
export type BoardOutlinePart = { kind: 'outline' } | { kind: 'mask'; maskId: string }

export type BoardOutlineIssueCode =
  | 'no-loops'
  | 'loop-too-small'
  | 'loop-crosses-itself'
  | 'loops-cross'
  | 'mask-outside'
  | 'mask-ids'

/** One reason Finish refuses an outline, said for the person. */
export interface BoardOutlineIssue {
  code: BoardOutlineIssueCode
  part: BoardOutlinePart
  loop?: number
  message: string
}

/** The smallest area a loop may cover, page mm² (a loop folded flat is no loop). */
const MIN_LOOP_AREA_MM2 = 1e-4
/** Contact closer than this counts as touching, page mm. */
const CONTACT_TOLERANCE_MM = 1e-6

interface Ring {
  points: Point2[]
  box: Box2
}

const ringOf = (loop: Readonly<BoardLoop>): Ring => {
  const points = flattenLoop(loop)
  return { points, box: boundsOf(points) }
}

const boxesMeet = (a: Box2, b: Box2) =>
  a.x <= b.x + b.width + CONTACT_TOLERANCE_MM &&
  b.x <= a.x + a.width + CONTACT_TOLERANCE_MM &&
  a.y <= b.y + b.height + CONTACT_TOLERANCE_MM &&
  b.y <= a.y + a.height + CONTACT_TOLERANCE_MM

const segment = (ring: Ring, i: number): [Point2, Point2] => [
  ring.points[i],
  ring.points[(i + 1) % ring.points.length],
]

function area(points: readonly Point2[]): number {
  let sum = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    sum += a.x * b.y - b.x * a.y
  }
  return Math.abs(sum / 2)
}

/** Whether the ring crosses, touches or runs back over itself. */
function crossesItself(ring: Ring): boolean {
  const n = ring.points.length
  for (let i = 0; i < n; i++) {
    const [a1, a2] = segment(ring, i)
    for (let j = i + 1; j < n; j++) {
      const [b1, b2] = segment(ring, j)
      const adjacent = j === i + 1 || (i === 0 && j === n - 1)
      const relation = classifySegments(a1, a2, b1, b2, CONTACT_TOLERANCE_MM)
      if (relation.kind === 'disjoint') continue
      // Neighbours share their end; only running back over each other is wrong.
      if (adjacent && relation.kind === 'touching') continue
      return true
    }
  }
  return false
}

/** Whether two rings cross or touch. */
function ringsMeet(a: Ring, b: Ring): boolean {
  if (!boxesMeet(a.box, b.box)) return false
  for (let i = 0; i < a.points.length; i++) {
    const [a1, a2] = segment(a, i)
    for (let j = 0; j < b.points.length; j++) {
      const [b1, b2] = segment(b, j)
      if (classifySegments(a1, a2, b1, b2, CONTACT_TOLERANCE_MM).kind !== 'disjoint') return true
    }
  }
  return false
}

/** The issues of one part's loops on their own (simple loops, none meeting another). */
function partIssues(loops: readonly BoardLoop[], part: BoardOutlinePart, rings: Ring[]) {
  const issues: BoardOutlineIssue[] = []
  const what = part.kind === 'outline' ? 'The outline' : 'A mask'
  if (!loops.length) {
    issues.push({ code: 'no-loops', part, message: `${what} needs at least one closed loop.` })
    return issues
  }
  loops.forEach((loop, index) => {
    const ring = ringOf(loop)
    rings.push(ring)
    const small = ring.points.length < 3
    if (!small && crossesItself(ring))
      issues.push({
        code: 'loop-crosses-itself',
        part,
        loop: index,
        message: `${what} has a loop that crosses or touches itself.`,
      })
    else if (small || area(ring.points) < MIN_LOOP_AREA_MM2)
      issues.push({
        code: 'loop-too-small',
        part,
        loop: index,
        message: `${what} has a loop with no area.`,
      })
  })
  for (let i = 0; i < rings.length; i++)
    for (let j = i + 1; j < rings.length; j++)
      if (ringsMeet(rings[i], rings[j])) {
        issues.push({
          code: 'loops-cross',
          part,
          loop: j,
          message: `${what} has loops that cross or touch. A loop inside another is a hole; keep them apart.`,
        })
      }
  return issues
}

/**
 * The reasons an edited outline cannot be kept (empty when it can): closed simple loops, loops
 * apart from each other, masks inside the outline (DB22, DB23). Ids of masks are unique.
 */
export function outlineIssues(input: {
  region: BoardRegion
  masks?: readonly BoardMask[]
}): BoardOutlineIssue[] {
  const outlineRings: Ring[] = []
  const issues = partIssues(regionLoops(input.region), { kind: 'outline' }, outlineRings)
  const ids = new Set<string>()
  for (const mask of input.masks ?? []) {
    const part: BoardOutlinePart = { kind: 'mask', maskId: mask.id }
    if (ids.has(mask.id))
      issues.push({ code: 'mask-ids', part, message: `The mask id “${mask.id}” is used twice.` })
    ids.add(mask.id)
    const rings: Ring[] = []
    const own = partIssues(mask.loops, part, rings)
    issues.push(...own)
    if (own.length) continue
    const outside = rings.findIndex(
      (ring) =>
        outlineRings.some((outer) => ringsMeet(ring, outer)) ||
        !ringsContain(
          outlineRings.map((outer) => outer.points),
          ring.points[0],
        ),
    )
    if (outside >= 0)
      issues.push({
        code: 'mask-outside',
        part,
        loop: outside,
        message: 'A mask must lie inside the outline, not across its edge or in a hole.',
      })
  }
  return issues
}

/**
 * `clip` with an outline edited by hand (DB24, DB26): the new `region` with the placement
 * recomputed so the page stays put (`withRegion`), its `masks` (absent when none), and
 * `outlineEdited`. Not validated here: run `outlineIssues` first.
 */
export function withOutline<
  C extends {
    source: { region: BoardRegion }
    placement: BoardPlacement
    masks?: BoardMask[]
    outlineEdited?: true
  },
>(clip: C, outline: { region: BoardRegion; masks?: readonly BoardMask[] }, pageRotationCw = 0): C {
  const next = withRegion(clip, outline.region, pageRotationCw)
  const masks = structuredClone([...(outline.masks ?? [])])
  if (masks.length) next.masks = masks
  else delete next.masks
  next.outlineEdited = true
  return next
}

/** A region as `loops` (box and polygon converted), as Edit sketch starts from. */
export const loopsRegionOf = (region: BoardRegion): BoardRegion =>
  region.kind === 'loops' ? structuredClone(region) : { kind: 'loops', loops: regionLoops(region) }
