/**
 * The apps' chunks imported ahead of time. The router registers each app's entry
 * (`registerAppEntries`, `src/app/app-routes.tsx`) only where the target has the other apps
 * (`capabilities.pdfApp`), so the Shopify embed, which has no router, never prefetches. Then:
 *
 * - after the first app has shown, the other apps' entries are imported, one per task in the
 *   main-thread scheduler's `background` lane (`scheduleAppPrefetch`);
 * - pointing at a library row or a Set member imports the entry of the app that opens it
 *   (`prefetchApp`, `prefetchDocumentApp`).
 *
 * An import only loads and evaluates the chunk; nothing mounts. A failed import is forgotten, so
 * the next attempt (or the route itself) tries again. `?no-prefetch` on the page's first address
 * turns it off for the page (the specs of what a route loads on its own, as `?kernel-delay`).
 */
import { type MainThreadScheduler, scheduleTask } from '../platform/main-thread-scheduler'

/** The three apps by their routes: the builder, the PDF app and the Estimator. */
export type PrefetchAppKind = 'design' | 'pdf' | 'estimator'

/** When the other apps' chunks are imported after the first app has shown. */
export const APP_PREFETCH = Object.freeze({
  /** Waited after the first app has mounted, so its own document opens first. */
  afterShownMs: 2000,
})

/** Read once, when the entry loads: a redirect of the first route drops the query. */
const switchedOff =
  typeof location !== 'undefined' && new URLSearchParams(location.search).has('no-prefetch')

type Entry = () => Promise<unknown>
const entries = new Map<PrefetchAppKind, Entry>()
const started = new Map<PrefetchAppKind, Promise<unknown>>()
let scheduled = false

/**
 * The apps' entries (the same `import()`s the routes load lazily). Returns the unregister. Nothing
 * prefetches before this.
 */
export function registerAppEntries(next: Partial<Record<PrefetchAppKind, Entry>>): () => void {
  for (const [kind, entry] of Object.entries(next) as [PrefetchAppKind, Entry][])
    entries.set(kind, entry)
  return () => {
    for (const [kind, entry] of Object.entries(next) as [PrefetchAppKind, Entry][])
      if (entries.get(kind) === entry) entries.delete(kind)
  }
}

/** Imports the entry of app `kind` once (none registered: nothing). */
export function prefetchApp(kind: PrefetchAppKind): void {
  const entry = entries.get(kind)
  if (switchedOff || !entry || started.has(kind)) return
  const loading = entry().catch(() => {
    // Offline or a new deployment: the route loads (and reports) it when it is opened.
    started.delete(kind)
  })
  started.set(kind, loading)
}

/** The app a library document of `kind` opens in, or null (a template opens in no app). */
export function appOfDocumentKind(kind: string): PrefetchAppKind | null {
  if (kind === 'design') return 'design'
  if (kind === 'pdf' || kind === 'project' || kind === 'board') return 'pdf'
  if (kind === 'estimate' || kind === 'cost-book' || kind === 'guide') return 'estimator'
  return null
}

/** Imports the entry of the app a library document of `kind` opens in (a row pointed at). */
export function prefetchDocumentApp(kind: string): void {
  const app = appOfDocumentKind(kind)
  if (app) prefetchApp(app)
}

/** What the prefetch reads of the main-thread scheduler (a test injects its own). */
export type PrefetchScheduler = Pick<MainThreadScheduler, 'scheduleTask'>

const mainThread: PrefetchScheduler = { scheduleTask }

/** `run` in `scheduler`'s `background` lane (no forced timeout); returns the cancel. */
function inBackground(run: () => void, scheduler: PrefetchScheduler): () => void {
  const controller = new AbortController()
  scheduler
    .scheduleTask(run, { priority: 'background', signal: controller.signal })
    .catch((error: unknown) => {
      if (!controller.signal.aborted) throw error
    })
  return () => controller.abort()
}

/**
 * Called when app `shown` has mounted (null: the home screen, which is no app's): once per page,
 * `APP_PREFETCH.afterShownMs` later, imports the other registered apps' entries, `first` before the
 * rest, one per background task, the next once the last has loaded (each tried once). Returns a
 * cancel for
 * the pending steps; after a cancel the next call schedules again (an app that unmounts at once,
 * React's double effects in development).
 */
export function scheduleAppPrefetch(
  shown: PrefetchAppKind | null,
  /** The app imported before the others (the home screen's Resume document's, H9). */
  first?: PrefetchAppKind | null,
  /** The scheduler whose `background` lane runs the imports (tests). */
  scheduler: PrefetchScheduler = mainThread,
): () => void {
  if (switchedOff || scheduled) return () => {}
  scheduled = true
  const tried = new Set<PrefetchAppKind>(shown ? [shown] : [])
  let cancelTask: (() => void) | null = null
  let cancelled = false
  const next = () => {
    if (cancelled) return
    const order = first
      ? [first, ...[...entries.keys()].filter((kind) => kind !== first)]
      : [...entries.keys()]
    const kind = order.find(
      (other) => entries.has(other) && !tried.has(other) && !started.has(other),
    )
    if (!kind) return
    cancelTask = inBackground(() => {
      cancelTask = null
      if (cancelled) return
      tried.add(kind)
      prefetchApp(kind)
      void (started.get(kind) ?? Promise.resolve()).finally(next)
    }, scheduler)
  }
  const timer = setTimeout(next, APP_PREFETCH.afterShownMs)
  return () => {
    if (cancelled) return
    cancelled = true
    scheduled = false
    clearTimeout(timer)
    cancelTask?.()
  }
}

/** Tests: forgets the entries, the imports and the schedule. */
export function resetAppPrefetchForTests(): void {
  entries.clear()
  started.clear()
  scheduled = false
}
