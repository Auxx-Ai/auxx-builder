/**
 * The reference a snap or a pick lies on: a straight segment or a circular arc of the linework, a
 * markup or a measurement. The measure tools take it as a reference (P3-i: parallel references,
 * an angle from two lines, a radius from an arc).
 */
import type { Point2 } from '../../geometry/vec2'
import type { SketchCurve } from '../../geometry/sketch/curves'
import type { PdfSnapArc } from './content'

/** Where a target comes from; `guide-line` a guide line. */
export type PdfSnapSource = 'linework' | 'markup' | 'measurement' | 'guide-line'

export type PdfSnapReference =
  | {
      kind: 'segment'
      source: PdfSnapSource
      /** Stable within the page: `lw<page>:s<segment>`, `markup:<id>:s<i>`, `measure:<id>:<id>`. */
      id: string
      start: Point2
      end: Point2
    }
  | ({
      kind: 'arc'
      source: PdfSnapSource
      /** `lw<page>:a<arc>`, `markup:<id>:…`, `measure:<id>:<id>`. */
      id: string
    } & PdfSnapArc)

/** The point at `angle` on the circle of `arc`. */
export const arcPoint = (arc: Pick<PdfSnapArc, 'center' | 'radiusMm'>, angle: number): Point2 => ({
  x: arc.center.x + arc.radiusMm * Math.cos(angle),
  y: arc.center.y + arc.radiusMm * Math.sin(angle),
})

/** Whether `angle` lies on the arc (its ends included, within `toleranceRad`). */
export function angleOnArc(arc: PdfSnapArc, angle: number, toleranceRad = 1e-9): boolean {
  if (Math.abs(arc.sweep) >= 2 * Math.PI - toleranceRad) return true
  const turn = 2 * Math.PI
  const from = arc.sweep >= 0 ? angle - arc.startAngle : arc.startAngle - angle
  const along = ((from % turn) + turn) % turn
  return along <= Math.abs(arc.sweep) + toleranceRad || along >= turn - toleranceRad
}

/**
 * The arc as sketch curve pieces (each at most a half circle, the engine's bulge limit): one piece
 * for an arc up to π, two for a larger arc or a circle, and so on.
 */
export function arcPieces(arc: PdfSnapArc): { start: Point2; end: Point2; curve: SketchCurve }[] {
  const count = Math.max(1, Math.ceil(Math.abs(arc.sweep) / Math.PI - 1e-9))
  const step = arc.sweep / count
  const bulge = Math.tan(step / 4)
  const pieces: { start: Point2; end: Point2; curve: SketchCurve }[] = []
  for (let k = 0; k < count; k++)
    pieces.push({
      start: arcPoint(arc, arc.startAngle + k * step),
      end: arcPoint(arc, arc.startAngle + (k + 1) * step),
      curve: { kind: 'arc', bulge },
    })
  return pieces
}

/** The quadrant points of the arc (0°, 90°, 180°, 270° on it), its ends left out unless a circle. */
export function arcQuadrants(arc: PdfSnapArc): { index: number; point: Point2 }[] {
  const full = Math.abs(arc.sweep) >= 2 * Math.PI - 1e-9
  const out: { index: number; point: Point2 }[] = []
  for (let k = 0; k < 4; k++) {
    const angle = (k * Math.PI) / 2
    if (!angleOnArc(arc, angle)) continue
    const point = arcPoint(arc, angle)
    if (!full) {
      const start = arcPoint(arc, arc.startAngle)
      const end = arcPoint(arc, arc.startAngle + arc.sweep)
      const tolerance = 1e-6
      if (
        Math.hypot(point.x - start.x, point.y - start.y) <= tolerance ||
        Math.hypot(point.x - end.x, point.y - end.y) <= tolerance
      )
        continue
    }
    out.push({ index: k, point })
  }
  return out
}
