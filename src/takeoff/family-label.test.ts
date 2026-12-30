/** How a family reads (WB75): labels, the trade with two templates, the tree a person sees. */
import { describe, expect, it } from 'vitest'
import type { TakeoffBookTemplate } from './contract/template'
import {
  type FamilyFolder,
  familyLabel,
  familyNamesOf,
  familyPickerFamilies,
  familyTree,
  familyTreeRows,
  NO_FAMILY_NAMES,
  shownFamilyName,
  templateUsedByRows,
} from './family-label'
import { DEFAULT_FORMAT } from '../ui/grid/fields'
import type { TakeoffHostLine } from './host-lines'
import { blockGrid } from './summary-tab'
import type { SummaryBlock } from './summary-model'

/** The Trade field 755 Fig's book held. */
const FIG_TRADE = 'Cast-in-place concrete (self-performed, with rebar and PT subcontracted)'

const book = (bookId: string, trade?: string): TakeoffBookTemplate => ({
  bookId,
  bookName: `Book ${bookId}`,
  ...(trade ? { trade } : {}),
  revision: 'r1',
  template: {
    groups: [
      {
        id: `${bookId}-beams`,
        name: 'Beams',
        columns: { order: [], hidden: [] },
        summaryBlock: {},
        families: [
          { id: `${bookId}-beam`, name: 'Beams', families: [] },
          { id: `${bookId}-pt`, name: 'PT decks', families: [] },
        ],
      },
    ],
    tables: [],
    summary: {},
  },
})

const link = (bookId: string, templateId: string) => ({ templateLink: { bookId, templateId } })

/** 755 Fig: a plain Beams, the template's tab beside it under a bracket, its family inside. */
const fig: FamilyFolder[] = [
  { id: 'plain', name: 'Beams', parentId: null },
  { id: 'tab', name: `Beams (${FIG_TRADE})`, parentId: null, ...link('a', 'a-beams') },
  { id: 'family', name: 'Beams', parentId: 'tab', family: true, ...link('a', 'a-beam') },
  { id: 'decks', name: 'Decks', parentId: null },
  { id: 'pt', name: 'PT decks', parentId: 'decks', family: true },
]

describe('a family’s label (WB75)', () => {
  const names = familyNamesOf([book('a', FIG_TRADE)])

  it('reads the book’s name with no bracket, and a tab and family of one name once', () => {
    expect(familyLabel(fig, 'family', names)).toBe('Beams')
    expect(familyLabel(fig, 'tab', names)).toBe('Beams')
  })

  it('reads a path with >', () => {
    expect(familyLabel(fig, 'pt', names)).toBe('Decks > PT decks')
  })

  it('never reads an unread book’s saved bracket as gone', () => {
    expect(familyLabel(fig, 'family')).toBe(`Beams (${FIG_TRADE}) > Beams`)
  })

  it('shows no trade with one template, and a short one with two (WB36, WB44)', () => {
    expect(familyLabel(fig, 'family', names)).not.toContain('Cast-in-place')
    const two = familyNamesOf([book('a', FIG_TRADE), book('b', 'Drywall')])
    expect(familyLabel(fig, 'family', two)).toBe('Beams (Cast-in-place concrete)')
    expect(familyLabel(fig, 'pt', two)).toBe('Decks > PT decks')
  })

  it('says a book’s name for a template with no trade', () => {
    const two = familyNamesOf([book('a'), book('b', 'Drywall')])
    expect(familyLabel(fig, 'family', two)).toBe('Beams (Book a)')
  })

  it('keeps a name a person gave after it landed', () => {
    const renamed = { name: 'Precast beams', ...link('a', 'a-beams') }
    expect(shownFamilyName(renamed, names)).toBe('Precast beams')
  })

  it('strips a numbered landing and a PDF’s copy, and nothing else in brackets', () => {
    expect(shownFamilyName({ name: 'Beams (Drywall) 2', ...link('a', 'a-beams') }, names)).toBe(
      'Beams',
    )
    expect(shownFamilyName({ name: 'Beams (project)', ...link('a', 'a-beams') }, names)).toBe(
      'Beams',
    )
    expect(shownFamilyName({ name: 'Slab (on grade)' }, names)).toBe('Slab (on grade)')
    expect(shownFamilyName({ name: 'Slab (on grade)' }, NO_FAMILY_NAMES)).toBe('Slab (on grade)')
  })
})

describe('the tree a person sees (WB75)', () => {
  const names = familyNamesOf([book('a', FIG_TRADE)])
  const none = () => false

  it('draws a tab and its family of one name as one row, and leaves out what a match emptied', () => {
    const tree = familyTree(fig, none, names)
    expect([...tree.hidden]).toEqual(['plain'])
    expect([...tree.merged]).toEqual([['tab', 'family']])
  })

  it('keeps a family that holds a condition, however it reads', () => {
    expect(familyTree(fig, (id) => id === 'plain', names).hidden.size).toBe(0)
  })

  it('keeps a tab holding a condition or a second family', () => {
    expect(familyTree(fig, (id) => id === 'tab', names).merged.size).toBe(0)
    const more = [...fig, { id: 'x', name: 'Extras', parentId: 'tab' }]
    expect(familyTree(more, none, names).merged.size).toBe(0)
  })

  it('moves what sat under a merged tab up a level, and keeps its order', () => {
    const rows = [
      { id: 'tab', parentId: null, depth: 0, name: 'tab' },
      { id: 'family', parentId: 'tab', depth: 1, name: 'family' },
      { id: 'b5', parentId: 'family', depth: 2, name: 'Beam B5' },
      { id: 'plain', parentId: null, depth: 0, name: 'plain' },
    ]
    const shown = familyTreeRows(rows, familyTree(fig, none, names), (row) => row.name)
    expect(shown.map(({ id, parentId, depth }) => [id, parentId, depth])).toEqual([
      ['family', null, 0],
      ['b5', 'family', 1],
    ])
  })
})

describe('Used by in a template (owner, November 3)', () => {
  const group = (id: string, name: string, families: { id: string; name: string }[]) => ({
    id,
    name,
    columns: { order: [], hidden: [] },
    summaryBlock: {},
    families: families.map((family) => ({ ...family, families: [] })),
  })

  it('a tab holding only a family of its name is one row for both ids', () => {
    const template = {
      ...book('a').template,
      groups: [
        group('g-beams', 'Beams', [{ id: 'f-beams', name: 'beams' }]),
        group('g-walls', 'Walls', [
          { id: 'f-cip', name: 'CIP' },
          { id: 'f-shot', name: 'Shotcrete' },
        ]),
      ],
    }
    expect(templateUsedByRows(template)).toEqual([
      { id: 'g-beams', name: 'Beams', path: 'Beams', ids: ['g-beams', 'f-beams'] },
      { id: 'g-walls', name: 'Walls', path: 'Walls' },
      { id: 'f-cip', name: 'CIP', path: 'Walls > CIP' },
      { id: 'f-shot', name: 'Shotcrete', path: 'Walls > Shotcrete' },
    ])
  })

  it('a tab holding more than its family of one name keeps its rows', () => {
    expect(templateUsedByRows(book('a').template).map((row) => row.ids ?? row.id)).toEqual([
      'a-beams',
      'a-beam',
      'a-pt',
    ])
  })
})

describe('familyPickerFamilies', () => {
  it('splits a label into its path and leaf, with no “not priced yet” note (WE23)', () => {
    expect(
      familyPickerFamilies([
        { id: 'a', name: 'Walls' },
        { id: 'b', name: 'Walls > CIP walls' },
        { id: 'c', name: 'Decks > PT decks > Level 2' },
      ]),
    ).toEqual([
      { id: 'a', name: 'Walls', path: [] },
      { id: 'b', name: 'CIP walls', path: ['Walls'] },
      { id: 'c', name: 'Level 2', path: ['Decks', 'PT decks'] },
    ])
  })
})

describe('summary-tab', () => {
  const row = (id: string): SummaryBlock['rows'][number] => ({
    id,
    name: id,
    unit: 'sf',
    cells: {},
    total: 1,
    noValue: 0,
    adds: true,
  })

  describe('a block with work from another tab', () => {
    it('leads with it, so a long block’s scroll does not hide it (WB-T11)', () => {
      const block: SummaryBlock = {
        setName: null,
        columns: [],
        rows: [row('a'), row('b')],
        hidden: 0,
      }
      const line: TakeoffHostLine = {
        id: 'host',
        name: 'Templates, on Deck',
        unit: 'lf',
        fromId: 'walls',
        fromLabel: 'Walls',
        cells: {},
        total: 80,
        amount: 120,
      }
      const { rows } = blockGrid(block, [line], 'Work item', DEFAULT_FORMAT)
      expect(rows.map((entry) => entry.id)).toEqual(['host', 'a', 'b'])
      expect(rows[0]!.values.name).toBe('Templates, on Deck, from walls')
    })
  })
})
