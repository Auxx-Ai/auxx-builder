import { describe, expect, it } from 'vitest'
import type { WorkspaceState } from '../../workspace/contracts'
import {
  newTileWindowBounds,
  outsideEveryWindow,
  screenRectOf,
  TILE_WINDOW_DEFAULT_SIZE,
  tileWindowTitle,
  windowTitleTab,
} from './tile-window-model'

const main = { x: 0, y: 25, width: 1440, height: 875 }
const tile = { x: 1500, y: 100, width: 800, height: 600 }

describe('tile window placement (TW5)', () => {
  it('reads a window rectangle from its screen position and outer size', () => {
    expect(screenRectOf({ screenX: 10, screenY: 20, outerWidth: 300, outerHeight: 200 })).toEqual({
      x: 10,
      y: 20,
      width: 300,
      height: 200,
    })
  })

  it('tells a drop outside every app window from one inside a window', () => {
    expect(outsideEveryWindow({ x: 700, y: 400 }, [main, tile])).toBe(false)
    expect(outsideEveryWindow({ x: 1600, y: 300 }, [main, tile])).toBe(false)
    expect(outsideEveryWindow({ x: 1460, y: 300 }, [main, tile])).toBe(true)
    // The right and bottom edges are outside, as in `elementFromPoint`.
    expect(outsideEveryWindow({ x: 1440, y: 300 }, [main])).toBe(true)
  })

  it('opens a dragged-out tab with its tab under the pointer, at the tile size', () => {
    expect(
      newTileWindowBounds({
        opener: main,
        size: { width: 700, height: 500 },
        at: { x: 1600, y: 300 },
      }),
    ).toEqual({ x: 1528, y: 256, width: 700, height: 500 })
  })

  it('opens a window from a menu down and right of its opener, no larger than it', () => {
    expect(newTileWindowBounds({ opener: main })).toEqual({
      x: 48,
      y: 73,
      ...TILE_WINDOW_DEFAULT_SIZE,
    })
    expect(
      newTileWindowBounds({
        opener: { x: 0, y: 0, width: 600, height: 400 },
        size: { width: 2000, height: 100 },
      }),
    ).toEqual({ x: 48, y: 48, width: 600, height: 240 })
  })
})

describe('tile window titles (TW14)', () => {
  const state: WorkspaceState = {
    documentId: 'd',
    preset: 'single',
    ratios: [0.5, 0.5, 0.5],
    tiles: [
      { id: 'main', presentationIds: ['plan'], displayedPresentationId: 'plan' },
      { id: 't1', presentationIds: ['iso', 'section'], displayedPresentationId: 'section' },
      { id: 't2', presentationIds: ['sheet'], displayedPresentationId: 'sheet' },
    ],
    presentations: {},
    activePresentationId: 'plan',
    maximizedTileId: null,
    windows: [
      {
        id: 'w',
        bounds: tile,
        displayId: '1',
        preset: 'side-by-side',
        ratios: [0.5, 0.5, 0.5],
        tileIds: ['t1', 't2'],
        maximizedTileId: null,
        fullScreen: false,
        returnTileIds: {},
      },
    ],
  }

  it('names the active tab while it is in the window, else the first or maximized tile’s', () => {
    expect(windowTitleTab(state, 'w')).toBe('section')
    expect(windowTitleTab({ ...state, activePresentationId: 'iso' }, 'w')).toBe('iso')
    expect(
      windowTitleTab({ ...state, windows: [{ ...state.windows![0], maximizedTileId: 't2' }] }, 'w'),
    ).toBe('sheet')
    expect(windowTitleTab(state, 'gone')).toBeNull()
  })

  it('joins the tab and the document with a dash', () => {
    expect(tileWindowTitle('Isometric', 'Smith garage')).toBe('Isometric — Smith garage')
    expect(tileWindowTitle('', 'Smith garage')).toBe('Smith garage')
    expect(tileWindowTitle('Isometric', '')).toBe('Isometric')
    // A PDF's tab is named for the document: the name once.
    expect(tileWindowTitle('S-101.pdf', 'S-101.pdf')).toBe('S-101.pdf')
  })
})
