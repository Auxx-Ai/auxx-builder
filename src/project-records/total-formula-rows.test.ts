/**
 * A takeoff total reading a Rows field: what the formula may name, its unit, its filters and its
 * badges, by names only. Made-up names; nothing here is any trade's.
 */
import { describe, expect, it } from 'vitest'
import {
  type TotalFormulaContext,
  bindTotalRefs,
  evaluateTotals,
  totalFormulaCheck,
} from './total-formula'
import { totalFilterOptions, totalFormulaTokens } from '../takeoff/total-formula-ui'

const context: TotalFormulaContext = {
  totals: [],
  fields: [
    { id: 'type-own', name: 'Type', kind: 'choice', choices: [{ id: 'a', name: 'Mine' }] },
    {
      id: 'cuts',
      name: 'Cuts',
      kind: 'rows',
      variables: [
        {
          id: 'kind',
          name: 'Type',
          kind: 'choice',
          choices: [{ name: 'Door' }, { name: 'Vent' }],
        },
        { id: 'w', name: 'W', kind: 'length' },
        { id: 'area', name: 'Area', kind: 'number', quantity: 'area', total: true },
        { id: 'edge', name: 'Edge', kind: 'length', total: true },
      ],
    },
  ],
  families: [{ id: 'walls', name: 'Walls' }],
  tabs: [{ id: 'walls', name: 'Walls' }],
}

const check = (text: string) => totalFormulaCheck(text, context, 't')

describe('what a total may name', () => {
  it('reads a total by Field · Variable, in what it measures', () => {
    expect(check('[Cuts · Area]')).toEqual({ ok: true, unit: expect.anything() })
    expect(check('[Cuts · Edge]').ok).toBe(true)
    expect(check('[Cuts · Qty]').ok).toBe(true)
    expect(check('[Area] - [Cuts · Area]').ok).toBe(true)
  })

  it('refuses adding what cannot be added, by its unit', () => {
    expect(check('[Cuts · Area] + [Cuts · Edge]').ok).toBe(false)
  })

  it('refuses a variable with Total off, one that is gone, and the field by its bare name', () => {
    expect(check('[Cuts · W]')).toMatchObject({
      ok: false,
      error: expect.stringContaining('Total'),
    })
    expect(check('[Cuts · Nothing]')).toMatchObject({
      ok: false,
      error: expect.stringContaining('no variable'),
    })
    expect(check('[Cuts]').ok).toBe(false)
  })
})

describe('its filters (OP42)', () => {
  it('reads the row’s variable, never a field of the name', () => {
    expect(check('[Cuts · Area | Type = Door]').ok).toBe(true)
    expect(check('[Cuts · Area | Type = Door, Vent]').ok).toBe(true)
    expect(check('[Cuts · Area | Type = Mine]')).toMatchObject({
      ok: false,
      error: expect.stringContaining('no value called'),
    })
  })

  it('refuses a name that is no variable of the field, and one that is no choice', () => {
    expect(check('[Cuts · Area | Production = A]')).toMatchObject({
      ok: false,
      error: expect.stringContaining('no variable'),
    })
    expect(check('[Cuts · Area | W = 3]').ok).toBe(false)
  })

  it('still narrows by Family and Tab, which name objects', () => {
    expect(check('[Cuts · Area | Family = Walls]').ok).toBe(true)
    expect(check('[Cuts · Area | Tab = Walls | Type = Door]').ok).toBe(true)
    expect(check('[Cuts · Area | Family = Nowhere]').ok).toBe(false)
  })

  it('binds no badge of a field to the row’s filter', () => {
    expect(
      bindTotalRefs('[Cuts · Area | Type = Door]', context, 't').filter(
        (ref) => ref.kind === 'field' || ref.kind === 'value',
      ),
    ).toEqual([])
  })
})

describe('saved formulas', () => {
  it('work out with the read’s number, and say what is wrong with a saved one', () => {
    const saved = (formula: string): TotalFormulaContext => ({
      ...context,
      totals: [{ id: 't', name: 'T', formula }],
    })
    const good = evaluateTotals(saved('[Cuts · Qty | Type = Door]'), () => 3).get('t')!
    expect(good.value).toBe(3)
    expect(good.error).toBeUndefined()
    const off = evaluateTotals(saved('[Cuts · W]'), () => 3).get('t')!
    expect(off.error).toContain('Total')
  })
})

describe('what the editor offers', () => {
  it('groups the totals under the field’s name, Qty first, with Total off left out', () => {
    const tokens = totalFormulaTokens(context).filter((token) => token.group === 'Cuts')
    expect(tokens.map((token) => token.name)).toEqual(['Cuts · Qty', 'Cuts · Area', 'Cuts · Edge'])
  })

  it('offers the row’s choices as a read of the total’s filters', () => {
    const names = totalFilterOptions(context, 'Cuts · Area')
    expect(names.map((option) => option.name)).toEqual(['Family', 'Tab', 'Type'])
    expect(names[2].values.map((value) => value.name)).toEqual(['Door', 'Vent'])
    expect(totalFilterOptions(context)[2].values.map((value) => value.name)).toEqual(['Mine'])
  })
})
