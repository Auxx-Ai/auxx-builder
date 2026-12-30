import { describe, expect, it } from 'vitest'
import { LEVELS_FIELD_ID } from '../project-records/fixed-fields'
import type { FormulaToken } from '../ui/formula-field/formula-field-model'
import type { TakeoffTemplateField } from './contract/fields'
import type { TakeoffTemplate } from './contract/template'
import type { TemplateBookRecord } from './contract/template-edits'
import { addWorkItem, type TemplateBookTable } from './contract/work-item-edits'
import {
  addEdit,
  addRefusal,
  costUnderEdit,
  costUnderExample,
  costUnderView,
  checkedField,
  exampleRow,
  exampleValue,
  formulaHint,
  hostChoiceEdit,
  hostFields,
  newWorkItemDraft,
  prefilledHosts,
  pricedByItemEdit,
  pricedByTableEdit,
  pricedItem,
  splitChoices,
  splitSummary,
  splitToggleEdit,
  tableBandUnit,
  tableCellsWidth,
  tableView,
  tabFields,
  tabMeasures,
  tabWorkItems,
  workItemColumnIds,
  workItemExampleRows,
  workItemFormulaChecks,
  workItemFormulaEdit,
  workItemFormulaPlace,
  workItemFormulaTokens,
  workItemQuantityOf,
  workItemsColumnsMenu,
  workItemsShown,
  workItemTableAxes,
  workItemUnitChoices,
  workItemUnitValue,
} from './work-item-panel-model'
import { bookFormulaTokens } from './book-field-formula'

const SHAPE: TakeoffTemplateField = {
  id: 'shape',
  name: 'Shape',
  kind: 'choice',
  choices: [
    { id: 'rect', name: 'Rectangular', code: 'R' },
    { id: 'round', name: 'Round', code: 'O' },
    { id: 'wallumn', name: 'Wallumn', code: 'W' },
  ],
}
const HEIGHT: TakeoffTemplateField = {
  id: 'height',
  name: 'Height',
  kind: 'length',
  unit: 'ft',
}
const WORK: TakeoffTemplateField = {
  id: 'work',
  name: 'Column work',
  kind: 'choice',
  several: 'tags',
  choices: [
    { id: 'sack', name: 'Sack finish' },
    { id: 'fip', name: 'Form in place' },
  ],
}
const BUILT_ON: TakeoffTemplateField = {
  id: 'built-on',
  name: 'Built on',
  kind: 'choice',
  choices: [
    { id: 'on-footings', name: 'Footings' },
    { id: 'on-slab', name: 'Slab on grade' },
    { id: 'on-none', name: 'Nothing' },
  ],
}
const HOLES: TakeoffTemplateField = {
  id: 'blockout',
  name: 'Blockout',
  kind: 'choice',
  appliesTo: 'holes',
  choices: [{ id: 'b1', name: 'Pipe' }],
}
const ELSEWHERE: TakeoffTemplateField = {
  id: 'mix',
  name: 'Mix',
  kind: 'choice',
  usedBy: ['decks'],
  choices: [{ id: '4000', name: '4000 psi' }],
}

const template = (fields: TakeoffTemplateField[] = []): TakeoffTemplate => ({
  groups: [
    {
      id: 'walls',
      name: 'Walls',
      columns: { order: [], hidden: [] },
      summaryBlock: {},
      families: [{ id: 'fam-wall', name: 'Wall', families: [] }],
    },
    {
      id: 'footings',
      name: 'Footings',
      columns: { order: [], hidden: [] },
      summaryBlock: {},
      families: [],
    },
    {
      id: 'decks',
      name: 'Decks',
      columns: { order: [], hidden: [] },
      summaryBlock: {},
      families: [],
    },
  ],
  tables: [],
  summary: {},
  fields: [SHAPE, HEIGHT, WORK, BUILT_ON, HOLES, ELSEWHERE, ...fields],
})

/**
 * A Decks tab as the starter makes one: area families, a line family and a count one; the work item
 * Decks concrete with its own default 0 and each family's formula as a family default.
 */
const deckTemplate = (): TakeoffTemplate => ({
  groups: [
    {
      id: 'decks',
      name: 'Decks',
      columns: { order: [], hidden: [] },
      summaryBlock: {},
      families: [
        {
          id: 'pt',
          name: 'PT decks',
          drawnAs: 'area',
          fieldDefaults: { concrete: { kind: 'formula', text: '[Concrete CY]' } },
          families: [{ id: 'pt-band', name: 'PT band beams', families: [] }],
        },
        {
          id: 'mild',
          name: 'Mild decks',
          drawnAs: 'area',
          fieldDefaults: { concrete: { kind: 'formula', text: '[Concrete CY]' } },
          families: [],
        },
        {
          id: 'thick',
          name: 'Thickened deck',
          drawnAs: 'area',
          fieldDefaults: { concrete: { kind: 'formula', text: '[Area] * [Thickness]' } },
          families: [],
        },
        { id: 'strips', name: 'Pour strips', drawnAs: 'linear', families: [] },
        { id: 'tubes', name: 'Slip tubes', drawnAs: 'count', families: [] },
      ],
    },
  ],
  tables: [],
  summary: {},
  fields: [
    { id: 'production', name: 'Production', kind: 'choice', choices: [{ id: 'p1', name: 'A' }] },
    { id: 'thickness', name: 'Thickness', kind: 'length' },
    { id: 'rebar', name: 'Rebar density', kind: 'number', unit: 'lb/sf' },
    {
      id: 'concrete-cy',
      name: 'Concrete CY',
      kind: 'number',
      quantity: 'volume',
      readOnly: true,
      default: { kind: 'formula', text: '[Area] * [Thickness]' },
    },
    {
      id: 'concrete',
      name: 'Decks concrete',
      kind: 'number',
      quantity: 'number',
      unit: 'cy',
      readOnly: true,
      default: { kind: 'formula', text: '0' },
      workItem: {},
      usedBy: ['pt', 'mild', 'thick'],
    },
  ],
})

const RECORDS: TemplateBookRecord[] = [
  {
    id: 'i-rt',
    kind: 'item',
    code: 'CL.015.RT',
    label: 'CL.015.RT Rect up to 14',
    variables: [],
    workItems: [],
    measures: [],
  },
  {
    id: 'i-rh',
    kind: 'item',
    code: 'CL.015.RH',
    label: 'CL.015.RH Rect over 14',
    variables: [],
    workItems: [],
    measures: [],
  },
  {
    id: 'i-ot',
    kind: 'item',
    code: 'CL.015.OT',
    label: 'CL.015.OT Round up to 14',
    variables: [],
    workItems: [],
    measures: [],
  },
  {
    id: 'i-oh',
    kind: 'item',
    code: 'CL.015.OH',
    label: 'CL.015.OH Round over 14',
    variables: [],
    workItems: [],
    measures: [],
  },
  {
    id: 'i-wt',
    kind: 'item',
    code: 'CL.015.WT',
    label: 'CL.015.WT Wallumn up to 14',
    variables: [],
    workItems: [],
    measures: [],
  },
  {
    id: 'i-sack',
    kind: 'item',
    code: 'CL.042',
    label: 'CL.042 Sack finish',
    variables: [],
    workItems: [],
    measures: [],
  },
  {
    id: 'a-1',
    kind: 'assembly',
    code: 'A-1',
    label: 'A-1 Wall',
    variables: [],
    workItems: [],
    measures: [],
  },
]

const COLUMN_FORMS: TemplateBookTable = {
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
    { row: 'O', col: 'over', ref: 'i-oh' },
    { row: 'W', col: '14', ref: 'i-wt' },
  ],
}
const COLUMN_WORK: TemplateBookTable = {
  id: 't-work',
  name: 'Column work',
  target: 'item',
  rowField: 'work',
  cells: [
    { row: 'Sack finish', ref: 'i-sack' },
    { row: 'Form in place', ref: null },
  ],
}
const ASSEMBLIES: TemplateBookTable = {
  id: 't-asm',
  name: 'Assemblies',
  target: 'assembly',
  rowField: 'shape',
  cells: [],
}

const withItem = (fields: TakeoffTemplateField[] = []) =>
  addWorkItem('walls', 'wi', {
    name: 'Wall template',
    unit: 'LF',
    quantity: 'length',
    formula: '[Length]',
  })(template(fields))
const itemOf = (of: TakeoffTemplate) => of.fields!.find((field) => field.id === 'wi')!.workItem!

describe('the preference', () => {
  it('hides every work item with the preference off', () => {
    const held = withItem()
    expect(workItemsShown(false)).toBe(false)
    expect(tabWorkItems(held, held.groups[0], false)).toEqual([])
    expect(tabWorkItems(held, held.groups[0], true).map((field) => field.id)).toEqual(['wi'])
  })
})

describe('the New state and Add', () => {
  it('starts empty in SF, and refuses Add until named and given a formula', () => {
    const draft = newWorkItemDraft()
    expect(draft).toMatchObject({ name: '', unit: 'SF', formula: '', pricedBy: 'item' })
    expect(addRefusal(draft)).toBe('Name the work item.')
    expect(addRefusal({ ...draft, name: 'Cure slab' })).toBe('Give it a quantity per row.')
    expect(addRefusal({ ...draft, name: 'Cure slab', formula: '[Area]' })).toBeNull()
  })

  it('Add builds addWorkItem with the unit’s quantity and the item picked', () => {
    const draft = { ...newWorkItemDraft(), name: 'Cure slab', formula: '[Area]', itemId: 'i-sack' }
    const next = addEdit('decks', 'cure', draft, RECORDS)(template())
    expect(next.fields!.find((field) => field.id === 'cure')).toEqual({
      id: 'cure',
      name: 'Cure slab',
      kind: 'number',
      quantity: 'area',
      unit: 'SF',
      readOnly: true,
      usedBy: ['decks'],
      default: { kind: 'formula', text: '[Area]' },
      workItem: { pricedBy: { kind: 'item', item: { id: 'i-sack', name: 'CL.042' } } },
    })
    const unpriced = addEdit('decks', 'cure', { ...draft, itemId: '' }, RECORDS)(template())
    expect(unpriced.fields!.find((field) => field.id === 'cure')!.workItem).toEqual({})
    const byTable = addEdit(
      'decks',
      'cure',
      { ...draft, pricedBy: 'table', tableId: 't-work' },
      RECORDS,
      [COLUMN_WORK],
    )(template())
    expect(byTable.fields!.find((field) => field.id === 'cure')!.workItem).toEqual({
      pricedBy: { kind: 'table', table: { id: 't-work', name: 'Column work' } },
    })
  })

  it('reads a unit’s quantity and keeps a book’s own unit in the list', () => {
    expect(workItemQuantityOf('cy')).toBe('volume')
    expect(workItemQuantityOf('SFCA')).toBe('area')
    expect(workItemQuantityOf('LB')).toBe('number')
    expect(workItemQuantityOf('BAGS')).toBe('number')
    expect(workItemUnitChoices('BAGS')[0]).toBe('BAGS')
    expect(workItemUnitChoices('SF')[0]).toBe('SF')
  })
})

describe('the formula box', () => {
  it('groups Tags (1 or 0, a tags field’s), Measures, then Fields, taking a tag once', () => {
    const book: FormulaToken[] = [
      { kind: 'field', id: 'measure:Area', name: 'Area', group: 'Built in' },
      { kind: 'field', id: 'shape', name: 'Shape', group: 'Fields' },
      { kind: 'field', id: 'tag', name: 'Column work: Sack finish', group: 'Tags' },
    ]
    const tokens = workItemFormulaTokens([SHAPE, WORK, HOLES], book)
    expect(tokens.map((token) => [token.group, token.name])).toEqual([
      ['Tags', 'Column work: Sack finish'],
      ['Tags', 'Column work: Form in place'],
      ['Measures', 'Area'],
      ['Fields', 'Shape'],
    ])
    expect(tokens[0].sample).toBe('1 or 0')
  })

  it('lists the measures the tab’s rows can read, by the names a formula uses, and no work item', () => {
    const decks = deckTemplate()
    const group = decks.groups[0]
    const measures = tabMeasures(group)
    // An area tab with a line and a count family: its own measures first, none no row can have.
    expect(measures.slice(0, 2)).toEqual(['Area', 'Perimeter'])
    expect(measures).toEqual(expect.arrayContaining(['Length', 'Count']))
    // On a tab of areas only, a line's Length and a count's Count are not offered.
    const areas = { ...group, families: group.families.slice(0, 3) }
    expect(tabMeasures(areas)).not.toContain('Length')
    expect(tabMeasures(areas)).not.toContain('Count')
    expect(tabMeasures(areas)).toContain('Area')
    const fields = tabFields(decks, group)
    const tokens = workItemFormulaTokens(fields, bookFormulaTokens(fields, 'concrete'), measures)
    const groups = [...new Set(tokens.map((token) => token.group))]
    expect(groups.slice(0, 2)).toEqual(['Measures', 'Fields'])
    expect(tokens.find((token) => token.group === 'Measures')!.name).toBe('Area')
    expect(tokens.some((token) => token.group === 'Fields' && token.name === 'Thickness')).toBe(
      true,
    )
    expect(tokens.some((token) => token.name === 'Decks concrete')).toBe(false)
  })

  it('hints the tab’s first measures and sizes, as mockup 1 lists them', () => {
    const decks = deckTemplate()
    expect(formulaHint(tabFields(decks, decks.groups[0]), tabMeasures(decks.groups[0]))).toBe(
      'Type [ to pick a field or measure of this tab: Area, Perimeter, Thickness, Rebar density, Production.',
    )
    expect(formulaHint([SHAPE, HEIGHT])).toBe(
      'Type [ to pick a field or measure of this tab: Height, Shape.',
    )
  })

  it('takes the example from a row of the family shown, with the work item’s unit', () => {
    const rows = [
      { name: 'Mild L1', quantity: '12', values: {}, family: 'Mild decks' },
      { name: 'Level 2 deck', quantity: '246.9', values: {}, family: 'PT decks' },
    ]
    expect(exampleValue(exampleRow(rows, { name: 'PT decks' }), 'cy')).toBe(
      'Level 2 deck: 246.9 CY',
    )
    expect(exampleValue(exampleRow(rows, null), 'SF')).toBe('Mild L1: 12 SF')
    expect(exampleRow(rows, { name: 'Screeds' })).toBeNull()
    expect(exampleValue(exampleRow([], null), 'SF')).toBeNull()
  })
})

describe('the unit select', () => {
  it('shows the list’s code for a unit held in another case (the starter’s cy)', () => {
    expect(workItemUnitValue('cy')).toBe('CY')
    expect(workItemUnitValue('sf')).toBe('SF')
    expect(workItemUnitValue('pour')).toBe('pour')
    expect(workItemUnitValue(undefined)).toBe('')
    expect(workItemUnitChoices('cy')).not.toContain('cy')
    expect(workItemUnitChoices('cy')).toContain(workItemUnitValue('cy'))
  })
})

describe('where a work item’s formula lives (WE-4)', () => {
  it('shows a family’s own formula, the one the panel was opened from, and says which', () => {
    const decks = deckTemplate()
    const field = decks.fields!.find((entry) => entry.id === 'concrete')!
    const first = workItemFormulaPlace(decks, decks.groups[0], field)
    expect(first).toMatchObject({
      text: '[Concrete CY]',
      family: { id: 'pt', name: 'PT decks' },
      holderId: 'pt',
    })
    expect(first.families.map((entry) => entry.name)).toEqual([
      'PT decks',
      'PT band beams',
      'Mild decks',
      'Thickened deck',
    ])
    expect(first.note).toBe(
      'The formula of PT decks: each family of Decks gives its own. PT band beams and Mild decks give the same; an edit here changes the formula of PT decks only.',
    )
    const opened = workItemFormulaPlace(decks, decks.groups[0], field, { name: 'thickened deck' })
    expect(opened).toMatchObject({ text: '[Area] * [Thickness]', holderId: 'thick' })
    expect(opened.note).toBe('The formula of Thickened deck: each family of Decks gives its own.')
    // A family holding none of its own reads the one over it, where an edit then goes.
    const nested = workItemFormulaPlace(decks, decks.groups[0], field, { id: 'pt-band' })
    expect(nested).toMatchObject({ text: '[Concrete CY]', holderId: 'pt' })
    expect(nested.note).toContain('It is held by PT decks, the family over it.')
  })

  it('shows the work item’s own formula where no family gives one', () => {
    const held = withItem()
    const field = held.fields!.find((entry) => entry.id === 'wi')!
    expect(workItemFormulaPlace(held, held.groups[0], field)).toEqual({
      text: '[Length]',
      family: null,
      holderId: null,
      families: [],
      note: null,
    })
  })

  it('writes an edit where the formula lives: the family’s default, else the work item’s own', () => {
    const decks = deckTemplate()
    const field = decks.fields!.find((entry) => entry.id === 'concrete')!
    const place = workItemFormulaPlace(decks, decks.groups[0], field, { id: 'pt-band' })
    const next = workItemFormulaEdit('concrete', place, '[Concrete CY] * 2')(decks)
    const families = next.groups[0].families
    expect(families[0].fieldDefaults!.concrete).toEqual({
      kind: 'formula',
      text: '[Concrete CY] * 2',
    })
    expect(families[1].fieldDefaults!.concrete).toEqual({ kind: 'formula', text: '[Concrete CY]' })
    expect(next.fields!.find((entry) => entry.id === 'concrete')!.default).toEqual({
      kind: 'formula',
      text: '0',
    })
    const held = withItem()
    const own = workItemFormulaPlace(held, held.groups[0], held.fields!.find((e) => e.id === 'wi')!)
    const edited = workItemFormulaEdit('wi', own, '[Length] * 2')(held)
    expect(edited.fields!.find((entry) => entry.id === 'wi')!.default).toEqual({
      kind: 'formula',
      text: '[Length] * 2',
    })
  })
})

describe('the formula box’s messages (mockup A)', () => {
  const decks = deckTemplate()
  const group = decks.groups[0]
  const fields = tabFields(decks, group)
  const draft = (unit: string) => checkedField(undefined, { name: 'Test', unit }, group.id)

  it('says what units a good formula gives and, for the formula as saved, a row’s value', () => {
    const { notes } = workItemFormulaChecks(decks, draft('CY'), fields)
    expect(notes('[Area] * [Thickness]', 'Level 2 deck: 246.9 CY')).toEqual([
      {
        tone: 'good',
        text: 'Gives a volume, in CY as written. Level 2 deck: 246.9 CY',
      },
      expect.objectContaining({ tone: 'good', text: expect.stringMatching(/^Reads 0 where/) }),
    ])
    expect(notes('', null)).toEqual([])
  })

  it('says a name the tab does not have, with the near miss, in red', () => {
    const { check, notes } = workItemFormulaChecks(decks, draft('CY'), fields)
    expect(notes('[Area] * [Thicknes]', null)[0]).toEqual({
      tone: 'error',
      text: 'No field or measure named Thicknes on this tab. Did you mean Thickness?',
    })
    expect(check('[Area] * [Thicknes]').some((problem) => problem.level !== 'warning')).toBe(true)
  })

  it('says a unit that does not give the work item’s, in red', () => {
    const { notes } = workItemFormulaChecks(decks, draft('SF'), fields)
    expect(notes('[Area] * [Thickness]', null)).toEqual([
      {
        tone: 'error',
        text: 'This gives a volume, and the unit is SF. Change the unit to CY, or the formula.',
      },
    ])
  })

  it('takes a measure some rows cannot have as a note, never a warning triangle', () => {
    const { check, notes } = workItemFormulaChecks(decks, draft('SF'), fields)
    expect(check('[Area]')).toEqual([])
    const said = notes('[Area]', null)
    expect(said[0]).toEqual({ tone: 'good', text: 'Gives an area, in SF as written.' })
    expect(said[1]!.tone).toBe('good')
    expect(said[1]!.text).toContain('has no Area')
    // Checked for one family (an area one), the measure reads everywhere it applies: no note.
    const pt = workItemFormulaChecks(
      decks,
      checkedField(
        decks.fields!.find((entry) => entry.id === 'concrete')!,
        { name: '', unit: '' },
        'pt',
      ),
      fields,
    )
    expect(pt.notes('[Area] * [Thickness]', null)).toEqual([
      { tone: 'good', text: 'Gives a volume, in CY as written.' },
    ])
  })
})

describe('Priced by', () => {
  it('picks an item by its code, clears it, and shows a gone one as a broken link (+9 cases)', () => {
    // picks an item by its code, clears it, and shows a gone one as a broken link
    {
      let next = pricedByItemEdit('wi', 'i-sack', RECORDS)(withItem())
      expect(itemOf(next).pricedBy).toEqual({
        kind: 'item',
        item: { id: 'i-sack', name: 'CL.042' },
      })
      expect(pricedItem(itemOf(next), RECORDS)).toEqual({ value: 'i-sack' })
      expect(pricedItem(itemOf(next), [])).toEqual({
        value: 'i-sack',
        missing: { label: 'Gone: CL.042' },
      })
      next = pricedByItemEdit('wi', '', RECORDS)(next)
      expect(itemOf(next).pricedBy).toBeUndefined()
    }
    // picks an item table, never an assembly table
    {
      const next = pricedByTableEdit('wi', 't-forms', [COLUMN_FORMS, ASSEMBLIES])(withItem())
      expect(itemOf(next).pricedBy).toEqual({
        kind: 'table',
        table: { id: 't-forms', name: 'Column forms' },
      })
      expect(
        itemOf(pricedByTableEdit('wi', 't-asm', [ASSEMBLIES])(withItem())).pricedBy,
      ).toBeUndefined()
    }
    // shows a table’s axes, bands and cells, and warns of a cell it lacks
    {
      const view = tableView(template(), COLUMN_FORMS, RECORDS)
      expect(view.down).toMatchObject({ name: 'Shape', kind: 'choice' })
      expect(view.across).toMatchObject({ name: 'Height', kind: 'bands', limits: 'Limits: 14 ft' })
      expect(view.across!.keys.map((key) => key.label)).toEqual(['Up to 14 ft', 'Over 14 ft'])
      expect(view.rows.map((row) => [row.label, ...row.cells.map((cell) => cell.text)])).toEqual([
        ['Rectangular', 'CL.015.RT', 'CL.015.RH'],
        ['Round', 'CL.015.OT', 'CL.015.OH'],
        ['Wallumn', 'CL.015.WT', 'No item'],
      ])
      expect(view.rows[2].cells[1].state).toBe('none')
      expect(view.warnings).toEqual([
        'Wallumn over 14 ft has no item: such a row is priced by nothing and raises an Issue in the estimate.',
      ])
      expect(view.tagsHint).toBeNull()
    }
    // words a stored length’s bands in ft (m on a metric book), the Over band last, never raw
    {
      const bay: TakeoffTemplateField = { id: 'bay', name: 'Bay height', kind: 'length' }
      const forms: TemplateBookTable = {
        id: 't-deck',
        name: 'Deck forms',
        target: 'item',
        rowField: 'shape',
        colField: 'bay',
        colBands: [1828.8000000000002, 3657.6000000000004],
        cells: [{ row: 'R', col: '*', ref: 'i-rt' }],
      }
      const view = tableView(template([bay]), forms, RECORDS)
      expect(view.across!.limits).toBe('Limits: 6 ft, 12 ft')
      expect(view.across!.keys).toEqual([
        { key: '1828.8000000000002', label: 'Up to 6 ft' },
        { key: '3657.6000000000004', label: 'Up to 12 ft' },
        { key: 'over', label: 'Over 12 ft' },
      ])
      const metric = { ...template([bay]), summary: { unitSystem: 'metric' as const } }
      expect(tableView(metric, forms, RECORDS).across!.limits).toBe('Limits: 1.829 m, 3.658 m')
      // Kept in the assemblies' unit (a column's Height in ft): read as kept.
      const kept = tableView(
        template([{ ...bay, id: 'height-mm', name: 'Height' }]),
        { ...COLUMN_FORMS, colField: 'height-mm', colUnit: 'ft' },
        RECORDS,
      )
      expect(kept.across!.keys.map((key) => key.label)).toEqual(['Up to 14 ft', 'Over 14 ft'])
      expect(tableBandUnit(template([bay]), forms, 'col')).toEqual({ label: 'ft', factor: 304.8 })
    }
    // widens the cells table past the panel only when its columns would not fit (WE43)
    {
      expect(tableCellsWidth(1)).toBe('max(100%, 256px)')
      expect(tableCellsWidth(5)).toBe('max(100%, 832px)')
      // No Across: the one Item column.
      expect(tableCellsWidth(0)).toBe('max(100%, 256px)')
    }
    // gives each cell the keys it is saved under, its own ref, and an every-band cover
    {
      const view = tableView(
        template(),
        { ...COLUMN_FORMS, cells: [...COLUMN_FORMS.cells, { row: 'W', col: '*', ref: null }] },
        RECORDS,
      )
      expect(view.rows.map((row) => row.key)).toEqual(['R', 'O', 'W'])
      expect(view.rows[0].cells[1]).toEqual({
        text: 'CL.015.RH',
        state: 'item',
        row: 'R',
        col: 'over',
        ref: 'i-rh',
      })
      expect(view.rows[2].cells[1]).toEqual({
        text: 'No item',
        state: 'nothing',
        row: 'W',
        col: 'over',
        covered: true,
      })
      const bare = tableView(template(), { ...COLUMN_WORK, cells: [] }, RECORDS)
      expect(bare.rows[0].cells[0]).toEqual({ text: 'No item', state: 'none', row: 'Sack finish' })
    }
    // names each table by its axes for a work item’s header, a table on a missing field not
    {
      const { colField: _across, colBands: _bands, ...oneAxis } = COLUMN_FORMS
      const axes = workItemTableAxes(template(), [
        COLUMN_FORMS,
        { ...oneAxis, id: 't-mix', rowField: 'mix' },
        { ...COLUMN_FORMS, id: 't-gone', rowField: 'gone' },
      ])
      expect([...axes]).toEqual([
        [COLUMN_FORMS.id, 'Shape × Height'],
        ['t-mix', 'Mix'],
      ])
    }
    // reads a cell of every band, a cell of nothing and a record gone
    {
      const view = tableView(
        template(),
        {
          ...COLUMN_FORMS,
          cells: [
            { row: 'R', col: '*', ref: 'i-rt' },
            { row: 'O', col: '14', ref: null },
            { row: 'O', col: 'over', ref: 'gone' },
            { row: 'W', col: '*', ref: 'i-wt' },
          ],
        },
        RECORDS,
      )
      expect(view.rows.map((row) => row.cells.map((cell) => cell.state))).toEqual([
        ['item', 'item'],
        ['nothing', 'gone'],
        ['item', 'item'],
      ])
      expect(view.warnings).toEqual([])
    }
    // on a tags field, lists one line per tag and says a row is priced once per tag
    {
      const view = tableView(template(), COLUMN_WORK, RECORDS)
      expect(view.down.kind).toBe('tags')
      expect(view.across).toBeNull()
      expect(view.rows.map((row) => [row.label, row.cells[0].text])).toEqual([
        ['Sack finish', 'CL.042'],
        ['Form in place', 'No item'],
      ])
      expect(view.warnings).toEqual([])
      expect(view.tagsHint).toMatch(/^On a tags field a row is priced once for each tag it holds/)
    }
    // says a choice the table lacks, and a field the template does not have
    {
      const lacking = tableView(template(), { ...COLUMN_WORK, cells: [] }, RECORDS)
      expect(lacking.warnings[0]).toBe(
        'Sack finish has no item: such a row is priced by nothing and raises an Issue in the estimate.',
      )
      expect(
        tableView(template(), { ...COLUMN_WORK, rowField: 'gone' }, RECORDS).down.missing,
      ).toBe(true)
    }
  })
})

describe('Split lines by', () => {
  it('offers the tab’s choice fields on objects and Levels, and toggles them', () => {
    const held = withItem()
    const choices = splitChoices(held, held.groups[0], 'wi')
    expect(choices.map((choice) => choice.name)).toEqual([
      'Shape',
      'Column work',
      'Built on',
      'Levels',
    ])
    expect(choices.at(-1)!.id).toBe(LEVELS_FIELD_ID)
    expect(splitSummary(itemOf(held), choices)).toBe('Nothing')
    let next = splitToggleEdit('wi', itemOf(held), LEVELS_FIELD_ID)(held)
    expect(itemOf(next).splitLinesBy).toEqual([LEVELS_FIELD_ID])
    expect(splitSummary(itemOf(next), choices)).toBe('Levels')
    next = splitToggleEdit('wi', itemOf(next), LEVELS_FIELD_ID)(next)
    expect(itemOf(next).splitLinesBy).toBeUndefined()
  })
})

describe('Cost under', () => {
  it('offers single choice fields, prefilled by the tab of each choice’s name', () => {
    const held = withItem()
    expect(hostFields(held, held.groups[0]).map((field) => field.id)).toEqual(['shape', 'built-on'])
    expect(prefilledHosts(held, BUILT_ON)).toEqual({ 'on-footings': 'footings' })
    const next = costUnderEdit(held, 'wi', 'built-on')
    if ('refusal' in next) throw new Error(next.refusal)
    expect(itemOf(next(held)).costUnder).toEqual({
      field: 'built-on',
      hosts: { 'on-footings': 'footings' },
    })
  })

  it('says so when no choice names a tab, and changes one host at a time', () => {
    const held = withItem()
    expect(costUnderEdit(held, 'wi', 'shape')).toEqual({
      refusal: 'No choice of Shape is named as a tab: pick the tab for at least one choice.',
    })
    const under = { field: 'built-on', hosts: { 'on-footings': 'footings' } }
    const added = hostChoiceEdit(held, 'wi', under, 'on-slab', 'decks')
    if ('refusal' in added) throw new Error(added.refusal)
    expect(itemOf(added(held)).costUnder!.hosts).toEqual({
      'on-footings': 'footings',
      'on-slab': 'decks',
    })
    const cleared = hostChoiceEdit(held, 'wi', under, 'on-footings', '')
    if ('refusal' in cleared) throw new Error(cleared.refusal)
    expect(itemOf(cleared(held)).costUnder).toBeUndefined()
  })

  it('shows the first rows with the tab each puts its cost under', () => {
    const held = withItem()
    const rows = [
      { name: 'W1', quantity: '120', values: { 'built-on': 'Footings' } },
      { name: 'W2', quantity: '86', values: { 'built-on': 'Slab on grade' } },
      { name: 'W3', quantity: '40', values: { 'built-on': null } },
    ]
    expect(
      costUnderExample(
        held,
        held.groups[0],
        { field: 'built-on', hosts: { 'on-footings': 'footings', 'on-slab': 'decks' } },
        rows,
        'LF',
      ),
    ).toEqual([
      { row: 'W1, 120 LF', builtOn: 'Footings', costUnder: 'Footings' },
      { row: 'W2, 86 LF', builtOn: 'Slab on grade', costUnder: 'Decks' },
      { row: 'W3, 40 LF', builtOn: null, costUnder: 'Walls' },
    ])
  })
  it('names no field for a work item with no host field set (Decks has no Built on)', () => {
    const held = withItem()
    const hosts = hostFields(held, held.groups[0])
    const none = costUnderView('Decks', hosts, undefined, null)
    expect(none.builtOn).toBe(false)
    expect(none.field).toBeNull()
    expect(none.words.builtOn).toBe(
      "A field of the row names its host, which you choose: a row on a host puts this cost under the host's tab. A row with no host stays under Decks.",
    )
    for (const host of hosts) expect(none.words.builtOn).not.toContain(host.name)
    // Picked: the person chooses the field; still none is guessed.
    const picked = costUnderView('Decks', hosts, undefined, { fieldId: null })
    expect(picked.builtOn).toBe(true)
    expect(picked.field).toBeNull()
    expect(picked.words.builtOn).toMatch(/^Choose the field of the row that names its host:/)
    // Chosen, not saved yet (no choice named as a tab): that field is named.
    const chosen = costUnderView('Decks', hosts, undefined, { fieldId: 'shape' })
    expect(chosen.field?.id).toBe('shape')
    expect(chosen.words.builtOn).toMatch(/^The row's Shape:/)
  })

  it('names the saved host field, says when it is gone, and when the tab has none', () => {
    const held = withItem()
    const hosts = hostFields(held, held.groups[0])
    const saved = costUnderView('Walls', hosts, { field: 'built-on', hosts: {} }, null)
    expect(saved.builtOn).toBe(true)
    expect(saved.words.builtOn).toBe(
      "The row's Built on: a row on a host puts this cost under the host's tab. A row with no host stays under Walls.",
    )
    const gone = costUnderView('Walls', hosts, { field: 'gone', hosts: {} }, null)
    expect(gone.field).toBeNull()
    expect(gone.words.builtOn).toMatch(/^The field it read the host from is no longer on this tab/)
    expect(costUnderView('Walls', [], undefined, null).words.builtOn).toBe(
      'This tab has no choice field to read a host from.',
    )
  })
})

describe('the Columns menu (WE34)', () => {
  const choices = [
    { id: 'name', header: 'Condition', visible: true },
    { id: 'area', header: 'Area', visible: true },
    { id: 'c-forms', header: 'Set and strip forms', visible: true },
    { id: 'c-rental', header: 'Form rental', visible: false },
    { id: 'c-grind', header: 'Grind ceilings', visible: false },
    { id: 'c-cure', header: 'Cure', visible: true },
  ]
  const items = [
    { columnId: 'c-forms', name: 'Set and strip forms', total: 30000, totalText: '30,000 SF' },
    { columnId: 'c-rental', name: 'Form rental', total: 30000 },
    { columnId: 'c-grind', name: 'Grind ceilings', total: 0 },
    { columnId: 'c-cure', name: 'Cure', total: 0 },
  ]

  it('lists the other columns, then work items with a quantity, then those with none', () => {
    const menu = workItemsColumnsMenu(choices, items)
    expect(menu.options.map((option) => [option.group ?? '', option.name, option.checked])).toEqual(
      [
        ['', 'Condition', true],
        ['', 'Area', true],
        ['Work items · 2 of 4 shown', 'Set and strip forms · 30,000 SF', true],
        ['Work items · 2 of 4 shown', 'Form rental', false],
        ['No quantity on any row · 2', 'Grind ceilings', false],
        ['No quantity on any row · 2', 'Cure', true],
      ],
    )
    expect(menu).toMatchObject({ hidden: 2, shown: 2, total: 4 })
  })

  it('is the plain list with no work item column', () => {
    const menu = workItemsColumnsMenu(choices.slice(0, 2), [])
    expect(menu.options.map((option) => option.name)).toEqual(['Condition', 'Area'])
    expect(menu.hidden).toBe(0)
  })
})

describe('the workbook’s side', () => {
  it('finds each work item’s column by its field’s book id', () => {
    const specs = new Map<string, unknown>([
      ['m:area', { of: 'measure', measure: 'Area' }],
      ['f:1', { of: 'field', field: { templateId: 'wi' } }],
      ['f:2', { of: 'workItem', field: { templateId: 'other' } }],
      ['f:3', { of: 'field', field: { templateId: 'plain' } }],
    ])
    expect([...workItemColumnIds(specs, new Set(['wi', 'other']))]).toEqual([
      ['wi', 'f:1'],
      ['other', 'f:2'],
    ])
  })

  it('reads the first rows’ values by book field id', () => {
    const rows = workItemExampleRows(
      [
        {
          label: 'W1',
          fields: {
            'p-built': { templateId: 'built-on', value: 'Footings' },
            'p-work': { templateId: 'work', value: ['Sack finish', 'Form in place'] },
            'p-own': { value: 3 },
          },
        },
        { label: 'W2' },
      ],
      (index) => (index === 0 ? '120' : null),
      1,
    )
    expect(rows).toEqual([
      {
        name: 'W1',
        quantity: '120',
        values: { 'built-on': 'Footings', work: 'Sack finish, Form in place' },
      },
    ])
  })
})
