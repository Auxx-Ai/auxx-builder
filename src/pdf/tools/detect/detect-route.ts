/**
 * The route and the helper line of Detect's shared layer: after an event, what shows from the
 * running line's last point. The walk that finds it is `../measure/chain/line-route.ts` and
 * `line-look-ahead.ts`; this file applies a host's running line to it: where the line closes on its
 * first point (DF11), meets itself, or reaches a stop point (DF34).
 */
import { PDF_DETECT_FOLLOW, PDF_LINEAR_DETECT } from '../../../config/pdf-policy'
import type { Point2 } from '../../../geometry/vec2'
import type { SketchVertex } from '../../../model/sketch'
import { stackToPageMm } from '../../view/page-layout'
import { type PdfToolContext, type PdfToolEvent, toolPageOf } from '../common'
import type { LineFollowPage } from '../measure/chain/line-follow'
import {
  closedAt,
  lineHelper,
  lineLookAhead,
  type LineLookAhead,
  type LookAheadChoice,
  type LookAheadEnd,
  lookAheadPast,
  lookAheadToStops,
  lookAheadUntilRoute,
  lookAheadWays,
} from '../measure/chain/line-look-ahead'
import {
  beginLineRoute,
  cornerPoints,
  lineRoutePoints,
  type LineRoute,
  sweepLineRoute,
} from '../measure/chain/line-route'
import {
  detectOptionOf,
  detectRunOf,
  type DetectHost,
  type DetectRoute,
  type DetectView,
  liveGhost,
} from './detect-host'

/** The look-ahead cut at the host's stop points (DF34), and whether it reached one. */
function stoppedAhead<S>(
  view: DetectView<S>,
  state: S,
  ahead: LineLookAhead | null | undefined,
  mmPerPixel: number,
): LineLookAhead | null {
  const stops = view.stopPoints?.(state)
  if (!ahead || !stops?.length) return null
  const onLine = Math.max(PDF_DETECT_FOLLOW.junctionMm, PDF_DETECT_FOLLOW.onLinePx * mmPerPixel)
  return lookAheadToStops(ahead, stops, onLine)
}

/**
 * Detect following drawn lines: the route after this event, on a Linear, an Area or a Perimeter in
 * a session or a Continue run. A band takes a beam pair first (`followedBeam`; the caller drops the
 * route while one is held, DF10). The event goes on to the session as it came: `DF-3` turns a click
 * here into the route's points. On an Area or Perimeter a route or look-ahead that comes back to
 * the run's first point closes the outline there (DF11).
 */
export function routedStep<S>(
  host: DetectHost<S>,
  state: S,
  event: PdfToolEvent,
  context: PdfToolContext,
): DetectRoute | null {
  const detection = host.detection(state)
  const { follow } = host
  const run = detectRunOf(host, state)
  const anchor = run?.vertices.at(-1)
  const pageId = run?.pageId
  if (!follow || !detection.on || !run || !anchor || !pageId) return null
  const held = detection.route?.anchorId === anchor.id ? detection.route : null
  // Out of the view or in a drag, the way the hand goes is unknown: the route holds, and the next
  // move sweeps from where it is, not in steps from the last one (`sweepLineRoute`).
  const lost =
    (event.type === 'move' && event.pointer.left) ||
    event.type === 'drag-start' ||
    event.type === 'drag' ||
    event.type === 'drag-end'
  if (lost && held?.line.cursor) return { ...held, line: { ...held.line, cursor: null } }
  if (event.type !== 'move' || event.pointer.left) return held
  const placed = context.stack.byId.get(pageId)
  const page =
    placed && follow({ content: context.snapContent, pageId, option: detectOptionOf(detection) })
  if (!placed || !page) return held
  const { mmPerPixel } = event.pointer
  const cursor = stackToPageMm(toolPageOf(placed).slot, event.pointer.stack)
  const away =
    Math.hypot(cursor.x - anchor.x, cursor.y - anchor.y) > PDF_LINEAR_DETECT.releasePx * mmPerPixel
  // DF20, DF27: the helper after a Tab, or from a point at a fork, holds wherever the cursor is (the
  // browser cannot move the pointer to the new point), and at a fork follows the side the cursor
  // points to. With a swept route (Sweep) a move near the point sweeps from there again.
  if (held?.past && (!detection.sweep || away)) {
    const line = held.line.cursor ? { ...held.line, cursor: null } : held.line
    const keep = held.ahead?.choice ?? null
    // DF30: with the ghost the cursor is the ghost, and a small nudge chooses.
    const next = branchHelper(
      host,
      state,
      run,
      anchor,
      pageId,
      page,
      line,
      mmPerPixel,
      held.past,
      { toward: cursor, keep },
      liveGhost(host, state) ? PDF_DETECT_FOLLOW.ghostDeadPx : undefined,
    )
    return next ?? { ...held, line }
  }
  // DF27: a point placed at a fork shows the way the cursor points to at once.
  const atFork = held || detection.sweep ? null : forkAt(page, run.vertices)
  if (atFork) {
    const start = beginLineRoute(
      { x: anchor.x, y: anchor.y },
      { closes: host.outline(state) && run.vertices.length === 1 },
    )
    const next = branchHelper(host, state, run, anchor, pageId, page, start, mmPerPixel, atFork, {
      toward: cursor,
    })
    if (next) return next
  }
  const line = sweepLineRoute(
    page,
    // DF11: from an outline's only point, the route may come round to it.
    held?.line ??
      beginLineRoute(
        { x: anchor.x, y: anchor.y },
        { closes: host.outline(state) && run.vertices.length === 1 },
      ),
    cursor,
    mmPerPixel,
  )
  if (held?.tabbed && !line.pieces.length) return { ...held, line }
  const end = line.pieces.at(-1)?.to
  const near =
    !!end &&
    Math.hypot(end.x - cursor.x, end.y - cursor.y) <= PDF_LINEAR_DETECT.releasePx * mmPerPixel
  // DF19: Sweep off, the route stays out of sight and only its helper shows, from the point, while
  // the cursor goes along the line (within `releasePx` of the route's end, as the sweep's
  // look-ahead). Off it no helper shows, so Tab cycles the snaps and ⌘ is the session's (DF14, DF21).
  if (!detection.sweep)
    return near
      ? helperRoute(host, state, run, anchor, pageId, page, line, mmPerPixel)
      : { anchorId: anchor.id, pageId, line, points: [], near: false, ahead: null, helper: true }
  // DF2, DF4: the look-ahead past the cursor, while the cursor is on the route's line.
  let points = lineRoutePoints(line)
  let ahead = near ? lineLookAhead(page, line) : null
  // A Linear's look-ahead stops where it comes back to the route: no line taken twice.
  if (ahead && !host.outline(state)) ahead = lookAheadUntilRoute(ahead, points)
  let closes: DetectRoute['closes'] = null
  // DF11: an outline closes on its first point, with the three points a close needs.
  const first = host.outline(state) ? run.vertices[0] : undefined
  if (first && points.length) {
    const placedCount = run.vertices.length
    const byRoute = closedAt(points, first, PDF_DETECT_FOLLOW.closePx * mmPerPixel)
    const onLine = Math.max(PDF_DETECT_FOLLOW.junctionMm, PDF_DETECT_FOLLOW.onLinePx * mmPerPixel)
    // The look-ahead runs from the route's end: its points between are new ones too.
    const byAhead = ahead ? closedAt(ahead.points, first, onLine) : null
    if (byRoute && placedCount + byRoute.length - 2 >= 3) {
      points = byRoute
      ahead = null
      closes = 'route'
    } else if (byAhead && ahead && placedCount + points.length - 1 + byAhead.length - 2 >= 3) {
      ahead = { ...ahead, points: byAhead }
      closes = 'ahead'
    }
  }
  // DF34: a stop point before the close or the end ends the look-ahead there.
  const stopped = stoppedAhead(host, state, ahead, mmPerPixel)
  if (stopped) {
    ahead = stopped
    closes = 'open-end'
  }
  return { anchorId: anchor.id, pageId, line, points, near, ahead, closes }
}

/**
 * The helper line alone (Sweep off, DF19, DF29): one line from the point the route runs from, along
 * the line the cursor went along first from it (`line`'s first piece, in its direction) to that
 * line's next corner or stop (`lineHelper`), or `given` (the helper on past a Tab's end,
 * `lookAheadPast`). It starts at the point itself (the piece's start when the point is off the
 * line), never at the piece's end near the cursor: a walk from there came round a closed outline
 * back to the cursor, past the run's first point. Cut where it meets the running line again (a
 * Linear's ends on its first point); an Area's or Perimeter's closes on its first point (DF11).
 * A stop point of the host's on the way ends it there (DF34).
 */
export function helperRoute<S>(
  view: DetectView<S>,
  state: S,
  run: { vertices: readonly SketchVertex[] },
  anchor: SketchVertex,
  pageId: string,
  page: LineFollowPage,
  line: LineRoute,
  mmPerPixel: number,
  given?: LineLookAhead | null,
): DetectRoute {
  const at = { x: anchor.x, y: anchor.y }
  let ahead = given ?? null
  if (given === undefined) {
    // The first piece with a length: a cursor that rested by a corner leaves a piece of none on
    // the other line there, which shows no way.
    const first = line.pieces.find(
      (piece) =>
        Math.hypot(piece.to.x - piece.from.x, piece.to.y - piece.from.y) >
        PDF_DETECT_FOLLOW.junctionMm,
    )
    const direction = first && { x: first.to.x - first.from.x, y: first.to.y - first.from.y }
    const walk =
      first && direction
        ? lineHelper(page, { edge: first.edge, point: first.from, direction })
        : null
    const points = walk ? cornerPoints([at, ...walk.points]) : []
    ahead = walk && points.length >= 2 ? { ...walk, points } : null
  }
  const placed = run.vertices.map(({ x, y }) => ({ x, y }))
  if (ahead && placed.length >= 2) ahead = lookAheadUntilRoute(ahead, placed)
  let closes: DetectRoute['closes'] = null
  const first = view.outline(state) ? run.vertices[0] : undefined
  if (ahead && first) {
    const onLine = Math.max(PDF_DETECT_FOLLOW.junctionMm, PDF_DETECT_FOLLOW.onLinePx * mmPerPixel)
    const byAhead = closedAt(ahead.points, first, onLine)
    if (byAhead && run.vertices.length + byAhead.length - 2 >= 3) {
      ahead = { ...ahead, points: byAhead, last: null }
      closes = 'ahead'
    }
  }
  // DF34: a stop point before the close or the end ends the helper there, and none goes on past it.
  const stopped = stoppedAhead(view, state, ahead, mmPerPixel)
  if (stopped) {
    ahead = stopped
    closes = 'open-end'
  }
  return {
    anchorId: anchor.id,
    pageId,
    line,
    points: [],
    near: !!ahead,
    ahead,
    closes,
    helper: true,
    ...(given !== undefined ? { tabbed: true } : {}),
  }
}

/**
 * DF27: where the running line's last point sits at a fork, the end to go on from (the way it came
 * along from the point before); null elsewhere, or with one point.
 */
function forkAt(page: LineFollowPage, vertices: readonly SketchVertex[]): LookAheadEnd | null {
  const [before, at] = vertices.slice(-2)
  if (!before || !at) return null
  const dx = at.x - before.x
  const dy = at.y - before.y
  const length = Math.hypot(dx, dy)
  if (length <= PDF_DETECT_FOLLOW.junctionMm) return null
  const from: LookAheadEnd = {
    points: [{ x: at.x, y: at.y }],
    last: { edge: -1, direction: { x: dx / length, y: dy / length } },
  }
  return lookAheadWays(page, from).length >= 2 ? from : null
}

/**
 * DF27: the held helper on from `from`, at a fork the way `choice` points to (`lookAheadPast`),
 * cut and closed as `helperRoute`'s; null when there is no way on.
 */
export function branchHelper<S>(
  view: DetectView<S>,
  state: S,
  run: { vertices: readonly SketchVertex[] },
  anchor: SketchVertex,
  pageId: string,
  page: LineFollowPage,
  line: LineRoute,
  mmPerPixel: number,
  from: LookAheadEnd,
  choice: LookAheadChoice,
  /** Within this many px of the end the cursor shows no way (DF27); the ghost's is smaller (DF30). */
  nearPx: number = PDF_DETECT_FOLLOW.grabPx,
): DetectRoute | null {
  const past = lookAheadPast(page, from, {
    ...choice,
    nearMm: nearPx * mmPerPixel,
  })
  if (!past) return null
  return {
    ...helperRoute(view, state, run, anchor, pageId, page, line, mmPerPixel, past),
    past: { points: from.points, last: from.last },
  }
}

/**
 * The route's points a click commits: those after the point it runs from (DF16), and whether they
 * end on the run's first point, closing the outline (DF11).
 */
export function routeCommitPoints(
  route: DetectRoute,
  withAhead: boolean,
): { points: Point2[]; closes: boolean } {
  const ahead = withAhead && route.near ? (route.ahead?.points ?? []) : []
  const points = (ahead.length ? cornerPoints([...route.points, ...ahead]) : route.points).slice(1)
  const closes = route.closes === 'route' || (route.closes === 'ahead' && ahead.length > 0)
  return { points, closes }
}
