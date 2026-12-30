/** Draw order commands. */
import { describe, expect, it } from 'vitest'
import { PdfHistory } from './history'
import {
  arrangeAvailability,
  arrangePdfMarkups,
  PDF_ARRANGE_COMMANDS,
  type PdfArrangeCommand,
} from './arrange'
import { deletePdfMarkups } from './markups'
import { markupHistory, testRectangle } from './test-fixtures'

/** A 40 × 20 mm rectangle centered at `x`: boxes `x` apart by less than about 40 overlap. */
function box(id: string, x: number, pageId = 'page-1', locked = false) {
  const markup = testRectangle(id)
  markup.locked = locked
  if (markup.kind === 'rectangle') markup.geometry.box.center = { x, y: 100 }
  markup.pageId = pageId
  return markup
}

/** A history of the markups with the group `G` (page 1) holding those whose id is in `members`. */
function withGroup(markups: ReturnType<typeof box>[], members: string[]): PdfHistory {
  const document = structuredClone(markupHistory(markups).document)
  document.records.groups.push({ id: 'G', pageId: 'page-1', name: 'Group', rotationDeg: 0 })
  for (const m of document.records.markups) if (members.includes(m.id)) m.groupId = 'G'
  return new PdfHistory(document)
}

const ids = (history: PdfHistory) => history.document.records.markups.map((m) => m.id)
const run = (history: PdfHistory, selected: string[], command: PdfArrangeCommand) =>
  arrangePdfMarkups(history, selected, command)

describe('arrange: front and back', () => {
  it('brings to front and sends to back, keeping the selection order', () => {
    const history = markupHistory([box('a', 0), box('b', 100), box('c', 200), box('d', 300)])
    expect(run(history, ['b', 'a'], 'front').status).toBe('committed')
    expect(ids(history)).toEqual(['c', 'd', 'a', 'b'])
    expect(run(history, ['d', 'c'], 'back').status).toBe('rejected')
    expect(run(history, ['b'], 'back').status).toBe('committed')
    expect(ids(history)).toEqual(['b', 'c', 'd', 'a'])
  })

  it('undoes in one step', () => {
    const history = markupHistory([box('a', 0), box('b', 100)])
    run(history, ['a'], 'front')
    expect(ids(history)).toEqual(['b', 'a'])
    history.undo()
    expect(ids(history)).toEqual(['a', 'b'])
  })
})

describe('arrange: forward and backward step past overlapping markups', () => {
  it('moves just above the nearest overlapping markup above, skipping those that do not overlap', () => {
    // a overlaps c (10 apart) but not b (100 apart).
    const history = markupHistory([box('a', 0), box('b', 100), box('c', 10), box('d', 200)])
    expect(run(history, ['a'], 'forward').status).toBe('committed')
    expect(ids(history)).toEqual(['b', 'c', 'a', 'd'])
    expect(run(history, ['a'], 'backward').status).toBe('committed')
    expect(ids(history)).toEqual(['b', 'a', 'c', 'd'])
  })

  it('moves several selected markups as a block, past the next unselected overlap', () => {
    const history = markupHistory([box('a', 0), box('b', 5), box('c', 10), box('d', 15)])
    run(history, ['a', 'b'], 'forward')
    expect(ids(history)).toEqual(['c', 'a', 'b', 'd'])
    run(history, ['b', 'a'], 'forward')
    expect(ids(history)).toEqual(['c', 'd', 'a', 'b'])
    run(history, ['a', 'b'], 'backward')
    expect(ids(history)).toEqual(['c', 'a', 'b', 'd'])
  })

  it('does nothing and refuses when nothing overlaps in that direction', () => {
    const history = markupHistory([box('a', 0), box('b', 300), box('c', 10)])
    expect(run(history, ['b'], 'forward').status).toBe('rejected')
    expect(run(history, ['c'], 'forward').status).toBe('rejected')
    expect(ids(history)).toEqual(['a', 'b', 'c'])
  })
})

describe('arrange: groups', () => {
  function grouped() {
    return withGroup(
      [box('a', 0), box('g1', 5), box('b', 100), box('g2', 8), box('c', 12)],
      ['g1', 'g2'],
    )
  }

  it('moves a group as one block with its inner order', () => {
    const history = grouped()
    run(history, ['g2'], 'front')
    expect(ids(history)).toEqual(['a', 'b', 'c', 'g1', 'g2'])
    run(history, ['g1'], 'back')
    expect(ids(history)).toEqual(['g1', 'g2', 'a', 'b', 'c'])
  })

  it('steps a group past the nearest overlapping markup', () => {
    const history = grouped()
    run(history, ['g1'], 'forward')
    // The group overlaps c; b is skipped.
    expect(ids(history)).toEqual(['a', 'b', 'c', 'g1', 'g2'])
  })

  it('steps a markup past a whole unselected group, never splitting it', () => {
    const history = grouped()
    run(history, ['a'], 'forward')
    expect(ids(history)).toEqual(['g1', 'b', 'g2', 'a', 'c'])
  })
})

describe('arrange: locked markups', () => {
  it('moves the unlocked ones and leaves the locked in place', () => {
    const history = markupHistory([box('a', 0, 'page-1', true), box('b', 5), box('c', 10)])
    expect(run(history, ['a', 'b'], 'front').status).toBe('committed')
    expect(ids(history)).toEqual(['a', 'c', 'b'])
  })

  it('refuses when every selected markup is locked, and passes locked ones by', () => {
    const history = markupHistory([box('a', 0, 'page-1', true), box('b', 5)])
    expect(run(history, ['a'], 'front').status).toBe('rejected')
    run(history, ['b'], 'back')
    expect(ids(history)).toEqual(['b', 'a'])
  })

  it('does not move a group with a locked member', () => {
    const history = withGroup(
      [box('g1', 0), box('g2', 5, 'page-1', true), box('c', 10)],
      ['g1', 'g2'],
    )
    expect(run(history, ['g1'], 'front').status).toBe('rejected')
  })
})

describe('arrange: several pages', () => {
  it('acts per page and keeps the other pages in their places', () => {
    const history = markupHistory([
      box('a', 0),
      box('p', 0, 'page-2'),
      box('b', 5),
      box('q', 5, 'page-2'),
    ])
    run(history, ['a', 'p'], 'front')
    expect(ids(history)).toEqual(['b', 'q', 'a', 'p'])
    run(history, ['a', 'p'], 'back')
    expect(ids(history)).toEqual(['a', 'p', 'b', 'q'])
  })
})

describe('arrangeAvailability', () => {
  it('names why a command is not offered', () => {
    const history = markupHistory([box('a', 0), box('b', 300), box('c', 10)])
    const { document } = history
    expect(arrangeAvailability(document, [])).toEqual({
      front: 'Nothing selected',
      forward: 'Nothing selected',
      backward: 'Nothing selected',
      back: 'Nothing selected',
    })
    expect(arrangeAvailability(document, ['c'])).toEqual({
      front: 'Already at the front',
      forward: 'Already at the front',
      backward: null,
      back: null,
    })
    expect(arrangeAvailability(document, ['a'])).toEqual({
      front: null,
      forward: null,
      backward: 'Already at the back',
      back: 'Already at the back',
    })
    expect(arrangeAvailability(document, ['b'])).toEqual({
      front: null,
      forward: 'Nothing overlaps above',
      backward: 'Nothing overlaps below',
      back: null,
    })
  })

  it('reports locked selections and offers what an unlocked one can do', () => {
    const history = markupHistory([box('a', 0, 'page-1', true), box('b', 5)])
    const locked = arrangeAvailability(history.document, ['a'])
    for (const command of PDF_ARRANGE_COMMANDS)
      expect(locked[command]).toBe('The selected markups are locked')
    expect(arrangeAvailability(history.document, ['a', 'b']).back).toBeNull()
  })

  it('agrees with the command: a command offered commits, one refused does not', () => {
    for (const command of PDF_ARRANGE_COMMANDS) {
      const history = markupHistory([box('a', 0), box('b', 5), box('c', 300)])
      const why = arrangeAvailability(history.document, ['b'])[command]
      expect(run(history, ['b'], command).status).toBe(why ? 'rejected' : 'committed')
    }
  })
})

describe('saved order and undo of delete', () => {
  it('puts a deleted markup back at its place', () => {
    const history = markupHistory([box('a', 0), box('b', 5), box('c', 10)])
    deletePdfMarkups(history, ['b'])
    expect(ids(history)).toEqual(['a', 'c'])
    history.undo()
    expect(ids(history)).toEqual(['a', 'b', 'c'])
  })
})
