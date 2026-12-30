/**
 * A row's status: the chosen bid's word, and the open count, which says the same of a condition
 * with no row read.
 */
import { describe, expect, it } from 'vitest'
import type { TakeoffRow, TakeoffRowBid } from './row'
import {
  bidStanding,
  conditionStatusWord,
  isOpenWord,
  openConditionCount,
  rowStatusWord,
  type TakeoffStatusWord,
} from './row-status'
import { conditionKey } from './row-status'

const row = (more: Partial<TakeoffRow> = {}): TakeoffRow => ({
  id: 'markup:d:m',
  projectId: 'p',
  source: {
    kind: 'measured',
    scope: { id: 'd', kind: 'document' },
    markupId: 'm',
    pageId: 'page',
    zones: [],
  },
  label: 'S-201',
  condition: { id: 'c', name: 'Beam', kind: 'linear' },
  status: 'priced',
  priced: true,
  categories: {},
  measures: {},
  inputs: {},
  ...more,
})

const side = (more: Partial<TakeoffRowBid> = {}): TakeoffRowBid => ({
  rowId: 'markup:d:m',
  bidId: 'b',
  lineId: 'l',
  passId: 'p',
  role: 'base',
  included: true,
  counted: true,
  values: {},
  overrides: {},
  pendingChange: false,
  memberQuantities: {},
  ...more,
})

const blank = { blankSizes: [{ name: 'Width', fieldId: 'w' }] }

describe('a row’s status (WB74)', () => {
  it('with no bid: Ready once priced, else Not priced', () => {
    expect(rowStatusWord(row(), null)).toBe('Ready')
    expect(rowStatusWord(row({ priced: false, status: 'unpriced' }), null)).toBe('Not priced')
  })

  it('with a bid: In bid, Excluded or Not priced, whatever the family has', () => {
    const rows = new Map([['markup:d:m', side()]])
    expect(rowStatusWord(row(), { rows })).toBe('In bid')
    expect(rowStatusWord(row({ id: 'markup:d:other' }), { rows })).toBe('Not priced')
    const out = new Map([['markup:d:m', side({ included: false, counted: false })]])
    expect(rowStatusWord(row(), { rows: out })).toBe('Excluded')
    const role = new Map([['markup:d:m', side({ role: 'excluded', counted: false })]])
    expect(rowStatusWord(row(), { rows: role })).toBe('Excluded')
  })

  it('an option stays in the bid, though its line does not count in the total', () => {
    const rows = new Map([['markup:d:m', side({ role: 'option', counted: false })]])
    expect(rowStatusWord(row(), { rows })).toBe('In bid')
  })

  it('a row the bid reads under another split is in it, with its columns empty', () => {
    const elsewhere = new Set(['markup:d:m'])
    expect(rowStatusWord(row(), { rows: new Map(), elsewhere })).toBe('In bid')
  })

  it('a condition left out of the bid is Excluded, with no line to say so', () => {
    const leftOut = new Set([conditionKey('d', 'c')])
    expect(rowStatusWord(row(), { rows: new Map(), leftOut })).toBe('Excluded')
  })

  it('a blank size wins over every other word (WB77)', () => {
    const rows = new Map([['markup:d:m', side()]])
    expect(rowStatusWord(row(blank), { rows })).toBe('Needs attention')
    expect(rowStatusWord(row(blank), null)).toBe('Needs attention')
    expect(rowStatusWord(row({ ...blank, priced: false }), null)).toBe('Needs attention')
  })

  describe('a row of another estimate’s book (PO26)', () => {
    const otherBooks = new Set(['book-b'])
    const fromB = row({ bookId: 'book-b' })
    const key = conditionKey('d', 'c')

    it('reads Other estimate where it would read Not priced', () => {
      expect(rowStatusWord(fromB, { rows: new Map(), otherBooks })).toBe('Other estimate')
      expect(rowStatusWord(row({ bookId: 'book-a' }), { rows: new Map(), otherBooks })).toBe(
        'Not priced',
      )
      expect(rowStatusWord(row(), { rows: new Map(), otherBooks })).toBe('Not priced')
    })

    it('stays what the bid holds it as, however it holds it (CF7)', () => {
      const rows = new Map([[fromB.id as string, side()]])
      expect(rowStatusWord(fromB, { rows, otherBooks })).toBe('In bid')
      const out = new Map([[fromB.id as string, side({ included: false })]])
      expect(rowStatusWord(fromB, { rows: out, otherBooks })).toBe('Excluded')
      const elsewhere = new Set<string>([fromB.id])
      expect(rowStatusWord(fromB, { rows: new Map(), elsewhere, otherBooks })).toBe('In bid')
      const whole = new Map([[key, true]])
      expect(rowStatusWord(fromB, { rows: new Map(), whole, otherBooks })).toBe('In bid')
      const leftOut = new Set([key])
      expect(rowStatusWord(fromB, { rows: new Map(), leftOut, otherBooks })).toBe('Excluded')
    })

    it('gives way to a blank size, and means nothing with no bid', () => {
      const blankRow = { ...fromB, ...blank }
      expect(rowStatusWord(blankRow, { rows: new Map(), otherBooks })).toBe('Needs attention')
      expect(rowStatusWord(fromB, null)).toBe('Ready')
    })

    it('bidStanding carries the bid’s answer', () => {
      const standing = bidStanding({ rows: [], otherBooks: ['book-b'] })
      expect(rowStatusWord(fromB, standing)).toBe('Other estimate')
    })

    it('bidStanding adds up a row that several lines of the bid price', () => {
      const rows = [
        side({ lineId: 'forms', amount: 600 }),
        side({ lineId: 'concrete', amount: 300, included: false, counted: false }),
        side({ lineId: 'rebar' }),
      ]
      const held = bidStanding({ rows }).rows.get(rows[0]!.rowId)
      expect(held).toMatchObject({ lineId: 'forms', amount: 900, included: true, counted: true })
    })
  })

  it('a hand row or an extra reads as any other row', () => {
    expect(rowStatusWord(row({ status: 'hand' }), null)).toBe('Ready')
    expect(rowStatusWord(row({ status: 'extra', priced: false }), null)).toBe('Not priced')
  })
})

describe('a condition’s word, from its rows', () => {
  it('takes the row that most needs a person', () => {
    expect(conditionStatusWord(['In bid', 'Not priced', 'Needs attention'])).toBe('Needs attention')
    expect(conditionStatusWord(['In bid', 'Not priced'])).toBe('Not priced')
    expect(conditionStatusWord(['Excluded', 'In bid'])).toBe('In bid')
    expect(conditionStatusWord(['Excluded', 'Excluded'])).toBe('Excluded')
    expect(conditionStatusWord(['Ready'])).toBe('Ready')
    // PO26: what the bid holds of a condition reads first; what is another estimate's asks nothing.
    expect(conditionStatusWord(['Other estimate', 'Not priced'])).toBe('Not priced')
    expect(conditionStatusWord(['Other estimate', 'In bid'])).toBe('In bid')
    expect(conditionStatusWord(['Other estimate', 'Excluded'])).toBe('Other estimate')
    expect(conditionStatusWord([])).toBeNull()
  })

  it('is open only on the two words that ask for work', () => {
    const words: TakeoffStatusWord[] = [
      'Needs attention',
      'Not priced',
      'In bid',
      'Excluded',
      'Other estimate',
      'Ready',
    ]
    expect(words.filter(isOpenWord)).toEqual(['Needs attention', 'Not priced'])
  })
})

describe('the open count (WB74)', () => {
  const standing = (id: string, more = {}) => ({
    scopeId: 'd',
    conditionId: id,
    rows: 3,
    priced: true,
    blank: false,
    ...more,
  })
  const element = {
    standing: [
      standing('in-bid'),
      standing('blank', { blank: true }),
      standing('no-pricing', { priced: false }),
      standing('left-out'),
      standing('new-row'),
    ],
  }
  const reads = [
    { scopeId: 'd', conditionId: 'in-bid', rows: 3 },
    { scopeId: 'd', conditionId: 'blank', rows: 3 },
    { scopeId: 'd', conditionId: 'new-row', rows: 2 },
  ]

  it('with no bid: conditions with a blank size or no pricing', () => {
    expect(openConditionCount(element, null)).toBe(2)
  })

  it('with a bid: conditions with a row it does not read, left out or not', () => {
    const bid = { conditionReads: reads, leftOut: [{ scopeId: 'd', conditionId: 'left-out' }] }
    // Blank, no pricing (no line) and the new row's; In bid and Left out are not open.
    expect(openConditionCount(element, bid)).toBe(3)
  })

  describe('of another estimate’s book (PO26)', () => {
    const otherBooks = ['book-b']
    const of = (more = {}) => ({ standing: [standing('c', { bookId: 'book-b', ...more })] })
    const reading = (rows: number) => ({
      conditionReads: [{ scopeId: 'd', conditionId: 'c', rows }],
    })

    it('is no open work, read or not, and says what the rows’ words say', () => {
      expect(openConditionCount(of(), { otherBooks })).toBe(0)
      expect(openConditionCount(of(), { ...reading(2), otherBooks })).toBe(0)
      const source = row({ bookId: 'book-b' })
      expect(rowStatusWord(source, { rows: new Map(), otherBooks: new Set(otherBooks) })).toBe(
        'Other estimate',
      )
      expect(isOpenWord('Other estimate')).toBe(false)
    })

    it('stays open with a blank size, with a book of the bid’s own, and with no bid', () => {
      expect(openConditionCount(of({ blank: true }), { otherBooks })).toBe(1)
      expect(openConditionCount(of({ bookId: 'book-a' }), { otherBooks })).toBe(1)
      expect(openConditionCount(of({ bookId: undefined }), { otherBooks })).toBe(1)
      expect(openConditionCount(of({ priced: false }), null)).toBe(1)
      expect(openConditionCount(of(), null)).toBe(0)
    })
  })
})
