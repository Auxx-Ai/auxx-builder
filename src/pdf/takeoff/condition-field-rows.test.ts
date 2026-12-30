import { OFFSET_FIELD_ID, PLACEMENT_FIELD_ID } from '../../project-records/fixed-fields'
import { describe, expect, it } from 'vitest'
import type { PdfField, PdfFieldDefault } from '../model/field'
import { REPEAT_FIELD_ID } from '../model/field'
import {
  calculatedFieldText,
  conditionFieldList,
  type ConditionFieldListInput,
  fieldsBroughtByChoices,
  hiddenConditionFieldsNote,
} from './condition-field-rows'

const field = (id: string, kind: PdfField['kind'], more: Partial<PdfField> = {}): PdfField => ({
  id,
  name: id,
  kind,
  order: 0,
  ...more,
})
const constant = (value: number): PdfFieldDefault => ({ kind: 'constant', value })
const formula: PdfFieldDefault = { kind: 'formula', text: '[Area] * 2' }

const list = (input: Partial<ConditionFieldListInput> & Pick<ConditionFieldListInput, 'fields'>) =>
  conditionFieldList({
    own: undefined,
    optOut: undefined,
    inheritedOf: () => undefined,
    brought: new Set(),
    ...input,
  })
const groupsOf = (result: ReturnType<typeof conditionFieldList>) =>
  Object.fromEntries(result.groups.map((g) => [g.id, g.fields.map((f) => f.id)]))

describe('conditionFieldList', () => {
  it('groups by kind in the order Choices, Sizes, Numbers, Extras', () => {
    const result = list({
      fields: [
        field('zero', 'number', { default: constant(0) }),
        field('count', 'number'),
        field('depth', 'length'),
        field('run', 'number', { quantity: 'length' }),
        field('yes', 'boolean'),
        field('mix', 'choice'),
      ],
    })
    expect(result.groups.map((g) => g.title)).toEqual(['Choices', 'Sizes', 'Numbers', 'Extras'])
    expect(groupsOf(result)).toEqual({
      choices: ['yes', 'mix'],
      sizes: ['depth', 'run'],
      numbers: ['count'],
      extras: ['zero'],
    })
  })

  it('takes a family default of 0 to Extras, and one of its own out of it', () => {
    const fields = [field('a', 'number', { default: constant(5) }), field('b', 'number')]
    const inherited: Record<string, PdfFieldDefault> = { a: constant(0), b: constant(3) }
    expect(groupsOf(list({ fields, inheritedOf: (id) => inherited[id] }))).toEqual({
      extras: ['a'],
      numbers: ['b'],
    })
  })

  it('keeps a length at 0 in Sizes', () => {
    const fields = [field('a', 'length', { default: constant(0) })]
    expect(groupsOf(list({ fields }))).toEqual({ sizes: ['a'] })
  })

  it('reveals Extras only while one holds a value here, and stays there as it is typed', () => {
    const fields = [field('a', 'number', { default: constant(0) })]
    expect(list({ fields }).groups[0].reveal).toBe(false)
    const typed = list({ fields, own: { a: constant(4) } })
    expect(typed.groups[0].id).toBe('extras')
    expect(typed.groups[0].reveal).toBe(true)
  })

  it('lists a formula default of the field or a family read-only with its formula (WE23)', () => {
    const family: PdfFieldDefault = { kind: 'formula', text: '[Length] * 3' }
    const result = list({
      fields: [
        field('a', 'number', { default: formula }),
        field('b', 'number'),
        field('c', 'number'),
      ],
      inheritedOf: (id) => (id === 'b' ? family : undefined),
    })
    expect(groupsOf(result)).toEqual({ numbers: ['a', 'b', 'c'] })
    expect([...result.calculated]).toEqual([
      ['a', '[Area] * 2'],
      ['b', '[Length] * 3'],
    ])
    expect(result.hidden).toEqual({ brought: 0, first: null })
    expect([result.all, result.withValue]).toEqual([3, 2])
  })

  it('keeps a blank field with no default blank: nothing fills it, and it is no calculated row', () => {
    const result = list({ fields: [field('blank', 'number')] })
    expect(groupsOf(result)).toEqual({ numbers: ['blank'] })
    expect(result.calculated.size).toBe(0)
    expect(result.withValue).toBe(0)
    expect(groupsOf(list({ fields: [field('blank', 'number')], show: 'with-value' }))).toEqual({})
  })

  it('a calculated row cannot be written: only a value of the draft’s own makes it a plain row', () => {
    const fields = [field('cy', 'number', { default: formula })]
    expect(list({ fields }).calculated.has('cy')).toBe(true)
    expect(list({ fields, own: { cy: constant(3) } }).calculated.has('cy')).toBe(false)
    expect(list({ fields, optOut: ['cy'] }).calculated.has('cy')).toBe(false)
    expect(list({ fields, fresh: 'cy' }).calculated.has('cy')).toBe(false)
  })

  it('follows the effective default: a family constant over a field formula shows', () => {
    const result = list({
      fields: [field('a', 'number', { default: formula })],
      inheritedOf: () => constant(2),
    })
    expect(groupsOf(result)).toEqual({ numbers: ['a'] })
    expect(result.calculated.size).toBe(0)
  })

  it('hides a target of what a choice brings, not Repeat, and lists a both as calculated', () => {
    const fields = [
      field('prod', 'choice', {
        choices: [{ id: 'c', name: 'C', brings: { factor: 2, both: 3, [REPEAT_FIELD_ID]: 9 } }],
      }),
      field('factor', 'number'),
      field('both', 'number', { default: formula }),
      field(REPEAT_FIELD_ID, 'number', { default: constant(1) }),
    ]
    const brought = fieldsBroughtByChoices(fields)
    expect([...brought].sort()).toEqual(['both', 'factor', REPEAT_FIELD_ID].sort())
    const result = list({ fields, brought })
    expect(groupsOf(result)).toEqual({ choices: ['prod'], numbers: ['both', REPEAT_FIELD_ID] })
    expect([...result.calculated.keys()]).toEqual(['both'])
    expect(result.hidden).toEqual({ brought: 1, first: 'factor' })
  })

  it('shows a brought field that is required, or follows a value no choice gave (CTF16)', () => {
    const fields = [
      field('needed', 'number', { required: true }),
      field('given', 'number'),
      field('out', 'number'),
    ]
    const result = list({
      fields,
      brought: new Set(['needed', 'given', 'out']),
      inheritedOf: (id: string) => (id === 'given' ? constant(4) : undefined),
    })
    expect(groupsOf(result)).toEqual({ numbers: ['needed', 'given'] })
    expect(result.hidden).toEqual({ brought: 1, first: 'out' })
  })

  it('shows a hidden field the draft holds a value or an opt-out of, as a plain row', () => {
    const fields = [
      field('a', 'number', { default: formula }),
      field('b', 'number'),
      field('c', 'number', { default: formula }),
    ]
    const result = list({
      fields,
      brought: new Set(['b']),
      own: { a: formula },
      optOut: ['b'],
    })
    expect(groupsOf(result)).toEqual({ numbers: ['a', 'b', 'c'] })
    expect([...result.calculated.keys()]).toEqual(['c'])
    expect(result.hidden).toEqual({ brought: 0, first: null })
  })

  it('shows a new field whatever hides it, and opens its group', () => {
    const fields = [field('new', 'number', { default: formula }), field('other', 'number')]
    const result = list({ fields, fresh: 'new', query: 'zzz', show: 'with-value' })
    expect(groupsOf(result)).toEqual({ numbers: ['new'] })
    expect(result.groups[0].reveal).toBe(true)
  })

  it('searches names, ignoring case, and counts before the search', () => {
    const fields = [field('Mix', 'choice'), field('Depth', 'length', { default: constant(1) })]
    const result = list({ fields, query: ' mi ' })
    expect(groupsOf(result)).toEqual({ choices: ['Mix'] })
    expect([result.all, result.withValue]).toEqual([2, 1])
  })

  it('With a value keeps own, inherited and field defaults', () => {
    const fields = [
      field('own', 'number'),
      field('family', 'number'),
      field('itself', 'number', { default: constant(1) }),
      field('none', 'number'),
    ]
    const result = list({
      fields,
      own: { own: constant(1) },
      inheritedOf: (id) => (id === 'family' ? constant(1) : undefined),
      show: 'with-value',
    })
    expect(groupsOf(result)).toEqual({ numbers: ['own', 'family', 'itself'] })
    expect([result.all, result.withValue]).toEqual([4, 3])
  })
})

describe('hiddenConditionFieldsNote', () => {
  it('names what is left out, or nothing; a calculated field is listed, so never in it', () => {
    const note = (brought: number) => hiddenConditionFieldsNote({ brought, first: null })
    expect(note(3)).toBe('3 values set by a choice not listed.')
    expect(note(1)).toBe('1 value set by a choice not listed.')
    expect(note(0)).toBeNull()
  })
})

describe('calculatedFieldText (WE23)', () => {
  it('says Calculated, the formula, and where it is changed', () => {
    expect(calculatedFieldText('Concrete CY', '[Volume] / 27')).toBe(
      'Calculated: Concrete CY is worked out by its formula, =[Volume] / 27. Read-only here; change the formula in the Fields dialog.',
    )
    expect(calculatedFieldText('Load', '[Area] * 2', 'Slabs')).toBe(
      "Calculated: Load is worked out by Slabs's formula, =[Area] * 2. Read-only here; change the formula on Slabs.",
    )
  })
})

describe('a starting value written as a formula is typed over, not calculated (WE-Z3)', () => {
  const family = (text: string): PdfFieldDefault => ({ kind: 'formula', text })
  const basis = field('Rebar basis', 'choice')
  const options = field('Concrete options', 'choice')

  it('lists a plain starting value as an input, a zero one in Extras (WE-4 D5)', () => {
    const inherited: Record<string, PdfFieldDefault> = {
      corbels: family('0'),
      cf: family('0 cf'),
      rate: family('150'),
      system: family('"Gang forms"'),
    }
    const result = list({
      fields: [
        field('corbels', 'number'),
        field('cf', 'number', { quantity: 'volume' }),
        field('rate', 'number'),
        field('system', 'choice'),
      ],
      inheritedOf: (id) => inherited[id],
    })
    expect(result.calculated.size).toBe(0)
    expect(groupsOf(result)).toEqual({
      choices: ['system'],
      numbers: ['rate'],
      extras: ['corbels', 'cf'],
    })
  })

  it('takes a value picked by a choice, a yes/no, a tag or Drawn as for a starting value', () => {
    const inherited: Record<string, PdfFieldDefault> = {
      density: family('select([Rebar basis], "lb/SF", 0, "lb/LF", 0, 250)'),
      face: family('select([Drawn as], "area", 0 sf, 0 sf)'),
      white: family('if([Concrete options: White] > 0, 2, 1)'),
    }
    const result = list({
      fields: [
        basis,
        options,
        field('density', 'number'),
        field('face', 'number'),
        field('white', 'number'),
      ],
      inheritedOf: (id) => inherited[id],
    })
    expect(result.calculated.size).toBe(0)
  })

  it('keeps a formula reading a measure, a number or a level read-only, and a read-only field', () => {
    const inherited: Record<string, PdfFieldDefault> = {
      height: family('[Level height]'),
      net: family('[Height] - [Deduct]'),
      mixed: family('select([Rebar basis], "lb/SF", [Area], 0)'),
      face: family('select([Drawn as], "area", ([Area]), (0 sf))'),
      one: family('1 cy'),
      item: family('0'),
    }
    const result = list({
      fields: [
        basis,
        field('height', 'length'),
        field('net', 'length'),
        field('mixed', 'number'),
        field('face', 'number'),
        field('one', 'number', { readOnly: true }),
        field('item', 'number', { workItem: {} }),
      ],
      inheritedOf: (id) => inherited[id],
    })
    expect([...result.calculated.keys()]).toEqual(['height', 'net', 'mixed', 'face', 'one', 'item'])
  })
})

describe('conditionFieldList with linked book fields (WE23)', () => {
  const linked = (id: string, more: Partial<PdfField> = {}) =>
    field(id, 'number', { templateLink: { bookId: 'book', templateId: `t-${id}` }, ...more })

  it('lists a linked field with no formula as a plain row: no book calculates it', () => {
    const result = list({ fields: [linked('cy'), linked('height', { kind: 'length' })] })
    expect(groupsOf(result)).toEqual({ sizes: ['height'], numbers: ['cy'] })
    expect(result.calculated.size).toBe(0)
    expect(result.hidden).toEqual({ brought: 0, first: null })
  })

  it('lists a linked field with a formula default read-only, in its group', () => {
    const result = list({ fields: [linked('cy', { default: formula })] })
    expect(groupsOf(result)).toEqual({ numbers: ['cy'] })
    expect(result.calculated.get('cy')).toBe('[Area] * 2')
  })

  it("follows a family's constant over the field's formula, as a value to type in", () => {
    const result = list({
      fields: [linked('cy', { default: formula })],
      inheritedOf: () => constant(3),
    })
    expect(result.calculated.size).toBe(0)
  })
})

describe('Viewing in the condition dialog (takeoff-3d-placement.md, TP7)', () => {
  const placement = field(PLACEMENT_FIELD_ID, 'choice', {
    default: { kind: 'constant', value: 'At plane' },
  })
  const offset = field(OFFSET_FIELD_ID, 'length')

  it('is its own group after Extras, whatever the kind', () => {
    const result = list({
      fields: [placement, offset, field('zero', 'number', { default: constant(0) })],
    })
    expect(result.groups.map((g) => g.title)).toEqual(['Extras', 'Viewing'])
    expect(groupsOf(result).viewing).toEqual([PLACEMENT_FIELD_ID, OFFSET_FIELD_ID])
  })

  it('keeps a formula or a brought value listed, not counted as left out', () => {
    const result = list({
      fields: [offset],
      inheritedOf: () => formula,
      brought: new Set([OFFSET_FIELD_ID]),
    })
    expect(groupsOf(result).viewing).toEqual([OFFSET_FIELD_ID])
    expect(result.calculated.size).toBe(0)
    expect(result.hidden).toEqual({ brought: 0, first: null })
  })

  it('opens when a value is held here, and its own default is no value', () => {
    const none = list({ fields: [placement, offset] })
    expect(none.groups[0].reveal).toBe(false)
    expect(none.withValue).toBe(0)
    const held = list({ fields: [placement, offset], own: { [OFFSET_FIELD_ID]: constant(-1524) } })
    expect(held.groups[0].reveal).toBe(true)
    expect(held.withValue).toBe(1)
  })
})
