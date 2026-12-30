import { describe, expect, it } from 'vitest'
import type { TakeoffTemplate } from './template'
import {
  editField,
  readOnlyBroughtCount,
  setFamilyFieldDefault,
  setFieldReadOnly,
} from './template-edits'

/** Two fields and a choice bringing one of them; a family with defaults of both. */
const book = (): TakeoffTemplate =>
  ({
    groups: [
      {
        id: 'g',
        name: 'Walls',
        columns: { order: [], hidden: [] },
        summaryBlock: {},
        families: [
          {
            id: 'f',
            name: 'Columns',
            families: [],
            fieldDefaults: {
              height: { kind: 'constant', value: 3000 },
              half: { kind: 'formula', text: '[Height] / 2 + "[Height]"' },
            },
          },
        ],
      },
    ],
    fields: [
      { id: 'height', name: 'Height', kind: 'length' },
      {
        id: 'half',
        name: 'Half',
        kind: 'number',
        default: { kind: 'formula', text: '[height]/2' },
      },
      {
        id: 'floor',
        name: 'Floor',
        kind: 'choice',
        choices: [
          {
            id: 'c1',
            name: 'L1',
            brings: { height: 4000, half: { kind: 'formula', text: '[Height]' } },
          },
        ],
      },
    ],
    tables: [],
    summary: {},
  }) as unknown as TakeoffTemplate

const fieldOf = (template: TakeoffTemplate, id: string) =>
  template.fields!.find((field) => field.id === id)!

describe('Read-only on a book field (F23)', () => {
  it('clears what choices bring of it and keeps the defaults', () => {
    expect(readOnlyBroughtCount(book(), 'height')).toBe(1)
    const after = setFieldReadOnly('height', true)(book())
    expect(fieldOf(after, 'height').readOnly).toBe(true)
    expect(fieldOf(after, 'floor').choices![0]!.brings).toEqual({
      half: { kind: 'formula', text: '[Height]' },
    })
    expect(after.groups[0]!.families[0]!.fieldDefaults!.height).toEqual({
      kind: 'constant',
      value: 3000,
    })
  })

  it('turns off without touching values, and survives a kind change', () => {
    const on = setFieldReadOnly('height', true)(book())
    expect(fieldOf(setFieldReadOnly('height', false)(on), 'height').readOnly).toBeUndefined()
    expect(fieldOf(editField('height', { kind: 'number' })(on), 'height').readOnly).toBe(true)
  })
})

describe('Renaming a book field rewrites its formulas (F25)', () => {
  it('at every level, leaving quoted text', () => {
    const after = editField('height', { name: 'Clear height' })(book())
    expect(fieldOf(after, 'half').default).toEqual({ kind: 'formula', text: '[Clear height]/2' })
    expect(after.groups[0]!.families[0]!.fieldDefaults!.half).toEqual({
      kind: 'formula',
      text: '[Clear height] / 2 + "[Height]"',
    })
    expect(fieldOf(after, 'floor').choices![0]!.brings!.half).toEqual({
      kind: 'formula',
      text: '[Clear height]',
    })
  })
})

describe('A family default', () => {
  it('takes a formula and clears back to none', () => {
    const set = setFamilyFieldDefault('f', 'height', { kind: 'formula', text: '[Half] * 2' })(
      book(),
    )
    expect(set.groups[0]!.families[0]!.fieldDefaults!.height).toEqual({
      kind: 'formula',
      text: '[Half] * 2',
    })
    const cleared = setFamilyFieldDefault('f', 'height', null)(set)
    expect(cleared.groups[0]!.families[0]!.fieldDefaults!.height).toBeUndefined()
  })
})
