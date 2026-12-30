import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { asDom, fakeWindow } from '../test-support/fake-windows'
import { canvasDpr, useCanvasWindow } from './canvas-window'
import { TileWindowContext } from './tile-window-context'

/** What `useCanvasWindow` gives, rendered under `tile` (none: no window, as in Node). */
function seen(tile?: ReturnType<typeof fakeWindow>) {
  let value: ReturnType<typeof useCanvasWindow> | null = null
  function Probe() {
    value = useCanvasWindow()
    return null
  }
  renderToStaticMarkup(
    tile
      ? createElement(
          TileWindowContext.Provider,
          { value: { window: asDom<Window>(tile), document: asDom<Document>(tile.document) } },
          createElement(Probe),
        )
      : createElement(Probe),
  )
  return value!
}

describe('useCanvasWindow', () => {
  it("measures with the tile window's ResizeObserver and draws at its pixel ratio", () => {
    class TileObserver {}
    const tile = Object.assign(fakeWindow(), { ResizeObserver: TileObserver, devicePixelRatio: 1 })
    const value = seen(tile)
    expect(value.resize.polyfill).toBe(TileObserver)
    expect(value.dpr).toBe(1)
  })

  it('leaves the defaults outside a browser', () => {
    const value = seen()
    expect(value.resize.polyfill).toBeUndefined()
    expect(value.dpr).toBe(1)
  })
})

describe('canvasDpr', () => {
  it("clamps the window's ratio as R3F's default does", () => {
    expect(canvasDpr(2)).toBe(2)
    expect(canvasDpr(1.5)).toBe(1.5)
    expect(canvasDpr(3)).toBe(2)
    expect(canvasDpr(0.5)).toBe(1)
    expect(canvasDpr(undefined)).toBe(1)
  })
})
