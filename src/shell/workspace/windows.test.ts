import { describe, expect, it } from 'vitest'
import type { WorkspaceState, WorkspaceTile, WorkspaceWindow } from './contracts'
import { mainTiles, presetTiles, tilesOfWindow, windowOfTile } from './selectors'
import { splitRefusal, tabCloseGroups } from './tab-commands'
import {
  inWindow,
  newWindowRefusal,
  recoverWorkspaceWindows,
  settleWindows,
  tilesWithTabMoved,
  windowFocusTarget,
  windowLayout,
} from './windows'
import type { WorkspacePreset } from './contracts'
import { defaultRatios } from './selectors'
import { splitTab } from './tab-commands'
import { dropTab } from './tab-drop'
import { moveTabSet } from './tab-set'
import type { TabStep } from './tab-set'

const tile = (id: string, ...tabs: string[]): WorkspaceTile => ({
  id,
  presentationIds: tabs,
  displayedPresentationId: tabs[0],
})

const window = (id: string, tileIds: string[], extra: Partial<WorkspaceWindow> = {}) =>
  ({
    id,
    bounds: { x: 0, y: 0, width: 640, height: 480 },
    displayId: '1',
    preset: 'single',
    ratios: [0.5, 0.5, 0.5],
    tileIds,
    maximizedTileId: null,
    fullScreen: false,
    returnTileIds: {},
    ...extra,
  }) satisfies WorkspaceWindow

/** Main tiles m1 (a, b) and m2 (c); window w1 with tiles t1 (d) and t2 (e, f). */
function workspace(): WorkspaceState {
  const tabs = ['a', 'b', 'c', 'd', 'e', 'f']
  return {
    documentId: 'doc',
    preset: 'side-by-side',
    ratios: [0.5, 0.5, 0.5],
    tiles: [tile('m1', 'a', 'b'), tile('m2', 'c'), tile('t1', 'd'), tile('t2', 'e', 'f')],
    presentations: Object.fromEntries(
      tabs.map((id) => [id, { id, target: { kind: 'view', viewId: id }, camera: null }]),
    ),
    activePresentationId: 'a',
    maximizedTileId: null,
    windows: [window('w1', ['t1', 't2'], { preset: 'stacked', returnTileIds: { d: 'm1' } })],
  }
}

describe('tile window selectors and layouts', () => {
  it('tells main window tiles from a window’s', () => {
    const state = workspace()
    expect(mainTiles(state).map((entry) => entry.id)).toEqual(['m1', 'm2'])
    expect(presetTiles(state).map((entry) => entry.id)).toEqual(['m1', 'm2'])
    expect(tilesOfWindow(state, 'w1').map((entry) => entry.id)).toEqual(['t1', 't2'])
    expect(windowOfTile(state, 't2')).toBe('w1')
    expect(windowOfTile(state, 'm1')).toBeNull()
    const layout = windowLayout(state, 'w1')
    expect(layout).toMatchObject({ preset: 'stacked', windows: undefined })
    expect(layout.tiles.map((entry) => entry.id)).toEqual(['t1', 't2'])
  })

  it('writes a window’s layout back, the state itself when nothing changed', () => {
    const state = workspace()
    expect(inWindow(state, 'w1', (layout) => layout)).toBe(state)
    expect(inWindow(state, 'nowhere', () => ({ ...state, preset: 'grid' }))).toBe(state)
    const next = inWindow(state, 'w1', (layout) => ({
      ...layout,
      preset: 'side-by-side',
      ratios: [0.3, 0.5, 0.5],
      tiles: [...layout.tiles, tile('t3', 'g')],
    }))
    expect(next.windows![0]).toMatchObject({
      preset: 'side-by-side',
      ratios: [0.3, 0.5, 0.5],
      tileIds: ['t1', 't2', 't3'],
    })
    expect(next.preset).toBe('side-by-side')
    expect(next.ratios).toEqual([0.5, 0.5, 0.5])
    expect(mainTiles(next).map((entry) => entry.id)).toEqual(['m1', 'm2'])
  })

  it('splits and closes tabs within the tab’s window', () => {
    const state = workspace()
    // The window is stacked: its top tile splits right, the main window's own count is apart.
    expect(splitRefusal(state, 'e', 'right')).toBeNull()
    expect(splitRefusal(state, 'e', 'down')).toBe('No room below')
    expect(tabCloseGroups(state, 'e').everywhere).toEqual(['d', 'f'])
    expect(tabCloseGroups(state, 'a').everywhere).toEqual(['b', 'c'])
  })

  it('refuses a new window for the main window’s last tab or a window’s only tab', () => {
    const state = workspace()
    expect(newWindowRefusal(state, 'a')).toBeNull()
    expect(newWindowRefusal(state, 'd')).toBeNull()
    expect(newWindowRefusal(state, 'zz')).toBe('The tab is closed')
    const alone = { ...state, windows: [window('w1', ['t1'])] }
    expect(newWindowRefusal(alone, 'd')).toBe('The only tab of its window')
    expect(newWindowRefusal(alone, 'd', true)).toBeNull()
    const lastMain: WorkspaceState = {
      ...state,
      tiles: [tile('m1', 'a'), tile('t1', 'd')],
      windows: [window('w1', ['t1'])],
    }
    expect(newWindowRefusal(lastMain, 'a')).toBe('The only tab of the main window')
  })

  it('finds the tab a focused window activates', () => {
    const state = workspace()
    expect(windowFocusTarget(state, null)).toBeNull()
    expect(windowFocusTarget(state, 'w1')).toBe('d')
    expect(windowFocusTarget(state, 'w1', 't2')).toBe('e')
    expect(windowFocusTarget(state, 'w1', undefined, (id) => id !== 'd')).toBe('e')
    const maximized = { ...state, windows: [window('w1', ['t1', 't2'], { maximizedTileId: 't2' })] }
    expect(windowFocusTarget(maximized, 'w1')).toBe('e')
  })
})

describe('settleWindows', () => {
  it('keeps the state when everything holds', () => {
    const state = workspace()
    expect(settleWindows(state)).toBe(state)
    const none = { ...state, windows: undefined }
    expect(settleWindows(none)).toBe(none)
  })

  it('drops closed tiles, closes empty windows and fits presets and maximized tiles', () => {
    const state = workspace()
    const next = settleWindows({
      ...state,
      tiles: state.tiles.filter((entry) => entry.id !== 't2'),
      windows: [
        window('w1', ['t1', 't2', 'm2'], { preset: 'grid', maximizedTileId: 't2' }),
        window('w2', ['gone']),
      ],
    })
    expect(next.windows).toEqual([
      window('w1', ['t1', 'm2'], { preset: 'side-by-side', maximizedTileId: null }),
    ])
    expect(next.preset).toBe('single')
  })

  it('moves return tiles with their tabs and forgets closed tiles', () => {
    const state = workspace()
    const next = settleWindows({
      ...state,
      tiles: [tile('m1', 'a', 'b'), tile('t1', 'd', 'c'), tile('t2', 'e', 'f')],
      windows: [
        window('w1', ['t1'], { returnTileIds: { d: 'm1', c: 'm2' } }),
        window('w2', ['t2'], { returnTileIds: { e: 'm1' } }),
      ],
    })
    // m2 closed: c has nowhere to return to.
    expect(next.windows!.map((entry) => entry.returnTileIds)).toEqual([{ d: 'm1' }, { e: 'm1' }])
  })

  it('gives an emptied main window the first window’s layout', () => {
    const state = workspace()
    const next = settleWindows({
      ...state,
      tiles: state.tiles.filter((entry) => entry.id[0] === 't'),
    })
    expect(next.windows).toEqual([])
    expect(next.preset).toBe('stacked')
    expect(presetTiles(next).map((entry) => entry.id)).toEqual(['t1', 't2'])
  })
})

describe('recoverWorkspaceWindows', () => {
  it('keeps valid windows and drops the rest, their tiles back to the main window', () => {
    const tiles = [tile('m1', 'a'), tile('t1', 'b'), tile('t2', 'c'), tile('t3', 'd')]
    const recovered = recoverWorkspaceWindows(
      [
        window('w1', ['t1', 't1', 'missing'], {
          preset: 'grid',
          ratios: [2, 0.5, 0.5],
          maximizedTileId: 'missing',
          returnTileIds: { b: 'm1', c: 7 as unknown as string },
        }),
        { ...window('w2', ['t2']), bounds: { x: 0, y: 0, width: 0, height: 10 } },
        window('w1', ['t3']),
        { ...window('w3', ['t1', 't3']), fullScreen: 'yes' },
        'broken',
      ],
      tiles,
    )
    expect(recovered).toEqual([
      window('w1', ['t1'], { preset: 'single', returnTileIds: { b: 'm1' } }),
      window('w3', ['t3']),
    ])
    expect(recoverWorkspaceWindows(undefined, tiles)).toEqual([])
  })
})

describe('tilesWithTabMoved', () => {
  const tiles = () => [tile('m1', 'a', 'b', 'c'), tile('m2', 'd')]
  const order = (result: WorkspaceTile[] | null) =>
    result?.map((entry) => `${entry.id}:${entry.presentationIds.join('')}`)

  it('reorders a tab within its tile and shows it', () => {
    const moved = tilesWithTabMoved(tiles(), 'c', 'm1', 'a')
    expect(order(moved)).toEqual(['m1:cab', 'm2:d'])
    expect(moved![0].displayedPresentationId).toBe('c')
    expect(order(tilesWithTabMoved(tiles(), 'a', 'm1', null))).toEqual(['m1:bca', 'm2:d'])
    expect(order(tilesWithTabMoved(tiles(), 'a', 'm1', 'c'))).toEqual(['m1:bac', 'm2:d'])
  })

  it('inserts a tab into another tile before a tab or at the end', () => {
    expect(order(tilesWithTabMoved(tiles(), 'b', 'm2', 'd'))).toEqual(['m1:ac', 'm2:bd'])
    expect(order(tilesWithTabMoved(tiles(), 'b', 'm2', null))).toEqual(['m1:ac', 'm2:db'])
    expect(order(tilesWithTabMoved(tiles(), 'b', 'm2'))).toEqual(['m1:ac', 'm2:db'])
    expect(order(tilesWithTabMoved(tiles(), 'd', 'm1', 'b'))).toEqual(['m1:adbc'])
  })

  it('changes nothing for a drop on itself, beside itself or on its own tile without a place', () => {
    const shown = [tile('m1', 'a', 'b', 'c')]
    expect(tilesWithTabMoved(shown, 'a', 'm1', 'a')).toBeNull()
    expect(tilesWithTabMoved(shown, 'a', 'm1', 'b')).toBeNull()
    expect(tilesWithTabMoved(shown, 'a', 'm1')).toBeNull()
    expect(tilesWithTabMoved(shown, 'a', 'missing', null)).toBeNull()
    expect(order(tilesWithTabMoved(shown, 'b', 'm1', 'c'))).toEqual(['m1:abc'])
  })
})

describe('tab-set', () => {
  type State = WorkspaceState<null>

  /** A workspace of tiles `layout` (tab ids per tile, the first shown), tab `active` active. */
  function workspace(layout: string[][], active: string, preset?: WorkspacePreset): State {
    const chosen: WorkspacePreset =
      preset ?? (['single', 'side-by-side', 'large-left', 'grid'] as const)[layout.length - 1]
    const tiles: WorkspaceTile[] = layout.map((ids, index) => ({
      id: `t${index + 1}`,
      presentationIds: ids,
      displayedPresentationId: ids.includes(active) ? active : ids[0],
    }))
    return {
      documentId: 'doc',
      preset: chosen,
      ratios: defaultRatios(chosen),
      tiles,
      presentations: Object.fromEntries(
        layout.flat().map((id) => [id, { id, target: { kind: 'view', viewId: id }, camera: null }]),
      ),
      activePresentationId: active,
      maximizedTileId: null,
    }
  }

  /** A single-tab reducer from the shared steps; tabs in `locked` never move (a running command). */
  function reducer(locked: readonly string[] = []) {
    let sequence = 0
    return (state: State, step: TabStep): State => {
      if (locked.includes(step.presentationId)) return state
      switch (step.type) {
        case 'move': {
          const tiles = tilesWithTabMoved(
            state.tiles,
            step.presentationId,
            step.tileId,
            step.before,
          )
          return tiles ? { ...state, tiles, activePresentationId: step.presentationId } : state
        }
        case 'split':
          return splitTab(state, step.presentationId, step.split, `new-${++sequence}`)
        case 'drop':
          return dropTab(state, step.presentationId, step.drop, `new-${++sequence}`)
        default:
          return state
      }
    }
  }

  const tabsOf = (state: State, tileId: string) =>
    state.tiles.find((tile) => tile.id === tileId)?.presentationIds
  const tileOf = (state: State, id: string) =>
    state.tiles.find((tile) => tile.presentationIds.includes(id))!

  describe('moving a set of tabs together (tab multi-select, TMSQ6, TMSQ8)', () => {
    it('drops the set before a tab of another tile, in the set`s order (+9 cases)', () => {
      // drops the set before a tab of another tile, in the set`s order
      {
        const start = workspace(
          [
            ['a', 'b', 'c', 'd'],
            ['x', 'y'],
          ],
          'b',
        )
        const state = moveTabSet(
          start,
          ['b', 'd', 'a'],
          'b',
          { kind: 'tile', tileId: 't2', before: 'y' },
          reducer(),
        )
        expect(tabsOf(state, 't2')).toEqual(['x', 'b', 'd', 'a', 'y'])
        expect(tabsOf(state, 't1')).toEqual(['c'])
      }
      // puts the set at the end of a tile, led by a tab that is not the first
      {
        const start = workspace([['a', 'b', 'c'], ['x']], 'x')
        const state = moveTabSet(
          start,
          ['a', 'b', 'c'],
          'b',
          { kind: 'tile', tileId: 't2' },
          reducer(),
        )
        expect(tabsOf(state, 't2')).toEqual(['x', 'a', 'b', 'c'])
        // The emptied source tile is gone.
        expect(state.tiles.map((tile) => tile.id)).toEqual(['t2'])
      }
      // reorders the set within its own tile, also before a tab of the set
      {
        const start = workspace([['a', 'b', 'c', 'd', 'e']], 'a')
        const toEnd = moveTabSet(
          start,
          ['a', 'c'],
          'a',
          { kind: 'tile', tileId: 't1', before: null },
          reducer(),
        )
        expect(tabsOf(toEnd, 't1')).toEqual(['b', 'd', 'e', 'a', 'c'])
        // Before c, which moves too: before the next tab not in the set.
        const intoSet = moveTabSet(
          start,
          ['a', 'c'],
          'a',
          { kind: 'tile', tileId: 't1', before: 'c' },
          reducer(),
        )
        expect(tabsOf(intoSet, 't1')).toEqual(['b', 'a', 'c', 'd', 'e'])
      }
      // gathers the set where the lead is in its place already
      {
        const start = workspace([['a', 'b', 'c']], 'a')
        const state = moveTabSet(
          start,
          ['a', 'c'],
          'a',
          { kind: 'tile', tileId: 't1', before: 'b' },
          reducer(),
        )
        expect(tabsOf(state, 't1')).toEqual(['a', 'c', 'b'])
      }
      // splits or edge-drops the set into one new tile
      {
        const start = workspace([['a', 'b', 'c', 'd']], 'a')
        const split = moveTabSet(
          start,
          ['b', 'd'],
          'd',
          { kind: 'split', split: 'right' },
          reducer(),
        )
        expect(split.tiles).toHaveLength(2)
        expect(tileOf(split, 'b')).toBe(tileOf(split, 'd'))
        expect(tileOf(split, 'd').presentationIds).toEqual(['b', 'd'])
        expect(tabsOf(split, 't1')).toEqual(['a', 'c'])

        const drop = moveTabSet(
          start,
          ['b', 'c'],
          'b',
          { kind: 'drop', drop: { tileId: 't1', windowId: null, side: 'bottom' } },
          reducer(),
        )
        expect(drop.tiles).toHaveLength(2)
        expect(tileOf(drop, 'b').presentationIds).toEqual(['b', 'c'])
      }
      // moves every tab of a tile into a new tile beside the others
      {
        const start = workspace([['a'], ['b', 'c']], 'a')
        const state = moveTabSet(
          start,
          ['b', 'c'],
          'b',
          { kind: 'drop', drop: { tileId: 't1', windowId: null, side: 'bottom' } },
          reducer(),
        )
        expect(state.tiles.some((tile) => tile.id === 't2')).toBe(false)
        expect(tileOf(state, 'b').presentationIds).toEqual(['b', 'c'])
        expect(tileOf(state, 'a').id).toBe('t1')
      }
      // refuses the whole set when the lead cannot move (four tiles)
      {
        const start = workspace([['a', 'b'], ['c'], ['d'], ['e']], 'a')
        expect(moveTabSet(start, ['a', 'b'], 'a', { kind: 'split', split: 'new' }, reducer())).toBe(
          start,
        )
      }
      // refuses the whole set when a later tab cannot move
      {
        const start = workspace([['a', 'b', 'c'], ['x']], 'a')
        const state = moveTabSet(
          start,
          ['a', 'b', 'c'],
          'a',
          { kind: 'tile', tileId: 't2' },
          reducer(['c']),
        )
        expect(state).toBe(start)
      }
      // shows the lead in its new tile and keeps the active tab
      {
        const start = workspace([['a', 'b', 'c'], ['x'], ['y']], 'y')
        const state = moveTabSet(start, ['b', 'c'], 'b', { kind: 'tile', tileId: 't2' }, reducer())
        expect(tileOf(state, 'b').displayedPresentationId).toBe('b')
        expect(state.activePresentationId).toBe('y')
        // The active tab in the set is the lead and stays active.
        const led = moveTabSet(
          workspace([['a', 'b', 'c'], ['x']], 'b'),
          ['b', 'c'],
          'b',
          { kind: 'tile', tileId: 't2' },
          reducer(),
        )
        expect(led.activePresentationId).toBe('b')
        expect(tileOf(led, 'b').displayedPresentationId).toBe('b')
      }
      // makes the lead active where the set covers the active tab in its tile
      {
        const start = workspace([['a', 'b', 'c'], ['x']], 'x')
        const state = moveTabSet(start, ['b', 'c'], 'b', { kind: 'tile', tileId: 't2' }, reducer())
        expect(state.activePresentationId).toBe('b')
      }
    })
  })
})
