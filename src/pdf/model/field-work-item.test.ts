/** WE21, WE22, WE30: a work item on a project's field (`PdfField.workItem`), the book's rules. */
import { describe, expect, it } from 'vitest'
import { LEVELS_FIELD_ID } from '../../project-records/fixed-fields'
import type { PdfField, PdfFieldWorkItem } from './field'
import { fieldListErrors } from './field-validation'

const BUILT_ON: PdfField = {
  id: 'built-on',
  name: 'Built on',
  kind: 'choice',
  order: 0,
  choices: [
    { id: 'on-deck', name: 'Deck' },
    { id: 'on-slab', name: 'Slab' },
  ],
}
const FINISH: PdfField = {
  id: 'finish',
  name: 'Finish',
  kind: 'choice',
  order: 1,
  choices: [{ id: 'broom', name: 'Broom' }],
}
const TAGS: PdfField = {
  ...FINISH,
  id: 'options',
  name: 'Options',
  order: 2,
  several: 'tags',
}

const item = (workItem: PdfFieldWorkItem = {}, over: Partial<PdfField> = {}): PdfField => ({
  id: 'curb-forms',
  name: 'Curb forms',
  kind: 'number',
  order: 3,
  readOnly: true,
  default: { kind: 'formula', text: '[Length] * 2' },
  workItem,
  ...over,
})

const errors = (field: PdfField) => fieldListErrors([BUILT_ON, FINISH, TAGS, field])

const FULL: PdfFieldWorkItem = {
  pricedBy: {
    kind: 'item',
    bookId: 'book-1',
    recordId: 'item-1',
    name: 'DK.010',
  },
  splitLinesBy: ['finish', LEVELS_FIELD_ID],
  costUnder: {
    field: 'built-on',
    hosts: { 'on-deck': 'decks', 'on-slab': 'slabs' },
  },
}

describe('a work item on a PDF field', () => {
  it('accepts one with nothing set, and with every setting', () => {
    expect(errors(item())).toEqual([])
    expect(errors(item(FULL))).toEqual([])
  })

  it('accepts a linked copy whose default was held back, and no other field with no default', () => {
    const link = { bookId: 'book-1', templateId: 'curb-forms' }
    expect(errors(item({}, { default: undefined, templateLink: link }))).toEqual([])
    expect(errors(item({}, { default: undefined }))).toEqual([
      expect.stringContaining('its default is a formula'),
    ])
  })

  it('is a number field with a formula default, on objects, not read by the drawing', () => {
    expect(errors(item({}, { default: { kind: 'constant', value: 2 } }))).toEqual([
      expect.stringContaining('its default is a formula'),
    ])
    expect(
      errors(item({}, { kind: 'length', default: { kind: 'formula', text: '[Length]' } })),
    ).toContain('Field 4 is a work item, so it is a number field.')
    expect(errors(item({}, { drawingReads: true }))).toContain(
      'Field 4 is a work item, so the drawing does not read it.',
    )
    expect(errors(item({}, { appliesTo: 'holes' }))).toContain(
      'Field 4 is a work item, so it applies to objects only.',
    )
    expect(errors(item({}, { appliesTo: 'edges' }))).toEqual([
      expect.stringContaining('applies to objects only'),
    ])
  })

  it('refuses an unknown key and a broken shape, never a record that is gone', () => {
    expect(errors(item({ linesBy: [] } as unknown as PdfFieldWorkItem))).toEqual([
      expect.stringContaining('unsupported field "linesBy"'),
    ])
    expect(
      errors(
        item({
          pricedBy: { kind: 'assembly', bookId: 'b', recordId: 'r', name: 'A' },
        } as never),
      ),
    ).toEqual([expect.stringContaining('priced by an item or a table')])
    expect(
      errors(
        item({
          pricedBy: {
            kind: 'table',
            bookId: 'b',
            recordId: 'gone',
            name: 'Old',
          },
        }),
      ),
    ).toEqual([])
  })

  it('splits lines by choice fields of the list or Levels, each once, never itself', () => {
    expect(errors(item({ splitLinesBy: ['finish', 'finish'] }))).toEqual([
      expect.stringContaining('field ids, each once'),
    ])
    expect(errors(item({ splitLinesBy: ['nowhere'] }))).toEqual([
      expect.stringContaining('which is no choice field'),
    ])
    expect(errors(item({ splitLinesBy: ['curb-forms'] }))).toEqual([
      expect.stringContaining('by itself'),
    ])
    expect(errors(item({ splitLinesBy: ['options', LEVELS_FIELD_ID] }))).toEqual([])
  })

  it('puts its cost under a single choice field, by its choices, with at least one host', () => {
    const under = (costUnder: PdfFieldWorkItem['costUnder']) => errors(item({ costUnder }))
    expect(under({ field: 'nowhere', hosts: { a: 'decks' } })).toEqual([
      expect.stringContaining('which is no choice field'),
    ])
    expect(under({ field: 'options', hosts: { broom: 'decks' } })).toEqual([
      expect.stringContaining('holds several values'),
    ])
    expect(under({ field: 'built-on', hosts: { broom: 'decks' } })).toEqual([
      expect.stringContaining('a choice "Built on" does not have'),
    ])
    expect(under({ field: 'built-on', hosts: {} })).toEqual([expect.stringContaining('no host')])
    expect(under({ field: 'built-on', hosts: { 'on-deck': ' ' } })).toEqual([
      expect.stringContaining('each choice by a tab id'),
    ])
    expect(under({ field: 'built-on', hosts: { 'on-deck': '' } })).toEqual([
      expect.stringContaining('each choice by a tab id'),
    ])
  })
})
