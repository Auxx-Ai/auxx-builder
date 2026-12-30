import type { Point2 } from './vec2'
import { NUMERIC_TOLERANCE_MM } from '../config/editor-policy'
export type DirectionSnapMode = 'free' | 'orthogonal' | 'octilinear'
/** World-space direction constraint shared by drawing tools; it creates no saved lock. */
export function snapDirection(
  start: Point2,
  input: Point2,
  mode: DirectionSnapMode,
): { point: Point2; ray: Point2 | null } {
  if (mode === 'free') return { point: { ...input }, ray: null }
  const delta = { x: input.x - start.x, y: input.y - start.y },
    count = mode === 'orthogonal' ? 4 : 8
  const index =
    ((Math.round(Math.atan2(delta.y, delta.x) / ((Math.PI * 2) / count)) % count) + count) % count
  const directions =
    mode === 'orthogonal'
      ? [
          [1, 0],
          [0, 1],
          [-1, 0],
          [0, -1],
        ]
      : [
          [1, 0],
          [1, 1],
          [0, 1],
          [-1, 1],
          [-1, 0],
          [-1, -1],
          [0, -1],
          [1, -1],
        ]
  const [x, y] = directions[index],
    amount = (delta.x * x + delta.y * y) / (x * x + y * y)
  return { point: { x: start.x + x * amount, y: start.y + y * amount }, ray: { x, y } }
}
export function supportsDirection(start: Point2, end: Point2, mode: DirectionSnapMode): boolean {
  const dx = end.x - start.x,
    dy = end.y - start.y
  return (
    mode === 'free' ||
    Math.abs(dx) < NUMERIC_TOLERANCE_MM ||
    Math.abs(dy) < NUMERIC_TOLERANCE_MM ||
    (mode === 'octilinear' && Math.abs(Math.abs(dx) - Math.abs(dy)) < NUMERIC_TOLERANCE_MM)
  )
}
