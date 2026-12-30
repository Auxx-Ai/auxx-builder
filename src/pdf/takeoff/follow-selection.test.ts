import { describe, expect, it } from 'vitest'
import { familyTreeRows } from '../../takeoff/family-label'
import { followTarget, foldersToOpen } from './follow-selection'

const condition = (id: string, depth = 0) => ({ kind: 'condition' as const, id, depth })
const folder = (id: string, depth = 0) => ({ kind: 'folder' as const, id, depth })

describe('followTarget', () => {
  const markups = [
    { id: 'wall-1', typeId: 'walls' },
    { id: 'wall-2', typeId: 'walls' },
    { id: 'slab-1', typeId: 'slabs' },
    { id: 'door-1', typeId: 'doors' },
    { id: 'length-1', typeId: 'length-dimensions' },
    { id: 'note-1' },
  ]
  const shownRows = [
    condition('doors'),
    folder('concrete'),
    condition('slabs', 1),
    condition('walls', 1),
  ]
  const target = (
    selectedIds: readonly string[],
    inView: readonly string[] = [],
    rows = shownRows,
  ) =>
    followTarget({
      selectedIds,
      markups,
      shownRows: rows,
      isInView: (id) => inView.includes(id),
    })

  it('goes to the condition of one object', () => {
    expect(target(['wall-1'])).toBe('walls')
  })

  it('names the condition of an object in view too (the scroll leaves it alone)', () => {
    expect(target(['wall-1'], ['walls'])).toBe('walls')
  })

  it('goes to one condition for several objects of it', () => {
    expect(target(['wall-1', 'wall-2'], ['walls'])).toBe('walls')
  })

  it('goes to the first in list order with several conditions, none in view', () => {
    expect(target(['wall-1', 'slab-1', 'door-1'])).toBe('doors')
    expect(target(['wall-1', 'slab-1'])).toBe('slabs')
  })

  it('stays with several conditions when any is in view', () => {
    expect(target(['wall-1', 'door-1'], ['walls'])).toBeNull()
  })

  it('ignores objects with no condition row', () => {
    expect(target(['length-1'])).toBeNull()
    expect(target(['note-1'])).toBeNull()
    expect(target(['length-1', 'wall-1'])).toBe('walls')
  })

  it('ignores a selected id with no markup, and an empty selection', () => {
    expect(target(['gone'])).toBeNull()
    expect(target([])).toBeNull()
  })

  it('has no target in a row hidden by the search or a filter', () => {
    const narrowed = shownRows.filter((row) => row.id !== 'walls')
    expect(target(['wall-1'], [], narrowed)).toBeNull()
    expect(target(['wall-1', 'slab-1'], [], narrowed)).toBe('slabs')
  })

  it('does not take a folder with the same id for a condition', () => {
    expect(target(['wall-1'], [], [folder('walls')])).toBeNull()
  })
})

describe('foldersToOpen', () => {
  const allClosed = () => false

  const nested = [
    condition('top'),
    folder('a'),
    condition('in-a', 1),
    folder('b', 1),
    condition('in-b-first', 2),
    folder('c', 2),
    condition('in-c', 3),
    condition('in-b-last', 2),
    folder('d', 1),
    condition('in-d', 2),
  ]

  it('has none for a row at the top level', () => {
    expect(foldersToOpen(nested, 'top', allClosed)).toEqual([])
  })

  it('reads nested folders, outermost first', () => {
    expect(foldersToOpen(nested, 'in-c', allClosed)).toEqual(['a', 'b', 'c'])
  })

  it('skips a closed sibling folder and its rows on the way up', () => {
    expect(foldersToOpen(nested, 'in-b-last', allClosed)).toEqual(['a', 'b'])
    expect(foldersToOpen(nested, 'in-d', allClosed)).toEqual(['a', 'd'])
  })

  it('leaves out the folders already open', () => {
    expect(foldersToOpen(nested, 'in-c', (id) => id !== 'b')).toEqual(['b'])
    expect(foldersToOpen(nested, 'in-c', () => true)).toEqual([])
  })

  it('has none for a row not listed', () => {
    expect(foldersToOpen(nested, 'gone', allClosed)).toEqual([])
  })

  it('opens the row a tab is drawn as with its family, not the tab', () => {
    // A tab holding only a family of its name: the rows as `familyTreeRows` draws them.
    const drawn = familyTreeRows(
      [
        { kind: 'folder' as const, id: 'tab', name: 'Concrete', parentId: null, depth: 0 },
        { kind: 'folder' as const, id: 'family', name: 'Concrete', parentId: 'tab', depth: 1 },
        { kind: 'condition' as const, id: 'size', name: '200', parentId: 'family', depth: 2 },
      ],
      { hidden: new Set(), merged: new Map([['tab', 'family']]) },
      (row) => row.name,
    )
    expect(foldersToOpen(drawn, 'size', allClosed)).toEqual(['family'])
  })
})
