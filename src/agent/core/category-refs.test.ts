import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  CATEGORY_SET_FIELD_ALIASES,
  categorySetAliases,
  categoryValueNameOf,
  isCategoryRefRefusal,
  lookupCategoryRef,
  missingCategoryValue,
  resolveCategorySetRef,
  resolveCategorySetRefs,
  resolveCategoryValueRef,
} from './category-refs'
import { withInputAliases } from './define'
import { agentInputSchema } from './schema-defs'

/*
 * C1: one rule for category set and value references in every agent tool: the exact id, the name
 * (trimmed, case-insensitive), a unique id prefix of 8 characters or more (the one rule of
 * `record-refs.ts`); several matches refused with the candidates; old field names as aliases for
 * one release (AT2).
 */

const SETS = [
  { id: '3f2a9c10-aaaa-4bbb-8ccc-000000000001', name: 'Levels' },
  { id: '3f2a9c10-aaaa-4bbb-8ccc-000000000002', name: 'Pours' },
  { id: '77d0e5b2-aaaa-4bbb-8ccc-000000000003', name: 'Phase' },
]

describe('lookupCategoryRef', () => {
  it('finds by exact id, then by name, then by a unique id prefix', () => {
    expect(lookupCategoryRef(SETS, SETS[1].id)).toEqual({ found: SETS[1] })
    expect(lookupCategoryRef(SETS, '  levels ')).toEqual({ found: SETS[0] })
    expect(lookupCategoryRef(SETS, '77d0e5b2')).toEqual({ found: SETS[2] })
    expect(lookupCategoryRef(SETS, '77D0E5B2-AA')).toEqual({ found: SETS[2] })
  })

  it('answers several matches as ambiguous and an unknown or too short prefix as missing', () => {
    expect(lookupCategoryRef(SETS, '3f2a9c10')).toEqual({ ambiguous: [SETS[0], SETS[1]] })
    expect(lookupCategoryRef(SETS, '77d0e5b')).toEqual({ missing: true })
    expect(lookupCategoryRef(SETS, 'Floors')).toEqual({ missing: true })
    expect(lookupCategoryRef(SETS, '   ')).toEqual({ missing: true })
  })

  it('prefers an exact name over an id prefix', () => {
    const sets = [
      { id: 'beefcafe-0001', name: 'Other' },
      { id: 'x-2', name: 'beefcafe' },
    ]
    expect(lookupCategoryRef(sets, 'beefcafe')).toEqual({ found: sets[1] })
  })

  it('reads values without a record by name only', () => {
    const values = [{ name: 'Podium' }, { id: 'abcd1234-5678', name: 'Tower' }]
    expect(lookupCategoryRef(values, 'podium')).toEqual({ found: values[0] })
    expect(lookupCategoryRef(values, 'abcd1234')).toEqual({ found: values[1] })
  })
})

describe('resolveCategorySetRef', () => {
  it('answers the set, or refusals in tool terms', () => {
    expect(resolveCategorySetRef(SETS, 'Pours')).toBe(SETS[1])
    const ambiguous = resolveCategorySetRef(SETS, '3f2a9c10')
    expect(isCategoryRefRefusal(ambiguous) && ambiguous.refusal).toBe(
      `"3f2a9c10" matches 2 category sets: Levels (id ${SETS[0].id}), Pours (id ${SETS[1].id}). Give the full id or the exact name.`,
    )
    const missing = resolveCategorySetRef(SETS, 'Floors', { more: 'get_takeoff_setup lists them' })
    expect(isCategoryRefRefusal(missing) && missing.refusal).toBe(
      'There is no category set "Floors" (there are Levels, Pours, Phase); get_takeoff_setup lists them.',
    )
    const none = resolveCategorySetRef([], 'Floors', {
      where: 'the PDF',
      none: 'add one with manage_category_sets create_set',
    })
    expect(isCategoryRefRefusal(none) && none.refusal).toBe(
      'There is no category set "Floors" in the PDF; add one with manage_category_sets create_set.',
    )
  })

  it('resolves a list to ids, each once, or the first refusal', () => {
    expect(resolveCategorySetRefs(SETS, ['pours', SETS[1].id, '77d0e5b2'])).toEqual([
      SETS[1].id,
      SETS[2].id,
    ])
    expect(resolveCategorySetRefs(SETS, ['Pours', 'Nope'])).toMatchObject({
      refusal: expect.stringContaining('no category set "Nope"'),
    })
  })
})

describe('category values', () => {
  const values = [
    { id: 'aa11bb22-0001', name: 'Podium' },
    { id: 'aa11bb22-0002', name: 'Tower typical' },
    { name: 'Roof' },
  ]

  it('names a value by id, name or id prefix, null when it has none', () => {
    expect(resolveCategoryValueRef(values, 'aa11bb22-0002', 'Production')).toBe(values[1])
    expect(resolveCategoryValueRef(values, 'roof', 'Production')).toBe(values[2])
    expect(resolveCategoryValueRef(values, 'Basement', 'Production')).toBeNull()
    expect(resolveCategoryValueRef(values, 'aa11bb22', 'Production')).toMatchObject({
      refusal: expect.stringMatching(/^"aa11bb22" matches 2 values of Production: Podium \(id/),
    })
  })

  it('gives the value’s own spelling, or the new name trimmed', () => {
    expect(categoryValueNameOf(values, 'aa11bb22-0001', 'Production')).toBe('Podium')
    expect(categoryValueNameOf(values, 'TOWER TYPICAL', 'Production')).toBe('Tower typical')
    expect(categoryValueNameOf(values, ' Basement ', 'Production')).toBe('Basement')
    expect(missingCategoryValue('Basement', 'Production', values)).toBe(
      'The category set Production has no value "Basement" (it has Podium, Tower typical, Roof).',
    )
  })
})

describe('old field names (AT2)', () => {
  it('maps every old name onto categorySetId or categorySetIds', () => {
    expect(categorySetAliases('setId', 'zoneSetIds')).toEqual({
      setId: 'categorySetId',
      zoneSetIds: 'categorySetIds',
    })
    for (const current of Object.values(CATEGORY_SET_FIELD_ALIASES))
      expect(['categorySetId', 'categorySetIds']).toContain(current)
  })

  it('takes the old name in a nested object and lists only the current one', () => {
    const schema = z.strictObject({
      category: withInputAliases(
        z.strictObject({ categorySetId: z.string(), value: z.string() }),
        categorySetAliases('set'),
      ),
    })
    expect(schema.parse({ category: { set: 'Levels', value: 'L1' } })).toEqual({
      category: { categorySetId: 'Levels', value: 'L1' },
    })
    expect(
      schema.safeParse({ category: { set: 'Levels', categorySetId: 'Pours', value: 'L1' } }),
    ).toMatchObject({ success: false })
    const listed = JSON.stringify(agentInputSchema(schema))
    expect(listed).toContain('categorySetId')
    expect(listed).not.toContain('"set"')
  })
})
