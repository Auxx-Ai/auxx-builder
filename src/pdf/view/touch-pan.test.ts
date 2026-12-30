import { describe, expect, it } from 'vitest'
import { touchVelocity } from '../interaction/page-interactions'
import { glideStep, NO_PULL, PAGE_PULL_PX, pageTurnOf, pulled } from './touch-pan'

describe('one finger on the page', () => {
  it('glides from the speed of the last moves only', () => {
    const trail = [
      { x: 0, y: 0, at: 0 },
      { x: 0, y: 300, at: 100 },
      { x: 0, y: 310, at: 160 },
      { x: 0, y: 330, at: 200 },
    ]
    expect(touchVelocity(trail, 200)).toEqual({ x: 0, y: 0.5 })
    // The finger rested before it was lifted.
    expect(touchVelocity(trail, 400)).toEqual({ x: 0, y: 0 })
  })

  it('covers the same way whatever the frame rate, and slows down', () => {
    const run = (frames: number) => {
      let v = { x: 2, y: 0 }
      let way = 0
      for (let i = 0; i < frames; i++) {
        const next = glideStep(v, 320 / frames)
        way += next.by.x
        v = next.v
      }
      return { way, v: v.x }
    }
    expect(run(40).way).toBeCloseTo(run(20).way, 6)
    expect(run(40).v).toBeLessThan(2)
  })

  it('turns the page once it is pulled far enough past its edge', () => {
    const far = PAGE_PULL_PX + 1
    // Steps as [dx, dy, what of dx and dy the page did not follow].
    const turn = (...steps: [number, number, number, number][]) =>
      pageTurnOf(
        steps.reduce((p, [x, y, lx, ly]) => pulled(p, { x, y }, { x: lx, y: ly }), NO_PULL),
      )
    expect(turn([-far, 10, -far, 10])).toBe(1)
    expect(turn([0, 300, 0, 0], [0, far, 0, far])).toBe(-1)
    expect(turn([10, -10, 10, -10])).toBeNull()
    // Drift across a page as wide as the pane, also when the scroll ends where it began.
    expect(turn([-far, -300, -far, 0])).toBeNull()
    expect(turn([-far, -300, -far, 0], [0, 300, 0, 0])).toBeNull()
    // Past the end and back, whether the page follows back or fits the pane.
    expect(turn([0, -far, 0, -far], [0, far, 0, 0])).toBeNull()
    expect(turn([0, -far, 0, -far], [0, far, 0, far])).toBeNull()
    expect(turn([0, -far, 0, -far], [0, 2 * far, 0, 2 * far])).toBe(-1)
  })
})
