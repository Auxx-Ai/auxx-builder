import { describe, expect, it } from 'vitest'
import { clientPointIn, edgeAt, tabDropBefore } from './tab-drag'
import { afterEach, vi } from 'vitest'
import { NO_TAB_SELECTION } from '../../workspace/tab-selection'
import {
  clearTabSelection,
  getTabSelection,
  setTabSelection,
  subscribeTabSelection,
} from './tab-selection-store'

describe('tab drag', () => {
  it('maps a screen point past a macOS title bar', () => {
    const win = {
      screenX: 100,
      screenY: 50,
      outerWidth: 800,
      outerHeight: 628,
      innerWidth: 800,
      innerHeight: 600,
    }
    expect(clientPointIn(win, { x: 150, y: 128 })).toEqual({ x: 50, y: 50 })
  })

  it('maps a screen point past Windows borders', () => {
    const win = {
      screenX: 0,
      screenY: 0,
      outerWidth: 816,
      outerHeight: 639,
      innerWidth: 800,
      innerHeight: 600,
    }
    // 8 px sides and bottom, 31 px title bar.
    expect(clientPointIn(win, { x: 18, y: 41 })).toEqual({ x: 10, y: 10 })
  })

  it('drops before the tab under the pointer, or before the next past its middle', () => {
    const ids = ['a', 'b', 'c']
    expect(tabDropBefore(ids, 1, false)).toBe('b')
    expect(tabDropBefore(ids, 1, true)).toBe('c')
    expect(tabDropBefore(ids, 2, true)).toBeNull()
  })

  it('finds the edge zone under the pointer (DZ5)', () => {
    const box = (left: number, top: number, width: number, height: number) =>
      ({ left, top, width, height, right: left + width, bottom: top + height }) as DOMRectReadOnly
    const layout = box(0, 0, 1200, 800)
    // The right tile of two side by side.
    const tile = box(600, 0, 600, 800)
    expect(edgeAt({ x: 900, y: 400 }, tile, layout, false)).toBeNull()
    // 25% of 600 px is 150 px: inside it, the tile's left edge.
    expect(edgeAt({ x: 700, y: 400 }, tile, layout, false)).toEqual({ side: 'left', outer: false })
    expect(edgeAt({ x: 900, y: 700 }, tile, layout, false)).toEqual({
      side: 'bottom',
      outer: false,
    })
    // The outer band wins within 24 px of the window's edge.
    expect(edgeAt({ x: 1190, y: 400 }, tile, layout, false)).toEqual({ side: 'right', outer: true })
    // A corner: the nearer edge for its band.
    expect(edgeAt({ x: 1100, y: 790 }, tile, layout, false)).toEqual({
      side: 'bottom',
      outer: true,
    })
    // The bottom strip: only the outer bottom edge.
    const strip = box(0, 560, 1200, 240)
    expect(edgeAt({ x: 20, y: 700 }, strip, layout, true)).toBeNull()
    expect(edgeAt({ x: 600, y: 790 }, strip, layout, true)).toEqual({
      side: 'bottom',
      outer: true,
    })
  })
})

describe('tab-selection-store', () => {
  describe('tab selection store', () => {
    afterEach(() => setTabSelection(NO_TAB_SELECTION))

    it('tells its listeners of a change, and not of a clear with nothing selected', () => {
      const listener = vi.fn()
      const stop = subscribeTabSelection(listener)
      clearTabSelection()
      expect(listener).not.toHaveBeenCalled()
      const selection = { tileId: 't1', selected: ['a', 'b'], anchorId: 'b' }
      setTabSelection(selection)
      expect(getTabSelection()).toBe(selection)
      clearTabSelection()
      expect(getTabSelection()).toBe(NO_TAB_SELECTION)
      expect(listener).toHaveBeenCalledTimes(2)
      stop()
      setTabSelection(selection)
      expect(listener).toHaveBeenCalledTimes(2)
    })
  })
})
