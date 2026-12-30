import { DoubleSide, FrontSide, MeshBasicMaterial, Texture } from 'three'
import { describe, expect, it, vi } from 'vitest'
import { SceneMaterialRegistry, type SharedMaterialSpec } from './material-registry'
import { UNCLIPPED_COMPILE } from './primitives/shared-material-specs'

describe('passes of shared materials', () => {
  const fill = { color: '#336699', opacity: 0.5, transparent: true, depthWrite: false }
  const basic = (
    params: object,
    compile?: Extract<SharedMaterialSpec, { kind: 'basic' }>['compile'],
  ): SharedMaterialSpec => ({
    kind: 'basic',
    params: { ...fill, side: DoubleSide, ...params },
    ...(compile ? { compile } : {}),
  })
  const onePass = (spec: SharedMaterialSpec) =>
    new SceneMaterialRegistry().borrow(spec).forceSinglePass

  it('draws double-sided fills of one unlit color once', () => {
    expect(onePass(basic({}))).toBe(true)
    // `TechnicalMaterial` names three's default for every setting.
    expect(onePass(basic({ forceSinglePass: false }))).toBe(true)
    expect(onePass(basic({}, UNCLIPPED_COMPILE))).toBe(true)
  })

  it('keeps two passes where the order of back and front faces shows', () => {
    const cases: Record<string, SharedMaterialSpec> = {
      'writes depth': basic({ depthWrite: true }),
      'depth write left at its default': basic({ depthWrite: undefined }),
      'colors per vertex': basic({ vertexColors: true }),
      textured: basic({ map: new Texture() }),
      patterned: basic({}, { key: 'pattern', hook: () => {} }),
      stencil: basic({ stencilWrite: true }),
      lit: { kind: 'standard', params: { ...fill, side: DoubleSide } },
      'one side': basic({ side: FrontSide }),
    }
    for (const [name, spec] of Object.entries(cases)) expect(onePass(spec), name).toBe(false)
  })
})

describe('SceneMaterialRegistry ownership and lifecycle', () => {
  const spec = (color: string): SharedMaterialSpec => ({
    kind: 'basic',
    params: { color },
  })

  it('tracks ownership, reference counts and deferred disposal in O(1)', () => {
    const registry = new SceneMaterialRegistry()
    const pending: { dispose(): void }[] = []
    const kept = { release: (resource: { dispose(): void }) => pending.push(resource) }
    const foreign = new MeshBasicMaterial()

    const mat = registry.borrow(spec('#112233'))
    const dispose = vi.spyOn(mat, 'dispose')
    expect(registry.borrow(spec('#112233'))).toBe(mat)
    expect(registry.owns(mat)).toBe(true)
    expect(registry.owns(foreign)).toBe(false)
    expect(registry.size).toBe(1)

    // Foreign materials are ignored cleanly.
    registry.retain(foreign)
    registry.release(foreign, kept)
    expect(pending).toHaveLength(0)

    // Two retainers: releasing one keeps it alive without scheduling disposal.
    registry.retain(mat)
    registry.retain(mat)
    registry.release(mat, kept)
    expect(pending).toHaveLength(0)
    expect(registry.owns(mat)).toBe(true)

    // Releasing the second schedules disposal; re-retaining before it runs cancels disposal.
    registry.release(mat, kept)
    expect(pending).toHaveLength(1)
    registry.retain(mat)
    pending.shift()!.dispose()
    expect(dispose).not.toHaveBeenCalled()
    expect(registry.owns(mat)).toBe(true)
    expect(registry.size).toBe(1)

    // Final release + deferred dispose removes it from the registry and disposes it.
    registry.release(mat, kept)
    expect(pending).toHaveLength(1)
    pending.shift()!.dispose()
    expect(dispose).toHaveBeenCalledTimes(1)
    expect(registry.owns(mat)).toBe(false)
    expect(registry.size).toBe(0)
  })
})
