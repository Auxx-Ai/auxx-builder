/** What the workbook reads of a project's templates, by id. */
import { describe, expect, it } from 'vitest'
import {
  EMPTY_TAKEOFF_TEMPLATE,
  type TakeoffBookTemplate,
  type TakeoffTemplate,
} from './contract/template'
import {
  axisNameIn,
  elementLayoutOf,
  firstSummarySet,
  sheetColumnNames,
  groupOfElement,
  projectSetOf,
  type TakeoffProjectSet,
  tableOf,
  templateTabs,
  unitSystemOf,
} from './workbook-setup'

const book = (bookId: string, template: TakeoffTemplate): TakeoffBookTemplate => ({
  bookId,
  bookName: bookId,
  revision: 'r',
  template,
})

const first: TakeoffTemplate = {
  groups: [
    {
      id: 'g1',
      name: 'Partitions',
      columns: {
        order: [
          { kind: 'measure', measure: 'Length' },
          { kind: 'field', field: { id: 'i', name: 'Grade' } },
          { kind: 'formula', formula: { id: 'f', name: 'Net area' } },
        ],
        hidden: [
          { kind: 'workItem', workItem: { id: 'w', name: 'Studs' } },
          { kind: 'field', field: { id: 's', name: 'Zone' } },
        ],
      },
      summaryBlock: {},
      families: [],
    },
    {
      id: 'g2',
      name: 'Ceilings',
      columns: { order: [], hidden: [] },
      summaryBlock: { set: { id: 's', name: 'Zone' } },
      families: [],
    },
  ],
  fields: [
    { id: 's', name: 'Zone', kind: 'choice' },
    { id: 'i', name: 'Grade', kind: 'choice' },
  ],
  tables: [
    {
      id: 't1',
      label: 'By zone',
      value: { kind: 'workItem', workItem: { id: 'w', name: 'Studs' } },
      rows: { kind: 'set', set: { id: 's', name: 'Zone' } },
      columns: { kind: 'set', set: { id: 'i', name: 'Grade' } },
    },
    {
      id: 't2',
      label: 'Lengths',
      value: { kind: 'measure', measure: 'Length' },
      rows: { kind: 'condition' },
    },
  ],
  summary: {},
}

const second: TakeoffTemplate = {
  ...EMPTY_TAKEOFF_TEMPLATE,
  groups: [
    { id: 'g3', name: 'Trim', columns: { order: [], hidden: [] }, summaryBlock: {}, families: [] },
  ],
  summary: { unitSystem: 'metric' },
}

describe('templateTabs', () => {
  it('reads a template-free project as no tabs', () => {
    expect(templateTabs([]).elements).toEqual([])
    expect(templateTabs([book('b', EMPTY_TAKEOFF_TEMPLATE)]).elements).toEqual([])
  })

  it('gives tabs in the groups’ order, by id, trades side by side', () => {
    const { elements } = templateTabs([
      { ...book('a', first), trade: 'Framing' },
      book('b', second),
    ])
    expect(elements).toEqual([
      { id: 'g1', label: 'Partitions', template: { bookId: 'a', trade: 'Framing' } },
      { id: 'g2', label: 'Ceilings', template: { bookId: 'a', trade: 'Framing' } },
      { id: 'g3', label: 'Trim', template: { bookId: 'b' } },
    ])
  })

  it('places a group, and a family at any depth, on the group’s tab, by book and id', () => {
    const tree: TakeoffTemplate = {
      ...first,
      groups: [
        {
          ...first.groups[0],
          families: [
            { id: 'f1', name: 'Steel', families: [{ id: 'f2', name: 'Extras', families: [] }] },
          ],
        },
      ],
    }
    const { placeOf } = templateTabs([book('a', tree)])
    expect(placeOf({ bookId: 'a', templateId: 'g1' })).toEqual({ elementId: 'g1', family: false })
    expect(placeOf({ bookId: 'a', templateId: 'f2' })).toEqual({ elementId: 'g1', family: true })
    expect(placeOf({ bookId: 'b', templateId: 'f2' })).toBeUndefined()
  })
})

describe('a tab’s setup', () => {
  const templates = [book('a', first), book('b', second)]
  const groupOf = (id: string, bookId: string) =>
    groupOfElement(templates, { id, template: { bookId } })

  it('finds its group by id, and none for a tab of no template', () => {
    expect(groupOf('g2', 'a')?.group.name).toBe('Ceilings')
    expect(groupOf('g2', 'b')).toBeNull()
    expect(groupOfElement(templates, { id: 'family:decks' })).toBeNull()
  })

  it('gives each column its name, a field’s from the book by id', () => {
    const named: TakeoffTemplate = {
      ...first,
      fields: [
        { id: 's', name: 'Area', kind: 'choice' },
        { id: 'i', name: 'Grade', kind: 'choice' },
      ],
    }
    const place = book('a', named)
    expect(elementLayoutOf(place, named.groups[0])).toEqual({
      order: ['Length', 'Grade', 'Net area'],
      hidden: ['Studs', 'Area'],
    })
  })

  it('reads units from the tab’s book, on the Summary from the first that says', () => {
    expect(unitSystemOf(templates, 'a')).toBeUndefined()
    expect(unitSystemOf(templates, 'b')).toBe('metric')
    expect(unitSystemOf(templates)).toBe('metric')
  })

  it('finds a set by template id, never by name, whatever bracket its copy carries', () => {
    const sets = [{ name: 'Zone' }, { name: 'Zone (Drywall)', templateId: 's' }]
    expect(projectSetOf(sets, { id: 's', name: 'Zone' })?.name).toBe('Zone (Drywall)')
    expect(
      projectSetOf<TakeoffProjectSet>([{ name: 'Zone' }], { id: 's', name: 'Zone' }),
    ).toBeNull()
    expect(firstSummarySet(templates)).toEqual({ id: 's', name: 'Zone' })
  })

  it('finds a table, and an axis’s name as the project knows it', () => {
    const found = tableOf(templates, 't1')
    expect(found?.book.bookId).toBe('a')
    expect(tableOf(templates, 'gone')).toBeNull()
    const sets = [{ name: 'Zone (Drywall)', templateId: 's' }]
    expect(axisNameIn(sets, { kind: 'set', set: { id: 's', name: 'Zone' } })).toBe('Zone (Drywall)')
    expect(axisNameIn(sets, { kind: 'set', set: { id: 'i', name: 'Grade' } })).toBe('Grade')
  })
})

describe('sheetColumnNames', () => {
  it("names what the tab lays out, without a header's unit, in the sheet's order", () => {
    const specs = new Map([
      ['source', { header: 'Source', of: 'text' }],
      ['m:Length', { header: 'Length (ft)', of: 'measure' }],
      ['fld:mix', { header: 'Mix', of: 'field' }],
      ['bid:amount', { header: '$', of: 'amount' }],
      ['mem:forms', { header: 'Forms (sf)', of: 'member' }],
    ])
    expect(
      sheetColumnNames(specs, ['source', 'fld:mix', 'm:Length', 'bid:amount'], ['mem:forms']),
    ).toEqual({ shown: ['Mix', 'Length'], hidden: ['Forms'] })
  })
})
