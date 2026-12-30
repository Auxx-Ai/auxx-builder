import { describe, expect, it } from 'vitest'
import { DrawnPage } from '../../../drawing/test-fixtures'
import { balconyPage, followOf } from './line-follow-fixtures'
import { advanceLineWalk, beginLineWalk, edgesNear, walkLine } from './line-follow'
import {
  closedAt,
  lineHelper,
  lineLookAhead,
  type LineLookAhead,
  lookAheadPast,
  lookAheadToStops,
  lookAheadUntilRoute,
  lookAheadWalkCount,
} from './line-look-ahead'
import type { LineRoute } from './line-route'

/** A route of one piece along `edge`, from `from` to `to`. */
const routeAlong = (
  edge: number,
  from: { x: number; y: number },
  to: { x: number; y: number },
): LineRoute => ({ anchor: from, pieces: [{ edge, from, to }], cursor: to, entry: null })

/** A staircase of `steps` treads and risers, every one its own line. */
function staircase(steps: number) {
  let page = new DrawnPage()
  for (let i = 0; i < steps; i++)
    page = page
      .segment(10 * i, 10 * i, 10 * i + 10, 10 * i)
      .segment(10 * i + 10, 10 * i, 10 * i + 10, 10 * i + 10)
  return followOf(page.linework())
}

describe('the look-ahead (pdf-detect-follow.md, DF-4)', () => {
  it('walks a line once per direction, wherever on it the route ends', () => {
    const page = followOf(new DrawnPage().segment(0, 0, 100, 0).segment(100, 0, 100, 50).linework())
    const edge = edgesNear(page, { x: 50, y: 0 }, 1)[0].edge
    const first = lineLookAhead(page, routeAlong(edge, { x: 10, y: 0 }, { x: 20, y: 0 }))
    expect(first?.points).toEqual([
      { x: 20, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 50 },
    ])
    expect(lookAheadWalkCount(page)).toBe(1)
    const later = lineLookAhead(page, routeAlong(edge, { x: 10, y: 0 }, { x: 70, y: 0 }))
    expect(later?.key).toBe(first?.key)
    expect(later?.points[0]).toEqual({ x: 70, y: 0 })
    expect(later?.points.slice(1)).toEqual(first?.points.slice(1))
    expect(lookAheadWalkCount(page)).toBe(1)
    // The other way is another walk: a dead end at the line's start.
    const back = lineLookAhead(page, routeAlong(edge, { x: 70, y: 0 }, { x: 60, y: 0 }))
    expect(back?.points).toEqual([
      { x: 60, y: 0 },
      { x: 0, y: 0 },
    ])
    expect(lookAheadWalkCount(page)).toBe(2)
  })

  it('shows none at a dead end or on a piece of no length', () => {
    const page = followOf(new DrawnPage().segment(0, 0, 100, 0).linework())
    const edge = edgesNear(page, { x: 50, y: 0 }, 1)[0].edge
    expect(lineLookAhead(page, routeAlong(edge, { x: 10, y: 0 }, { x: 100, y: 0 }))).toBeNull()
    expect(lineLookAhead(page, routeAlong(edge, { x: 10, y: 0 }, { x: 10, y: 0 }))).toBeNull()
  })

  it('takes a long walk in parts under its budget, and ends as the whole walk', () => {
    const page = staircase(20)
    const edge = edgesNear(page, { x: 5, y: 0 }, 0.5)[0].edge
    const route = routeAlong(edge, { x: 1, y: 0 }, { x: 2, y: 0 })
    const whole = walkLine(page, { edge, point: { x: 2, y: 0 }, direction: { x: 1, y: 0 } })
    expect(whole.edges.length).toBe(40)
    const parts: number[] = []
    let ahead = lineLookAhead(page, route, 8)
    while (ahead && !ahead.done) {
      parts.push(ahead.points.length)
      ahead = lineLookAhead(page, route, 8)
    }
    expect(parts.length).toBe(4)
    expect(parts).toEqual([...parts].sort((a, b) => a - b))
    expect(ahead?.points).toEqual(whole.points)
  })

  it('walks in parts as it does whole', () => {
    const page = staircase(6)
    const edge = edgesNear(page, { x: 5, y: 0 }, 0.5)[0].edge
    const start = { edge, point: { x: 2, y: 0 }, direction: { x: 1, y: 0 } }
    const walker = beginLineWalk(page, start)
    let done = advanceLineWalk(walker, 1)
    while (!done) done = advanceLineWalk(walker, 1)
    expect(done).toEqual(walkLine(page, start))
  })

  it('cuts a walk round a loop where it first meets the route, for a Linear', () => {
    const page = followOf(
      new DrawnPage()
        .line(
          [
            [0, 0],
            [100, 0],
            [100, 50],
            [0, 50],
          ],
          {},
          true,
        )
        .linework(),
    )
    const edge = edgesNear(page, { x: 35, y: 0 }, 1)[0].edge
    const route = routeAlong(edge, { x: 30, y: 0 }, { x: 40, y: 0 })
    const ahead = lineLookAhead(page, route)!
    // Round the loop the walk comes back to the route's end, over the swept part.
    expect(ahead.points.at(-1)).toEqual({ x: 40, y: 0 })
    expect(lookAheadUntilRoute(ahead, [route.anchor, { x: 40, y: 0 }])?.points).toEqual([
      { x: 40, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 50 },
      { x: 0, y: 50 },
      { x: 0, y: 0 },
      { x: 30, y: 0 },
    ])
    // A walk that never comes back is kept whole.
    const open = { ...ahead, points: ahead.points.slice(0, 4) }
    expect(lookAheadUntilRoute(open, [route.anchor, { x: 40, y: 0 }])).toEqual(open)
  })

  it('goes on past a fork the way the cursor points to, else the way shown last or the straightest (DF27)', () => {
    const page = followOf(
      new DrawnPage()
        .segment(0, 0, 100, 0, { widthMm: 0.35 })
        .segment(100, -50, 100, 50, { widthMm: 0.7 })
        .segment(100, 0, 150, 0, { widthMm: 0.7 })
        .linework(),
    )
    const edge = edgesNear(page, { x: 50, y: 0 }, 1)[0].edge
    const ahead = lineLookAhead(page, routeAlong(edge, { x: 10, y: 0 }, { x: 20, y: 0 }))!
    expect(ahead.points.at(-1)).toEqual({ x: 100, y: 0 })
    const way = (
      toward: { x: number; y: number } | null,
      keep?: { edge: number; direction: { x: number; y: number } },
    ) => {
      const past = lookAheadPast(page, ahead, { toward, nearMm: 1, keep })!
      return { end: past.points.at(-1), choice: past.choice }
    }
    expect(way({ x: 90, y: 40 }).end).toEqual({ x: 100, y: 50 })
    expect(way({ x: 90, y: -40 }).end).toEqual({ x: 100, y: -50 })
    expect(way({ x: 200, y: 5 }).end).toEqual({ x: 150, y: 0 })
    // Straight on is what ⌘/Ctrl-click would take too; a side way is the hand's choice.
    expect(way({ x: 200, y: 5 }).choice).toMatchObject({ ways: 3, forced: true })
    expect(way({ x: 90, y: 40 }).choice).toMatchObject({ ways: 3, forced: false })
    // On the point or behind it: the way shown last, else the straightest.
    const up = way({ x: 90, y: 40 }).choice!
    expect(way({ x: 100.5, y: 0 }, up).end).toEqual({ x: 100, y: 50 })
    expect(way({ x: 100.5, y: 0 }).end).toEqual({ x: 150, y: 0 })
    expect(way(null).end).toEqual({ x: 150, y: 0 })
  })

  it('one line a Tab: to the next corner, round it on the next, round a column side by side (DF29)', () => {
    const page = followOf(balconyPage().linework())
    const round = (points: readonly { x: number; y: number }[]) =>
      points.map(({ x, y }) => [+x.toFixed(2), +y.toFixed(2)])
    const edge = edgesNear(page, { x: 190, y: 390.5 }, 0.5)[0].edge
    const ahead = lineLookAhead(page, routeAlong(edge, { x: 185, y: 390.5 }, { x: 190, y: 390.5 }))!
    const toward = { x: 208, y: 385 }
    // The column's face, a fork: up toward the cursor, to the column's corner and no further.
    const face = lookAheadPast(page, ahead, { toward })!
    expect(round(face.points)).toEqual([
      [202.5, 390.5],
      [202.5, 387.6],
    ])
    // Round the corner: the one way on, as the walk itself would go (⌘/Ctrl-click goes on).
    const top = lookAheadPast(page, face, { toward })!
    expect(round(top.points)).toEqual([
      [202.5, 387.6],
      [215.2, 387.6],
    ])
    expect(top.choice).toMatchObject({ ways: 1, forced: true })
    // The corner where the step goes on: the cursor chooses; up the step it is the hand's way.
    const step = lookAheadPast(page, top, { toward: { x: 214, y: 380 } })!
    expect(round(step.points)).toEqual([
      [215.2, 387.6],
      [215.2, 382.3],
    ])
    expect(step.choice).toMatchObject({ ways: 2, forced: false })
    const down = lookAheadPast(page, top, { toward: { x: 216, y: 395 } })!
    expect(round(down.points)).toEqual([
      [215.2, 387.6],
      [215.2, 395.6],
    ])
    expect(down.choice?.forced).toBe(true)
    // Along the step: the tick crossing it (another line) does not end the line, the corner does.
    const along = lookAheadPast(page, step, { toward: { x: 240, y: 380 } })!
    expect(round(along.points)).toEqual([
      [215.2, 382.3],
      [259.2, 382.3],
    ])
  })

  it('one line goes on straight through a crossing and over a gap, and stops at a corner (DF29)', () => {
    const page = followOf(
      new DrawnPage()
        .segment(0, 0, 40, 0)
        .segment(42, 0, 100, 0)
        .segment(60, -20, 60, 20)
        .segment(100, 0, 100, 50)
        .linework(),
    )
    const edge = edgesNear(page, { x: 10, y: 0 }, 0.5)[0].edge
    const start = { edge, point: { x: 10, y: 0 }, direction: { x: 1, y: 0 } }
    const one = lineHelper(page, start)!
    expect(one.points).toEqual([
      { x: 10, y: 0 },
      { x: 100, y: 0 },
    ])
    expect(walkLine(page, start, { oneLine: true }).stop).toBe('corner')
    // From elsewhere on the line, the same walk, from there.
    const later = lineHelper(page, { ...start, point: { x: 30, y: 0 } })!
    expect(later.key).toBe(one.key)
    expect(later.points[0]).toEqual({ x: 30, y: 0 })
    // The whole walk turns the corner.
    expect(walkLine(page, start).points.at(-1)).toEqual({ x: 100, y: 50 })
  })
})

describe('stop points (pdf-detect-follow.md, DF34)', () => {
  const ahead = (points: { x: number; y: number }[]): LineLookAhead => ({
    key: 'k',
    points,
    done: true,
    last: { edge: 3, direction: { x: 1, y: 0 } },
  })
  const path = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 50 },
  ]

  it('ends a walk exactly on a stop point it passes, with no way on', () => {
    const cut = lookAheadToStops(ahead(path), [{ x: 100.1, y: 20 }], 0.2)
    expect(cut?.points).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100.1, y: 20 },
    ])
    expect(cut?.last).toBeNull()
  })

  it('takes the first stop point along the walk, in whatever order they are given', () => {
    const stops = [
      { x: 100, y: 30 },
      { x: 40, y: 0 },
    ]
    expect(lookAheadToStops(ahead(path), stops, 0.2)?.points).toEqual([
      { x: 0, y: 0 },
      { x: 40, y: 0 },
    ])
  })

  it('leaves a walk that comes to none, or only starts on one', () => {
    expect(lookAheadToStops(ahead(path), [{ x: 50, y: 10 }], 0.2)).toBeNull()
    expect(lookAheadToStops(ahead(path), [], 0.2)).toBeNull()
    expect(lookAheadToStops(ahead(path), [{ x: 0, y: 0 }], 0.2)).toBeNull()
    // `closedAt`, the same rule: a path from the point counts once it has left it.
    expect(closedAt(path, { x: 0, y: 0 }, 0.2)).toBeNull()
  })
})
