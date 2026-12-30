import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest'
import { SNAP_TRACKING } from '../../config/editor-policy'
import {
  type AcquireCandidate,
  type AcquisitionState,
  acquireCandidate,
  acquisitionDueInMs,
  clearAcquisition,
  EMPTY_ACQUISITION,
  stepAcquisition,
  type AcquiredPoint,
} from './acquisition'
import type { CorePointInference } from './inference'
import { type AcquirableInference, createAcquisitionTracker } from './acquisition-tracker'

const dwell: number = SNAP_TRACKING.acquireDwellMs
const releaseDwell: number = SNAP_TRACKING.releaseDwellMs
const at = (key: string, x = 0, y = 0): AcquireCandidate => ({ key, point: { x, y } })
/** Holds `hovered` from `fromMs` for `forMs`, stepping at the start and the end. */
const hold = (state: AcquisitionState, hovered: AcquireCandidate, fromMs: number, forMs = dwell) =>
  stepAcquisition(stepAcquisition(state, hovered, fromMs), hovered, fromMs + forMs)
const keys = (state: AcquisitionState) => state.acquired.map((point) => point.key)

describe('acquisition dwell', () => {
  it('acquires a point held for the dwell, not one held shorter', () => {
    const p = at('p', 10, 20)
    const short = hold(EMPTY_ACQUISITION, p, 0, dwell - 1)
    expect(short.acquired).toEqual([])
    expect(short.pending).toMatchObject({ key: 'p', sinceMs: 0 })
    const long = hold(EMPTY_ACQUISITION, p, 0)
    expect(long.acquired).toEqual([{ key: 'p', point: { x: 10, y: 20 }, order: 0 }])
    expect(long.pending).toBeNull()
  })

  it('resets the dwell when the cursor leaves the point', () => {
    let state = stepAcquisition(EMPTY_ACQUISITION, at('p'), 0)
    state = stepAcquisition(state, null, 200)
    expect(state.pending).toBeNull()
    state = stepAcquisition(state, at('p'), 250)
    state = stepAcquisition(state, at('p'), 250 + dwell - 1)
    expect(state.acquired).toEqual([])
    // Another point also restarts it.
    state = stepAcquisition(state, at('q'), 600)
    state = stepAcquisition(state, at('p'), 700)
    expect(state.pending).toMatchObject({ key: 'p', sinceMs: 700 })
  })

  it('releases an acquired point on a second dwell', () => {
    const acquired = hold(EMPTY_ACQUISITION, at('p'), 0)
    const away = stepAcquisition(acquired, null, dwell + 100)
    const short = hold(away, at('p'), dwell + 200, releaseDwell - 1)
    expect(keys(short)).toEqual(['p'])
    const released = hold(away, at('p'), dwell + 200, releaseDwell)
    expect(released.acquired).toEqual([])
    expect(released.pending).toBeNull()
  })

  it('toggles once per stay', () => {
    let state = hold(EMPTY_ACQUISITION, at('p'), 0)
    const once = state
    for (const ms of [dwell + 1, 2 * dwell, 5 * dwell]) state = stepAcquisition(state, at('p'), ms)
    expect(state).toBe(once)
    expect(keys(state)).toEqual(['p'])
    expect(acquisitionDueInMs(state, 5 * dwell)).toBeNull()
  })

  it('drops the oldest point when one more than the limit is acquired', () => {
    const total = SNAP_TRACKING.maxAcquired + 1
    const allKeys = Array.from({ length: total }, (_, index) => `p${index}`)
    let state = EMPTY_ACQUISITION
    for (const [index, key] of allKeys.entries())
      state = hold(state, at(key, index), index * dwell * 2)
    expect(keys(state)).toEqual(allKeys.slice(1))
    expect(state.acquired.map((point) => point.order)).toEqual(
      Array.from({ length: SNAP_TRACKING.maxAcquired }, (_, index) => index + 1),
    )
  })

  it('stores a copy of the point', () => {
    const p = at('p', 1, 2)
    const state = hold(EMPTY_ACQUISITION, p, 0)
    p.point.x = 99
    expect(state.acquired[0].point).toEqual({ x: 1, y: 2 })
  })

  it('reports the time left on the pending dwell', () => {
    expect(acquisitionDueInMs(EMPTY_ACQUISITION, 0)).toBeNull()
    const state = stepAcquisition(EMPTY_ACQUISITION, at('p'), 100)
    expect(acquisitionDueInMs(state, 100)).toBe(dwell)
    expect(acquisitionDueInMs(state, 250)).toBe(dwell - 150)
    expect(acquisitionDueInMs(state, 100 + dwell + 50)).toBe(0)
    expect(acquisitionDueInMs(state, 100, { acquireDwellMs: dwell + 100 })).toBe(dwell + 100)
    const held = stepAcquisition(hold(EMPTY_ACQUISITION, at('p'), 0), null, dwell + 10)
    const releasing = stepAcquisition(held, at('p'), dwell + 20)
    expect(acquisitionDueInMs(releasing, dwell + 20)).toBe(releaseDwell)
  })

  it('clears everything', () => {
    expect(clearAcquisition()).toEqual(EMPTY_ACQUISITION)
  })
})

describe('acquire candidate', () => {
  const inference = (
    glyph: CorePointInference['glyph'],
    targetKey: string | null = 'k',
  ): CorePointInference => ({
    point: { x: 5, y: 6 },
    connection: true,
    guides: [],
    targetKey,
    provenance: 'endpoint',
    glyph,
  })

  it('takes points with a fixed glyph', () => {
    for (const glyph of ['endpoint', 'midpoint', 'center', 'quadrant', 'intersection'] as const)
      expect(acquireCandidate(inference(glyph))).toEqual({ key: 'k', point: { x: 5, y: 6 } })
  })

  it('takes no point that moves with the cursor, no construction snap and no tracking crossing', () => {
    for (const glyph of ['nearest', 'tangent', 'perpendicular', null] as const)
      expect(acquireCandidate(inference(glyph))).toBeNull()
    expect(acquireCandidate(inference('endpoint', null))).toBeNull()
    expect(acquireCandidate(inference('intersection', 'acquired-x:a|b'))).toBeNull()
  })
})

describe('extension storage', () => {
  const line = {
    points: [],
    segments: [{ key: 'e', sourceId: 'e', start: { x: 0, y: 0 }, end: { x: 0, y: 1000 } }],
  }
  const end: CorePointInference = {
    point: { x: 0, y: 1000 },
    connection: true,
    guides: [],
    targetKey: 'p',
    provenance: 'endpoint',
    glyph: 'endpoint',
  }

  it('carries a segment end extension from the candidate to the acquired point', () => {
    const hovered = acquireCandidate(end, line)
    expect(hovered).toEqual({
      key: 'p',
      point: { x: 0, y: 1000 },
      extension: { direction: { x: 0, y: 1 } },
    })
    if (!hovered) return
    const state = hold(EMPTY_ACQUISITION, hovered, 0)
    expect(state.acquired).toEqual([
      { key: 'p', point: { x: 0, y: 1000 }, order: 0, extension: { direction: { x: 0, y: 1 } } },
    ])
  })

  it('stores no extension for a midpoint or without targets', () => {
    expect(acquireCandidate({ ...end, glyph: 'midpoint' }, line)?.extension).toBeUndefined()
    expect(acquireCandidate(end)?.extension).toBeUndefined()
  })

  it('holds an acquired point for the release dwell and stays clear of the others', () => {
    const limits = { acquireDwellMs: 500, releaseDwellMs: 150, maxAcquired: 3, minSpacingMm: 2 }
    const a = { key: 'a', point: { x: 0, y: 0 } }
    const near = { key: 'near', point: { x: 1, y: 0 } }
    const far = { key: 'far', point: { x: 3, y: 0 } }
    let state = stepAcquisition(EMPTY_ACQUISITION, a, 0, limits)
    expect(acquisitionDueInMs(state, 0, limits)).toBe(500)
    state = stepAcquisition(state, a, 500, limits)
    expect(state.acquired.map((point) => point.key)).toEqual(['a'])
    // Too close: no dwell starts, however long the cursor stays.
    state = stepAcquisition(state, near, 600, limits)
    expect(state.pending).toBeNull()
    state = stepAcquisition(state, near, 2000, limits)
    expect(state.acquired.map((point) => point.key)).toEqual(['a'])
    // Clear of it: the usual dwell.
    state = stepAcquisition(state, far, 3000, limits)
    expect(acquisitionDueInMs(state, 3000, limits)).toBe(500)
    state = stepAcquisition(state, far, 3500, limits)
    expect(state.acquired.map((point) => point.key)).toEqual(['a', 'far'])
    // Back on a cross: the shorter dwell releases it.
    state = stepAcquisition(state, a, 4000, limits)
    expect(acquisitionDueInMs(state, 4000, limits)).toBe(150)
    state = stepAcquisition(state, a, 4150, limits)
    expect(state.acquired.map((point) => point.key)).toEqual(['far'])
  })
})

describe('tracker', () => {
  // The tracker's behaviour is covered where the builder's hook uses it
  // (`src/app/use-snap-acquisition.test.ts`); this checks it from its own module, which the PDF app
  // imports.
  const endpoint: AcquirableInference = {
    point: { x: 10, y: 20 },
    glyph: 'endpoint',
    targetKey: 'markup:a:v0',
  }

  describe('acquisition tracker (src/editor/snap)', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(0)
    })
    afterEach(() => vi.useRealTimers())

    it('acquires a rested point after the dwell, and releases on Escape', () => {
      const changes: (readonly AcquiredPoint[])[] = []
      const tracker = createAcquisitionTracker(
        (acquired) => changes.push(acquired),
        () => Date.now(),
      )
      tracker.observe(endpoint)
      vi.advanceTimersByTime(SNAP_TRACKING.acquireDwellMs - 1)
      expect(changes).toHaveLength(0)
      vi.advanceTimersByTime(1)
      expect(changes).toHaveLength(1)
      expect(tracker.state.acquired.map((point) => point.key)).toEqual(['markup:a:v0'])
      expect(tracker.state.acquired[0].point).toEqual({ x: 10, y: 20 })
      // A construction snap (no glyph) is never acquired.
      tracker.observe({ point: { x: 50, y: 20 }, glyph: null, targetKey: 'align:x' })
      vi.advanceTimersByTime(SNAP_TRACKING.acquireDwellMs * 2)
      expect(tracker.state.acquired).toHaveLength(1)
      tracker.release()
      expect(tracker.state.acquired).toHaveLength(0)
      tracker.dispose()
    })

    describe('with a real stop and spacing (default SNAP_TRACKING)', () => {
      const tracked = () =>
        createAcquisitionTracker(
          () => {},
          () => Date.now(),
        )

      it('restarts the dwell when the pointer travels, not when it stays within the stop', () => {
        const tracker = tracked()
        tracker.pointer({ x: 0, y: 0 }, 1)
        tracker.observe(endpoint)
        vi.advanceTimersByTime(SNAP_TRACKING.acquireDwellMs - 100)
        // Within the stop: the dwell runs on.
        tracker.pointer({ x: SNAP_TRACKING.stillPx / 2, y: SNAP_TRACKING.stillPx / 2 }, 1)
        tracker.observe(endpoint)
        vi.advanceTimersByTime(99)
        // Still snapped to the same point, but moving past it: the dwell starts again.
        tracker.pointer({ x: SNAP_TRACKING.stillPx + 3, y: 0 }, 1)
        tracker.observe(endpoint)
        vi.advanceTimersByTime(SNAP_TRACKING.acquireDwellMs - 1)
        expect(tracker.state.acquired).toHaveLength(0)
        vi.advanceTimersByTime(1)
        expect(tracker.state.acquired).toHaveLength(1)
      })

      it('releases a held point after the shorter stop', () => {
        const tracker = tracked()
        tracker.pointer({ x: 0, y: 0 }, 1)
        tracker.observe(endpoint)
        vi.advanceTimersByTime(SNAP_TRACKING.acquireDwellMs)
        tracker.observe(null)
        tracker.observe(endpoint)
        vi.advanceTimersByTime(SNAP_TRACKING.releaseDwellMs - 1)
        expect(tracker.state.acquired).toHaveLength(1)
        vi.advanceTimersByTime(1)
        expect(tracker.state.acquired).toHaveLength(0)
      })

      it('measures the spacing on screen: a neighbour is refused zoomed out, taken zoomed in', () => {
        const near: AcquirableInference = {
          ...endpoint,
          point: { x: endpoint.point.x + SNAP_TRACKING.minSpacingPx / 2, y: endpoint.point.y },
          targetKey: 'near',
        }
        const tracker = tracked()
        tracker.pointer({ x: 0, y: 0 }, 1)
        tracker.observe(endpoint)
        vi.advanceTimersByTime(SNAP_TRACKING.acquireDwellMs)
        // Closer than minSpacingPx at 1 mm per pixel.
        tracker.observe(near)
        vi.advanceTimersByTime(SNAP_TRACKING.acquireDwellMs * 2)
        expect(tracker.state.acquired.map((point) => point.key)).toEqual([endpoint.targetKey])
        // At 0.1 mm per pixel, the same gap is well past minSpacingPx.
        tracker.pointer({ x: 1, y: 0 }, 0.1)
        tracker.observe(near)
        vi.advanceTimersByTime(SNAP_TRACKING.acquireDwellMs)
        expect(tracker.state.acquired.map((point) => point.key)).toEqual([
          endpoint.targetKey,
          'near',
        ])
      })

      it('Escape and a placed point drop the crosses and leave the point under the cursor alone', () => {
        const tracker = tracked()
        tracker.pointer({ x: 0, y: 0 }, 1)
        tracker.observe(endpoint)
        vi.advanceTimersByTime(SNAP_TRACKING.acquireDwellMs)
        tracker.release()
        expect(tracker.state.acquired).toHaveLength(0)
        // The tool's preview right after a click may report no point at first.
        tracker.observe(null)
        tracker.observe(endpoint)
        vi.advanceTimersByTime(SNAP_TRACKING.acquireDwellMs * 4)
        expect(tracker.state.acquired).toHaveLength(0)
        // Nudging off the stop while still snapped to it: settled until the cursor leaves it.
        tracker.pointer({ x: SNAP_TRACKING.stillPx + 3, y: 0 }, 1)
        tracker.observe(endpoint)
        vi.advanceTimersByTime(SNAP_TRACKING.acquireDwellMs * 4)
        expect(tracker.state.acquired).toHaveLength(0)
        tracker.observe(null)
        tracker.observe(endpoint)
        vi.advanceTimersByTime(SNAP_TRACKING.acquireDwellMs)
        expect(tracker.state.acquired).toHaveLength(1)
      })

      it('moving the pointer past stillPx after release lets the next point acquire without an intermediate observe', () => {
        const other = {
          point: { x: 100, y: 0 },
          glyph: 'endpoint' as const,
          targetKey: 'point:other',
        }
        const tracker = createAcquisitionTracker(
          () => {},
          () => Date.now(),
        )
        tracker.pointer({ x: 0, y: 0 }, 1)
        tracker.observe(endpoint)
        vi.advanceTimersByTime(SNAP_TRACKING.acquireDwellMs)
        expect(tracker.state.acquired).toHaveLength(1)
        // A click releases without an immediate observe; moving to another point acquires it.
        tracker.release()
        tracker.pointer({ x: 100, y: 0 }, 1)
        tracker.observe(other)
        vi.advanceTimersByTime(SNAP_TRACKING.acquireDwellMs)
        expect(tracker.state.acquired.map((p) => p.key)).toEqual(['point:other'])
      })
    })
  })
})
