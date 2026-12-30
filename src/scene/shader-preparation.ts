import {
  type BufferGeometry,
  type Camera,
  type DirectionalLight,
  Material,
  type Mesh,
  NormalBlending,
  Object3D,
  type Scene,
  type WebGLRenderer,
} from 'three'
import { prioritizePreparedFrame, prioritizeShaderPoll } from '../platform/frame-deadline'
import { span } from '../telemetry'
import { bru } from '../config/bru-profile'
import { useLayoutEffect, useRef } from 'react'
import { hasScenePrePass } from './scene-pre-pass'

/**
 * The scene's shader inputs, split so the material versions can be read again without walking the
 * scene: Three changes only versions while compiling or drawing the two sides of transparent meshes.
 */
export interface SceneShaderSnapshot {
  /**
   * Changes with the shader inputs only (`global` and `entries`): the key compares it instead of
   * the entries themselves.
   */
  readonly version: number
  readonly materials: readonly Material[]
  /** The renderer, camera and lights part of `shape`: a change of it compiles every material. */
  readonly global: string
  /** Per entry of `materials`: the object drawing it and its part of `shape`. */
  readonly objects: readonly Object3D[]
  readonly entries: readonly string[]
  /**
   * Materials that draw nothing in this scene (`drawsNothing`) on meshes that cast no visible
   * shadow (`showsShadows`) and have no draw callbacks.
   */
  readonly inert: readonly Material[]
  /** Visible objects with a pass of their own before the scene (`setScenePrePass`). */
  readonly prePasses: readonly Object3D[]
}

const keyCount = (record: object) => {
  let count = 0
  for (const _ in record) count += 1
  return count
}

const geometryShapes = new WeakMap<
  BufferGeometry,
  { attributes: number; morphs: number; text: string }
>()

/**
 * The attribute and morph attribute names of `geometry`, kept per geometry while their numbers
 * stay the same (attributes are added to a geometry, seldom renamed): listing the names of
 * thousands of geometries made arrays and strings for every new snapshot.
 */
function geometryShape(geometry: BufferGeometry | undefined): string {
  if (!geometry) return ':'
  const attributes = keyCount(geometry.attributes),
    morphs = keyCount(geometry.morphAttributes)
  const known = geometryShapes.get(geometry)
  if (known && known.attributes === attributes && known.morphs === morphs) return known.text
  const text = `${Object.keys(geometry.attributes).join(',')}:${Object.keys(geometry.morphAttributes).join(',')}`
  geometryShapes.set(geometry, { attributes, morphs, text })
  return text
}

/**
 * The values a snapshot is made from, in the order the scene is walked: equal values make an equal
 * snapshot. Recorded when a snapshot is made and compared on the next frames without building a
 * string or an array, so a frame that only moved the camera or matrices (navigation, an instant
 * drag) or changed uniforms reuses the snapshot instead of making it again.
 */
class SnapshotInputs {
  private readonly values: unknown[] = []
  private index = 0
  private recording = true
  /** Comparing found a value that differs from the recorded one. */
  changed = false
  /**
   * Materials whose fields this walk saw already: a material shared by thousands of meshes has the
   * same fields for each of them within one walk, so its fields are seen once (RA-1 step 8).
   */
  readonly seenMaterials = new Set<Material>()

  begin(record: boolean): void {
    this.recording = record
    this.index = 0
    this.changed = false
    this.seenMaterials.clear()
    if (record) this.values.length = 0
  }

  see(value: unknown): void {
    if (this.recording) this.values.push(value)
    else if (!this.changed && this.values[this.index] !== value) this.changed = true
    this.index += 1
  }

  /** Whether the walk just compared saw exactly the recorded values. */
  same(): boolean {
    return !this.changed && this.index === this.values.length
  }
}

function seeMaterial(material: Material, inputs: SnapshotInputs): void {
  inputs.see(material)
  // The same walk order sees the same first occurrence, so skipping repeats stays comparable.
  if (inputs.seenMaterials.has(material)) return
  inputs.seenMaterials.add(material)
  inputs.see(material.uuid)
  inputs.see(material.clippingPlanes?.length ?? 0)
  // The default key is the text of `onBeforeCompile`; another key is asked for, as drawing does.
  inputs.see(
    material.customProgramCacheKey === Material.prototype.customProgramCacheKey
      ? material.onBeforeCompile
      : material.customProgramCacheKey(),
  )
  // `drawsNothing`.
  inputs.see(material.type)
  inputs.see(material.visible)
  inputs.see(material.depthWrite)
  inputs.see(material.stencilWrite)
  inputs.see(material.colorWrite)
  inputs.see(material.transparent)
  inputs.see(material.opacity)
  inputs.see(material.blending)
}

/**
 * Whether `object` is a light whose shadow shows. Views without shadows keep the key light's
 * `castShadow` (their lit programs are the same) at shadow intensity 0, where nothing reads what
 * the map holds (`SceneLighting`).
 */
function showsShadows(object: Object3D): boolean {
  if (!('isLight' in object) || !object.castShadow) return false
  return ((object as DirectionalLight).shadow?.intensity ?? 1) > 0
}

/** What `makeSnapshot` reads of `object` and its visible descendants (`traverseVisible`). */
function seeObject(object: Object3D, inputs: SnapshotInputs): void {
  if (object.visible === false) return
  inputs.see(object)
  if ('isLight' in object) {
    inputs.see(object.castShadow)
    inputs.see(showsShadows(object))
  }
  inputs.see(hasScenePrePass(object))
  const mesh = object as Mesh
  const material = mesh.material
  inputs.see(material)
  if (material) {
    inputs.see(object.castShadow)
    inputs.see(object.receiveShadow)
    inputs.see(object.onBeforeRender)
    inputs.see(object.onAfterRender)
    const geometry = mesh.geometry
    inputs.see(geometry)
    if (geometry) {
      inputs.see(keyCount(geometry.attributes))
      inputs.see(keyCount(geometry.morphAttributes))
    }
    if (Array.isArray(material)) {
      inputs.see(material.length)
      for (const each of material) seeMaterial(each, inputs)
    } else seeMaterial(material, inputs)
  }
  for (const child of object.children) {
    if (inputs.changed) return
    seeObject(child, inputs)
  }
}

function seeScene(gl: WebGLRenderer, scene: Scene, camera: Camera, inputs: SnapshotInputs): void {
  inputs.see(gl.shadowMap.enabled)
  inputs.see(gl.shadowMap.type)
  inputs.see(gl.localClippingEnabled)
  inputs.see(gl.clippingPlanes.length)
  inputs.see(gl.toneMapping)
  inputs.see(gl.outputColorSpace)
  inputs.see(camera.layers.mask)
  seeObject(scene, inputs)
}

/**
 * The version of every scene's shader inputs as far as they are signalled: any object added to or
 * removed from a scene graph (`watchSceneGraph`), a record's own component mounting or leaving, the
 * model scene changing what it draws, and changes made directly to objects (a material swapped, an
 * object shown or hidden) by code that calls `markShaderInputsChanged`.
 * `settledSceneShaderSnapshot` walks the scene only when it moved.
 */
let shaderInputs = 0

/** Signals a change of shader inputs no add or remove shows (a material swap, a visibility). */
export function markShaderInputsChanged(): void {
  shaderInputs += 1
}

/** The signalled version of the shader inputs (`markShaderInputsChanged`). */
export const shaderInputsVersion = (): number => shaderInputs

/**
 * Shows or hides `object`, signalling only a flip (`markShaderInputsChanged`): for code that sets
 * visibility every frame (camera-dependent heads and badges), so an unchanged value walks nothing.
 */
export function setObjectVisible(object: Object3D, visible: boolean): void {
  if (object.visible === visible) return
  object.visible = visible
  shaderInputs += 1
}

/**
 * Signals (`markShaderInputsChanged`) after a render in which any of `values` changed: for props
 * React Three Fiber writes on an object in place (`visible`, `castShadow`, `receiveShadow`, a
 * `material` object), which no add or remove shows. Three's own fields are not intercepted: a
 * prototype accessor for `visible` or `material` made Three's per-frame traversal 1.4 to 1.6 times
 * slower (measured), and R3F's `applyProps` is not reachable from outside its bundle.
 */
export function useShaderInputsSignal(...values: unknown[]): void {
  const last = useRef<readonly unknown[] | null>(null)
  useLayoutEffect(() => {
    const previous = last.current
    last.current = values
    if (
      previous &&
      (previous.length !== values.length || values.some((value, i) => value !== previous[i]))
    )
      shaderInputs += 1
  })
}

let watching = false

/**
 * Counts every `add` and `remove` of any object as a shader input change (`markShaderInputsChanged`):
 * React Three Fiber mounts and unmounts through them, and so does imperative code. Installed once
 * per page; the patched methods only count and call Three's own.
 */
export function watchSceneGraph(): void {
  if (watching) return
  watching = true
  const proto = Object3D.prototype as Object3D & {
    add: (...objects: Object3D[]) => Object3D
    remove: (...objects: Object3D[]) => Object3D
  }
  const add = proto.add
  const remove = proto.remove
  proto.add = function (this: Object3D, ...objects: Object3D[]) {
    shaderInputs += 1
    return add.apply(this, objects)
  }
  proto.remove = function (this: Object3D, ...objects: Object3D[]) {
    shaderInputs += 1
    return remove.apply(this, objects)
  }
}

/** What `settledSceneShaderSnapshot` compares before it walks: the signals and renderer settings. */
interface SnapshotGate {
  version: number
  renderer: unknown[]
  snapshot: SceneShaderSnapshot
}

const gates = new WeakMap<Scene, SnapshotGate>()

/** How many renderer settings a gate keeps (`readRendererInputs`). */
const RENDERER_INPUTS = 7

/**
 * Reads the renderer settings a snapshot depends on into `into` and says whether they differ from
 * what it held: compared in place, so a frame at rest or orbiting allocates nothing.
 */
function readRendererInputs(gl: WebGLRenderer, camera: Camera, into: unknown[]): boolean {
  const changed =
    into.length !== RENDERER_INPUTS ||
    into[0] !== gl.shadowMap.enabled ||
    into[1] !== gl.shadowMap.type ||
    into[2] !== gl.localClippingEnabled ||
    into[3] !== gl.clippingPlanes.length ||
    into[4] !== gl.toneMapping ||
    into[5] !== gl.outputColorSpace ||
    into[6] !== camera.layers.mask
  if (!changed) return false
  into.length = RENDERER_INPUTS
  into[0] = gl.shadowMap.enabled
  into[1] = gl.shadowMap.type
  into[2] = gl.localClippingEnabled
  into[3] = gl.clippingPlanes.length
  into[4] = gl.toneMapping
  into[5] = gl.outputColorSpace
  into[6] = camera.layers.mask
  return true
}

let skippedWalks = 0

/** Walks of a scene `settledSceneShaderSnapshot` skipped so far (tests and telemetry). */
export const skippedSnapshotWalks = (): number => skippedWalks

/**
 * `sceneShaderSnapshot`, without walking the scene while no shader input change was signalled
 * since the last snapshot of `scene` (`shaderInputsVersion`) and the renderer settings are the
 * same: a frame at rest that only moved matrices, instance slots or uniforms reuses it. A change
 * nothing signals (a material swapped by code that does not call `markShaderInputsChanged`) is
 * compiled when first drawn, a hitch rather than a wrong frame; inert materials are checked again
 * where they are hidden (`drawsNothing`).
 */
export function settledSceneShaderSnapshot(
  gl: WebGLRenderer,
  scene: Scene,
  camera: Camera,
): SceneShaderSnapshot {
  const gate = gates.get(scene)
  if (gate) {
    const rendererChanged = readRendererInputs(gl, camera, gate.renderer)
    if (!rendererChanged && gate.version === shaderInputs) {
      skippedWalks += 1
      return gate.snapshot
    }
    gate.version = shaderInputs
    gate.snapshot = sceneShaderSnapshot(gl, scene, camera)
    return gate.snapshot
  }
  const renderer: unknown[] = []
  readRendererInputs(gl, camera, renderer)
  const version = shaderInputs
  const snapshot = sceneShaderSnapshot(gl, scene, camera)
  gates.set(scene, { version, renderer, snapshot })
  return snapshot
}

const snapshots = new WeakMap<Scene, { inputs: SnapshotInputs; snapshot: SceneShaderSnapshot }>()
let snapshotVersions = 0

/**
 * Shader inputs, without camera poses or uniform values that change during navigation. The last
 * snapshot of `scene` is kept and returned again while its inputs are unchanged: an object added,
 * removed, shown or hidden, a material, geometry, light, shadow, clipping, draw callback or
 * renderer setting changed makes a new one. Material versions are read by `shaderKey`, not here.
 */
export function sceneShaderSnapshot(
  gl: WebGLRenderer,
  scene: Scene,
  camera: Camera,
): SceneShaderSnapshot {
  const known = snapshots.get(scene)
  if (known) {
    known.inputs.begin(false)
    seeScene(gl, scene, camera, known.inputs)
    if (known.inputs.same()) return known.snapshot
  }
  const inputs = known?.inputs ?? new SnapshotInputs()
  inputs.begin(true)
  seeScene(gl, scene, camera, inputs)
  const made = span('scene.shaders.snapshot', () => makeSnapshot(gl, scene, camera))
  const same = known !== undefined && sameShape(known.snapshot, made)
  const snapshot = {
    ...made,
    version: same ? known.snapshot.version : (snapshotVersions += 1),
  }
  // Snapshots of one shape share their key (`shaderKey`).
  if (same) keyStates.set(snapshot, keyStateOf(known.snapshot))
  snapshots.set(scene, { inputs, snapshot })
  return snapshot
}

/** Whether two snapshots have the same shader inputs (their kept entry texts, mostly by identity). */
function sameShape(
  a: Omit<SceneShaderSnapshot, 'version'>,
  b: Omit<SceneShaderSnapshot, 'version'>,
) {
  if (a.global !== b.global || a.entries.length !== b.entries.length) return false
  for (let i = 0; i < a.entries.length; i += 1) if (a.entries[i] !== b.entries[i]) return false
  return true
}

/**
 * The program key of `material` (`customProgramCacheKey`): the default is the text of
 * `onBeforeCompile`, kept per function, as printing it for every mesh of every new snapshot made a
 * string per mesh (RA-1 step 8). Another key is asked for, as drawing does.
 */
const defaultProgramKeys = new WeakMap<Material, { fn: unknown; key: string }>()
function programKeyOf(material: Material): string {
  if (material.customProgramCacheKey !== Material.prototype.customProgramCacheKey)
    return material.customProgramCacheKey()
  const known = defaultProgramKeys.get(material)
  if (known && known.fn === material.onBeforeCompile) return known.key
  const key = material.customProgramCacheKey()
  defaultProgramKeys.set(material, { fn: material.onBeforeCompile, key })
  return key
}

/**
 * The entry text of one mesh and material, kept while its parts are the same: a new snapshot (an
 * object added, a hover swapping materials) reuses the texts of every unchanged mesh instead of
 * building one per mesh again, and equal snapshots compare them by identity (`sameShape`).
 */
interface KeptEntry {
  material: Material
  shape: string
  clipping: number
  program: string
  entry: string
}
const keptEntries = new WeakMap<Object3D, KeptEntry[]>()
function entryOf(object: Object3D, index: number, shape: string, material: Material): string {
  const clipping = material.clippingPlanes?.length ?? 0
  const program = programKeyOf(material)
  let kept = keptEntries.get(object)
  if (!kept) keptEntries.set(object, (kept = []))
  const known = kept[index]
  if (
    known &&
    known.material === material &&
    known.shape === shape &&
    known.clipping === clipping &&
    known.program === program
  )
    return known.entry
  const entry = `${shape}:${material.uuid}:${clipping}:${program}`
  kept[index] = { material, shape, clipping, program, entry }
  return entry
}

/** The mesh part of an entry, kept per mesh while its parts are the same. */
const keptShapes = new WeakMap<Object3D, { parts: string; geometry: string; text: string }>()
function meshShapeOf(object: Object3D, mesh: Mesh): string {
  const geometry = geometryShape(mesh.geometry)
  const parts = `${object.type}:${object.receiveShadow}:${'isInstancedMesh' in object}:${'isSkinnedMesh' in object}`
  const known = keptShapes.get(object)
  if (known && known.geometry === geometry && known.parts === parts) return known.text
  const text = `${parts}:${geometry}`
  keptShapes.set(object, { parts, geometry, text })
  return text
}

function makeSnapshot(
  gl: WebGLRenderer,
  scene: Scene,
  camera: Camera,
): Omit<SceneShaderSnapshot, 'version'> {
  const renderer = `${gl.shadowMap.enabled}:${gl.shadowMap.type}:${gl.localClippingEnabled}:${gl.clippingPlanes.length}:${gl.toneMapping}:${gl.outputColorSpace}:${camera.layers.mask}`
  let global = renderer
  const materials: Material[] = []
  const objects: Object3D[] = []
  const entries: string[] = []
  const inert = new Set<Material>()
  const drawnAnyway = new Set<Material>()
  const casting = new Set<Material>()
  let shadows = false
  const prePasses: Object3D[] = []
  scene.traverseVisible((object: Object3D) => {
    if ('isLight' in object) {
      global += `|light:${object.type}:${object.castShadow}`
      shadows ||= gl.shadowMap.enabled && showsShadows(object)
    }
    if (hasScenePrePass(object)) prePasses.push(object)
    const mesh = object as Mesh
    if (!mesh.material) return
    const shape = meshShapeOf(object, mesh)
    const meshMaterials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    for (let index = 0; index < meshMaterials.length; index += 1) {
      const material = meshMaterials[index]!
      const entry = entryOf(object, index, shape, material)
      materials.push(material)
      // A mesh with draw callbacks (they place heads, set uniforms) is drawn.
      if (
        object.onBeforeRender !== Object3D.prototype.onBeforeRender ||
        object.onAfterRender !== Object3D.prototype.onAfterRender
      )
        drawnAnyway.add(material)
      else if (drawsNothing(material)) {
        inert.add(material)
        if (object.castShadow) casting.add(material)
      }
      objects.push(object)
      entries.push(entry)
    }
  })
  for (const material of drawnAnyway) inert.delete(material)
  // An invisible caster is drawn for its shadow, where the scene shows one. Elsewhere its flag must
  // not keep it: one plan wall made every pick target sharing its material draw.
  if (shadows) for (const material of casting) inert.delete(material)
  return {
    materials,
    global,
    objects,
    entries,
    inert: [...inert],
    prePasses,
  }
}

/** Built-in materials whose colour is multiplied by `opacity` (no custom shader of their own). */
const OPACITY_MATERIALS = new Set([
  'MeshBasicMaterial',
  'MeshLambertMaterial',
  'MeshPhongMaterial',
  'MeshStandardMaterial',
  'LineBasicMaterial',
  'LineDashedMaterial',
  'PointsMaterial',
])

/**
 * Whether drawing with `material` changes no pixel, depth or stencil value: an invisible pick
 * target (a transparent built-in material at opacity 0 with normal blending, or one writing no
 * colour) that writes no depth or stencil. Three draws such meshes anyway; a frame of a large
 * design had thousands of them (the pick strips of every floor edge).
 */
export function drawsNothing(material: Material): boolean {
  if (
    !material.visible ||
    material.depthWrite ||
    material.stencilWrite ||
    !OPACITY_MATERIALS.has(material.type) ||
    material.onBeforeCompile !== Material.prototype.onBeforeCompile
  )
    return false
  if (!material.colorWrite) return true
  return material.transparent && material.opacity === 0 && material.blending === NormalBlending
}

/** Materials `drawWithout` hid, a stack shared by nested draws (no array per frame). */
const hiddenNow: Material[] = []
const NO_MATERIALS: readonly Material[] = []

/**
 * Draws with `hide` materials hidden (`material.visible`, which only drawing reads here), and those
 * of `inert` that still draw nothing (`drawsNothing`: a kept snapshot may name one that draws again
 * since): the frame is the same without their draw calls, and picking, which raycasts, still finds
 * them. Allocation-free.
 */
export function drawWithout(
  hide: readonly Material[],
  draw: () => void,
  inert: readonly Material[] = NO_MATERIALS,
): void {
  // Only those visible now are hidden and shown again: a list may name a material twice, or one a
  // reused snapshot holds that was hidden meanwhile.
  const start = hiddenNow.length
  for (let i = 0; i < inert.length; i++) {
    const material = inert[i]!
    if (material.visible && drawsNothing(material)) {
      material.visible = false
      hiddenNow.push(material)
    }
  }
  for (let i = 0; i < hide.length; i++) {
    const material = hide[i]!
    if (material.visible) {
      material.visible = false
      hiddenNow.push(material)
    }
  }
  try {
    draw()
  } finally {
    for (let i = start; i < hiddenNow.length; i++) hiddenNow[i]!.visible = true
    hiddenNow.length = start
  }
}

/**
 * Whether `material` draws model edges: an opaque, depth-tested line (Three's line materials, or
 * the weighted `LineMaterial`). Overlays (transparent or drawn over everything) are not edges.
 */
export function isEdgeMaterial(material: Material): boolean {
  return (
    ((material as Material & { isLineMaterial?: boolean }).isLineMaterial === true ||
      material.type === 'LineBasicMaterial' ||
      material.type === 'LineDashedMaterial') &&
    material.visible &&
    material.depthTest &&
    !material.transparent
  )
}

const snapshotEdges = new WeakMap<SceneShaderSnapshot, readonly Material[]>()

/**
 * The edge materials of `snapshot` (`isEdgeMaterial`), which navigation's `lean` tier leaves out of
 * the draw (LMA1), the way `drawWithout` leaves out inert ones. Found once per snapshot.
 */
export function edgeMaterials(snapshot: SceneShaderSnapshot): readonly Material[] {
  let edges = snapshotEdges.get(snapshot)
  if (!edges) {
    edges = [...new Set(snapshot.materials.filter(isEdgeMaterial))]
    snapshotEdges.set(snapshot, edges)
  }
  return edges
}

/** The shader inputs of a drawn frame: its snapshot with the material versions it was drawn with. */
export interface DrawnShaders {
  readonly snapshot: SceneShaderSnapshot
  readonly versions: readonly number[]
  /** `shaderKey` of the snapshot when it was drawn. */
  readonly key: ShaderKey
}

/**
 * `snapshot` as drawn now (its materials' current versions). `previous` is returned as it is when
 * it holds the same snapshot at the same key (`shaderKey`, which moves with every version): a
 * frame that changed no shader input allocates nothing.
 */
export function drawnShaders(
  snapshot: SceneShaderSnapshot,
  previous: DrawnShaders | null = null,
  key: ShaderKey = shaderKey(snapshot),
): DrawnShaders {
  if (previous && previous.snapshot === snapshot && previous.key === key) return previous
  return {
    snapshot,
    key,
    versions: snapshot.materials.map((material) => material.version),
  }
}

/**
 * The objects whose programs `snapshot` may lack after `drawn` was drawn: those with a material
 * entry or version the drawn frame did not have. Null (compile everything) without a drawn frame
 * or when the renderer, camera layers or lights changed, which change every program.
 */
export function shadersToCompile(
  snapshot: SceneShaderSnapshot,
  drawn: DrawnShaders | null,
): Object3D[] | null {
  if (!drawn || drawn.snapshot.global !== snapshot.global) return null
  // A placement usually inserts a short run among thousands of unchanged
  // entries. Compare shared ends directly, without hashing their program keys.
  const before = drawn.snapshot.entries
  const next = snapshot.entries
  const same = (i: number, j: number) =>
    next[i] === before[j] && snapshot.materials[i].version === drawn.versions[j]
  let first = 0
  let end = next.length
  let priorEnd = before.length
  while (first < end && first < priorEnd && same(first, first)) first++
  while (end > first && priorEnd > first && same(end - 1, priorEnd - 1)) {
    end--
    priorEnd--
  }
  if (first === end) return []
  const objects = new Set<Object3D>()
  // Shared materials in the middle can also occur in either unchanged end.
  // For a small gap use the existing strings, otherwise index the old scene once.
  if (end - first <= 8) {
    bru?.add('se55.shader.localEntries', end - first)
    for (let i = first; i < end; i++) {
      let j = before.indexOf(next[i])
      while (j !== -1 && !same(i, j)) j = before.indexOf(next[i], j + 1)
      if (j === -1) objects.add(snapshot.objects[i])
    }
  } else {
    const known = new Set<string>()
    before.forEach((entry, index) => known.add(`${entry}#${drawn.versions[index]}`))
    for (let i = first; i < end; i++) {
      if (!known.has(`${next[i]}#${snapshot.materials[i].version}`))
        objects.add(snapshot.objects[i])
    }
  }
  return [...objects]
}

/**
 * A snapshot's shader key (`shaderKey`): a number, equal for snapshots of the same shape whose
 * materials have the same versions, different otherwise.
 */
export type ShaderKey = number

/**
 * The key state of the snapshots of one shape (`SceneShaderSnapshot.version`): the sum of their
 * materials' versions when the key was last handed out, and that key. The materials of one shape
 * are the same objects in the same order (their entries hold their uuids), and a material's
 * version only grows (`needsUpdate`), so an equal sum means equal versions: the sum never comes
 * back to a value it left, and each new sum gets a new key.
 */
interface KeyState {
  sum: number
  key: ShaderKey
}
const keyStates = new WeakMap<SceneShaderSnapshot, KeyState>()
let shaderKeys = 0

/**
 * The snapshot's key with the materials' current versions (RN9): one pass summing numbers, no
 * string or array per frame; cheap enough to read before and after every draw. Equal for
 * snapshots of the same `shape` at the same versions.
 */
export function shaderKey(snapshot: SceneShaderSnapshot): ShaderKey {
  const sum = versionSum(snapshot)
  const state = keyStateOf(snapshot, sum)
  if (state.sum !== sum) {
    state.sum = sum
    state.key = shaderKeys += 1
  }
  return state.key
}

function versionSum({ materials }: SceneShaderSnapshot): number {
  let sum = 0
  for (let i = 0; i < materials.length; i++) sum += materials[i]!.version
  return sum
}

/** The key state of `snapshot`, made at `sum` (its materials' versions now) on first use. */
function keyStateOf(snapshot: SceneShaderSnapshot, sum = -1): KeyState {
  let state = keyStates.get(snapshot)
  if (!state)
    keyStates.set(
      snapshot,
      (state = {
        sum: sum < 0 ? versionSum(snapshot) : sum,
        key: (shaderKeys += 1),
      }),
    )
  return state
}

export function sceneShaderKey(gl: WebGLRenderer, scene: Scene, camera: Camera): ShaderKey {
  return shaderKey(sceneShaderSnapshot(gl, scene, camera))
}

interface PreparedProgram {
  readonly program: unknown
  isReady(): boolean
}

/** How often a waiting compile asks the driver, as Three's `compileAsync` does. */
const POLL_MS = 10

/**
 * Three's `compileAsync`, except that it stops waiting when asked to and never queries a program
 * that was deleted or replaced meanwhile. Three polls `COMPLETION_STATUS_KHR` until every program
 * reports ready; a deleted program never does and every poll logs `GL_INVALID_VALUE`. Null when
 * there is nothing to wait for: no program was made and every one is linked (a selection change
 * whose outline reuses programs, or removes materials only), so the frame draws at once.
 */
export function compileSceneShaders(
  gl: WebGLRenderer,
  scene: Scene,
  camera: Camera,
  signal: AbortSignal,
  /** Only these objects (with the scene's lights): `shadersToCompile`. Default: the whole scene. */
  only: readonly Object3D[] | null = null,
): Promise<void> | null {
  // An empty delta still makes Three walk the target scene for lights.
  // A global change must pass null and compile the entire scene.
  if (only?.length === 0) {
    bru?.add('se55.shader.empty')
    return null
  }
  const context = gl.getContext()
  const programOf = (material: Material) =>
    gl.properties.has(material)
      ? (gl.properties.get(material) as { currentProgram?: PreparedProgram }).currentProgram
      : undefined
  const waiting = new Map<Material, PreparedProgram>()
  const programs = gl.info?.programs?.length
  // `compile` walks its first argument for materials and the target scene for lights.
  const compiled = span('scene.shaders', () =>
    only
      ? gl.compile(
          {
            traverse: (visit: (object: Object3D) => void) => {
              for (const object of only) object.traverse(visit)
            },
            traverseVisible: () => {},
          } as unknown as Object3D,
          camera,
          scene,
        )
      : gl.compile(scene, camera),
  )
  if (bru) {
    bru.add('shader.compiles')
    bru.add('shader.compiledMaterials', compiled.size)
    if (programs !== undefined)
      bru.add('shader.programsAdded', (gl.info.programs?.length ?? programs) - programs)
  }
  for (const material of compiled) {
    const program = programOf(material)
    if (program) waiting.set(material, program)
  }
  if (
    programs !== undefined &&
    gl.info?.programs?.length === programs &&
    [...waiting].every(
      ([material, program]) =>
        programOf(material) !== program || program.program === undefined || program.isReady(),
    )
  )
    return null
  const started = bru ? performance.now() : 0
  bru?.add('shader.waits')
  return new Promise((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = () => {
      bru?.elapsed('shader.poll', started)
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const check = () => {
      if (signal.aborted || context.isContextLost()) return finish()
      for (const [material, program] of waiting) {
        // Three's `destroy` clears `program` after deleting it. Asking the context instead would cost
        // a synchronous round trip per material.
        const gone = programOf(material) !== program || program.program === undefined
        if (gone || program.isReady()) waiting.delete(material)
      }
      if (waiting.size === 0) finish()
      else timer = setTimeout(check, POLL_MS)
    }
    signal.addEventListener('abort', finish)
    // Without parallel compilation, Three reports programs ready at once and the first draw waits.
    if (gl.extensions.has('KHR_parallel_shader_compile')) check()
    else timer = setTimeout(check, POLL_MS)
  })
}

/** A compile still unfinished after this long is drawn anyway rather than freezing the scene. */
const PREPARATION_TIMEOUT_MS = 2000

/** One asynchronous compile at a time; an obsolete result never marks a newer scene ready. */
export class ShaderPreparation {
  private ready: ShaderKey | null = null
  private pending = false
  private generation = 0
  private disposed = false
  private abort: AbortController | null = null
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly timeoutMs = PREPARATION_TIMEOUT_MS) {}

  /** Whether `key` is prepared: a frame may draw without asking (`request`) or making a closure. */
  isReady(key: ShaderKey): boolean {
    return !this.disposed && this.ready === key
  }

  request(
    key: ShaderKey,
    /** The compile to wait for; null when nothing is left to wait for (ready at once). */
    compile: (signal: AbortSignal) => Promise<unknown> | null,
    invalidate: () => void,
    onError: (error: unknown) => void,
    compiledKey: () => ShaderKey = () => key,
  ): boolean {
    if (this.disposed) return false
    if (this.ready === key) return true
    if (this.pending) return false
    this.pending = true
    this.generation += 1
    const generation = this.generation
    const abort = new AbortController()
    this.abort = abort
    const settle = (ready: ShaderKey | null) => {
      this.stop()
      this.pending = false
      if (ready !== null) this.ready = ready
    }
    try {
      const completion = compile(abort.signal)
      // Three increments material versions while preparing the two sides of transparent meshes.
      // Capture that synchronous change, before later React/asset changes can alter the scene.
      const preparedKey = compiledKey()
      if (completion === null) {
        settle(preparedKey)
        return true
      }
      prioritizeShaderPoll(abort.signal)
      const resume = () => {
        settle(preparedKey)
        prioritizePreparedFrame()
        invalidate()
      }
      this.timer = setTimeout(() => {
        if (this.disposed || generation !== this.generation) return
        bru?.add('shader.timeouts')
        resume()
      }, this.timeoutMs)
      void completion.then(
        () => {
          if (this.disposed || generation !== this.generation || !this.pending) return
          resume()
        },
        (error: unknown) => {
          if (this.disposed || generation !== this.generation || !this.pending) return
          settle(null)
          onError(error)
        },
      )
    } catch (error) {
      settle(null)
      onError(error)
    }
    return false
  }

  /** Rendering the two sides also increments versions, without changing the prepared programs. */
  rendered(key: ShaderKey): void {
    if (!this.disposed) this.ready = key
  }

  reset(): void {
    this.generation += 1
    this.stop()
    this.ready = null
    this.pending = false
  }

  dispose(): void {
    this.disposed = true
    this.reset()
  }

  /** Stops the waiting compile and its timeout; a later result of it is ignored. */
  private stop(): void {
    clearTimeout(this.timer)
    this.timer = undefined
    this.abort?.abort()
    this.abort = null
  }
}

/** At most this many programs of one renderer are kept (`ProgramKeeper`). */
const KEPT_PROGRAMS = 96

/**
 * Keeps the programs a canvas has drawn with linked while nothing uses them, so a selection
 * outline (or another overlay that comes and goes) does not compile its shaders again each time it
 * appears: Three deletes a program when its last material is disposed. Holds one use of each
 * program (`usedTimes`), up to `KEPT_PROGRAMS`; a restored context makes new programs.
 */
export class ProgramKeeper {
  private readonly kept = new WeakSet<object>()
  private count = 0

  keep(gl: Pick<WebGLRenderer, 'info'>): void {
    const programs = gl.info?.programs as { usedTimes: number }[] | null | undefined
    if (!programs) return
    for (const program of programs) {
      if (this.count >= KEPT_PROGRAMS) return
      if (this.kept.has(program)) continue
      this.kept.add(program)
      program.usedTimes += 1
      this.count += 1
    }
  }
}

/**
 * Profiling only. From the first skipped draw until a frame can submit,
 * including scheduling gaps, not a measure of GPU compilation time. Each
 * canvas has its own preparation. Don't charge a previous step's wait to
 * the current one.
 */
export function shaderWaitProfile() {
  const pending = new WeakMap<ShaderPreparation, { step: number; start: number }>()
  return (renderer: ShaderPreparation, ready: boolean, step: number, now: number) => {
    const wait = pending.get(renderer)
    if (ready) {
      if (wait) pending.delete(renderer)
      return wait?.step === step ? wait.start : undefined
    }
    if (wait?.step !== step) pending.set(renderer, { step, start: now })
    return undefined
  }
}
