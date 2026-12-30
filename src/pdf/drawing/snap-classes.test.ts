/**
 * Snap classes per segment: the edge classes mapped to snap classes, and the readers' claims
 * (dimensions, gridlines, heads) kept apart.
 */
import { describe, expect, it } from 'vitest'
import type { PdfTextRun } from '../../integrations/pdf'
import { snapProminence } from '../snap/relevance'
import { SNAP_CLASS } from '../snap/snap-class'
import { STROKE_BITS, snapClassCounts, snapClassesOf, strokeStyleBits } from './snap-classes'
import { DrawnPage, framingPlan, run } from './test-fixtures'

const segmentsOf = (drawn: DrawnPage, draw: () => void) => {
  const first = drawn.segmentCount
  draw()
  return Array.from({ length: drawn.segmentCount - first }, (_, k) => first + k)
}

/**
 * A room 0..200 × 0..100 at the structure weight (0.35) among many annotation-weight ticks (0.13),
 * so the page's weights are known, and what `extra` adds.
 */
function weightedPage(extra?: (drawn: DrawnPage, runs: PdfTextRun[]) => void) {
  const drawn = new DrawnPage()
  for (let k = 0; k < 60; k++)
    drawn.segment(400 + 7 * k, 400 + (k % 3), 403 + 7 * k, 405 + (k % 5), { widthMm: 0.13 })
  const room = segmentsOf(drawn, () =>
    drawn.line(
      [
        [0, 0],
        [200, 0],
        [200, 100],
        [0, 100],
      ],
      { widthMm: 0.35 },
      true,
    ),
  )
  const runs: PdfTextRun[] = []
  extra?.(drawn, runs)
  return { drawn, runs, room }
}

describe('snap classes (SR-1)', () => {
  it('maps structure-weight lines, thin lines, a framed label, hatch and ignores', () => {
    let thin: number[] = []
    let frame: number[] = []
    let ignoredLine: number[] = []
    let hatch: number[] = []
    let mask: number[] = []
    const { drawn, runs, room } = weightedPage((d, texts) => {
      thin = segmentsOf(d, () => d.segment(20, 20, 20, 80, { widthMm: 0.13 }))
      texts.push(run('8" SLAB', 90, 50))
      frame = segmentsOf(d, () =>
        d.line(
          [
            [89, 49],
            [101.5, 49],
            [101.5, 53.5],
            [89, 53.5],
          ],
          { widthMm: 0.13 },
          true,
        ),
      )
      ignoredLine = segmentsOf(d, () => d.segment(150, 10, 150, 90, { widthMm: 0.35 }))
      hatch = segmentsOf(d, () => d.hatch(30, 60, 5, 6, 1))
      mask = segmentsOf(d, () => d.segment(40, 30, 60, 30, { widthMm: 0.2, stroke: '#ffffff' }))
    })
    const classes = snapClassesOf(drawn.linework(), {
      runs,
      gridLines: [],
      ignore: { segments: ignoredLine },
    })
    expect(classes).toHaveLength(drawn.segmentCount)
    for (const s of room) expect(classes[s]).toBe(SNAP_CLASS.structure)
    for (const s of thin) expect(classes[s]).toBe(SNAP_CLASS.line)
    for (const s of frame) expect(classes[s]).toBe(SNAP_CLASS.annotation)
    for (const s of ignoredLine) expect(classes[s]).toBe(SNAP_CLASS.ignored)
    for (const s of hatch) expect(classes[s]).toBe(SNAP_CLASS.hatch)
    // A white stroke (an MTEXT mask) offers nothing.
    for (const s of mask) expect(classes[s]).toBe(SNAP_CLASS.ignored)
  })

  it('a dimension with ticks is dimension; gridlines structure with symbol bubbles; a detail head a symbol', () => {
    const { linework, runs } = framingPlan()
    const classes = snapClassesOf(linework, { runs })
    const at = (ax: number, ay: number, bx: number, by: number) => {
      const c = linework.coords
      for (let s = 0; s < linework.segmentCount; s++)
        if (
          Math.abs(c[4 * s] - ax) < 1e-6 &&
          Math.abs(c[4 * s + 1] - ay) < 1e-6 &&
          Math.abs(c[4 * s + 2] - bx) < 1e-6 &&
          Math.abs(c[4 * s + 3] - by) < 1e-6
        )
          return s
      throw new Error('no such segment')
    }
    // The dimension line at y = 185 and its ticks.
    expect(classes[at(50, 185, 160, 185)]).toBe(SNAP_CLASS.dimension)
    expect(classes[at(99, 184, 101, 186)]).toBe(SNAP_CLASS.dimension)
    // Gridline 2 and its bubble.
    expect(classes[at(100, 196, 100, 40)]).toBe(SNAP_CLASS.structure)
    const arcs = linework.arcs
    const bubble = arcs.findIndex((arc) => arc.center.x === 100 && arc.center.y === 200)
    expect(classes[arcs[bubble].firstSegment]).toBe(SNAP_CLASS.symbol)
    // The detail mark: a circle with two lines of text.
    const head = arcs.findIndex((arc) => arc.center.x === 180 && arc.center.y === 60)
    expect(classes[arcs[head].firstSegment]).toBe(SNAP_CLASS.symbol)
    const counts = snapClassCounts(classes)
    expect(counts.unknown).toBeUndefined()
  })

  it('a tag symbol floating in a room is a symbol; a filled column structure; arrowheads annotation', () => {
    let tag: number[] = []
    let column: number[] = []
    let head: number[] = []
    const { drawn, runs } = weightedPage((d, texts) => {
      // A hexagonal tag around "W1", thin, floating.
      const hex: [number, number][] = []
      for (let k = 0; k < 6; k++)
        hex.push([60 + 3 * Math.cos((k * Math.PI) / 3), 70 + 3 * Math.sin((k * Math.PI) / 3)])
      tag = segmentsOf(d, () => d.line(hex, { widthMm: 0.13 }, true))
      texts.push(run('W1', 58.5, 69.2, 2))
      column = segmentsOf(d, () =>
        d.fill([
          [
            [120, 40],
            [124, 40],
            [124, 44],
            [120, 44],
          ],
        ]),
      )
      head = segmentsOf(d, () =>
        d.fill([
          [
            [10, 10],
            [13, 11],
            [13, 9],
          ],
        ]),
      )
    })
    const classes = snapClassesOf(drawn.linework(), { runs, gridLines: [] })
    for (const s of tag) expect(classes[s]).toBe(SNAP_CLASS.symbol)
    for (const s of column) expect(classes[s]).toBe(SNAP_CLASS.structure)
    for (const s of head) expect(classes[s]).toBe(SNAP_CLASS.annotation)
  })

  it('a short shaft with a head is annotation; a line longer than a leader, a filled side or a white mask with a V at its end is not', () => {
    let leader: number[] = []
    let long: number[] = []
    let zone: number[] = []
    let white: number[] = []
    const { drawn, runs } = weightedPage((d) => {
      const arrow = (x: number, y: number, length: number) =>
        segmentsOf(d, () => {
          d.segment(x, y, x, y + length, { widthMm: 0.13 })
          d.segment(x, y + length, x + 1.5, y + length - 2, { widthMm: 0.13 })
          d.segment(x, y + length, x - 1.5, y + length - 2, { widthMm: 0.13 })
        }).slice(0, 1)
      leader = arrow(250, 10, 30)
      long = arrow(300, 10, 150)
      // A filled zone whose side meets a V at a corner: its sides are no shafts.
      zone = segmentsOf(d, () =>
        d.fill([
          [
            [340, 10],
            [345, 10],
            [345, 40],
            [340, 40],
          ],
        ]),
      )
      d.segment(345, 40, 346.5, 38, { widthMm: 0.13 })
      d.segment(345, 40, 343.5, 38, { widthMm: 0.13 })
      white = segmentsOf(d, () => {
        d.segment(380, 10, 380, 40, { widthMm: 0.13, stroke: '#ffffff' })
        d.segment(380, 40, 381.5, 38, { widthMm: 0.13 })
        d.segment(380, 40, 378.5, 38, { widthMm: 0.13 })
      }).slice(0, 1)
    })
    const classes = snapClassesOf(drawn.linework(), { runs, gridLines: [] })
    for (const s of leader) expect(classes[s]).toBe(SNAP_CLASS.annotation)
    for (const s of long) expect(classes[s]).toBe(SNAP_CLASS.line)
    for (const s of zone) expect(classes[s]).toBe(SNAP_CLASS.structure)
    for (const s of white) expect(classes[s]).toBe(SNAP_CLASS.ignored)
  })

  it('a hairline (width 0) is drawn: line, not ignored; white stays ignored', () => {
    let grey: number[] = []
    let white: number[] = []
    const { drawn, runs } = weightedPage((d) => {
      grey = segmentsOf(d, () => d.segment(20, 20, 20, 80, { widthMm: 0, stroke: '#dcdcdc' }))
      white = segmentsOf(d, () => d.segment(40, 20, 40, 80, { widthMm: 0.13, stroke: '#ffffff' }))
    })
    const classes = snapClassesOf(drawn.linework(), { runs, gridLines: [] })
    for (const s of grey) expect(classes[s]).toBe(SNAP_CLASS.line)
    for (const s of white) expect(classes[s]).toBe(SNAP_CLASS.ignored)
  })

  it('a structure pen whose width rounds up (0.635 mm, Mission Bay 12E) is structure', () => {
    const drawn = new DrawnPage()
    for (let k = 0; k < 60; k++)
      drawn.segment(400 + 7 * k, 400 + (k % 3), 403 + 7 * k, 405 + (k % 5), { widthMm: 0.085 })
    const room = segmentsOf(drawn, () =>
      drawn.line(
        [
          [0, 0],
          [200, 0],
          [200, 100],
          [0, 100],
        ],
        { widthMm: 0.635 },
        true,
      ),
    )
    const classes = snapClassesOf(drawn.linework(), { runs: [], gridLines: [] })
    for (const s of room) expect(classes[s]).toBe(SNAP_CLASS.structure)
  })

  it('a heavy line written as a strip of filled triangles is line, not structure; a post and large triangles keep theirs', () => {
    const strip: number[] = []
    let post: number[] = []
    let big: number[] = []
    const { drawn, runs } = weightedPage((d) => {
      // Binding 3A p140: 0.76 mm wide tiles, 0.6 mm long, each path two triangles.
      for (let k = 0; k < 40; k++) {
        const x = 20 + 0.6 * k
        strip.push(
          ...segmentsOf(d, () =>
            d.fill([
              [
                [x, 60],
                [x + 0.6, 60],
                [x + 0.6, 60.76],
              ],
              [
                [x, 60],
                [x + 0.6, 60.76],
                [x, 60.76],
              ],
            ]),
          ),
        )
      }
      // A small filled square (a post) is still a filled outline.
      post = segmentsOf(d, () =>
        d.fill([
          [
            [150, 20],
            [151, 20],
            [151, 21],
            [150, 21],
          ],
        ]),
      )
      // Triangles larger than a tile keep the filled outline's class.
      big = segmentsOf(d, () =>
        d.fill([
          [
            [150, 50],
            [160, 50],
            [160, 51],
          ],
          [
            [150, 50],
            [160, 51],
            [150, 51],
          ],
        ]),
      )
    })
    const classes = snapClassesOf(drawn.linework(), { runs, gridLines: [] })
    expect(strip.length).toBe(240)
    for (const s of strip) expect(classes[s]).toBe(SNAP_CLASS.line)
    for (const s of post) expect(classes[s]).toBe(SNAP_CLASS.structure)
    for (const s of big) expect(classes[s]).toBe(SNAP_CLASS.structure)
  })

  it('takes SHX strokes as a list or a mask, never over an ignore; a too dense page is unknown', () => {
    const { drawn, runs, room } = weightedPage()
    const linework = drawn.linework()
    const list = snapClassesOf(linework, {
      runs,
      gridLines: [],
      shx: [room[0], room[1]],
      ignore: { segments: [room[1]] },
    })
    expect(list[room[0]]).toBe(SNAP_CLASS.shx)
    expect(list[room[1]]).toBe(SNAP_CLASS.ignored)
    const mask = new Uint8Array(linework.segmentCount)
    mask[room[2]] = 1
    expect(snapClassesOf(linework, { runs, gridLines: [], shx: mask })[room[2]]).toBe(
      SNAP_CLASS.shx,
    )
    const dense = snapClassesOf({ ...linework, tooDense: true }, { runs })
    expect(dense.every((v) => v === SNAP_CLASS.unknown)).toBe(true)
  })

  it('stroke style bits for SR-4: dashed, not stroked, white', () => {
    const drawn = new DrawnPage()
      .segment(0, 0, 10, 0)
      .segment(0, 1, 10, 1, { dashed: true })
      .segment(0, 2, 10, 2, { stroke: '#f5f5f5' })
      .fill([
        [
          [0, 5],
          [1, 5],
          [1, 6],
        ],
      ])
    const bits = strokeStyleBits(drawn.linework())
    expect([bits[0], bits[1], bits[2], bits[3]]).toEqual([
      0,
      STROKE_BITS.dashed,
      STROKE_BITS.white,
      STROKE_BITS.noStroke,
    ])
  })
})

describe('sheet furniture in the snap classes', () => {
  it('marks furniture whatever it read as, and offers nothing to snap to in any mode', () => {
    const page = new DrawnPage().segment(10, 10, 200, 10).segment(10, 50, 200, 50)
    const linework = page.linework()
    const classes = snapClassesOf(linework, { runs: [], furniture: Uint8Array.of(1, 0) })
    expect(classes[0]).toBe(SNAP_CLASS.furniture)
    expect(classes[1]).not.toBe(SNAP_CLASS.furniture)
    for (const mode of ['always', 'never'] as const)
      expect(snapProminence(SNAP_CLASS.furniture, { mode }).prominence).toBe('off')
  })
  it('keeps gridlines, which stacked plans repeat', () => {
    const linework = new DrawnPage().segment(100, 0, 100, 300).linework()
    const classes = snapClassesOf(linework, {
      runs: [],
      gridLines: [{ a: { x: 100, y: 0 }, b: { x: 100, y: 300 } }],
      furniture: Uint8Array.of(1),
    })
    expect(classes[0]).toBe(SNAP_CLASS.structure)
  })
})
