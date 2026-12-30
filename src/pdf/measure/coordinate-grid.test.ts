import { describe, expect, it } from 'vitest'
import { inspectDrawnLengthMm, inspectLengthText } from '../tools/inspect/inspect-units'
import { formatMeasureLength } from './format'
import {
  detectCoordinateGridMm,
  gridInchDenominator,
  gridMetricIncrementMm,
  gridRoundedFormat,
} from './coordinate-grid'
import { defaultMeasureFormat } from '../model/factory'

const GRID_600 = 25.4 / 600
const GRID_1200 = 25.4 / 1200
const inches = (n: number) => n * 25.4
const imperial = defaultMeasureFormat('imperial')

/** `count` coordinates at pseudo-random whole steps of `stepMm`, plus `offset`. */
const onGrid = (stepMm: number, count: number, offset = 0) =>
  Float64Array.from({ length: count }, (_, i) => ((i * 7919) % 20011) * stepMm + offset)

describe('detectCoordinateGridMm', () => {
  it('finds the print grid, whatever its offset', () => {
    expect(detectCoordinateGridMm(onGrid(GRID_600, 4000))).toBeCloseTo(GRID_600, 9)
    expect(detectCoordinateGridMm(onGrid(GRID_1200, 4000, GRID_1200 / 2))).toBeCloseTo(GRID_1200, 9)
  })

  it('keeps the grid with a share of positions off it (nested drawings)', () => {
    const coords = onGrid(GRID_600, 4000)
    for (let i = 0; i < coords.length; i += 3) coords[i] += 0.0137 * (i % 11)
    expect(detectCoordinateGridMm(coords)).toBeCloseTo(GRID_600, 9)
  })

  it('finds none on free coordinates or too few of them', () => {
    const free = Float64Array.from(
      { length: 4000 },
      (_, i) => Math.abs(Math.sin(i * 12.9898)) * 800,
    )
    expect(detectCoordinateGridMm(free)).toBeNull()
    expect(detectCoordinateGridMm(onGrid(GRID_600, 40))).toBeNull()
  })
})

describe('the rounding a grid supports', () => {
  it('follows the grid and the scale', () => {
    expect(gridInchDenominator(GRID_600, 48)).toBe(8)
    expect(gridInchDenominator(GRID_600, 96)).toBe(4)
    expect(gridInchDenominator(GRID_600, 192)).toBe(2)
    expect(gridInchDenominator(GRID_1200, 96)).toBe(8)
    expect(gridInchDenominator(GRID_1200, 48)).toBe(16)
    expect(gridMetricIncrementMm(GRID_600, 100)).toBe(10)
    expect(gridMetricIncrementMm(GRID_1200, 20)).toBe(1)
  })

  it('reads the stored sizes of an 18″ × 30″ column as drawn', () => {
    const format = gridRoundedFormat(imperial, GRID_600, 96)
    for (const stored of [17.92, 18.08])
      expect(formatMeasureLength(inches(stored), format)).toBe('1′-6″')
    for (const stored of [29.92, 30.08])
      expect(formatMeasureLength(inches(stored), format)).toBe('2′-6″')
  })

  it('leaves a finer choice, a coarser one, decimal units and no grid alone', () => {
    const fine = { ...imperial, length: { ...imperial.length, imperialDenominator: 64 } }
    expect(gridRoundedFormat(fine, GRID_600, 96)).toBe(fine)
    const coarse = { ...imperial, length: { ...imperial.length, imperialDenominator: 2 } }
    expect(gridRoundedFormat(coarse, GRID_600, 96)).toBe(coarse)
    const decimal = { ...imperial, length: { units: 'decimal-inches' as const, decimalPlaces: 3 } }
    expect(gridRoundedFormat(decimal, GRID_600, 96)).toBe(decimal)
    expect(gridRoundedFormat(imperial, null, 96)).toBe(imperial)
  })
})

describe('Inspect drawn sizes', () => {
  it('writes the card’s sizes at the grid’s rounding', () => {
    const shown = (stored: number) =>
      inspectLengthText(inspectDrawnLengthMm(inches(stored), GRID_600, 96, 'in'), 'in')
    expect(shown(17.92)).toBe('18″')
    expect(shown(30.08)).toBe('30″')
    expect(shown(13.44)).toBe('13 1/2″')
  })
})
