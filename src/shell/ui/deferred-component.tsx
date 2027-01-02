/**
 * A component whose code is a chunk of its own (`../deferred-chunks.ts`): nothing (or `fallback`)
 * until the code is there, then the component. Once loaded it renders at once, with no Suspense
 * boundary, so a dialog opened again never flashes. A failed load says so and calls `onFailed`, so a
 * dialog can close and be opened again to retry.
 */
import { type ComponentType, type ReactNode, useEffect, useReducer, useRef } from 'react'
import { toast } from '../../ui/components/sonner'
import { deferredChunk } from '../deferred-chunks'

/** Chrome never fetches a failed part again within the page, so a retry there needs a reload. */
export const DEFERRED_LOAD_FAILED =
  'This part of Auxx could not be loaded. Check your connection, then reload the page.'

/** Says so, with the reload at hand. */
export function tellDeferredLoadFailed(): void {
  toast.error(DEFERRED_LOAD_FAILED, {
    id: 'deferred-load-failed',
    action: { label: 'Reload', onClick: () => window.location.reload() },
  })
}

export function deferredComponent<Props extends object>(
  load: () => Promise<ComponentType<Props>>,
  options: {
    /** Shown while the code loads; default nothing. */
    fallback?: (props: Props) => ReactNode
    /** After a failed load (a dialog's `onClose`). */
    onFailed?: (props: Props) => void
  } = {},
): ComponentType<Props> & { load: () => Promise<ComponentType<Props>> } {
  let Loaded: ComponentType<Props> | undefined
  const loader = deferredChunk(async () => (Loaded = await load()))
  function Deferred(props: Props) {
    const [, loaded] = useReducer((count: number) => count + 1, 0)
    const latest = useRef(props)
    latest.current = props
    useEffect(() => {
      if (Loaded) return
      let live = true
      loader().then(
        () => live && loaded(),
        () => {
          if (!live) return
          tellDeferredLoadFailed()
          options.onFailed?.(latest.current)
        },
      )
      return () => {
        live = false
      }
    }, [])
    return Loaded ? <Loaded {...props} /> : (options.fallback?.(props) ?? null)
  }
  /** Loads the code ahead of showing it (a test, a pointed-at button). */
  return Object.assign(Deferred, { load: loader })
}
