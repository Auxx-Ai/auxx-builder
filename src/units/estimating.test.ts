import { describe, expect, it } from 'vitest'
import { MM2_PER_AREA_UNIT } from './area'
import {
  ESTIMATING_UNITS,
  findEstimatingUnit,
  STANDARD_UNITS,
  TAKEOFF_QUANTITY_KINDS,
  TAKEOFF_QUANTITY_UNITS,
  takeoffValueInUnit,
} from './estimating'
import { MM3_PER_VOLUME_UNIT } from './volume'

const unit = (code: string) => findEstimatingUnit(code)!

describe('estimating units', () => {
  it('take their factors from the PDF app’s unit tables', () => {
    expect(unit('sf').toBase! * 1e6).toBeCloseTo(MM2_PER_AREA_UNIT.ft2, 6)
    expect(unit('cy').toBase! * 1e9).toBeCloseTo(MM3_PER_VOLUME_UNIT.yd3, 3)
    expect(unit('lf').toBase).toBeCloseTo(0.3048, 15)
    expect(unit('csf').toBase! / unit('sf').toBase!).toBeCloseTo(1, 12)
    expect(unit('rf').toBase! / unit('lf').toBase!).toBeCloseTo(1, 12)
    expect(new Set(ESTIMATING_UNITS.map((entry) => entry.code)).size).toBe(ESTIMATING_UNITS.length)
  })

  it('keep a catalog of standard units the registry adds on first use, none of them seeded', () => {
    const std = (code: string) => STANDARD_UNITS.find((entry) => entry.code === code)!
    expect(std('cf').toBase! * 1e9).toBeCloseTo(MM3_PER_VOLUME_UNIT.ft3, 3)
    expect(std('cf').toBase! * 27).toBeCloseTo(unit('cy').toBase!, 12)
    expect(std('sy').toBase! / unit('sf').toBase!).toBeCloseTo(9, 12)
    expect(std('in').toBase! * 12).toBeCloseTo(unit('lf').toBase!, 15)
    expect(std('ton').toBase! / unit('lb').toBase!).toBeCloseTo(2000, 9)
    const seeded = new Set(ESTIMATING_UNITS.map((entry) => entry.code))
    expect(STANDARD_UNITS.filter((entry) => seeded.has(entry.code))).toEqual([])
  })

  it('are found by code in any case', () => {
    expect(findEstimatingUnit('SF')?.code).toBe('sf')
    expect(findEstimatingUnit('cf')).toBeUndefined()
  })

  it('turn PDF takeoff values into estimating units through one map', () => {
    expect(TAKEOFF_QUANTITY_KINDS.map((kind) => TAKEOFF_QUANTITY_UNITS[kind].imperial)).toEqual([
      'lf',
      'sf',
      'sf',
      'cy',
      'ea',
    ])
    // 100 ft² in mm², 27 ft³ (1 cy) in mm³, 10 ft in mm, a count.
    expect(takeoffValueInUnit(100 * MM2_PER_AREA_UNIT.ft2, 'area', unit('sf'))).toBeCloseTo(100, 9)
    expect(takeoffValueInUnit(MM3_PER_VOLUME_UNIT.yd3, 'volume', unit('cy'))).toBeCloseTo(1, 12)
    expect(takeoffValueInUnit(3048, 'length', unit('lf'))).toBeCloseTo(10, 12)
    expect(takeoffValueInUnit(7, 'count', unit('ea'))).toBe(7)
    expect(takeoffValueInUnit(7, 'area', unit('cy'))).toBeUndefined()
    // A member's weight (profiles, PQ4) is held in kg and reads in lb or kg.
    expect(takeoffValueInUnit(0.45359237 * 100, 'mass', unit('lb'))).toBeCloseTo(100, 12)
    expect(takeoffValueInUnit(276.6, 'mass', unit('kg'))).toBe(276.6)
    expect(takeoffValueInUnit(1, 'mass', unit('sf'))).toBeUndefined()
  })
})
