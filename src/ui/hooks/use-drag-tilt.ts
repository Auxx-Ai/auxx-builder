import { type MotionValue, useMotionValueEvent, useReducedMotion } from 'motion/react'
import { useRef, useState } from 'react'

/** How far a drag ghost turns, degrees. */
export const TILT_DEG = 2

export type TiltDirection = 'up' | 'down' | null

/**
 * The direction after a vertical move of `step` px: a dead zone of 1 px keeps the tilt until the
 * pointer actually reverses.
 */
export function tiltDirection(current: TiltDirection, step: number): TiltDirection {
  if (step < -1) return 'up'
  if (step > 1) return 'down'
  return current
}

/**
 * The ghost's turn: its free end trails the pointer, so it leans one way going up and the other
 * going down, and a grab on its right half swings the other way. None under reduced motion.
 */
export function tiltDegrees(
  direction: TiltDirection,
  grabbedRight: boolean,
  reduceMotion: boolean,
): number {
  if (reduceMotion || !direction) return 0
  return (direction === 'down' ? -1 : 1) * (grabbedRight ? -1 : 1) * TILT_DEG
}

/**
 * Motion props for a drag ghost (as AuxxAI's sidebar ghost, after Define): it tilts with the last
 * vertical move of `y`, pivoting on the grab point `origin` (px from the ghost's top-left corner).
 * Not `active`: straight, as while the ghost settles into its place.
 */
export function useDragTilt({
  y,
  origin,
  grabbedRight,
  active,
}: {
  y: MotionValue<number>
  origin: { x: number; y: number }
  grabbedRight: boolean
  active: boolean
}) {
  const reduceMotion = useReducedMotion() ?? false
  const [direction, setDirection] = useState<TiltDirection>(null)
  const last = useRef(y.get())
  useMotionValueEvent(y, 'change', (latest) => {
    const step = latest - last.current
    last.current = latest
    if (active) setDirection((current) => tiltDirection(current, step))
  })
  return {
    style: { transformOrigin: `${origin.x}px ${origin.y}px` },
    animate: { rotate: active ? tiltDegrees(direction, grabbedRight, reduceMotion) : 0 },
    transition: { type: 'spring', bounce: 0, duration: 0.15 },
  } as const
}
