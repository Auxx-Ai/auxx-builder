import { describe, expect, it } from 'vitest'
import type { WorkspaceState, WorkspaceTile } from './contracts'

type Workspace = WorkspaceState<unknown>
import { tileMaximizeChange } from './tile-maximize'
import {
  NO_TAB_SELECTION,
  nextTabSelection,
  selectedTabs,
  tabClickModifiers,
  tabSetOf,
} from './tab-selection'
import type { SelectableTile, TabClickModifiers, TabSelection } from './tab-selection'

const tile = (id: string): WorkspaceTile =>
  ({ id, presentationIds: [`${id}-tab`], displayedPresentationId: `${id}-tab` }) as WorkspaceTile

const workspace = (over: Partial<Workspace> = {}): Workspace =>
  ({
    documentId: 'd',
    preset: 'two-columns',
    ratios: [0.5],
    tiles: [tile('a'), tile('b')],
    presentations: {},
    activePresentationId: 'a-tab',
    maximizedTileId: null,
    ...over,
  }) as Workspace

describe('the maximize key', () => {
  it('fills the window with the tile under the pointer, active or not', () => {
    expect(tileMaximizeChange(workspace(), 'b')).toEqual({
      kind: 'maximize',
      windowId: null,
      tileId: 'b',
    })
  })

  it('takes the active tile with the pointer off the tiles', () => {
    expect(tileMaximizeChange(workspace(), null)).toMatchObject({ tileId: 'a' })
    expect(tileMaximizeChange(workspace(), 'gone')).toMatchObject({ tileId: 'a' })
  })

  it('restores a maximized window, wherever the pointer is', () => {
    const maximized = workspace({ maximizedTileId: 'b' })
    for (const pointer of ['b', 'a', null])
      expect(tileMaximizeChange(maximized, pointer)).toEqual({ kind: 'restore', windowId: null })
  })

  it('does nothing in a window of one tile, as the button is disabled there', () => {
    expect(tileMaximizeChange(workspace({ tiles: [tile('a')] }), 'a')).toBeNull()
    expect(tileMaximizeChange(workspace({ tiles: [] }), null)).toBeNull()
  })

  it('acts in the window of the tile under the pointer', () => {
    const windows = [
      { id: 'w', tileIds: ['c', 'd'], preset: 'two-columns', ratios: [0.5], maximizedTileId: null },
    ]
    const state = workspace({
      tiles: [tile('a'), tile('b'), tile('c'), tile('d')],
      windows,
    } as Partial<Workspace>)
    expect(tileMaximizeChange(state, 'd')).toEqual({ kind: 'maximize', windowId: 'w', tileId: 'd' })
    const maximizedThere = {
      ...state,
      windows: [{ ...windows[0], maximizedTileId: 'd' }],
    } as Workspace
    expect(tileMaximizeChange(maximizedThere, 'c')).toEqual({ kind: 'restore', windowId: 'w' })
    // The main window is untouched by its tile window's state.
    expect(tileMaximizeChange(maximizedThere, 'b')).toMatchObject({ kind: 'maximize', tileId: 'b' })
  })
})

describe('tab-selection', () => {
  /** A tile of tabs a to e showing `shown`. */
  const tileOf = (shown = 'a', id = 't1', ids = ['a', 'b', 'c', 'd', 'e']): SelectableTile => ({
    id,
    presentationIds: ids,
    displayedPresentationId: shown,
  })
  const toggle: TabClickModifiers = { toggle: true, shift: false }
  const shift: TabClickModifiers = { toggle: false, shift: true }
  const both: TabClickModifiers = { toggle: true, shift: true }
  const plain: TabClickModifiers = { toggle: false, shift: false }

  /** The selection after clicking `clicks` in order on `tile`. */
  const click = (
    tile: SelectableTile,
    clicks: [string, TabClickModifiers][],
    from: TabSelection = NO_TAB_SELECTION,
  ) => clicks.reduce((state, [id, modifiers]) => nextTabSelection(state, tile, id, modifiers), from)

  describe('tab click modifiers', () => {
    it('toggles with ⌘ on macOS and Ctrl elsewhere; Ctrl never toggles on macOS', () => {
      const ctrl = { metaKey: false, ctrlKey: true, shiftKey: false }
      const meta = { metaKey: true, ctrlKey: false, shiftKey: true }
      expect(tabClickModifiers(ctrl, 'mac')).toEqual({ toggle: false, shift: false })
      expect(tabClickModifiers(meta, 'mac')).toEqual({ toggle: true, shift: true })
      expect(tabClickModifiers(ctrl, 'other')).toEqual({ toggle: true, shift: false })
      expect(tabClickModifiers(meta, 'other')).toEqual({ toggle: false, shift: true })
    })
  })

  describe('tab selection', () => {
    it('counts the shown tab as selected: ⌘ on another tab makes two (+9 cases)', () => {
      // counts the shown tab as selected: ⌘ on another tab makes two
      {
        const tile = tileOf('b')
        const next = click(tile, [['d', toggle]])
        expect(selectedTabs(next, tile)).toEqual(['b', 'd'])
        expect(next.anchorId).toBe('d')
      }
      // removes a tab with ⌘ again, and ends once only the shown tab is left
      {
        const tile = tileOf('b')
        const two = click(tile, [
          ['d', toggle],
          ['e', toggle],
        ])
        expect(selectedTabs(click(tile, [['d', toggle]], two), tile)).toEqual(['b', 'e'])
        expect(click(tile, [['d', toggle]], click(tile, [['e', toggle]], two))).toEqual(
          NO_TAB_SELECTION,
        )
      }
      // ⌘ on the shown tab first leaves no tab selected but keeps it the anchor
      {
        const tile = tileOf('b')
        const none = click(tile, [['b', toggle]])
        expect(none).toEqual({ tileId: 't1', selected: [], anchorId: 'b' })
        expect(tabSetOf(none, tile, 'b')).toBeNull()
        // The shown tab stays out of what follows.
        const next = click(
          tile,
          [
            ['c', toggle],
            ['d', toggle],
          ],
          none,
        )
        expect(selectedTabs(next, tile)).toEqual(['c', 'd'])
        expect(tabSetOf(next, tile, 'c')).toEqual(['c', 'd'])
        expect(tabSetOf(next, tile, 'b')).toBeNull()
      }
      // selects a Shift range from the shown tab, replacing the selection
      {
        const tile = tileOf('b')
        expect(selectedTabs(click(tile, [['d', shift]]), tile)).toEqual(['b', 'c', 'd'])
        expect(selectedTabs(click(tile, [['a', shift]]), tile)).toEqual(['a', 'b'])
        // A later Shift-click replaces the run, from the same anchor.
        expect(
          selectedTabs(
            click(tile, [
              ['e', shift],
              ['c', shift],
            ]),
            tile,
          ),
        ).toEqual(['b', 'c'])
      }
      // moves the anchor with each ⌘-click, so Shift ranges from there
      {
        const tile = tileOf('a')
        const next = click(tile, [
          ['c', toggle],
          ['e', shift],
        ])
        expect(next.anchorId).toBe('c')
        expect(selectedTabs(next, tile)).toEqual(['c', 'd', 'e'])
      }
      // adds a ⌘-Shift range to the selection
      {
        const tile = tileOf('a', 't1', ['a', 'b', 'c', 'd', 'e', 'f'])
        const next = click(tile, [
          ['c', toggle],
          ['e', toggle],
          ['f', both],
        ])
        expect(selectedTabs(next, tile)).toEqual(['a', 'c', 'e', 'f'])
      }
      // clears on a plain click
      {
        const tile = tileOf('a')
        expect(click(tile, [['c', toggle]]).tileId).toBe('t1')
        expect(
          click(tile, [
            ['c', toggle],
            ['d', plain],
          ]),
        ).toEqual(NO_TAB_SELECTION)
      }
      // starts anew in another tile, with that tile’s shown tab selected
      {
        const first = tileOf('a')
        const second = tileOf('x', 't2', ['x', 'y', 'z'])
        const there = click(second, [['z', toggle]], click(first, [['c', toggle]]))
        expect(there).toEqual({ tileId: 't2', selected: ['x', 'z'], anchorId: 'z' })
        expect(selectedTabs(there, first)).toEqual([])
        expect(tabSetOf(there, first, 'a')).toBeNull()
      }
      // leaves out tabs no longer in the tile
      {
        const tile = tileOf('a')
        const selection = click(tile, [
          ['b', toggle],
          ['c', toggle],
        ])
        const fewer = tileOf('a', 't1', ['a', 'c', 'd'])
        expect(selectedTabs(selection, fewer)).toEqual(['a', 'c'])
        expect(tabSetOf(selection, fewer, 'b')).toBeNull()
        // A click after the anchor left starts from the shown tab again.
        const gone = tileOf('a', 't1', ['a', 'b', 'd'])
        expect(selectedTabs(click(gone, [['d', toggle]], selection), gone)).toEqual(['a', 'd'])
      }
      // makes a set only of a selected tab of two or more
      {
        const tile = tileOf('a')
        expect(tabSetOf(NO_TAB_SELECTION, tile, 'a')).toBeNull()
        const selection = click(tile, [['c', toggle]])
        expect(tabSetOf(selection, tile, 'c')).toEqual(['a', 'c'])
        expect(tabSetOf(selection, tile, 'a')).toEqual(['a', 'c'])
        expect(tabSetOf(selection, tile, 'b')).toBeNull()
      }
    })
  })
})
