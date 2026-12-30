/** A tab's layout list and its single-item families. */
import { describe, expect, it } from 'vitest'
import type { TakeoffTemplate, TakeoffTemplateGroup } from './template'
import {
  columnLabel,
  familyHoldsMore,
  groupLayoutRows,
  isSingleItemFamily,
  moveLayoutRow,
  setBlockFromSheet,
  setLayoutRowShown,
  setTabLayoutFromSheet,
  type TemplateBookRecord,
  type TemplateLayoutRow,
  withWorkItemsHidden,
} from './template-edits'

const forms = { kind: 'workItem' as const, workItem: { id: 'm-forms', name: 'Forms' } }
const concrete = { kind: 'workItem' as const, workItem: { id: 'm-concrete', name: 'Concrete' } }
const rebar = { kind: 'workItem' as const, workItem: { id: 'm-rebar', name: 'Rebar' } }

const wall: TemplateBookRecord = {
  id: 'a-wall',
  kind: 'assembly',
  code: 'A.WL',
  label: 'A.WL Wall',
  variables: [
    { id: 'measure:length', name: 'Length' },
    { id: 'f-height', name: 'Height' },
    { id: 'own-pours', name: 'Pours' },
  ],
  measures: ['Length'],
  formulas: [{ id: 'volume', name: 'Volume', formula: '[Length] * 2' }],
  workItems: [forms.workItem, concrete.workItem],
}

const items: TemplateBookRecord = {
  id: 'i-rebar',
  kind: 'item',
  code: 'RB',
  label: 'RB Rebar',
  variables: [],
  measures: [],
  workItems: [rebar.workItem],
}

const records = [wall, items]

const tab = (rest: Partial<TakeoffTemplateGroup> = {}): TakeoffTemplateGroup => ({
  id: 'g',
  name: 'Walls',
  columns: { order: [], hidden: [] },
  summaryBlock: {},
  families: [
    {
      id: 'f',
      name: 'Walls',
      classRecord: { id: 'a-wall', name: 'A.WL', kind: 'assembly' },
      families: [],
    },
  ],
  ...rest,
})

const book = (group: TakeoffTemplateGroup): TakeoffTemplate => ({
  groups: [group],
  fields: [
    { id: 'f-height', name: 'Height', kind: 'number' },
    { id: 'f-mix', name: 'Mix', kind: 'choice', choices: [] },
    { id: 'f-other', name: 'Elsewhere', kind: 'number', usedBy: ['other-tab'] },
  ],
  tables: [],
  summary: {},
})

const rowsOf = (template: TakeoffTemplate) =>
  groupLayoutRows(template, template.groups[0]!, records)

const named = (rows: readonly TemplateLayoutRow[], name: string) => {
  const row = rows.find((entry) => JSON.stringify(entry.column).includes(`"${name}"`))
  if (!row) throw new Error(`No row ${name}`)
  return row
}

describe('groupLayoutRows', () => {
  it('groups each column once: Drawing, Fields, Results, Work items', () => {
    const rows = rowsOf(book(tab()))
    const of = (section: string) =>
      rows.filter((row) => row.section === section).map((row) => row.id)
    expect(of('drawing')).toEqual(['measure:Length'])
    expect(of('fields')).toEqual(['field:f-height', 'field:f-mix', 'field:own-pours'])
    expect(of('results')).toEqual(['formula:volume'])
    expect(of('workItems')).toEqual(['workItem:m-forms', 'workItem:m-concrete'])
  })

  it('lists a book field no assembly reads, and not one that reaches only another tab', () => {
    const ids = rowsOf(book(tab())).map((row) => row.id)
    expect(ids).toContain('field:f-mix')
    expect(ids).not.toContain('field:f-other')
  })

  it('reads a field hidden by hiddenFields as well as by columns', () => {
    const rows = rowsOf(
      book(
        tab({
          hiddenFields: ['f-mix'],
          columns: {
            order: [],
            hidden: [{ kind: 'field', field: { id: 'f-height', name: 'Height' } }],
          },
        }),
      ),
    )
    expect(named(rows, 'Mix').shown).toBe(false)
    expect(named(rows, 'Height').shown).toBe(false)
    expect(named(rows, 'Length').shown).toBe(true)
    // What shows comes first, as only that has a place to move.
    expect(rows.at(-1)?.shown).toBe(false)
  })
})

describe('setLayoutRowShown', () => {
  it('shows a field hidden by hiddenFields, and leaves the other hidden ones', () => {
    const template = book(tab({ hiddenFields: ['f-mix', 'measure:gone'] }))
    const next = setLayoutRowShown('g', named(rowsOf(template), 'Mix'), true)(template)
    expect(next.groups[0]?.hiddenFields).toEqual(['measure:gone'])
    expect(named(rowsOf(next), 'Mix').shown).toBe(true)
  })

  it('drops hiddenFields once it holds nothing', () => {
    const template = book(tab({ hiddenFields: ['f-mix'] }))
    const next = setLayoutRowShown('g', named(rowsOf(template), 'Mix'), true)(template)
    expect(next.groups[0]).not.toHaveProperty('hiddenFields')
  })

  it('hides through the saved columns', () => {
    const template = book(tab())
    const next = setLayoutRowShown('g', named(rowsOf(template), 'Forms'), false)(template)
    expect(next.groups[0]?.columns.hidden).toEqual([forms])
    expect(setLayoutRowShown('g', { column: forms }, true)(next).groups[0]?.columns).toEqual({
      order: [forms],
      hidden: [],
    })
  })

  it('saves an assembly’s own row as a column the validator takes', () => {
    const template = book(tab())
    const next = setLayoutRowShown('g', named(rowsOf(template), 'Pours'), false)(template)
    expect(next.groups[0]?.columns.hidden).toEqual([
      { kind: 'field', field: { id: 'own-pours', name: 'Pours' } },
    ])
    expect(named(rowsOf(next), 'Pours')).toMatchObject({ shown: false, stale: false })
  })
})

describe('moveLayoutRow', () => {
  it('moves past the row above in its own group, wherever the others sit', () => {
    const template = book(tab())
    const rows = rowsOf(template)
    const next = moveLayoutRow('g', rows, 'workItem:m-concrete', -1)(template)
    const names = rowsOf(next).filter((row) => row.section === 'workItems')
    expect(names.map((row) => row.id)).toEqual(['workItem:m-concrete', 'workItem:m-forms'])
    // The others hold their order, and everything saved is what the validator takes.
    expect(next.groups[0]?.columns.order).toContainEqual({
      kind: 'field',
      field: { id: 'own-pours', name: 'Pours' },
    })
    expect(next.groups[0]?.columns.order).toHaveLength(rows.length)
  })

  it('does nothing at the top of a group, though another group’s row is above it', () => {
    const template = book(tab())
    const rows = rowsOf(template)
    expect(moveLayoutRow('g', rows, 'workItem:m-forms', -1)(template)).toBe(template)
    expect(moveLayoutRow('g', rows, 'field:f-height', -1)(template)).toBe(template)
  })

  it('moves nothing hidden, and saves no hidden row in the order', () => {
    const template = book(tab({ hiddenFields: ['f-mix'] }))
    const rows = rowsOf(template)
    expect(moveLayoutRow('g', rows, 'field:f-mix', -1)(template)).toBe(template)
    const next = moveLayoutRow('g', rows, 'workItem:m-concrete', -1)(template)
    expect(JSON.stringify(next.groups[0]?.columns.order)).not.toContain('f-mix')
  })
})

describe('setTabLayoutFromSheet', () => {
  const names = (template: TakeoffTemplate) =>
    rowsOf(template).map((row) => `${columnLabel(row.column)}${row.shown ? '' : ' (hidden)'}`)

  it('takes the sheet’s order and what the person hid, by name whatever the case', () => {
    const template = book(tab())
    const next = setTabLayoutFromSheet('g', records, {
      shown: ['concrete', 'Length', 'Height', 'Forms'],
      hidden: ['MIX'],
    })(template)
    const order = rowsOf(next).filter((row) => row.shown)
    expect(order.slice(0, 4).map((row) => row.id)).toEqual([
      'workItem:m-concrete',
      'measure:Length',
      'field:f-height',
      'workItem:m-forms',
    ])
    expect(names(next)).toContain('Mix (hidden)')
  })

  it('shows what the person brought back, and keeps what the sheet left out as it was', () => {
    const template = book(tab({ hiddenFields: ['f-mix'] }))
    const next = setTabLayoutFromSheet('g', records, { shown: ['Mix'], hidden: [] })(template)
    expect(next.groups[0]).not.toHaveProperty('hiddenFields')
    // Pours, Volume and the rest were not on the sheet: still shown, after Mix.
    expect(rowsOf(next).every((row) => row.shown)).toBe(true)
    expect(rowsOf(next)[0]?.id).toBe('field:f-mix')
  })

  it('changes nothing when the sheet is the tab’s layout already', () => {
    const template = book(tab())
    const shown = rowsOf(template).map((row) => columnLabel(row.column))
    expect(setTabLayoutFromSheet('g', records, { shown, hidden: [] })(template)).toBe(template)
  })
})

describe('work items start hidden', () => {
  it('a new template’s or starter’s tabs hide them, by the names they hold now', () => {
    const stale = { kind: 'workItem' as const, workItem: { id: 'm-forms', name: 'Old name' } }
    const made = withWorkItemsHidden(
      book(tab({ columns: { order: [], hidden: [stale] } })),
      records,
    )
    expect(made.groups[0]?.columns.hidden).toEqual([forms, concrete])
    const rows = rowsOf(made)
    expect(rows.filter((row) => row.section === 'workItems').every((row) => !row.shown)).toBe(true)
    expect(rows.filter((row) => row.section !== 'workItems').every((row) => row.shown)).toBe(true)
  })

  it('does not hide a field by way of a work item of its name', () => {
    const same: TemplateBookRecord = { ...wall, workItems: [{ id: 'm-h', name: 'Height' }] }
    const template = book(tab())
    const made = withWorkItemsHidden(template, [same])
    expect(made.groups[0]?.columns.hidden).toEqual([])
  })
})

describe('single-item families', () => {
  const single = {
    id: 's',
    name: 'Sawcuts',
    drawnAs: 'linear' as const,
    classRecord: { id: 'i-rebar', name: 'RB', kind: 'item' as const },
    families: [],
  }
  const template = book(tab())

  it('is a family classed by its own one item, with none under it', () => {
    expect(isSingleItemFamily(single)).toBe(true)
    expect(
      isSingleItemFamily({ ...single, families: [{ id: 'c', name: 'C', families: [] }] }),
    ).toBe(false)
    expect(
      isSingleItemFamily({
        ...single,
        classRecord: { id: 'a-wall', name: 'A.WL', kind: 'assembly' },
      }),
    ).toBe(false)
    expect(isSingleItemFamily({ id: 'n', name: 'New', families: [] })).toBe(false)
  })

  it('holds more only with something its row does not show', () => {
    expect(familyHoldsMore(single, template)).toBe(false)
    expect(familyHoldsMore({ ...single, fieldDefaults: {} }, template)).toBe(false)
    expect(familyHoldsMore({ ...single, barFields: [] }, template)).toBe(false)
    expect(
      familyHoldsMore(
        { ...single, fieldDefaults: { 'f-height': { kind: 'constant', value: 1 } } },
        template,
      ),
    ).toBe(true)
    expect(familyHoldsMore({ ...single, rules: { measureTo: 'outside' } }, template)).toBe(true)
  })
})

describe('setBlockFromSheet', () => {
  it('saves the set and what the person left out, as a list of what shows', () => {
    const template = book(tab())
    const next = setBlockFromSheet('g', records, {
      set: { id: 's-level', name: 'Level' },
      out: ['m-forms'],
    })(template)
    expect(next.groups[0]?.summaryBlock).toEqual({
      set: { id: 's-level', name: 'Level' },
      workItems: [concrete.workItem],
    })
  })

  it('brings one back, and every one shown is no list again', () => {
    const template = book(tab({ summaryBlock: { workItems: [concrete.workItem] } }))
    const next = setBlockFromSheet('g', records, { in: ['m-forms'] })(template)
    expect(next.groups[0]?.summaryBlock).toEqual({})
  })

  it('changes nothing when the person says what the default says', () => {
    const template = book(tab())
    expect(setBlockFromSheet('g', records, { in: ['m-forms'] })(template)).toBe(template)
  })
})
