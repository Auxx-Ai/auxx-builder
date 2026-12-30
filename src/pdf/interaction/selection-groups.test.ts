import { describe, expect, it } from 'vitest'
import type { GroupRecords } from '../commands/group-rules'
import { leaveEditGroupFor } from './page-interactions'
import { createPdfSelectionStore, mergePickedSelection } from './selection'

/** a, b in g1; g1 and c in g2 (top); d loose. */
const records: GroupRecords = {
  groups: [
    { id: 'g2', pageId: 'p', name: 'Tower', rotationDeg: 0 },
    { id: 'g1', pageId: 'p', name: 'Group', parentGroupId: 'g2', rotationDeg: 0 },
  ],
  markups: [
    { id: 'a', groupId: 'g1' },
    { id: 'b', groupId: 'g1' },
    { id: 'c', groupId: 'g2' },
    { id: 'd' },
  ],
}

describe('picks select groups as one', () => {
  it('widens picks to their units and toggles a unit whole', () => {
    const store = createPdfSelectionStore()
    store.setGroupRecords(records)
    store.selectPicked(['b'])
    expect(store.get().ids).toEqual(['a', 'b', 'c'])
    store.selectPicked(['d'], 'add')
    expect(store.get().ids).toEqual(['a', 'b', 'c', 'd'])
    store.selectPicked(['c'], 'toggle')
    expect(store.get().ids).toEqual(['d'])
    store.select(['a'])
    expect(store.get().ids).toEqual(['a'])
    expect(mergePickedSelection(['a'], ['a'], 'toggle', () => ['a', 'b'])).toEqual(['a', 'b'])
  })

  it('without records a pick is the markup alone', () => {
    const store = createPdfSelectionStore()
    store.selectPicked(['a'])
    expect(store.get().ids).toEqual(['a'])
  })
})

describe('Edit group', () => {
  it('selects inside the edited group and leaves one level at a time', () => {
    const store = createPdfSelectionStore()
    store.setGroupRecords(records)
    store.selectPicked(['a'])
    expect(store.unitGroupOf('a')).toBe('g2')
    store.editGroup('g2')
    expect(store.get()).toMatchObject({ ids: [], editGroupId: 'g2' })
    store.selectPicked(['a'])
    expect(store.get().ids).toEqual(['a', 'b'])
    expect(store.inEditedGroup('c')).toBe(true)
    expect(store.inEditedGroup('d')).toBe(false)
    store.editGroup('g1')
    store.selectPicked(['a'])
    expect(store.get().ids).toEqual(['a'])
    expect(store.leaveEditGroup()).toBe(true)
    expect(store.get()).toMatchObject({ ids: ['a', 'b'], editGroupId: 'g2' })
    expect(store.leaveEditGroup()).toBe(true)
    expect(store.get()).toMatchObject({ ids: ['a', 'b', 'c'], editGroupId: null })
    expect(store.leaveEditGroup()).toBe(false)
  })

  it('a pick outside leaves Edit group; a gone group ends it', () => {
    const store = createPdfSelectionStore()
    store.setGroupRecords(records)
    store.editGroup('g1')
    leaveEditGroupFor(store, 'c')
    expect(store.get().editGroupId).toBe('g2')
    leaveEditGroupFor(store, 'd')
    expect(store.get().editGroupId).toBeNull()
    store.editGroup('g1')
    store.setGroupRecords({ groups: [], markups: [{ id: 'a' }] })
    expect(store.get().editGroupId).toBeNull()
  })
})
