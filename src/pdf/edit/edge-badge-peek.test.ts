/** The hover peek's linger (Hover peek). */
import { describe, expect, it } from 'vitest'
import {
  type EdgeBadgePeek,
  type EdgeBadgePeekEvent,
  edgeBadgePeekLingers,
  NO_EDGE_BADGE_PEEK,
  stepEdgeBadgePeek,
} from './edge-badge-peek'

const run = (...events: EdgeBadgePeekEvent[]): EdgeBadgePeek =>
  events.reduce(stepEdgeBadgePeek, NO_EDGE_BADGE_PEEK)
const hover = (edge: string | null): EdgeBadgePeekEvent => ({ type: 'hover', edge })

describe('stepEdgeBadgePeek', () => {
  it('shows the hovered edge, with no linger while hovered', () => {
    const peek = run(hover('0.1'))
    expect(peek.edge).toBe('0.1')
    expect(edgeBadgePeekLingers(peek)).toBe(false)
  })

  it('lingers when the hover ends, then goes', () => {
    const left = run(hover('0.1'), hover(null))
    expect(left.edge).toBe('0.1')
    expect(edgeBadgePeekLingers(left)).toBe(true)
    expect(stepEdgeBadgePeek(left, { type: 'expire' })).toBe(NO_EDGE_BADGE_PEEK)
  })

  it('stays while the pointer is on it, and lingers again when it leaves', () => {
    const on = run(hover('0.1'), hover(null), { type: 'enter' })
    expect(edgeBadgePeekLingers(on)).toBe(false)
    expect(stepEdgeBadgePeek(on, { type: 'expire' })).toBe(on)
    const off = stepEdgeBadgePeek(on, { type: 'leave' })
    expect(off.edge).toBe('0.1')
    expect(edgeBadgePeekLingers(off)).toBe(true)
  })

  it('a timer that fires after the hover came back changes nothing', () => {
    const back = run(hover('0.1'), hover(null), hover('0.1'))
    expect(stepEdgeBadgePeek(back, { type: 'expire' })).toBe(back)
  })

  it('moves to another hovered edge at once', () => {
    const moved = run(hover('0.1'), hover(null), hover('1.2'))
    expect(moved).toEqual({ edge: '1.2', hovered: true, onPeek: false })
  })

  it('a hover that ends again leaves the linger running', () => {
    const peek = run(hover('0.1'), hover(null), hover(null))
    expect(edgeBadgePeekLingers(peek)).toBe(true)
  })

  it('hiding drops a peek nothing reports any more, and one with no leave to come', () => {
    expect(run(hover('0.1'), hover(null), { type: 'hide' })).toBe(NO_EDGE_BADGE_PEEK)
    const on = run(hover('0.1'), hover(null), { type: 'enter' })
    expect(stepEdgeBadgePeek(on, { type: 'hide' })).toBe(NO_EDGE_BADGE_PEEK)
  })

  it('hiding keeps a hover the canvas still reports, so it returns at rest', () => {
    const hidden = run(hover('0.1'), { type: 'hide' })
    expect(hidden).toEqual({ edge: '0.1', hovered: true, onPeek: false })
  })

  it('takes no pointer onto a peek that is not there', () => {
    expect(run({ type: 'enter' })).toBe(NO_EDGE_BADGE_PEEK)
    expect(run({ type: 'leave' })).toBe(NO_EDGE_BADGE_PEEK)
  })
})
