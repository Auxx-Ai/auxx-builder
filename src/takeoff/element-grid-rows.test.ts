/**
 * A Rows field in the workbook (Workbook): a summary in one cell that opens the host's table, each
 * total a column of the row's measures, no split of rows, and a total that takes no value.
 */
import { describe, expect, it } from 'vitest'
import type { TakeoffRow } from './contract/row'
import { gridCellWrite, rowsCellText, workbookCellEditable, workbookGrid } from './element-grid'
import {
  handRowFields,
  rowsFieldTotals,
  splitFieldIds,
  type TakeoffPortField,
  type TakeoffSetupField,
} from './field-columns'
import type { TakeoffElementSetup } from './row-model'
import { vi } from 'vitest'
import type {
  AgentMarkupPart,
  AgentMarkupPartsRequest,
  AgentTakeoffConditionInfo,
  AgentTakeoffConditions,
  AgentTakeoffFolderInfo,
} from '../agent/core/quantities'
import type { TakeoffBookTemplate, TakeoffTemplate } from './contract/template'
import { createTakeoffReader } from './reader'

const SF_MM2 = 304.8 * 304.8

const PORT: TakeoffPortField = {
  id: 'cuts',
  name: 'Cuts',
  kind: 'rows',
  order: 1,
  variables: [
    { id: 'w', name: 'W', kind: 'length' },
    { id: 'area', name: 'Area', kind: 'number', quantity: 'area', total: true },
    { id: 'edge', name: 'Edge', kind: 'length', total: true },
  ],
}

const FIELD: TakeoffSetupField = {
  key: 'cuts',
  name: 'Cuts',
  kind: 'rows',
  ids: ['cuts'],
  totals: rowsFieldTotals(PORT),
}

const row = (id: `markup:${string}`, measures: TakeoffRow['measures']): TakeoffRow =>
  ({
    id,
    projectId: 'p',
    source: {
      kind: 'measured',
      scope: { id: 'd', kind: 'document' },
      markupId: id,
      pageId: 'x',
      zones: [],
    },
    label: id,
    condition: { id: 'c', name: 'Wall', kind: 'linear' },
    status: 'priced',
    priced: true,
    categories: {},
    measures,
    inputs: {},
    fields: {
      cuts: { fieldId: 'cuts', name: 'Cuts', kind: 'rows', value: null, origin: 'hand' },
    },
  }) as unknown as TakeoffRow

const holding = row('markup:a', {
  'Cuts · Qty': { value: 6, origin: 'drawing' },
  'Cuts · Area': { value: 98.14 * SF_MM2, origin: 'drawing' },
  'Cuts · Edge': { value: 1000, origin: 'drawing' },
} as unknown as TakeoffRow['measures'])
const empty = row('markup:b', {})

const setup: TakeoffElementSetup = {
  sets: [],
  inputs: [],
  fields: [FIELD],
  conditions: [
    { scope: { id: 'd', kind: 'document' }, id: 'c', name: 'Wall', kind: 'linear', priced: true },
  ],
} as unknown as TakeoffElementSetup

const opened: string[] = []
const grid = workbookGrid({
  rows: [holding, empty],
  setup,
  system: 'imperial',
  rowsEditor: (rowId) => {
    opened.push(rowId)
    return null
  },
})
const lineOf = (id: string) => grid.rows.find((entry) => entry.id === id)!

describe('the Rows cell', () => {
  it('reads Qty · first total, in the system’s unit, and No rows with none', () => {
    expect(rowsCellText(holding, FIELD, 'imperial')).toMatch(/^6 · 98\.14 /)
    expect(lineOf('markup:a').values?.['fld:cuts']).toMatch(/^6 · 98\.14 /)
    expect(lineOf('markup:b').values?.['fld:cuts']).toBe('No rows')
  })

  it('opens the host’s table from the cell', () => {
    const column = grid.columns.find((entry) => entry.id === 'fld:cuts')!
    expect(column.editOnClick).toBe(true)
    column.field.picker?.render({
      rowId: 'markup:a',
      value: null,
      initialQuery: '',
      onPick: () => {},
      onTab: () => {},
    })
    expect(opened).toEqual(['markup:a'])
    expect(workbookCellEditable(grid, lineOf('markup:a'), 'fld:cuts', undefined)).toBe(true)
  })

  it('takes no typed or pasted text; clearing it is Reset', () => {
    const { field } = grid.columns.find((entry) => entry.id === 'fld:cuts')!
    expect(field.parse('6 · 98.14 SF').ok).toBe(false)
    expect(field.parse('')).toEqual({ ok: true, value: null })
    expect(gridCellWrite(grid, holding, 'fld:cuts', '', null)).toMatchObject({
      field: { kind: 'field', fieldId: 'cuts' },
      value: null,
    })
  })

  it('never splits rows, and a hand row holds none', () => {
    expect(splitFieldIds([PORT], [])).toEqual([])
    expect(handRowFields([FIELD], undefined)).toEqual({})
  })
})

describe('each total a column', () => {
  it('shows in what its variable measures, and takes no value', () => {
    const area = grid.specs.get('m:Cuts · Area')!
    expect(area).toMatchObject({ of: 'measure', quantity: 'area', rowsTotal: true })
    expect(grid.specs.get('m:Cuts · Edge')).toMatchObject({ quantity: 'length' })
    expect(grid.specs.get('m:Cuts · Qty')).toMatchObject({ quantity: 'count' })
    expect(lineOf('markup:a').values?.['m:Cuts · Area']).toBeCloseTo(98.14, 2)
    expect(workbookCellEditable(grid, lineOf('markup:a'), 'm:Cuts · Area', undefined)).toBe(false)
  })
})

describe('reader-fields', () => {
  const template: TakeoffTemplate = {
    groups: [
      {
        id: 'g-walls',
        name: 'Walls',
        columns: { order: [], hidden: [] },
        summaryBlock: {},
        families: [{ id: 'f-cip', name: 'CIP walls', families: [] }],
        hiddenFields: ['t-mix'],
      },
    ],
    fields: [{ id: 't-mix', name: 'Mix', kind: 'choice' }],
    tables: [],
    summary: {},
  }
  const book: TakeoffBookTemplate = { bookId: 'a', bookName: 'Book', revision: 'r1', template }

  const folders: AgentTakeoffFolderInfo[] = [
    {
      id: 'w',
      name: 'Walls',
      parentId: null,
      templateLink: { bookId: 'a', templateId: 'g-walls' },
    },
    {
      id: 'cip',
      name: 'CIP walls',
      parentId: 'w',
      family: true,
      templateLink: { bookId: 'a', templateId: 'f-cip' },
    },
    { id: 'decks', name: 'Decks', parentId: null, family: true },
  ]

  const fields: TakeoffPortField[] = [
    { id: 'phase', name: 'Phase', kind: 'choice', order: 1, splitRows: true },
    { id: 'height', name: 'Height', kind: 'length', order: 0 },
    { id: 'mix', name: 'Mix', kind: 'choice', order: 2, templateId: 't-mix', splitRows: true },
    { id: 'deck', name: 'Deck type', kind: 'choice', order: 3, usedBy: ['decks'], splitRows: true },
  ]

  const wall: AgentTakeoffConditionInfo = {
    id: 'wall',
    name: 'Wall',
    kind: 'linear',
    folders: ['Walls', 'CIP walls'],
    folderId: 'cip',
    family: { id: 'cip', name: 'Walls › CIP walls' },
    topFamily: { id: 'cip', name: 'Walls › CIP walls' },
    markupIds: ['m1'],
  }

  const parts = (request: AgentMarkupPartsRequest): AgentMarkupPart[] =>
    request.markupIds.map((markupId) => ({
      markupId,
      conditionId: 'wall',
      pageId: 'p1',
      zones: [{ setId: 'phase', zoneId: 'z-podium', name: 'Podium', values: {} }],
      quantities: [],
      fields: [
        { fieldId: 'phase', name: 'Phase', kind: 'choice', value: 'Podium', origin: 'zone' },
        { fieldId: 'height', name: 'Height', kind: 'length', value: 3000, origin: 'hand' },
      ],
      repeat: 9,
    }))

  function readerOver() {
    const markupParts = vi.fn(async (_: unknown, request: AgentMarkupPartsRequest) => ({
      documentId: request.documentId ?? '',
      revisionId: 'r',
      parts: parts(request),
      missing: [],
    }))
    const answer = { conditions: [wall], zoneSets: [], folders, fields }
    const reader = createTakeoffReader({
      quantities: () => ({
        conditions: async (_, request) =>
          ({
            documentId: request.documentId ?? '',
            revisionId: 'rev',
            name: 'PDF',
            ...answer,
          }) as AgentTakeoffConditions,
        condition: async () => ({ refusal: 'not read here' }),
        markupParts,
      }),
      readProject: async () => ({ documentId: 'project', members: [{ documentId: 'pdf' }] }),
      hasLibraryCopy: async () => true,
      subscribe: () => () => {},
      workbook: {
        categoryTotals: async () => ({ refusal: 'none' }),
        templates: async () => [book],
      },
    })
    return { reader, markupParts }
  }

  describe('a tab with fields (F20, F21)', () => {
    it('splits rows by the choice fields with the switch on that reach the family', async () => {
      const { reader, markupParts } = readerOver()
      const rows = await reader.elementRows({ projectId: 'project', elementId: 'g-walls' })
      const request = markupParts.mock.calls[0][1] as AgentMarkupPartsRequest & {
        fieldIds?: string[]
      }
      expect(request.fieldIds).toEqual(['phase', 'mix'])
      expect(request.zoneSetIds).toBeUndefined()
      if ('refusal' in rows || rows.status !== 'rows') throw new Error('no rows')
      expect(rows.rows[0].fields?.phase).toMatchObject({ value: 'Podium', origin: 'zone' })
      expect(rows.rows[0].fields?.height).toMatchObject({ value: 3000, origin: 'hand' })
      expect(rows.rows[0].repeat).toBe(9)
    })

    it('shows the fields its family uses, in the list’s order, with the book’s hidden one hidden', async () => {
      const { reader } = readerOver()
      const setup = await reader.elementSetup('project', 'g-walls')
      if ('refusal' in setup) throw new Error(setup.refusal)
      expect(setup.fields?.map((field) => [field.name, !!field.hidden])).toEqual([
        ['Height', false],
        ['Phase', false],
        ['Mix', true],
        ['Repeat', false],
      ])
    })
  })
})
