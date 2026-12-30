/**
 * Canvas pixel <-> camera conversions shared by the scene: a pointer position to normalized
 * device coordinates and a picking ray, a projected point back to canvas pixels, and a ray to a
 * sketch-plane point. Canvas pixels run x right and y down from the canvas's top-left corner;
 * callers pass either a local offset or a client position with the canvas rect. Rounding stays
 * at the call site.
 */
import { type Camera, type Ray, type Raycaster, Vector2, Vector3 } from 'three'
import type { CursorRay } from '../../editor/cursor-ray'
import type { SketchPlane } from '../../editor/sketch/plane-types'
import { sketchPointFromRay } from '../../editor/sketch/plane-ray'
import type { Point2 } from '../../geometry/vec2'

/** The part of a DOMRect the conversions read. */
export interface CanvasRect {
  left: number
  top: number
  width: number
  height: number
}

/** Canvas pixel offset (x right, y down) to NDC, written into `target` (a fresh vector by default). */
export function pointerNdc(
  x: number,
  y: number,
  width: number,
  height: number,
  target: Vector2 = new Vector2(),
): Vector2 {
  return target.set((x / width) * 2 - 1, 1 - (y / height) * 2)
}

/** Points `raycaster` from `camera` through a canvas pixel offset; `ndc` is reused when given. */
export function rayThroughPixel(
  raycaster: Raycaster,
  camera: Camera,
  x: number,
  y: number,
  width: number,
  height: number,
  ndc?: Vector2,
): Raycaster {
  raycaster.setFromCamera(pointerNdc(x, y, width, height, ndc), camera)
  return raycaster
}

/** Points `raycaster` from `camera` through a client position over the canvas `rect`. */
export function rayThroughClient(
  raycaster: Raycaster,
  camera: Camera,
  rect: CanvasRect,
  clientX: number,
  clientY: number,
  ndc?: Vector2,
): Raycaster {
  return rayThroughPixel(
    raycaster,
    camera,
    clientX - rect.left,
    clientY - rect.top,
    rect.width,
    rect.height,
    ndc,
  )
}

/** The world ray from `camera` through the pointer of `event` over `canvas`, as plain tuples. */
export function canvasRay(
  raycaster: Raycaster,
  camera: Camera,
  canvas: { getBoundingClientRect(): CanvasRect },
  event: { clientX: number; clientY: number },
): CursorRay {
  const rect = canvas.getBoundingClientRect()
  const { ray } = rayThroughClient(raycaster, camera, rect, event.clientX, event.clientY)
  return { origin: ray.origin.toArray(), direction: ray.direction.toArray() }
}

/** NDC x to a canvas pixel x. */
export const ndcToPixelX = (x: number, width: number) => ((x + 1) * width) / 2

/** NDC y to a canvas pixel y (down). */
export const ndcToPixelY = (y: number, height: number) => ((1 - y) * height) / 2

/** NDC to canvas pixels (x right, y down), unrounded. */
export function ndcToCanvas(ndc: { x: number; y: number }, width: number, height: number): Point2 {
  return { x: ndcToPixelX(ndc.x, width), y: ndcToPixelY(ndc.y, height) }
}

/** World point to canvas pixels under `camera`; `world` is projected in place. */
export function projectToCanvas(
  camera: Camera,
  width: number,
  height: number,
  world: Vector3,
): Point2 {
  return ndcToCanvas(world.project(camera), width, height)
}

/** Plan point `p` at elevation `z` to canvas pixels under `camera`. */
export function screenPoint(
  camera: Camera,
  width: number,
  height: number,
  p: Point2,
  z: number,
): Point2 {
  return projectToCanvas(camera, width, height, new Vector3(p.x, p.y, z))
}

/** The sketch-plane point a ray meets; null when it runs parallel or the plane is behind it. */
export function sketchPointOnRay(plane: SketchPlane, ray: Ray): Point2 | null {
  const { origin, direction } = ray
  return sketchPointFromRay(
    plane,
    [origin.x, origin.y, origin.z],
    [direction.x, direction.y, direction.z],
  )
}
