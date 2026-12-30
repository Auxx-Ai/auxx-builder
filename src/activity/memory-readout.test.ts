import { describe, expect, it } from 'vitest'
import {
  createMemoryReadout,
  MEMORY_SAMPLE_MS,
  reportFamilyCacheUsage,
  reportGpuGeometryUsage,
  sampleMemory,
  type MemorySample,
} from './memory-readout'

const sample = (heapBytes: number): MemorySample => ({
  heapBytes,
  familyCacheBytes: 0,
  familyCacheEntries: 0,
  familyCachePinned: 0,
  familyBesideBytes: 0,
  gpuBytes: 0,
  gpuIdleBytes: 0,
  elementCacheEntries: 0,
})

/** Interval timers the test runs by hand. */
function manualTimers() {
  const running = new Map<number, { callback: () => void; ms: number }>()
  let next = 0
  return {
    running,
    timers: {
      setInterval: (callback: () => void, ms: number) => {
        running.set(++next, { callback, ms })
        return next
      },
      clearInterval: (handle: unknown) => void running.delete(handle as number),
    },
    tick: () => [...running.values()].forEach(({ callback }) => callback()),
  }
}

describe('createMemoryReadout', () => {
  it('samples only while subscribed, once per interval', () => {
    let heap = 0
    const { running, timers, tick } = manualTimers()
    const readout = createMemoryReadout(() => sample(++heap), timers)
    expect(readout.snapshot()).toBeNull()
    expect(heap).toBe(0)
    let told = 0
    const stop = readout.subscribe(() => told++)
    expect(readout.snapshot()?.heapBytes).toBe(1)
    expect([...running.values()].map(({ ms }) => ms)).toEqual([MEMORY_SAMPLE_MS])
    tick()
    expect(readout.snapshot()?.heapBytes).toBe(2)
    expect(told).toBe(1)
    stop()
    expect(running.size).toBe(0)
    tick()
    expect(heap).toBe(2)
  })
})

describe('sampleMemory (RN12)', () => {
  it('adds up the GPU bytes every geometry pool reports, and what the family caches hold beside', () => {
    const stops = [
      reportGpuGeometryUsage(() => ({ meshBytes: 100, edgeBytes: 0, idleBytes: 40 })),
      reportGpuGeometryUsage(() => ({ meshBytes: 0, edgeBytes: 20, idleBytes: 5 })),
    ]
    reportFamilyCacheUsage(() => ({
      bytes: 1,
      entries: 1,
      pinned: 0,
      relationshipBytes: 7,
      latestBytes: 3,
    }))
    try {
      const taken = sampleMemory()
      expect(taken.gpuBytes - 120).toBeGreaterThanOrEqual(0)
      expect(taken.gpuIdleBytes - 45).toBeGreaterThanOrEqual(0)
      expect(taken.familyBesideBytes).toBe(10)
      stops.forEach((stop) => stop())
      const after = sampleMemory()
      expect(taken.gpuBytes - after.gpuBytes).toBe(120)
    } finally {
      stops.forEach((stop) => stop())
    }
  })
})
