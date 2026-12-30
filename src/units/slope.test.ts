import { describe, expect, it } from 'vitest'
import { degToRad } from './angle'
import {
  defaultSlopeFormat,
  formatSlope,
  formatSignedSlope,
  parseSignedSlope,
  parseSlope,
  SLOPE_FORMAT_ERROR,
  SLOPE_RANGE_ERROR,
  type SlopeFormat,
  slopeFromPercent,
  slopeFromRiseRun,
  slopeToPercent,
} from './slope'

const FORMATS: readonly SlopeFormat[] = ['rise-12', 'ratio', 'degrees', 'percent']
const HALF = Math.atan(0.5)

function radiansOf(text: string, defaultFormat: SlopeFormat = 'rise-12'): number {
  const parsed = parseSlope(text, defaultFormat)
  if (!parsed.ok) throw new Error(`${text}: ${parsed.error}`)
  return parsed.radians
}

describe('slope conversion', () => {
  it('converts rise and run, and percent both ways', () => {
    expect(slopeFromRiseRun(6, 12)).toBeCloseTo(HALF, 12)
    expect(slopeFromRiseRun(1, 1)).toBeCloseTo(Math.PI / 4, 12)
    expect(slopeFromRiseRun(6, 0)).toBe(Math.PI / 2)
    expect(slopeFromPercent(50)).toBeCloseTo(HALF, 12)
    expect(slopeToPercent(HALF)).toBeCloseTo(50, 10)
    expect(slopeToPercent(slopeFromPercent(2))).toBeCloseTo(2, 10)
  })

  it('defaults to rise in 12 for the imperial units and degrees for the metric', () => {
    expect(defaultSlopeFormat('imperial')).toBe('rise-12')
    expect(defaultSlopeFormat('feet')).toBe('rise-12')
    expect(defaultSlopeFormat('survey-feet')).toBe('rise-12')
    expect(defaultSlopeFormat('metric')).toBe('degrees')
    expect(defaultSlopeFormat('meters')).toBe('degrees')
  })
})

describe('slope grammar', () => {
  it('RF28: 6/12, 6:12, 26.565° and 50% parse to the same slope', () => {
    for (const text of ['6/12', '6:12', '50%'])
      for (const format of FORMATS) expect(radiansOf(text, format)).toBeCloseTo(HALF, 12)
    expect(radiansOf('26.565°')).toBeCloseTo(HALF, 5)
  })

  it('reads rise over run in general, with optional spaces', () => {
    for (const text of ['1:2', '1/2', ' 6 / 12 ', '6 : 12', '6 in 12', '6 IN 12', '3.0/6.', '.5:1'])
      expect(radiansOf(text, 'degrees')).toBeCloseTo(HALF, 12)
    expect(radiansOf('5.5/12')).toBeCloseTo(Math.atan(5.5 / 12), 12)
    expect(radiansOf('12/12')).toBeCloseTo(Math.PI / 4, 12)
  })

  it('reads degrees and percent with their marks in any field', () => {
    for (const text of ['26.6°', '26.6 °', '26.6 deg', '26.6deg', '26.6 Degrees'])
      expect(radiansOf(text, 'percent')).toBeCloseTo(degToRad(26.6), 12)
    expect(radiansOf('50 %', 'degrees')).toBeCloseTo(HALF, 12)
    expect(radiansOf('2%')).toBeCloseTo(Math.atan(0.02), 12)
    expect(radiansOf('89.99°')).toBeCloseTo(degToRad(89.99), 12)
  })

  it('reads a bare number in the default format', () => {
    expect(radiansOf('6', 'rise-12')).toBeCloseTo(HALF, 12)
    expect(radiansOf('2', 'ratio')).toBeCloseTo(HALF, 12)
    expect(radiansOf('50', 'percent')).toBeCloseTo(HALF, 12)
    expect(radiansOf('25', 'degrees')).toBeCloseTo(degToRad(25), 12)
  })

  it('refuses a slope that is flat, falling or vertical', () => {
    const cases: readonly (readonly [string, SlopeFormat])[] = [
      ['0', 'rise-12'],
      ['0', 'ratio'],
      ['0', 'degrees'],
      ['0', 'percent'],
      ['0/12', 'rise-12'],
      ['6/0', 'rise-12'],
      ['6:0', 'degrees'],
      ['-6/12', 'rise-12'],
      ['6/-12', 'rise-12'],
      ['-6/-12', 'rise-12'],
      ['-6', 'rise-12'],
      ['-2', 'ratio'],
      ['-5%', 'degrees'],
      ['0%', 'degrees'],
      ['-10°', 'rise-12'],
      ['0°', 'rise-12'],
      ['90°', 'rise-12'],
      ['90', 'degrees'],
      ['90 deg', 'percent'],
      ['120°', 'rise-12'],
    ]
    for (const [text, format] of cases)
      expect(parseSlope(text, format)).toEqual({ ok: false, error: SLOPE_RANGE_ERROR })
    expect(SLOPE_RANGE_ERROR).toBe('Enter a slope greater than 0 and less than 90°.')
  })

  it('refuses text outside the grammar', () => {
    for (const bad of [
      '',
      ' ',
      'abc',
      '°',
      '%',
      '/',
      '6/',
      '/12',
      '6/12/3',
      '6 12',
      '6in',
      '1e1',
      '0x1A',
      'Infinity',
      'NaN',
      '6,5/12',
      '6/12°',
      '6/12%',
      '50%%',
      '26.6 rad',
      '1+2',
      '--6/12',
    ])
      for (const format of FORMATS)
        expect(parseSlope(bad, format)).toEqual({ ok: false, error: SLOPE_FORMAT_ERROR })
    expect(SLOPE_FORMAT_ERROR).toBe('Enter a slope such as 6/12, 1:2, 26.6° or 50%.')
  })
})

describe('slope formatting', () => {
  it('writes each format with at most two decimals and no trailing zeros', () => {
    expect(formatSlope(HALF, 'rise-12')).toBe('6/12')
    expect(formatSlope(HALF, 'ratio')).toBe('1 : 2')
    expect(formatSlope(HALF, 'degrees')).toBe('26.57°')
    expect(formatSlope(HALF, 'percent')).toBe('50%')
    expect(formatSlope(Math.atan(5.5 / 12), 'rise-12')).toBe('5.5/12')
    expect(formatSlope(degToRad(25), 'degrees')).toBe('25°')
    expect(formatSlope(degToRad(25), 'rise-12')).toBe('5.6/12')
    expect(formatSlope(degToRad(60), 'ratio')).toBe('1 : 0.58')
    expect(formatSlope(Math.atan(0.02), 'percent')).toBe('2%')
    expect(formatSlope(Math.atan(1 / 3), 'percent')).toBe('33.33%')
  })

  it('takes the decimal places as an option and refuses values that are not finite', () => {
    expect(formatSlope(HALF, 'degrees', { decimalPlaces: 4 })).toBe('26.5651°')
    expect(formatSlope(HALF, 'degrees', { decimalPlaces: 0 })).toBe('27°')
    expect(formatSlope(degToRad(25), 'rise-12', { decimalPlaces: 3 })).toBe('5.596/12')
    expect(() => formatSlope(Number.NaN, 'degrees')).toThrow('Slope must be finite')
    expect(() => formatSlope(HALF, 'degrees', { decimalPlaces: -1 })).toThrow(
      'Invalid decimal places',
    )
  })

  it('RF28: each format writes back what every field reads, to the precision written', () => {
    const slopes = [HALF, Math.atan(5.5 / 12), degToRad(25), degToRad(10), degToRad(40), 0.02]
    for (const radians of slopes)
      for (const written of FORMATS) {
        const text = formatSlope(radians, written)
        // A marked text reads the same in any field; a ratio and a rise carry their own run.
        for (const field of FORMATS) {
          const back = radiansOf(text, field)
          // Half of the last written place, in the steepest of these cases, is below 0.003 rad.
          expect(Math.abs(back - radians)).toBeLessThan(3e-3)
          // Written again, the text does not move.
          expect(formatSlope(back, written)).toBe(text)
        }
      }
  })

  it('a slope read from one format reads the same in the others', () => {
    const radians = radiansOf('6/12')
    // `26.57°` is 0.005° (0.00009 rad) from the slope; the other three texts are exact.
    for (const written of FORMATS)
      for (const read of FORMATS)
        expect(radiansOf(formatSlope(radians, written), read)).toBeCloseTo(HALF, 3)
  })
})

describe('signed slopes (takeoff-sloped-and-volumes.md, VF-8)', () => {
  it('takes one leading sign off; parseSlope still refuses a negative', () => {
    for (const [text, radians] of [
      ['1:2', Math.atan(0.5)],
      ['+1:2', Math.atan(0.5)],
      ['-1:2', -Math.atan(0.5)],
      ['- 1:2', -Math.atan(0.5)],
      ['−50%', -Math.atan(0.5)],
      ['-6/12', -Math.atan(0.5)],
    ] as const) {
      const parsed = parseSignedSlope(text, 'rise-12')
      expect(parsed.ok && parsed.radians).toBeCloseTo(radians, 12)
    }
    expect(parseSlope('-1:2', 'rise-12')).toEqual({ ok: false, error: SLOPE_RANGE_ERROR })
  })

  it('stays refusing flat, vertical and a second sign', () => {
    for (const text of ['0%', '-0%', '1:0', '-90°', '--1:2', '-1:-2'])
      expect(parseSignedSlope(text, 'rise-12').ok).toBe(false)
    expect(parseSignedSlope('-', 'rise-12')).toEqual({ ok: false, error: SLOPE_FORMAT_ERROR })
  })

  it('writes the sign in front, which reads back', () => {
    const half = Math.atan(0.5)
    expect(formatSignedSlope(-half, 'ratio')).toBe('-1 : 2')
    expect(formatSignedSlope(half, 'ratio')).toBe('1 : 2')
    expect(formatSignedSlope(-half, 'percent')).toBe('-50%')
    expect(formatSignedSlope(0, 'ratio')).toBe('Flat')
    const back = parseSignedSlope(formatSignedSlope(-half, 'ratio'), 'ratio')
    expect(back.ok && back.radians).toBeCloseTo(-half, 12)
  })
})
