import { describe, expect, it } from 'vitest'
import {
  DEGREES_ERROR,
  degToRad,
  FULL_TURN_RADIANS,
  formatDegrees,
  normalizeDegrees,
  normalizeRadians,
  parseDegrees,
  radToDeg,
  radToNormalizedDeg,
} from './angle'

describe('angle conversion', () => {
  it('converts both ways', () => {
    expect(degToRad(180)).toBe(Math.PI)
    expect(degToRad(-90)).toBe(-Math.PI / 2)
    expect(radToDeg(Math.PI / 2)).toBe(90)
    expect(radToDeg(degToRad(37.5))).toBeCloseTo(37.5, 12)
  })

  it('uses the same operation order as existing call sites', () => {
    for (const value of [0.1, 1, 33.3, 123.456, -271.9]) {
      expect(degToRad(value)).toBe((value * Math.PI) / 180)
      expect(radToDeg(value)).toBe((value * 180) / Math.PI)
    }
  })
})

describe('normalizeDegrees', () => {
  it('wraps into [0, 360)', () => {
    expect(normalizeDegrees(0)).toBe(0)
    expect(normalizeDegrees(360)).toBe(0)
    expect(normalizeDegrees(-90)).toBe(270)
    expect(normalizeDegrees(450)).toBe(90)
    expect(normalizeDegrees(-720.5)).toBe(359.5)
    expect(normalizeDegrees(-1e-14)).toBe(0)
  })

  it('wraps line directions into [0, 180)', () => {
    expect(normalizeDegrees(270, 180)).toBe(90)
    expect(normalizeDegrees(-45, 180)).toBe(135)
    expect(normalizeDegrees(180, 180)).toBe(0)
  })

  it('reproduces the wall-angle formula', () => {
    for (const value of [-1e-14, 1e-14, -359.999, 12.5, 719, -1080])
      expect(normalizeDegrees(value)).toBe(((value % 360) + 360) % 360)
  })
})

describe('normalizeRadians', () => {
  it('wraps into [0, 2π) and keeps in-range values unchanged', () => {
    expect(normalizeRadians(0)).toBe(0)
    expect(normalizeRadians(Math.PI)).toBe(Math.PI)
    expect(normalizeRadians(2 * Math.PI)).toBe(0)
    expect(normalizeRadians(-Math.PI / 2)).toBeCloseTo((3 * Math.PI) / 2, 12)
    expect(normalizeRadians(5 * Math.PI)).toBeCloseTo(Math.PI, 12)
    expect(normalizeRadians(1e-20)).toBe(1e-20)
    const tiny = normalizeRadians(-1e-17)
    expect(tiny >= 0 && tiny < 2 * Math.PI).toBe(true)
  })

  it('wraps line directions into [0, π)', () => {
    expect(normalizeRadians(Math.PI, Math.PI)).toBe(0)
    expect(normalizeRadians((3 * Math.PI) / 2, Math.PI)).toBeCloseTo(Math.PI / 2, 12)
  })

  it('reproduces the object pose formula', () => {
    const full = Math.PI * 2
    const reference = (angle: number) =>
      angle >= 0 && angle < full ? angle : ((angle % full) + full) % full
    for (const value of [-1e-17, 1e-20, -Math.PI, 7, -100.25, full, 3 * full + 0.5])
      expect(normalizeRadians(value)).toBe(reference(value))
  })
})

describe('degree grammar', () => {
  it('accepts a signed plain decimal with an optional degree suffix', () => {
    expect(parseDegrees(' 45 ')).toEqual({ ok: true, degrees: 45 })
    expect(parseDegrees('-12.5°')).toEqual({ ok: true, degrees: -12.5 })
    expect(parseDegrees('+90 °')).toEqual({ ok: true, degrees: 90 })
    expect(parseDegrees('90 deg')).toEqual({ ok: true, degrees: 90 })
    expect(parseDegrees('.5 Degrees')).toEqual({ ok: true, degrees: 0.5 })
    expect(parseDegrees('30.')).toEqual({ ok: true, degrees: 30 })
    expect(parseDegrees('720')).toEqual({ ok: true, degrees: 720 })
  })

  it('rejects exponents, other bases, fractions, units and arithmetic', () => {
    for (const bad of [
      '',
      ' ',
      '°',
      'abc',
      '1e3',
      '1E3',
      '0x1A',
      '0b11',
      '0o7',
      'Infinity',
      'NaN',
      '1/2',
      '45 rad',
      '4 5',
      '45,5',
      '1+2',
      '--5',
      '45°°',
    ])
      expect(parseDegrees(bad)).toEqual({ ok: false, error: DEGREES_ERROR })
    expect(DEGREES_ERROR).toBe('Enter a finite angle in degrees.')
  })

  it('formats with at most four decimals and wraps near-360 normalized angles to 0°', () => {
    expect(formatDegrees(45)).toBe('45°')
    expect(formatDegrees(33.333333)).toBe('33.3333°')
    expect(formatDegrees(-0.5)).toBe('-0.5°')
    expect(formatDegrees(359.99999)).toBe('0°')
    expect(formatDegrees(-0.00001)).toBe('0°')
    expect(formatDegrees(360)).toBe('360°')
  })
})

describe('FULL_TURN_RADIANS and radToNormalizedDeg', () => {
  it('the full turn is the same double as both literal forms', () => {
    expect(FULL_TURN_RADIANS).toBe(Math.PI * 2)
    expect(FULL_TURN_RADIANS).toBe(2 * Math.PI)
  })

  it('is exactly normalizeDegrees(radToDeg(x), period)', () => {
    for (const value of [0, -0, 0.1, 1, Math.PI, -Math.PI / 2, 7.5, -123.456, 1e-12, 2 * Math.PI])
      for (const period of [360, 180]) {
        expect(
          Object.is(radToNormalizedDeg(value, period), normalizeDegrees(radToDeg(value), period)),
        ).toBe(true)
      }
    expect(radToNormalizedDeg(-Math.PI / 2)).toBe(270)
    expect(radToNormalizedDeg(-Math.PI / 2, 180)).toBe(90)
  })
})
