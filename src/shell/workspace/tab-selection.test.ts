import { describe, expect, it } from 'vitest'
import {
  NO_TAB_SELECTION,
  nextFocusedTabAfterDelete,
  nextTabSelection,
  type SelectableTile,
  selectedTabs,
  type TabClickModifiers,
  type TabSelection,
  tabClickModifiers,
  tabSetOf,
  tabsToDelete,
} from './tab-selection'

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
  it('counts the shown tab as selected: ⌘ on another tab makes two', () => {
    const tile = tileOf('b')
    const next = click(tile, [['d', toggle]])
    expect(selectedTabs(next, tile)).toEqual(['b', 'd'])
    expect(next.anchorId).toBe('d')
  })

  it('removes a tab with ⌘ again, and ends once only the shown tab is left', () => {
    const tile = tileOf('b')
    const two = click(tile, [
      ['d', toggle],
      ['e', toggle],
    ])
    expect(selectedTabs(click(tile, [['d', toggle]], two), tile)).toEqual(['b', 'e'])
    expect(click(tile, [['d', toggle]], click(tile, [['e', toggle]], two))).toEqual(
      NO_TAB_SELECTION,
    )
  })

  it('⌘ on the shown tab first leaves no tab selected but keeps it the anchor', () => {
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
  })

  it('selects a Shift range from the shown tab, replacing the selection', () => {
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
  })

  it('moves the anchor with each ⌘-click, so Shift ranges from there', () => {
    const tile = tileOf('a')
    const next = click(tile, [
      ['c', toggle],
      ['e', shift],
    ])
    expect(next.anchorId).toBe('c')
    expect(selectedTabs(next, tile)).toEqual(['c', 'd', 'e'])
  })

  it('adds a ⌘-Shift range to the selection', () => {
    const tile = tileOf('a', 't1', ['a', 'b', 'c', 'd', 'e', 'f'])
    const next = click(tile, [
      ['c', toggle],
      ['e', toggle],
      ['f', both],
    ])
    expect(selectedTabs(next, tile)).toEqual(['a', 'c', 'e', 'f'])
  })

  it('clears on a plain click', () => {
    const tile = tileOf('a')
    expect(click(tile, [['c', toggle]]).tileId).toBe('t1')
    expect(
      click(tile, [
        ['c', toggle],
        ['d', plain],
      ]),
    ).toEqual(NO_TAB_SELECTION)
  })

  it('starts anew in another tile, with that tile’s shown tab selected', () => {
    const first = tileOf('a')
    const second = tileOf('x', 't2', ['x', 'y', 'z'])
    const there = click(second, [['z', toggle]], click(first, [['c', toggle]]))
    expect(there).toEqual({ tileId: 't2', selected: ['x', 'z'], anchorId: 'z' })
    expect(selectedTabs(there, first)).toEqual([])
    expect(tabSetOf(there, first, 'a')).toBeNull()
  })

  it('leaves out tabs no longer in the tile', () => {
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
  })

  it('makes a set only of a selected tab of two or more', () => {
    const tile = tileOf('a')
    expect(tabSetOf(NO_TAB_SELECTION, tile, 'a')).toBeNull()
    const selection = click(tile, [['c', toggle]])
    expect(tabSetOf(selection, tile, 'c')).toEqual(['a', 'c'])
    expect(tabSetOf(selection, tile, 'a')).toEqual(['a', 'c'])
    expect(tabSetOf(selection, tile, 'b')).toBeNull()
  })
})

describe('tabsToDelete', () => {
  it('closes the single focused tab when no multi-selection is active', () => {
    const tile = tileOf('a')
    expect(tabsToDelete(NO_TAB_SELECTION, tile, 'c')).toEqual(['c'])
  })

  it('closes all selected tabs in tile order when focus is on a selected tab', () => {
    const tile = tileOf('b')
    const selection = click(tile, [
      ['d', toggle],
      ['a', toggle],
    ])
    expect(tabsToDelete(selection, tile, 'd')).toEqual(['a', 'b', 'd'])
  })

  it('closes the selected tabs even when focus sits on an unselected shown tab', () => {
    const tile = tileOf('b')
    const selection = click(tile, [
      ['b', toggle],
      ['c', toggle],
      ['e', toggle],
    ])
    expect(tabsToDelete(selection, tile, 'b')).toEqual(['c', 'e'])
  })

  it('closes nothing when the tile holds an explicit empty selection after ⌘-unselecting the shown tab', () => {
    const tile = tileOf('b')
    const empty = click(tile, [['b', toggle]])
    expect(tabsToDelete(empty, tile, 'b')).toEqual([])
  })

  it('falls back to the focused tab when the selection belongs to another tile', () => {
    const first = tileOf('a', 't1')
    const second = tileOf('x', 't2', ['x', 'y', 'z'])
    const selection = click(second, [['z', toggle]])
    expect(tabsToDelete(selection, first, 'c')).toEqual(['c'])
  })

  it('returns empty when focusedId is null or not in the tile', () => {
    const tile = tileOf('a')
    expect(tabsToDelete(NO_TAB_SELECTION, tile, null)).toEqual([])
    expect(tabsToDelete(NO_TAB_SELECTION, tile, 'missing')).toEqual([])
  })
})

describe('nextFocusedTabAfterDelete', () => {
  it('focuses the surviving tab at the first closed tab’s position', () => {
    const tile = tileOf('a')
    expect(nextFocusedTabAfterDelete(tile, ['b'])).toBe('c')
    expect(nextFocusedTabAfterDelete(tile, ['b', 'c'])).toBe('d')
    expect(nextFocusedTabAfterDelete(tile, ['a', 'd'])).toBe('b')
  })

  it('falls back to the previous surviving tab when closing at the end', () => {
    const tile = tileOf('a')
    expect(nextFocusedTabAfterDelete(tile, ['e'])).toBe('d')
    expect(nextFocusedTabAfterDelete(tile, ['d', 'e'])).toBe('c')
  })

  it('returns null when every tab in the tile closes or nothing in the tile closes', () => {
    const tile = tileOf('a')
    expect(nextFocusedTabAfterDelete(tile, ['a', 'b', 'c', 'd', 'e'])).toBeNull()
    expect(nextFocusedTabAfterDelete(tile, ['missing'])).toBeNull()
  })
})
