/**
 * The host cuts a slab surface reads (`SlabSurfaceInput.cuts`), as callbacks so the surface engine
 * stays independent of saved records. Split from `slab-surface.ts`, which re-exports it.
 */
import type { SlabMesh, SlabPlane, SlabSurfaceInput } from './slab-surface'
import type { Region } from './topology'
import type { Point2 } from './vec2'

/** Optional evaluated host cuts; callbacks keep the surface engine independent of saved records. */
export interface SlabCutOperations {
  removes(point: Point2, elevationMm: number): boolean
  stations(a: Point2, b: Point2): number[]
  section(a: Point2, b: Point2): { u: number; z: number }[][] | null
  /**
   * `region` of a face on `plane` less what the cuts remove there. `material` is the side the slab
   * lies on (`below` a top face, `above` an underside): a cut is read just inside the material, so
   * a void ending exactly on the face (a recess flush with the top) removes it, and one only
   * touching it from outside does not.
   */
  remaining(region: Region, plane: SlabPlane, material?: 'below' | 'above'): Region[]
  subtractMesh(mesh: SlabMesh): SlabMesh
  /**
   * Whether a cut may end inside the slab's height (a recess, such as a shower depression), so a
   * face's holes need not all pass through; absent or false: every cut passes through.
   */
  recesses?: boolean
  forLayer(index: number, input: SlabSurfaceInput): SlabCutOperations | undefined
  pending(): boolean
}
