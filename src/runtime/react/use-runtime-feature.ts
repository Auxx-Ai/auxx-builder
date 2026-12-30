/**
 * Creates a runtime feature once per runtime and keeps its `deps()` on the latest render's values.
 * The foundation editor creates the runtime itself, so the runtime is passed in rather than read
 * from the provider.
 */
import { useEffect, useRef } from 'react'
import type { EditorRuntime, EditorRuntimeTypes } from '../core/runtime'
import type { FeatureDefinition, FeatureInstance } from '../feature'

export function useRuntimeFeature<Deps, Api extends FeatureInstance, T extends EditorRuntimeTypes>(
  runtime: EditorRuntime<T>,
  definition: FeatureDefinition<Deps, Api, T>,
  deps: Deps,
): Api {
  const latest = useRef(deps)
  // The one sanctioned render-time "latest" write: features read it only through `deps()`.
  latest.current = deps
  const instance = useRef<{ runtime: EditorRuntime<T>; api: Api } | null>(null)
  if (instance.current === null || instance.current.runtime !== runtime)
    instance.current = { runtime, api: definition.create({ runtime, deps: () => latest.current }) }
  const api = instance.current.api
  useEffect(() => () => api.dispose?.(), [api])
  return api
}
