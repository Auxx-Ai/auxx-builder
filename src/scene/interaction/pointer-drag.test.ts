import { describe, expect, it, vi } from 'vitest'
import { DRAG_START_PX, TOUCH_POINTER } from '../../config/editor-policy'
import {
  beyondDragThreshold,
  clientPoint,
  createClickLatch,
  releaseCapture,
  startPress,
  thresholdPx,
  trackPress,
} from './pointer-drag'

const at = (x: number, y = 0) => ({ x, y })
const press = (pointerType = 'mouse') => ({ pointerId: 7, pointerType, clientX: 10, clientY: 20 })

describe('beyondDragThreshold', () => {
  it('counts only travel strictly beyond the threshold by default', () => {
    const t = { px: 3 }
    expect(beyondDragThreshold(at(0), at(3), t)).toBe(false)
    expect(beyondDragThreshold(at(0), at(3.01), t)).toBe(true)
    expect(beyondDragThreshold(at(0), { x: 3, y: 4 }, { px: 4 })).toBe(true)
  })

  it('counts travel equal to the threshold when inclusive', () => {
    const t = { px: 4, inclusive: true }
    expect(beyondDragThreshold(at(0), at(3.99), t)).toBe(false)
    expect(beyondDragThreshold(at(0), at(4), t)).toBe(true)
  })

  it('raises a finger to the touch threshold only where the site asks', () => {
    const touchSite = { px: DRAG_START_PX.item, touch: true }
    const mouseOnly = { px: DRAG_START_PX.item }
    expect(thresholdPx(touchSite, 'touch')).toBe(TOUCH_POINTER.dragThresholdPx)
    expect(thresholdPx(touchSite, 'mouse')).toBe(3)
    expect(thresholdPx(touchSite, 'pen')).toBe(3)
    expect(thresholdPx(touchSite, undefined)).toBe(3)
    expect(thresholdPx(mouseOnly, 'touch')).toBe(3)
    expect(beyondDragThreshold(at(0), at(5), touchSite, 'touch')).toBe(false)
    expect(beyondDragThreshold(at(0), at(5), mouseOnly, 'touch')).toBe(true)
  })

  it('keeps a mouse threshold above the touch value for a finger', () => {
    expect(thresholdPx({ px: 16, touch: true }, 'touch')).toBe(16)
  })
})

describe('press tracking', () => {
  it('starts a press at the client point with the site fields', () => {
    const p = startPress(press('pen'), { id: 'a' })
    expect(p).toEqual({
      id: 'a',
      pointer: 7,
      pointerType: 'pen',
      screen: { x: 10, y: 20 },
      moved: false,
    })
  })

  it('measures from a given point (canvas-local pixels) and defaults the pointer type', () => {
    const p = startPress({ pointerId: 1, clientX: 50, clientY: 50 }, {}, at(2, 3))
    expect(p.screen).toEqual({ x: 2, y: 3 })
    expect(p.pointerType).toBe('mouse')
  })

  it('latches moved once past the threshold', () => {
    const p = startPress(press(), {})
    const t = { px: 3 }
    expect(trackPress(p, at(12, 21), t)).toBe(false)
    expect(trackPress(p, at(14, 20), t)).toBe(true)
    // Back within the threshold: still a drag.
    expect(trackPress(p, at(10, 20), t)).toBe(true)
    expect(p.moved).toBe(true)
  })

  it("uses the press's pointer type unless one is given", () => {
    const t = { px: 3, touch: true }
    const finger = startPress(press('touch'), {})
    expect(trackPress(finger, at(16, 20), t)).toBe(false)
    expect(trackPress(finger, at(21, 20), t)).toBe(true)
    const mouse = startPress(press(), {})
    expect(trackPress(mouse, at(16, 20), t, 'touch')).toBe(false)
    expect(trackPress(mouse, at(16, 20), t)).toBe(true)
  })

  it('reads the client point of an event', () => {
    expect(clientPoint({ clientX: 4, clientY: 5 })).toEqual({ x: 4, y: 5 })
  })
})

describe('releaseCapture', () => {
  it('releases only a held capture', () => {
    const release = vi.fn()
    releaseCapture({ hasPointerCapture: () => false, releasePointerCapture: release }, 3)
    expect(release).not.toHaveBeenCalled()
    releaseCapture({ hasPointerCapture: (id) => id === 3, releasePointerCapture: release }, 3)
    expect(release).toHaveBeenCalledWith(3)
  })

  it('ignores a missing target or one without hasPointerCapture', () => {
    const release = vi.fn()
    releaseCapture(null, 1)
    releaseCapture(undefined, 1)
    releaseCapture({ releasePointerCapture: release }, 1)
    expect(release).not.toHaveBeenCalled()
  })
})

describe('createClickLatch', () => {
  it('is taken once after arm and cleared by clear', () => {
    const latch = createClickLatch()
    expect(latch.take()).toBe(false)
    latch.arm()
    expect(latch.take()).toBe(true)
    expect(latch.take()).toBe(false)
    latch.arm()
    latch.clear()
    expect(latch.take()).toBe(false)
  })

  it('works detached from its object (takeClick: latch.take)', () => {
    const latch = createClickLatch()
    const take = latch.take
    latch.arm()
    expect(take()).toBe(true)
  })
})
