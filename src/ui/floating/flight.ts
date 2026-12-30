/**
 * A floating surface's motion state, without the DOM: at rest, bobbing, or a flight between two
 * rectangles in room px. A flight's frames are what the surface draws, so the rest of the surface's
 * placement has no say until it ends (FLT, "placement freezes during a flight"). `face` is the end
 * the surface looks like: `rest` its own corners and shadow, `target` the target's.
 */
import type { FloatingBox } from '../floating-panel-placement'

export type FloatingFace = 'rest' | 'target'

/** A frame of a flight: `flight-start` is painted before `flight` turns the transition on. */
export interface FloatingFlightFrame {
  phase: 'flight-start' | 'flight'
  /** Out of the target to the place at rest, or in onto the target. */
  direction: 'out' | 'in'
  box: FloatingBox
  face: FloatingFace
}

export type FloatingMotionState = { phase: 'idle' } | { phase: 'bob' } | FloatingFlightFrame

export const FLOATING_IDLE: FloatingMotionState = Object.freeze({ phase: 'idle' })

export const isFloatingFlight = (motion: FloatingMotionState): motion is FloatingFlightFrame =>
  motion.phase === 'flight-start' || motion.phase === 'flight'

/** Out: painted on the target with its look, then flying to the place at rest with its own. */
export function flightOutFrames(
  from: FloatingBox,
  to: FloatingBox,
): [FloatingFlightFrame, FloatingFlightFrame] {
  return [
    { phase: 'flight-start', direction: 'out', box: from, face: 'target' },
    { phase: 'flight', direction: 'out', box: to, face: 'rest' },
  ]
}

/**
 * In: flying onto the target, taking its look. A surface with a fixed size starts at once from
 * where it is. One whose height follows its content has no size to transition from, so `current`
 * is painted first with its size written out.
 */
export function flightInFrames(
  to: FloatingBox,
  current: FloatingBox | null,
): FloatingFlightFrame[] {
  const flying: FloatingFlightFrame = { phase: 'flight', direction: 'in', box: to, face: 'target' }
  return current
    ? [{ phase: 'flight-start', direction: 'in', box: current, face: 'rest' }, flying]
    : [flying]
}

/** A rectangle in the window's client px (a measured target) as room px. */
export function boxInRoom(
  rect: { left: number; top: number; width: number; height: number },
  room: { left: number; top: number },
): FloatingBox {
  return {
    left: rect.left - room.left,
    top: rect.top - room.top,
    width: rect.width,
    height: rect.height,
  }
}

/** A computed `translate` value ("none", "12px", "12px 5px") as px each way. */
export function parseTranslate(value: string): { x: number; y: number } {
  const [x, y] = value.split(/\s+/).map((part) => Number.parseFloat(part))
  return { x: Number.isFinite(x) ? x! : 0, y: Number.isFinite(y) ? y! : 0 }
}
