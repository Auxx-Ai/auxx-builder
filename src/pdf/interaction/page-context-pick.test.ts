import { describe, expect, it } from 'vitest'
import type { GroupRecords } from '../commands/group-rules'
import { testLine, testMarkup } from '../commands/test-fixtures'
import { plainTextFrame } from '../model/markup'
import { contextLeaderAt, contextPick } from './page-context-pick'
import { createPdfSelectionStore } from './selection'

/** a, b in g1; c, d loose. */
const records: GroupRecords = {
  groups: [{ id: 'g1', pageId: 'p', name: 'Group', rotationDeg: 0 }],
  markups: [{ id: 'a', groupId: 'g1' }, { id: 'b', groupId: 'g1' }, { id: 'c' }, { id: 'd' }],
}
const store = (ids: readonly string[] = []) => {
  const selection = createPdfSelectionStore()
  selection.setGroupRecords(records)
  selection.select(ids)
  return selection
}

describe('the right-click pick', () => {
  it('a markup outside the selection replaces it', () => {
    const selection = store(['c'])
    expect(contextPick(selection, 'd')).toBe('markups')
    expect(selection.get().ids).toEqual(['d'])
  })

  it('a markup inside the selection keeps it, so the menu acts on all of it', () => {
    const selection = store(['c', 'd'])
    const before = selection.get()
    expect(contextPick(selection, 'd')).toBe('markups')
    expect(selection.get()).toBe(before)
  })

  it('an empty place clears the selection and gives the page menu', () => {
    const selection = store(['c', 'd'])
    expect(contextPick(selection, null)).toBe('page')
    expect(selection.get().ids).toEqual([])
    expect(contextPick(selection, null)).toBe('page')
  })

  it('a group’s markup selects its group as one', () => {
    const selection = store()
    contextPick(selection, 'a')
    expect(selection.get().ids).toEqual(['a', 'b'])
  })

  it('inside Edit group a markup of the group is picked alone; one outside leaves Edit group', () => {
    const selection = store()
    selection.editGroup('g1')
    contextPick(selection, 'b')
    expect(selection.get()).toMatchObject({ ids: ['b'], editGroupId: 'g1' })
    contextPick(selection, 'c')
    expect(selection.get().ids).toEqual(['c'])
    expect(selection.get().editGroupId ?? null).toBeNull()
  })

  it('an empty place inside Edit group clears the selection and stays in it', () => {
    const selection = store()
    selection.editGroup('g1', ['a'])
    expect(contextPick(selection, null)).toBe('page')
    expect(selection.get()).toMatchObject({ ids: [], editGroupId: 'g1' })
  })

  it('a segment of a Linear string outside the selection selects the string (DL5)', () => {
    const selection = store(['c'])
    contextPick(selection, 'd', false, ['d', 'c'])
    expect(selection.get().ids).toEqual(['d', 'c'])
    // Inside the selection (a segment Tab picked), the selection stays.
    selection.select(['d'])
    contextPick(selection, 'd', false, ['d', 'c'])
    expect(selection.get().ids).toEqual(['d'])
  })

  it('a link outside the selection gets the link menu and is not selected (PDF-5, L2)', () => {
    const selection = store(['c'])
    const before = selection.get()
    expect(contextPick(selection, 'd', true)).toBe('link')
    expect(selection.get()).toBe(before)
    // A selected link is the selection's: the markup menu, with its link entries.
    expect(contextPick(selection, 'c', true)).toBe('markups')
    expect(selection.get().ids).toEqual(['c'])
  })
})

describe('the leader under a right-click (pdf-callout-leaders.md, L7)', () => {
  const callout = testMarkup(
    'callout',
    {
      box: { center: { x: 50, y: 50 }, widthMm: 20, heightMm: 10, rotationDeg: 0 },
      ...plainTextFrame('A'),
      leaders: [{ side: 'right', knee: { x: 66, y: 50 }, tips: [{ x: 90, y: 50 }] }],
    },
    'c',
  )

  it('reports the selected text box’s or callout’s leader near the point', () => {
    expect(contextLeaderAt(['c'], [callout], { x: 80, y: 50.3 }, 0.5)).toEqual({
      markupId: 'c',
      side: 'right',
      tip: 0,
    })
    // Off the leader, another selection, several markups or another kind: none.
    expect(contextLeaderAt(['c'], [callout], { x: 50, y: 50 }, 0.5)).toBeNull()
    expect(contextLeaderAt(['x'], [callout], { x: 80, y: 50 }, 0.5)).toBeNull()
    expect(contextLeaderAt(['c', 'x'], [callout], { x: 80, y: 50 }, 0.5)).toBeNull()
    expect(contextLeaderAt(['l'], [testLine('l')], { x: 20, y: 10 }, 0.5)).toBeNull()
  })
})
