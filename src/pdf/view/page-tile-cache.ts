/**
 * The page tile cache (PDF-1 brief, P1-i; plan): page images by `TileJob.key` on the underlay
 * texture cache (`createUnderlayTextureCache`, audit: reuse), which keeps decoded images least
 * recently used first out within a capacity and disposes what it drops. Added here:
 *
 * - **clients**: each page view holds the set of jobs it wants now (`hold`), in priority order;
 *   several views (split panes on one PDF) share the cache and an image stays while any holds it;
 * - **cancellation**: an image no client wants any more stops drawing (`AbortSignal`) and is
 *   forgotten, so it is drawn again if asked for later;
 * - **concurrency**: at most `concurrency` drawings run at once over every file, the others wait,
 *   the most urgent of the latest `hold` first. With drawing workers that is the app pool's slots
 *   (`regionDrawingConcurrency`): the pool's one queue places them on its workers (page affinity,
 *   files already open), and what waits here still gathers into regions;
 * - **regions**: with `regions`, the most urgent waiting tile is drawn together with the other
 *   waiting tiles of its region (`tileRegions`: same page and level, side by side) as one drawing,
 *   cut into one image per tile. A region's drawing is cancelled when none of its tiles is wanted
 *   any more; a tile let go while its region draws is forgotten (drawn again if asked later) and
 *   its cut image disposed;
 * - **byte budget**: images differ in size (a low-resolution ARCH E page is about twice a tile),
 *   so beside the image count a budget of bytes (`budgetBytes`, `bytes`) drops images nobody
 *   holds, the one released longest ago first. Held images are kept over the budget: a view must
 *   show what it asks for. What is held is bounded by the views, not here: a page view holds the
 *   tiles covering its viewport at the wanted level (about `(w / 512 + 1) × (h / 512 + 1)` tiles of
 *   at most 1 MiB of pixels each, some 30 MiB for a 4.3 million px pane), the previous level's and
 *   a finer kept level's drawn tiles while it moves or a level is drawn, and one low-resolution
 *   image per page in view and around it (an ARCH E page about 2.1 MiB). Each split pane, board
 *   clip and live overlay adds its own. The one case that grows with the document is zoomed far
 *   out over many pages (every page in view holds its low-resolution image);
 * - **trim**: `dropTiles` drops every drawn tile nobody holds and keeps the low-resolution page
 *   images, for a hidden PDF app and a reader left unused; `drop` drops every image of some jobs (a
 *   reader that closes), held or not.
 *
 * One cache serves every file (Seam 2; `page-textures.ts`): keys carry the file, and the budget is
 * one for all of them.
 *
 * The underlay cache reads a `Blob` per id and decodes it; a drawn image is handed through it as
 * an empty token blob mapped to the image, so the cache itself is used unchanged. Rendering and
 * disposal are injected: the logic is tested without a browser.
 */
import {
  createUnderlayTextureCache,
  type UnderlayTextureState,
} from '../../scene/textures/underlay-textures'
import type { TileJob } from './tile-schedule'

export interface PageTileCacheOptions<T> {
  /** Draws a job; rejects when `signal` aborts. */
  render(job: TileJob, signal: AbortSignal): Promise<T>
  dispose(image: T): void
  /** Images kept at most when nobody holds them (`tileCapacity()`). */
  capacity: number
  /** Images drawn at once over every file; a function is read each time a drawing may start. */
  concurrency: number | (() => number)
  /**
   * Jobs started at once, outside `concurrency` (perf/sheet-parse-once: a project sheet's
   * low-resolution image, a decode of its stored picture, never waits behind tiles being drawn).
   */
  immediate?(job: TileJob): boolean
  /** Bytes the images may take together before unheld ones are dropped; none by default. */
  budgetBytes?: number
  /** Bytes of one image (needed with `budgetBytes`). */
  bytes?(image: T): number
  /** Tiles drawn together (see the module comment); each tile alone when absent. */
  regions?: PageTileRegions<T>
}

/** How waiting tiles are drawn together. */
export interface PageTileRegions<T> {
  /** Groups jobs into what is drawn at once (`tileRegions`); every job in one group. */
  split(jobs: readonly TileJob[]): readonly { jobs: readonly TileJob[] }[]
  /** Draws the jobs of one group at once: one image per job, in order; rejects when `signal` aborts. */
  render(jobs: readonly TileJob[], signal: AbortSignal): Promise<T[]>
}

/** One page view's hold on the cache. */
export interface PageTileClient {
  /** Wants exactly `jobs` now, most urgent first; releases what it held before and no longer wants. */
  hold(jobs: readonly TileJob[]): void
  /** Releases everything. */
  dispose(): void
}

export interface PageTileCache<T> {
  state(key: string): UnderlayTextureState<T>
  client(): PageTileClient
  subscribe(listener: () => void): () => void
  /** Cancels every drawing and drops every image. */
  clear(): void
  /**
   * Drops the drawn tiles nobody holds (of the jobs `match` takes, all by default), keeping the
   * low-resolution page images (`preview` jobs); returns how many were dropped.
   */
  dropTiles(match?: (job: TileJob) => boolean): number
  /**
   * Cancels the drawings and drops the images of the jobs `match` takes, held or not (their
   * reader closes); returns how many images were dropped.
   */
  drop(match: (job: TileJob) => boolean): number
}

/** A load waiting for its drawing, or drawing in `run`. */
interface Waiting<T> {
  key: string
  job: TileJob
  resolve(image: T): void
  reject(error: unknown): void
  run?: Run<T>
}

/** One drawing: the entries still wanted from it, and its cancellation. */
interface Run<T> {
  live: Set<Waiting<T>>
  controller: AbortController
}

function abortError(): Error {
  return new DOMException('The tile is no longer needed.', 'AbortError')
}

/** How many keys the cache's bookkeeping holds (tests: nothing outlives its image). */
export interface PageTileCacheBookkeeping {
  sizes: number
  releasedAt: number
  images: number
  drawnTiles: number
}

const bookkeeping = new WeakMap<PageTileCache<unknown>, () => PageTileCacheBookkeeping>()

/** The sizes of `cache`'s internal maps (tests). */
export function pageTileCacheBookkeeping<T>(cache: PageTileCache<T>): PageTileCacheBookkeeping {
  const read = bookkeeping.get(cache as PageTileCache<unknown>)
  return read ? read() : { sizes: 0, releasedAt: 0, images: 0, drawnTiles: 0 }
}

export function createPageTileCache<T>(options: PageTileCacheOptions<T>): PageTileCache<T> {
  const jobs = new Map<string, TileJob>()
  /** Holds per key over every client. */
  const holds = new Map<string, number>()
  /** Lower = more urgent; set by the latest `hold` that names the key (newer holds first). */
  const priority = new Map<string, number>()
  let holdCount = 0
  const controllers = new Map<string, AbortController>()
  const images = new WeakMap<Blob, T>()
  const waiting: Waiting<T>[] = []
  /** Drawings running. */
  let running = 0
  const concurrency = () =>
    Math.max(
      1,
      typeof options.concurrency === 'function' ? options.concurrency() : options.concurrency,
    )
  /** The job of each image drawn, by key (for `dropTiles` and `drop`). */
  const drawnJobs = new Map<string, TileJob>()
  /** Bytes of each drawn image the cache may hold, by key. */
  const sizes = new Map<string, number>()
  /** The drawn tiles (not page images) by key, for `dropTiles`. */
  const drawnTiles = new Set<string>()
  const keyOf = new Map<T, string>()
  /** When each key's last hold was released (larger = later); only keys with a drawn image. */
  const releasedAt = new Map<string, number>()
  let releaseClock = 0
  /** Drops unheld images, released longest ago first, while the images exceed the budget. */
  const trim = () => {
    const budget = options.budgetBytes
    if (budget === undefined) return
    let total = 0
    for (const size of sizes.values()) total += size
    if (total <= budget) return
    const unheld = [...sizes.keys()]
      .filter((key) => !holds.get(key))
      .sort((a, b) => (releasedAt.get(a) ?? 0) - (releasedAt.get(b) ?? 0))
    for (const key of unheld) {
      if (total <= budget) break
      total -= sizes.get(key) ?? 0
      sizes.delete(key)
      releasedAt.delete(key)
      cache.invalidate(key)
    }
  }
  const dispose = (image: T) => {
    const key = keyOf.get(image)
    keyOf.delete(image)
    if (key !== undefined) {
      sizes.delete(key)
      drawnTiles.delete(key)
      drawnJobs.delete(key)
      // Dropped by the capacity (or replaced): its release time no longer orders anything.
      releasedAt.delete(key)
    }
    options.dispose(image)
  }

  /**
   * The most urgent waiting entry with the waiting tiles of its region (the same file, page and
   * level); null when the drawings at once are running.
   */
  const nextGroup = (): Waiting<T>[] | null => {
    const now = options.immediate && waiting.find((entry) => options.immediate!(entry.job))
    if (now) return [now]
    if (running >= concurrency() || waiting.length === 0) return null
    let best = 0
    for (let i = 1; i < waiting.length; i++)
      if ((priority.get(waiting[i].key) ?? 0) < (priority.get(waiting[best].key) ?? 0)) best = i
    const first = waiting[best]
    if (!options.regions || first.job.kind !== 'tile') return [first]
    const tiles = waiting.filter((entry) => entry.job.kind === 'tile')
    const byKey = new Map(tiles.map((entry) => [entry.key, entry]))
    const region = options.regions
      .split(tiles.map((entry) => entry.job))
      .find((group) => group.jobs.some((job) => job.key === first.key))
    const group = region?.jobs.flatMap((job) => byKey.get(job.key) ?? []) ?? []
    return group.includes(first) ? group : [first]
  }
  const start = (group: Waiting<T>[]) => {
    for (const entry of group) waiting.splice(waiting.indexOf(entry), 1)
    // An immediate job takes no place of the drawings at once.
    const counted = !(group.length === 1 && options.immediate?.(group[0].job))
    if (counted) running += 1
    const run: Run<T> = { live: new Set(group), controller: new AbortController() }
    for (const entry of group) entry.run = run
    const { signal } = run.controller
    const drawn =
      group.length === 1 || !options.regions
        ? options.render(group[0].job, signal).then((image) => [image])
        : options.regions.render(
            group.map((entry) => entry.job),
            signal,
          )
    drawn
      .then(
        (list) =>
          group.forEach((entry, index) => {
            const image = list[index]
            if (!run.live.has(entry)) {
              // Let go while its region drew: already rejected.
              if (image !== undefined) options.dispose(image)
            } else if (image === undefined) entry.reject(new Error('No image drawn.'))
            else entry.resolve(image)
          }),
        (error: unknown) => {
          for (const entry of run.live) entry.reject(signal.aborted ? abortError() : error)
        },
      )
      .finally(() => {
        if (counted) running -= 1
        dispatch()
      })
  }
  const dispatch = () => {
    while (waiting.length > 0) {
      const group = nextGroup()
      if (!group) return
      start(group)
    }
  }
  // Drawings start after the loads queued with them (one `hold`) have joined the queue, so a
  // region gathers its tiles.
  let dispatchQueued = false
  const queueDispatch = () => {
    if (dispatchQueued) return
    dispatchQueued = true
    queueMicrotask(() => {
      dispatchQueued = false
      dispatch()
    })
  }
  /** Draws `job` when its turn comes; rejects with an `AbortError` once `signal` aborts. */
  const draw = (key: string, job: TileJob, signal: AbortSignal) =>
    new Promise<T>((resolve, reject) => {
      const entry: Waiting<T> = { key, job, resolve, reject }
      waiting.push(entry)
      signal.addEventListener(
        'abort',
        () => {
          const at = waiting.indexOf(entry)
          if (at >= 0) waiting.splice(at, 1)
          const { run } = entry
          if (run?.live.delete(entry) && run.live.size === 0) run.controller.abort()
          reject(abortError())
        },
        { once: true },
      )
      queueDispatch()
    })

  const cache = createUnderlayTextureCache<T>({
    capacity: options.capacity,
    async load(key) {
      const job = jobs.get(key)
      if (!job || !holds.get(key)) throw abortError()
      const controller = new AbortController()
      controllers.set(key, controller)
      try {
        const image = await draw(key, job, controller.signal)
        if (controller.signal.aborted) {
          options.dispose(image)
          throw abortError()
        }
        const token = new Blob()
        images.set(token, image)
        keyOf.set(image, key)
        drawnJobs.set(key, job)
        if (job.kind === 'tile') drawnTiles.add(key)
        if (options.budgetBytes !== undefined && options.bytes) {
          sizes.set(key, options.bytes(image))
          trim()
        }
        return token
      } finally {
        if (controllers.get(key) === controller) controllers.delete(key)
      }
    },
    async decode(token) {
      const image = images.get(token)
      if (image === undefined) throw abortError()
      images.delete(token)
      return image
    },
    dispose,
  })

  /** Releases one hold of `key`; the last one cancels a drawing in flight. */
  const releaseKey = (key: string, release: () => void) => {
    const count = (holds.get(key) ?? 1) - 1
    if (count > 0) holds.set(key, count)
    else {
      holds.delete(key)
      // Only a drawn image is ordered by its release (`trim`); a key never drawn is not kept.
      if (sizes.has(key)) releasedAt.set(key, ++releaseClock)
      else releasedAt.delete(key)
    }
    release()
    if (count > 0) return
    if (cache.state(key).status === 'loading') {
      controllers.get(key)?.abort()
      controllers.delete(key)
      // Forget it, so a later hold draws it again instead of reading the cancelled result.
      cache.invalidate(key)
    }
    jobs.delete(key)
    priority.delete(key)
  }

  const result: PageTileCache<T> = {
    state: (key) => cache.state(key),
    subscribe: (listener) => cache.subscribe(listener),
    client() {
      const held = new Map<string, () => void>()
      return {
        hold(wanted) {
          const keys = new Set(wanted.map((job) => job.key))
          for (const [key, release] of [...held])
            if (!keys.has(key)) {
              held.delete(key)
              releaseKey(key, release)
            }
          holdCount += 1
          wanted.forEach((job, index) => {
            priority.set(job.key, index - holdCount * 1e6)
            if (held.has(job.key)) return
            jobs.set(job.key, job)
            holds.set(job.key, (holds.get(job.key) ?? 0) + 1)
            // Held images are drawn even over the capacity: a view must show what it asks for.
            held.set(job.key, cache.retain(job.key, true))
          })
          queueDispatch()
        },
        dispose() {
          for (const [key, release] of held) releaseKey(key, release)
          held.clear()
        },
      }
    },
    clear() {
      for (const controller of controllers.values()) controller.abort()
      controllers.clear()
      cache.clear()
      sizes.clear()
      keyOf.clear()
      releasedAt.clear()
      drawnTiles.clear()
      drawnJobs.clear()
    },
    dropTiles(match) {
      let dropped = 0
      for (const key of [...drawnTiles]) {
        if (holds.get(key)) continue
        const job = drawnJobs.get(key)
        if (match && (!job || !match(job))) continue
        drawnTiles.delete(key)
        sizes.delete(key)
        releasedAt.delete(key)
        cache.invalidate(key)
        dropped += 1
      }
      return dropped
    },
    drop(match) {
      for (const [key, job] of [...jobs])
        if (match(job) && cache.state(key).status === 'loading') {
          controllers.get(key)?.abort()
          controllers.delete(key)
          // Forgotten, so the cancelled drawing is not read as a missing image.
          cache.invalidate(key)
        }
      let dropped = 0
      for (const [key, job] of [...drawnJobs]) {
        if (!match(job)) continue
        drawnJobs.delete(key)
        drawnTiles.delete(key)
        sizes.delete(key)
        releasedAt.delete(key)
        cache.invalidate(key)
        dropped += 1
      }
      return dropped
    },
  }
  bookkeeping.set(result as PageTileCache<unknown>, () => ({
    sizes: sizes.size,
    releasedAt: releasedAt.size,
    images: keyOf.size,
    drawnTiles: drawnTiles.size,
  }))
  return result
}
