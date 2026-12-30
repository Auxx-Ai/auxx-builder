import { describe, expect, it } from 'vitest'
import type { PdfMeasureCountGeometry } from '../model/measurement'
import { compareMarks, countMarkLines } from './mark-breakdown'
import type { TakeoffObjectQuantities } from './quantities'

const count = (id: string, geometry: PdfMeasureCountGeometry, value = geometry.points.length) =>
  ({
    markup: { id, kind: 'measure-count', geometry },
    values: { 1: value },
    format: null,
    uncalibrated: false,
    wastePercent: 0,
  }) as unknown as TakeoffObjectQuantities

const points = (n: number) => Array.from({ length: n }, (_, i) => ({ x: i, y: 0 }))

describe('counts by mark (P10)', () => {
  it('orders marks naturally, no mark last', () => {
    expect(['D10', '', 'd2', 'D1'].sort(compareMarks)).toEqual(['D1', 'd2', 'D10', ''])
  })

  it('shares each count out by its points marks, multiplied counts included', () => {
    const lines = countMarkLines([
      count('a', { points: points(3), marks: ['D1', 'D2', 'D1'] }),
      // Multiplied by a zone (Floors x3): 2 points count 6.
      count('b', { points: points(2), marks: ['D1', ''] }, 6),
      count('c', { points: points(1) }),
    ])
    expect(lines).toEqual([
      { mark: 'D1', count: 5, markupIds: ['a', 'b'] },
      { mark: 'D2', count: 1, markupIds: ['a'] },
      { mark: '', count: 4, markupIds: ['b', 'c'] },
    ])
  })

  it('is empty without marks', () => {
    expect(countMarkLines([count('a', { points: points(2) })])).toEqual([])
    expect(countMarkLines([])).toEqual([])
  })
})
