import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import {
  arcBeziers,
  beginRegionCut,
  endRegionCut,
  loopOperators,
  type RegionCut,
  type RegionCutTarget,
  regionCutDrawable,
  regionCutOperators,
} from './region-cut'

/** The operators as content stream text. */
const text = (ops: { toString(): string }[]) => ops.map(String).join('\n')

const square = (x: number, y: number, size: number) => ({
  kind: 'polyline' as const,
  points: [
    { x, y },
    { x: x + size, y },
    { x: x + size, y: y + size },
    { x, y: y + size },
  ],
})

const doubled: RegionCutTarget = { toTarget: (p) => ({ x: 2 * p.x, y: 2 * p.y }), unitsPerMm: 2 }

describe('region cut (Snapshot, board export DB19, DB22, DB23)', () => {
  it('clips to every loop through the target map, even-odd by default (holes)', () => {
    const cut: RegionCut = { loops: [square(0, 0, 100), square(40, 40, 10)] }
    const ops = text(beginRegionCut(cut, doubled))
    expect(ops.split('\n')[0]).toBe('q')
    // Two subpaths, each closed, then the even-odd clip and no paint.
    expect(ops.match(/ m$/gm)).toHaveLength(2)
    expect(ops.match(/^h$/gm)).toHaveLength(2)
    expect(ops).toContain('200 200 l')
    expect(ops).toContain('80 80 m')
    expect(ops).toMatch(/W\*\nn$/)
    expect(text(endRegionCut(cut, doubled))).toBe('Q')
  })

  it('clips with the nonzero rule when asked', () => {
    const ops = text(beginRegionCut({ loops: [square(0, 0, 1)], fillRule: 'nonzero' }, doubled))
    expect(ops).toMatch(/\nW\nn$/)
  })

  it('blanks masks with paper white and outlines them at the scale', () => {
    const cut: RegionCut = {
      loops: [square(0, 0, 100)],
      masks: [
        { loops: [square(10, 10, 20)] },
        {
          loops: [square(50, 50, 20), square(55, 55, 5)],
          outline: { color: '#ff0000', widthMm: 0.5, dashMm: [2, 1], opacity: 0.5 },
        },
      ],
    }
    const target: RegionCutTarget = { ...doubled, opacityState: () => 'GS9' }
    const ops = text(endRegionCut(cut, target))
    // Both masks filled white even-odd (a mask with a hole keeps it open), then the outline.
    expect(ops.match(/^1 1 1 rg$/gm)).toHaveLength(2)
    expect(ops.match(/^f\*$/gm)).toHaveLength(2)
    expect(ops).toContain('/GS9 gs')
    expect(ops).toContain('1 0 0 RG')
    expect(ops).toContain('1 w')
    expect(ops).toContain('[4 2] 0 d')
    expect(ops).toMatch(/S\nQ\nQ$/)
  })

  it('draws the content between the clip and the masks', () => {
    const cut: RegionCut = { loops: [square(0, 0, 10)], masks: [{ loops: [square(1, 1, 2)] }] }
    const content = loopOperators([square(0, 0, 1)], (p) => p)
    const ops = text(regionCutOperators(cut, doubled, content))
    const clipAt = ops.indexOf('W*')
    const contentAt = ops.indexOf('0 0 m', clipAt)
    const maskAt = ops.indexOf('1 1 1 rg')
    expect(clipAt).toBeGreaterThan(0)
    expect(contentAt).toBeGreaterThan(clipAt)
    expect(maskAt).toBeGreaterThan(contentAt)
  })

  it('skips loops of fewer than three points; a cut without one draws nothing', () => {
    const cut: RegionCut = {
      loops: [
        {
          kind: 'polyline',
          points: [
            { x: 0, y: 0 },
            { x: 1, y: 1 },
          ],
        },
      ],
    }
    expect(regionCutDrawable(cut)).toBe(false)
    expect(loopOperators(cut.loops, (p) => p)).toEqual([])
  })

  it('writes operators a PDF page accepts', async () => {
    const pdf = await PDFDocument.create()
    const page = pdf.addPage([200, 200])
    page.pushOperators(
      ...regionCutOperators(
        { loops: [square(0, 0, 50), square(10, 10, 10)], masks: [{ loops: [square(30, 30, 5)] }] },
        doubled,
        [],
      ),
    )
    const read = await PDFDocument.load(await pdf.save())
    expect(read.getPageCount()).toBe(1)
  })

  it('writes loops with arcs as cubic Béziers on the circle (DB-9a), closing arcs too', () => {
    // A full circle of radius 10 about (10, 0): two half circles, each two quarter Béziers.
    const circle: RegionCut = {
      loops: [
        {
          kind: 'arcs',
          vertices: [
            { x: 0, y: 0, bulge: 1 },
            { x: 20, y: 0, bulge: 1 },
          ],
        },
      ],
    }
    expect(regionCutDrawable(circle)).toBe(true)
    const ops = text(loopOperators(circle.loops, (p) => p))
    expect(ops.split('\n')[0]).toBe('0 0 m')
    expect(ops.match(/ c$/gm)).toHaveLength(4)
    expect(ops).not.toMatch(/ l$/m)
    expect(ops).toMatch(/h$/)
    // The pieces end on the circle and their middles lie within 0.03 % of the radius.
    for (const piece of arcBeziers({ x: 0, y: 0 }, { x: 20, y: 0 }, 1)) {
      expect(Math.hypot(piece.end.x - 10, piece.end.y)).toBeCloseTo(10, 9)
    }
    const [first] = arcBeziers({ x: 0, y: 0 }, { x: 20, y: 0 }, 1)
    const mid = {
      x: (0 + 3 * first.c1.x + 3 * first.c2.x + first.end.x) / 8,
      y: (0 + 3 * first.c1.y + 3 * first.c2.y + first.end.y) / 8,
    }
    expect(Math.abs(Math.hypot(mid.x - 10, mid.y) - 10)).toBeLessThan(0.003)
    // Bulge 1 from left to right runs counterclockwise: under the chord.
    expect(first.end.y).toBeLessThan(0)
    // A straight segment is a line (the closing one is `h`); two points without an arc draw nothing.
    const mixed = text(
      loopOperators(
        [
          {
            kind: 'arcs',
            vertices: [
              { x: 0, y: 0 },
              { x: 10, y: 0, bulge: 0.5 },
              { x: 10, y: 10 },
            ],
          },
        ],
        (p) => p,
      ),
    )
    expect(mixed.match(/ l$/gm)).toHaveLength(1)
    // Bulge 0.5 sweeps 106°: two pieces of at most 90°.
    expect(mixed.match(/ c$/gm)).toHaveLength(2)
    expect(
      regionCutDrawable({
        loops: [
          {
            kind: 'arcs',
            vertices: [
              { x: 0, y: 0 },
              { x: 1, y: 0 },
            ],
          },
        ],
      }),
    ).toBe(false)
  })
})
