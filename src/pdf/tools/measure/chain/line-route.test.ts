import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../../../geometry/vec2'
import { DrawnPage } from '../../../drawing/test-fixtures'
import { balconyPage, followOf } from './line-follow-fixtures'
import type { LineFollowPage } from './line-follow'
import { beginLineRoute, lineRoutePoints, type LineRoute, sweepLineRoute } from './line-route'

/** A hand going along `path` in steps of `stepMm`, off the line by up to `jitterMm`. */
function hand(path: readonly Point2[], stepMm: number, jitterMm: number, seed = 1): Point2[] {
  let state = seed
  const random = () => {
    state = (state * 16807) % 2147483647
    return (state / 2147483647 - 0.5) * 2
  }
  const out: Point2[] = []
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]
    const b = path[i]
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    const count = Math.max(1, Math.round(length / stepMm))
    for (let k = 1; k <= count; k++)
      out.push({
        x: a.x + ((b.x - a.x) * k) / count + random() * jitterMm,
        y: a.y + ((b.y - a.y) * k) / count + random() * jitterMm,
      })
  }
  return out
}

function swept(
  page: LineFollowPage,
  anchor: Point2,
  cursors: readonly Point2[],
  mmPerPixel: number,
  from?: LineRoute,
): LineRoute {
  let route = from ?? beginLineRoute(anchor)
  for (const cursor of cursors) route = sweepLineRoute(page, route, cursor, mmPerPixel)
  return route
}

const closeTo = (points: readonly Point2[], expected: readonly Point2[]) => {
  expect(points).toHaveLength(expected.length)
  points.forEach((point, i) => {
    expect(point.x).toBeCloseTo(expected[i].x, 0)
    expect(point.y).toBeCloseTo(expected[i].y, 0)
  })
}

/** The owner's path: down the column's left face, under it, along the step. */
const OWNERS_PATH: Point2[] = [
  { x: 180, y: 390.5 },
  { x: 202.5, y: 390.5 },
  { x: 202.5, y: 387.6 },
  { x: 215.2, y: 387.6 },
  { x: 215.2, y: 382.3 },
  { x: 259.2, y: 382.3 },
  { x: 259.2, y: 372 },
]

describe('the route on the balcony (pdf-detect-follow.md)', () => {
  const page = followOf(balconyPage().linework())

  for (const stepMm of [1, 3, 6])
    for (const mmPerPixel of [0.1, 0.2, 0.4])
      it(`follows the owner's path at ${stepMm} mm steps, ${mmPerPixel} mm/px`, () => {
        const route = swept(
          page,
          OWNERS_PATH[0],
          hand(OWNERS_PATH, stepMm, 1.5 * mmPerPixel),
          mmPerPixel,
        )
        const points = lineRoutePoints(route)
        closeTo(points.slice(0, -1), OWNERS_PATH.slice(0, -1))
        expect(points.at(-1)!.x).toBeCloseTo(259.2, 5)
        expect(Math.abs(points.at(-1)!.y - 372)).toBeLessThan(2 * mmPerPixel)
      })

  it('cancels a spur up the tick and back', () => {
    const start = { x: 220, y: 382.3 }
    const spur: Point2[] = [
      { x: 228, y: 382.3 },
      { x: 231.1, y: 382.3 },
      { x: 231.5, y: 380 },
      { x: 231.8, y: 378 },
      { x: 231.5, y: 380 },
      { x: 231.1, y: 382.3 },
      { x: 240, y: 382.3 },
    ]
    const up = swept(page, start, spur.slice(0, 4), 0.1)
    expect(lineRoutePoints(up).length).toBe(3)
    closeTo(lineRoutePoints(swept(page, start, spur, 0.1)), [start, { x: 240, y: 382.3 }])
  })

  it('shrinks moving back, around a corner too', () => {
    const start = { x: 220, y: 382.3 }
    const route = swept(
      page,
      start,
      hand(
        [
          start,
          { x: 259.2, y: 382.3 },
          { x: 259.2, y: 375 },
          { x: 259.2, y: 382.3 },
          { x: 240, y: 382.3 },
        ],
        1,
        0.05,
      ),
      0.1,
    )
    closeTo(lineRoutePoints(route), [start, { x: 240, y: 382.3 }])
  })
})

describe('where a route starts (DF3)', () => {
  const page = followOf(new DrawnPage().segment(0, 0, 100, 0).linework())

  it('starts at once from a placed point on a line', () => {
    closeTo(lineRoutePoints(swept(page, { x: 10, y: 0 }, [{ x: 12, y: 0.1 }], 0.1)), [
      { x: 10, y: 0 },
      { x: 12, y: 0 },
    ])
  })

  it('starts from a point off the lines after going along one', () => {
    const anchor = { x: 10, y: 20 }
    const along = hand(
      [
        { x: 20, y: 0.2 },
        { x: 30, y: 0.2 },
      ],
      0.5,
      0,
    )
    const route = swept(page, anchor, along, 0.1)
    closeTo(lineRoutePoints(route), [anchor, { x: 20.5, y: 0 }, { x: 30, y: 0 }])
  })

  it('starts nothing crossing a line', () => {
    const across = hand(
      [
        { x: 50, y: 5 },
        { x: 50, y: -5 },
      ],
      0.2,
      0,
    )
    expect(lineRoutePoints(swept(page, { x: 10, y: 20 }, across, 0.1))).toEqual([])
  })

  it('lets go of the line under a placed point the cursor never went along', () => {
    const line = followOf(new DrawnPage().segment(0, 0, 100, 0).segment(0, 30, 100, 30).linework())
    const route = swept(
      line,
      { x: 10, y: 0 },
      hand(
        [
          { x: 10, y: 0 },
          { x: 10, y: 30 },
          { x: 40, y: 30 },
        ],
        0.5,
        0,
      ),
      0.1,
    )
    expect(lineRoutePoints(route).at(-1)?.y).toBe(30)
  })
})

describe('holding the line (DF17)', () => {
  it('stays on its line beside a close parallel', () => {
    const page = followOf(
      new DrawnPage().segment(0, 0, 100, 0).segment(0, 0.6, 100, 0.6).linework(),
    )
    const route = swept(
      page,
      { x: 0, y: 0 },
      hand(
        [
          { x: 0, y: 0.5 },
          { x: 80, y: 0.5 },
        ],
        1,
        0,
      ),
      0.1,
    )
    expect(lineRoutePoints(route).at(-1)).toEqual({ x: 80, y: 0 })
  })

  it('holds its last point off the lines, and goes on coming back', () => {
    const page = followOf(new DrawnPage().segment(0, 0, 100, 0).linework())
    const away = swept(
      page,
      { x: 0, y: 0 },
      [
        { x: 20, y: 0 },
        { x: 25, y: 3 },
        { x: 25, y: 8 },
        { x: 40, y: 8 },
      ],
      0.1,
    )
    expect(lineRoutePoints(away).at(-1)).toEqual({ x: 25, y: 0 })
    const back = swept(page, { x: 0, y: 0 }, [{ x: 50, y: 0 }], 0.1, away)
    expect(lineRoutePoints(back).at(-1)).toEqual({ x: 50, y: 0 })
  })

  it('goes on over a gap in the same style, and stops at a curve', () => {
    const gapped = followOf(new DrawnPage().segment(0, 0, 20, 0).segment(22, 0, 40, 0).linework())
    closeTo(
      lineRoutePoints(
        swept(
          gapped,
          { x: 0, y: 0 },
          hand(
            [
              { x: 0, y: 0 },
              { x: 35, y: 0 },
            ],
            1,
            0,
          ),
          0.1,
        ),
      ),
      [
        { x: 0, y: 0 },
        { x: 35, y: 0 },
      ],
    )
    const curved = followOf(
      new DrawnPage()
        .segment(0, 0, 20, 0)
        .arc(20, 10, 10, -90, 90, { recognised: true })
        .linework(),
    )
    const route = swept(
      curved,
      { x: 0, y: 0 },
      hand(
        [
          { x: 0, y: 0 },
          { x: 20, y: 0 },
          { x: 30, y: 10 },
        ],
        1,
        0,
      ),
      0.1,
    )
    expect(lineRoutePoints(route).at(-1)?.y).toBe(0)
  })
})

describe('the points of a route (DF16)', () => {
  it('merges straight pieces, so crossing a line leaves no point', () => {
    const page = followOf(
      new DrawnPage()
        .segment(0, 0, 50, 0)
        .segment(50, 0, 100, 0)
        .segment(50, -20, 50, 20)
        .linework(),
    )
    closeTo(
      lineRoutePoints(
        swept(
          page,
          { x: 0, y: 0 },
          hand(
            [
              { x: 0, y: 0 },
              { x: 90, y: 0 },
            ],
            1,
            0.05,
          ),
          0.1,
        ),
      ),
      [
        { x: 0, y: 0 },
        { x: 90, y: 0 },
      ],
    )
  })
})

describe('a route that may close on its anchor (DF11, DF-5)', () => {
  /** An outline: (20, 100), (120, 100), (120, 40), (20, 40). */
  const page = followOf(
    new DrawnPage()
      .line(
        [
          [20, 100],
          [120, 100],
          [120, 40],
          [20, 40],
        ],
        { widthMm: 0.35 },
        true,
      )
      .linework(),
  )
  const round = (anchor: Point2, end: Point2, closes: boolean) =>
    swept(
      page,
      anchor,
      hand(
        [anchor, { x: 120, y: 100 }, { x: 120, y: 40 }, { x: 20, y: 40 }, { x: 20, y: 100 }, end],
        1,
        0,
      ),
      0.1,
      beginLineRoute(anchor, { closes }),
    )
  const outline = [
    { x: 20, y: 100 },
    { x: 120, y: 100 },
    { x: 120, y: 40 },
    { x: 20, y: 40 },
    { x: 20, y: 100 },
  ]

  it('holds the closed route at a corner anchor just past it; a Linear’s is cut back there', () => {
    const anchor = { x: 20, y: 100 }
    closeTo(lineRoutePoints(round(anchor, { x: 20.5, y: 100 }, true)), outline)
    closeTo(lineRoutePoints(round(anchor, { x: 20.5, y: 100 }, false)), [
      anchor,
      { x: 20.5, y: 100 },
    ])
    // Well past it, moving back along the first line shrinks the route as ever.
    closeTo(lineRoutePoints(round(anchor, { x: 30, y: 100 }, true)), [anchor, { x: 30, y: 100 }])
  })

  it('from a point mid-line, goes on along the first line behind it, round to the anchor', () => {
    const anchor = { x: 60, y: 100 }
    closeTo(lineRoutePoints(round(anchor, { x: 59, y: 100 }, true)), [
      anchor,
      ...outline.slice(1),
      { x: 59, y: 100 },
    ])
    closeTo(lineRoutePoints(round(anchor, { x: 61, y: 100 }, true)), [
      anchor,
      ...outline.slice(1),
      { x: 61, y: 100 },
    ])
    // A Linear's route is cut back to its first line there, as before.
    closeTo(lineRoutePoints(round(anchor, { x: 40, y: 100 }, false)), [anchor, { x: 40, y: 100 }])
  })
})
