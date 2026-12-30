import { describe, expect, it } from 'vitest'
import { clamp, clamp01, roundDecimals, roundToStep } from './numbers'

describe('numbers', () => {
  it('holds a value in a range', () => {
    expect(clamp(5, 0, 3)).toBe(3)
    expect(clamp(-1, 0, 3)).toBe(0)
    expect(clamp(2, 0, 3)).toBe(2)
    expect(clamp01(1.5)).toBe(1)
    expect(clamp01(-0.5)).toBe(0)
  })

  it('rounds to decimals and to a step', () => {
    expect(roundDecimals(1.23456, 2)).toBe(1.23)
    expect(roundDecimals(1.235, 0)).toBe(1)
    expect(roundToStep(17, 5)).toBe(15)
    expect(roundToStep(18, 5)).toBe(20)
    expect(roundToStep(0.3, 0.1)).toBe(0.3)
    expect(roundToStep(7, 0)).toBe(7)
  })
})
