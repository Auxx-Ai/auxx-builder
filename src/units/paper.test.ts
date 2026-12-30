import { describe, expect, it } from 'vitest'
import { PEN_TABLE } from '../config/drafting'
import { MM_PER_INCH } from './length'
import {
  cssPxToPaperMm,
  fixedTextHeightMm,
  formatPaperLength,
  MM_PER_POINT,
  paperFormatOf,
  paperMmToCssPx,
  parsePaperLength,
  penById,
  penLabel,
  presetTextHeightMm,
} from './paper'

describe('paper units', () => {
  it('converts with the exact arithmetic of the sites it replaces', () => {
    for (const mm of [0.13, 0.18, 0.25, 0.35, 0.5, 0.7, 1, 1.4, 3.3])
      expect(paperMmToCssPx(mm)).toBe((mm / 25.4) * 96)
    for (const px of [1, 2, 3, 7.5]) expect(cssPxToPaperMm(px)).toBe((px / 96) * 25.4)
    expect(cssPxToPaperMm(2)).toBeCloseTo(0.529166, 5)
  })

  it('looks up pens and text heights', () => {
    expect(penById('medium')).toEqual({ id: 'medium', mm: 0.35, name: 'Medium' })
    expect(presetTextHeightMm('standard', 'imperial')).toBe(2.38125)
    expect(presetTextHeightMm('standard', 'feet')).toBe(2.38125)
    expect(presetTextHeightMm('standard', 'metric')).toBe(2.5)
    expect(presetTextHeightMm('title', 'meters')).toBe(7)
    expect(fixedTextHeightMm('titleBlockNumber')).toBe(6.4)
  })
})

/** Inches as a whole number and/or a fraction with an inch mark (`3/32″`, `1 1/2″`, `2″`). */
const FRACTION_INCHES = /^-?(\d+|\d+\/\d+|\d+ \d+\/\d+)″$/
/** Decimal inches with at most three places (`0.038″`). */
const DECIMAL_INCHES = /^-?\d*\.\d{1,3}″$/
const inch = (inches: number) => inches * MM_PER_INCH

describe('formatPaperLength', () => {
  it('shows a clean inch fraction in lowest terms', () => {
    expect(formatPaperLength(inch(3 / 32), 'in')).toBe('3/32″')
    expect(formatPaperLength(inch(1 / 8), 'in')).toBe('1/8″')
    expect(formatPaperLength(inch(1.5), 'in')).toBe('1 1/2″')
    expect(formatPaperLength(inch(1 / 256), 'in')).toBe('1/256″')
    // The imperial preset heights are fractions, shown as such.
    expect(formatPaperLength(presetTextHeightMm('standard', 'imperial'), 'in')).toMatch(
      FRACTION_INCHES,
    )
  })

  it('carries a fraction at the whole inch instead of writing 16/16', () => {
    expect(formatPaperLength(inch(1) - 0.0004, 'in')).toBe('1″')
    expect(formatPaperLength(inch(2) + 0.0004, 'in')).toBe('2″')
  })

  it('falls back to decimal inches rather than a rounded fraction that is not the value', () => {
    // 0.953 mm is near 1/32″ (0.794 mm) and 3/64″ (1.191 mm) but neither.
    const text = formatPaperLength(0.953, 'in')
    expect(text).toMatch(DECIMAL_INCHES)
    expect(text).not.toMatch(/\//)
    expect(parseFloat(text) * MM_PER_INCH).toBeCloseTo(0.953, 1)
    expect(formatPaperLength(0.25, 'in')).toMatch(DECIMAL_INCHES)
    // Just beyond the fraction tolerance, a fraction is no longer claimed.
    expect(formatPaperLength(inch(1 / 8) + 0.01, 'in')).toMatch(DECIMAL_INCHES)
  })

  it('writes zero and negative lengths', () => {
    expect(formatPaperLength(0, 'in')).toBe('0″')
    expect(formatPaperLength(-0, 'mm')).toBe('0 mm')
    expect(formatPaperLength(-0.0001, 'in')).toBe('0″')
    expect(formatPaperLength(-inch(1 / 8), 'in')).toBe('-1/8″')
    expect(formatPaperLength(-0.953, 'in')).toMatch(/^-\d*\.\d+″$/)
  })

  it('follows the design writing of inches', () => {
    expect(formatPaperLength(inch(3 / 32), 'in', { notation: 'words' })).toBe('3/32 in')
    expect(formatPaperLength(0.953, 'in', { notation: 'words' })).toMatch(/^\d*\.\d+ in$/)
  })

  it('shows mm and pt to three decimals without trailing zeros', () => {
    expect(formatPaperLength(2.5, 'mm')).toBe('2.5 mm')
    expect(formatPaperLength(1, 'mm')).toBe('1 mm')
    expect(formatPaperLength(inch(3 / 32), 'mm')).toBe('2.381 mm')
    expect(formatPaperLength(10 * MM_PER_POINT, 'pt')).toBe('10 pt')
    expect(formatPaperLength(10.5 * MM_PER_POINT, 'pt')).toBe('10.5 pt')
  })
})

describe('parsePaperLength', () => {
  const mm = (text: string, units: 'mm' | 'in' | 'pt') => {
    const result = parsePaperLength(text, units)
    if (!result.ok) throw new Error(`${text}: ${result.error}`)
    return result.millimeters
  }

  it('reads a bare number in the paper unit, never in feet', () => {
    expect(mm('6', 'in')).toBeCloseTo(inch(6), 9)
    expect(mm('2.5', 'mm')).toBeCloseTo(2.5, 9)
    expect(mm('10', 'pt')).toBeCloseTo(10 * MM_PER_POINT, 9)
  })

  it('reads fractions of an inch', () => {
    expect(mm('3/32', 'in')).toBeCloseTo(inch(3 / 32), 9)
    expect(mm('1 1/2', 'in')).toBeCloseTo(inch(1.5), 9)
    expect(mm('1/8"', 'mm')).toBeCloseTo(3.175, 9)
    expect(mm('1/8″', 'mm')).toBeCloseTo(3.175, 9)
  })

  it('lets an explicit unit win over the paper unit', () => {
    expect(mm('2.5mm', 'in')).toBeCloseTo(2.5, 9)
    expect(mm('2.5 mm', 'pt')).toBeCloseTo(2.5, 9)
    expect(mm('3/32 in', 'mm')).toBeCloseTo(inch(3 / 32), 9)
    expect(mm('0.094"', 'mm')).toBeCloseTo(inch(0.094), 9)
  })

  it('reads points in any unit', () => {
    expect(mm('10 pt', 'mm')).toBeCloseTo(10 * MM_PER_POINT, 9)
    expect(mm('12pts', 'in')).toBeCloseTo(12 * MM_PER_POINT, 9)
    expect(mm('-2 pt', 'mm')).toBeCloseTo(-2 * MM_PER_POINT, 9)
  })

  it('rejects malformed text', () => {
    for (const text of ['', 'abc', '1/8 x', '2.5 mmm', 'pt', '1..2'])
      for (const units of ['mm', 'in', 'pt'] as const)
        expect(parsePaperLength(text, units).ok, `${text} (${units})`).toBe(false)
  })

  it('reads back what the formatter writes, within half its last shown place', () => {
    // Three decimals: 0.0005 of the unit (an inch's is 0.0127 mm).
    const halfPlace = { mm: 0.0005, in: 0.0005 * MM_PER_INCH, pt: 0.0005 * MM_PER_POINT }
    for (const value of [inch(3 / 32), inch(1.5), 2.5, 0.35, 0.953])
      for (const units of ['mm', 'in', 'pt'] as const)
        expect(Math.abs(mm(formatPaperLength(value, units), units) - value)).toBeLessThanOrEqual(
          halfPlace[units] + 1e-9,
        )
  })
})

describe('paper format and pen labels', () => {
  it('follows the design unit family and its inch writing', () => {
    expect(paperFormatOf({ displayUnits: 'feet', imperialNotation: 'words' })).toEqual({
      units: 'in',
      notation: 'words',
    })
    expect(paperFormatOf({ displayUnits: 'imperial' }).units).toBe('in')
    expect(paperFormatOf({ displayUnits: 'meters', imperialNotation: 'words' })).toEqual({
      units: 'mm',
    })
  })

  it('names a listed pen first and shows its width in the paper format', () => {
    const pen = PEN_TABLE[0]
    expect(penLabel(pen.mm).startsWith(`${pen.name} · `)).toBe(true)
    expect(penLabel(pen.mm)).toMatch(/ mm$/)
    expect(penLabel(pen.mm, { units: 'in' })).toMatch(/^.+ · -?[\d./ ]+″$/)
    expect(penLabel(pen.mm, { units: 'in', notation: 'words' })).toMatch(/ in$/)
  })

  it('shows only the width of a pen outside the table', () => {
    const width = 0.3
    expect(PEN_TABLE.some((pen) => Math.abs(pen.mm - width) < 1e-9)).toBe(false)
    expect(penLabel(width)).toBe(formatPaperLength(width, 'mm'))
    expect(penLabel(width, { units: 'in' })).toBe(formatPaperLength(width, 'in'))
  })
})
