import { OFFSET_FIELD_ID, PLACEMENT_FIELD_ID } from '../project-records/fixed-fields'
import { describe, expect, it } from 'vitest'
import type { TakeoffFieldDefault, TakeoffTemplateField } from './contract/fields'
import { familyFieldGroups } from './family-field-groups'
import { takeoffScopesOf } from './reader'

const field = (id: string, patch: Partial<TakeoffTemplateField> = {}): TakeoffTemplateField => ({
  id,
  name: id,
  kind: 'number',
  ...patch,
})

const none = () => ({ held: undefined, followed: undefined })

const zero: TakeoffFieldDefault = { kind: 'constant', value: 0 }
const formula: TakeoffFieldDefault = { kind: 'formula', text: '[Area] * 2' }

const fields = [
  field('choice', { kind: 'choice' }),
  field('yes', { kind: 'boolean' }),
  field('length', { kind: 'length' }),
  field('depth', { quantity: 'length' }),
  field('plain'),
  field('zero', { default: zero }),
  field('sum', { default: formula }),
]

const byDefault = (each: TakeoffTemplateField) => ({ held: undefined, followed: each.default })

describe('familyFieldGroups', () => {
  it('leaves six fields or fewer flat', () => {
    expect(familyFieldGroups(fields.slice(0, 6), none)).toBeNull()
  })

  it('sorts by kind, followed default and formula, in the Inspector order', () => {
    const groups = familyFieldGroups(fields, byDefault)!
    expect(groups.map((group) => [group.id, group.fields.map((each) => each.id)])).toEqual([
      ['choices', ['choice', 'yes']],
      ['sizes', ['length', 'depth']],
      ['numbers', ['plain']],
      ['extras', ['zero']],
      ['calculated', ['sum']],
    ])
    expect(groups.map((group) => group.defaultOpen)).toEqual([true, true, true, false, false])
    expect(groups.some((group) => group.reveal)).toBe(false)
  })

  it('counts a formula this family holds as calculated and opens that group', () => {
    const groups = familyFieldGroups(fields, (each) =>
      each.id === 'plain' ? { held: formula, followed: undefined } : byDefault(each),
    )!
    const calculated = groups.find((group) => group.id === 'calculated')!
    expect(calculated.fields.map((each) => each.id)).toEqual(['plain', 'sum'])
    expect(calculated.reveal).toBe(true)
  })

  it('opens Extras when this family sets a value there', () => {
    const groups = familyFieldGroups(fields, (each) =>
      each.id === 'zero'
        ? { held: { kind: 'constant', value: 3 }, followed: zero }
        : byDefault(each),
    )!
    expect(groups.find((group) => group.id === 'extras')!.reveal).toBe(true)
  })
})

describe('Viewing in the family dialog (takeoff-3d-placement.md, TP7)', () => {
  const placement = field(PLACEMENT_FIELD_ID, { kind: 'choice' })
  const offset = field(OFFSET_FIELD_ID, { kind: 'length' })
  const ids = (found: ReturnType<typeof familyFieldGroups>) =>
    found?.map((group) => [group.id, group.fields.map((each) => each.id)])

  it('stays its own group beside a flat list, its fields not counted', () => {
    const six = Array.from({ length: 6 }, (_, at) => field(`n${at}`))
    const found = familyFieldGroups([...six, placement, offset], none)
    expect(ids(found)).toEqual([
      ['flat', six.map((each) => each.id)],
      ['viewing', [PLACEMENT_FIELD_ID, OFFSET_FIELD_ID]],
    ])
    expect(familyFieldGroups(six, none)).toBeNull()
  })

  it('keeps an Offset with a formula in Viewing, before Calculated', () => {
    const found = familyFieldGroups(
      [
        ...Array.from({ length: 7 }, (_, at) => field(`n${at}`)),
        offset,
        field('sum', { default: formula }),
      ],
      (each) => ({
        held: each.id === OFFSET_FIELD_ID ? formula : undefined,
        followed: each.default,
      }),
    )
    expect(found?.map((group) => group.id)).toEqual(['numbers', 'viewing', 'calculated'])
    const viewing = found?.find((group) => group.id === 'viewing')
    expect(viewing?.defaultOpen).toBe(false)
    expect(viewing?.reveal).toBe(true)
  })
})

describe('reader-scopes', () => {
  describe('takeoffScopesOf', () => {
    it('leaves out hidden members and members that are no PDF', () => {
      const scopes = takeoffScopesOf({
        documentId: 'p1',
        sheets: [{}],
        members: [
          { documentId: 'plain' },
          { documentId: 'pdf', kind: 'pdf' },
          { documentId: 'linked', role: 'reference' },
          { documentId: 'volume', role: 'source' },
          { documentId: 'bulletin', role: 'issue' },
          { documentId: 'bid', kind: 'estimate' },
        ],
      })
      expect(scopes).toEqual([
        { id: 'p1', kind: 'project' },
        { id: 'plain', kind: 'document' },
        { id: 'pdf', kind: 'document' },
        { id: 'linked', kind: 'document' },
      ])
    })

    it('has no project scope without sheets', () => {
      expect(takeoffScopesOf({ documentId: 'p1', members: [] })).toEqual([])
    })
  })
})
