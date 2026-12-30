/** A work item's formula converts units as written. */
import { describe, expect, it } from 'vitest'
import { FIELD_FORMULA_SYNTAX } from './condition-formula'
import { evaluateFormula, parseFormula } from './formula'
import { checkFormulaUnits, takeoffQuantityUnit } from './formula-units'
import {
  checkWorkItemFormulaUnits,
  type WorkItemRead,
  workItemFormulaValue,
  workItemTargetCode,
  workItemUnit,
} from './work-item-units'
import { formulaReadKinds } from '../project-records/formula-read-kinds'

const astOf = (text: string) => {
  const parsed = parseFormula(text, FIELD_FORMULA_SYNTAX)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.ast
}

const MM_PER_FT = 304.8
const SF = MM_PER_FT ** 2
const CY = (3 * MM_PER_FT) ** 3

/** 10,000 sf, 8 in, 2 lb/sf, 120 lb/cy, a 50 cy figure, a plain 3. */
const READS: Readonly<Record<string, WorkItemRead>> = {
  Area: { value: 10_000 * SF, unit: 'area' },
  Thickness: { value: 8 * 25.4, unit: 'length' },
  'Rebar density': { value: 2, unit: 'lb/sf' },
  'Rebar per CY': { value: 120, unit: 'lb/cy' },
  'Concrete CY': { value: 50, unit: 'CY' },
  Bags: { value: 3, unit: 'bags' },
}
const read = (name: string) => READS[name]

const value = (text: string, target: { quantity?: string; unit?: string }) => {
  const result = workItemFormulaValue(astOf(text), read, target)
  if (!result.ok) throw new Error(result.error)
  return result.value as number
}

describe('workItemFormulaValue', () => {
  it('gives cubic yards of [Area] * [Thickness] in a CY work item', () => {
    // Mockup: 10,000 sf × 8 in = 246.9 CY.
    expect(value('[Area] * [Thickness]', { quantity: 'number', unit: 'CY' })).toBeCloseTo(
      (10_000 * SF * 8 * 25.4) / CY,
      9,
    )
    expect((10_000 * SF * 8 * 25.4) / CY).toBeCloseTo(246.9, 1)
    // A volume field holds mm³, whatever its label.
    expect(value('[Area] * [Thickness]', { quantity: 'volume', unit: 'CY' })).toBeCloseTo(
      10_000 * SF * 8 * 25.4,
      0,
    )
  })

  it('gives pounds of an area by a rate in lb/sf, and of cubic yards by lb/cy', () => {
    expect(value('[Area] * [Rebar density]', { quantity: 'number', unit: 'LB' })).toBeCloseTo(
      20_000,
      6,
    )
    expect(value('[Concrete CY] * [Rebar per CY]', { quantity: 'number', unit: 'lb' })).toBeCloseTo(
      6_000,
      9,
    )
    // A volume in mm³ by lb/cy is pounds too.
    expect(
      value('[Area] * [Thickness] * [Rebar per CY]', { quantity: 'number', unit: 'LB' }),
    ).toBeCloseTo(246.913_58 * 120, 2)
  })

  it('keeps a plain number, a unit it cannot convert and another dimension as written', () => {
    expect(value('[Bags] * 2', { quantity: 'number', unit: 'bags' })).toBe(6)
    expect(value('12', { quantity: 'number', unit: 'CY' })).toBe(12)
    expect(value('[Bags]', { quantity: 'number' })).toBe(3)
    // Another dimension: the check refuses it as typed; a saved one stays as it reads.
    expect(value('[Area]', { quantity: 'number', unit: 'CY' })).toBe(10_000 * SF)
  })

  it('reads blank where a name has no value', () => {
    expect(workItemFormulaValue(astOf('[Gone] * 2'), read, { unit: 'CY' })).toMatchObject({
      ok: false,
    })
  })

  it('knows the base parts, the estimating units and a rate of two, case aside', () => {
    expect(workItemUnit('mm3')).toMatchObject({ dimension: { length: 3 } })
    expect(workItemUnit('SF')).toMatchObject({ dimension: { length: 2 } })
    expect(workItemUnit('lb / SF')).toMatchObject({ dimension: { mass: 1, length: -2 } })
    expect(workItemUnit('bags')).toBeUndefined()
    expect(workItemTargetCode({ quantity: 'area', unit: 'CY' })).toBe('mm2')
    expect(workItemTargetCode({ quantity: 'number', unit: 'CY' })).toBe('cy')
    expect(workItemTargetCode({ quantity: 'number', unit: 'bags' })).toBeUndefined()
  })
})

describe('checkWorkItemFormulaUnits', () => {
  const FIELDS = [
    { id: 't', name: 'Thickness', kind: 'length' },
    { id: 'r', name: 'Rebar density', kind: 'number', unit: 'lb/sf' },
    { id: 'c', name: 'Concrete CY', kind: 'number', unit: 'CY', workItem: {} },
    { id: 'x', name: 'Rebar per CY', kind: 'number', unit: 'lb/cy' },
    { id: 'y', name: 'Residential', kind: 'boolean' },
  ]
  const kinds = formulaReadKinds(
    (name) => FIELDS.find((field) => field.name.toLowerCase() === name.trim().toLowerCase()),
    () => undefined,
    { workItem: true },
  )
  const check = (text: string, unit: string, quantity = 'number') =>
    checkWorkItemFormulaUnits(astOf(text), kinds, { quantity, unit })

  it('does not refuse what converts', () => {
    expect(check('[Area] * [Thickness]', 'CY')).toMatchObject({ ok: true })
    expect(check('[Area] * [Rebar density]', 'LB')).toMatchObject({ ok: true })
    expect(check('[Concrete CY] * [Rebar per CY]', 'LB')).toMatchObject({ ok: true })
    expect(check('[Area] * [Rebar density] + [Concrete CY] * [Rebar per CY]', 'LB')).toMatchObject({
      ok: true,
    })
    expect(check('[Area] * [Residential]', 'SF')).toMatchObject({ ok: true })
    // A plain number stays as written.
    expect(check('[Count] * 2', 'CY')).toMatchObject({ ok: true })
  })

  it('refuses another dimension than the unit, with the mockup’s words', () => {
    expect(check('[Area] * [Thickness]', 'SF')).toEqual({
      ok: false,
      error: 'This gives a volume, and the unit is SF. Change the unit to CY, or the formula.',
      unit: { mm2: 1, mm: 1 },
    })
    expect(check('[Area] * [Rebar density]', 'm3')).toMatchObject({
      ok: false,
      error: 'This gives a weight, and the unit is M3. Change the unit to KG, or the formula.',
    })
    expect(check('[Area]', 'CY', 'volume')).toMatchObject({
      ok: false,
      error: 'This gives an area, and the unit is CY. Change the unit to SF, or the formula.',
    })
  })

  it('keeps PO35’s rule for a bare number', () => {
    expect(check('[Thickness] + 100', 'LF')).toMatchObject({ ok: false })
  })

  it('leaves a field without workItem as PO32 has it', () => {
    const plain = formulaReadKinds(
      (name) => FIELDS.find((field) => field.name === name),
      () => undefined,
    )
    // A plain number field reads as a plain number there, whatever its label.
    expect(plain('Rebar density')).toEqual({})
    expect(checkFormulaUnits(astOf('[Area] * [Rebar density]'), plain)).toEqual({
      ok: true,
      unit: takeoffQuantityUnit('area'),
    })
    // And its value is the engine's over base numbers, nothing converted.
    const evaluated = evaluateFormula(astOf('[Area] * [Thickness]'), (name) => read(name)?.value)
    expect(evaluated).toMatchObject({ ok: true, value: 10_000 * SF * 8 * 25.4 })
  })
})
