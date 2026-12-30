/** A lookup table edited from a work item's panel. */
import { describe, expect, it } from 'vitest'
import type { TakeoffTemplateField } from './contract/fields'
import type { TakeoffTemplate } from './contract/template'
import { setWorkItem, type TemplateBookTable } from './contract/work-item-edits'
import { addWorkItem } from './contract/work-item-edits'
import {
  addTableBand,
  newItemTable,
  nextBandLimit,
  removeTableBand,
  setTableAxis,
  setTableBandLimit,
  tableAxisFields,
  tableUses,
  withTableCell,
} from './work-item-table-edits'

const SHAPE: TakeoffTemplateField = {
  id: 'shape',
  name: 'Shape',
  kind: 'choice',
  choices: [
    { id: 'rect', name: 'Rectangular', code: 'R' },
    { id: 'round', name: 'Round', code: 'O' },
  ],
}
const HEIGHT: TakeoffTemplateField = { id: 'height', name: 'Height', kind: 'length', unit: 'ft' }
const WORK: TakeoffTemplateField = {
  id: 'work',
  name: 'Column work',
  kind: 'choice',
  several: 'tags',
  choices: [
    { id: 'sack', name: 'Sack finish' },
    { id: 'blast', name: 'Sandblast' },
  ],
}
const COPIES: TakeoffTemplateField = {
  id: 'copies',
  name: 'Copies',
  kind: 'choice',
  several: 'copies',
  choices: [{ id: 'c', name: 'C' }],
}
const HOLES: TakeoffTemplateField = {
  id: 'holes',
  name: 'Blockout',
  kind: 'choice',
  appliesTo: 'holes',
  choices: [{ id: 'p', name: 'Pipe' }],
}
const FLAG: TakeoffTemplateField = { id: 'flag', name: 'Flag', kind: 'boolean' }

const template = (): TakeoffTemplate => ({
  groups: [
    {
      id: 'columns',
      name: 'Columns',
      columns: { order: [], hidden: [] },
      summaryBlock: {},
      families: [],
    },
  ],
  tables: [],
  summary: {},
  fields: [SHAPE, HEIGHT, WORK, COPIES, HOLES, FLAG],
})

const FORMS: TemplateBookTable = {
  id: 't-forms',
  name: 'Column forms',
  target: 'item',
  rowField: 'shape',
  colField: 'height',
  colBands: [14],
  cells: [
    { row: 'R', col: '14', ref: 'i-rt' },
    { row: 'R', col: 'over', ref: 'i-rh' },
    { row: 'O', col: '14', ref: 'i-ot' },
  ],
}
const refused = (value: TemplateBookTable | { refusal: string }) =>
  'refusal' in value ? value.refusal : null
const table = (value: TemplateBookTable | { refusal: string }) => {
  if ('refusal' in value) throw new Error(value.refusal)
  return value
}

describe('the fields a table sits on', () => {
  it('offers choice, tags and number fields on objects, no copies, holes, yes/no or work item', () => {
    const withItem = addWorkItem('columns', 'wi', { name: 'Forms', formula: '[Area]' })(template())
    expect(tableAxisFields(withItem, withItem.groups[0])).toEqual([
      { id: 'shape', name: 'Shape', kind: 'choice' },
      { id: 'height', name: 'Height', kind: 'number', unit: 'ft' },
      { id: 'work', name: 'Column work', kind: 'tags' },
    ])
  })
})

describe('a cell', () => {
  it('picks an item, holds nothing (WE27) or is cleared (WE35), one cell per keys', () => {
    const picked = withTableCell(FORMS, 'O', 'over', 'i-oh')
    expect(picked.cells).toContainEqual({ row: 'O', col: 'over', ref: 'i-oh' })
    const changed = withTableCell(picked, 'O', 'over', 'i-other')
    expect(changed.cells.filter((cell) => cell.row === 'O' && cell.col === 'over')).toEqual([
      { row: 'O', col: 'over', ref: 'i-other' },
    ])
    expect(withTableCell(FORMS, 'R', '14', null).cells).toContainEqual({
      row: 'R',
      col: '14',
      ref: null,
    })
    const cleared = withTableCell(FORMS, 'R', '14', undefined)
    expect(cleared.cells.some((cell) => cell.row === 'R' && cell.col === '14')).toBe(false)
    expect(FORMS.cells).toHaveLength(3)
  })

  it('takes no column on a table with no Across', () => {
    const { colField: _c, colBands: _b, ...plain } = FORMS
    const one = withTableCell({ ...plain, cells: [] }, 'R', 'ignored', 'i-rt')
    expect(one.cells).toEqual([{ row: 'R', ref: 'i-rt' }])
  })
})

describe('bands (MC14)', () => {
  it('adds a band above the last, starting with what the band above held', () => {
    expect(nextBandLimit([14])).toBe(28)
    expect(nextBandLimit([6, 12])).toBe(18)
    const added = table(addTableBand(FORMS, 'col'))
    expect(added.colBands).toEqual([14, 28])
    expect(added.cells).toContainEqual({ row: 'R', col: '28', ref: 'i-rh' })
    expect(added.cells).toContainEqual({ row: 'R', col: 'over', ref: 'i-rh' })
    expect(refused(addTableBand(FORMS, 'col', 10))).toBe("A new band's limit is above 14.")
    expect(refused(addTableBand(FORMS, 'row'))).toBe('That axis is not cut into bands.')
  })

  it('moves a limit between its neighbours, its cells with it', () => {
    const two = table(addTableBand(FORMS, 'col', 20))
    const moved = table(setTableBandLimit(two, 'col', 0, 12))
    expect(moved.colBands).toEqual([12, 20])
    expect(moved.cells).toContainEqual({ row: 'R', col: '12', ref: 'i-rt' })
    expect(moved.cells.some((cell) => cell.col === '14')).toBe(false)
    expect(refused(setTableBandLimit(two, 'col', 0, 25))).toBe('Type a limit below 20.')
    expect(refused(setTableBandLimit(two, 'col', 1, 10))).toBe('Type a limit above 14.')
  })

  it('words a refused limit as the panel shows it, never as the stored number', () => {
    const feet = (limit: number) => `${Number((limit / 304.8).toFixed(3))} ft`
    const deck = { ...FORMS, colBands: [1828.8000000000002, 3657.6000000000004] }
    expect(refused(setTableBandLimit(deck, 'col', 0, 4000, feet))).toBe('Type a limit below 12 ft.')
    expect(refused(addTableBand(deck, 'col', 10, feet))).toBe("A new band's limit is above 12 ft.")
  })

  it('removes a limit with its band’s cells, but keeps the last one', () => {
    const two = table(addTableBand(FORMS, 'col', 20))
    const removed = table(removeTableBand(two, 'col', 0))
    expect(removed.colBands).toEqual([20])
    expect(removed.cells.some((cell) => cell.col === '14')).toBe(false)
    expect(removed.cells).toContainEqual({ row: 'R', col: 'over', ref: 'i-rh' })
    expect(refused(removeTableBand(FORMS, 'col', 0))).toBe('A band axis keeps at least one limit.')
  })
})

describe('Down and Across', () => {
  it('drops Across keeping one cell per row, and adds one copying each cell (MC16 on bands)', () => {
    const plain = table(setTableAxis(template(), FORMS, 'col', null))
    expect(plain.colField).toBeUndefined()
    expect(plain.colBands).toBeUndefined()
    expect(plain.cells).toEqual([
      { row: 'R', ref: 'i-rt' },
      { row: 'O', ref: 'i-ot' },
    ])
    const banded = table(setTableAxis(template(), plain, 'col', 'height'))
    expect(banded).toMatchObject({ colField: 'height', colBands: [1] })
    expect(banded.cells).toEqual([
      { row: 'R', ref: 'i-rt', col: '*' },
      { row: 'O', ref: 'i-ot', col: '*' },
    ])
    const tagged = table(setTableAxis(template(), plain, 'col', 'work'))
    expect(tagged.cells).toHaveLength(4)
    expect(tagged.cells).toContainEqual({ row: 'R', ref: 'i-rt', col: 'Sandblast' })
  })

  it('moves Down to another field, keeping only the cells of keys it has', () => {
    const moved = table(setTableAxis(template(), FORMS, 'row', 'work'))
    expect(moved.rowField).toBe('work')
    expect(moved.cells).toEqual([])
    const banded = table(
      setTableAxis(
        template(),
        { ...FORMS, colField: 'work', colBands: undefined, cells: [] },
        'row',
        'height',
      ),
    )
    expect(banded.rowBands).toEqual([1])
  })

  it('refuses the same field twice, no Down, and a field that holds no table', () => {
    expect(refused(setTableAxis(template(), FORMS, 'col', 'shape'))).toBe(
      'Down and Across are two different fields.',
    )
    expect(refused(setTableAxis(template(), FORMS, 'row', null))).toBe(
      'A table needs a field down its side.',
    )
    expect(refused(setTableAxis(template(), FORMS, 'col', 'flag'))).toBe(
      'That field cannot hold a table.',
    )
    expect(setTableAxis(template(), FORMS, 'row', 'shape')).toBe(FORMS)
  })
})

describe('a new table', () => {
  it('is a table of items on one or two fields, with no cell yet', () => {
    expect(
      newItemTable(template(), {
        id: 't',
        name: ' Forms by shape ',
        rowField: 'shape',
        colField: 'height',
      }),
    ).toEqual({
      id: 't',
      name: 'Forms by shape',
      target: 'item',
      rowField: 'shape',
      colField: 'height',
      colBands: [1],
      cells: [],
    })
    expect(newItemTable(template(), { id: 't', name: 'Work', rowField: 'work' })).toMatchObject({
      rowField: 'work',
      cells: [],
    })
  })

  it('refuses no name, a name taken, no Down and the same field twice', () => {
    expect(refused(newItemTable(template(), { id: 't', name: ' ', rowField: 'shape' }))).toBe(
      'Name the table.',
    )
    expect(
      refused(
        newItemTable(template(), { id: 't', name: 'column FORMS', rowField: 'shape' }, [FORMS]),
      ),
    ).toBe('The book already has a table named column FORMS.')
    expect(refused(newItemTable(template(), { id: 't', name: 'X', rowField: '' }))).toBe(
      'Pick the field down its side.',
    )
    expect(
      refused(
        newItemTable(template(), { id: 't', name: 'X', rowField: 'shape', colField: 'shape' }),
      ),
    ).toBe('Down and Across are two different fields.')
  })
})

describe('who uses a table (WE9)', () => {
  it('says nothing for one user, and names the work items and assemblies of a shared one', () => {
    const one = setWorkItem('a', {
      pricedBy: { kind: 'table', table: { id: 't-forms', name: 'Column forms' } },
    })(addWorkItem('columns', 'a', { name: 'Column forms', formula: '[Area]' })(template()))
    expect(tableUses(one, FORMS).shared).toBeNull()
    const two = setWorkItem('b', {
      pricedBy: { kind: 'table', table: { id: 't-forms', name: 'Column forms' } },
    })(addWorkItem('columns', 'b', { name: 'Wallumn forms', formula: '[Area]' })(one))
    expect(tableUses(two, { ...FORMS, readers: ['A.CL Columns'] })).toEqual({
      workItems: ['Column forms', 'Wallumn forms'],
      assemblies: ['A.CL Columns'],
      shared:
        'Shared: used by 2 work items (Column forms, Wallumn forms) and 1 assembly (A.CL Columns). A change here changes it for all of them.',
    })
  })
})
