import { describe, expect, it } from 'vitest'
import { barsKg, kgPerMetre, parseBarSize, parseRebar } from './rebar'

/* Rebar notation: sizes, counts, lengths, spacings and faces as schedules write them. */

describe('bar sizes', () => {
  it('parses US, CSA and metric bar designations', () => {
    const cases: readonly [string, string, number, number][] = [
      ['#5', 'us', 15.9, 1.552],
      ['# 11', 'us', 35.8, 7.907],
      ['15M', 'csa', 16, 1.57],
      ['16M', 'metric', 16, 1.578],
      ['T16', 'metric', 16, 1.578],
      ['H20', 'metric', 20, 2.466],
      ['Ø12', 'metric', 12, 0.888],
      ['5/8"', 'us', 15.9, 1.552],
    ]
    for (const [text, system, diameterMm, kgPerM] of cases) {
      expect(parseBarSize(text), text).toMatchObject({ system, diameterMm, kgPerM })
    }
  })

  it('names no bar for marks and sizes that are not bars', () => {
    for (const text of ['#2', '#13', '17M', 'B1', 'T15', '3/16"'])
      expect(parseBarSize(text)).toBeNull()
    expect(kgPerMetre(16)).toBe(1.578)
  })
})

describe('callouts', () => {
  it('reads counts, sizes, lengths, spacings and faces', () => {
    expect(parseRebar('(4) #6')).toMatchObject([{ count: 4, size: { label: '#6' } }])
    expect(parseRebar('#5 @ 12" O.C. E.W.')).toMatchObject([
      { size: { label: '#5' }, spacingMm: 304.8, faces: ['EW'] },
    ])
    expect(parseRebar('#4x9\'-4" @ 18"')).toMatchObject([
      { size: { label: '#4' }, lengthMm: 2844.8, spacingMm: 457.2 },
    ])
    expect(parseRebar('16M @ 300 T&B')).toMatchObject([
      { size: { label: '16M' }, spacingMm: 300, faces: ['T&B'] },
    ])
    expect(parseRebar('T16-200')).toMatchObject([{ size: { label: 'T16' }, spacingMm: 200 }])
    expect(parseRebar('4-#8 CONT. TOP')).toMatchObject([
      { count: 4, size: { label: '#8' }, faces: ['TOP', 'CONT'] },
    ])
  })

  it('reads several callouts in one cell, and none in a cell of no bars', () => {
    expect(parseRebar('(5) #7 + (2) #6 [2C]').map((bar) => [bar.count, bar.size.label])).toEqual([
      [5, '#7'],
      [2, '#6'],
    ])
    expect(parseRebar('HOOK AT END')).toEqual([])
    expect(parseRebar('B1')).toEqual([])
  })

  it('weighs bars: size, length and count', () => {
    const size = parseBarSize('#5')!
    expect(barsKg(size, 3048, 10)).toBeCloseTo(47.3, 1)
  })
})
