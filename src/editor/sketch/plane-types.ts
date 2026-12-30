/** The plane a sketch is drawn in (`plane.ts` makes those of plans, sections and references). */
import type { Point2 } from '../../geometry/vec2'

export type Vec3 = readonly [number, number, number]

export interface SketchPlane {
  /** `ref`: a resolved plane reference (`sketchPlaneOf`). */
  kind: 'plan' | 'section' | 'ref'
  /** World point for a sketch point; `lift` moves it toward the viewer along the plane normal. */
  toWorld(point: Point2, lift?: number): [number, number, number]
  /** Sketch point for a world point (the out-of-plane component is dropped). */
  fromWorld(world: Vec3): Point2
  /** Unit normal pointing toward the viewer, and a point on the drawing plane. */
  normal: Vec3
  origin: Vec3
  /** World directions of sketch +x and +y. */
  axisX: Vec3
  axisY: Vec3
  /**
   * Sketch +x points to the viewer's left (a flipped section). Orientation-sensitive display,
   * such as the counterclockwise-from-view-horizontal angle badge, mirrors through this flag.
   */
  mirrored?: boolean
}
