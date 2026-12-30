import { describe, expect, it, vi } from 'vitest'
import {
  bufferPixelAt,
  createPdfPipetteStore,
  installPdfPipetteKeys,
  loupeCells,
  loupeCenter,
  loupePlacement,
  pipetteRegion,
  rgbToHex,
} from './pipette'

const request = () => ({ label: 'Line color', commit: vi.fn(), collect: vi.fn(), onEnd: vi.fn() })

describe('pipette mode', () => {
  it('commits a pick, records the outcome and ends', () => {
    const store = createPdfPipetteStore()
    const r = request()
    store.start(r)
    expect(store.get().request).toBe(r)
    store.pick('#ff0000')
    expect(r.commit).toHaveBeenCalledWith('#ff0000')
    expect(r.onEnd).toHaveBeenCalledWith('commit')
    expect(store.get().request).toBeNull()
  })

  it('collects with Shift and stays in the mode', () => {
    const store = createPdfPipetteStore()
    const r = request()
    store.start(r)
    store.pick('#00ff00', { collect: true })
    store.pick('#0000ff', { collect: true })
    expect(r.collect).toHaveBeenCalledTimes(2)
    expect(r.commit).not.toHaveBeenCalled()
    expect(store.get().request).toBe(r)
  })

  it('cancels, and a new start cancels the running one', () => {
    const store = createPdfPipetteStore()
    const first = request()
    const second = request()
    store.start(first)
    store.start(second)
    expect(first.onEnd).toHaveBeenCalledWith('cancel')
    store.cancel()
    expect(second.onEnd).toHaveBeenCalledWith('cancel')
    expect(second.commit).not.toHaveBeenCalled()
    store.pick('#123456')
    expect(second.commit).not.toHaveBeenCalled()
  })

  it('tracks ⌥/Alt only while running and resets it on start', () => {
    const store = createPdfPipetteStore()
    store.setBare(true)
    expect(store.get().bare).toBe(false)
    store.start(request())
    store.setBare(true)
    expect(store.get().bare).toBe(true)
    store.start(request())
    expect(store.get().bare).toBe(false)
  })

  it('Esc cancels and stops the event; Alt hides markups while held', () => {
    const store = createPdfPipetteStore()
    const target = new EventTarget() as unknown as Window
    const remove = installPdfPipetteKeys(store, target)
    const r = request()
    store.start(r)
    const key = (type: string, key: string) => {
      const event = Object.assign(new Event(type, { cancelable: true }), { key })
      target.dispatchEvent(event)
      return event
    }
    key('keydown', 'Alt')
    expect(store.get().bare).toBe(true)
    key('keyup', 'Alt')
    expect(store.get().bare).toBe(false)
    const later = vi.fn()
    target.addEventListener('keydown', later, { capture: true })
    const esc = key('keydown', 'Escape')
    expect(esc.defaultPrevented).toBe(true)
    expect(later).not.toHaveBeenCalled()
    expect(r.onEnd).toHaveBeenCalledWith('cancel')
    // Idle: keys pass.
    const idle = key('keydown', 'Escape')
    expect(idle.defaultPrevented).toBe(false)
    remove()
  })
})

describe('pipette pixels', () => {
  it('converts channels to hex', () => {
    expect(rgbToHex(255, 0, 128)).toBe('#ff0080')
    expect(rgbToHex(0, 0, 0)).toBe('#000000')
    expect(rgbToHex(300, -4, 15.6)).toBe('#ff0010')
  })

  it('maps CSS px to drawing-buffer pixels, rows from the bottom', () => {
    const css = { width: 100, height: 50 }
    const buffer = { width: 200, height: 100 }
    expect(bufferPixelAt({ x: 0, y: 0 }, css, buffer)).toEqual({ x: 0, y: 99 })
    expect(bufferPixelAt({ x: 10.4, y: 49.9 }, css, buffer)).toEqual({ x: 20, y: 0 })
  })

  it('reads the full block inside the buffer and clips at its edges', () => {
    const buffer = { width: 100, height: 100 }
    expect(pipetteRegion({ x: 50, y: 50 }, 11, buffer)).toEqual({
      x: 45,
      y: 45,
      width: 11,
      height: 11,
      column: 0,
      rowFromBottom: 0,
    })
    expect(pipetteRegion({ x: 2, y: 98 }, 11, buffer)).toEqual({
      x: 0,
      y: 93,
      width: 8,
      height: 7,
      column: 3,
      rowFromBottom: 0,
    })
    expect(pipetteRegion({ x: -20, y: 5 }, 11, buffer)).toBeNull()
  })

  it('turns readPixels rows (bottom first) into loupe rows from the top', () => {
    // A 3 × 3 loupe whose region lost its left column: two columns, three rows.
    const region = { x: 0, y: 0, width: 2, height: 3, column: 1, rowFromBottom: 0 }
    const px = (r: number, g: number, b: number) => [r, g, b, 255]
    const data = [
      ...px(1, 0, 0),
      ...px(2, 0, 0), // bottom row
      ...px(3, 0, 0),
      ...px(4, 0, 0), // middle row
      ...px(5, 0, 0),
      ...px(6, 0, 0), // top row
    ]
    const cells = loupeCells(data, region, 3)
    expect(cells).toEqual([
      [null, '#050000', '#060000'],
      [null, '#030000', '#040000'],
      [null, '#010000', '#020000'],
    ])
    expect(loupeCenter(cells)).toBe('#030000')
  })
})

describe('loupe placement', () => {
  const pane = { width: 400, height: 300 }
  const loupe = { width: 120, height: 140 }
  const gaps = { pointerGapPx: 16, touchGapPx: 48 }

  it('sits below right of a mouse pointer and flips at the edges', () => {
    expect(loupePlacement({ x: 10, y: 10 }, pane, loupe, false, gaps)).toEqual({
      left: 26,
      top: 26,
    })
    expect(loupePlacement({ x: 390, y: 290 }, pane, loupe, false, gaps)).toEqual({
      left: 254,
      top: 134,
    })
  })

  it('sits centered above a finger, below it only without room', () => {
    expect(loupePlacement({ x: 200, y: 250 }, pane, loupe, true, gaps)).toEqual({
      left: 140,
      top: 62,
    })
    expect(loupePlacement({ x: 5, y: 40 }, pane, loupe, true, gaps)).toEqual({ left: 0, top: 88 })
  })
})
