/**
 * What Detect's shared layer takes: a click with a swept route, Tab's one line (DF20, DF29),
 * ⌘/Ctrl-click's walk (DF22) and the preview of it while ⌘/Ctrl is held (DF31, DF39), each put on
 * the host's running line as one commit, and the step back that takes such a commit whole (DF8,
 * DF25).
 */
import { PDF_DETECT_FOLLOW } from '../../../config/pdf-policy'
import { DEFAULT_SNAP_SETTINGS } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { SKETCH_COMMAND_FIELD } from '../../measure/sketch/sketch-session'
import { pageToStack, stackToPageMm } from '../../view/page-layout'
import {
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPointer,
  type PdfToolStep,
  toolPageOf,
} from '../common'
import { beginLineRoute } from '../measure/chain/line-route'
import {
  type ChainLoopPreview,
  loopPreviewText,
  type LoopPreviewStop,
} from '../measure/chain/loop-preview'
import {
  detectOptionOf,
  detectRunOf,
  type DetectHost,
  type DetectRoute,
  type DetectView,
  detectTakesModClick,
  liveRoute,
  withDetected,
  withLiveRoute,
} from './detect-host'
import { branchHelper, routeCommitPoints, routedStep } from './detect-route'

/** A pointer without ⌘/Ctrl held. */
export function withoutMod<T extends { mod?: boolean }>(pointer: T): T {
  const { mod: _taken, ...rest } = pointer
  return rest as T
}

/**
 * A click with a route (on a Continue run `DF-6`): the route's real corners go into the running
 * line as points of one commit, a ⌘/Ctrl-click's with the look-ahead's. Off the route's line (past
 * `releasePx`) the click places its own point after them, as the rubber band from the route's end
 * shows. `endsAfterTake` (Chain off) ends the line there. The route starts again from the last
 * point. Null: no route to commit, the click is the host's.
 */
export function takenRoute<S>(
  host: DetectHost<S>,
  state: S,
  event: PdfToolEvent,
  context: PdfToolContext,
  /** The route to take as it is (Tab's acceptance), not swept to the click. */
  given?: DetectRoute,
): PdfToolStep<S> | null {
  if (event.type !== 'click' || (event.presses ?? 1) > 1 || host.detection(state).beam?.strip)
    return null
  const held = liveRoute(host, state)
  const running = host.line(state)
  if (!held || !running) return null
  // The route to the click itself, as a move there would have left it; none when Detect does not
  // follow now (a typed value, Draw offset).
  const route =
    given ??
    routedStep(
      host,
      withDetected(host, state, { route: held }),
      { type: 'move', pointer: event.pointer },
      context,
    )
  if (!route) return null
  const mod = !!event.pointer.mod && !!route.ahead && !!route.near
  const { points, closes } = routeCommitPoints(route, mod)
  if (!points.length) return null
  // DF11: an outline's last point is its first, which the host's close click places.
  const closing = closes && host.closesByClick(state)
  const added = closing ? points.slice(0, -1) : points
  const before = running.vertices.length
  const lined = withDetected(host, host.place(state, added, context), { route: null, beam: null })
  // DF14: a ⌘/Ctrl that took the look-ahead does not flip the Mode as well.
  const pointer = mod ? withoutMod(event.pointer) : event.pointer
  if (closing) {
    // The host's own close (a click on the first point): save on close, its checks and the Mode
    // apply as to any outline closed by a click.
    const slot = toolPageOf(context.stack.byId.get(route.pageId)!).slot
    const first = points[points.length - 1]
    return host.reduce(
      lined,
      {
        type: 'click',
        pointer: {
          ...pointer,
          stack: pageToStack(slot, first),
          snap: { ...(pointer.snap ?? DEFAULT_SNAP_SETTINGS), master: false },
          acquired: [],
        },
        detail: 1,
        presses: 1,
      },
      context,
    )
  }
  // On the line the route's end is the point; off it the click places its own (the host's, snapped)
  // after the route's. A move there puts the rubber band on the new last point.
  const placesOwn = !route.near && !mod
  let step = host.reduce(lined, placesOwn ? event : { type: 'move', pointer }, context)
  // Chain off (A13): a commit ends a Linear's line, as a second click does. An Area's or a
  // Perimeter's outline goes on (the switch's memory is shared with the Linear's).
  if (!placesOwn && host.endsAfterTake?.(state) && !step.commit)
    step = host.reduce(step.state, { type: 'enter' }, context)
  const after = host.line(step.state)
  const last = after?.vertices.at(-1)
  if (host.takeEnded(step) || !after || !last) return step
  // DF8: a step back takes this commit whole.
  const count = after.vertices.length - before
  const { routeCommits: commits } = host.detection(state)
  const routeCommits = count > 1 ? { ...commits, [last.id]: count } : commits
  const next = withDetected(host, step.state, { routeCommits })
  return {
    ...step,
    state: withDetected(host, next, {
      route: routedStep(host, next, { type: 'move', pointer }, context),
    }),
  }
}

/**
 * A step back of the running line (Backspace, Delete, `step-back`, a session's Undo): a route's
 * commit goes whole, whatever its corners. Null: the host's own step, one point.
 */
export function detectStepBack<S>(
  host: DetectHost<S>,
  state: S,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfToolStep<S> | null {
  const back =
    event.type === 'step-back' ||
    (event.type === 'typed' &&
      event.input.field === SKETCH_COMMAND_FIELD &&
      event.input.value === 'undo')
  if (!back) return null
  const last = host.line(state)?.vertices.at(-1)
  const { routeCommits: commits } = host.detection(state)
  const count = last ? commits?.[last.id] : undefined
  if (!last || !count) return null
  let step: PdfToolStep<S> | null = null
  for (let i = 0; i < count; i++) {
    const next = host.stepBack(step?.state ?? state, context)
    if (!next) break
    step = next
    if (step.error) break
  }
  if (!step) return null
  const { [last.id]: _taken, ...routeCommits } = commits ?? {}
  return {
    ...step,
    state: withLiveRoute(host, withDetected(host, step.state, { routeCommits })),
  }
}

/** The pointer on the page, page mm; null off the stack. */
function pointerOnPage(
  context: PdfToolContext,
  pageId: string,
  pointer: PdfToolPointer,
): Point2 | null {
  const placed = context.stack.byId.get(pageId)
  return placed ? stackToPageMm(toolPageOf(placed).slot, pointer.stack) : null
}

/**
 * Tab (DF20): the helper line (with a swept route, the route and the helper) placed as one commit,
 * as a ⌘/Ctrl-click at the last pointer took it; the drawing point is its end, the view is asked
 * to show it, and the helper goes on from there (`lookAheadPast`). An outline the helper closes is
 * closed through the host's own close (DF11). Null: no helper shows.
 */
export function acceptedHelper<S>(
  host: DetectHost<S>,
  state: S,
  context: PdfToolContext,
  pointer: PdfToolPointer | null = host.detection(state).pointer ?? null,
  /** DF30: the way on chosen as from the ghost on the new point (the way shown, else the walk's). */
  ghost = false,
): PdfToolStep<S> | null {
  const route = liveRoute(host, state)
  if (!pointer || !host.follow || !route?.near || !route.ahead) return null
  const click: PdfToolEvent = {
    type: 'click',
    pointer: { ...pointer, mod: true },
    detail: 1,
    presses: 1,
  }
  const step = takenRoute(host, state, click, context, route)
  if (!step) return null
  const end = route.ahead.points.at(-1)!
  const reveal = { pageId: route.pageId, point: end }
  if (step.commit?.length || step.edits?.length || step.done || step.error)
    return { ...step, reveal }
  const run = detectRunOf(host, step.state)
  const anchor = run?.vertices.at(-1)
  const page = host.follow({
    content: context.snapContent,
    pageId: route.pageId,
    option: detectOptionOf(host.detection(state)),
  })
  if (!run || !anchor || !page) return { ...step, reveal }
  // DF27: on from the end, at a fork the way the cursor points to.
  const at = { x: anchor.x, y: anchor.y }
  const next = branchHelper(
    host,
    step.state,
    run,
    anchor,
    route.pageId,
    page,
    beginLineRoute(at, { closes: host.outline(state) && run.vertices.length === 1 }),
    pointer.mmPerPixel,
    route.ahead,
    ghost ? { toward: at } : { toward: pointerOnPage(context, route.pageId, pointer) },
    ghost ? PDF_DETECT_FOLLOW.ghostDeadPx : undefined,
  )
  return { ...step, state: withDetected(host, step.state, { route: next }), reveal }
}

/** What ⌘/Ctrl-click takes and where it ends (`walkedLoop`). */
interface WalkedLoop<S> {
  step: PdfToolStep<S>
  /** Each line taken, page mm, from the point it ran from; the first is the helper's. */
  lines: Point2[][]
  stop: LoopPreviewStop
}

/**
 * ⌘/Ctrl-click with a helper showing (DF22): Tab again and again, until the outline closes on its
 * first point (an Area's or Perimeter's through the host's close; a Linear's helper stops there),
 * a stop point of the host's (DF34), or a fork, dead end or curve stops it. One commit: a step back
 * takes it whole (DF25). The lines it takes and where it stopped are the preview's (DF31), worked
 * out by this same walk on a copy of the state, so the preview is what the click commits.
 */
export function walkedLoop<S>(
  host: DetectHost<S>,
  state: S,
  pointer: PdfToolPointer,
  context: PdfToolContext,
): WalkedLoop<S> {
  const placed = detectRunOf(host, state)?.vertices ?? []
  const before = placed.length
  const hover: PdfToolPointer = { ...pointer, mod: false }
  const lines: Point2[][] = []
  /** One Tab from `from`, the line it takes noted. */
  const take = (from: S) => {
    const route = liveRoute(host, from)
    const next = acceptedHelper(host, from, context, hover)
    const start = route?.points[0] ?? route?.ahead?.points[0]
    if (next && route && start) lines.push([start, ...routeCommitPoints(route, true).points])
    return next
  }
  const stops = host.stopPoints?.(state) ?? []
  const stopOf = (fork: boolean): LoopPreviewStop => {
    const first = placed[0]
    const end = lines.at(-1)?.at(-1)
    const on = (at: Point2) =>
      !!end && Math.hypot(end.x - at.x, end.y - at.y) <= PDF_DETECT_FOLLOW.junctionMm
    if (first && on(first)) return 'closes'
    if (stops.some(on)) return 'open-end'
    return fork ? 'fork' : 'dead-end'
  }
  let step = take(state)
  if (!step) return { step: { state }, lines, stop: stopOf(false) }
  let fork = false
  for (let i = 1; i < PDF_DETECT_FOLLOW.loopMaxSteps; i++) {
    if (step.commit?.length || step.edits?.length || step.done || step.error)
      return { step, lines, stop: stopOf(false) }
    const shown = liveRoute(host, step.state)?.ahead
    // As before DF27: at a fork it stops, the cursor's way shown for a Tab.
    if (!shown || (shown.choice && !shown.choice.forced)) {
      fork = !!shown
      break
    }
    const next = take(step.state)
    if (!next) break
    step = next
  }
  const after = detectRunOf(host, step.state)?.vertices
  const last = after?.at(-1)
  const count = (after?.length ?? 0) - before
  if (!last || count <= 1) return { step, lines, stop: stopOf(fork) }
  return {
    step: {
      ...step,
      state: withDetected(host, step.state, {
        routeCommits: { ...host.detection(state).routeCommits, [last.id]: count },
      }),
    },
    lines,
    stop: stopOf(fork),
  }
}

/**
 * The drawing point, the helper's way and line (DF31): what the preview belongs to; null with no
 * helper showing.
 */
function loopPlace<S>(view: DetectView<S>, state: S): string | null {
  const route = liveRoute(view, state)
  const anchor = detectRunOf(view, state)?.vertices.at(-1)
  const ahead = route?.near ? route.ahead : null
  if (!ahead || !anchor || !route) return null
  const end = ahead.points.at(-1)!
  const way = ahead.choice
    ? `${ahead.choice.edge}:${ahead.choice.direction.x},${ahead.choice.direction.y}`
    : ''
  return `${anchor.id}@${anchor.x},${anchor.y}|${route.pageId}|${ahead.key}|${end.x},${end.y}|${way}|${route.closes ?? ''}`
}

/**
 * The state with its preview as it should be now (DF39, read after every event): while ⌘/Ctrl is
 * held and a helper shows, the walk a ⌘/Ctrl-click would commit (`walkedLoop`, on a copy of the
 * state, nothing kept but its lines). The walk can take a frame on a long outline, so it runs once
 * per drawing point, way, line and zoom, not per move: the same ones take the last one again
 * (`loopCache`), with the pointer where it was when that one was worked out.
 */
export function withLoopPreview<S>(host: DetectHost<S>, state: S, context: PdfToolContext): S {
  const detection = host.detection(state)
  const { pointer } = detection
  const none = () =>
    detection.loopPreview ? withDetected(host, state, { loopPreview: null }) : state
  if (!detection.modHeld || !pointer || !detectTakesModClick(host, state)) return none()
  const place = loopPlace(host, state)
  if (!place) return none()
  const key = `${place}|${pointer.mmPerPixel}`
  if (detection.loopPreview?.key === key) return state
  if (detection.loopCache?.key === key)
    return withDetected(host, state, { loopPreview: detection.loopCache })
  const route = liveRoute(host, state)!
  const placed = (detectRunOf(host, state)?.vertices ?? []).map(({ x, y }) => ({ x, y }))
  // As the ⌘/Ctrl-click's own step (`reduceWithDetect`): the ghost dropped, nothing remembered by a
  // close (`rehearsal`).
  const { lines, stop } = walkedLoop(
    host.rehearsal ?? host,
    withDetected(host, state, { ghost: null }),
    pointer,
    context,
  )
  if (!lines.length) return none()
  const preview: ChainLoopPreview = {
    key,
    place,
    pageId: route.pageId,
    mmPerPixel: pointer.mmPerPixel,
    lines,
    stop,
    text: loopPreviewText({
      outline: host.outline(state),
      lines,
      stop,
      placed,
      document: context.document,
      pageId: route.pageId,
      ...(context.paperUnits ? { paperUnits: context.paperUnits } : {}),
    }),
  }
  return withDetected(host, state, { loopPreview: preview, loopCache: preview })
}

/** The preview while it still belongs to the helper shown (DF31); null otherwise. */
export function detectLoopPreview<S>(view: DetectView<S>, state: S): ChainLoopPreview | null {
  const preview = view.detection(state).loopPreview
  return preview && loopPlace(view, state) === preview.place ? preview : null
}
