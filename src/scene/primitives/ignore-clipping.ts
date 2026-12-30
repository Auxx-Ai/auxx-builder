import {
  type Material,
  ShaderChunk,
  type WebGLProgramParametersWithUniforms,
  type WebGLRenderer,
} from 'three'

const CLIPPING_FRAGMENT = '#include <clipping_planes_fragment>'
const PATCHED = Symbol('ignoresClippingPlanes')

/** Whether `ignoreClippingPlanes` has patched `material`. */
export const ignoresClippingPlanes = (material: Material): boolean =>
  !!(material as Material & { [PATCHED]?: true })[PATCHED]

/**
 * Makes a built-in material ignore the renderer's global clipping planes (the plan crop and the
 * Isometric section box), keeping its look: its fragment shader is compiled without the clipping
 * discard (`clipping_planes_fragment`), the built-in equivalent of a `ShaderMaterial` whose
 * `clipping` is false. Composes with an existing `onBeforeCompile` and program cache key, so the
 * patched program is never shared with clipped materials of the same type. Idempotent.
 *
 * A troika text material derived from a base (`isDerivedMaterial`) is patched alone, leaving its
 * base (which may be shared) as it is: its compile hook runs the base's and then the hook assigned
 * to it, so the assigned hook must not call the previous one (that would call itself). By then
 * troika has written out the shader's includes, the clipping discard among them.
 */
export function ignoreClippingPlanes<T extends Material>(material: T): T {
  const flagged = material as T & { [PATCHED]?: true }
  if (flagged[PATCHED]) return material
  flagged[PATCHED] = true
  const derived = (material as T & { isDerivedMaterial?: boolean }).isDerivedMaterial === true
  const before = derived ? null : material.onBeforeCompile.bind(material),
    key = material.customProgramCacheKey.bind(material)
  material.onBeforeCompile = (
    shader: WebGLProgramParametersWithUniforms,
    renderer: WebGLRenderer,
  ) => {
    before?.(shader, renderer)
    shader.fragmentShader = shader.fragmentShader
      .replaceAll(CLIPPING_FRAGMENT, '')
      .replaceAll(ShaderChunk.clipping_planes_fragment, '')
  }
  material.customProgramCacheKey = () => `${key()}|unclipped`
  material.needsUpdate = true
  return material
}
