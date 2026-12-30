import { describe, expect, it } from 'vitest'
import { hiddenMaskOf, hideableOrdinals } from '../../integrations/pdf/hidden-ops'
import type { PageLinework } from '../../integrations/pdf/linework'
import type { PdfTextRun } from '../../integrations/pdf/text'
import { SNAP_CLASS } from '../snap/snap-class'
import {
  presetGroup,
  SIMILAR_REASON_TEXT,
  similarIndex,
  similarIndexFrom,
  similarIndexKnown,
  similarInWindow,
  similarPageObjects,
  similarPageReason,
  similarToPick,
  similarWithout,
} from './similar'
import type { SimilarGroup } from './similar-types'
import { snapClassesOf } from './snap-classes'
import { centredRun, DrawnPage, framingPlan, run, withOrdinals } from './test-fixtures'
import {
  type BeamTag,
  beamLinesOf,
  placeBeams,
  type BeamObstacle,
  type PlacedBeam,
} from './beam-edges'
import { compareGrids } from './compare-grids'
import type { GridReading, GridsResult } from './grids'
import { PDF_DENSE_INK } from '../../config/pdf-policy'
import { denseInkOf } from './dense-ink'
import { drawingListIssues, drawingListRows, type SetSheet } from './drawing-list'
import { readSchedule } from './schedule'
import { supportsOfBeam } from './framing'

const THIN = { widthMm: 0.13, stroke: '#000000' }
const WALL = { widthMm: 0.5, stroke: '#000000' }
const RED = { widthMm: 0.13, stroke: '#ff0000' }

/** Per segment the class of its path. */
function classesOf(linework: PageLinework, byPath: readonly number[]): Uint8Array {
  const out = new Uint8Array(linework.segmentCount)
  const paths = linework.paths!
  byPath.forEach((klass, p) => {
    out.fill(klass, paths.firstSegment[p], paths.firstSegment[p] + paths.segmentCount[p])
  })
  return out
}

const LINE = SNAP_CLASS.line
const STRUCTURE = SNAP_CLASS.structure

describe('kind and pen', () => {
  const page = new DrawnPage()
    .segment(10, 10, 60, 10, THIN) // 0
    .segment(10, 20, 60, 20, THIN) // 1
    .segment(10, 30, 60, 30, RED) // 2
    .segment(10, 40, 60, 40, WALL) // 3
    .segment(10, 50, 60, 50, THIN) // 4: same pen, other kind
    .line(
      [
        [100, 10],
        [120, 10],
        [120, 20],
      ],
      THIN,
    ) // 5: same pen, other shape
  const linework = withOrdinals(page.linework())
  const classes = classesOf(linework, [LINE, LINE, LINE, LINE, STRUCTURE, LINE])
  const source = { linework, classes, runs: [] }

  it('finds the path under a point and groups by kind and pen', () => {
    const pick = similarToPick({ ...source, point: { x: 30, y: 10.2 }, reachMm: 0.5 })
    expect(pick.hit?.path).toBe(0)
    expect(pick.group?.paths.slice().sort()).toEqual([0, 1, 5])
    expect(pick.group?.kind).toBe('line')
    expect(pick.group?.count).toBe(3)
    expect(pick.group?.label).toBe('3 lines')
  })

  it('finds nothing out of reach', () => {
    const pick = similarToPick({ ...source, point: { x: 30, y: 15 }, reachMm: 0.5 })
    expect(pick).toMatchObject({ hit: null, group: null, reason: null })
  })

  it('any color widens, any width widens, neither crosses kinds', () => {
    const point = { x: 30, y: 10 }
    const color = similarToPick({ ...source, point, reachMm: 1, refine: { anyColor: true } })
    expect(color.group?.paths.slice().sort()).toEqual([0, 1, 2, 5])
    const width = similarToPick({ ...source, point, reachMm: 1, refine: { anyWidth: true } })
    expect(width.group?.paths.slice().sort()).toEqual([0, 1, 3, 5])
    const both = similarToPick({
      ...source,
      point,
      reachMm: 1,
      refine: { anyColor: true, anyWidth: true },
    })
    expect(both.group?.paths).not.toContain(4)
  })

  it('same shape narrows to strokes of the same length or form', () => {
    const point = { x: 30, y: 10 }
    const shape = similarToPick({ ...source, point, reachMm: 1, refine: { sameShape: true } })
    expect(shape.group?.paths.slice().sort()).toEqual([0, 1])
  })

  it('names a group the same for the same chips', () => {
    const a = similarToPick({ ...source, point: { x: 30, y: 10 }, reachMm: 1 })
    const b = similarToPick({ ...source, point: { x: 30, y: 20 }, reachMm: 1 })
    expect(a.group?.id).toBe(b.group?.id)
    expect(a.group?.id).toContain('0.13mm')
  })

  it('reuses one index for a page', () => {
    expect(similarIndex(source)).toBe(similarIndex(source))
    expect(similarIndex({ ...source, classes: classes.slice() })).not.toBe(similarIndex(source))
  })
})

describe('text', () => {
  const page = new DrawnPage().segment(0, 0, 1, 0, THIN)
  const a = run('NOTE ONE', 20, 20)
  const b = run('NOTE ONE', 20, 60)
  const c = run('OTHER', 20, 100)
  const big = run('NOTE ONE', 20, 140, 5)
  const linework = withOrdinals(page.linework(), [
    { run: a },
    { run: b },
    { run: c },
    { run: big },
    { run: run('RED', 80, 20), fill: '#ff0000' },
  ])
  const source = { linework, classes: classesOf(linework, [LINE]), runs: [a, b, c, big] }
  const point = { x: 22, y: 21 }

  it('kind and pen: font, size and color', () => {
    const pick = similarToPick({ ...source, point, reachMm: 1 })
    expect(pick.hit?.text).toBe(0)
    expect(pick.group?.texts.slice().sort()).toEqual([0, 1, 2])
    expect(pick.group?.kind).toBe('text')
  })

  it('same text narrows, any width takes other sizes', () => {
    const same = similarToPick({ ...source, point, reachMm: 1, refine: { sameText: true } })
    expect(same.group?.texts.slice().sort()).toEqual([0, 1])
    expect(same.group?.label).toBe('2 texts NOTE ONE')
    const any = similarToPick({ ...source, point, reachMm: 1, refine: { anyWidth: true } })
    expect(any.group?.texts).toContain(3)
    const color = similarToPick({ ...source, point, reachMm: 1, refine: { anyColor: true } })
    expect(color.group?.texts).toContain(4)
  })

  it('wins over a line through it', () => {
    const lined = new DrawnPage().segment(20, 21, 40, 21, THIN).linework()
    const through = withOrdinals(lined, [{ run: a }])
    const pick = similarToPick({
      linework: through,
      classes: classesOf(through, [LINE]),
      runs: [a],
      point,
      reachMm: 1,
    })
    expect(pick.hit?.text).toBe(0)
  })
})

describe('PDF layer', () => {
  it('splits a pen by layer where the file has layers', () => {
    const page = new DrawnPage()
      .segment(0, 0, 50, 0, THIN)
      .segment(0, 10, 50, 10, THIN)
      .segment(0, 20, 50, 20, THIN)
    const read = page.linework()
    const groups = [{ conditions: [], layerIds: ['A'] }]
    const linework = withOrdinals({
      ...read,
      groups,
      segmentGroups: Int32Array.of(0, 0, -1),
    })
    const source = { linework, classes: classesOf(linework, [LINE, LINE, LINE]), runs: [] }
    const point = { x: 10, y: 0 }
    const pick = similarToPick({ ...source, point, reachMm: 1, refine: { sameLayer: true } })
    expect(pick.group?.paths.slice().sort()).toEqual([0, 1])
    expect(pick.chips.sameLayer).toBe(true)
    const off = similarToPick({ ...source, point: { x: 10, y: 20 }, reachMm: 1 })
    expect(off.chips.sameLayer).toBe(false)
    expect(off.group?.paths.slice().sort()).toEqual([0, 1, 2])
  })

  it('leaves out a layer that is off', () => {
    const page = new DrawnPage().segment(0, 0, 50, 0, THIN).segment(0, 10, 50, 10, THIN)
    const read = page.linework()
    const groups = [{ conditions: [{ type: 'OCG' as const, id: 'A' }], layerIds: ['A'] }]
    const linework = withOrdinals({ ...read, groups, segmentGroups: Int32Array.of(0, -1) })
    const source = { linework, classes: classesOf(linework, [LINE, LINE]), runs: [] }
    const layerOn = (id: string) => id !== 'A'
    const pick = similarToPick({ ...source, layerOn, point: { x: 10, y: 10 }, reachMm: 1 })
    expect(pick.group?.paths).toEqual([1])
    expect(similarToPick({ ...source, layerOn, point: { x: 10, y: 0 }, reachMm: 1 }).hit).toBeNull()
  })
})

describe('windows', () => {
  const page = new DrawnPage()
    .segment(10, 10, 30, 10, THIN) // 0: in the window
    .segment(10, 200, 30, 200, THIN) // 1: same pen, far away
    .segment(10, 20, 30, 20, RED) // 2: in the window
    .segment(10, 210, 30, 210, RED) // 3
    .segment(10, 220, 30, 220, RED) // 4
    .segment(20, 30, 500, 30, WALL) // 5: crosses the window
  const linework = withOrdinals(page.linework())
  const source = { linework, classes: classesOf(linework, [LINE, LINE, LINE, LINE, LINE, LINE]) }
  const input = { ...source, runs: [] }
  const box = { minX: 0, minY: 0, maxX: 100, maxY: 100 }

  it('counts each group over the page, largest first', () => {
    const { groups } = similarInWindow({ ...input, box })
    expect(groups.map((group) => group.count)).toEqual([3, 2])
    expect(groups[0].paths.slice().sort()).toEqual([2, 3, 4])
  })

  it('Only in window counts what lies in it', () => {
    const { groups } = similarInWindow({ ...input, box, refine: { onlyInWindow: true } })
    expect(groups.map((group) => group.count)).toEqual([1, 1])
  })

  it('takes what touches the window only when crossing', () => {
    expect(similarInWindow({ ...input, box }).groups.flatMap((g) => g.paths)).not.toContain(5)
    expect(
      similarInWindow({ ...input, box, crossing: true }).groups.flatMap((g) => g.paths),
    ).toContain(5)
  })

  it('does not take a diagonal whose box only surrounds the window', () => {
    const diagonal = withOrdinals(new DrawnPage().segment(0, 0, 100, 100, THIN).linework())
    const groups = similarInWindow({
      linework: diagonal,
      classes: classesOf(diagonal, [LINE]),
      runs: [],
      box: { minX: 80, minY: 10, maxX: 90, maxY: 20 },
      crossing: true,
    }).groups
    expect(groups).toEqual([])
  })

  it('finds no group by what is hidden already', () => {
    const hidden = hiddenMaskOf([0, 2], linework.ordinalCount!)
    expect(similarInWindow({ ...input, box, hidden }).groups).toEqual([])
  })

  it('drops empty groups and finds nothing in empty paper', () => {
    expect(
      similarInWindow({ ...input, box: { minX: 700, minY: 700, maxX: 800, maxY: 800 } }).groups,
    ).toEqual([])
  })

  it('a pick honours Only in window with its window', () => {
    const pick = similarToPick({
      ...input,
      point: { x: 15, y: 20 },
      reachMm: 1,
      refine: { onlyInWindow: true },
      box,
    })
    expect(pick.group?.paths).toEqual([2])
  })
})

describe('dashed runs', () => {
  /** Dashes of `length` with `gap` along y = `y`, one path each, as one joined line. */
  function dashes(page: DrawnPage, y: number, from: number, count: number, length = 4, gap = 2) {
    const first = page.segmentCount
    for (let k = 0; k < count; k++) {
      const x = from + k * (length + gap)
      page.segment(x, y, x + length, y, WALL)
    }
    return [
      from,
      y,
      from + count * (length + gap) - gap,
      y,
      Array.from({ length: count }, (_, k) => first + k),
    ] as [number, number, number, number, number[]]
  }

  const page = new DrawnPage()
  const soffit = dashes(page, 10, 10, 8)
  const second = dashes(page, 20, 10, 6)
  // A wall face in the same pen, broken by columns: joined, but no dashes.
  const first = page.segmentCount
  page.segment(10, 40, 100, 40, WALL)
  page.segment(105, 40, 190, 40, WALL)
  page.segment(195, 40, 300, 40, WALL)
  const wall: [number, number, number, number, number[]] = [
    10,
    40,
    300,
    40,
    [first, first + 1, first + 2],
  ]
  page.segment(10, 60, 100, 60, WALL) // Solid, alone.
  const linework = withOrdinals(page.linework([soffit, second, wall]))
  const classes = new Uint8Array(linework.segmentCount).fill(STRUCTURE)
  const source = { linework, classes, runs: [] }

  it('takes dashes by their joined lines, not the walls in their pen', () => {
    const pick = similarToPick({ ...source, point: { x: 12, y: 10 }, reachMm: 0.5 })
    expect(pick.group?.label).toBe('2 dashed lines')
    expect(pick.group?.paths.length).toBe(14)
    expect(pick.hit?.paths.length).toBe(8)
  })

  it('leaves a wall broken by columns a wall', () => {
    const pick = similarToPick({ ...source, point: { x: 50, y: 40 }, reachMm: 0.5 })
    expect(pick.group?.label).toBe('4 structure lines')
  })

  it('picks a dashed line in a gap', () => {
    const pick = similarToPick({ ...source, point: { x: 15, y: 10 }, reachMm: 0.5 })
    expect(pick.group?.label).toBe('2 dashed lines')
  })

  it('same shape tells dash patterns apart', () => {
    const drawn = new DrawnPage()
    const a = dashes(drawn, 10, 10, 8, 4, 2)
    const b = dashes(drawn, 30, 10, 8, 8, 3)
    const two = withOrdinals(drawn.linework([a, b]))
    const input = { linework: two, classes: new Uint8Array(two.segmentCount), runs: [] }
    const point = { x: 12, y: 10 }
    expect(similarToPick({ ...input, point, reachMm: 1 }).group?.count).toBe(2)
    expect(
      similarToPick({ ...input, point, reachMm: 1, refine: { sameShape: true } }).group?.count,
    ).toBe(1)
  })

  it('takes a path with a real dash without a joined line', () => {
    const drawn = new DrawnPage().segment(10, 10, 100, 10, { ...THIN, dashed: true })
    const one = withOrdinals(drawn.linework())
    const pick = similarToPick({
      linework: one,
      classes: classesOf(one, [LINE]),
      runs: [],
      point: { x: 50, y: 10 },
      reachMm: 1,
    })
    expect(pick.group?.label).toBe('1 dashed line')
  })
})

describe('whole objects', () => {
  /** A frame around `ST 1` with a line and a mark that touch only the text under it. */
  function taggedPlan() {
    const page = new DrawnPage()
    page.line(
      [
        [40, 40],
        [60, 40],
      ],
      WALL,
    ) // 0: a wall, away
    page.line(
      [
        [100, 50],
        [120, 50],
      ],
      THIN,
    ) // 1: a tag's line
    page.line(
      [
        [120, 49],
        [120, 51],
      ],
      THIN,
    ) // 2: its mark
    page.line(
      [
        [104, 54.5],
        [116, 54.5],
        [116, 59.5],
        [104, 59.5],
      ],
      THIN,
      true,
    ) // 3: the frame
    page.line(
      [
        [300, 100],
        [320, 100],
      ],
      THIN,
    ) // 4: a plain line of the frame's pen
    const level = run('245', 104, 51)
    const name = run('ST 1', 106, 55.7)
    const items = [
      { run: level, after: 2 },
      { run: name, after: 2 },
    ]
    return { page, runs: [level, name], items }
  }

  it('a tag takes its frame, its leader and what it drew with it', () => {
    const { page, runs, items } = taggedPlan()
    const linework = withOrdinals(page.linework(), items)
    const classes = classesOf(linework, [STRUCTURE, LINE, LINE, SNAP_CLASS.annotation, LINE])
    const pick = similarToPick({
      linework,
      classes,
      runs,
      point: { x: 108, y: 58 },
      reachMm: 1,
    })
    expect(pick.group?.kind).toBe('tag')
    expect(pick.hit?.paths.slice().sort()).toEqual([1, 2, 3])
    expect(pick.hit?.texts.slice().sort()).toEqual([0, 1])
  })

  it('leaves a wall stub lying under a frame, drawn elsewhere in the list', () => {
    const page = new DrawnPage()
    page.segment(103, 52, 104, 52, THIN) // 0: a stub of the plan, inside the frame's box
    for (let k = 0; k < 60; k++) page.segment(300, k, 320, k, THIN)
    page.line(
      [
        [100, 50],
        [116, 50],
        [116, 58],
        [100, 58],
      ],
      THIN,
      true,
    )
    const frame = page.linework().paths!.count - 1
    const label = run('ST 1', 106, 53)
    const linework = withOrdinals(page.linework(), [{ run: label, after: frame }])
    const pick = similarToPick({
      linework,
      classes: new Uint8Array(linework.segmentCount).fill(LINE),
      runs: [label],
      point: { x: 108, y: 54 },
      reachMm: 0.5,
    })
    expect(pick.group?.kind).toBe('tag')
    expect(pick.hit?.paths).toEqual([frame])
  })

  it('a leader next to its text makes a tag; a stroke under it does not', () => {
    const page = new DrawnPage()
    page.line(
      [
        [100, 49.5],
        [112, 49.5],
        [130, 70],
      ],
      THIN,
    )
    page.segment(100, 89.5, 130, 89.5, THIN)
    const tag = run('C-B', 100, 50)
    const note = run('NOTES', 100, 90)
    const linework = withOrdinals(page.linework(), [
      { run: tag, after: 0 },
      { run: note, after: 1 },
    ])
    const source = { linework, classes: classesOf(linework, [LINE, LINE]), runs: [tag, note] }
    const leader = similarToPick({ ...source, point: { x: 102, y: 51 }, reachMm: 0.5 })
    expect(leader.group?.kind).toBe('tag')
    expect(leader.hit?.paths).toEqual([0])
    const underlined = similarToPick({ ...source, point: { x: 102, y: 91 }, reachMm: 0.5 })
    expect(underlined.group?.kind).toBe('text')
  })

  it('a tag ringed by separate strokes takes them', () => {
    const page = new DrawnPage()
    page.segment(102, 49, 110, 49, THIN)
    page.arc(110, 52, 3, -90, 180, { pieces: 6, style: THIN })
    page.segment(110, 55, 102, 55, THIN)
    page.arc(102, 52, 3, 90, 180, { pieces: 6, style: THIN })
    const tag = centredRun('MT9', 106, 52, 4)
    const linework = withOrdinals(page.linework(), [{ run: tag, after: 3 }])
    const pick = similarToPick({
      linework,
      classes: classesOf(linework, [LINE, LINE, LINE, LINE]),
      runs: [tag],
      point: { x: 106, y: 52 },
      reachMm: 0.5,
    })
    expect(pick.group?.kind).toBe('tag')
    expect(pick.hit?.paths.slice().sort()).toEqual([0, 1, 2, 3])
  })

  it('no tag takes a wall, a frame of structure stays structure', () => {
    const page = new DrawnPage()
    page.line(
      [
        [100, 50],
        [112, 50],
        [112, 60],
        [100, 60],
      ],
      WALL,
      true,
    )
    const label = run('C1', 104, 54)
    const linework = withOrdinals(page.linework(), [{ run: label, after: 0 }])
    const pick = similarToPick({
      linework,
      classes: classesOf(linework, [STRUCTURE]),
      runs: [label],
      point: { x: 106, y: 55 },
      reachMm: 0.5,
    })
    expect(pick.group?.kind).toBe('text')
    expect(pick.hit?.paths).toEqual([])
  })

  it('a dimension takes its line, ticks and text; a gridline its line, bubble and label', () => {
    const { linework: read, runs } = framingPlan()
    const texts = runs.map((item) => ({ run: item }))
    const linework = withOrdinals(read, texts)
    const classes = snapClassesOf(linework, { runs })
    const source = { linework, classes, runs }
    const grid = similarToPick({ ...source, point: { x: 50, y: 120 }, reachMm: 0.5 })
    expect(grid.group?.kind).toBe('grid')
    expect(grid.group?.label).toBe('5 gridlines')
    // The label "1" and the circle go with the line.
    expect(grid.hit?.texts.map((t) => linework.texts!.strings[t])).toEqual(['1'])
    expect(grid.hit?.paths.length).toBeGreaterThanOrEqual(2)
    const circle = grid.hit!.paths.some(
      (p) => linework.segmentArcs[paths(linework).firstSegment[p]] >= 0,
    )
    expect(circle).toBe(true)
    const dims = presetGroup({ ...source, preset: 'dimensions' }).group!
    expect(dims.kind).toBe('dimension')
    expect(dims.count).toBeGreaterThanOrEqual(3)
    expect(dims.texts.length).toBeGreaterThanOrEqual(3)
    expect(dims.paths.length).toBeGreaterThanOrEqual(3)
  })

  it('dimensions sharing one text item all take it, its centre between their words', () => {
    const { linework: read, runs } = framingPlan()
    const lengths = runs.filter((item) => /'/.test(item.text))
    const [first, second] = lengths
    const box = {
      minX: Math.min(first.boxMm.minX, second.boxMm.minX),
      minY: Math.min(first.boxMm.minY, second.boxMm.minY),
      maxX: Math.max(first.boxMm.maxX, second.boxMm.maxX),
      maxY: Math.max(first.boxMm.maxY, second.boxMm.maxY),
    }
    const centre = (box.minX + box.maxX) / 2
    expect(centre).toBeGreaterThan(first.boxMm.maxX)
    expect(centre).toBeLessThan(second.boxMm.minX)
    const shared = { ...first, text: `${first.text}${second.text}`, boxMm: box }
    const items = [...runs.filter((item) => item !== first && item !== second), shared].map(
      (item) => ({ run: item }),
    )
    const linework = withOrdinals(read, items)
    const source = { linework, classes: snapClassesOf(linework, { runs }), runs }
    const alone = withOrdinals(
      read,
      runs.map((item) => ({ run: item })),
    )
    const separate = presetGroup({
      linework: alone,
      classes: snapClassesOf(alone, { runs }),
      runs,
      preset: 'dimensions',
    }).group!
    const dims = presetGroup({ ...source, preset: 'dimensions' }).group!
    expect(dims.texts).toContain(items.length - 1)
    expect(dims.count).toBe(separate.count)
    expect(dims.paths.length).toBe(separate.paths.length)
  })

  it('a length with no line of its own stays text', () => {
    const page = new DrawnPage().segment(0, 0, 1, 0, THIN)
    const lone = run(`12'-0"`, 100, 100)
    const linework = withOrdinals(page.linework(), [{ run: lone }])
    const pick = similarToPick({
      linework,
      classes: classesOf(linework, [LINE]),
      runs: [lone],
      point: { x: 102, y: 101 },
      reachMm: 0.5,
    })
    expect(pick.group?.kind).toBe('text')
  })

  it('a gridline leaves a wall lying on it', () => {
    const { linework: read, runs } = framingPlan({
      extra: (page) => {
        page.segment(50, 60, 50, 190, { widthMm: 0.5, stroke: '#808080' })
      },
    })
    const linework = withOrdinals(
      read,
      runs.map((item) => ({ run: item })),
    )
    const classes = snapClassesOf(linework, { runs })
    const grids = presetGroup({ linework, classes, runs, preset: 'grids' }).group!
    const pens = new Set(
      grids.paths.map((p) => paths(linework).styles[paths(linework).style[p]].stroke),
    )
    expect(pens).not.toContain('#808080')
  })
})

const paths = (linework: PageLinework) => linework.paths!

describe('what will really hide', () => {
  it('leaves out a path that clips, and counts without it', () => {
    const page = new DrawnPage().segment(0, 0, 50, 0, THIN).segment(0, 10, 50, 10, THIN)
    const linework = withOrdinals(page.linework(), [], [1])
    const classes = classesOf(linework, [LINE, LINE])
    const pick = similarToPick({ linework, classes, runs: [], point: { x: 10, y: 0 }, reachMm: 1 })
    expect(pick.group?.paths).toEqual([0])
    expect(pick.group?.count).toBe(1)
    const none = similarToPick({ linework, classes, runs: [], point: { x: 10, y: 10 }, reachMm: 1 })
    expect(none.group?.paths).toEqual([0])
  })

  it('takes a chain whole, and no chain that cannot hide whole', () => {
    const page = new DrawnPage().segment(0, 0, 1, 0, THIN)
    const a = run('AB', 20, 20)
    const b = run('CD', 28, 20)
    const c = run('EF', 20, 40)
    const d = run('GH', 28, 40)
    const e = run('AB', 60, 20)
    const linework = withOrdinals(page.linework(), [
      { run: a },
      { run: b, chained: true },
      { run: c, clips: true },
      { run: d, chained: true },
      { run: e },
    ])
    const classes = classesOf(linework, [LINE])
    const pick = similarToPick({
      linework,
      classes,
      runs: [],
      point: { x: 21, y: 21 },
      reachMm: 0.5,
    })
    expect(pick.group?.texts.slice().sort()).toEqual([0, 1, 4])
    expect(pick.group?.count).toBe(2)
    expect(hideableOrdinals(linework, pick.group!).length).toBe(3)
  })

  it('gives what a mask takes, on every preset', () => {
    const { linework: read, runs } = framingPlan()
    const linework = withOrdinals(
      read,
      runs.map((item) => ({ run: item })),
    )
    const classes = snapClassesOf(linework, { runs })
    for (const preset of ['dimensions', 'grids', 'tags-text', 'hatch', 'structure-only'] as const) {
      const group: SimilarGroup | null = presetGroup({ linework, classes, runs, preset }).group
      if (!group) continue
      expect(new Set(hideableOrdinals(linework, group)).size).toBe(
        group.paths.length + group.texts.length,
      )
    }
  })

  it('leaves out what is hidden already, and does not pick it', () => {
    const page = new DrawnPage().segment(0, 0, 50, 0, THIN).segment(0, 10, 50, 10, THIN)
    const linework = withOrdinals(page.linework())
    const classes = classesOf(linework, [LINE, LINE])
    const hidden = hiddenMaskOf([0], linework.ordinalCount!)
    const source = { linework, classes, runs: [], hidden }
    expect(similarToPick({ ...source, point: { x: 10, y: 0 }, reachMm: 1 }).hit).toBeNull()
    const pick = similarToPick({ ...source, point: { x: 10, y: 10 }, reachMm: 1 })
    expect(pick.group?.paths).toEqual([1])
    expect(pick.group?.count).toBe(1)
  })

  it('a path of mostly other ink stays out of an object it only touches', () => {
    // One path: a long wall run, and a short stroke of a gridline's pen on the gridline.
    const { linework: read, runs } = framingPlan({
      extra: (page) => {
        page.line(
          [
            [50, 150],
            [50, 149],
            [260, 149],
          ],
          { widthMm: 0.25, stroke: '#000000' },
        )
      },
    })
    const linework = withOrdinals(
      read,
      runs.map((item) => ({ run: item })),
    )
    const classes = snapClassesOf(linework, { runs })
    const last = paths(linework).count - 1
    const grids = presetGroup({ linework, classes, runs, preset: 'grids' }).group!
    expect(grids.paths).not.toContain(last)
  })
})

describe('white masks', () => {
  function masked(fill: string, box: [number, number, number, number]) {
    const page = new DrawnPage().segment(0, 0, 1, 0, THIN)
    const [x0, y0, x1, y1] = box
    page.fill(
      [
        [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
        ],
      ],
      fill,
    )
    const words = 'A NOTE TOO LONG TO BE ANY TAG'
    const text = run(words, 100, 100)
    const other = run(words, 100, 200)
    const linework = withOrdinals(page.linework(), [{ run: text, after: 1 }, { run: other }])
    return { linework, classes: new Uint8Array(linework.segmentCount), runs: [text, other] }
  }

  it('go with the text drawn over them', () => {
    const source = masked('#ffffff', [99, 99, 150, 104])
    const pick = similarToPick({ ...source, point: { x: 101, y: 101 }, reachMm: 0.5 })
    expect(pick.group?.paths).toEqual([1])
    expect(pick.group?.texts.length).toBe(2)
  })

  it('stay when they are a sheet, not a mask', () => {
    const source = masked('#ffffff', [0, 0, 800, 600])
    const pick = similarToPick({ ...source, point: { x: 101, y: 101 }, reachMm: 0.5 })
    expect(pick.group?.paths).toEqual([])
  })

  it('stay when they lie elsewhere or are drawn in a color', () => {
    const elsewhere = masked('#ffffff', [300, 300, 320, 310])
    expect(
      similarToPick({ ...elsewhere, point: { x: 101, y: 101 }, reachMm: 0.5 }).group?.paths,
    ).toEqual([])
    const grey = masked('#808080', [99, 99, 150, 104])
    expect(
      similarToPick({ ...grey, point: { x: 101, y: 101 }, reachMm: 0.5 }).group?.paths,
    ).toEqual([])
  })

  it('never answer a pick', () => {
    const source = masked('#ffffff', [99, 99, 150, 110])
    const pick = similarToPick({ ...source, point: { x: 149, y: 109 }, reachMm: 0.2 })
    expect(pick.hit).toBeNull()
  })
})

describe('fills', () => {
  it('a point inside a fill picks it, the smallest first', () => {
    const page = new DrawnPage()
    page.fill([
      [
        [0, 0],
        [100, 0],
        [100, 100],
        [0, 100],
      ],
    ])
    page.fill([
      [
        [40, 40],
        [60, 40],
        [60, 60],
        [40, 60],
      ],
    ])
    const linework = withOrdinals(page.linework())
    const classes = classesOf(linework, [STRUCTURE, STRUCTURE])
    const pick = similarToPick({ linework, classes, runs: [], point: { x: 50, y: 50 }, reachMm: 1 })
    expect(pick.hit?.path).toBe(1)
  })
})

describe('presets', () => {
  const { linework: read, runs } = framingPlan({
    extra: (page, added) => {
      page.hatch(200, 20, 30, 8, 2)
      page.line(
        [
          [300, 300],
          [320, 300],
          [320, 310],
          [300, 310],
        ],
        { widthMm: 0.13, stroke: '#000000' },
        true,
      )
      added.push(run('T1', 305, 303))
      page.segment(40, 40, 170, 40, { widthMm: 1, stroke: '#000000' })
    },
  })
  const linework = withOrdinals(
    read,
    runs.map((item) => ({ run: item })),
  )
  const classes = snapClassesOf(linework, { runs })
  const source = { linework, classes, runs }

  it('answers without the runs, from the painted text', () => {
    const answer = presetGroup({ linework, classes, preset: 'grids' })
    expect(answer.group?.label).toBe('5 gridlines')
  })

  it('gives one labelled group each', () => {
    expect(presetGroup({ ...source, preset: 'dimensions' }).group?.kind).toBe('dimension')
    expect(presetGroup({ ...source, preset: 'grids' }).group?.label).toBe('5 gridlines')
    expect(presetGroup({ ...source, preset: 'hatch' }).group?.kind).toBe('hatch')
    expect(presetGroup({ ...source, preset: 'tags-text' }).group?.texts.length).toBeGreaterThan(0)
  })

  it('hide tags and text leaves dimensions and bubbles their text', () => {
    const tags = presetGroup({ ...source, preset: 'tags-text' }).group!
    const dims = presetGroup({ ...source, preset: 'dimensions' }).group!
    const grids = presetGroup({ ...source, preset: 'grids' }).group!
    for (const t of [...dims.texts, ...grids.texts]) expect(tags.texts).not.toContain(t)
  })

  it('structure only takes all but structure, and leaves gridlines whole', () => {
    const answer = presetGroup({ ...source, preset: 'structure-only' })
    const grids = presetGroup({ ...source, preset: 'grids' }).group!
    expect(answer.group?.kind).toBe('structure')
    for (const p of grids.paths) expect(answer.group?.paths).not.toContain(p)
    for (const t of grids.texts) expect(answer.group?.texts).not.toContain(t)
  })

  it('structure only takes sheet furniture: the plan names no exemption', () => {
    const page = new DrawnPage().segment(0, 0, 100, 0, WALL).segment(0, 10, 100, 10, WALL)
    const furniture = withOrdinals(page.linework())
    const group = presetGroup({
      linework: furniture,
      classes: classesOf(furniture, [STRUCTURE, SNAP_CLASS.furniture]),
      runs: [],
      preset: 'structure-only',
    }).group
    expect(group?.paths).toEqual([1])
  })

  it('structure only keeps plain lines where the classes name too little structure', () => {
    const page = new DrawnPage()
      .segment(0, 0, 500, 0, THIN)
      .segment(0, 10, 500, 10, THIN)
      .segment(0, 20, 50, 20, WALL)
      .segment(600, 0, 620, 0, RED)
    const lines = withOrdinals(page.linework())
    const answer = presetGroup({
      linework: lines,
      classes: classesOf(lines, [LINE, LINE, STRUCTURE, SNAP_CLASS.annotation]),
      runs: [],
      preset: 'structure-only',
    })
    expect(answer.linesKept).toBe(true)
    expect(answer.group?.paths).toEqual([3])
  })

  it('answers a page that holds none with no group', () => {
    const empty = withOrdinals(new DrawnPage().segment(0, 0, 10, 0).linework())
    expect(
      presetGroup({
        linework: empty,
        classes: classesOf(empty, [LINE]),
        runs: [],
        preset: 'hatch',
      }),
    ).toEqual({ group: null, reason: null })
  })
})

describe('a page that cannot be matched', () => {
  const page = new DrawnPage().segment(0, 0, 50, 0, THIN)
  const read = page.linework()
  const point = { x: 10, y: 0 }
  const box = { minX: 0, minY: -5, maxX: 50, maxY: 5 }

  function expectReason(linework: PageLinework, classes: Uint8Array, reason: string) {
    const source = { linework, classes, runs: [] as PdfTextRun[] }
    expect(similarToPick({ ...source, point, reachMm: 1 })).toMatchObject({
      hit: null,
      group: null,
      reason,
    })
    expect(similarInWindow({ ...source, box })).toMatchObject({ groups: [], reason })
    expect(presetGroup({ ...source, preset: 'grids' })).toEqual({ group: null, reason })
    expect(SIMILAR_REASON_TEXT[reason as keyof typeof SIMILAR_REASON_TEXT]).toBeTruthy()
  }

  it('has no ordinals', () => {
    expectReason(read, new Uint8Array(read.segmentCount), 'no-ordinals')
  })

  it('is too dense', () => {
    const dense = { ...withOrdinals(read), tooDense: true }
    expectReason(dense, new Uint8Array(0), 'too-dense')
  })

  it('has no classes for this reading', () => {
    expectReason(withOrdinals(read), new Uint8Array(0), 'no-classes')
  })

  it('still answers when a reader fails, by kind and pen', () => {
    const linework = withOrdinals(read)
    const failed: string[] = []
    const broken = run('12', 100, 100)
    // A run whose direction cannot be read breaks the phrase reader.
    Object.defineProperty(broken, 'startMm', {
      get() {
        throw new Error('broken run')
      },
    })
    const index = similarIndex(
      { linework, classes: classesOf(linework, [LINE]), runs: [broken] },
      { failed: (name) => failed.push(name) },
    )
    expect(index.reason).toBeNull()
    expect(failed.length).toBeGreaterThan(0)
    expect(similarToPick({ index, point, reachMm: 1 }).group?.label).toBe('1 line')
  })
})

describe('a page read elsewhere, and matches left out (HS-4)', () => {
  const page = new DrawnPage()
    .segment(10, 10, 60, 10, THIN)
    .segment(10, 20, 60, 20, THIN)
    .segment(10, 30, 60, 30, THIN)
    .segment(10, 40, 60, 40, WALL)
  const linework = withOrdinals(page.linework(), [{ run: run('NOTE', 100, 100) }])
  const classes = classesOf(linework, [LINE, LINE, LINE, LINE])
  const source = { linework, classes, runs: [] }

  it('answers from objects read elsewhere as from its own, and reads the page no more', () => {
    const whole = similarIndex({ ...source, classes: classes.slice() })
    const objects = whole.page!.objects
    const taken = { ...source, linework: { ...linework } }
    expect(similarIndexKnown(taken)).toBeNull()
    const index = similarIndexFrom(taken, structuredClone(objects))
    expect(similarIndexKnown(taken)).toBe(index)
    expect(similarIndex(taken)).toBe(index)
    const asked = { point: { x: 30, y: 10.1 }, reachMm: 0.5 }
    expect(similarToPick({ index, ...asked }).group).toEqual(
      similarToPick({ index: whole, ...asked }).group,
    )
  })

  it('gives a page’s reason without reading it', () => {
    expect(similarPageReason(source)).toBeNull()
    expect(similarPageReason({ ...source, classes: new Uint8Array(1) })).toBe('no-classes')
    expect(
      similarPageReason({ ...source, linework: { ...linework, ordinalCount: undefined } }),
    ).toBe('no-ordinals')
    expect(similarPageReason({ ...source, linework: { ...linework, tooDense: true } })).toBe(
      'too-dense',
    )
  })

  it('reads the page’s objects without the page’s own runs', () => {
    expect(similarPageObjects({ linework, classes }).count).toBeGreaterThan(0)
  })

  it('takes a false match out, counts and names the rest, and takes nothing else', () => {
    const index = similarIndex(source)
    const { group, hit } = similarToPick({ index, point: { x: 30, y: 20.1 }, reachMm: 0.5 })
    expect(group?.label).toBe('3 lines')
    const less = similarWithout({ index, group: group!, left: [hit!] })
    expect(less?.label).toBe('2 lines')
    expect(less?.count).toBe(2)
    expect(less?.paths.slice().sort()).toEqual([0, 2])
    expect(less?.id).not.toBe(group?.id)
    expect(similarWithout({ index, group: group!, left: [hit!] })?.id).toBe(less?.id)
  })

  it('leaves a group as it is when the match left out is not in it', () => {
    const index = similarIndex(source)
    const thin = similarToPick({ index, point: { x: 30, y: 10.1 }, reachMm: 0.5 })
    const wall = similarToPick({ index, point: { x: 30, y: 40.1 }, reachMm: 0.5 })
    expect(similarWithout({ index, group: thin.group!, left: [wall.hit!] })).toBe(thin.group)
    expect(similarWithout({ index, group: wall.group!, left: [wall.hit!] })).toBeNull()
  })

  it('says which chips mean something for what a window holds', () => {
    const index = similarIndex(source)
    const lines = similarInWindow({ index, box: { minX: 0, minY: 0, maxX: 70, maxY: 50 } })
    expect(lines.chips).toEqual({ sameText: false, sameShape: true, sameLayer: false })
    const text = similarInWindow({ index, box: { minX: 90, minY: 90, maxX: 130, maxY: 110 } })
    expect(text.chips).toEqual({ sameText: true, sameShape: false, sameLayer: false })
  })
})

describe('beam-edges', () => {
  const W = 2.12 // 8" at 1:96
  const tag = (mark: string, x: number, y: number, angleDeg = 0): BeamTag => ({
    id: `${mark}@${x},${y}`,
    mark,
    boxMm: { minX: x - 2, minY: y - 1, maxX: x + 2, maxY: y + 1 },
    ...(angleDeg ? { angleDeg } : {}),
    widthMm: W * 96,
    depthMm: 1066.8,
    ratio: 96,
  })

  /** Two long edges at y 100, a beam from x 0 to 300 under columns at x 100 and 200. */
  function plan(options: { fill?: boolean; rectangles?: boolean; flushColumn?: boolean }) {
    const page = new DrawnPage()
    page.segment(0, 100, 300, 100)
    page.segment(0, 100 + W, 300, 100 + W)
    // Columns: 2.2 wide, from the beam's top edge (flush) or past both edges.
    for (const x of [100, 200]) {
      const y0 = options.flushColumn ? 100 - 5 : 98
      const y1 = options.flushColumn ? 100 + W : 105
      page.fill(
        [
          [
            [x - 1.1, y0],
            [x + 1.1, y0],
            [x + 1.1, y1],
            [x - 1.1, y1],
          ],
        ],
        '#c0c0c0',
      )
    }
    for (const [a, b] of [
      [0, 98.9],
      [101.1, 198.9],
      [201.1, 300],
    ]) {
      const ring: [number, number][] = [
        [a, 100],
        [b, 100],
        [b, 100 + W],
        [a, 100 + W],
      ]
      if (options.fill) page.fill([ring], '#e0e0e0')
      if (options.rectangles) page.line(ring, {}, true)
    }
    return page.linework()
  }

  describe('beam edges on hand-drawn linework', () => {
    for (const [label, options] of [
      ['a beam filled between its columns', { fill: true }],
      ['a beam drawn as closed rectangles', { rectangles: true }],
      ['a column flush with one edge', { flushColumn: true }],
    ] as const)
      it(`cuts at the columns only: ${label}`, () => {
        const { lines, obstacles } = beamLinesOf(plan(options))
        const placed = placeBeams([tag('VB1', 150, 104)], lines, obstacles)
        expect(placed.unplaced).toEqual([])
        const [beam] = placed.beams
        expect(beam.from.x).toBeCloseTo(101.1, 1)
        expect(beam.to.x).toBeCloseTo(198.9, 1)
        expect(beam.cut).toEqual({ start: true, end: true })
      })

    it('takes the nearer of two beams of one width', () => {
      const page = new DrawnPage()
      for (const y of [100, 110]) {
        page.segment(0, y, 300, y)
        page.segment(0, y + W, 300, y + W)
      }
      const { lines, obstacles } = beamLinesOf(page.linework())
      const placed = placeBeams([tag('VB1', 60, 104.5), tag('VB2', 240, 108.4)], lines, obstacles)
      expect(placed.beams.map((beam) => [beam.mark, Number(beam.from.y.toFixed(2))])).toEqual([
        ['VB1', 101.06],
        ['VB2', 111.06],
      ])
      expect(placed.overlaps).toEqual([])
    })
  })
})

describe('compare-grids', () => {
  /** A page's grids: vertical lines at the given paper x positions, horizontal at y. */
  function page(
    xs: Record<string, number>,
    ys: Record<string, number> = {},
    duplicates: string[] = [],
  ): GridsResult {
    const grid = (
      name: string,
      start: { x: number; y: number },
      end: { x: number; y: number },
    ): GridReading => ({
      name,
      start,
      end,
      bubbles: 'end',
      bubbleCentres: [end],
      bubbleRadiusMm: 4,
      text: name,
      lineFound: true,
      confidence: 'high',
    })
    const vertical = Object.entries(xs).map(([n, x]) => grid(n, { x, y: 0 }, { x, y: 100 }))
    const horizontal = Object.entries(ys).map(([n, y]) => grid(n, { x: 0, y }, { x: 100, y }))
    const families = [
      { angleRad: Math.PI / 2, names: vertical.map((g) => g.name), spacings: [] },
      ...(horizontal.length
        ? [{ angleRad: 0, names: horizontal.map((g) => g.name), spacings: [] }]
        : []),
    ]
    return { grids: [...vertical, ...horizontal], families, origin: null, skipped: [], duplicates }
  }

  describe('grids compared across sheets (IL-42 compare_grids)', () => {
    it('aligns on shared names and reports the spacings that differ', () => {
      // Architectural at 1/8" (96): 3.5 at 75 mm; structural at 1/16" (192): 3.5 at 40 mm (7680 mm vs 7200 mm from 3).
      const arch = page({ '3': 0, '3.5': 75, '4': 100 }, { A: 100, B: 50 })
      const struct = page({ '3': 0, '3.5': 40, '4': 50 }, { A: 50, B: 25 })
      const result = compareGrids([
        { page: 'A2.20', grids: arch, ratio: 96 },
        { page: 'S2.09', grids: struct, ratio: 192 },
      ])
      expect(result.shared).toEqual(['3', '3.5', '4', 'A', 'B'])
      expect(
        result.spacings.map((s) => [s.from, s.to, Math.round(s.differenceMm), s.differs]),
      ).toEqual([
        ['3', '3.5', 480, true],
        ['3.5', '4', 480, true],
        ['A', 'B', 0, false],
      ])
      expect(result.spacings[0].values).toEqual([
        { page: 'A2.20', spacingMm: 7200 },
        { page: 'S2.09', spacingMm: 7680 },
      ])
      expect(result.partial).toEqual([])
    })

    it('lists names some pages lack, pages without a scale and repeated names', () => {
      const result = compareGrids(
        [
          { page: 'p1', grids: page({ '1': 0, '2': 50, '2.5': 60, '3': 100 }), ratio: 100 },
          { page: 'p2', grids: page({ '1': 0, '2': 50, '3': 100 }, {}, ['2']), ratio: 100 },
          { page: 'p3', grids: page({ '1': 0, '2': 50 }), ratio: null },
        ],
        10,
      )
      expect(result.partial).toEqual([
        { name: '2.5', pages: ['p1'] },
        { name: '3', pages: ['p1', 'p2'] },
      ])
      expect(result.spacings.map((s) => [s.from, s.to, s.differs])).toEqual([
        ['1', '2', false],
        ['2', '3', false],
      ])
      expect(result.unscaled).toEqual(['p3'])
      expect(result.ambiguous).toEqual([{ page: 'p2', names: ['2'] }])
    })
  })
})

describe('dense-ink', () => {
  function scribble(page: DrawnPage, x: number, y: number, strokes: number) {
    for (let i = 0; i < strokes; i++) {
      const px = x + (i % 100) * 0.1
      const py = y + Math.floor(i / 100) * 0.1
      page.segment(px, py, px + 0.5, py + 0.2)
    }
  }

  describe('denseInkOf', () => {
    it('finds a patch of fine strokes with its extent', () => {
      const page = new DrawnPage()
      scribble(page, 100, 100, PDF_DENSE_INK.minSegments)
      const [ink, ...rest] = denseInkOf(page.linework())
      expect(rest).toEqual([])
      expect(ink.segments).toBe(PDF_DENSE_INK.minSegments)
      expect(ink.boxMm.minX).toBeLessThanOrEqual(100)
      expect(ink.boxMm.maxX).toBeGreaterThanOrEqual(110)
    })
    it('leaves ordinary detail and long lines alone', () => {
      const page = new DrawnPage()
      scribble(page, 100, 100, PDF_DENSE_INK.minSegments - 1)
      for (let i = 0; i < 5000; i++) page.segment(200, 200 + i * 0.01, 300, 200 + i * 0.01)
      expect(denseInkOf(page.linework())).toEqual([])
    })
  })
})

describe('drawing-list', () => {
  /* A drawing list read against the sheets found (the meta role). */

  const LIST = readSchedule('DRAWING LIST', [
    ['SHEET NO.', 'SHEET TITLE', '100% SD', '95% DD'],
    ['S0.01', 'GENERAL NOTES', 'X', 'X'],
    ['S2.01', 'FOUNDATION PLAN', 'X', 'X'],
    ['S2.02-R', 'LEVEL 2 REINFORCING PLAN', 'X', 'X'],
    ['S4.01', 'COLUMN SCHEDULE', 'X', ''],
    ['S5.01', 'CONCRETE DETAILS', '', 'X'],
  ])

  const sheet = (number: string, title: string | null, page = number): SetSheet => ({
    documentId: 'pdf',
    pageId: page,
    number,
    title,
  })

  describe('drawing lists (DI-10)', () => {
    it('reads sheet numbers, titles and the current issue (the last issue column)', () => {
      expect(LIST.kind).toBe('drawing-list')
      expect(LIST.keyColumn).toBe('SHEET NO.')
      expect(drawingListRows(LIST).map((row) => [row.number, row.title, row.issued])).toEqual([
        ['S0.01', 'GENERAL NOTES', true],
        ['S2.01', 'FOUNDATION PLAN', true],
        ['S2.02-R', 'LEVEL 2 REINFORCING PLAN', true],
        ['S4.01', 'COLUMN SCHEDULE', false],
        ['S5.01', 'CONCRETE DETAILS', true],
      ])
    })

    it('finds listed sheets missing, sheets of a listed series unlisted, and titles that differ', () => {
      const issues = drawingListIssues(drawingListRows(LIST), [
        sheet('S0.01', 'GENERAL NOTES'),
        // A title read short is no difference; "S2.02R" is "S2.02-R".
        sheet('S2.01', 'FOUNDATION'),
        sheet('S2.02R', 'LEVEL 2 REINFORCING PLAN'),
        sheet('S2.03', 'LEVEL 3 FRAMING PLAN'),
        sheet('S5.01', 'WOOD DETAILS'),
        // Another series (an architectural sheet) is not the list's to check.
        sheet('A-101', 'FLOOR PLAN'),
      ])
      expect(
        issues.map((issue) =>
          issue.kind === 'missing'
            ? [issue.kind, issue.row.number]
            : [issue.kind, issue.sheet.number],
        ),
      ).toEqual([
        // S4.01 is listed but not in the current issue.
        ['unlisted', 'S2.03'],
        ['title', 'S5.01'],
      ])
      expect(
        drawingListIssues(drawingListRows(LIST), [sheet('S0.01', null)]).map((issue) => issue.kind),
      ).toEqual(['missing', 'missing', 'missing'])
    })
  })
})

describe('framing', () => {
  /** The columns and walls at a beam's ends or along it. */
  const beam = (from: [number, number], to: [number, number], width = 3): PlacedBeam => ({
    mark: 'B1',
    tagIds: ['t1'],
    from: { x: from[0], y: from[1] },
    to: { x: to[0], y: to[1] },
    widthPaperMm: width,
    angleDeg: (Math.atan2(to[1] - from[1], to[0] - from[0]) * 180) / Math.PI,
    widthMm: null,
    depthMm: null,
    lengthMm: null,
    dashed: false,
    widthFrom: 'drawing',
    cut: { start: true, end: false },
    edges: [
      {
        a: { x: from[0], y: from[1] - width / 2 },
        b: { x: to[0], y: to[1] - width / 2 },
        dashed: false,
      },
      {
        a: { x: from[0], y: from[1] + width / 2 },
        b: { x: to[0], y: to[1] + width / 2 },
        dashed: false,
      },
    ],
  })

  const box = (x0: number, y0: number, x1: number, y1: number): BeamObstacle => ({
    points: [
      { x: x0, y: y0 },
      { x: x1, y: y0 },
      { x: x1, y: y1 },
      { x: x0, y: y1 },
    ],
    box: { minX: x0, minY: y0, maxX: x1, maxY: y1 },
  })

  describe('supportsOfBeam (IL-70)', () => {
    it('finds the column at each end, one beside it along it, and a wall', () => {
      const b = beam([10, 50], [100, 50])
      const supports = supportsOfBeam(b, [
        box(5, 46, 10, 54), // column at the start
        box(50, 51.5, 54, 56), // column beside it, touching its upper edge
        box(100, 30, 102, 70), // a wall the beam frames into
        box(50, 70, 54, 74), // a column elsewhere
      ])
      expect(supports.map((s) => [s.at, s.kind, s.obstacle])).toEqual([
        ['start', 'column', 0],
        ['along', 'column', 1],
        ['end', 'wall', 2],
      ])
    })

    it('works along a slanted beam and leaves out shapes too large at the scale', () => {
      const b = beam([0, 0], [70.71, 70.71], 2)
      const supports = supportsOfBeam(b, [box(69, 69, 73, 73), box(-200, -200, 0.5, 0.5)], 96)
      expect(supports.map((s) => [s.at, s.obstacle])).toEqual([['end', 0]])
    })
  })
})
