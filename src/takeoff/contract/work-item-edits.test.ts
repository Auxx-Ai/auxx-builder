import { describe, expect, it } from 'vitest'
import type { TakeoffTemplateField } from './fields'
import type { TakeoffTemplate } from './template'
import { editField, removeField, removeFieldChoice } from './template-edits'
import {
  addWorkItem,
  groupWorkItemFields,
  setWorkItem,
  withoutWorkItemReferences,
} from './work-item-edits'

const BUILT_ON: TakeoffTemplateField = {
  id: 'built-on',
  name: 'Built on',
  kind: 'choice',
  choices: [
    { id: 'on-deck', name: 'Deck' },
    { id: 'on-slab', name: 'Slab' },
  ],
}

const base = (fields: TakeoffTemplateField[] = [BUILT_ON]): TakeoffTemplate => ({
  groups: [
    {
      id: 'decks',
      name: 'Decks',
      columns: { order: [{ kind: 'measure', measure: 'Area' }], hidden: [] },
      summaryBlock: {},
      families: [
        {
          id: 'fam-deck',
          name: 'Deck',
          families: [{ id: 'fam-flat', name: 'Flat', families: [] }],
        },
      ],
      hiddenFields: ['curb', 'built-on'],
    },
    {
      id: 'slabs',
      name: 'Slabs',
      columns: { order: [], hidden: [] },
      summaryBlock: {},
      families: [],
    },
  ],
  tables: [],
  summary: {},
  fields,
})

describe('addWorkItem', () => {
  it('adds a read-only number field with the formula, used by and shown on the tab', () => {
    const next = addWorkItem('decks', 'curb', {
      name: 'Curb forms',
      unit: 'SF',
      quantity: 'area',
      formula: '[Length] * 2',
    })(base())
    const field = next.fields!.find((entry) => entry.id === 'curb')
    expect(field).toEqual({
      id: 'curb',
      name: 'Curb forms',
      kind: 'number',
      quantity: 'area',
      unit: 'SF',
      readOnly: true,
      usedBy: ['decks'],
      default: { kind: 'formula', text: '[Length] * 2' },
      workItem: {},
    })
    const decks = next.groups[0]
    expect(decks.columns.order).toEqual([
      { kind: 'measure', measure: 'Area' },
      { kind: 'field', field: { id: 'curb', name: 'Curb forms' } },
    ])
    expect(decks.hiddenFields).toEqual(['built-on'])
    expect(next.groups[1].columns.order).toEqual([])
  })

  it('frees a taken name, keeps its settings, and changes nothing for an unknown tab or a taken id', () => {
    const settings = {
      costUnder: { field: 'built-on', hosts: { 'on-deck': 'decks' } },
      splitLinesBy: [],
    }
    const next = addWorkItem('decks', 'curb', {
      name: 'Built on',
      formula: '1',
      workItem: settings,
    })(base())
    const field = next.fields!.find((entry) => entry.id === 'curb')!
    expect(field.name).toBe('Built on 2')
    expect(field.workItem).toEqual({ costUnder: settings.costUnder })
    const template = base()
    expect(addWorkItem('nowhere', 'curb', { name: 'A', formula: '1' })(template)).toBe(template)
    expect(addWorkItem('decks', 'built-on', { name: 'A', formula: '1' })(template)).toBe(template)
    expect(() => addWorkItem('decks', 'x', { name: 'A', formula: ' ' })(template)).toThrow()
  })
})

describe('setWorkItem', () => {
  const withItem = () =>
    addWorkItem('decks', 'curb', { name: 'Curb forms', formula: '[Length]' })(base())

  it('sets and clears each key, an empty list or host map clearing too', () => {
    let next = setWorkItem('curb', {
      pricedBy: { kind: 'item', item: { id: 'item-1', name: 'DK.010' } },
      splitLinesBy: ['built-on'],
      costUnder: { field: 'built-on', hosts: { 'on-deck': 'decks' } },
    })(withItem())
    expect(next.fields!.find((entry) => entry.id === 'curb')!.workItem).toEqual({
      pricedBy: { kind: 'item', item: { id: 'item-1', name: 'DK.010' } },
      splitLinesBy: ['built-on'],
      costUnder: { field: 'built-on', hosts: { 'on-deck': 'decks' } },
    })
    next = setWorkItem('curb', {
      pricedBy: null,
      splitLinesBy: [],
      costUnder: { field: 'built-on', hosts: {} },
    })(next)
    expect(next.fields!.find((entry) => entry.id === 'curb')!.workItem).toEqual({})
  })

  it('refuses a field that is not a work item, and passes over one not found', () => {
    expect(() => setWorkItem('built-on', { pricedBy: null })(withItem())).toThrow(
      'Built on is not a work item.',
    )
    const template = withItem()
    expect(setWorkItem('gone', { pricedBy: null })(template)).toBe(template)
  })
})

describe('groupWorkItemFields', () => {
  it('lists the work items the tab or its families use, in the list’s order', () => {
    const everywhere: TakeoffTemplateField = {
      id: 'all',
      name: 'All',
      kind: 'number',
      default: { kind: 'formula', text: '1' },
      workItem: {},
    }
    const family = {
      ...everywhere,
      id: 'fam',
      name: 'Fam',
      usedBy: ['fam-flat'],
    }
    const other = {
      ...everywhere,
      id: 'other',
      name: 'Other',
      usedBy: ['slabs'],
    }
    const template = base([BUILT_ON, everywhere, family, other])
    expect(groupWorkItemFields(template, template.groups[0]).map((field) => field.id)).toEqual([
      'all',
      'fam',
    ])
    expect(groupWorkItemFields(template, template.groups[1]).map((field) => field.id)).toEqual([
      'all',
      'other',
    ])
  })
})

describe('withoutWorkItemReferences', () => {
  const template = () =>
    setWorkItem('curb', {
      splitLinesBy: ['built-on'],
      costUnder: {
        field: 'built-on',
        hosts: { 'on-deck': 'decks', 'on-slab': 'slabs' },
      },
    })(addWorkItem('decks', 'curb', { name: 'Curb forms', formula: '1' })(base()))
  const itemOf = (of: TakeoffTemplate) => of.fields!.find((field) => field.id === 'curb')!.workItem

  it('takes a field out of Split lines by and Cost under', () => {
    expect(itemOf(withoutWorkItemReferences(template(), 'built-on'))).toEqual({})
  })

  it('takes a choice out of the hosts, and Cost under with its last host', () => {
    const once = withoutWorkItemReferences(template(), 'built-on', 'on-deck')
    expect(itemOf(once)).toEqual({
      splitLinesBy: ['built-on'],
      costUnder: { field: 'built-on', hosts: { 'on-slab': 'slabs' } },
    })
    expect(itemOf(withoutWorkItemReferences(once, 'built-on', 'on-slab'))).toEqual({
      splitLinesBy: ['built-on'],
    })
    const held = template()
    expect(withoutWorkItemReferences(held, 'elsewhere')).toBe(held)
  })
})

describe('the list’s edits clean what work items name (WE22, WE30)', () => {
  const template = () =>
    setWorkItem('curb', {
      splitLinesBy: ['built-on'],
      costUnder: {
        field: 'built-on',
        hosts: { 'on-deck': 'decks', 'on-slab': 'slabs' },
      },
    })(addWorkItem('decks', 'curb', { name: 'Curb forms', formula: '1' })(base()))
  const itemOf = (of: TakeoffTemplate) => of.fields!.find((field) => field.id === 'curb')!.workItem

  it('removeField drops the field from Split lines by and Cost under', () => {
    const next = removeField('built-on')(template())
    expect(next.fields!.some((field) => field.id === 'built-on')).toBe(false)
    expect(itemOf(next)).toEqual({})
  })

  it('removeFieldChoice drops the choice’s host and keeps Split lines by', () => {
    const next = removeFieldChoice('built-on', 'on-deck')(template())
    expect(itemOf(next)).toEqual({
      splitLinesBy: ['built-on'],
      costUnder: { field: 'built-on', hosts: { 'on-slab': 'slabs' } },
    })
  })

  it('a kind change drops the field from every work item; a rename keeps it', () => {
    expect(itemOf(editField('built-on', { kind: 'number' })(template()))).toEqual({})
    expect(itemOf(editField('built-on', { name: 'Host' })(template()))).toEqual(itemOf(template()))
  })
})
