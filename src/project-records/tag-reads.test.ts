/** Tag reads by name: names, refs, folding, renames. */
import { describe, expect, it } from 'vitest'
import { measureNameRenames } from './hole-measures'
import { measureNameRenames as contractRenames } from '../takeoff/contract/measure-renames'
import { bookFormulaCheck, bookFormulaTokens } from '../takeoff/book-field-formula'
import type { TakeoffTemplateField } from '../takeoff/contract/fields'
import { EMPTY_TAKEOFF_TEMPLATE, type TakeoffTemplate } from '../takeoff/contract/template'
import { editField } from '../takeoff/contract/template-edits'
import {
  isTagReadField,
  tagReadName,
  tagReadNames,
  tagReadRef,
  tagReadRenames,
  tagReadValue,
  tagValueHolds,
} from './tag-reads'

const WORK = {
  id: 'work',
  name: 'Column work',
  kind: 'choice',
  several: 'tags',
  choices: [
    { id: 'sack', name: 'Sack finish' },
    { id: 'fip', name: 'Form in place' },
  ],
}
const MIX = {
  id: 'mix',
  name: 'Mix',
  kind: 'choice',
  choices: [{ id: 'm4', name: '4000 psi' }],
}
const HOLES = { ...WORK, id: 'holes', name: 'Hole type', appliesTo: 'holes' }
const EDGES = { ...WORK, id: 'edges', name: 'Edge type', appliesTo: 'edges' }
const BOTH = { ...WORK, id: 'both', name: 'Face', appliesTo: 'both' }
const NUMBER = { id: 'n', name: 'Count work', kind: 'number' }

describe('the names', () => {
  it('reads a field and a choice', () => {
    expect(tagReadName('Column work', 'Sack finish')).toBe('Column work: Sack finish')
  })

  it('finds the field and the choice, folded, on objects only', () => {
    const fields = [WORK, MIX, HOLES, EDGES, BOTH, NUMBER]
    expect(tagReadRef(fields, 'Column work: Sack finish')).toMatchObject({
      field: { id: 'work' },
      choice: { id: 'sack' },
    })
    expect(tagReadRef(fields, '  column  WORK :sack FINISH ')).toMatchObject({
      choice: { id: 'sack' },
    })
    // A single choice reads the same way (the task's decision).
    expect(tagReadRef(fields, 'Mix: 4000 psi')).toMatchObject({ field: { id: 'mix' } })
    expect(tagReadRef(fields, 'Face: Form in place')).toMatchObject({ field: { id: 'both' } })
    expect(tagReadRef(fields, 'Hole type: Sack finish')).toBeNull()
    expect(tagReadRef(fields, 'Edge type: Sack finish')).toBeNull()
    expect(tagReadRef(fields, 'Column work: Gone')).toBeNull()
    expect(tagReadRef(fields, 'Column work')).toBeNull()
    expect(tagReadRef(undefined, 'Column work: Sack finish')).toBeNull()
    expect([WORK, MIX, HOLES, EDGES, BOTH, NUMBER].map(isTagReadField)).toEqual([
      true,
      true,
      false,
      false,
      true,
      false,
    ])
  })

  it('lists the tags of tags fields on objects for the pickers', () => {
    expect(tagReadNames([WORK, MIX, HOLES, EDGES, BOTH])).toEqual([
      'Column work: Sack finish',
      'Column work: Form in place',
      'Face: Sack finish',
      'Face: Form in place',
    ])
  })

  it('reads 1 where the value is or holds the choice, else 0', () => {
    expect(tagValueHolds(['Form in place', 'sack finish'], 'Sack finish')).toBe(true)
    expect(tagValueHolds('4000 PSI', '4000 psi')).toBe(true)
    expect(tagReadValue([], 'Sack finish')).toBe(0)
    expect(tagReadValue(null, 'Sack finish')).toBe(0)
    expect(tagReadValue(undefined, 'Sack finish')).toBe(0)
    expect(tagReadValue(12, 'Sack finish')).toBe(0)
    expect(tagReadValue(['Sack finish'], 'Sack finish')).toBe(1)
  })
})

describe('a rename', () => {
  it('names what a field or a choice renamed does to its tag reads', () => {
    const renamed = { ...WORK, name: 'Columns' }
    expect(tagReadRenames(WORK, renamed)).toEqual([
      { from: 'Column work: Sack finish', to: 'Columns: Sack finish' },
      { from: 'Column work: Form in place', to: 'Columns: Form in place' },
    ])
    const choice = { ...WORK, choices: [{ id: 'sack', name: 'Sacked' }, WORK.choices[1]] }
    expect(tagReadRenames(WORK, choice)).toEqual([
      { from: 'Column work: Sack finish', to: 'Column work: Sacked' },
    ])
    expect(tagReadRenames(HOLES, { ...HOLES, name: 'Other' })).toEqual([])
    expect(tagReadRenames(WORK, WORK)).toEqual([])
  })

  it('comes with the measures by value, alike in both copies', () => {
    const renamed = { ...BOTH, name: 'Side' }
    const expected = [
      { from: 'Edge length · Face: Sack finish', to: 'Edge length · Side: Sack finish' },
      { from: 'Face · Sack finish length', to: 'Side · Sack finish length' },
      { from: 'Face · Sack finish side area', to: 'Side · Sack finish side area' },
      { from: 'Edge length · Face: Form in place', to: 'Edge length · Side: Form in place' },
      { from: 'Face · Form in place length', to: 'Side · Form in place length' },
      { from: 'Face · Form in place side area', to: 'Side · Form in place side area' },
      { from: 'Face: Sack finish', to: 'Side: Sack finish' },
      { from: 'Face: Form in place', to: 'Side: Form in place' },
    ]
    expect(measureNameRenames(BOTH, renamed)).toEqual(expected)
    expect(contractRenames(BOTH, renamed)).toEqual(expected)
    for (const [before, after] of [
      [WORK, { ...WORK, name: 'Columns' }],
      [MIX, { ...MIX, choices: [{ id: 'm4', name: '5000 psi' }] }],
      [HOLES, { ...HOLES, name: 'Holes' }],
      [EDGES, { ...EDGES, name: 'Edges' }],
    ] as const)
      expect(contractRenames(before, after)).toEqual(measureNameRenames(before, after))
  })
})

describe('the book’s formula box (item 4)', () => {
  const WORK_FIELD: TakeoffTemplateField = {
    id: 'work',
    name: 'Column work',
    kind: 'choice',
    several: 'tags',
    choices: [
      { id: 'sack', name: 'Sack finish' },
      { id: 'fip', name: 'Form in place' },
    ],
  }
  const FORM: TakeoffTemplateField = {
    id: 'form',
    name: 'Form area',
    kind: 'number',
    quantity: 'area',
    default: { kind: 'formula', text: '[Area] * (1 - [Column work: Form in place])' },
  }
  const CY: TakeoffTemplateField = {
    id: 'cy',
    name: 'Concrete CY',
    kind: 'number',
    unit: 'SF',
    workItem: {},
  }
  const THICK: TakeoffTemplateField = { id: 't', name: 'Thickness', kind: 'length' }
  const template = (fields: TakeoffTemplateField[]): TakeoffTemplate => ({
    ...EMPTY_TAKEOFF_TEMPLATE,
    fields,
    groups: [
      {
        id: 'walls',
        name: 'Walls',
        families: [{ id: 'wall', name: 'Wall', drawnAs: 'area', families: [] }],
      } as never,
    ],
  })

  it('offers the tags first and accepts them', () => {
    const fields = [WORK_FIELD, FORM, CY, THICK]
    const tokens = bookFormulaTokens(fields, 'form')
    expect(tokens.slice(0, 2)).toMatchObject([
      { name: 'Column work: Sack finish', group: 'Tags', unit: '1 or 0' },
      { name: 'Column work: Form in place', group: 'Tags', unit: '1 or 0' },
    ])
    expect(bookFormulaCheck(template(fields), FORM, fields)(textOf(FORM))).toEqual([])
    expect(bookFormulaCheck(template(fields), FORM, [FORM])(textOf(FORM))).toMatchObject([
      { level: 'warning' },
    ])
  })

  it('says a measure reads 0 where it does not apply, and names a near miss', () => {
    const fields = [WORK_FIELD, FORM, THICK]
    const check = bookFormulaCheck(template(fields), FORM, fields)
    expect(check('[Length] * [Thickness]')).toEqual([
      expect.objectContaining({
        level: 'warning',
        message:
          'Reads 0 where it does not apply: a row drawn as an area has no Length. A required size left blank still leaves the row blank.',
      }),
    ])
    expect(check('[Thicknes] * [Area]')[0].message).toBe(
      'No field or measure named Thicknes on this tab. Did you mean Thickness?',
    )
  })

  it('refuses a work item’s result of another dimension than its unit', () => {
    const fields = [WORK_FIELD, CY, THICK]
    const check = bookFormulaCheck(template(fields), CY, fields)
    expect(check('[Area] * [Thickness]')).toEqual([
      {
        message: 'This gives a volume, and the unit is SF. Change the unit to CY, or the formula.',
      },
    ])
    const cy = { ...CY, unit: 'CY' }
    expect(
      bookFormulaCheck(template([WORK_FIELD, cy, THICK]), cy, fields)('[Area] * [Thickness]'),
    ).toEqual([])
  })

  it('moves a tag read when its field or choice is renamed', () => {
    const renamed = editField('work', { name: 'Columns' })(template([WORK_FIELD, FORM]))
    expect(textOf(renamed.fields!.find((field) => field.id === 'form')!)).toBe(
      '[Area] * (1 - [Columns: Form in place])',
    )
  })
})

function textOf(field: TakeoffTemplateField): string {
  return field.default?.kind === 'formula' ? field.default.text : ''
}
