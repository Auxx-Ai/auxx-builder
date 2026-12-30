import { describe, expect, it } from 'vitest'
import { formatArea, formatDecimalNumber, parseArea } from './area'
import { formatVolume, parseVolume } from './volume'

const FT2 = 304.8 ** 2
const FT3 = 304.8 ** 3

describe('area', () => {
  it('formats in each unit with decimals', () => {
    expect(formatArea(576 * FT2, 'ft2')).toBe('576.00 ft²')
    expect(formatArea(576 * FT2, 'ft2', 0)).toBe('576 ft²')
    expect(formatArea(9 * FT2, 'yd2', 1)).toBe('1.0 yd²')
    expect(formatArea(144 * 25.4 ** 2, 'in2', 0)).toBe('144 in²')
    expect(formatArea(2_500_000, 'm2', 3)).toBe('2.500 m²')
    expect(formatArea(250, 'cm2')).toBe('2.50 cm²')
    expect(formatArea(12.345, 'mm2', 1)).toBe('12.3 mm²')
  })

  it('rounds ties away from zero and drops negative zero', () => {
    expect(formatDecimalNumber(2.675, 2)).toBe('2.68')
    expect(formatDecimalNumber(-0.001, 2)).toBe('0.00')
    expect(() => formatDecimalNumber(1, 5)).toThrow()
  })

  it('parses with unit marks, a bare number in the default unit', () => {
    const mm2 = (text: string, unit: Parameters<typeof parseArea>[1] = 'ft2') => {
      const r = parseArea(text, unit)
      return r.ok ? r.mm2 : null
    }
    expect(mm2('576')).toBeCloseTo(576 * FT2, 6)
    for (const text of ['576 ft2', '576 ft²', '576 SF', '576 sq ft', '576ft^2'])
      expect(mm2(text, 'm2')).toBeCloseTo(576 * FT2, 6)
    expect(mm2('53.5 m²')).toBeCloseTo(53.5e6, 6)
    expect(mm2('1 yd2')).toBeCloseTo(9 * FT2, 6)
    expect(mm2('.5', 'cm2')).toBeCloseTo(50, 9)
    for (const text of ['', '-5', '1,000', '5 acres', '1e3', '2+2']) expect(mm2(text)).toBeNull()
  })
})

describe('volume', () => {
  it('formats and parses', () => {
    expect(formatVolume(192 * FT3, 'ft3')).toBe('192.00 ft³')
    expect(formatVolume(27 * FT3, 'yd3', 1)).toBe('1.0 yd³')
    expect(formatVolume(2.5e9, 'm3')).toBe('2.50 m³')
    expect(formatVolume(3e8, 'l', 0)).toBe('300 L')
    const mm3 = (text: string) => {
      const r = parseVolume(text, 'ft3')
      return r.ok ? r.mm3 : null
    }
    expect(mm3('48')).toBeCloseTo(48 * FT3, 3)
    expect(mm3('48 cu ft')).toBeCloseTo(48 * FT3, 3)
    expect(mm3('2 CY')).toBeCloseTo(54 * FT3, 3)
    expect(mm3('300 L')).toBeCloseTo(3e8, 3)
    expect(mm3('2.5 m³')).toBeCloseTo(2.5e9, 3)
    expect(mm3('5 gal')).toBeNull()
  })
})
