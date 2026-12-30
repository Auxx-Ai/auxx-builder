/**
 * The scene content of the views opened last stays mounted while another view is shown, so going
 * back to one of them shows what is already built instead of mounting it again
 * (docs/tasks/responsiveness). A view that is not shown is hidden and inert:
 *
 * - React keeps its state and objects and disconnects its effects (`Activity`), so it runs no
 *   frame callback, subscribes to no store, holds no DOM overlay and writes no telemetry;
 * - its root is taken out of the scene graph, so rendering, shadows, lights, the export and every
 *   scene traversal or raycast (hover, pick candidates, edit focus) see the shown view only;
 * - its pointer targets are taken out of the canvas's event handling.
 *
 * A hidden view keeps the content element of its last render, providers included, so nothing in it
 * renders while it is hidden; it catches up with the design in the render that shows it again.
 * `KEPT_VIEWS.hidden` bounds how many are kept; the one unused longest is dropped (unmounted, its
 * resources disposed) first.
 *
 * Disconnecting an effect runs its cleanup, so a layer that disposes a geometry, material or lift
 * assembly there would build or upload it again every time its view is shown. Such a layer hands
 * the resource to `useKeptResources().release` instead: see `KeptResources`.
 */
import { useStore, useThree, type RootState } from '@react-three/fiber'
import {
  Activity,
  createContext,
  memo,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from 'react'
import type { Group, Object3D } from 'three'
import { KEPT_VIEWS } from '../config/editor-policy'

export interface KeptView {
  key: string
  /** False: the view is dropped as soon as another one is shown (Walk). */
  keep: boolean
  content: ReactNode
  /** Larger = shown more recently. */
  used: number
}

/**
 * The kept views once `shown` is the view on screen: it takes its place (a new view at the end, so
 * no kept view moves), views that are not kept go, and of the hidden ones the `hiddenLimit` used
 * last stay.
 */
export function keptViews(
  views: readonly KeptView[],
  shown: Pick<KeptView, 'key' | 'keep' | 'content'>,
  hiddenLimit: number,
): KeptView[] {
  const used = Math.max(0, ...views.filter((view) => view.key !== shown.key).map((v) => v.used)) + 1
  const hidden = views.filter((view) => view.key !== shown.key && view.keep)
  const dropped = new Set(
    [...hidden]
      .sort((a, b) => b.used - a.used)
      .slice(Math.max(0, hiddenLimit))
      .map((view) => view.key),
  )
  const next = views
    .filter((view) => view.key === shown.key || (view.keep && !dropped.has(view.key)))
    .map((view) => (view.key === shown.key ? { ...shown, used } : view))
  return next.some((view) => view.key === shown.key) ? next : [...next, { ...shown, used }]
}

interface Disposable {
  dispose(): void
}

/**
 * Who disposes what a layer's effect cleanup lets go of. In the view on screen `release` disposes
 * in a microtask unless the resource is taken back first, outside a kept view (off-screen renders)
 * at once. In a hidden view the resource is held:
 * the effect that runs when the view is shown again takes it back with `reclaim` (true: it is
 * still good, build nothing), and what nobody took back is disposed after that commit, or when the
 * view is dropped.
 */
export interface KeptResources {
  /** True while this view is retained outside the scene; absent outside kept views. */
  readonly hidden?: boolean
  release(resource: Disposable): void
  reclaim(resource: Disposable): boolean
}

/**
 * The resources of one kept view; `hidden` is set by `KeptViews` as it renders.
 *
 * In the view on screen a released resource is disposed in a microtask, not at once: when a view
 * is shown again, StrictMode (development) runs every effect's cleanup and the effect again in
 * one go, and the effect takes back what its cleanup let go of. Disposing at once handed the
 * other effects of the layer a disposed resource (a lift assembly throws "Assembly disposed").
 */
export function viewResources() {
  const held = new Set<Disposable>()
  const released = new Set<Disposable>()
  const disposeReleased = () => {
    for (const resource of released) resource.dispose()
    released.clear()
  }
  return {
    hidden: false,
    release(resource: Disposable) {
      if (this.hidden) held.add(resource)
      else {
        if (!released.size) queueMicrotask(disposeReleased)
        released.add(resource)
      }
    },
    reclaim: (resource: Disposable) => held.delete(resource) || released.delete(resource),
    /** Disposes what is held. */
    flush() {
      for (const resource of held) resource.dispose()
      held.clear()
    },
  }
}
type ViewResources = ReturnType<typeof viewResources>

/**
 * Profiling telemetry: which view keys a canvas has mounted and which one it shows. Off unless the
 * page defines `globalThis.__auxxKeptViewsProbe` before the app loads (the `perf:run` page script,
 * scripts/perf/page/recorder.js, does); then `KeptViews` calls it after each commit that changed
 * the shown key or the mounted keys, and with nothing mounted when it unmounts (a design change
 * remounts it) or an enclosing `Activity` hides it. The probe times and diffs the snapshots; no
 * React state is read or written, and a page without the probe pays one global lookup per commit.
 */
export interface KeptViewsSnapshot {
  canvas: HTMLCanvasElement | null
  /** The view on screen; null once `KeptViews` unmounted. */
  shown: string | null
  /** Every mounted view key, shown and hidden, in mount order. */
  mounted: string[]
}

function keptViewsProbe(): ((snapshot: KeptViewsSnapshot) => void) | null {
  const probe = (globalThis as { __auxxKeptViewsProbe?: unknown }).__auxxKeptViewsProbe
  return typeof probe === 'function' ? (probe as (snapshot: KeptViewsSnapshot) => void) : null
}

const KeptResourcesContext = createContext<KeptResources>({
  release: (resource) => resource.dispose(),
  reclaim: () => false,
})

export const useKeptResources = () => useContext(KeptResourcesContext)

/**
 * Disposes `resource` when the component stops using it (it changed, or the component unmounted);
 * a view that is only hidden keeps it (`KeptResources`).
 */
export function useKeptDisposal(resource: Disposable | null | undefined): void {
  const kept = useKeptResources()
  useEffect(() => {
    if (!resource) return
    kept.reclaim(resource)
    return () => kept.release(resource)
  }, [resource, kept])
}

type PointerState = Pick<
  RootState['internal'],
  'interaction' | 'initialHits' | 'hovered' | 'capturedMap'
>

/**
 * Takes the pointer targets under `root` out of the canvas's event handling (R3F raycasts every
 * object with a handler, in the scene graph or not) and returns the function that puts back those
 * still under `root`, behind the target they followed.
 */
export function withdrawPointerTargets(internal: PointerState, root: Object3D): () => void {
  const under = (object: Object3D | null) => {
    for (let o = object; o; o = o.parent) if (o === root) return true
    return false
  }
  const withdrawn = internal.interaction.filter(under)
  const gone = new Set(withdrawn)
  const first = withdrawn.length ? internal.interaction.indexOf(withdrawn[0]) : -1
  const before = first > 0 ? internal.interaction[first - 1] : null
  internal.interaction = internal.interaction.filter((object) => !gone.has(object))
  internal.initialHits = internal.initialHits.filter((object) => !under(object))
  internal.hovered.forEach((hit, id) => {
    if (under(hit.eventObject) || under(hit.object)) internal.hovered.delete(id)
  })
  internal.capturedMap.forEach((captures, pointerId) => {
    for (const [object, capture] of captures) {
      if (!under(object)) continue
      captures.delete(object)
      if (captures.size) continue
      internal.capturedMap.delete(pointerId)
      capture.target.releasePointerCapture(pointerId)
    }
  })
  return () => {
    const present = new Set(internal.interaction)
    const back = withdrawn.filter((object) => under(object) && !present.has(object))
    const at = before ? internal.interaction.indexOf(before) + 1 : 0
    internal.interaction = [
      ...internal.interaction.slice(0, at),
      ...back,
      ...internal.interaction.slice(at),
    ]
  }
}

/**
 * One kept view. Its effects are disconnected when the view is hidden and connected again when it
 * is shown: the cleanup before those of everything inside it, the effect after them.
 */
const KeptViewRoot = memo(function KeptViewRoot({
  resources,
  children,
}: {
  resources: ViewResources
  children: ReactNode
}) {
  const root = useRef<Group>(null)
  const internal = useThree((state) => state.internal)
  const invalidate = useThree((state) => state.invalidate)
  const hidden = useRef<{ parent: Object3D; restorePointerTargets: () => void } | null>(null)
  useLayoutEffect(() => {
    const group = root.current
    if (!group) return
    if (hidden.current) {
      hidden.current.parent.add(group)
      hidden.current.restorePointerTargets()
      hidden.current = null
      invalidate()
    }
    return () => {
      const parent = group.parent
      if (!parent) return
      parent.remove(group)
      hidden.current = { parent, restorePointerTargets: withdrawPointerTargets(internal, group) }
    }
  }, [internal, invalidate])
  // Shown again: every effect inside has taken back what it still uses.
  useEffect(() => resources.flush())
  return (
    <KeptResourcesContext.Provider value={resources}>
      <group ref={root}>{children}</group>
    </KeptResourcesContext.Provider>
  )
})

/**
 * Draws `children`, the content of the view `viewKey`, and keeps the content of the views shown
 * before it mounted and hidden. `children` carries every provider the content reads.
 */
export function KeptViews({
  viewKey,
  keep,
  children,
}: {
  viewKey: string
  keep: boolean
  children: ReactNode
}) {
  const views = useRef<readonly KeptView[]>([])
  const resources = useRef(new Map<string, ViewResources>())
  const store = useStore()
  const reported = useRef('')
  views.current = keptViews(
    views.current,
    { key: viewKey, keep, content: children },
    KEPT_VIEWS.hidden,
  )
  for (const view of views.current) {
    if (!resources.current.has(view.key)) resources.current.set(view.key, viewResources())
    resources.current.get(view.key)!.hidden = view.key !== viewKey
  }
  // A dropped view was unmounted while hidden: no cleanup of it runs again, what it held goes now.
  useEffect(() => {
    for (const [key, held] of resources.current) {
      if (views.current.some((view) => view.key === key)) continue
      held.hidden = false
      held.flush()
      resources.current.delete(key)
    }
  })
  useLayoutEffect(() => {
    const probe = keptViewsProbe()
    if (!probe) return
    const mounted = views.current.map((view) => view.key)
    const signature = JSON.stringify([viewKey, mounted])
    if (signature === reported.current) return
    reported.current = signature
    probe({ canvas: store.getState().gl?.domElement ?? null, shown: viewKey, mounted })
  })
  useLayoutEffect(
    () => () => {
      if (!reported.current) return
      reported.current = ''
      keptViewsProbe()?.({
        canvas: store.getState().gl?.domElement ?? null,
        shown: null,
        mounted: [],
      })
    },
    [store],
  )
  useEffect(() => {
    const all = resources.current
    return () => {
      for (const held of all.values()) {
        held.hidden = false
        held.flush()
      }
    }
  }, [])
  return views.current.map((view) => (
    <Activity key={view.key} mode={view.key === viewKey ? 'visible' : 'hidden'}>
      <KeptViewRoot resources={resources.current.get(view.key)!}>{view.content}</KeptViewRoot>
    </Activity>
  ))
}
