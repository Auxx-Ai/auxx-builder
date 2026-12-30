import { describe, expect, it } from 'vitest'
import { reducedPrintMessage, reducedPrintOf } from './reduced-print'

const inches = (w: number, h: number) => ({ widthMm: w * 25.4, heightMm: h * 25.4 })

describe('reduced print (S4)', () => {
  it('sees a D sheet printed on Tabloid at half size, either way round', () => {
    const reduced = reducedPrintOf(inches(17, 11))
    expect(reduced?.sheet.id).toBe('ansi-d')
    expect(reduced?.percent).toBe(50)
    expect(reducedPrintMessage(reduced!)).toMatch(/\b50 %/)
  })

  it('sees an ARCH D sheet at half its size', () => {
    expect(reducedPrintOf(inches(12, 18))).toMatchObject({ percent: 50 })
    expect(reducedPrintOf(inches(18, 12))?.sheet.id).toBe('arch-d')
  })

  it('sees ISO reductions', () => {
    expect(reducedPrintOf({ widthMm: 420, heightMm: 297 })).toMatchObject({ percent: 71 })
  })

  it('does not warn for office sheets, though Letter is ANSI C and A4 is A2 at half size', () => {
    expect(reducedPrintOf(inches(8.5, 11))).toBeNull()
    expect(reducedPrintOf(inches(11, 8.5))).toBeNull()
    expect(reducedPrintOf(inches(8.5, 14))).toBeNull()
    expect(reducedPrintOf({ widthMm: 210, heightMm: 297 })).toBeNull()
  })

  it('does not warn for ARCH C, though it is ARCH E at half size', () => {
    expect(reducedPrintOf(inches(24, 18))).toBeNull()
    expect(reducedPrintOf(inches(18, 24))).toBeNull()
  })

  it('does not warn for a full-size sheet or a page of no standard shape', () => {
    expect(reducedPrintOf(inches(36, 24))).toBeNull()
    expect(reducedPrintOf(inches(42, 30))).toBeNull()
    expect(reducedPrintOf({ widthMm: 1189, heightMm: 841 })).toBeNull()
    expect(reducedPrintOf({ widthMm: 100, heightMm: 100 })).toBeNull()
    expect(reducedPrintOf({ widthMm: 0, heightMm: 0 })).toBeNull()
  })
})
