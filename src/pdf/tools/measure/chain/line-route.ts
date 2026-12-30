/**
 * Detect's route: the drawn lines the cursor has gone along since the last commit, over connected
 * lines of any look. Pure, one immutable value per step, over what the walk reads
 * (`line-follow.ts`).
 *
 * - **Start (DF3):** a placed point on a drawn line starts the route at once. From a point off the
 *   lines, the cursor first goes `startPx` along one line, so crossing a line starts nothing.
 * - **A step:** the cursor stays on the route's current line, takes a connected line it is closer to
 *   by a margin (DF17), or falls back on the route. Only connected lines are looked at, so a close
 *   parallel cannot take the route. Curves are left out (DF9).
 * - **Moving back shrinks it:** a piece of the route under the cursor cuts the route back to there,
 *   and a route node reached again by other lines cuts it back to that node. This is what removes
 *   an out-and-back spur at a tick.
 * - **Off the lines:** the route slides on its line up to `releasePx` off it, and holds its last
 *   point past that.
 * - **Closing:** a route that may close on its anchor (an Area's or Perimeter's first point,
 *   `closes`) is not cut back when it comes round to it: it may take its first line behind the
 *   anchor, a later piece from the anchor is no loop to leave out, and a cursor just past the
 *   anchor (`closePx`) holds the closed route instead of shrinking it to the first piece.
 */
import { PDF_DETECT_FOLLOW, PDF_LINEAR_DETECT } from '../../../../config/pdf-policy'
import { distance, type Point2 } from '../../../../geometry/vec2'
import {
  closestOn,
  edgeEnds,
  edgeLook,
  edgesNear,
  exitsAt,
  gapExit,
  isCurve,
  type LineFollowPage,
  sameLook,
} from './line-follow'

const STRAIGHT_COS = Math.cos((PDF_DETECT_FOLLOW.straightDeg * Math.PI) / 180)

/** A stretch of one edge the route goes along. */
export interface LineRoutePiece {
  edge: number
  from: Point2
  to: Point2
}

export interface LineRoute {
  /** The last commit: the route runs from here, straight to its first piece if off the line. */
  anchor: Point2
  pieces: readonly LineRoutePiece[]
  /** The cursor of the last step. */
  cursor: Point2 | null
  /** Before the first piece: the line the cursor is going along, and where it took it. */
  entry: { edge: number; point: Point2 } | null
  /** The anchor is an outline's first point: the route may close there (DF11). */
  closes?: boolean
}

export const beginLineRoute = (anchor: Point2, options: { closes?: boolean } = {}): LineRoute => ({
  anchor,
  pieces: [],
  cursor: null,
  entry: null,
  ...(options.closes ? { closes: true } : {}),
})

const meets = (a: Point2, b: Point2) => distance(a, b) <= PDF_DETECT_FOLLOW.junctionMm

/** Where two segments meet: they cross, or an end of one lies on the other. */
function meeting(a: Point2, b: Point2, c: Point2, d: Point2): Point2 | null {
  const rx = b.x - a.x
  const ry = b.y - a.y
  const sx = d.x - c.x
  const sy = d.y - c.y
  const denominator = rx * sy - ry * sx
  if (denominator !== 0) {
    const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / denominator
    const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / denominator
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return { x: a.x + t * rx, y: a.y + t * ry }
  }
  for (const [point, p, q] of [
    [a, c, d],
    [b, c, d],
    [c, a, b],
    [d, a, b],
  ] as const) {
    const on = closestOn(p, q, point)
    if (meets(on, point)) return on
  }
  return null
}

interface Target {
  edge: number
  point: Point2
  distanceMm: number
}

/** A line the sweep got to: the pieces to it, the last one ending on it. */
interface Reached {
  edge: number
  from: Point2
  cost: number
  path: readonly LineRoutePiece[]
}

/** The targets connected to `seeds`, over line ends and gaps, within `budget` along the lines. */
function search(
  page: LineFollowPage,
  seeds: readonly Reached[],
  targets: readonly Target[],
  budget: number,
): Map<number, Reached> {
  const found = new Map<number, Reached>()
  const queue = [...seeds]
  const seen = new Set(seeds.map((seed) => seed.edge))
  for (let head = 0; head < queue.length; head++) {
    const here = queue[head]
    const [a, b] = edgeEnds(page, here.edge)
    for (const target of targets) {
      if (target.edge === here.edge) {
        // Come to over a gap.
        const cost = here.cost + distance(here.from, target.point)
        if (here.path.length && cost <= budget && !found.has(target.edge))
          found.set(target.edge, { ...here, cost })
        continue
      }
      const [c, d] = edgeEnds(page, target.edge)
      const at = meeting(a, b, c, d)
      if (!at) continue
      const cost = here.cost + distance(here.from, at) + distance(at, target.point)
      const known = found.get(target.edge)
      if (cost <= budget && (!known || cost < known.cost))
        found.set(target.edge, {
          edge: target.edge,
          from: at,
          cost,
          path: [...here.path, { edge: here.edge, from: here.from, to: at }],
        })
    }
    if (queue.length >= PDF_DETECT_FOLLOW.maxReachLines) continue
    for (const [end, other] of [
      [a, b],
      [b, a],
    ]) {
      const cost = here.cost + distance(here.from, end)
      if (cost > budget) continue
      const path = [...here.path, { edge: here.edge, from: here.from, to: end }]
      for (const exit of exitsAt(page, end)) {
        if (seen.has(exit.edge) || isCurve(page, exit.edge)) continue
        seen.add(exit.edge)
        queue.push({ edge: exit.edge, from: exit.at, cost, path })
      }
      if (distance(end, other) === 0) continue
      const outward = {
        x: (end.x - other.x) / distance(end, other),
        y: (end.y - other.y) / distance(end, other),
      }
      const gap = gapExit(page, end, outward, edgeLook(page, here.edge), here.edge)
      if (gap && !seen.has(gap.edge)) {
        seen.add(gap.edge)
        queue.push({ edge: gap.edge, from: gap.at, cost: cost + distance(end, gap.at), path })
      }
    }
  }
  return found
}

/** The lines near the cursor a route can go on to. */
const targetsNear = (page: LineFollowPage, cursor: Point2, reachMm: number): Target[] =>
  edgesNear(page, cursor, reachMm).filter((near) => !isCurve(page, near.edge))

/**
 * The pieces with every stretch between two visits to a node left out. `anchor`: an outline's
 * first point (DF11); coming back round to it closes the outline, which is no loop to leave out.
 */
function withoutLoops(
  pieces: readonly LineRoutePiece[],
  anchor: Point2 | null = null,
): readonly LineRoutePiece[] {
  for (let later = pieces.length - 1; later > 0; later--)
    for (let earlier = 0; earlier < later; earlier++)
      if (
        meets(pieces[earlier].from, pieces[later].from) &&
        !(earlier === 0 && anchor && meets(pieces[0].from, anchor))
      )
        return withoutLoops(
          [
            ...pieces.slice(0, earlier),
            { ...pieces[later], from: pieces[earlier].from },
            ...pieces.slice(later + 1),
          ],
          anchor,
        )
  return pieces
}

/** The route's first piece, or still none: `DF3`. */
function firstStep(
  page: LineFollowPage,
  route: LineRoute,
  cursor: Point2,
  mmPerPixel: number,
): LineRoute {
  const { junctionMm, grabPx, onLinePx, reachGrabs, startPx } = PDF_DETECT_FOLLOW
  const grab = grabPx * mmPerPixel
  const targets = targetsNear(page, cursor, grab)
  if (!targets.length) return { ...route, entry: null }
  const onLine = Math.max(junctionMm, onLinePx * mmPerPixel)
  // The lines through the placed point's nearest one: not a close parallel beside it.
  const under = edgesNear(page, route.anchor, onLine).filter((near) => !isCurve(page, near.edge))
  const seeds: Reached[] = under
    .filter((near) => near.distanceMm <= under[0].distanceMm + junctionMm)
    .map((near) => ({ edge: near.edge, from: near.point, cost: 0, path: [] }))
  if (seeds.length) {
    const budget = reachGrabs * grab + distance(route.anchor, cursor)
    let best: LineRoutePiece[] | null = null
    let bestMiss = Number.POSITIVE_INFINITY
    const reached = search(page, seeds, targets, budget)
    for (const target of targets) {
      const seed = seeds.find((item) => item.edge === target.edge)
      const way = seed ?? reached.get(target.edge)
      if (!way || target.distanceMm >= bestMiss) continue
      bestMiss = target.distanceMm
      best = [...way.path, { edge: target.edge, from: way.from, to: target.point }]
    }
    if (best) return { ...route, pieces: withoutLoops(best, closeAnchor(route)), entry: null }
  }
  const held = route.entry && targets.find((target) => target.edge === route.entry?.edge)
  if (!route.entry || !held) {
    const { edge, point } = targets[0]
    return { ...route, entry: { edge, point } }
  }
  if (distance(route.entry.point, held.point) < startPx * mmPerPixel) return route
  return {
    ...route,
    pieces: [{ edge: held.edge, from: route.entry.point, to: held.point }],
    entry: null,
  }
}

/** The anchor a route may close on (DF11), or null. */
const closeAnchor = (route: LineRoute): Point2 | null => (route.closes ? route.anchor : null)

/** One step of the cursor along the lines. */
function sweepStep(
  page: LineFollowPage,
  route: LineRoute,
  cursor: Point2,
  mmPerPixel: number,
): LineRoute {
  if (!route.pieces.length) return firstStep(page, route, cursor, mmPerPixel)
  const { grabPx, otherStyleFactor, reachGrabs, switchShare } = PDF_DETECT_FOLLOW
  const grab = grabPx * mmPerPixel
  const margin = switchShare * grab
  const pieces = route.pieces
  const tail = pieces[pieces.length - 1]
  const [a, b] = edgeEnds(page, tail.edge)
  const onTail = closestOn(a, b, cursor)
  const tailOff = distance(onTail, cursor)
  // A route that never left the placed point lets go of its line, so another can start one.
  if (pieces.length === 1 && meets(tail.from, tail.to) && tailOff > grab)
    return firstStep(page, { ...route, pieces: [] }, cursor, mmPerPixel)
  const stay = tailOff <= PDF_LINEAR_DETECT.releasePx * mmPerPixel
  // On its line the route slides; past `releasePx` it holds its last point.
  let best = stay ? tailOff : Number.POSITIVE_INFINITY
  let next: readonly LineRoutePiece[] = stay
    ? [...pieces.slice(0, -1), { ...tail, to: onTail }]
    : pieces
  // DF11: come round to the outline's first point, the route holds there while the cursor is near.
  const anchor = closeAnchor(route)
  const closed =
    !!anchor &&
    pieces.length > 1 &&
    meets(stay ? onTail : tail.to, anchor) &&
    distance(cursor, anchor) <= PDF_DETECT_FOLLOW.closePx * mmPerPixel
  for (let i = pieces.length - 2; i >= (closed ? 1 : 0); i--) {
    const piece = pieces[i]
    // An outline's first line behind its first point is no part of the route to go back along.
    const on =
      i === 0 && anchor
        ? closestOn(piece.from, piece.to, cursor)
        : closestOn(...edgeEnds(page, piece.edge), cursor)
    // Over the first piece again, a closing route stays on its last piece (DF11).
    const off = distance(on, cursor) + (i === 0 && anchor ? PDF_DETECT_FOLLOW.junctionMm : 0)
    if (off <= grab && off < best) {
      best = off
      next = [...pieces.slice(0, i), { ...piece, to: on }]
    }
  }
  // DF11: an outline's first line behind its first point is still to be gone along, to close it.
  const behind = (piece: LineRoutePiece, point: Point2) =>
    !!anchor &&
    pieces.length > 1 &&
    (point.x - piece.from.x) * (piece.to.x - piece.from.x) +
      (point.y - piece.from.y) * (piece.to.y - piece.from.y) <
      0
  const targets = targetsNear(page, cursor, grab).filter(
    (target) =>
      !pieces.some(
        (piece, index) =>
          (piece.edge === target.edge && !(index === 0 && behind(piece, target.point))) ||
          meets(closestOn(piece.from, piece.to, target.point), target.point),
      ),
  )
  if (targets.length) {
    const look = edgeLook(page, tail.edge)
    const seed: Reached = { edge: tail.edge, from: tail.to, cost: 0, path: [] }
    const reached = search(page, [seed], targets, reachGrabs * grab)
    for (const target of targets) {
      const way = reached.get(target.edge)
      if (!way) continue
      const penalty = sameLook(look, edgeLook(page, target.edge))
        ? margin
        : margin * otherStyleFactor
      if (target.distanceMm + penalty >= best) continue
      best = target.distanceMm + penalty
      const [first, ...rest] = way.path
      next = withoutLoops(
        [
          ...pieces.slice(0, -1),
          { ...tail, to: first.to },
          ...rest,
          { edge: target.edge, from: way.from, to: target.point },
        ],
        anchor,
      )
    }
  }
  return { ...route, pieces: next }
}

/**
 * The route with the cursor at `cursor`. A long jump is swept in steps of about `grabPx`, so a fast
 * hand goes through the same junctions a slow one does.
 */
export function sweepLineRoute(
  page: LineFollowPage,
  route: LineRoute,
  cursor: Point2,
  mmPerPixel: number,
): LineRoute {
  const from = route.cursor ?? cursor
  const grab = PDF_DETECT_FOLLOW.grabPx * mmPerPixel
  const steps = Math.min(
    PDF_DETECT_FOLLOW.maxSteps,
    Math.max(1, Math.ceil(distance(from, cursor) / grab)),
  )
  let swept = route
  for (let i = 1; i <= steps; i++)
    swept = sweepStep(
      page,
      swept,
      {
        x: from.x + ((cursor.x - from.x) * i) / steps,
        y: from.y + ((cursor.y - from.y) * i) / steps,
      },
      mmPerPixel,
    )
  return { ...swept, cursor }
}

/**
 * DF16: the route's points from the anchor to its end, real corners only, so crossing a grid line
 * leaves no point. Empty while the route has no piece. What a commit places is all of these but the
 * first.
 */
export function lineRoutePoints(route: LineRoute): Point2[] {
  if (!route.pieces.length) return []
  return cornerPoints([route.anchor, ...route.pieces.flatMap((piece) => [piece.from, piece.to])])
}

/** DF16 over any path: points closer than `junctionMm` taken once, straight runs merged. */
export function cornerPoints(path: readonly Point2[]): Point2[] {
  const points: Point2[] = []
  const add = (point: Point2) => {
    const last = points[points.length - 1]
    if (last && meets(last, point)) return
    const before = points[points.length - 2]
    if (last && before) {
      const ax = last.x - before.x
      const ay = last.y - before.y
      const bx = point.x - last.x
      const by = point.y - last.y
      if ((ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by)) >= STRAIGHT_COS)
        points.pop()
    }
    points.push(point)
  }
  for (const point of path) add(point)
  return points.length >= 2 ? points : []
}
