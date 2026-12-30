/**
 * Shared scene materials: one material per scene for each set of settings, borrowed by every item
 * in an ordinary state instead of one material per mounted mesh.
 *
 * - **Per scene**, never module-wide: a write that slipped through cannot reach another canvas.
 * - **Counted by users.** A borrower takes the material during render (`borrow`, which creates it
 *   on first use) and holds it from its effect (`retain`) to the effect's cleanup (`release`).
 * - **Disposed through the view's kept resources** (`kept-views.tsx`) when the last user lets go:
 *   a hidden view's effects are disconnected but its objects still draw the material when shown
 *   again, so the view holds it; the disposer only disposes an entry that is still unused when it
 *   runs, so a user that took it back meanwhile (StrictMode's cleanup and effect, another view)
 *   keeps it without any reclaim.
 * - **Never written by borrowers.** An item that must draw differently (selected, see-through,
 *   clipped, contact shading, edit focus) uses its own material or a copy (`material-copies.ts`).
 *   The settings are applied once, at creation; `useSharedMaterial` passes no props to the object.
 *
 * A key names everything a material is made of: its kind, its settings (colors as hex, textures and
 * other objects by `uuid` or identity), and the program key of any shader hook. Two specs with the
 * same key must make the same material: a shader hook's `compileKey` must name everything the hook
 * does, and a hook that reads per-item uniforms must not be shared at all.
 */
import { useThree } from '@react-three/fiber'
import { createElement, memo, useCallback, useLayoutEffect, useMemo } from 'react'
import {
  Color,
  DoubleSide,
  LineBasicMaterial,
  type Material,
  MeshBasicMaterial,
  type MeshBasicMaterialParameters,
  MeshStandardMaterial,
  type MeshStandardMaterialParameters,
  type LineBasicMaterialParameters,
  type Scene,
  type WebGLProgramParametersWithUniforms,
  type WebGLRenderer,
} from 'three'
import { type KeptResources, useKeptResources } from './kept-views'
import { markShaderInputsChanged } from './shader-preparation'

export type SharedMaterialCompile = (
  shader: WebGLProgramParametersWithUniforms,
  renderer: WebGLRenderer,
) => void

interface SpecBase {
  /**
   * A shader hook and the program key naming everything it does (`customProgramCacheKey`). The key
   * is part of the material's key: the hook itself is compared by this key only. `keepsColor`: it
   * leaves every fragment the material's own color (`drawsAlikeInOnePass`).
   */
  compile?: { key: string; hook: SharedMaterialCompile; keepsColor?: boolean }
  /** Plain values kept on `material.userData` (never per item: telemetry belongs on the mesh). */
  userData?: Record<string, string | number | boolean>
}

export type SharedMaterialSpec =
  | (SpecBase & { kind: 'basic'; params: MeshBasicMaterialParameters })
  | (SpecBase & { kind: 'standard'; params: MeshStandardMaterialParameters })
  | (SpecBase & { kind: 'lineBasic'; params: LineBasicMaterialParameters })
  | {
      /**
       * A material the registry cannot build from parameters (a fat-line `LineMaterial` with its
       * shader patches): `key` must name every input of `create`, which makes a fresh material.
       * Its settings, hooks and `userData` are the factory's; `compile`/`userData` do not apply.
       */
      kind: 'custom'
      key: string
      create: () => Material
    }

/** A spec the registry builds from parameters (every kind but `custom`). */
export type ParamMaterialSpec = Exclude<SharedMaterialSpec, { kind: 'custom' }>

/** Object identities without a `uuid` (a function, a plain object) keyed by a counter. */
const identities = new WeakMap<object, number>()
let nextIdentity = 0
function identity(value: object): string {
  const uuid = (value as { uuid?: unknown }).uuid
  if (typeof uuid === 'string') return `#${uuid}`
  let id = identities.get(value)
  if (id === undefined) identities.set(value, (id = ++nextIdentity))
  return `@${id}`
}

function keyPart(value: unknown): string {
  if (value === undefined) return 'u'
  if (value === null) return 'n'
  if (value instanceof Color) return `c${value.getHexString()}`
  if (typeof value === 'number') return Object.is(value, -0) ? '0' : String(value)
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'boolean') return value ? 't' : 'f'
  if (Array.isArray(value)) return `[${value.map(keyPart).join(',')}]`
  if (typeof value === 'object' || typeof value === 'function') return identity(value)
  return String(value)
}

/** The key of `spec`: equal for specs that make the same material (see the header). */
export function sharedMaterialKey(spec: SharedMaterialSpec): string {
  if (spec.kind === 'custom') return `custom|${spec.key}`
  const params = spec.params as Record<string, unknown>
  const settings = Object.keys(params)
    .filter((name) => params[name] !== undefined)
    .sort()
    .map((name) => {
      const value = params[name]
      // A color given as a string or number keys by its hex, as the material will hold it.
      const part =
        name.toLowerCase().endsWith('color') &&
        (typeof value === 'string' || typeof value === 'number')
          ? keyPart(new Color(value))
          : keyPart(value)
      return `${name}=${part}`
    })
  const userData = spec.userData
    ? Object.keys(spec.userData)
        .sort()
        .map((name) => `${name}=${keyPart(spec.userData![name])}`)
    : []
  return `${spec.kind}|${settings.join(';')}|${spec.compile?.key ?? ''}|${userData.join(';')}`
}

/** Every material a registry made, in any scene (`isAnySharedMaterial`). */
const shared = new WeakSet<Material>()

/**
 * Whether `material` was made by a scene's registry: shared between items, so code that would
 * write to it (a patch, a per-item change) must draw a copy instead.
 */
export const isAnySharedMaterial = (material: Material): boolean => shared.has(material)

/**
 * Marks a material made outside a registry as shared (a module-wide placeholder that many objects
 * draw with): copy owners and unclipped groups then draw copies of it instead of writing it.
 */
export function markSharedMaterial(material: Material): void {
  shared.add(material)
}

/**
 * Whether one pass draws exactly what three's two would. Three draws a transparent double-sided
 * mesh twice, its back faces and then its front faces, and renews the material's program state each
 * time. The order matters only where fragments differ or hide each other: an unlit material of one
 * color that writes no depth or stencil blends the same color as often either way, on a flat fill
 * and on a see-through solid. Anything lit, textured, patterned, colored per vertex or writing
 * depth keeps its two passes. (No mesh with colors per instance may borrow a shared material.)
 */
export function drawsAlikeInOnePass(spec: SharedMaterialSpec): boolean {
  if (spec.kind !== 'basic' || (spec.compile && !spec.compile.keepsColor)) return false
  const { params } = spec
  return (
    params.transparent === true &&
    params.side === DoubleSide &&
    params.depthWrite === false &&
    !params.stencilWrite &&
    !params.vertexColors &&
    !params.map &&
    !params.alphaMap &&
    !params.aoMap &&
    !params.lightMap &&
    !params.envMap &&
    !params.specularMap
  )
}

function createMaterial(spec: SharedMaterialSpec): Material {
  if (spec.kind === 'custom') {
    const made = spec.create()
    shared.add(made)
    return made
  }
  const material =
    spec.kind === 'basic'
      ? new MeshBasicMaterial(spec.params)
      : spec.kind === 'standard'
        ? new MeshStandardMaterial(spec.params)
        : new LineBasicMaterial(spec.params)
  if (drawsAlikeInOnePass(spec)) material.forceSinglePass = true
  if (spec.compile) {
    const { key, hook } = spec.compile
    material.onBeforeCompile = hook
    material.customProgramCacheKey = () => key
  }
  if (spec.userData) Object.assign(material.userData, spec.userData)
  shared.add(material)
  return material
}

interface Entry {
  key: string
  material: Material
  users: number
}

/** The shared materials of one scene (see the header). */
export class SceneMaterialRegistry {
  private readonly entries = new Map<string, Entry>()
  private readonly byMaterial = new Map<Material, Entry>()

  /** The material for `spec`, made on first use. Holds nothing: `retain` does. */
  borrow(spec: SharedMaterialSpec): Material {
    const key = sharedMaterialKey(spec)
    let entry = this.entries.get(key)
    if (!entry) {
      entry = { key, material: createMaterial(spec), users: 0 }
      this.entries.set(key, entry)
      this.byMaterial.set(entry.material, entry)
    }
    return entry.material
  }

  /** Counts a user of `material` (a borrower's effect). */
  retain(material: Material): void {
    const entry = this.entryOf(material)
    if (entry) entry.users += 1
  }

  /**
   * A user lets go of `material`. When none is left, `kept` disposes it (now or when its view lets
   * go), unless a user retained it by then.
   */
  release(material: Material, kept: Pick<KeptResources, 'release'>): void {
    const entry = this.entryOf(material)
    if (!entry || entry.users === 0) return
    entry.users -= 1
    if (entry.users > 0) return
    kept.release({
      dispose: () => {
        if (entry.users > 0 || this.entries.get(entry.key) !== entry) return
        this.entries.delete(entry.key)
        this.byMaterial.delete(entry.material)
        entry.material.dispose()
      },
    })
  }

  /** Whether `material` is one of this registry's (a borrowed material is never written). */
  owns(material: Material): boolean {
    return this.entryOf(material) !== undefined
  }

  /** Materials currently held (tests, reports). */
  get size(): number {
    return this.entries.size
  }

  private entryOf(material: Material): Entry | undefined {
    return this.byMaterial.get(material)
  }
}

const registries = new WeakMap<Scene, SceneMaterialRegistry>()

/** The shared materials of `scene`. */
export function sceneMaterials(scene: Scene): SceneMaterialRegistry {
  let registry = registries.get(scene)
  if (!registry) registries.set(scene, (registry = new SceneMaterialRegistry()))
  return registry
}

/** Whether `material` is shared in `scene` (borrowers and copy owners must never write it). */
export const isSharedMaterial = (scene: Scene, material: Material): boolean =>
  registries.get(scene)?.owns(material) ?? false

/**
 * The scene's shared material for `spec`, held while the component uses it; null for a null spec
 * (the caller draws its own material). Attach it with `material={...}` on a mesh, or with
 * `<primitive object={material} attach="material" dispose={null} />` as a child, and pass no
 * other prop to it: React Three Fiber would write props onto the shared object.
 */
export function useSharedMaterial(spec: SharedMaterialSpec | null): Material | null {
  const scene = useThree((state) => state.scene)
  const kept = useKeptResources()
  const registry = sceneMaterials(scene)
  const key = spec ? sharedMaterialKey(spec) : null
  // The spec is read only when its key changes (equal keys make the same material).
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed by `key`
  const material = useMemo(() => (spec ? registry.borrow(spec) : null), [registry, key])
  useLayoutEffect(() => {
    if (!material) return
    registry.retain(material)
    return () => registry.release(material, kept)
  }, [registry, material, kept])
  return material
}

/**
 * `useSharedMaterial` as a child element, for a material chosen where a hook cannot be called (in a
 * loop, a helper returning a material element): attaches the scene's shared material for `spec` to
 * the parent mesh or line. `onAttach` runs with the parent when it is attached and its cleanup when
 * it is detached (per-item values such as telemetry go on the parent, never on the material);
 * keep it stable (`useCallback`), since a new one attaches again.
 */
export const SharedMaterial = memo(SharedMaterialElement, sameSharedMaterialProps)

interface SharedMaterialProps {
  spec: SharedMaterialSpec
  /** A slot of a multi-material mesh (`attach="material-0"` → 0); absent: the whole material. */
  slot?: number
  onAttach?: (parent: {
    material?: unknown
    userData: Record<string, unknown>
  }) => (() => void) | undefined
}

/**
 * `SharedMaterial`'s memo comparator: the spec by its key (hosts build a new spec on every render;
 * equal keys make the same material), `slot` and `onAttach` by identity.
 */
export function sameSharedMaterialProps(a: SharedMaterialProps, b: SharedMaterialProps): boolean {
  return (
    a.slot === b.slot &&
    a.onAttach === b.onAttach &&
    (a.spec === b.spec || sharedMaterialKey(a.spec) === sharedMaterialKey(b.spec))
  )
}

function SharedMaterialElement({ spec, slot, onAttach }: SharedMaterialProps) {
  const material = useSharedMaterial(spec)
  // A new attach function would detach and attach again on every render: pass a stable `onAttach`.
  const attach = useCallback(
    (parent: { material?: unknown; userData: Record<string, unknown> }, self: Material) => {
      const slots =
        slot !== undefined && Array.isArray(parent.material) ? (parent.material as unknown[]) : null
      const previous = slots ? slots[slot!] : parent.material
      if (slots) slots[slot!] = self
      else if (slot !== undefined) parent.material = Object.assign([], { [slot]: self })
      else parent.material = self
      // Attaching sets the parent's material, which no add or remove shows.
      markShaderInputsChanged()
      const undo = onAttach?.(parent)
      return () => {
        undo?.()
        const now = parent.material
        if (slot !== undefined && Array.isArray(now)) {
          if (now[slot] === self) now[slot] = previous
        } else if (now === self) parent.material = previous
        markShaderInputsChanged()
      }
    },
    [slot, onAttach],
  )
  return createElement('primitive', { object: material, dispose: null, attach })
}
