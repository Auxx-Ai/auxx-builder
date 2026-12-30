import { describe, expect, it } from 'vitest'
import {
  keptWhileEditing,
  nextHeight,
  openingHeight,
  settledHeight,
  type SheetHeight,
} from './property-sheet-model'

const heights = { peek: 100, half: 380, full: 720 }

describe('property sheet heights', () => {
  it('settles at the nearest height, a flick carrying it one further', () => {
    const cases: [number, number, SheetHeight][] = [
      [360, 0, 'half'],
      [200, 0, 'peek'],
      [600, 0, 'full'],
      [380, 1.2, 'full'],
      [380, -1.2, 'peek'],
      [90, 0, 'peek'],
    ]
    for (const [px, velocity, height] of cases)
      expect(settledHeight(px, velocity, heights), `${px} at ${velocity}`).toBe(height)
  })

  it('cycles through every height by taps', () => {
    const seen = new Set<SheetHeight>()
    let height: SheetHeight = 'half'
    for (let i = 0; i < 3; i++) seen.add((height = nextHeight(height)))
    expect([...seen].sort()).toEqual(['full', 'half', 'peek'])
    expect(height).toBe('half')
  })

  it('never hides a field being edited, and opens in view unless the drawing was tapped', () => {
    expect(keptWhileEditing('peek', true)).toBe('half')
    expect(keptWhileEditing('peek', false)).toBe('peek')
    expect(openingHeight('peek', false)).toBe('half')
    expect(openingHeight('full', false)).toBe('full')
    expect(openingHeight('full', true)).toBe('peek')
  })
})
