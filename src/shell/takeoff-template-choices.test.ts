/** The templates a project can pick, by trade. */
import { describe, expect, it } from 'vitest'
import {
  defaultTemplatePicks,
  newProjectTemplatesOf,
  readNewProjectDefaults,
  starterChoiceKey,
  templateChoicesByTrade,
  templateCountsText,
  tradeEstimateName,
  writeNewProjectDefaults,
} from './takeoff-template-choices'

const choices = [
  { bookId: 'a', bookName: 'Concrete 2026', trade: 'Concrete' },
  { bookId: 'b', bookName: 'Concrete old', trade: 'concrete' },
  { bookId: 'c', bookName: 'Masonry', trade: 'Masonry' },
  { bookId: 'd', bookName: 'House rates' },
  {
    bookId: starterChoiceKey('concrete'),
    bookName: 'Concrete',
    trade: 'Concrete',
    starterId: 'concrete',
  },
]

describe('newProjectTemplatesOf (estimate-flow.md, EF1 to EF3; new-project-templates.md, NP2)', () => {
  it('names an estimate by its trade, or its book with no trade', () => {
    expect(tradeEstimateName(' 755 Fig ', choices[0]!)).toBe('755 Fig Concrete estimate')
    expect(tradeEstimateName('755 Fig', choices[3]!)).toBe('755 Fig House rates estimate')
  })

  it('is each trade’s pick, with an estimate where the trade is switched on', () => {
    const picks = { concrete: 'b', masonry: 'c', d: 'd' }
    expect(
      newProjectTemplatesOf('755 Fig', choices, picks, { concrete: true, masonry: false, d: true }),
    ).toEqual([
      { bookId: 'b', name: 'Concrete old', estimateName: '755 Fig Concrete estimate' },
      { bookId: 'c', name: 'Masonry' },
      { bookId: 'd', name: 'House rates', estimateName: '755 Fig House rates estimate' },
    ])
  })

  it('asks for a starter by its id, not as a book', () => {
    expect(
      newProjectTemplatesOf(
        '755 Fig',
        choices,
        { concrete: starterChoiceKey('concrete') },
        { concrete: true },
      ),
    ).toEqual([
      { starterId: 'concrete', name: 'Concrete', estimateName: '755 Fig Concrete estimate' },
    ])
  })

  it('takes nothing for a trade with no pick, switched on or not', () => {
    expect(newProjectTemplatesOf('755 Fig', choices, { concrete: '' }, { concrete: true })).toEqual(
      [],
    )
  })
})

describe('the default (new-project-templates.md, NP3)', () => {
  const storage = () => {
    const held = new Map<string, string>()
    return {
      getItem: (key: string) => held.get(key) ?? null,
      setItem: (key: string, value: string) => void held.set(key, value),
    }
  }

  it('is none until a project was made, then the books it started with, each once', () => {
    const store = storage()
    expect(readNewProjectDefaults(store)).toEqual([])
    writeNewProjectDefaults(['a', 'c', 'a'], store)
    expect(readNewProjectDefaults(store)).toEqual(['a', 'c'])
    writeNewProjectDefaults([], store)
    expect(readNewProjectDefaults(store)).toEqual([])
  })

  it('reads an unreadable value as none', () => {
    const store = storage()
    store.setItem('auxx-new-project-templates-v1', '{"not":"a list"}')
    expect(readNewProjectDefaults(store)).toEqual([])
  })

  it('picks the defaults still on offer, one per trade, and never a starter', () => {
    expect(defaultTemplatePicks(choices, ['gone', 'b', 'a', 'd'])).toEqual({
      concrete: 'b',
      d: 'd',
    })
    expect(defaultTemplatePicks(choices, [starterChoiceKey('concrete')])).toEqual({})
    expect(defaultTemplatePicks(choices, [])).toEqual({})
  })
})

describe('templateChoicesByTrade', () => {
  it('groups by trade folded, with a book of no trade on its own', () => {
    const groups = templateChoicesByTrade([
      { bookId: 'a', bookName: 'A', trade: 'Drywall' },
      { bookId: 'b', bookName: 'B' },
      { bookId: 'c', bookName: 'C', trade: ' DRYWALL ' },
      { bookId: 'd', bookName: 'D' },
    ])
    expect(groups.map(({ label, choices }) => [label, choices.map((c) => c.bookId)])).toEqual([
      ['Drywall', ['a', 'c']],
      ['No trade', ['b']],
      ['No trade', ['d']],
    ])
  })
})

describe('templateCountsText', () => {
  it('reads the totals, one and many', () => {
    expect(templateCountsText({ tabs: 9, families: 23 })).toBe('9 tabs, 23 families')
    expect(templateCountsText({ tabs: 1, families: 1 })).toBe('1 tab, 1 family')
  })
})
