import { describe, expect, it } from 'vitest'
import {
  type ArrangedEdgeBadge,
  arrangeEdgeBadges,
  type EdgeBadgeInput,
  type EdgeBadgeRank,
  edgeBadgeBox,
  EXPAND_MARGIN_PX,
  type PaneBox,
  placeEdgeBadges,
} from './edge-badge-layout'

type P = { x: number; y: number }

const overlap = (a: PaneBox, b: PaneBox) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

const input = (
  key: string,
  from: P,
  to: P,
  rank: EdgeBadgeRank = 3,
  rest: Partial<EdgeBadgeInput> = {},
): EdgeBadgeInput => ({
  key,
  edge: key,
  rank,
  worked: false,
  from,
  to,
  home: { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 },
  width: 60,
  height: 18,
  ...rest,
})

const arrange = (
  badges: readonly EdgeBadgeInput[],
  fixed: readonly PaneBox[] = [],
  previous: ReadonlyMap<string, ArrangedEdgeBadge> | null = null,
  moving = false,
) => arrangeEdgeBadges({ badges, fixed, previous, moving })

const fullBoxes = (badges: readonly EdgeBadgeInput[], result: Map<string, ArrangedEdgeBadge>) =>
  badges.flatMap((badge) => {
    const placed = result.get(badge.key)!
    return placed.state === 'full' ? [{ key: badge.key, box: edgeBadgeBox(badge, placed.at) }] : []
  })

const expectNoOverlap = (boxes: readonly { key: string; box: PaneBox }[]) => {
  boxes.forEach((a, at) => {
    for (const b of boxes.slice(at + 1))
      expect(overlap(a.box, b.box), `${a.key} over ${b.key}`).toBe(false)
  })
}

/**
 * The owner's example: an L-shaped band, an outer and an inner loop 30 px apart at scale 1, 12 edges.
 * Each badge stands 16 px off its edge, into the band, as on the sheet, so at scale 1 they stack.
 */
function lBand(scale: number, rank: (key: string) => EdgeBadgeRank = () => 4) {
  const outer: P[] = [
    { x: 0, y: 0 },
    { x: 400, y: 0 },
    { x: 400, y: 300 },
    { x: 300, y: 300 },
    { x: 300, y: 100 },
    { x: 0, y: 100 },
  ]
  const inner: P[] = [
    { x: 30, y: 30 },
    { x: 370, y: 30 },
    { x: 370, y: 270 },
    { x: 330, y: 270 },
    { x: 330, y: 70 },
    { x: 30, y: 70 },
  ]
  const badgesOf = (name: string, loop: P[], side: 1 | -1) =>
    loop.map((point, at): EdgeBadgeInput => {
      const next = loop[(at + 1) % loop.length]
      const from = { x: point.x * scale, y: point.y * scale }
      const to = { x: next.x * scale, y: next.y * scale }
      const length = Math.hypot(to.x - from.x, to.y - from.y)
      const normal = { x: (-(to.y - from.y) / length) * side, y: ((to.x - from.x) / length) * side }
      const key = `${name}${at}`
      return input(key, from, to, rank(key), {
        edge: `${name}.${at}`,
        home: {
          x: (from.x + to.x) / 2 + normal.x * 16,
          y: (from.y + to.y) / 2 + normal.y * 16,
        },
      })
    })
  return [...badgesOf('outer', outer, 1), ...badgesOf('inner', inner, -1)]
}

describe('arrangeEdgeBadges', () => {
  it('an L-shaped band of 12 edges: no two full badges overlap, none over T and Fields', () => {
    const badges = lBand(1)
    expect(badges).toHaveLength(12)
    const buttons: PaneBox[] = [
      { left: 200, top: 18, right: 222, bottom: 40 },
      { left: 224, top: 18, right: 280, bottom: 40 },
    ]
    for (const scale of [0.5, 0.8, 1, 1.5, 2.5]) {
      const scaled = lBand(scale)
      const result = arrange(scaled, buttons)
      const boxes = fullBoxes(scaled, result)
      expectNoOverlap(boxes)
      for (const { box } of boxes)
        for (const fixed of buttons) expect(overlap(box, fixed)).toBe(false)
    }
    // Zoomed out, ticks; zoomed in, badges have room.
    const fit = (scale: number) => fullBoxes(lBand(scale), arrange(lBand(scale), buttons)).length
    expect(fit(0.05)).toBe(0)
    expect(fit(2.5)).toBeGreaterThan(fit(0.5))
  })

  it('a full non-forced badge lies wholly within its edge', () => {
    const badges = lBand(1.5)
    const result = arrange(badges)
    for (const { key, box } of fullBoxes(badges, result)) {
      const { from, to } = badges.find((badge) => badge.key === key)!
      if (from.y === to.y) {
        expect(box.left).toBeGreaterThanOrEqual(Math.min(from.x, to.x) - 1e-6)
        expect(box.right).toBeLessThanOrEqual(Math.max(from.x, to.x) + 1e-6)
      } else {
        expect(box.top).toBeGreaterThanOrEqual(Math.min(from.y, to.y) - 1e-6)
        expect(box.bottom).toBeLessThanOrEqual(Math.max(from.y, to.y) + 1e-6)
      }
    }
  })

  it('a rank wins over room, whichever has more', () => {
    // Stacked on one short edge's middle: both need the same spot and neither can slide.
    const value = input('a-value', { x: 0, y: 0 }, { x: 62, y: 0 }, 3)
    const blank = input('z-blank', { x: 0, y: 0 }, { x: 61, y: 0 }, 4)
    const result = arrange([blank, value])
    expect(result.get('a-value')!.state).toBe('full')
    expect(result.get('z-blank')!.state).toBe('tick')
    // The worse rank has less room, which would have gone first by room alone.
    const roomy = input('roomy', { x: 0, y: 0 }, { x: 62, y: 0 }, 3)
    const tight = input('tight', { x: 0, y: 0 }, { x: 60, y: 0 }, 4)
    const other = arrange([tight, roomy])
    expect(other.get('roomy')!.state).toBe('full')
    expect(other.get('tight')!.state).toBe('tick')
  })

  it('within a rank: saved before worked out, then least room, then key', () => {
    const saved = input('saved', { x: 0, y: 0 }, { x: 62, y: 0 }, 3)
    const worked = input('a-worked', { x: 0, y: 0 }, { x: 60, y: 0 }, 3, { worked: true })
    expect(arrange([worked, saved]).get('saved')!.state).toBe('full')
    expect(arrange([worked, saved]).get('a-worked')!.state).toBe('tick')

    const tight = input('z-tight', { x: 0, y: 0 }, { x: 61, y: 0 }, 3)
    const roomy = input('a-roomy', { x: 0, y: 0 }, { x: 62, y: 0 }, 3)
    expect(arrange([roomy, tight]).get('z-tight')!.state).toBe('full')

    const first = input('a', { x: 0, y: 0 }, { x: 62, y: 0 }, 3)
    const second = input('b', { x: 0, y: 0 }, { x: 62, y: 0 }, 3)
    expect(arrange([second, first]).get('a')!.state).toBe('full')
    expect(arrange([second, first]).get('b')!.state).toBe('tick')
  })

  it('gives the same result in reversed order', () => {
    const badges = lBand(1, (key) => (key.endsWith('1') ? 1 : key.endsWith('2') ? 3 : 4))
    const fixed = [{ left: 180, top: 10, right: 240, bottom: 30 }]
    const forward = arrange(badges, fixed)
    expect(arrange([...badges].reverse(), fixed)).toEqual(forward)
  })

  it('a translated input gives the same states, with places offset by the translation', () => {
    const badges = lBand(1.2, (key) => (key === 'inner1' ? 1 : 4))
    const fixed = [{ left: 180, top: 10, right: 240, bottom: 30 }]
    const shift = (point: P) => ({ x: point.x + 1234.5, y: point.y - 987.25 })
    const moved = badges.map((badge) => ({
      ...badge,
      from: shift(badge.from),
      to: shift(badge.to),
      home: shift(badge.home),
    }))
    const movedFixed = fixed.map((box) => ({
      left: box.left + 1234.5,
      right: box.right + 1234.5,
      top: box.top - 987.25,
      bottom: box.bottom - 987.25,
    }))
    const before = arrange(badges, fixed)
    const after = arrange(moved, movedFixed, null)
    for (const badge of badges) {
      const [a, b] = [before.get(badge.key)!, after.get(badge.key)!]
      expect(b.state).toBe(a.state)
      expect(b.at.x).toBeCloseTo(a.at.x + 1234.5, 6)
      expect(b.at.y).toBeCloseTo(a.at.y - 987.25, 6)
    }
  })

  it('running the pass on its own output changes nothing', () => {
    for (const scale of [0.3, 0.7, 1, 1.4, 2]) {
      const badges = lBand(scale, (key) =>
        key === 'outer0' ? 0 : key === 'inner3' ? 1 : key.startsWith('outer') ? 3 : 4,
      )
      const fixed = [{ left: 180 * scale, top: 10, right: 240 * scale, bottom: 30 }]
      const first = arrange(badges, fixed)
      const second = arrange(badges, fixed, first)
      for (const badge of badges) {
        const [a, b] = [first.get(badge.key)!, second.get(badge.key)!]
        expect(b.state, badge.key).toBe(a.state)
        expect(b.at.x).toBeCloseTo(a.at.x, 6)
        expect(b.at.y).toBeCloseTo(a.at.y, 6)
      }
    }
  })

  describe('a zoom ramp out and back flips each badge at most once per direction', () => {
    const scales: number[] = []
    for (let scale = 2.5; scale > 0.1; scale *= 0.97) scales.push(scale)
    const flipsAlong = (
      badgesAt: (scale: number) => EdgeBadgeInput[],
      ramp: readonly number[],
      start: ReadonlyMap<string, ArrangedEdgeBadge> | null,
    ) => {
      const flips = new Map<string, number>()
      let previous = start
      for (const scale of ramp) {
        const next = arrange(badgesAt(scale), [], previous)
        if (previous)
          for (const [key, placed] of next)
            if (placed.state !== previous.get(key)?.state) flips.set(key, (flips.get(key) ?? 0) + 1)
        previous = next
      }
      return { flips, last: previous }
    }
    const expectOneWay = (badgesAt: (scale: number) => EdgeBadgeInput[]) => {
      const out = flipsAlong(badgesAt, scales, null)
      expect(out.flips.size).toBeGreaterThan(0)
      for (const [key, count] of out.flips) expect(count, `${key} going out`).toBe(1)
      const back = flipsAlong(badgesAt, [...scales].reverse(), out.last)
      expect(back.flips.size).toBeGreaterThan(0)
      for (const [key, count] of back.flips) expect(count, `${key} coming back`).toBe(1)
    }

    it('on the L-shaped band, ranks mixed', () => {
      expectOneWay((scale) => lBand(scale, (key) => (key.endsWith('0') ? 3 : 4)))
    })

    it('on the L-shaped band, all blank', () => {
      expectOneWay((scale) => lBand(scale))
    })

    it('on 40 random crowded edges, over several seeds', () => {
      for (let seed = 1; seed <= 25; seed++) {
        let state = seed
        const next = () => {
          state = (Math.imul(state, 1664525) + 1013904223) >>> 0
          return state / 2 ** 32
        }
        const shape = Array.from({ length: 40 }, (_, at) => {
          const [x, y] = [next() * 500, next() * 500]
          const turn = next() * Math.PI * 2
          const size = 40 + next() * 300
          return {
            key: `e${at}`,
            from: { x, y },
            to: { x: x + Math.cos(turn) * size, y: y + Math.sin(turn) * size },
            rank: (2 + Math.floor(next() * 3)) as EdgeBadgeRank,
            width: 40 + next() * 40,
            worked: next() < 0.3,
          }
        })
        expectOneWay((scale) =>
          shape.map(({ key, from, to, rank, width, worked }) =>
            input(
              key,
              { x: from.x * scale, y: from.y * scale },
              { x: to.x * scale, y: to.y * scale },
              rank,
              { width, worked },
            ),
          ),
        )
      }
    })
  })

  it('a tick waits while its edge shrinks, and takes freed room once the view is at rest', () => {
    const long = (length: number) => input('a', { x: 0, y: 0 }, { x: length, y: 0 })
    const tick = new Map<string, ArrangedEdgeBadge>([
      ['a', { state: 'tick', at: { x: 150, y: 0 }, share: 0, rank: 3, length: 400 }],
    ])
    const shrinking = arrange([long(300)], [], tick)
    expect(shrinking.get('a')!.state).toBe('tick')
    expect(arrange([long(300)], [], shrinking).get('a')!.state).toBe('full')
  })

  it('holds at a threshold: a tick needs the margin, a full badge stays down to no room', () => {
    const at = (length: number) => input('a', { x: 0, y: 0 }, { x: length, y: 0 })
    // Just enough for a full badge with no history.
    const fresh = arrange([at(60)])
    expect(fresh.get('a')!.state).toBe('full')
    const stays = arrange([at(60)], [], fresh)
    expect(stays.get('a')!.state).toBe('full')
    // Down: it ticks only below the badge's own size.
    const short = arrange([at(59.5)], [], stays)
    expect(short.get('a')!.state).toBe('tick')
    // Up: past its size it stays a tick until the margin is spare.
    expect(arrange([at(60)], [], short).get('a')!.state).toBe('tick')
    expect(arrange([at(60 + EXPAND_MARGIN_PX - 1)], [], short).get('a')!.state).toBe('tick')
    expect(arrange([at(60 + EXPAND_MARGIN_PX)], [], short).get('a')!.state).toBe('full')
  })

  it('a tick needs 8 px of clearance to expand, a full badge keeps today’s 2 px', () => {
    const badge = input('a', { x: 0, y: 0 }, { x: 62, y: 0 })
    const box = (gap: number): PaneBox => ({ left: -20, right: 90, top: 9 + gap, bottom: 40 })
    const full = arrange([badge], [box(2)])
    expect(full.get('a')!.state).toBe('full')
    expect(arrange([badge], [box(2)], full).get('a')!.state).toBe('full')
    const tick = arrange([badge], [box(0)], arrange([badge], [box(2)]))
    expect(tick.get('a')!.state).toBe('tick')
    const wider = input('a', { x: 0, y: 0 }, { x: 70, y: 0 })
    expect(arrange([wider], [box(7)], tick).get('a')!.state).toBe('tick')
    expect(arrange([wider], [box(8)], tick).get('a')!.state).toBe('full')
  })

  it('moving: true never expands, while ticks may still form', () => {
    const tick = arrange([input('a', { x: 0, y: 0 }, { x: 10, y: 0 })])
    expect(tick.get('a')!.state).toBe('tick')
    const long = input('a', { x: 0, y: 0 }, { x: 500, y: 0 })
    expect(arrange([long], [], tick, true).get('a')!.state).toBe('tick')
    expect(arrange([long], [], tick, false).get('a')!.state).toBe('full')
    // Rank rising does not expand it either while the view moves.
    expect(arrange([{ ...long, rank: 2 }], [], tick, true).get('a')!.state).toBe('tick')

    const full = arrange([long])
    const short = input('a', { x: 0, y: 0 }, { x: 10, y: 0 })
    expect(arrange([short], [], full, true).get('a')!.state).toBe('tick')
  })

  it('a forced badge is full even while moving, and from a tick', () => {
    const tick = arrange([input('a', { x: 0, y: 0 }, { x: 10, y: 0 })])
    const forced = input('a', { x: 0, y: 0 }, { x: 10, y: 0 }, 1)
    expect(arrange([forced], [], tick, true).get('a')!.state).toBe('full')
  })

  it('forced badges stay full with nothing clear, on the older path', () => {
    const wall: PaneBox = { left: -1000, top: -1000, right: 1000, bottom: 1000 }
    for (const rank of [0, 1] as const) {
      const result = arrange([input('a', { x: 0, y: 0 }, { x: 10, y: 0 }, rank)], [wall])
      expect(result.get('a')!.state).toBe('full')
    }
    // Rank 2 is the first that may tick.
    const picked = arrange([input('a', { x: 0, y: 0 }, { x: 200, y: 0 }, 2)], [wall])
    expect(picked.get('a')!.state).toBe('tick')
    // Forced may reach just past an end; the others may not.
    const edge = { from: { x: 0, y: 0 }, to: { x: 100, y: 0 } }
    const block: PaneBox = { left: 10, top: -30, right: 90, bottom: 30 }
    const past = arrange([input('a', edge.from, edge.to, 1, { width: 40 })], [block])
    expect(past.get('a')!.at.x).toBeCloseTo(112)
    const within = arrange([input('a', edge.from, edge.to, 3, { width: 40 })], [block])
    expect(within.get('a')!.state).toBe('tick')
  })

  it('an edge shorter than its badge ticks, with nothing near it', () => {
    const result = arrange([input('a', { x: 0, y: 0 }, { x: 59, y: 0 })])
    expect(result.get('a')).toEqual({
      state: 'tick',
      at: { x: 29.5, y: 0 },
      share: 0,
      rank: 3,
      length: 59,
    })
    // Rank 1 stays full on the same edge.
    expect(arrange([input('a', { x: 0, y: 0 }, { x: 59, y: 0 }, 1)]).get('a')!.state).toBe('full')
  })

  it("fits by the length along the edge's own direction: an upright edge needs only the height", () => {
    const down = input('a', { x: 0, y: 0 }, { x: 0, y: 20 })
    expect(arrange([down]).get('a')!.state).toBe('full')
    const flat = input('a', { x: 0, y: 0 }, { x: 20, y: 0 })
    expect(arrange([flat]).get('a')!.state).toBe('tick')
  })

  it('a home off the edge’s middle is brought within the ends, and ticks only if it can’t be', () => {
    const edge = { from: { x: 0, y: 0 }, to: { x: 100, y: 0 } }
    const leaning = input('a', edge.from, edge.to, 3, { width: 40, home: { x: 90, y: 16 } })
    const placed = arrange([leaning]).get('a')!
    expect(placed.state).toBe('full')
    expect(placed.at.x + 20).toBeLessThanOrEqual(100)
    expect(placed.at.y).toBe(16)
  })

  it('sticky slide: a full badge keeps its slide as a share of its edge, and does not drift home', () => {
    const edge = { from: { x: 0, y: 0 }, to: { x: 400, y: 0 } }
    const block: PaneBox = { left: 170, top: -9, right: 230, bottom: 9 }
    const first = arrange([input('a', edge.from, edge.to)], [block])
    const slid = first.get('a')!
    expect(slid.state).toBe('full')
    expect(slid.share).not.toBe(0)
    // The block gone: it stays where it stood.
    const stays = arrange([input('a', edge.from, edge.to)], [], first).get('a')!
    expect(stays.at.x).toBeCloseTo(slid.at.x)
    // Twice the zoom: the same share of the longer edge.
    const scaled = input('a', { x: 0, y: 0 }, { x: 800, y: 0 })
    const zoomed = arrange([scaled], [], first).get('a')!
    expect(zoomed.share).toBeCloseTo(slid.share)
    expect(zoomed.at.x).toBeCloseTo(400 + slid.share * 800)
    // Moved off by something new, to the nearest clear slide.
    const hit: PaneBox = { left: slid.at.x - 10, right: slid.at.x + 10, top: -9, bottom: 9 }
    const moved = arrange([input('a', edge.from, edge.to)], [hit], first).get('a')!
    expect(moved.state).toBe('full')
    expect(moved.at.x).not.toBeCloseTo(slid.at.x)
  })

  it('a tick that expands does not push out a full badge of a lower rank', () => {
    const blank = input('blank', { x: 0, y: 0 }, { x: 80, y: 0 }, 4, { width: 70 })
    const value = input('value', { x: 0, y: 0 }, { x: 80, y: 0 }, 3, { width: 70 })
    const previous = new Map<string, ArrangedEdgeBadge>([
      ['blank', { state: 'full', at: blank.home, share: 0, rank: 4, length: 80 }],
      ['value', { state: 'tick', at: value.home, share: 0, rank: 3, length: 80 }],
    ])
    const result = arrange([value, blank], [], previous)
    expect(result.get('blank')!.state).toBe('full')
    expect(result.get('value')!.state).toBe('tick')
  })

  it('a tick whose rank rose takes its place over a lower rank', () => {
    const blank = input('blank', { x: 0, y: 0 }, { x: 80, y: 0 }, 4, { width: 70 })
    const picked = input('picked', { x: 0, y: 0 }, { x: 80, y: 0 }, 2, { width: 70 })
    const previous = new Map<string, ArrangedEdgeBadge>([
      ['blank', { state: 'full', at: blank.home, share: 0, rank: 4, length: 80 }],
      ['picked', { state: 'tick', at: picked.home, share: 0, rank: 4, length: 80 }],
    ])
    const result = arrange([picked, blank], [], previous)
    expect(result.get('picked')!.state).toBe('full')
    expect(result.get('blank')!.state).toBe('tick')
  })

  it('a forced badge dropped from its pick returns to a tick where it does not fit', () => {
    const short = (rank: EdgeBadgeRank) => input('a', { x: 0, y: 0 }, { x: 30, y: 0 }, rank)
    const forced = arrange([short(1)])
    expect(forced.get('a')!.state).toBe('full')
    expect(arrange([short(4)], [], forced).get('a')!.state).toBe('tick')
    // Blocked by a badge that held still, on an edge long enough.
    const neighbour = input('b', { x: 0, y: 0 }, { x: 80, y: 0 }, 4, { width: 70 })
    const long = (rank: EdgeBadgeRank) =>
      input('a', { x: 0, y: 0 }, { x: 80, y: 0 }, rank, { width: 70 })
    const previous = new Map<string, ArrangedEdgeBadge>([
      ['a', { state: 'full', at: neighbour.home, share: 0, rank: 1, length: 80 }],
      ['b', { state: 'full', at: neighbour.home, share: 0, rank: 4, length: 80 }],
    ])
    const dropped = arrange([long(3), neighbour], [], previous)
    expect(dropped.get('a')!.state).toBe('tick')
    expect(dropped.get('b')!.state).toBe('full')
  })

  describe('the open editor', () => {
    const edge = { from: { x: 0, y: 0 }, to: { x: 400, y: 0 } }

    it('stands where its badge stood, and a neighbour under it slides or ticks', () => {
      const block: PaneBox = { left: 170, top: -9, right: 230, bottom: 9 }
      const first = arrange([input('a', edge.from, edge.to)], [block])
      const stood = first.get('a')!.at
      const editor = input('a', edge.from, edge.to, 0, { width: 92 })
      const open = arrange([editor], [block], first).get('a')!
      expect(open.state).toBe('full')
      expect(open.at.x).toBeCloseTo(stood.x)

      const neighbour = input('b', { x: stood.x - 40, y: 0 }, { x: stood.x + 40, y: 0 }, 4)
      const other = arrange(
        [editor, neighbour],
        [block],
        new Map([
          ...first,
          [
            'b',
            {
              state: 'full',
              at: neighbour.home,
              share: 0,
              rank: 4,
              length: 80,
            } as ArrangedEdgeBadge,
          ],
        ]),
      )
      expect(other.get('a')!.at.x).toBeCloseTo(stood.x)
      expect(other.get('b')!.state).toBe('tick')
    })

    it('from a tick, at home with the nearest clear slide', () => {
      const tick: ArrangedEdgeBadge = {
        state: 'tick',
        at: { x: 200, y: 0 },
        share: 0,
        rank: 4,
        length: 400,
      }
      const editor = input('a', edge.from, edge.to, 0, { width: 92 })
      const block: PaneBox = { left: 190, top: -9, right: 210, bottom: 9 }
      const open = arrange([editor], [block], new Map([['a', tick]])).get('a')!
      expect(open.state).toBe('full')
      expect(Math.abs(open.at.x - 200)).toBeCloseTo(10 + 46 + 2)
    })

    it('a point target has no edge: it keeps its place, and neighbours give way', () => {
      const place = { x: 50, y: 50 }
      const point = input('point', place, place, 0, { width: 92 })
      const block: PaneBox = { left: 40, top: 40, right: 60, bottom: 60 }
      expect(arrange([point], [block]).get('point')!.at).toEqual(place)
      const neighbour = input('b', { x: 0, y: 50 }, { x: 110, y: 50 }, 4, { width: 40 })
      const result = arrange([point, neighbour])
      expect(result.get('point')!.at).toEqual(place)
      expect(result.get('b')!.state).toBe('tick')
    })

    it('accepts several editors, kept apart', () => {
      const a = input('a', edge.from, edge.to, 0, { width: 92 })
      const b = input('b', edge.from, edge.to, 0, { width: 92 })
      const result = arrange([a, b])
      expect(
        overlap(edgeBadgeBox(a, result.get('a')!.at), edgeBadgeBox(b, result.get('b')!.at)),
      ).toBe(false)
    })
  })

  it('placeEdgeBadges is the pass with every badge forced', () => {
    const items = lBand(0.7).map(({ key, from, to, home, width, height }) => ({
      key,
      from,
      to,
      home,
      width,
      height,
    }))
    const fixed = [{ left: 100, top: 0, right: 160, bottom: 30 }]
    const places = placeEdgeBadges(items, fixed)
    const forced = arrange(
      items.map((item) => ({ ...item, edge: item.key, rank: 1 as const, worked: false })),
      fixed,
    )
    expect(places.size).toBe(items.length)
    for (const [key, at] of places) {
      expect(forced.get(key)!.state).toBe('full')
      expect(forced.get(key)!.at).toEqual(at)
    }
  })
})
