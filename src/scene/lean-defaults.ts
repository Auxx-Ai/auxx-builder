/**
 * Scene objects that do not build a throwaway default material (scene material sharing plan).
 *
 * React Three Fiber constructs every `<mesh>`, `<line>`, `<lineSegments>`, `<lineLoop>` and
 * `<points>` with `new Mesh()` and so on, and three's constructors then make a fresh default
 * material that is replaced as soon as the element's real material attaches. These subclasses
 * draw with one module-wide placeholder per kind instead (three's defaults, so an object that
 * never gets a material looks as before), and `extend` puts them in R3F's catalogue under the
 * three names. Type strings, `is*` flags and `instanceof` checks are unchanged.
 *
 * The placeholders are marked shared (`markSharedMaterial`): copy owners and unclipped groups
 * draw copies of them instead of writing them.
 *
 * Registered at import and again by `<LeanDefaults />`, rendered first inside each R3F `<Canvas>`
 * (whose mount puts three's own classes back).
 */
import { extend, useThree } from '@react-three/fiber'
import {
  BufferGeometry,
  Line,
  LineBasicMaterial,
  LineLoop,
  LineSegments,
  Material,
  Mesh,
  MeshBasicMaterial,
  Points,
  PointsMaterial,
} from 'three'
import { markSharedMaterial } from './material-registry'
import { trackRenderer } from './renderer-listeners'
import { uploadBeforeEveryDraw } from './renderer-uploads'

function placeholder<T extends Material>(material: T): T {
  material.name = 'lean-default-placeholder'
  markSharedMaterial(material)
  return material
}

/** What an object without its own material draws with, one per kind. */
export const LEAN_PLACEHOLDERS = {
  mesh: placeholder(new MeshBasicMaterial()),
  line: placeholder(new LineBasicMaterial()),
  points: placeholder(new PointsMaterial()),
} as const

export class LeanMesh extends Mesh {
  constructor(geometry?: BufferGeometry, material?: Material | Material[]) {
    super(geometry, material ?? LEAN_PLACEHOLDERS.mesh)
  }
}

export class LeanLine extends Line {
  constructor(geometry?: BufferGeometry, material?: Material | Material[]) {
    super(geometry, material ?? LEAN_PLACEHOLDERS.line)
  }
}

export class LeanLineSegments extends LineSegments {
  constructor(geometry?: BufferGeometry, material?: Material | Material[]) {
    super(geometry, material ?? LEAN_PLACEHOLDERS.line)
  }
}

export class LeanLineLoop extends LineLoop {
  constructor(geometry?: BufferGeometry, material?: Material | Material[]) {
    super(geometry, material ?? LEAN_PLACEHOLDERS.line)
  }
}

export class LeanPoints extends Points {
  constructor(geometry?: BufferGeometry, material?: Material | Material[]) {
    super(geometry, material ?? LEAN_PLACEHOLDERS.points)
  }
}

/** R3F catalogue entries (element `<mesh>` reads key `Mesh`). */
export const LEAN_CATALOGUE = {
  Mesh: LeanMesh,
  Line: LeanLine,
  LineSegments: LeanLineSegments,
  LineLoop: LeanLineLoop,
  Points: LeanPoints,
}

extend(LEAN_CATALOGUE)

/**
 * Puts the lean classes back in R3F's catalogue as its canvas renders. Rendered first inside every
 * `<Canvas>`: R3F's `<Canvas>` runs `extend(THREE)` when it mounts, restoring three's own classes,
 * and its children render after that and before any element is constructed (R3F 9 constructs
 * elements while committing), so this runs in time for the canvas's first commit. Another canvas
 * mounting later restores three's classes until this renders again: objects constructed meanwhile
 * just build their own default material, as before. It also starts following the canvas's renderer, so
 * closing the canvas frees it (`renderer-listeners.ts`), and makes each of its draws upload what
 * changed (`renderer-uploads.ts`).
 */
export function LeanDefaults(): null {
  extend(LEAN_CATALOGUE)
  // In the first child's render: `onCreated` comes after the layout effects of the scene, and one that
  // prepares shaders there has already added listeners.
  const gl = useThree((state) => state.gl)
  trackRenderer(gl)
  uploadBeforeEveryDraw(gl)
  return null
}
