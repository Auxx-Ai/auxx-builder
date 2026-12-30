/**
 * The floating surface's motion, lifted as it was from the Agent panel (IA26): one duration and
 * curve for every flight and settle. The surface's stylesheet reads them from custom properties the
 * surface sets, so the values live only here.
 */
import { ownerWindow, type WindowOwner } from '../../app-windows/owner'

/** A flight (a morph, a dock tween) and a settle after a drop. */
export const FLOATING_MOTION_MS = 320
export const FLOATING_MOTION_EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'
/** How long after a flight's duration its finish runs, so the last frame has been painted. */
export const FLOATING_FINISH_SLACK_MS = 20

/** One bob: a 6 px lift and back, twice. */
export const FLOATING_BOB_CYCLE_MS = 1600
export const FLOATING_BOB_CYCLES = 2
export const FLOATING_BOB_MS = FLOATING_BOB_CYCLE_MS * FLOATING_BOB_CYCLES

/** A flight's or settle's `transition` value, without the property. */
export const FLOATING_MOTION = `${FLOATING_MOTION_MS}ms ${FLOATING_MOTION_EASE}`
/** The bob's `animation` value, without the name. */
export const FLOATING_BOB = `${FLOATING_BOB_CYCLE_MS}ms cubic-bezier(0.45, 0, 0.55, 1) ${FLOATING_BOB_CYCLES}`

/** A surface's plain fade, where a flight has no target or under reduced motion (FLT18). */
export const FLOATING_FADE_MS = 200
/** Two faces crossfading during a flight (FLT15, after AuxxAI's card): the old goes, the new follows. */
export const FLOATING_FACE_OUT_MS = 120
export const FLOATING_FACE_IN_DELAY_MS = 140

/** Reduced motion, as `owner`'s window reports it: the fades stay and the movement goes. */
export function prefersFloatingReducedMotion(owner?: WindowOwner): boolean {
  if (typeof window === 'undefined') return false
  return !!ownerWindow(owner).matchMedia?.('(prefers-reduced-motion: reduce)').matches
}
