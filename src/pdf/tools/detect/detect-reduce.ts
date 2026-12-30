/**
 * Detect's filter in front of a host's reducer: `reduceWithDetect` takes every event first. The
 * rest, the switch, Tab (DF20), ⌘/Ctrl-click (DF22), the ghost cursor (DF30) and a held press
 * (DF26) are the same for every host; a pointer event then goes through `DetectHost.pointer`, which
 * is `detectSessionPointer` or `detectClickPointer`, and on to the host's own step
 * (`DetectHost.reduce`).
 */
import { PDF_DETECT_FOLLOW } from '../../../config/pdf-policy'
import { pageToStack } from '../../view/page-layout'
import { isDetectFollowOption } from '../measure/chain/detect-follow-option'
import {
  PDF_MOD_KEY_FIELD,
  PDF_TAB_FIELD,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPointer,
  type PdfToolStep,
  toolPageOf,
} from '../common'
import { type BeamFiltered, followedBeam } from './detect-beam'
import {
  detectRunOf,
  type DetectGhost,
  type DetectHost,
  type DetectView,
  DETECT_OPTION_FIELD,
  detectTakesModClick,
  detectTakesTab,
  LINEAR_DETECT_FIELD,
  liveGhost,
  liveRoute,
  withDetected,
  withLiveRoute,
} from './detect-host'
import { routedStep } from './detect-route'
import {
  acceptedHelper,
  detectStepBack,
  takenRoute,
  walkedLoop,
  withLoopPreview,
  withoutMod,
} from './detect-take'

/** An event of a host: Detect's if it is one, else on to `DetectHost.pointer`. */
export function reduceWithDetect<S>(
  host: DetectHost<S>,
  state: S,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfToolStep<S> {
  // DF39: what a ⌘/Ctrl-click would take shows while the key is held, whichever came first, the key
  // or the helper. A pointer sample says the key too, so a release that was lost clears it.
  if (event.type === 'typed' && event.input.field === PDF_MOD_KEY_FIELD)
    return {
      state: withLoopPreview(host, heldAs(host, state, !!event.input.value), context),
    }
  const tracked = 'pointer' in event ? heldAs(host, state, !!event.pointer.mod) : state
  const step = detectedStep(host, tracked, event, context)
  return { ...step, state: withLoopPreview(host, step.state, context) }
}

/** The state with ⌘/Ctrl held or not (`DetectState.modHeld`). */
const heldAs = <S>(view: DetectView<S>, state: S, held: boolean): S =>
  !!view.detection(state).modHeld === held ? state : withDetected(view, state, { modHeld: held })

function detectedStep<S>(
  host: DetectHost<S>,
  state: S,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfToolStep<S> {
  const detection = host.detection(state)
  if (event.type === 'typed' && event.input.field === LINEAR_DETECT_FIELD) {
    const on = !!event.input.value
    host.memory?.set(on)
    const anchor = detection.beam?.anchor
    const seated = !on && anchor && host.moveLast ? host.moveLast(state, anchor.point) : state
    return { state: withDetected(host, seated, { on, beam: null, route: null, press: null }) }
  }
  // DO3, DO7: an option picked in the ▾ is remembered and turns Detect on; the helper and the
  // ⌘/Ctrl preview are worked out again under the last pointer, so they show the new stops at once.
  if (event.type === 'typed' && event.input.field === DETECT_OPTION_FIELD) {
    const option = event.input.value
    if (!isDetectFollowOption(option)) return { state }
    host.memory?.setOption(option)
    if (!detection.on) host.memory?.set(true)
    const picked = withDetected(host, state, {
      on: true,
      option,
      route: null,
      press: null,
      loopPreview: null,
      loopCache: null,
    })
    const { pointer } = detection
    return pointer
      ? detectedStep(host, picked, { type: 'move', pointer }, context)
      : { state: picked }
  }
  // DF20: Tab takes the helper line while one shows (`PdfHostedTool.tab`); DF30: the ghost starts
  // on the new drawing point. With none, Tab is the session's (a refused Finish's Show issue).
  if (
    event.type === 'typed' &&
    event.input.field === PDF_TAB_FIELD &&
    Number(event.input.value) > 0 &&
    detectTakesTab(host, state)
  ) {
    const { pointer } = detection
    const step = acceptedHelper(host, state, context, pointer ?? null, true)
    if (!step) return { state }
    const ghost = pointer ? ghostAfterTab(host, step.state, context, pointer) : null
    return { ...step, state: withDetected(host, step.state, { ghost }) }
  }
  // DF22: ⌘/Ctrl-click with a helper showing takes helpers on to the end; with none, ⌘ is the
  // session's (DF14). Where it stops at a fork, the ghost starts there (DF30).
  if (
    event.type === 'click' &&
    event.pointer.mod &&
    (event.presses ?? 1) === 1 &&
    detectTakesModClick(host, state)
  ) {
    const { step } = walkedLoop(
      host,
      withDetected(host, state, { ghost: null }),
      event.pointer,
      context,
    )
    const ghost =
      step.done || step.commit?.length
        ? null
        : ghostAfterTab(host, step.state, context, event.pointer)
    return { ...step, state: withDetected(host, step.state, { ghost }) }
  }
  // DF30: while the ghost shows, a move is its; the real pointer is kept for the next Tab.
  const ghosted = ghostedEvent(host, state, event)
  const real = event.type === 'move' && !event.pointer.left ? { pointer: event.pointer } : {}
  const tracked = withDetected(host, state, { ...real, ghost: ghosted.ghost })
  return (
    heldPress(host, tracked, ghosted.event, context) ??
    host.pointer(tracked, ghosted.event, context)
  )
}

/**
 * DF30: the event as the ghost makes it, and the ghost after it. A move within `ghostReleasePx`
 * of where the real pointer was at the Tab is the ghost's: from the drawing point by the pointer's
 * movement since. A move past that or off the view, a press, Escape and the others drop it; Tab
 * and typed values keep it.
 */
function ghostedEvent<S>(
  view: DetectView<S>,
  state: S,
  event: PdfToolEvent,
): { ghost: DetectGhost | null; event: PdfToolEvent } {
  const ghost = liveGhost(view, state)
  if (!ghost) return { ghost: null, event }
  if (event.type === 'typed') return { ghost, event }
  if (event.type !== 'move' || event.pointer.left) return { ghost: null, event }
  const { stack, mmPerPixel } = event.pointer
  const dx = stack.x - ghost.origin.x
  const dy = stack.y - ghost.origin.y
  if (Math.hypot(dx, dy) > PDF_DETECT_FOLLOW.ghostReleasePx * mmPerPixel)
    return { ghost: null, event }
  const shown = { x: ghost.at.x + dx, y: ghost.at.y + dy }
  return {
    ghost: { ...ghost, shown },
    event: { ...event, pointer: { ...event.pointer, stack: shown } },
  }
}

/** The ghost from the running line's last point after a Tab (DF30), while a helper goes on. */
function ghostAfterTab<S>(
  view: DetectView<S>,
  state: S,
  context: PdfToolContext,
  pointer: PdfToolPointer,
): DetectGhost | null {
  const { route } = view.detection(state)
  const anchor = detectRunOf(view, state)?.vertices.at(-1)
  const placed = route && context.stack.byId.get(route.pageId)
  if (!route?.past || !route.ahead || !anchor || !placed) return null
  const at = pageToStack(toolPageOf(placed).slot, { x: anchor.x, y: anchor.y })
  return { anchorId: anchor.id, pageId: route.pageId, at, origin: pointer.stack, shown: at }
}

/** A swept route shows (Sweep): a click now commits it. */
const takeShows = <S>(view: DetectView<S>, state: S): boolean => {
  const detection = view.detection(state)
  return (
    !!detection.sweep && !detection.beam?.strip && (liveRoute(view, state)?.points.length ?? 0) >= 2
  )
}

/**
 * DF26: a press while a take shows is held. Its release is a click where it was released, unless
 * it travelled past `pressSlopPx` first: then the press goes on as the drag it is. A hand's click
 * often travels past the 3 px drag threshold, and the drag placed the session's snapped point
 * instead of the take. Null: no press held, the event goes on as it came.
 */
function heldPress<S>(
  host: DetectHost<S>,
  state: S,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfToolStep<S> | null {
  if (event.type === 'drag-start')
    return takeShows(host, state) && !event.pointer.mod
      ? {
          state: withDetected(host, state, {
            press: { pointer: event.pointer, presses: event.presses ?? 1 },
          }),
        }
      : null
  const { press } = host.detection(state)
  if (!press) return null
  const released = withDetected(host, state, { press: null })
  if (event.type === 'drag') {
    const travel =
      Math.hypot(
        event.pointer.stack.x - press.pointer.stack.x,
        event.pointer.stack.y - press.pointer.stack.y,
      ) / event.pointer.mmPerPixel
    if (travel <= PDF_DETECT_FOLLOW.pressSlopPx) return { state }
    const started = host.pointer(
      released,
      {
        type: 'drag-start',
        pointer: press.pointer,
        ...(press.presses > 1 ? { presses: press.presses } : {}),
      },
      context,
    )
    if (started.done || started.commit?.length) return started
    return host.pointer(started.state, event, context)
  }
  if (event.type === 'drag-end')
    // The second press of a double-click stays one: it places nothing (B9).
    return host.pointer(
      released,
      {
        type: 'click',
        pointer: event.pointer,
        detail: press.presses,
        presses: press.presses,
      },
      context,
    )
  return host.pointer(released, event, context)
}

/**
 * An event of a run in a sketch session: a step back takes a route's commit whole (DF8), a click
 * commits a swept route, else the running line follows a beam pair and then the route, and the
 * event goes on to the host. `take`, a host's use of a beam under the event before that (Linear's
 * one click; Edit sketch has none).
 */
export function detectSessionPointer<S>(
  host: DetectHost<S>,
  state: S,
  given: PdfToolEvent,
  context: PdfToolContext,
  take?: (filtered: BeamFiltered<S>) => PdfToolStep<S> | null,
): PdfToolStep<S> {
  // The second press of a double-click adds no point: nothing for Detect to do.
  const second = given.type === 'click' && (given.presses ?? 1) > 1
  const followed =
    detectStepBack(host, state, given, context) ?? takenRoute(host, state, given, context)
  if (followed) return followed
  const filtered: BeamFiltered<S> = second
    ? { state, event: given, beam: host.detection(state).beam ?? null }
    : followedBeam(host, state, given, context)
  const taken = take?.(filtered)
  if (taken) return taken
  // DF10: a band's beam pair goes first; with none held, the route follows a single line.
  const route = filtered.beam?.strip
    ? null
    : routedStep(host, filtered.state, filtered.event, context)
  // DF14: while a look-ahead shows, ⌘/Ctrl is its, not the Mode's flip.
  const event =
    route?.near && route.ahead && 'pointer' in filtered.event && filtered.event.pointer.mod
      ? ({
          ...filtered.event,
          pointer: withoutMod(filtered.event.pointer),
        } as PdfToolEvent)
      : filtered.event
  const reduced = host.reduce(
    withDetected(host, filtered.state, { beam: filtered.beam, route }),
    event,
    context,
  )
  return { ...reduced, state: withLiveRoute(host, reduced.state) }
}

/**
 * An event of a run drawn click by click: the route follows a move, a click commits a swept route,
 * a step back takes a commit whole; everything else is the host's.
 */
export function detectClickPointer<S>(
  host: DetectHost<S>,
  state: S,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfToolStep<S> {
  switch (event.type) {
    case 'move':
    case 'drag': {
      const moved = host.reduce(state, event, context)
      // Detect's route on a Continue run, as in a session; DF19: Tab mode's line.
      return {
        ...moved,
        state: withDetected(host, moved.state, {
          route: routedStep(host, moved.state, event, context),
        }),
      }
    }
    case 'drag-start':
    case 'click':
    case 'drag-end': {
      const routed = takenRoute(host, state, event, context)
      if (routed) return routed
      const step = host.reduce(state, event, context)
      return { ...step, state: withLiveRoute(host, step.state) }
    }
    case 'step-back': {
      const step = detectStepBack(host, state, event, context) ?? host.reduce(state, event, context)
      return { ...step, state: withLiveRoute(host, step.state) }
    }
    default:
      return host.reduce(state, event, context)
  }
}
