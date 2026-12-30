import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  appOfDocument,
  carrySplitPanels,
  SPLIT_TILE_MIN_WIDTH,
  setShellSplitRatio,
  shellSplitRatio,
  splitRatioAt,
  setShellSplit,
  shellSplit,
  shownSplit,
  splitBeside,
  subscribeShellSplit,
} from './shell-split'

const design = { kind: 'design' as const, id: 'd' }
const pdf = { kind: 'pdf' as const, id: 'p' }
const board = { kind: 'board' as const, id: 'b' }

describe('shell split', () => {
  afterEach(() => setShellSplit(null))

  it('maps documents to their apps', () => {
    expect(appOfDocument('design')).toBe('design')
    expect(appOfDocument('estimate')).toBe('estimator')
    expect(appOfDocument('pdf')).toBe('pdf')
    expect(appOfDocument('board')).toBe('pdf')
  })

  it('splits only across apps, the focused document on the left', () => {
    expect(splitBeside(design, pdf)).toEqual({ left: design, right: pdf })
    expect(splitBeside(pdf, board)).toBeNull()
  })

  it('shows the split while the route shows one of its documents', () => {
    const split = splitBeside(design, pdf)
    expect(shownSplit(split, 'p')).toMatchObject({ focused: 'right', other: design })
    expect(shownSplit(split, 'd')).toMatchObject({ focused: 'left', other: pdf })
    expect(shownSplit(split, 'x')).toBeNull()
    expect(shownSplit(null, 'd')).toBeNull()
  })

  it('keeps one split per tab and tells listeners', () => {
    const listener = vi.fn()
    const stop = subscribeShellSplit(listener)
    const split = splitBeside(design, pdf)
    setShellSplit(split)
    setShellSplit(split)
    expect(shellSplit()).toBe(split)
    expect(listener).toHaveBeenCalledTimes(1)
    stop()
  })
})

describe('split tile sizes', () => {
  afterEach(() => setShellSplitRatio(0.5))

  it('keeps each tile at least its minimum width', () => {
    expect(splitRatioAt(500, 1000)).toBe(0.5)
    expect(splitRatioAt(10, 1000)).toBe(SPLIT_TILE_MIN_WIDTH / 1000)
    expect(splitRatioAt(990, 1000)).toBe((1000 - SPLIT_TILE_MIN_WIDTH) / 1000)
    // Narrower than two tiles: half each.
    expect(splitRatioAt(50, 300)).toBe(0.5)
    expect(splitRatioAt(50, 0)).toBe(0.5)
  })

  it('tells the split’s listeners when the ratio changes', () => {
    const listener = vi.fn()
    const stop = subscribeShellSplit(listener)
    setShellSplitRatio(0.3)
    setShellSplitRatio(0.3)
    stop()
    expect(shellSplitRatio()).toBe(0.3)
    expect(listener).toHaveBeenCalledTimes(1)
  })
})

describe('carrySplitPanels', () => {
  const panels = (
    leftOpen: boolean,
    rightOpen: boolean,
    leftWidth: number,
    rightWidth: number,
  ) => ({
    leftOpen,
    rightOpen,
    leftWidth,
    rightWidth,
    setLeftOpen: vi.fn(),
    setRightOpen: vi.fn(),
    setLeftWidth: vi.fn(),
    setRightWidth: vi.fn(),
  })

  it('gives the focused app the other app’s panels', () => {
    const to = panels(true, false, 260, 320)
    carrySplitPanels(panels(true, true, 300, 280), to)
    expect(to.setLeftOpen).not.toHaveBeenCalled()
    expect(to.setRightOpen).toHaveBeenCalledWith(true)
    expect(to.setLeftWidth).toHaveBeenCalledWith(300)
    expect(to.setRightWidth).toHaveBeenCalledWith(280)
  })

  it('carries no width for a closed panel and needs no setter', () => {
    const to = panels(true, true, 260, 320)
    carrySplitPanels(panels(false, false, 300, 280), to)
    expect(to.setLeftOpen).toHaveBeenCalledWith(false)
    expect(to.setRightOpen).toHaveBeenCalledWith(false)
    expect(to.setLeftWidth).not.toHaveBeenCalled()
    expect(to.setRightWidth).not.toHaveBeenCalled()
    expect(() =>
      carrySplitPanels(panels(true, true, 1, 1), { leftOpen: false, rightOpen: false }),
    ).not.toThrow()
  })
})
