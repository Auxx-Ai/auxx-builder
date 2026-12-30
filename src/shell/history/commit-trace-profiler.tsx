/**
 * React's render work per editor subtree after a commit (measured by `CC-0`): in the profiling
 * build only, `traceSubtree` wraps a component in a `Profiler` whose renders go to the commit trace
 * (`traceRender`: commits rendered in, actual duration). Elsewhere it returns the component itself,
 * so other builds render exactly what they did.
 */
import { Profiler, type ComponentType, type ProfilerOnRenderCallback } from 'react'
import { traceRender } from '../../config/commit-trace'

const onRender: ProfilerOnRenderCallback = (id, phase, actualMs, _base, start, commitAt) =>
  traceRender(id, phase, actualMs, start, commitAt)

/** `Component` under a `Profiler` named `id` in the profiling build; `Component` itself otherwise. */
// biome-ignore lint/suspicious/noExplicitAny: any component's props pass through
export function traceSubtree<C extends ComponentType<any>>(id: string, Component: C): C {
  if (import.meta.env.VITE_AUXX_PROFILING !== '1') return Component
  const Inner = Component as ComponentType<object>
  function Traced(props: object) {
    return (
      <Profiler id={id} onRender={onRender}>
        <Inner {...props} />
      </Profiler>
    )
  }
  Traced.displayName = `Traced(${Component.displayName ?? Component.name})`
  return Traced as unknown as C
}
