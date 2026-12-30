import { describe, expect, it } from 'vitest'
import type { AgentMarkupPart, AgentTakeoffFolderInfo } from '../agent/core/quantities'
import { fieldReadOnlyMessage, REPEAT_FIELD_ID } from '../pdf/model/field'
import type { TakeoffBookTemplate, TakeoffTemplateGroup } from './contract/template'
import { EMPTY_TAKEOFF_TEMPLATE } from './contract/template'
import type { TakeoffTemplateField } from './contract/fields'
import {
  conditionFamilyIds,
  elementFields,
  fieldCellSource,
  fieldsWithPricedByNames,
  fieldChainView,
  fieldReadOnlyReason,
  fieldReadOnlyWords,
  groupHiddenFields,
  handRowFields,
  mixedWords,
  partRepeat,
  rowFieldsOf,
  rowHoldsOwnFieldValue,
  splitFieldIds,
  TAKEOFF_REPEAT_FIELD_ID,
  type TakeoffPortField,
  workItemFieldsOf,
} from './field-columns'
import type { TakeoffTemplate } from './contract/template'
import { editField } from './contract/template-edits'
import { addWorkItem, setWorkItem } from './contract/work-item-edits'
import { touchedTemplateFields } from './touched-fields'

const folders: AgentTakeoffFolderInfo[] = [
  { id: 'walls', name: 'Walls', parentId: null, family: true },
  { id: 'cip', name: 'CIP walls', parentId: 'walls', family: true },
  { id: 'decks', name: 'Decks', parentId: null, family: true },
]

const phase: TakeoffPortField = {
  id: 'phase',
  name: 'Phase',
  kind: 'choice',
  order: 2,
  splitRows: true,
  choices: [{ name: 'Podium' }, { name: 'Tower', usedBy: ['decks'] }],
}
const height: TakeoffPortField = { id: 'height', name: 'Height', kind: 'length', order: 1 }
const mix: TakeoffPortField = {
  id: 'mix',
  name: 'Mix',
  kind: 'choice',
  order: 3,
  usedBy: ['decks'],
  splitRows: true,
}
const thickness: TakeoffPortField = {
  id: 'band',
  name: 'Band thickness',
  kind: 'choice',
  order: 4,
  splitRows: true,
  drawingReads: true,
}

const part = (more: Partial<AgentMarkupPart>): AgentMarkupPart => ({
  markupId: 'm',
  conditionId: 'c',
  pageId: 'p',
  zones: [],
  quantities: [],
  ...more,
})

describe('the fields rows split by (F21)', () => {
  it('splits by a choice field with its switch on that reaches the family, in the list’s order', () => {
    expect(splitFieldIds([mix, height, phase, thickness], ['cip', 'walls'])).toEqual(['phase'])
    expect(splitFieldIds([mix, height, phase], ['decks'])).toEqual(['phase', 'mix'])
  })

  it('never splits by a number or a field the drawing reads', () => {
    expect(splitFieldIds([{ ...height, splitRows: true }, thickness], ['walls'])).toEqual([])
  })

  it('reads a condition’s families nearest first, for Used by', () => {
    expect(conditionFamilyIds({ folderId: 'cip' }, folders)).toEqual(['cip', 'walls'])
    expect(conditionFamilyIds({ family: { id: 'decks', name: 'Decks' } }, folders)).toEqual([
      'decks',
    ])
  })
})

describe('a tab’s field columns (F20)', () => {
  const tab = (
    conditions: { folderId?: string }[],
    hidden?: Parameters<typeof elementFields>[1],
    fields = [phase, height, mix],
  ) => elementFields([{ fields, folders, conditions }], hidden)

  it('shows every field its families use, in the list’s order, then Repeat', () => {
    expect(tab([{ folderId: 'cip' }]).map((field) => field.name)).toEqual([
      'Height',
      'Phase',
      'Repeat',
    ])
    expect(tab([{ folderId: 'decks' }]).map((field) => field.name)).toEqual([
      'Height',
      'Phase',
      'Mix',
      'Repeat',
    ])
  })

  it('offers only the choices the tab’s families are given (U2)', () => {
    const walls = tab([{ folderId: 'cip' }]).find((field) => field.key === 'phase')
    expect(walls?.choices).toEqual(['Podium'])
    const decks = tab([{ folderId: 'decks' }]).find((field) => field.key === 'phase')
    expect(decks?.choices).toEqual(['Podium', 'Tower'])
  })

  it('hides what its book’s group and its families hide', () => {
    const linked = [{ ...height, templateId: 't-height' }, phase]
    const byBook = tab([{ folderId: 'cip' }], { templateIds: new Set(['t-height']) }, linked)
    expect(byBook.find((field) => field.name === 'Height')?.hidden).toBe(true)
    const hiding = folders.map((folder) =>
      folder.id === 'walls' ? { ...folder, hiddenFields: ['phase'] } : folder,
    )
    const byFamily = elementFields([
      { fields: [phase, height], folders: hiding, conditions: [{ folderId: 'cip' }] },
    ])
    expect(byFamily.find((field) => field.name === 'Phase')?.hidden).toBe(true)
    expect(byFamily.find((field) => field.name === 'Height')?.hidden).toBeUndefined()
  })

  it('is one column across scopes for one book field, with each scope’s id', () => {
    const one = elementFields([
      {
        fields: [{ ...height, templateId: 't' }],
        folders,
        conditions: [{ folderId: 'cip' }],
      },
      {
        fields: [{ ...height, id: 'height-2', name: 'Height (Walls)', templateId: 't' }],
        folders,
        conditions: [{ folderId: 'cip' }],
      },
    ])
    expect(one.filter((field) => !field.repeat)).toHaveLength(1)
    expect(one[0].ids).toEqual(['height', 'height-2'])
  })

  it('has Repeat by its fixed id', () => {
    expect(TAKEOFF_REPEAT_FIELD_ID).toBe(REPEAT_FIELD_ID)
    expect(tab([]).at(-1)?.repeat).toBe(true)
  })
})

describe('a book’s columns as fields (F20)', () => {
  it('hides the fields its group hides, and those its hidden columns name', () => {
    const group = {
      hiddenFields: ['f-phase'],
      columns: { order: [], hidden: [{ kind: 'field', field: { id: 'f-mix', name: 'Mix' } }] },
    } as unknown as TakeoffTemplateGroup
    expect([...groupHiddenFields(group)].sort()).toEqual(['f-mix', 'f-phase'])
  })
})

describe('a row’s field cells (F5, F6, F18)', () => {
  it('carries each field with its origin, and leaves the measures to the row’s measures', () => {
    const fields = rowFieldsOf(
      part({
        fields: [
          { fieldId: 'measure:area', name: 'Area', kind: 'number', value: 12, origin: 'drawing' },
          { fieldId: 'phase', name: 'Phase', kind: 'choice', value: 'Podium', origin: 'zone' },
        ],
      }),
    )
    expect(Object.keys(fields)).toEqual(['phase'])
    expect(fields.phase).toMatchObject({ value: 'Podium', origin: 'zone' })
  })

  it('keeps parts only where they differ: a wall across two heights reads Mixed', () => {
    const across = {
      fieldId: 'height',
      name: 'Height',
      kind: 'length' as const,
      value: 6000,
      origin: 'zone' as const,
      parts: [
        { value: 6000, origin: 'zone' as const, share: 0.5 },
        { value: 3000, origin: 'zone' as const, share: 0.5 },
      ],
    }
    const same = { ...across, fieldId: 'other', parts: [across.parts[0], across.parts[0]] }
    const fields = rowFieldsOf(part({ fields: [across, same] }))
    expect(fields.height.parts).toHaveLength(2)
    expect(fields.other.parts).toBeUndefined()
    expect(mixedWords(fields.height, (mm) => `${mm / 1000} m`)).toBe('Mixed: 6 m / 3 m (by zone)')
  })

  it('reads Repeat from the port, else from its field, else 1', () => {
    expect(partRepeat(part({ repeat: 9 }))).toBe(9)
    expect(
      partRepeat(
        part({
          fields: [
            { fieldId: REPEAT_FIELD_ID, name: 'Repeat', kind: 'number', value: 3, origin: 'zone' },
          ],
        }),
      ),
    ).toBe(3)
    expect(partRepeat(part({}))).toBe(1)
  })
})

describe('a cell’s source (F23, F26 to F29, F32)', () => {
  const cell = (over: object) => ({
    fieldId: 'height',
    name: 'Height',
    kind: 'length' as const,
    value: 3000,
    origin: 'condition' as const,
    ...over,
  })

  it('reads one mark, in the owner’s order', () => {
    expect(fieldCellSource(cell({ origin: 'hand', readOnly: 'Why' })).mark).toBe('lock')
    expect(fieldCellSource(cell({ origin: 'item' })).mark).toBe('hand')
    expect(fieldCellSource(cell({ origin: 'view' })).mark).toBe('place')
    expect(fieldCellSource(cell({ origin: 'zone', formula: '[A]' })).mark).toBe('place')
    expect(fieldCellSource(cell({ formula: '[A]' })).mark).toBe('formula')
    expect(fieldCellSource(cell({})).mark).toBeNull()
    expect(fieldCellSource(cell({ origin: 'hand', notUsed: true })).mark).toBeNull()
  })

  it('counts sources where parts differ: two zones are one', () => {
    const zone = (value: number) => ({ value, origin: 'zone' as const })
    expect(fieldCellSource(cell({ parts: [zone(1), zone(2)] }))).toEqual({ mark: 'place' })
    expect(
      fieldCellSource(cell({ parts: [zone(1), { value: 2, origin: 'hand' as const }] })),
    ).toEqual({ mark: null, count: 2 })
  })

  it('finds rows holding a value by hand or on their items', () => {
    expect(rowHoldsOwnFieldValue({ a: cell({ origin: 'item' }) })).toBe(true)
    expect(rowHoldsOwnFieldValue({ a: cell({}) })).toBe(false)
    expect(rowHoldsOwnFieldValue({ a: cell({ origin: 'hand', notUsed: true }) })).toBe(false)
    expect(
      rowHoldsOwnFieldValue({ a: cell({ parts: [{ value: 1, origin: 'hand' as const }] }) }),
    ).toBe(true)
    expect(rowHoldsOwnFieldValue(undefined)).toBe(false)
  })

  it('draws the port’s levels, with the numbers and what a formula gives under an override', () => {
    const view = fieldChainView(
      cell({ origin: 'hand' }),
      {
        levels: [
          { origin: 'hand', given: true, value: 3000, used: true },
          { origin: 'zone', given: false, value: null, used: false },
          {
            origin: 'condition',
            given: true,
            value: 2500,
            used: false,
            formula: '[A] * 2',
            filled: '1250 * 2',
          },
        ],
      },
      (mm) => `${mm / 1000} m`,
    )
    expect(view.value).toBe('3 m')
    expect(view.rows.map((row) => [row.level, row.value, row.used])).toEqual([
      ['On this row', '3 m', true],
      ['Zone', 'None', false],
      ['Condition', '2.5 m', false],
    ])
    expect(view.rows[2].formula).toBe('1250 * 2')
    expect(view.formulaGives).toBe('2.5 m')
  })

  it('reads the used value and the one below where the port gives no chain', () => {
    const view = fieldChainView(
      cell({
        origin: 'item',
        below: { value: 2000, origin: 'family' as const },
        parts: [{ value: 1, origin: 'zone' as const, share: 0.25, zone: 'Office' }],
      }),
      null,
      String,
      { family: { label: 'Edit family', onOpen: () => {} } },
    )
    expect(view.value).toBe('Mixed')
    expect(view.rows.map((row) => row.level)).toEqual(['On its items', 'Family'])
    expect(view.rows[1].link?.label).toBe('Edit family')
    expect(view.parts).toEqual([{ label: 'Office · 25%', value: '1' }])
  })

  it('says why a read-only field takes no edit, in the PDF side’s words', () => {
    expect(fieldReadOnlyWords('Waste')).toBe(fieldReadOnlyMessage('Waste'))
    const fields = rowFieldsOf(
      part({
        fields: [{ fieldId: 'waste', name: 'Waste', kind: 'number', value: 5, origin: 'default' }],
      }),
      new Set(['waste']),
    )
    expect(fields.waste.readOnly).toBe(fieldReadOnlyMessage('Waste'))
    const column = { ids: ['waste'], name: 'Waste', readOnly: true as const }
    expect(fieldReadOnlyReason(fields, column)).toBe(fieldReadOnlyMessage('Waste'))
    expect(fieldReadOnlyReason(undefined, column)).toBe(fieldReadOnlyMessage('Waste'))
    expect(fieldReadOnlyReason({}, { ids: ['x'], name: 'X' })).toBeUndefined()
  })

  it('skips a hand row’s value on a read-only field', () => {
    const fields = handRowFields(
      [{ key: 'waste', name: 'Waste', kind: 'number', ids: ['waste'], readOnly: true }],
      { waste: 9 },
    )
    expect(fields.waste).toMatchObject({ value: null, origin: null })
    expect(fields.waste.readOnly).toBe(fieldReadOnlyMessage('Waste'))
  })
})

describe('work items across scopes (WE21)', () => {
  it('carries the work item onto the merged column and maps its fields’ ids across scopes', () => {
    const finish = (id: string): TakeoffPortField => ({
      id,
      name: 'Finish',
      kind: 'choice',
      order: 1,
      templateId: 't-finish',
      choices: [{ name: 'Broom' }],
    })
    const curb = (id: string, splitBy: string, workItem = true): TakeoffPortField => ({
      id,
      name: 'Curb forms',
      kind: 'number',
      order: 2,
      templateId: 't-curb',
      quantity: 'area',
      ...(workItem ? { workItem: { splitLinesBy: [splitBy] } } : {}),
    })
    const setup = {
      fields: elementFields([
        { fields: [finish('fa'), curb('ca', 'fa', false)], folders, conditions: [] },
        { fields: [finish('fb'), curb('cb', 'fb')], folders, conditions: [] },
      ]),
    }
    expect(setup.fields.find((field) => field.key === 't-curb')?.workItem).toEqual({
      splitLinesBy: ['fb'],
    })
    expect(workItemFieldsOf(setup)).toEqual([
      {
        fieldIds: ['ca', 'cb'],
        templateId: 't-curb',
        name: 'Curb forms',
        quantity: 'area',
        workItem: { splitLinesBy: ['fb'] },
        fieldAliases: { fb: ['fa', 'fb'] },
      },
    ])
  })
})

describe('a work item’s Priced by in the reading (WE7)', () => {
  const book: TakeoffBookTemplate = {
    bookId: 'b',
    bookName: 'Concrete',
    revision: 'r1',
    template: {
      ...EMPTY_TAKEOFF_TEMPLATE,
      fields: [{ id: 't-system', name: 'Forming system', kind: 'choice' } as TakeoffTemplateField],
    },
    pricedByNames: {
      tables: {
        'lt-dk-rental': { name: 'Deck form rental by forming system', fields: ['t-system'] },
      },
      items: { 'dk-040': { code: 'DK.040', name: 'Wet finish, deck' } },
    },
  }
  const priced = (
    id: string,
    kind: 'item' | 'table',
    recordId: string,
    bookId = 'b',
  ): TakeoffPortField => ({
    id,
    name: id,
    kind: 'number',
    order: 1,
    workItem: { pricedBy: { kind, bookId, recordId, name: recordId } },
  })

  it('names a table and its axes, and an item’s code and name, from the field’s book', () => {
    const [rental, finish] = fieldsWithPricedByNames(
      [priced('rental', 'table', 'lt-dk-rental'), priced('finish', 'item', 'dk-040')],
      [book],
    )
    expect(rental?.workItem?.pricedBy).toEqual({
      kind: 'table',
      bookId: 'b',
      recordId: 'lt-dk-rental',
      name: 'Deck form rental by forming system',
      by: 'Forming system',
    })
    expect(finish?.workItem?.pricedBy).toMatchObject({ name: 'DK.040', label: 'Wet finish, deck' })
  })

  it('leaves a field of another book, a record the book lacks and a plain field as they are', () => {
    const fields = [
      priced('other', 'table', 'lt-dk-rental', 'b2'),
      priced('gone', 'table', 'lt-gone'),
      phase,
    ]
    const out = fieldsWithPricedByNames(fields, [book])
    out.forEach((field, index) => expect(field).toBe(fields[index]))
    const plain = [phase, height]
    expect(fieldsWithPricedByNames(plain, [book])).toBe(plain)
  })
})

describe('touched-fields', () => {
  const TEMPLATE: TakeoffTemplate = {
    groups: [
      {
        id: 'g-decks',
        name: 'Decks',
        columns: { order: [], hidden: [] },
        summaryBlock: {},
        families: [],
      },
    ],
    fields: [
      { id: 'f-area', name: 'Area', kind: 'number' },
      { id: 'f-mix', name: 'Mix', kind: 'choice', choices: [{ id: 'c-4', name: '4000' }] },
    ],
    tables: [],
    summary: {},
  }

  const withCure = addWorkItem('g-decks', 'wi-cure', {
    name: 'Cure slab',
    unit: 'SF',
    formula: '[Area]',
    workItem: {},
  })(TEMPLATE)

  describe('touchedTemplateFields (WE44)', () => {
    it('names a new work item, and not the fields it left alone', () => {
      expect(touchedTemplateFields(TEMPLATE, withCure)).toEqual(['wi-cure'])
    })

    it('names the work item an edit of its formula or Split lines by changed', () => {
      const formula = editField('wi-cure', { default: { kind: 'formula', text: '[Area] * 2' } })
      expect(touchedTemplateFields(withCure, formula(withCure))).toEqual(['wi-cure'])
      const split = setWorkItem('wi-cure', { splitLinesBy: ['f-mix'] })
      expect(touchedTemplateFields(withCure, split(withCure))).toEqual(['wi-cure'])
    })

    it('names a field gone, and nothing when only the keys’ order moved', () => {
      expect(touchedTemplateFields(withCure, TEMPLATE)).toEqual(['wi-cure'])
      const reordered = JSON.parse(
        JSON.stringify(withCure, (_key, value: unknown) =>
          value && typeof value === 'object' && !Array.isArray(value)
            ? Object.fromEntries(Object.entries(value).reverse())
            : value,
        ),
      ) as TakeoffTemplate
      expect(touchedTemplateFields(withCure, reordered)).toEqual([])
    })
  })
})
