import { describe, expect, it } from 'vitest'
import {
  DRAG_ENGINE,
  bandScrollDepth,
  edgeScrollDepth,
  isDragPress,
  NOT_A_HANDLE,
  sidewaysScrollDepth,
} from './drag-engine'

/** A press target whose `closest` matches when `handle` is false (a field, switch, …). */
const target = (handle: boolean) => ({
  closest: (selector: string) => (handle || selector !== NOT_A_HANDLE ? null : {}),
})

describe('bandScrollDepth', () => {
  const area = { left: 100, right: 700, top: 20, bottom: 140 }
  const edge = DRAG_ENGINE.scrollEdgePx

  it('is the edge depth inside the band, and nothing past it on either axis', () => {
    expect(bandScrollDepth(area, { x: 300, y: area.bottom - edge / 4 })).toBeCloseTo(0.75)
    expect(bandScrollDepth(area, { x: 300, y: area.top + edge / 2 })).toBeCloseTo(-0.5)
    expect(bandScrollDepth(area, { x: 300, y: area.bottom + 1 })).toBe(0)
    expect(bandScrollDepth(area, { x: 300, y: area.top - 1 })).toBe(0)
    expect(bandScrollDepth(area, { x: area.right + 1, y: area.bottom - 2 })).toBe(0)
    expect(bandScrollDepth(area, { x: area.left - 1, y: area.top + 2 })).toBe(0)
  })
})

describe('drag engine', () => {
  it('scrolls only in the edge bands, faster nearer the edge', () => {
    const area = { top: 100, bottom: 500 }
    const edge = DRAG_ENGINE.scrollEdgePx
    expect(edgeScrollDepth(area, 300)).toBe(0)
    expect(edgeScrollDepth(area, area.top + edge)).toBe(0)
    expect(edgeScrollDepth(area, area.top + edge / 2)).toBeCloseTo(-0.5)
    expect(edgeScrollDepth(area, area.top - 50)).toBe(-1)
    expect(edgeScrollDepth(area, area.bottom - edge / 4)).toBeCloseTo(0.75)
    expect(edgeScrollDepth(area, area.bottom + 10)).toBe(1)
  })

  it('scrolls sideways at the left and right edges, only over the height of the area', () => {
    const area = { left: 100, right: 500, top: 10, bottom: 70 }
    const edge = DRAG_ENGINE.scrollEdgePx
    expect(sidewaysScrollDepth(area, { x: 300, y: 40 })).toBe(0)
    expect(sidewaysScrollDepth(area, { x: area.left + edge / 2, y: 40 })).toBeCloseTo(-0.5)
    expect(sidewaysScrollDepth(area, { x: area.right - edge / 4, y: 40 })).toBeCloseTo(0.75)
    expect(sidewaysScrollDepth(area, { x: area.right + 10, y: 40 })).toBe(1)
    // On its way out of a one-line bar, towards a board.
    expect(sidewaysScrollDepth(area, { x: area.right, y: area.bottom + 1 })).toBe(0)
    expect(sidewaysScrollDepth(area, { x: area.left, y: area.top - 1 })).toBe(0)
  })

  it('takes a main-button mouse or pen press that is not on a field', () => {
    const press = (button: number, pointerType: string, handle = true) =>
      isDragPress({ button, pointerType, target: target(handle) as unknown as EventTarget })
    expect(press(0, 'mouse')).toBe(true)
    expect(press(0, 'pen')).toBe(true)
    expect(press(2, 'mouse')).toBe(false)
    expect(press(0, 'touch')).toBe(false)
    expect(press(0, 'mouse', false)).toBe(false)
    expect(isDragPress({ button: 0, pointerType: 'mouse', target: null })).toBe(false)
  })

  it('keeps fields, switches, comboboxes and menu buttons out of the handle', () => {
    for (const part of ['input', '[role="switch"]', '[role="combobox"]', '[aria-haspopup="menu"]'])
      expect(NOT_A_HANDLE).toContain(part)
  })
})
