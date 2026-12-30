/**
 * WE41's first view of a template tab: the measures, then the sizes and numbers the work items read,
 * then the choices they read; a field no work item reads waits in Columns; a field that does not
 * reach a row's family reads empty there, where a reaching field with no value reads (No value).
 */
import { describe, expect, it } from 'vitest'
import type { TakeoffTemplate } from './contract/template'
import { workbookGrid } from './element-grid'
import {
  EXAMPLE_BAND,
  EXAMPLE_SOURCE,
  templateExampleLayout,
  templateExampleRows,
  templateExampleSetup,
  templateExampleSpecs,
  templateWorkItemReads,
} from './template-example-rows'

const template: TakeoffTemplate = {
  groups: [
    {
      id: 'tab',
      name: 'Decks',
      columns: { order: [], hidden: [] },
      summaryBlock: {},
      families: [
        { id: 'fam-a', name: 'Alpha', drawnAs: 'area', families: [] },
        { id: 'fam-b', name: 'Beta', drawnAs: 'area', families: [] },
      ],
    },
  ],
  fields: [
    { id: 'clear', name: 'Clear height', kind: 'choice', choices: [{ id: 'c1', name: 'Typical' }] },
    {
      id: 'occ',
      name: 'Occupancy',
      kind: 'choice',
      usedBy: ['fam-a'],
      choices: [{ id: 'o1', name: 'Office' }],
    },
    { id: 'mix', name: 'Mix', kind: 'choice', choices: [{ id: 'm1', name: '5000' }] },
    { id: 'thick', name: 'Thickness', kind: 'length', unit: 'in' },
    { id: 'waste', name: 'Waste', kind: 'number' },
    { id: 'depth', name: 'Depth', kind: 'length', unit: 'in' },
    {
      id: 'vol',
      name: 'Volume',
      kind: 'number',
      readOnly: true,
      default: { kind: 'formula', text: '[Area] * [Depth]' },
    },
    {
      id: 'wi-pour',
      name: 'Pour',
      kind: 'number',
      readOnly: true,
      default: { kind: 'formula', text: '[Volume] * [Waste]' },
      workItem: { pricedBy: { kind: 'table', table: { id: 't-mix', name: 'Mix table' } } },
    },
    {
      id: 'wi-form',
      name: 'Form',
      kind: 'number',
      readOnly: true,
      default: { kind: 'formula', text: '[Perimeter] * [Thickness]' },
      workItem: {},
    },
  ],
  tables: [],
  summary: {},
}

const names = { tables: { 't-mix': { name: 'Mix table', fields: ['mix'] } }, items: {} }
const group = template.groups[0]!

describe('what a template tab’s work items read (WE41)', () => {
  it('reads directly, through a calculated field, and a table’s axes', () => {
    const reads = templateWorkItemReads(template, group, names)
    expect([...reads.fieldIds].sort()).toEqual(['depth', 'mix', 'thick', 'vol', 'waste'])
    expect([...reads.measures].sort()).toEqual(['Area', 'Perimeter'])
  })

  it('a family’s own formula counts, and a tag read reads its field', () => {
    const withFamily: TakeoffTemplate = {
      ...template,
      groups: [
        {
          ...group,
          families: [
            {
              id: 'fam-a',
              name: 'Alpha',
              drawnAs: 'area',
              fieldDefaults: {
                'wi-form': { kind: 'formula', text: '[Area] * [Clear height: Typical]' },
              },
              families: [],
            },
          ],
        },
      ],
    }
    const reads = templateWorkItemReads(withFamily, withFamily.groups[0]!, names)
    expect(reads.fieldIds.has('clear')).toBe(true)
    expect(reads.fieldIds.has('occ')).toBe(false)
  })
})

describe('the template grid’s first view (WE41)', () => {
  const specs = templateExampleSpecs(template, group)
  const setup = templateExampleSetup(template, group, specs, { bookId: '', names })
  const layout = templateExampleLayout(template, group, specs, setup, names, {
    order: ['Pour', 'Form'],
  })

  it('orders measures, sizes and numbers, calculated fields, then choices; hides the unread', () => {
    expect(layout.order).toEqual([
      'Area',
      'Perimeter',
      'Thickness',
      'Waste',
      'Depth',
      'Volume',
      'Mix',
      'Pour',
      'Form',
    ])
    expect(layout.hidden).toEqual(['Clear height', 'Occupancy'])
  })

  it('the grid shows the name, Area and the read fields before the work items', () => {
    const rows = templateExampleRows(specs, setup, new Map(), null, template, group)
    const grid = workbookGrid({
      rows,
      setup,
      savedLayout: layout,
      examples: { band: EXAMPLE_BAND, source: EXAMPLE_SOURCE },
    })
    const headers = grid.columns.map((column) => column.header.replace(/ \([^)]*\)$/, ''))
    expect(headers.slice(0, 2)).toEqual([EXAMPLE_SOURCE, 'Area'])
    expect(headers).not.toContain('Clear height')
    expect(headers).not.toContain('Occupancy')
    expect(headers.indexOf('Thickness')).toBeLessThan(headers.indexOf('Mix'))
    expect(headers.indexOf('Mix')).toBeLessThan(headers.indexOf('Pour'))
    expect(grid.extraColumns.map((column) => column.header)).toEqual(
      expect.arrayContaining(['Clear height', 'Occupancy']),
    )
  })

  it('only shown work items’ reads show, and a read field no example row gives waits too', () => {
    const rows = templateExampleRows(specs, setup, new Map(), null, template, group)
    const first = templateExampleLayout(
      template,
      group,
      specs,
      setup,
      names,
      {},
      rows,
      new Set(['wi-form']),
    )
    // Form reads Perimeter and Thickness; no example row gives a Thickness, so it waits in Columns.
    expect(first.order).toEqual(['Area', 'Perimeter'])
    expect(first.hidden).toEqual(
      expect.arrayContaining(['Thickness', 'Waste', 'Mix', 'Clear height', 'Occupancy']),
    )
  })

  it('a tab with no work item hides nothing', () => {
    const bare: TakeoffTemplate = {
      ...template,
      fields: template.fields!.filter((field) => !field.workItem),
    }
    const bareSpecs = templateExampleSpecs(bare, bare.groups[0]!)
    const bareSetup = templateExampleSetup(bare, bare.groups[0]!, bareSpecs, { bookId: '' })
    expect(
      templateExampleLayout(bare, bare.groups[0]!, bareSpecs, bareSetup, undefined, {}).hidden,
    ).toEqual([])
  })

  it('a field that does not reach the row’s family reads empty; one that does reads (No value)', () => {
    const rows = templateExampleRows(specs, setup, new Map(), null, template, group)
    const beta = rows.find((row) => row.family?.id === 'fam-b')!
    const alpha = rows.find((row) => row.family?.id === 'fam-a')!
    expect(beta.fields?.occ).toMatchObject({ notUsed: true, value: null })
    expect(alpha.fields?.occ?.notUsed).toBeUndefined()
    expect(alpha.fields?.occ?.value).toBeNull()
  })
})
