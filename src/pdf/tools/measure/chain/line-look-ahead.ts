/**
 * Detect's look-ahead: from the end of the route's last piece, the walk on along the line to the
 * next decision point (`walkLine`), shown faint past the cursor; ⌘/Ctrl-click takes it with the
 * route.
 *
 * - **Cached per line and direction:** a walk from anywhere on one edge, one way, goes on the same
 *   way, so it is worked out once per page and only its first point follows the route's end. The
 *   cache starts again when the page's snap classes arrive (they change what counts) and when it
 *   holds `aheadCacheSize` walks.
 * - **A budget per move:** a walk goes along at most `aheadEdgesPerMove` edges on one call; a longer
 *   one shows as far as it got and goes on at the next move, so no move does unbounded work.
 * - **Not over the route again (a Linear):** round a closed loop the walk comes back to where the
 *   route ends; `lookAheadUntilRoute` cuts it where it first meets the route, so a ⌘/Ctrl-click
 *   takes no line twice. An Area or Perimeter closes on its first point instead (DF11).
 * - **One line a Tab (DF29):** the helper is one line, from the drawing point to its next corner
 *   or stop (`lineHelper`); a crossing or a straight continuation does not end it, a corner does.
 * - **On past a stop (DF20, DF27, DF29):** a helper taken with Tab goes on from its end
 *   (`lookAheadPast`): round its corner, past a change of style onto the one way on, and at a fork
 *   onto the way the cursor points to; not past a dead end, a curve or a closed loop.
 * - **The run's first point and a host's stop points (DF11, DF29, DF34):** `closedAt` cuts a path
 *   where it comes to a point, `lookAheadToStops` where it first comes to one of a host's stop
 *   points, ending exactly on it with no way on.
 * - **The option:** off Follow line a walk from one edge one way stops at the first junction ahead
 *   of where it starts, so its key holds the option and where among the edge's junctions it starts
 *   (`walkStartKey`); Follow line's keys are as before. On past a partway stop the way straight on
 *   along the same line is a way (DO10), and Outline's own way is the one keeping to its side
 *   (`outlineWay`).
 */
import { PDF_DETECT_FOLLOW } from '../../../../config/pdf-policy'
import { dot, type Point2 } from '../../../../geometry/vec2'
import {
  advanceLineWalk,
  beginLineWalk,
  closestOn,
  edgeEnds,
  edgeLook,
  exitsAt,
  isCurve,
  type LineExit,
  type LineFollowPage,
  type LineWalker,
  type LineWalkStart,
  lineWalkPoints,
  outlineWay,
  sameLook,
  walkStartKey,
} from './line-follow'
import { cornerPoints, type LineRoute } from './line-route'

export interface LineLookAhead {
  /** The line and the way along it the walk goes. */
  key: string
  /** From the route's end, page mm: its real corners (DF16) and where it stops. */
  points: Point2[]
  /** The walk is finished; false while a long one goes on at the next move. */
  done: boolean
  /**
   * The line it ends on and the way along it, where it stopped at a change of style, a fork, a
   * dead end or a curve (`lookAheadPast` goes on from there); null while under way, round a closed
   * loop, or where it was cut short.
   */
  last: { edge: number; direction: Point2 } | null
  /**
   * The way `lookAheadPast` took from the end it went on from (DF27): its edge, how many ways there
   * were, and whether the walk's own rule (DF18: straight on in the line's look first, else its one
   * turn, else straight on in any look) took it too.
   */
  choice?: { edge: number; direction: Point2; ways: number; forced: boolean }
}

const STRAIGHT_COS = Math.cos((PDF_DETECT_FOLLOW.straightDeg * Math.PI) / 180)
/**
 * A way the cursor points to at all (DF27): more than `straightDeg` off square to it. A cursor
 * level with the end, square to a way, points to none of them, however the rounding falls.
 */
const POINTS_DOT = Math.sin((PDF_DETECT_FOLLOW.straightDeg * Math.PI) / 180)

/** Where a finished walk ended, for `lookAheadPast`. */
const lastOf = (walker: LineWalker): LineLookAhead['last'] =>
  walker.done && walker.done.stop !== 'closed'
    ? { edge: walker.edge, direction: walker.direction }
    : null

interface PageWalks {
  classes: Uint8Array | null
  walks: Map<string, LineWalker>
}

/** Per linework index: a page's walks outlive the `LineFollowPage` made at every move. */
const cache = new WeakMap<object, PageWalks>()

function walksOf(page: LineFollowPage): Map<string, LineWalker> {
  let held = cache.get(page.index)
  if (!held || held.classes !== page.classes) {
    held = { classes: page.classes, walks: new Map() }
    cache.set(page.index, held)
  }
  if (held.walks.size >= PDF_DETECT_FOLLOW.aheadCacheSize) held.walks.clear()
  return held.walks
}

/** The walks held for a page, for the tests of the cache. */
export const lookAheadWalkCount = (page: LineFollowPage): number =>
  cache.get(page.index)?.walks.size ?? 0

/**
 * The look-ahead of `route`, or null: no piece yet, a piece of no length (no way to go), or a line
 * that stops where the route ends. `maxEdges`: this call's budget.
 */
export function lineLookAhead(
  page: LineFollowPage,
  route: LineRoute,
  maxEdges: number = PDF_DETECT_FOLLOW.aheadEdgesPerMove,
): LineLookAhead | null {
  const tail = route.pieces.at(-1)
  if (!tail) return null
  const direction = { x: tail.to.x - tail.from.x, y: tail.to.y - tail.from.y }
  if (Math.hypot(direction.x, direction.y) <= PDF_DETECT_FOLLOW.junctionMm) return null
  const [a, b] = edgeEnds(page, tail.edge)
  const forward = (b.x - a.x) * direction.x + (b.y - a.y) * direction.y >= 0
  const key = `${tail.edge}>${forward ? 1 : 0}${walkStartKey(page, tail.edge, tail.to)}`
  const walks = walksOf(page)
  let walker = walks.get(key)
  if (!walker) {
    walker = beginLineWalk(page, { edge: tail.edge, point: tail.to, direction })
    walks.set(key, walker)
  }
  if (!walker.done) advanceLineWalk(walker, maxEdges)
  // The walk ran from where the route ended when it was first asked: from here now, and a loop
  // closes here.
  const start = walker.start.point
  const points = cornerPoints(lineWalkPoints(walker).map((p) => (p === start ? tail.to : p)))
  return points.length >= 2 ? { key, points, done: !!walker.done, last: lastOf(walker) } : null
}

/**
 * The helper's one line (DF29): from `start` along its edge to the next corner or stop, never round
 * one. Cached per page by edge and direction as `lineLookAhead`'s (a walk of one line from anywhere
 * on an edge, one way, ends at the same place), its first point the one asked from.
 */
export function lineHelper(
  page: LineFollowPage,
  start: LineWalkStart,
  maxEdges: number = PDF_DETECT_FOLLOW.helperMaxEdges,
): LineLookAhead | null {
  if (Math.hypot(start.direction.x, start.direction.y) === 0) return null
  const [a, b] = edgeEnds(page, start.edge)
  const forward = dot({ x: b.x - a.x, y: b.y - a.y }, start.direction) >= 0
  const key = `${start.edge}>line${forward ? 1 : 0}${walkStartKey(page, start.edge, start.point)}`
  const walks = walksOf(page)
  let walker = walks.get(key)
  if (!walker) {
    walker = beginLineWalk(page, start, { oneLine: true })
    walks.set(key, walker)
  }
  if (!walker.done && walker.edges.length < maxEdges)
    advanceLineWalk(walker, maxEdges - walker.edges.length)
  const first = walker.start.point
  const points = cornerPoints(lineWalkPoints(walker).map((p) => (p === first ? start.point : p)))
  return points.length >= 2 ? { key, points, done: !!walker.done, last: lastOf(walker) } : null
}

/** Where a helper goes on from (`lookAheadPast`): its end, and the line and way it came along. */
export interface LookAheadEnd {
  points: readonly Point2[]
  last: LineLookAhead['last']
}

/** How `lookAheadPast` chooses at a fork (DF27). */
export interface LookAheadChoice {
  /** The cursor, page mm: the way whose direction best matches the one from the end to it. */
  toward?: Point2 | null
  /** Within this of the end the cursor shows no way: `keep`, else the straightest. */
  nearMm?: number
  /** The way shown last (`LineLookAhead.choice`). */
  keep?: { edge: number; direction: Point2 } | null
}

/**
 * The ways on from where a helper ends (DF20, DF27): every line out of the end but the one it came
 * along, not back, not a curve (DF9), copies of a line in one direction once (DF18), in any look.
 * Off Follow line a helper may stop partway along its line (DO5): straight on along it is a way.
 */
export function lookAheadWays(page: LineFollowPage, from: LookAheadEnd): LineExit[] {
  const { last } = from
  const end = from.points.at(-1)
  if (!last || !end) return []
  const along = (page.option ?? 'line') !== 'line'
  const ways: LineExit[] = []
  for (const exit of exitsAt(page, end))
    if (
      (exit.edge !== last.edge || (along && dot(exit.direction, last.direction) >= STRAIGHT_COS)) &&
      !isCurve(page, exit.edge) &&
      dot(exit.direction, last.direction) > -STRAIGHT_COS &&
      !ways.some((way) => dot(way.direction, exit.direction) >= STRAIGHT_COS)
    )
      ways.push(exit)
  return ways
}

/**
 * The way taken at a fork or a corner (DF27, DF29): the one toward the cursor (the best match of
 * its direction from the end, if any points that way at all, `POINTS_DOT`); with the cursor on the end or behind
 * it, the one shown last, else the walk's own (`rule`), else the straightest.
 */
function chosenWay(
  ways: readonly LineExit[],
  end: Point2,
  arrival: Point2,
  choice: LookAheadChoice,
  rule: LineExit | null,
): LineExit {
  const { toward, nearMm = 0, keep } = choice
  if (toward) {
    const dx = toward.x - end.x
    const dy = toward.y - end.y
    const length = Math.hypot(dx, dy)
    if (length > nearMm && length > 0) {
      const to = { x: dx / length, y: dy / length }
      let best: LineExit | null = null
      for (const way of ways)
        if (
          dot(way.direction, to) > POINTS_DOT &&
          (!best || dot(way.direction, to) > dot(best.direction, to))
        )
          best = way
      if (best) return best
    }
  }
  const kept = keep
    ? ways.find(
        (way) => way.edge === keep.edge && dot(way.direction, keep.direction) >= STRAIGHT_COS,
      )
    : null
  if (kept) return kept
  if (rule) return rule
  return ways.reduce((a, b) => (dot(b.direction, arrival) > dot(a.direction, arrival) ? b : a))
}

/**
 * The helper on from where `from` ends (DF20, DF27, DF29): round its corner, past a change of style
 * or at a fork, the one way on, or with two or more the one `choice` points to (`chosenWay`), then
 * one line along it (`lineHelper`'s walk) in that line's look (DF6: a sweep learns the new style).
 * Null: no way on (a dead end), a curve (DF9) or a closed loop. Its `choice` says which way it took
 * and whether the walk's own rule took it too: ⌘/Ctrl-click goes on only then (DF22). The walks are
 * kept per page as `lineLookAhead`'s.
 */
export function lookAheadPast(
  page: LineFollowPage,
  from: LookAheadEnd,
  choice: LookAheadChoice = {},
  maxEdges: number = PDF_DETECT_FOLLOW.helperMaxEdges,
): LineLookAhead | null {
  const { last } = from
  const end = from.points.at(-1)
  if (!last || !end) return null
  const ways = lookAheadWays(page, from)
  if (!ways.length) return null
  const rule = ruleWay(page, ways, last, end)
  const next = ways.length === 1 ? ways[0] : chosenWay(ways, end, last.direction, choice, rule)
  const forced = ways.length === 1 || next === rule
  const [a, b] = edgeEnds(page, next.edge)
  const forward = dot({ x: b.x - a.x, y: b.y - a.y }, next.direction) >= 0
  const key = `${next.edge}>past${forward ? 1 : 0}<${last.edge}@${next.at.x.toFixed(4)},${next.at.y.toFixed(4)}${walkStartKey(page, next.edge, next.at)}`
  const walks = walksOf(page)
  let walker = walks.get(key)
  if (!walker) {
    walker = beginLineWalk(
      page,
      { edge: next.edge, point: next.at, direction: next.direction },
      { oneLine: true },
    )
    walks.set(key, walker)
  }
  // One budget for the walk, however many moves ask for it.
  if (!walker.done && walker.edges.length < maxEdges)
    advanceLineWalk(walker, maxEdges - walker.edges.length)
  const points = cornerPoints([end, ...lineWalkPoints(walker)])
  return points.length >= 2
    ? {
        key,
        points,
        done: !!walker.done,
        last: lastOf(walker),
        choice: { edge: next.edge, direction: next.direction, ways: ways.length, forced },
      }
    : null
}

/**
 * The way the walk itself takes on (DF18): straight on in the line's look, else its one turn in
 * that look, else straight on in any look; null when none of them (a fork, a change of style
 * turning). Outline's is first the way keeping to the side its line kept (DO1, DO11).
 */
function ruleWay(
  page: LineFollowPage,
  ways: readonly LineExit[],
  last: { edge: number; direction: Point2 },
  end: Point2,
): LineExit | null {
  if (page.option === 'outline') {
    const kept = outlineWay(page, end, last.direction, ways)
    if (kept) return kept
  }
  const straight = (way: LineExit) => dot(way.direction, last.direction) >= STRAIGHT_COS
  if (last.edge >= 0) {
    const look = edgeLook(page, last.edge)
    const same = ways.filter((way) => sameLook(look, edgeLook(page, way.edge)))
    const on = same.find(straight) ?? (same.length === 1 ? same[0] : null)
    if (on) return on
  }
  return ways.find(straight) ?? null
}

/** Where along `a`-`b` (0 to 1) it first meets the segment `c`-`d`, or null. */
function firstMeeting(a: Point2, b: Point2, c: Point2, d: Point2, reach: number): number | null {
  const rx = b.x - a.x
  const ry = b.y - a.y
  const span = rx * rx + ry * ry
  const along = (p: Point2) => (span ? ((p.x - a.x) * rx + (p.y - a.y) * ry) / span : 0)
  const near = (p: Point2, q: Point2) => Math.hypot(p.x - q.x, p.y - q.y) <= reach
  let best: number | null = null
  const take = (t: number) => {
    if (best === null || t < best) best = Math.max(0, Math.min(1, t))
  }
  const sx = d.x - c.x
  const sy = d.y - c.y
  const denominator = rx * sy - ry * sx
  if (denominator !== 0) {
    const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / denominator
    const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / denominator
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) take(t)
  }
  // An end of one on the other: a touch, or the start of an overlap.
  for (const p of [c, d]) if (near(closestOn(a, b, p), p)) take(along(p))
  if (near(closestOn(c, d, a), a)) take(0)
  if (near(closestOn(c, d, b), b)) take(1)
  return best
}

/**
 * A Linear's look-ahead up to where it first meets the route (`routePoints`, from its anchor to
 * where the look-ahead starts), ending there; null when that leaves no length. The start, on the
 * route's end, is no meeting.
 */
export function lookAheadUntilRoute(
  ahead: LineLookAhead,
  routePoints: readonly Point2[],
): LineLookAhead | null {
  const reach = PDF_DETECT_FOLLOW.junctionMm
  const { points } = ahead
  const start = points[0]
  for (let i = 0; i + 1 < points.length; i++) {
    const [a, b] = [points[i], points[i + 1]]
    let cut: number | null = null
    for (let j = 0; j + 1 < routePoints.length; j++) {
      const t = firstMeeting(a, b, routePoints[j], routePoints[j + 1], reach)
      if (t === null) continue
      const at = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
      if (Math.hypot(at.x - start.x, at.y - start.y) <= reach) continue
      if (cut === null || t < cut) cut = t
    }
    if (cut === null) continue
    const at = { x: a.x + (b.x - a.x) * cut, y: a.y + (b.y - a.y) * cut }
    const kept = cornerPoints([...points.slice(0, i + 1), at])
    return kept.length >= 2 ? { ...ahead, points: kept, last: null } : null
  }
  return ahead
}

/**
 * `path` up to where it comes to `first` within `reach`, ending on `first`; null when it does not.
 * A path that starts there counts only once it has left it (DF11).
 */
export function closedAt(path: readonly Point2[], first: Point2, reach: number): Point2[] | null {
  const off = (p: Point2) => Math.hypot(p.x - first.x, p.y - first.y)
  let left = path.length > 0 && off(path[0]) > reach
  for (let i = 0; i + 1 < path.length; i++) {
    const [a, b] = [path[i], path[i + 1]]
    if (!left) {
      // A straight piece from within reach does not come back to it.
      left = off(b) > reach
      continue
    }
    if (off(closestOn(a, b, first)) <= reach)
      return [...path.slice(0, i + 1), { x: first.x, y: first.y }]
  }
  return null
}

/** The length along a path. */
const pathLength = (path: readonly Point2[]): number => {
  let length = 0
  for (let i = 1; i < path.length; i++)
    length += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y)
  return length
}

/**
 * A look-ahead up to the first of `stops` it comes to within `reach`, ending exactly on it, and
 * going on no further (`last` null; DF34); null when it comes to none. As in `closedAt`, a stop it
 * starts on counts only once it has left it.
 */
export function lookAheadToStops(
  ahead: LineLookAhead,
  stops: readonly Point2[],
  reach: number,
): LineLookAhead | null {
  let best: Point2[] | null = null
  for (const stop of stops) {
    const cut = closedAt(ahead.points, stop, reach)
    if (cut && (!best || pathLength(cut) < pathLength(best))) best = cut
  }
  return best ? { ...ahead, points: best, last: null } : null
}
