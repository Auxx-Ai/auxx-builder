import { describe, expect, it } from 'vitest'
import { parseDrawnLength, parseElevationText } from './drawn-lengths'

describe('lengths as drawings write them (IM-6)', () => {
  it('reads feet and inches with spaced hyphens, fractions and typographic marks', () => {
    expect(parseDrawnLength(`31' - 0"`)).toBeCloseTo(9448.8, 6)
    expect(parseDrawnLength(`17' - 3"`)).toBeCloseTo(5257.8, 6)
    expect(parseDrawnLength(`6 1/2"`)).toBeCloseTo(165.1, 6)
    expect(parseDrawnLength(`2'-0 1/2"`)).toBeCloseTo(622.3, 6)
    expect(parseDrawnLength('1′-6-1/2″')).toBeCloseTo(469.9, 6)
    expect(parseDrawnLength(`-13' - 6"`)).toBeCloseTo(-4114.8, 6)
    expect(parseDrawnLength(`+91'-0"`)).toBeCloseTo(27736.8, 6)
  })

  it('reads bare numbers only in the unit given, and refuses words', () => {
    expect(parseDrawnLength('3600')).toBeNull()
    expect(parseDrawnLength('3600', 'mm')).toBe(3600)
    expect(parseDrawnLength('+12.500', 'm')).toBe(12500)
    expect(parseDrawnLength('4500 mm')).toBe(4500)
    expect(parseDrawnLength('(4) TENDONS')).toBeNull()
    expect(parseDrawnLength(`5' - 0" MAX`)).toBeNull()
    expect(parseDrawnLength('S3.01')).toBeNull()
  })

  it('reads elevations with and without an EL. prefix', () => {
    expect(parseElevationText(`EL. 24'-6"`)).toEqual({ mm: 7467.6, prefixed: true })
    expect(parseElevationText(`T.O. SLAB EL. 10'-0"`)?.prefixed).toBe(true)
    expect(parseElevationText(`91' - 0"`)).toEqual({ mm: 27736.8, prefixed: false })
    expect(parseElevationText('LEVEL 9')).toBeNull()
  })

  it('reads no elevation from a note length with its unit spelled out', () => {
    expect(parseElevationText('+4 FEET')).toBeNull()
    expect(parseElevationText('EL. 4 FT')).toBeNull()
    expect(parseElevationText('4500 mm')).toEqual({ mm: 4500, prefixed: false })
  })

  it('reads the prefixes T.O.S., TOS=, T/SLAB, FFL, SSL and RL (DI-7)', () => {
    expect(parseElevationText(`T.O.S. 100'-6"`)).toEqual({ mm: 30632.4, prefixed: true })
    expect(parseElevationText(`T.O.S. EL. 100'-6"`)).toEqual({ mm: 30632.4, prefixed: true })
    expect(parseElevationText(`TOS=100'-6"`)).toEqual({ mm: 30632.4, prefixed: true })
    expect(parseElevationText(`TOS = -2'-0"`)).toEqual({ mm: -609.6, prefixed: true })
    expect(parseElevationText(`T/SLAB 10'-0"`)).toEqual({ mm: 3048, prefixed: true })
    expect(parseElevationText('FFL +12.500', 'm')).toEqual({ mm: 12500, prefixed: true })
    expect(parseElevationText('SSL 12.450', 'm')).toEqual({ mm: 12450, prefixed: true })
    expect(parseElevationText('RL: 45.300', 'm')).toEqual({ mm: 45300, prefixed: true })
    expect(parseElevationText('FFL ±0.000', 'm')).toEqual({ mm: 0, prefixed: true })
    expect(parseElevationText('−1.200', 'm')).toEqual({ mm: -1200, prefixed: false })
    // Without a unit for bare numbers a metric value is not read; words stay words.
    expect(parseElevationText('FFL +12.500')).toBeNull()
    expect(parseElevationText('RLS 3')).toBeNull()
    expect(parseElevationText('TOSHIBA')).toBeNull()
  })
})

describe('a foot mark after the inches (RY8)', () => {
  it(`reads 10'-0' as 10'-0", only after feet and inches`, () => {
    expect(parseDrawnLength(`10'-0'`)).toBeCloseTo(3048, 6)
    expect(parseDrawnLength(`10' - 6'`)).toBeCloseTo(3200.4, 6)
    expect(parseDrawnLength(`2'-0 1/2'`)).toBeCloseTo(622.3, 6)
    expect(parseDrawnLength(`199'-6'`)).toBeCloseTo(60807.6, 6)
    // A lone foot value stays feet; two foot marks with no hyphen are no length.
    expect(parseDrawnLength(`10'`)).toBeCloseTo(3048, 6)
    expect(parseDrawnLength(`10' 6'`)).toBeNull()
  })
})
