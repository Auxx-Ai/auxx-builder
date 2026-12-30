import { describe, expect, it } from 'vitest'
import {
  entryPrefix,
  readRelativeDegrees,
  readRelativeLength,
  RELATIVE_LENGTH_FORMAT_ERROR,
} from './relative-entry'

const FT = 304.8
const IN = 25.4

describe('readRelativeLength', () => {
  it('reads plain, relative and = absolute entries against the shown value', () => {
    const shownLength = 12 * FT + 11 * IN
    const shownOffset = -(2 * FT + 0.125 * IN)
    const cases: [string, number, number, boolean][] = [
      ['11\' 11"', shownLength, 11 * FT + 11 * IN, false],
      ["-1'", shownLength, 11 * FT + 11 * IN, true],
      ['+6"', shownLength, 13 * FT + 5 * IN, true],
      ['− 6"', shownLength, 12 * FT + 5 * IN, true],
      ['-1\' 6"', shownLength, 11 * FT + 5 * IN, true],
      ["=1'", shownLength, FT, false],
      ["=-1'", shownOffset, -FT, false],
      ["=−1'", shownOffset, -FT, false],
      ['+6"', shownOffset, shownOffset + 6 * IN, true],
      ['+300mm', 1000, 1300, true],
    ]
    for (const [text, current, expected, relative] of cases) {
      const read = readRelativeLength(text, current, 'ft')
      expect(read.ok, text).toBe(true)
      if (!read.ok) continue
      expect(read.value, text).toBeCloseTo(expected, 6)
      expect(read.relative, text).toBe(relative)
    }
  })

  it('refuses doubled prefixes and unreadable text with the three forms', () => {
    for (const text of ['+-1', '--1', '=+1', '+=1', '+', "+1'x", 'abc']) {
      const read = readRelativeLength(text, 1000, 'mm')
      expect(read, text).toEqual({ ok: false, error: RELATIVE_LENGTH_FORMAT_ERROR })
    }
  })
})

describe('readRelativeDegrees', () => {
  it('adds a signed change to the shown angle and reads = as absolute', () => {
    expect(readRelativeDegrees('+15', 0)).toEqual({ ok: true, value: 15, relative: true })
    expect(readRelativeDegrees('-90°', 30)).toEqual({ ok: true, value: -60, relative: true })
    expect(readRelativeDegrees('=-45', 30)).toEqual({ ok: true, value: -45, relative: false })
  })
})

describe('entryPrefix', () => {
  it('names the prefix', () => {
    expect(entryPrefix(' +1')).toBe('relative')
    expect(entryPrefix('−1')).toBe('relative')
    expect(entryPrefix('=1')).toBe('absolute')
    expect(entryPrefix('1')).toBe('plain')
  })
})
