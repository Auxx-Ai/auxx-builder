/**
 * Field values against their field's choices (owner decision 4 of the second batch) and names from
 * outside clear of the measures'.
 */
import { describe, expect, it } from 'vitest'
import { type CheckedField, clearOfBuiltInName, fieldValuesErrors } from './field-validation'

const PHASE: CheckedField = {
  id: 'phase',
  name: 'Phase',
  kind: 'choice',
  choices: [
    { id: 'p', name: 'Podium' },
    { id: 't', name: 'Tower' },
  ],
}
const EDGE: CheckedField = {
  id: 'edge',
  name: 'Edge',
  kind: 'choice',
  several: 'tags',
  appliesTo: 'edges',
  choices: [{ id: 'x', name: 'Exposed' }],
}
const FREE: CheckedField = { id: 'free', name: 'Free', kind: 'choice' }
const fields = new Map([PHASE, EDGE, FREE].map((field) => [field.id, field]))

describe('values against their choices', () => {
  it('takes a choice by name, case aside, by hand and on an edge', () => {
    expect(fieldValuesErrors({ phase: 'podium' }, fields, 'hand', 'A')).toEqual([])
    expect(fieldValuesErrors({ edge: ['Exposed'] }, fields, 'edge', 'An edge')).toEqual([])
  })

  it('refuses a name that is not a choice, naming it', () => {
    expect(fieldValuesErrors({ phase: 'Roof' }, fields, 'hand', 'A').join()).toMatch(
      /gives Phase "Roof", which is not one of its choices/,
    )
    expect(fieldValuesErrors({ edge: ['Exposed', 'Hidden'] }, fields, 'edge', 'E').join()).toMatch(
      /"Hidden"/,
    )
  })

  it('takes any name for a field with no choices yet, and leaves zones to the zone rules', () => {
    expect(fieldValuesErrors({ free: 'Anything' }, fields, 'hand', 'A')).toEqual([])
    expect(fieldValuesErrors({ phase: 'Roof' }, fields, 'zone', 'Z')).toEqual([])
  })
})

describe('names from outside', () => {
  it('numbers a measure’s or Repeat’s name as the OST import does', () => {
    expect(clearOfBuiltInName('Area')).toBe('Area (2)')
    expect(clearOfBuiltInName(' count ', new Set(['count (2)']))).toBe('count (3)')
    expect(clearOfBuiltInName('Repeat')).toBe('Repeat (2)')
    expect(clearOfBuiltInName('Height', new Set(['height']))).toBe('Height')
  })
})
