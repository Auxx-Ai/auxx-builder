import { describe, expect, it } from 'vitest'
import { EDGE_CHIP_BOTTOM_PX, edgeChipBottom } from './edge-ignore-chip-place'

describe('edgeChipBottom (pdf-region-symbols.md, SYM-4)', () => {
  it('keeps its place with no floating toolbar over the pane', () => {
    expect(edgeChipBottom(700, null)).toBe(EDGE_CHIP_BOTTOM_PX)
    expect(edgeChipBottom(700, 700)).toBe(EDGE_CHIP_BOTTOM_PX)
  })

  it('rises above a toolbar that reaches higher than its place, so Undo is never under it', () => {
    // Two rows of toolbar, 92 px from the pane's bottom.
    expect(edgeChipBottom(700, 608)).toBe(100)
  })

  it('stays put above a toolbar lower than its place', () => {
    expect(edgeChipBottom(700, 680)).toBe(EDGE_CHIP_BOTTOM_PX)
  })
})
