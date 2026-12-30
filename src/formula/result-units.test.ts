import { describe, expect, it } from 'vitest'
import { takeoffQuantityUnit } from './formula-units'
import {
  compoundUnitText,
  defaultResultUnit,
  formulaResultKind,
  readFormulaResult,
  unitsForResult,
  unitsThatFit,
} from './result-units'

const SF_PER_CY = { mm2: 1, mm3: -1 }
const THICKNESS = { mm3: 1, mm2: -1 }
const codes = (units: readonly { code: string }[]) => units.map((unit) => unit.code)

describe('result units (PO33, PO34)', () => {
  it('tells a result by its kind', () => {
    expect(formulaResultKind(takeoffQuantityUnit('length'))).toBe('length')
    expect(formulaResultKind(THICKNESS)).toBe('length')
    expect(formulaResultKind({ mm2: 1, mm: 1 })).toBe('volume')
    expect(formulaResultKind({ mm2: 1, ea: -1 })).toBe('area')
    expect(formulaResultKind({ ea: 1 })).toBe('count')
    expect(formulaResultKind({})).toBe('plain')
    expect(formulaResultKind(SF_PER_CY)).toBe('compound')
    expect(formulaResultKind({ mm2: 2 })).toBe('compound')
  })
  it('offers only the units that fit, by the system, the default first', () => {
    expect(codes(unitsThatFit('length', 'imperial'))).toEqual(['lf', 'in'])
    expect(codes(unitsThatFit('length', 'metric'))).toEqual(['m', 'mm'])
    expect(codes(unitsThatFit('area', 'imperial'))).toEqual(['sf', 'sy'])
    expect(codes(unitsThatFit('volume', 'imperial'))).toEqual(['cy', 'cf'])
    expect(codes(unitsThatFit('volume', 'metric'))).toEqual(['m3'])
    expect(unitsThatFit('mass', 'metric')).toEqual([])
    expect(unitsForResult(SF_PER_CY, 'imperial')).toEqual([])
  })
  it('reads a length got by dividing as a thickness', () => {
    expect(defaultResultUnit(THICKNESS, 'imperial')?.code).toBe('in')
    expect(defaultResultUnit(THICKNESS, 'metric')?.code).toBe('mm')
    expect(defaultResultUnit(takeoffQuantityUnit('length'), 'imperial')?.code).toBe('lf')
    expect(defaultResultUnit(takeoffQuantityUnit('area'), 'metric')?.code).toBe('m2')
    expect(defaultResultUnit({}, 'metric')).toBeUndefined()
  })
  it('shows a compound from its parts', () => {
    expect(compoundUnitText(SF_PER_CY, 'imperial')).toBe('SF/CY')
    expect(compoundUnitText(SF_PER_CY, 'metric')).toBe('m²/m³')
    expect(compoundUnitText({ ea: 1, mm2: -1 }, 'imperial')).toBe('EA/SF')
    expect(compoundUnitText({ mm: -1 }, 'imperial')).toBe('1/LF')
    expect(compoundUnitText({ mm2: 2 }, 'imperial')).toBe('SF²')
  })
  it('reads a base number in its unit, the number held never changing', () => {
    // 27 cy over 100 sf: 3.24 in... in base numbers, mm³ over mm².
    const cy = 764_554_857.984
    const sf = 92_903.04
    const thick = readFormulaResult((27 * cy) / (100 * sf), THICKNESS, 'imperial')
    expect(thick.unit).toBe('in')
    expect(thick.value).toBeCloseTo(87.48, 6)
    const chosen = readFormulaResult((27 * cy) / (100 * sf), THICKNESS, 'imperial', 'lf')
    expect(chosen.value).toBeCloseTo(7.29, 6)
    const unfit = readFormulaResult(1000, takeoffQuantityUnit('length'), 'metric', 'sf')
    expect(unfit).toMatchObject({ value: 1, unit: 'm' })
    const rate = readFormulaResult((100 * sf) / (27 * cy), SF_PER_CY, 'imperial')
    expect(rate.unit).toBe('SF/CY')
    expect(rate.value).toBeCloseTo(100 / 27, 9)
    expect(readFormulaResult(5, { ea: 1 }, 'metric')).toMatchObject({ value: 5, unit: 'ea' })
    expect(readFormulaResult(5, {}, 'metric')).toEqual({ value: 5, unit: '' })
  })
})
