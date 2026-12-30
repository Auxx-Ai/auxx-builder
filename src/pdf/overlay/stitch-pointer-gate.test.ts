import { describe, expect, it } from 'vitest'
import {
  type StitchGateState,
  stitchGiveAgain,
  stitchHoverPasses,
  stitchPressAction,
} from './stitch-pointer-gate'

/** A tool armed (or Select) with nothing placed. */
const idle: StitchGateState = { panMode: false, spacePan: false, hold: false, spanning: false }
/** Mid-draw or in a modify session (every tool spans). */
const midDraw: StitchGateState = { ...idle, hold: true, spanning: true }

describe('stitchPressAction', () => {
  it('hands a press on a neighbour over while nothing is placed, so a first click lands there', () => {
    expect(stitchPressAction('neighbour', 0, idle)).toBe('hand-over')
    // A right press hands over too: its menu waits for the sheet.
    expect(stitchPressAction('neighbour', 2, idle)).toBe('hand-over')
  })

  it('passes presses on any cell mid-draw, and nothing hands over', () => {
    expect(stitchPressAction('neighbour', 0, midDraw)).toBe('pass')
    expect(stitchPressAction('active', 0, midDraw)).toBe('pass')
    // A gap still takes nothing.
    expect(stitchPressAction('none', 0, midDraw)).toBe('block')
  })

  it('blocks a press on a neighbour while the sheet is held without spanning', () => {
    expect(stitchPressAction('neighbour', 0, { ...idle, hold: true })).toBe('block')
  })

  it('lets what pans pass anywhere, and the Pan tool click on a neighbour decides at its release', () => {
    expect(stitchPressAction('none', 1, idle)).toBe('pass')
    expect(stitchPressAction('neighbour', 1, idle)).toBe('pass')
    expect(stitchPressAction('neighbour', 0, { ...idle, spacePan: true })).toBe('pass')
    expect(stitchPressAction('none', 0, { ...idle, panMode: true })).toBe('pass')
    expect(stitchPressAction('neighbour', 0, { ...idle, panMode: true })).toBe('pan-click')
    expect(stitchPressAction('neighbour', 2, { ...idle, panMode: true })).toBe('hand-over')
  })

  it('passes on the active cell and blocks a gap while idle', () => {
    expect(stitchPressAction('active', 0, idle)).toBe('pass')
    expect(stitchPressAction('none', 0, idle)).toBe('block')
    expect(stitchPressAction('none', 2, idle)).toBe('block')
  })
})

describe('stitchHoverPasses', () => {
  it('reaches a neighbour only mid-draw; a gap never', () => {
    expect(stitchHoverPasses('active', idle)).toBe(true)
    expect(stitchHoverPasses('neighbour', idle)).toBe(false)
    expect(stitchHoverPasses('neighbour', midDraw)).toBe(true)
    expect(stitchHoverPasses('none', midDraw)).toBe(false)
  })
})

describe('stitchGiveAgain', () => {
  it('waits for the running tool to read the new sheet before giving the press', () => {
    expect(stitchGiveAgain('active', false)).toBe('wait')
    expect(stitchGiveAgain('active', true)).toBe('give')
  })

  it('asks again while the press is still on a neighbour, and drops it on a gap', () => {
    expect(stitchGiveAgain('neighbour', true)).toBe('ask-again')
    expect(stitchGiveAgain('none', true)).toBe('drop')
    expect(stitchGiveAgain('none', false)).toBe('drop')
  })
})
