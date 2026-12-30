import type { WebGLProgramParametersWithUniforms } from 'three'

/**
 * A built-in material's shader without the clipping discard: drawn in full under the renderer's
 * clipping planes (a plan crop, a section box). For edit handles, which show past the crop while
 * their element is selected. Pair with `unclippedProgramKey` so three.js keeps the program apart
 * from the clipped one.
 */
export function unclipShader(shader: Pick<WebGLProgramParametersWithUniforms, 'fragmentShader'>) {
  shader.fragmentShader = shader.fragmentShader.replace('#include <clipping_planes_fragment>', '')
}

/** `customProgramCacheKey` of a material whose shader `unclipShader` changed. */
export const unclippedProgramKey = () => 'unclipped'
