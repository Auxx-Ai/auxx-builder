import { describe, expect, it } from 'vitest'
import { NUDGE } from '../../config/editor-policy'
import { arrowDirection, nextNudgeRun, nudgeStep, roundStep } from './selection-nudge'

describe('arrow-key nudge (OF-SEL)', () => {
  it('maps the arrows to screen directions', () => {
    expect(arrowDirection('ArrowRight')).toEqual({ x: 1, y: 0 })
    expect(arrowDirection('ArrowLeft')).toEqual({ x: -1, y: 0 })
    expect(arrowDirection('ArrowUp')).toEqual({ x: 0, y: 1 })
    expect(arrowDirection('ArrowDown')).toEqual({ x: 0, y: -1 })
    expect(arrowDirection('a')).toBeNull()
  })
  it('rounds a step to 1, 2 or 5 × 10ⁿ', () => {
    expect(roundStep(13)).toBe(10)
    expect(roundStep(17)).toBe(20)
    expect(roundStep(40)).toBe(50)
    expect(roundStep(80)).toBe(100)
    expect(roundStep(0.3)).toBeCloseTo(0.2)
    expect(roundStep(0)).toBe(0)
    expect(roundStep(Number.NaN)).toBe(0)
  })
  it('is screen based, Shift a larger step', () => {
    const small = nudgeStep(5, false)
    expect(small).toBe(roundStep(5 * NUDGE.stepPx))
    expect(nudgeStep(5, true)).toBe(small * NUDGE.largeFactor)
    // Zoomed in, the step shrinks with the pixels.
    expect(nudgeStep(0.5, false)).toBeLessThan(small)
  })
  it('keeps one run for quick presses on the same selection', () => {
    let tags = 0
    const tag = () => `t${++tags}`
    const first = nextNudgeRun(null, ['a', 'b'], 0, tag)
    const second = nextNudgeRun(first, ['a', 'b'], NUDGE.runGapMs - 1, tag)
    expect(second.tag).toBe(first.tag)
    const paused = nextNudgeRun(second, ['a', 'b'], second.at + NUDGE.runGapMs + 1, tag)
    expect(paused.tag).not.toBe(first.tag)
    const other = nextNudgeRun(paused, ['a'], paused.at + 1, tag)
    expect(other.tag).not.toBe(paused.tag)
  })
})
