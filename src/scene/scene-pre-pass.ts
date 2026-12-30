/**
 * Passes an object draws before the scene, at the top level, instead of from `onBeforeRender` in
 * the middle of the scene's draw (the studio ground's reflection). Three keeps one program per
 * material and render target kind: a reflection drawn halfway through the scene leaves the
 * materials drawn before it on the reflection's programs, and the next frame switches each of them
 * back (`setProgram` asks for its program again: thousands of materials on a large design). Drawn
 * first, the scene's own draw leaves every material on its own program.
 *
 * `PreparedSceneRenderer` finds the passes while it walks the scene and runs those of the objects
 * the draw would reach (visible, on the camera's layers, in its frustum) just before it; renders it
 * does not run (an export capture) keep calling `onBeforeRender`.
 */
import {
  type Camera,
  Frustum,
  Matrix4,
  type Mesh,
  type Object3D,
  type Scene,
  WebGLCoordinateSystem,
  type WebGLRenderer,
} from 'three'

export type ScenePrePass = (gl: WebGLRenderer, scene: Scene, camera: Camera) => void

const passes = new WeakMap<Object3D, ScenePrePass>()
/** Objects whose pass ran for the draw now running: their `onBeforeRender` draws nothing. */
const ran = new WeakSet<Object3D>()

/** Runs `pass` before the scene where `drawWithPrePasses` draws it (`onBeforeRender` elsewhere). */
export function setScenePrePass(object: Object3D, pass: ScenePrePass): void {
  passes.set(object, pass)
}

/** Whether `object`'s pass already ran for the draw in progress (its `onBeforeRender` skips it). */
export function prePassRan(object: Object3D): boolean {
  return ran.has(object)
}

/** Whether `object` has a pass before the scene. */
export function hasScenePrePass(object: Object3D): boolean {
  return passes.has(object)
}

const projection = new Matrix4()
const frustum = new Frustum()

/**
 * Runs the passes of `objects` (found visible while walking the scene) that the scene's draw would
 * reach, then `draw` (the scene's).
 */
export function drawWithPrePasses(
  objects: readonly Object3D[],
  gl: WebGLRenderer,
  scene: Scene,
  camera: Camera,
  draw: () => void,
): void {
  if (objects.length === 0) {
    draw()
    return
  }
  // As `WebGLRenderer.render` does first: the passes read world matrices and the frustum. Once:
  // the passes' own renders (the reflection, the occlusion's normal pass) and the draw would each
  // walk the scene again, and nothing between them moves a scene object (the reflection's camera
  // is not in the scene and updates its own matrices; the passes only toggle visibility).
  const autoUpdate = scene.matrixWorldAutoUpdate
  if (autoUpdate) scene.updateMatrixWorld()
  if (camera.parent === null && camera.matrixWorldAutoUpdate) camera.updateMatrixWorld()
  scene.matrixWorldAutoUpdate = false
  try {
    runPassesAndDraw(objects, gl, scene, camera, draw)
  } finally {
    scene.matrixWorldAutoUpdate = autoUpdate
  }
}

function runPassesAndDraw(
  objects: readonly Object3D[],
  gl: WebGLRenderer,
  scene: Scene,
  camera: Camera,
  draw: () => void,
): void {
  projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  frustum.setFromProjectionMatrix(
    projection,
    WebGLCoordinateSystem,
    (camera as Camera & { reversedDepth?: boolean }).reversedDepth ?? false,
  )
  const done: Object3D[] = []
  try {
    for (const object of objects) {
      const pass = passes.get(object)
      const material = (object as Mesh).material
      if (
        !pass ||
        !object.layers.test(camera.layers) ||
        (object.frustumCulled && !frustum.intersectsObject(object)) ||
        (material && !Array.isArray(material) && !material.visible)
      )
        continue
      pass(gl, scene, camera)
      ran.add(object)
      done.push(object)
    }
    draw()
  } finally {
    for (const object of done) ran.delete(object)
  }
}

/**
 * Runs `draw` with the passes of `objects` counted as run without running them: their
 * `onBeforeRender` draws nothing, and what they drew last stays (a drag frame drawn over the cached
 * model, `StaticModelCache`, keeps the ground's last reflection).
 */
export function drawSkippingPrePasses(objects: readonly Object3D[], draw: () => void): void {
  const marked: Object3D[] = []
  try {
    for (const object of objects)
      if (!ran.has(object)) {
        ran.add(object)
        marked.push(object)
      }
    draw()
  } finally {
    for (const object of marked) ran.delete(object)
  }
}
