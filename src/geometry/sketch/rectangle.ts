/**
 * Axis-aligned sketch rectangles (view horizontal/vertical axes). Vertices start at the first
 * corner and continue horizontally first: (a), (b.x, a.y), (b), (a.x, b.y). Winding therefore
 * follows the drag direction; loop checking is winding-independent.
 */
import type { Point2 } from '../vec2'
import type { SketchVertex } from '../../model/sketch'
import { type IdGenerator, SketchEditError } from './chains'
import { SKETCH_TOLERANCE_MM } from './segments'

/** Four vertices for the rectangle with opposite corners `a` and `b`. IDs come from `newId`. */
export function rectangleFromCorners(
  a: Point2,
  b: Point2,
  newId: IdGenerator,
  toleranceMm = SKETCH_TOLERANCE_MM,
): SketchVertex[] {
  for (const value of [a.x, a.y, b.x, b.y])
    if (!Number.isFinite(value)) throw new SketchEditError('Rectangle corners must be finite')
  if (Math.abs(b.x - a.x) <= toleranceMm)
    throw new SketchEditError('Rectangle width must not be zero')
  if (Math.abs(b.y - a.y) <= toleranceMm)
    throw new SketchEditError('Rectangle height must not be zero')
  return [
    { id: newId(), x: a.x, y: a.y },
    { id: newId(), x: b.x, y: a.y },
    { id: newId(), x: b.x, y: b.y },
    { id: newId(), x: a.x, y: b.y },
  ]
}

/** Rectangle from a corner and signed width (+X) / height (+Y), e.g. typed badge values. */
export function rectangleFromCornerAndSize(
  corner: Point2,
  widthMm: number,
  heightMm: number,
  newId: IdGenerator,
  toleranceMm = SKETCH_TOLERANCE_MM,
): SketchVertex[] {
  if (!Number.isFinite(widthMm) || !Number.isFinite(heightMm))
    throw new SketchEditError('Rectangle size must be finite')
  return rectangleFromCorners(
    corner,
    { x: corner.x + widthMm, y: corner.y + heightMm },
    newId,
    toleranceMm,
  )
}
