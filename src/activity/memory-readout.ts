/**
 * The activity indicator's memory row (development only): the JS heap (Chrome's
 * `performance.memory`; null elsewhere), what the family evaluation cache holds (bytes, entries,
 * pinned keys) and beside it (relationship results, latest results no cache holds), the GPU buffers
 * of the shared family geometries (meshes and instanced edges, RN12) and the element geometry
 * cache's entries.
 *
 * Off in production (`memoryReadoutEnabled`: `import.meta.env.DEV`, or the
 * `__auxxMemoryReadout` flag set on the page). Nothing samples until a surface subscribes; then
 * once a second (`MEMORY_SAMPLE_MS`) while one does.
 */

/** What the family evaluation cache reports (`families/cache.ts` registers it). */
export interface FamilyCacheUsage {
  bytes: number
  entries: number
  pinned: number
  /** Accepted relationship results held (`placedProfileCache`). */
  relationshipBytes: number
  /** Latest results (W3) no cache holds any more. */
  latestBytes: number
}

/** GPU buffer bytes of the shared geometry pools (`scene/family-geometry.ts`, instanced edges). */
export interface GpuGeometryUsage {
  /** Mesh geometries (positions, normals, indices), retained and idle. */
  meshBytes: number
  /** Instanced edge geometries (their segment textures), retained and idle. */
  edgeBytes: number
  /** Of both, the idle ones kept for reuse. */
  idleBytes: number
}

// The caches report themselves (activity imports nothing of the app, LMA9).
let familyUsage: () => FamilyCacheUsage = () => ({
  bytes: 0,
  entries: 0,
  pinned: 0,
  relationshipBytes: 0,
  latestBytes: 0,
})
let elementEntries: () => number = () => 0
const gpuSources = new Set<() => GpuGeometryUsage>()

/** The family evaluation cache's usage, read when the row samples. */
export function reportFamilyCacheUsage(read: () => FamilyCacheUsage): void {
  familyUsage = read
}

/** A geometry pool's GPU buffer bytes, read (and summed with the others) when the row samples. */
export function reportGpuGeometryUsage(read: () => GpuGeometryUsage): () => void {
  gpuSources.add(read)
  return () => gpuSources.delete(read)
}

/** The element geometry cache's entry count, read when the row samples. */
export function reportElementCacheEntries(read: () => number): void {
  elementEntries = read
}

export interface MemorySample {
  /** `performance.memory.usedJSHeapSize`; null where the browser does not report it. */
  heapBytes: number | null
  familyCacheBytes: number
  familyCacheEntries: number
  familyCachePinned: number
  /** Relationship results and latest results held beside the cache (`FamilyCacheUsage`). */
  familyBesideBytes: number
  /** GPU buffers of the shared geometry pools (`GpuGeometryUsage`, summed). */
  gpuBytes: number
  gpuIdleBytes: number
  elementCacheEntries: number
}

export const MEMORY_SAMPLE_MS = 1000

/** Whether the memory row shows: development builds, or the page flag. */
export function memoryReadoutEnabled(): boolean {
  return (
    !!import.meta.env?.DEV ||
    (globalThis as { __auxxMemoryReadout?: unknown }).__auxxMemoryReadout === true
  )
}

/** One sample of the heap and the caches. */
export function sampleMemory(): MemorySample {
  const memory = (globalThis.performance as { memory?: { usedJSHeapSize?: number } } | undefined)
    ?.memory
  const family = familyUsage()
  let gpuBytes = 0
  let gpuIdleBytes = 0
  for (const read of gpuSources) {
    const usage = read()
    gpuBytes += usage.meshBytes + usage.edgeBytes
    gpuIdleBytes += usage.idleBytes
  }
  return {
    heapBytes: typeof memory?.usedJSHeapSize === 'number' ? memory.usedJSHeapSize : null,
    familyCacheBytes: family.bytes,
    familyCacheEntries: family.entries,
    familyCachePinned: family.pinned,
    familyBesideBytes: family.relationshipBytes + family.latestBytes,
    gpuBytes,
    gpuIdleBytes,
    elementCacheEntries: elementEntries(),
  }
}

const megabytes = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(0)} MB`

/** The row's text (development only, not translated). */
export function memoryReadoutText(sample: MemorySample): string {
  const heap = sample.heapBytes === null ? 'n/a' : megabytes(sample.heapBytes)
  return (
    `Heap ${heap} · Families ${megabytes(sample.familyCacheBytes)} ` +
    `(${sample.familyCacheEntries}, ${sample.familyCachePinned} pinned, ` +
    `${megabytes(sample.familyBesideBytes)} beside) · ` +
    `GPU ${megabytes(sample.gpuBytes)} (${megabytes(sample.gpuIdleBytes)} idle) · ` +
    `Elements ${sample.elementCacheEntries}`
  )
}

export interface MemoryReadout {
  /** The last sample (null before the first subscriber); the same object until the next sample. */
  snapshot(): MemorySample | null
  /** Samples now and every `MEMORY_SAMPLE_MS` while at least one listener is subscribed. */
  subscribe(listener: () => void): () => void
}

export interface MemoryReadoutTimers {
  setInterval(callback: () => void, ms: number): unknown
  clearInterval(handle: unknown): void
}

const defaultTimers: MemoryReadoutTimers = {
  setInterval: (callback, ms) => setInterval(callback, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
}

/** A readout for `useSyncExternalStore`; tests pass their sampler and timers. */
export function createMemoryReadout(
  sample: () => MemorySample = sampleMemory,
  timers: MemoryReadoutTimers = defaultTimers,
): MemoryReadout {
  const listeners = new Set<() => void>()
  let last: MemorySample | null = null
  let handle: unknown
  const tick = () => {
    last = sample()
    for (const listener of [...listeners]) listener()
  }
  return {
    snapshot: () => last,
    subscribe(listener) {
      listeners.add(listener)
      if (listeners.size === 1) {
        last = sample()
        handle = timers.setInterval(tick, MEMORY_SAMPLE_MS)
      }
      return () => {
        if (!listeners.delete(listener) || listeners.size) return
        timers.clearInterval(handle)
        handle = undefined
      }
    },
  }
}

/** The page's readout (the status slot's popover shows it when `memoryReadoutEnabled()`). */
export const memoryReadout: MemoryReadout = createMemoryReadout()
