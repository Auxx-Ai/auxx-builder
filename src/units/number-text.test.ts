import { describe, expect, it } from 'vitest'
import {
  IMPORT_NUMBER,
  PLAIN_DECIMAL,
  parseNumberText,
  SPREADSHEET_NUMBER,
  splitNumberText,
} from './number-text'

describe('the one number parser', () => {
  it('reads what spreadsheets write', () => {
    expect(parseNumberText('1,234.5')).toBe(1234.5)
    expect(parseNumberText(' $12 ')).toBe(12)
    expect(parseNumberText('€12')).toBe(12)
    expect(parseNumberText('-$3.50')).toBe(-3.5)
    expect(parseNumberText('($1,000.00)')).toBe(-1000)
    expect(parseNumberText('1e3')).toBe(1000)
    expect(parseNumberText('.5')).toBe(0.5)
    expect(parseNumberText('12 apples')).toBeNull()
    expect(parseNumberText('1,23')).toBeNull()
    expect(parseNumberText('')).toBeNull()
  })

  it('splits a number from the unit mark after it', () => {
    expect(splitNumberText('1,200 SF', SPREADSHEET_NUMBER)).toEqual({ value: 1200, rest: 'SF' })
    expect(splitNumberText('120sf', SPREADSHEET_NUMBER)).toEqual({ value: 120, rest: 'sf' })
    expect(splitNumberText('12 EA', SPREADSHEET_NUMBER)).toEqual({ value: 12, rest: 'EA' })
    expect(splitNumberText('sf', SPREADSHEET_NUMBER)).toBeNull()
  })

  it('keeps the plain grammar of measurement fields: no signs, commas or exponents', () => {
    expect(splitNumberText('+576 ft2', PLAIN_DECIMAL)).toEqual({ value: 576, rest: 'ft2' })
    expect(splitNumberText('-5', PLAIN_DECIMAL)).toBeNull()
    expect(splitNumberText('1,200', PLAIN_DECIMAL)).toBeNull()
    expect(parseNumberText('1e3', PLAIN_DECIMAL)).toBeNull()
    expect(parseNumberText('$5', PLAIN_DECIMAL)).toBeNull()
  })

  it('reads a trailing minus in the import grammar only', () => {
    expect(parseNumberText('12.5-', IMPORT_NUMBER)).toBe(-12.5)
    expect(parseNumberText('$1,200.00-', IMPORT_NUMBER)).toBe(-1200)
    expect(parseNumberText('(12.00)', IMPORT_NUMBER)).toBe(-12)
    expect(parseNumberText('7', IMPORT_NUMBER)).toBe(7)
    expect(parseNumberText('12.5-', SPREADSHEET_NUMBER)).toBeNull()
    expect(parseNumberText('12 SF', IMPORT_NUMBER)).toBeNull()
  })
})
