import { NUMERIC_TOLERANCE_MM } from '../config/editor-policy'
import type { Point2 } from './vec2'

type PlanPoint = Point2
interface CropRect {
  minXMm: number
  minYMm: number
  maxXMm: number
  maxYMm: number
}

export function clipSegmentToRect(
  a: PlanPoint,
  b: PlanPoint,
  rect: CropRect,
): { a: PlanPoint; b: PlanPoint; trimmed: { a: boolean; b: boolean } } | null {
  const dx = b.x - a.x,
    dy = b.y - a.y
  let from = 0,
    to = 1
  for (const [p, q] of [
    [-dx, a.x - rect.minXMm],
    [dx, rect.maxXMm - a.x],
    [-dy, a.y - rect.minYMm],
    [dy, rect.maxYMm - a.y],
  ]) {
    if (p === 0) {
      if (q < 0) return null
      continue
    }
    const r = q / p
    if (p < 0) from = Math.max(from, r)
    else to = Math.min(to, r)
    if (from > to) return null
  }
  const length = Math.hypot(dx, dy)
  if ((to - from) * length <= NUMERIC_TOLERANCE_MM) return null
  const trimmed = {
    a: from * length > NUMERIC_TOLERANCE_MM,
    b: (1 - to) * length > NUMERIC_TOLERANCE_MM,
  }
  const at = (t: number) => ({ x: a.x + t * dx, y: a.y + t * dy })
  return {
    a: trimmed.a ? at(from) : { x: a.x, y: a.y },
    b: trimmed.b ? at(to) : { x: b.x, y: b.y },
    trimmed,
  }
}
