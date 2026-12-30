/**
 * The rooms pass: a small plan at 1:50 (1 mm on paper is 50 mm real) of three rooms off a corridor
 * through swing doors, walls drawn as poché 150 mm thick; beside it a wall cavity and a sliver, and
 * a key plan.
 */
import { describe, expect, it } from 'vitest'
import { type DetectedRoom, detectRooms, roomViewSkip } from './detect-rooms'
import { regionPage } from './regions'
import { centredRun, DrawnPage, run } from './test-fixtures'

const RATIO = 50
const THIN = { widthMm: 0.18 }

/** A wall of grey poché with its outline stroked, as Revit prints a cut wall. */
const wall = (page: DrawnPage, x0: number, y0: number, x1: number, y1: number) =>
  page.line(
    [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ],
    { widthMm: 0.5, fill: '#808080' },
    true,
  )

/** A swing door hinged at (x, y) on the corridor wall's room face, opening 18 mm (900) into the room. */
const door = (page: DrawnPage, x: number, y: number) => {
  page.line(
    [
      [x, y],
      [x + 0.9, y],
      [x + 0.9, y + 18],
      [x, y + 18],
    ],
    THIN,
    true,
  )
  page.arc(x, y, 18, 90, -90, { style: THIN })
}

/**
 * Corridor 12.3 × 2 m (y 53–93) under three rooms 4 × 8 m (y 96–256, x 53–133, 136–216, 219–299),
 * walls 3 mm (150 mm) of grey fill, a 900 mm door into each room.
 */
function plan(page: DrawnPage): void {
  wall(page, 50, 50, 302, 53)
  wall(page, 50, 256, 302, 259)
  wall(page, 50, 50, 53, 259)
  wall(page, 299, 50, 302, 259)
  wall(page, 53, 93, 73, 96)
  wall(page, 91, 93, 156, 96)
  wall(page, 174, 93, 239, 96)
  wall(page, 257, 93, 299, 96)
  wall(page, 133, 96, 136, 256)
  wall(page, 216, 96, 219, 256)
  door(page, 73, 96)
  door(page, 156, 96)
  door(page, 239, 96)
}

const NAMES = [
  centredRun('OFFICE', 93, 176, 3),
  centredRun('101', 93, 171, 2.5),
  centredRun('STORAGE', 176, 176, 3),
  centredRun('CONFERENCE', 259, 176, 3),
  centredRun('CORRIDOR', 176, 73, 3),
]

const readOf = (
  page: DrawnPage,
  views: { boxMm: { minX: number; minY: number; maxX: number; maxY: number } }[] = [],
) =>
  regionPage({
    runs: NAMES,
    linework: page.linework(),
    ratioAt: () => RATIO,
    openings: false,
    views,
  })!

const byName = (rooms: readonly DetectedRoom[], name: string) => {
  const room = rooms.find((r) => r.name === name)
  expect(room, name).toBeTruthy()
  return room!
}

describe('detecting rooms (RM-4)', () => {
  it('finds three rooms and a corridor with names, net inside gross, touching through doors', () => {
    const page = new DrawnPage()
    plan(page)
    const found = detectRooms({ pageId: 'p1', read: readOf(page) })
    expect(found.pageId).toBe('p1')
    expect(found.views).toHaveLength(1)
    const view = found.views[0]
    expect(view.viewIndex).toBe(-1)
    expect(view.skipped).toBeNull()
    expect(view.ratio).toBe(RATIO)
    const rooms = view.rooms
    expect(rooms.map((room) => room.name).sort()).toEqual([
      'CONFERENCE',
      'CORRIDOR',
      'OFFICE',
      'STORAGE',
    ])
    const office = byName(rooms, 'OFFICE')
    expect(office.number).toBe('101')
    expect(office.label).toBe('OFFICE 101')
    // 4 × 8 m on the inside faces; to the walls' centerline 75 mm further out on every side.
    expect(office.net.m2).toBeCloseTo(32, 0)
    expect(office.gross).not.toBeNull()
    expect(office.grossStatus).toBe('measured')
    expect(office.gross!.m2).toBeCloseTo(4.15 * 8.15, 0)
    for (const room of rooms) {
      expect(room.net.m2).toBeLessThan(room.gross!.m2)
      expect(room.id).toMatch(/^p1:v-1:[0-9a-f]{8}$/)
    }
    const corridor = byName(rooms, 'CORRIDOR')
    // 12.3 × 2 m and the three door openings through the wall, 0.9 × 0.15 m each.
    expect(corridor.net.m2).toBeCloseTo(12.3 * 2 + 3 * 0.9 * 0.15, 1)
    expect(corridor.doors).toHaveLength(3)
    expect(corridor.touching.sort()).toEqual(
      rooms
        .filter((room) => room !== corridor)
        .map((room) => room.id)
        .sort(),
    )
    for (const room of rooms.filter((r) => r !== corridor)) {
      expect(room.touching).toEqual([corridor.id])
      expect(room.doors).toHaveLength(1)
      expect(room.doors[0].widthRealMm).toBe(900)
      expect(room.confidence).toBe('high')
    }
    // Ids are stable: the same page read again gives the same rooms.
    const again = detectRooms({ pageId: 'p1', read: readOf(page) })
    expect(again.views[0].rooms.map((room) => room.id).sort()).toEqual(
      rooms.map((room) => room.id).sort(),
    )
    // Structured-cloneable (it comes back from a worker).
    expect(structuredClone(found)).toEqual(found)
  })

  it('keeps a room whole across thin floor lines without walls (RD-1)', () => {
    const page = new DrawnPage()
    plan(page)
    const plain = detectRooms({ pageId: 'p1', read: readOf(page) }).views[0].rooms
    // A change of flooring across the storage room and a counter closed off in the conference room.
    page.line(
      [
        [136, 200],
        [216, 200],
      ],
      THIN,
    )
    page.line(
      [
        [219, 226],
        [299, 226],
      ],
      THIN,
    )
    const rooms = detectRooms({ pageId: 'p1', read: readOf(page) }).views[0].rooms
    expect(rooms).toHaveLength(4)
    for (const name of ['STORAGE', 'CONFERENCE'])
      expect(byName(rooms, name).net.m2, name).toBeCloseTo(byName(plain, name).net.m2, 0)
  })

  it('takes no planter beside the building for a room (RD-1)', () => {
    const page = new DrawnPage()
    plan(page)
    // A planter against the outside wall, its curb a solid band 40 mm wide.
    const curb = (x0: number, y0: number, x1: number, y1: number) =>
      page.line(
        [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
        ],
        { widthMm: 0.05, fill: '#808080' },
        true,
      )
    curb(302, 100, 360, 100.8)
    curb(302, 200, 360, 200.8)
    curb(359.2, 100, 360, 200.8)
    const rooms = detectRooms({ pageId: 'p1', read: readOf(page) }).views[0].rooms
    expect(rooms.map((room) => room.name).sort()).toEqual([
      'CONFERENCE',
      'CORRIDOR',
      'OFFICE',
      'STORAGE',
    ])
  })

  it('splits a space holding two room tags where it is narrowest (RD-1)', () => {
    const page = new DrawnPage()
    wall(page, 50, 50, 222, 53)
    wall(page, 50, 256, 222, 259)
    wall(page, 50, 50, 53, 259)
    wall(page, 219, 50, 222, 259)
    // An opening 2.5 m wide between the two, wider than Split at openings up to.
    wall(page, 133, 103, 136, 256)
    const read = (second: boolean) =>
      regionPage({
        runs: [
          centredRun('OFFICE', 93, 176, 3),
          centredRun('101', 93, 171, 2.5),
          centredRun('LOUNGE', 178, 176, 3),
          ...(second ? [centredRun('102', 178, 171, 2.5)] : []),
        ],
        linework: page.linework(),
        ratioAt: () => RATIO,
        openings: false,
        views: [],
      })!
    const rooms = detectRooms({ pageId: 'p1', read: read(true) }).views[0].rooms
    expect(rooms.map((room) => room.label).sort()).toEqual(['LOUNGE 102', 'OFFICE 101'])
    // Both sides of the wall, not a sliver round a tag.
    for (const room of rooms) expect(room.net.m2, room.label!).toBeGreaterThan(38)
    // Words alone ("LOUNGE" as a note) split nothing.
    expect(detectRooms({ pageId: 'p1', read: read(false) }).views[0].rooms).toHaveLength(1)
  })

  describe('without the annotation drawn over the plan (RD-7)', () => {
    const outline = (rooms: readonly DetectedRoom[]) =>
      rooms.map((room) => [room.label, Math.round(room.net.m2)]).sort()
    const read = (page: DrawnPage, runs = NAMES) =>
      detectRooms({
        pageId: 'p1',
        read: regionPage({
          runs,
          linework: page.linework(),
          ratioAt: () => RATIO,
          openings: false,
          views: [],
        })!,
      }).views[0].rooms
    it('keeps rooms whole under crossed lines, section lines and leaders', () => {
      const plain = new DrawnPage()
      plan(plain)
      const page = new DrawnPage()
      plan(page)
      // A void crossed from corner to corner.
      page.segment(136, 96, 216, 256, THIN)
      page.segment(136, 256, 216, 96, THIN)
      // A section line through the conference room from its bubble outside.
      page.circle(320, 210, 6)
      page.segment(314, 210, 219, 210, THIN)
      const runs = [...NAMES, centredRun('A4', 320, 210, 2.5)]
      expect(outline(read(page, runs))).toEqual(outline(read(plain)))
    })

    it('reads a name where its leader ends', () => {
      const page = new DrawnPage()
      plan(page)
      page.segment(320, 176, 262, 176, THIN)
      const runs = [
        ...NAMES.filter((name) => name.text !== 'CONFERENCE'),
        run('ARCHIVE', 321, 175, 3),
      ]
      expect(read(page, runs).map((room) => room.name)).toContain('ARCHIVE')
    })

    it('counts a text drawn over itself for a bold look once', () => {
      const page = new DrawnPage()
      plan(page)
      const names = [...NAMES.slice(1), centredRun('OFFICE', 93, 176, 22)]
      const bold = [...names, ...names, ...names, ...names]
      expect(outline(read(page, bold))).toEqual(outline(read(page, names)))
    })
  })

  it('takes no wall cavity and no sliver for a room', () => {
    const page = new DrawnPage()
    plan(page)
    // A wall 500 mm thick drawn as two lines 6 m long, closed at its ends: 3 m² between them.
    page.line(
      [
        [60, 300],
        [180, 300],
        [180, 310],
        [60, 310],
      ],
      {},
      true,
    )
    // A wedge 8 m long and 500 mm at its base: 2 m², nowhere 600 mm wide.
    page.line(
      [
        [200, 300],
        [360, 305],
        [200, 310],
      ],
      {},
      true,
    )
    const view = detectRooms({ pageId: 'p1', read: readOf(page) }).views[0]
    expect(view.rooms).toHaveLength(4)
    const inside = (room: DetectedRoom, y: number) => room.seed.y > y
    expect(view.rooms.some((room) => inside(room, 280))).toBe(false)
  })

  it("takes no concrete wall drawn with its stipple for a room (A2.04's core walls)", () => {
    const page = new DrawnPage()
    plan(page)
    // A concrete wall 900 mm thick (over a wall body's 600 mm) and 6 m long, stippled with
    // triangles 0.6 mm across every 3 mm.
    page.line(
      [
        [60, 300],
        [180, 300],
        [180, 318],
        [60, 318],
      ],
      {},
      true,
    )
    for (let x = 62; x < 178; x += 3)
      for (let y = 302; y < 316; y += 3)
        page.line(
          [
            [x, y],
            [x + 0.6, y],
            [x + 0.3, y + 0.5],
          ],
          { widthMm: 0.08 },
          true,
        )
    const view = detectRooms({ pageId: 'p1', read: readOf(page) }).views[0]
    expect(view.rooms).toHaveLength(4)
    expect(view.dropped.poche).toBe(1)
  })

  it('reads plan views and skips a key plan', () => {
    const page = new DrawnPage()
    plan(page)
    // The key plan: a small outline of the building with a room in it, at its own corner.
    page.line(
      [
        [400, 60],
        [460, 60],
        [460, 100],
        [400, 100],
      ],
      {},
      true,
    )
    page.segment(430, 60, 430, 100)
    const views = [
      { boxMm: { minX: 40, minY: 40, maxX: 320, maxY: 270 } },
      { boxMm: { minX: 390, minY: 50, maxX: 470, maxY: 110 } },
    ]
    const found = detectRooms({
      pageId: 'p2',
      read: readOf(page, views),
      views: [
        { title: 'LEVEL 1 FLOOR PLAN', kind: 'plan', planType: 'floor' },
        { title: 'KEY PLAN', kind: 'plan', planType: 'key' },
      ],
    })
    expect(found.views.map((view) => view.skipped)).toEqual([null, 'key plan'])
    expect(found.views[0].title).toBe('LEVEL 1 FLOOR PLAN')
    expect(found.views[0].rooms).toHaveLength(4)
    expect(found.views[0].rooms[0].id).toMatch(/^p2:v0:/)
    expect(found.views[1].rooms).toHaveLength(0)
  })

  it('skips elevations, sections, details and views at a key plan or detail scale', () => {
    expect(roomViewSkip({ title: 'NORTH ELEVATION', kind: 'elevation' }, 96)).toBe('elevation view')
    expect(roomViewSkip({ title: 'WALL SECTION', kind: 'section' }, 24)).toBe('section view')
    expect(
      roomViewSkip({ title: 'LEVEL 2 FRAMING PLAN', kind: 'plan', planType: 'framing' }, 96),
    ).toBe('framing plan')
    expect(roomViewSkip({ title: null, kind: 'other' }, 768)).toBe('scale of a key plan')
    expect(roomViewSkip({ title: null }, 12)).toBe('scale of a detail')
    expect(roomViewSkip({ title: 'LEVEL 2 PLAN', kind: 'plan' }, null)).toBe('no scale')
    expect(roomViewSkip({ title: 'LEVEL 2 PLAN', kind: 'plan', planType: 'floor' }, 96)).toBeNull()
    expect(
      roomViewSkip({ title: 'ENLARGED UNIT PLAN', kind: 'plan', planType: 'enlarged' }, 48),
    ).toBeNull()
  })

  describe('only the plan (no view title)', () => {
    /** Gridlines over the plan, running 10 mm past it to their bubbles. */
    const GRIDS = [
      ...[51.5, 134.5, 217.5, 300.5].map((x) => ({ a: { x, y: 40 }, b: { x, y: 270 } })),
      ...[51.5, 257.5].map((y) => ({ a: { x: 40, y }, b: { x: 312, y } })),
    ]
    /** A ruled table of 3 × 3 cells 40 × 18 mm (2 × 0.9 m at 1:50), text 7.5 mm high, its corner at (x, y). */
    const table = (page: DrawnPage, x: number, y: number) => {
      const runs = []
      for (let r = 0; r <= 3; r++) page.segment(x, y + r * 18, x + 120, y + r * 18, THIN)
      for (let c = 0; c <= 3; c++) page.segment(x + c * 40, y, x + c * 40, y + 54, THIN)
      for (let r = 0; r < 3; r++)
        for (let c = 0; c < 3; c++)
          runs.push(
            centredRun(
              c === 0 ? `LEVEL B${r + 1}` : `${r + c}`,
              x + c * 40 + 20,
              y + r * 18 + 5,
              7.5,
            ),
          )
      return runs
    }
    const read = (page: DrawnPage, runs: ReturnType<typeof centredRun>[], gridLines = GRIDS) =>
      regionPage({
        runs: [...NAMES, ...runs],
        linework: page.linework(),
        ratioAt: () => RATIO,
        openings: false,
        gridLines,
      })!

    it('reads rooms inside the gridlines, not from the table beside the plan', () => {
      const page = new DrawnPage()
      plan(page)
      const runs = table(page, 340, 120)
      const view = detectRooms({ pageId: 'p1', read: read(page, runs) }).views[0]
      expect(view.extent?.source).toBe('grids')
      expect(view.extent!.box.maxX).toBeLessThan(340)
      expect(view.rooms.map((room) => room.name).sort()).toEqual([
        'CONFERENCE',
        'CORRIDOR',
        'OFFICE',
        'STORAGE',
      ])
      expect(view.rooms.every((room) => room.seed.x < 320)).toBe(true)
      // Without gridlines: the largest cluster of linework, the plan.
      const bare = detectRooms({ pageId: 'p1', read: read(page, runs, []) }).views[0]
      expect(bare.extent?.source).toBe('linework')
      expect(bare.rooms).toHaveLength(4)
    })

    it("drops a table's cells inside the plan's extent, and a table the index found", () => {
      const page = new DrawnPage()
      plan(page)
      const runs = table(page, 340, 120)
      // Gridlines over the table too: only the cell rule keeps its cells out.
      const wide = [...GRIDS, { a: { x: 40, y: 110 }, b: { x: 465, y: 110 } }]
      const view = detectRooms({ pageId: 'p1', read: read(page, runs, wide) }).views[0]
      expect(view.rooms).toHaveLength(4)
      // The tables pass's box: its cells are an aside's.
      const tables = [{ minX: 339, minY: 119, maxX: 461, maxY: 175 }]
      const boxed = detectRooms({ pageId: 'p1', read: read(page, runs, wide), tables }).views[0]
      expect(boxed.rooms).toHaveLength(4)
      expect(boxed.asides).toContainEqual({ kind: 'table', box: tables[0] })
    })

    it("takes no legend's swatches for rooms", () => {
      const page = new DrawnPage()
      plan(page)
      // A framed legend under its heading: two swatches 32 × 22 mm (1.6 × 1.1 m) and their words.
      page.line(
        [
          [340, 100],
          [470, 100],
          [470, 200],
          [340, 200],
        ],
        THIN,
        true,
      )
      const runs = [centredRun('GARAGE LEGEND', 405, 190, 4)]
      for (const y of [150, 115]) {
        page.line(
          [
            [345, y],
            [377, y],
            [377, y + 22],
            [345, y + 22],
          ],
          THIN,
          true,
        )
        runs.push(centredRun('ACCESSIBLE PATHWAY', 420, y + 9, 2.5))
      }
      const wide = [...GRIDS, { a: { x: 40, y: 95 }, b: { x: 475, y: 95 } }]
      const view = detectRooms({ pageId: 'p1', read: read(page, runs, wide) }).views[0]
      expect(view.rooms.map((room) => room.name).sort()).toEqual([
        'CONFERENCE',
        'CORRIDOR',
        'OFFICE',
        'STORAGE',
      ])
      expect(view.asides.some((aside) => aside.kind === 'legend')).toBe(true)
      expect(view.rooms.some((room) => room.seed.x > 330)).toBe(false)
    })
  })
})
