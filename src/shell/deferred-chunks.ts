/**
 * Parts of an app loaded apart from it: a part is fetched the first time it is used, or quietly
 * once the app has shown, so its first use rarely waits and an open app keeps working offline.
 *
 * `deferredChunk(() => import('./part'))` returns the part's loader: one import however often it is
 * called, forgotten when it fails so the next use tries again. Components use `deferredComponent`
 * (`./ui/deferred-component.tsx`). `loadDeferredChunks` fetches what is registered by then, one per
 * background task; `?no-prefetch` on the page's first address turns that off, as it does the other
 * apps' prefetch (`app-prefetch.ts`), and so does the browser's data saver.
 */
import { type MainThreadScheduler, scheduleTask } from '../platform/main-thread-scheduler'

const registered = new Set<() => Promise<unknown>>()

const switchedOff = (): boolean => {
  if (typeof location !== 'undefined' && new URLSearchParams(location.search).has('no-prefetch'))
    return true
  const connection = (globalThis.navigator as { connection?: { saveData?: boolean } } | undefined)
    ?.connection
  return connection?.saveData === true
}
/** Read once, when the app loads: a redirect of the first route drops the query. */
const off = switchedOff()

/** The loader of a part (module comment), registered for the background fetch. */
export function deferredChunk<T>(load: () => Promise<T>): () => Promise<T> {
  let loading: Promise<T> | undefined
  const loader = () =>
    (loading ??= load().catch((error: unknown) => {
      loading = undefined
      throw error
    }))
  registered.add(loader)
  return loader
}

/** How long after an app has shown its deferred parts are fetched: its document opens first. */
export const DEFERRED_CHUNKS_AFTER_MS = 4000

/**
 * Fetches every registered part not loaded yet, one after another in the background lane, once
 * `DEFERRED_CHUNKS_AFTER_MS` has passed. A part that fails is left for its first use. Returns the
 * cancel. Called by an app when it has shown.
 */
export function loadDeferredChunks(
  scheduler: Pick<MainThreadScheduler, 'scheduleTask'> = { scheduleTask },
): () => void {
  if (off) return () => {}
  const controller = new AbortController()
  const { signal } = controller
  const run = async () => {
    for (const loader of [...registered]) {
      if (signal.aborted) return
      try {
        await scheduler.scheduleTask(loader, { priority: 'background', signal })
      } catch {
        // Offline or a new deployment: its first use loads and reports it.
      }
    }
  }
  const timer = setTimeout(() => void run(), DEFERRED_CHUNKS_AFTER_MS)
  return () => {
    clearTimeout(timer)
    controller.abort()
  }
}
