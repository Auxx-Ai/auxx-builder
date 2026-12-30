import { describe, expect, it } from 'vitest'
import { markupHistory, testMarkup } from '../../commands/test-fixtures'
import { createMeasurementMarkup } from '../../model/factory'
import type { PdfMarkup } from '../../model/markup'
import type { PdfMeasureVertex } from '../../model/measurement'
import {
  OPEN_LOOP_MESSAGE,
  POLYLENGTH_ONE_LINE_MESSAGE,
} from '../../tools/measure/chain/chain-geometry'
import { insertVertex, moveVertex, reverseChain } from '../../../geometry/sketch'
import {
  checkPdfSketch,
  isPdfSketchMarkupKind,
  measureVerticesOfChain,
  PDF_SKETCH_ELLIPSE_MAX_CHORDS,
  pdfSketchChains,
  pdfSketchPolicy,
  pdfSketchSides,
  sketchChainOf,
  SHAPE_ONE_LOOP_MESSAGE,
  validatePdfSketch,
} from './chains'

const ids = () => {
  let n = 0
  return () => `v${++n}`
}

function measure(kind: 'measure-area' | 'measure-polylength', geometry: unknown): PdfMarkup {
  return createMeasurementMarkup(
    markupHistory().document,
    { kind, pageId: 'page-1', geometry, author: 'A' } as never,
    () => 'm1',
  ) as PdfMarkup
}

/** An outline with an arc on its second segment and on its closing segment. */
const arched: PdfMeasureVertex[] = [
  { x: 0, y: 0 },
  { x: 100, y: 0, bulge: 0.4 },
  { x: 100, y: 80 },
  { x: 0, y: 80, bulge: -0.25 },
]
const hole: PdfMeasureVertex[] = [
  { x: 20, y: 20 },
  { x: 40, y: 20 },
  { x: 40, y: 40 },
  { x: 20, y: 40 },
]

describe('Edit sketch chains (bulge ↔ curve)', () => {
  it('round-trips an area with arcs and a cutout exactly', () => {
    const markup = measure('measure-area', { loops: [arched, hole] })
    const chains = pdfSketchChains(markup, ids())
    expect(chains).toHaveLength(2)
    expect(chains.every((chain) => chain.closed)).toBe(true)
    expect(chains[0].vertices[1].curve).toEqual({ kind: 'arc', bulge: 0.4 })
    // The closing segment's arc stays on the loop's last vertex.
    expect(chains[0].vertices[3].curve).toEqual({ kind: 'arc', bulge: -0.25 })
    expect(validatePdfSketch('measure-area', chains)).toEqual({
      status: 'valid',
      geometry: { loops: [arched, hole] },
    })
  })

  it('round-trips open and closed polylengths', () => {
    const open: PdfMeasureVertex[] = [
      { x: 0, y: 0, bulge: 0.5 },
      { x: 50, y: 0 },
      { x: 50, y: 50 },
    ]
    const line = pdfSketchChains(measure('measure-polylength', { points: open }), ids())
    expect(line).toHaveLength(1)
    expect(line[0].closed).toBe(false)
    expect(validatePdfSketch('measure-polylength', line)).toEqual({
      status: 'valid',
      geometry: { points: open },
    })
    const ring: PdfMeasureVertex[] = [...arched, { x: 0, y: 0 }]
    const closed = pdfSketchChains(measure('measure-polylength', { points: ring }), ids())
    expect(closed[0].closed).toBe(true)
    expect(closed[0].vertices).toHaveLength(4)
    expect(validatePdfSketch('measure-polylength', closed)).toEqual({
      status: 'valid',
      geometry: { points: ring },
    })
  })

  it('saves a circle drawn in the session as two arcs', () => {
    const circle = sketchChainOf(
      [
        { x: 0, y: 0, bulge: 1 },
        { x: 20, y: 0, bulge: 1 },
      ],
      true,
      ids(),
    )
    expect(validatePdfSketch('measure-area', [circle])).toEqual({
      status: 'valid',
      geometry: {
        loops: [
          [
            { x: 0, y: 0, bulge: 1 },
            { x: 20, y: 0, bulge: 1 },
          ],
        ],
      },
    })
  })

  it('keeps the PDF refusals on Finish', () => {
    const newId = ids()
    const outer = sketchChainOf(arched, true, newId)
    expect(validatePdfSketch('measure-area', [outer, sketchChainOf(hole, false, newId)])).toEqual({
      status: 'invalid',
      issues: [OPEN_LOOP_MESSAGE],
    })
    const away = hole.map((p) => ({ x: p.x + 300, y: p.y }))
    // A5: a separate outline is part of the same region.
    expect(
      validatePdfSketch('measure-area', [outer, sketchChainOf(away, true, newId)]).status,
    ).toBe('valid')
    // Loops that cross are refused.
    const across = hole.map((p) => ({ x: p.x - 10, y: p.y + 10 }))
    expect(
      validatePdfSketch('measure-area', [
        sketchChainOf(hole, true, newId),
        sketchChainOf(across, true, newId),
      ]).status,
    ).toBe('invalid')
    expect(
      validatePdfSketch('measure-polylength', [
        sketchChainOf(hole, false, newId),
        sketchChainOf(away, false, newId),
      ]),
    ).toEqual({ status: 'invalid', issues: [POLYLENGTH_ONE_LINE_MESSAGE] })
  })

  it('offers Ellipse, saved as chords within the tolerance (the PDF saves no curve but arcs)', () => {
    expect(pdfSketchPolicy('measure-area').tools).toContain('ellipse')
    expect(pdfSketchPolicy('measure-area').closedLoopsRequired).toBe(true)
    expect(pdfSketchPolicy('measure-polylength').openChains).toBe(true)
    // An ellipse of half axes 40 and 20 about the origin: two half-ellipses.
    const ellipse = {
      id: 'e',
      closed: true,
      vertices: [
        {
          id: 'a',
          x: 40,
          y: 0,
          curve: { kind: 'half-ellipse' as const, ratio: 0.5, side: 1 as const },
        },
        {
          id: 'b',
          x: -40,
          y: 0,
          curve: { kind: 'half-ellipse' as const, ratio: 0.5, side: 1 as const },
        },
      ],
    }
    const saved = measureVerticesOfChain(ellipse)
    expect(saved.length).toBeGreaterThan(8)
    expect(saved.length).toBeLessThanOrEqual(2 * PDF_SKETCH_ELLIPSE_MAX_CHORDS)
    expect(saved.every((v) => v.bulge === undefined)).toBe(true)
    for (const v of saved) expect((v.x / 40) ** 2 + (v.y / 20) ** 2).toBeCloseTo(1, 6)
    // Both halves: points above and below the major axis.
    expect(saved.some((v) => v.y > 1) && saved.some((v) => v.y < -1)).toBe(true)
  })
})

describe('a Linear’s segment justifications across Edit sketch (pdf-drawing-step-back.md, B13)', () => {
  /** Left, Right, then the measurement's (Center here). */
  const path: PdfMeasureVertex[] = [
    { x: 0, y: 0, justification: 'left' },
    { x: 100, y: 0, justification: 'right' },
    { x: 100, y: 80 },
    { x: 0, y: 80 },
  ]
  function session(points: PdfMeasureVertex[] = path) {
    const markup = measure('measure-polylength', { points })
    const chains = pdfSketchChains(markup, ids())
    const sides = pdfSketchSides(markup, chains, 'center')!
    const finish = (chain = chains[0]) =>
      (
        checkPdfSketch('measure-polylength', [chain], undefined, sides).geometry as {
          points: PdfMeasureVertex[]
        }
      ).points
    return { markup, chain: chains[0], sides, finish }
  }
  const sidesOf = (points: PdfMeasureVertex[]) => points.map((point) => point.justification)

  it('gives an untouched and a moved path the values it began with', () => {
    const { markup, chain, finish } = session()
    expect(JSON.stringify({ points: finish() })).toBe(JSON.stringify(markup.geometry))
    const moved = moveVertex(chain, chain.vertices[2].id, { x: 120, y: 90 })
    expect(finish(moved)).toEqual([path[0], path[1], { x: 120, y: 90 }, path[3]])
    expect(pdfSketchSides(measure('measure-area', { loops: [arched] }), [chain], 'center')).toBe(
      null,
    )
  })

  it('keeps each side on a reversed line: Left and Right swap, the item’s too', () => {
    const { chain, finish } = session()
    expect(sidesOf(finish(reverseChain(chain)))).toEqual([undefined, 'left', 'right', undefined])
    // A segment that follows a Left measurement is its Right once reversed.
    const markup = measure('measure-polylength', { points: path })
    const chains = pdfSketchChains(markup, ids())
    const left = pdfSketchSides(markup, chains, 'left')!
    const reversed = checkPdfSketch(
      'measure-polylength',
      [reverseChain(chains[0])],
      undefined,
      left,
    )
    expect(sidesOf((reversed.geometry as { points: PdfMeasureVertex[] }).points)).toEqual([
      'right',
      undefined,
      'right',
      undefined,
    ])
  })

  it('gives both halves of a split segment its value, and a drawn segment none', () => {
    const { chain, finish } = session()
    const split = insertVertex(chain, chain.vertices[1].id, { x: 100, y: 40 }, 'mid')
    expect(sidesOf(finish(split))).toEqual(['left', 'right', 'right', undefined, undefined])
    // Drawn inside the session: a new first point before the line and a new end after it.
    const drawn = {
      ...chain,
      vertices: [{ id: 'new-a', x: -50, y: 0 }, ...chain.vertices, { id: 'new-b', x: 0, y: 160 }],
    }
    expect(sidesOf(finish(drawn))).toEqual([
      undefined,
      'left',
      'right',
      undefined,
      undefined,
      undefined,
    ])
  })

  it('keeps the closing segment’s value of a closed line', () => {
    const closed: PdfMeasureVertex[] = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 80 },
      { x: 0, y: 80, justification: 'right' },
      { x: 0, y: 0 },
    ]
    const { markup, chain, finish } = session(closed)
    expect(chain.closed).toBe(true)
    expect(JSON.stringify({ points: finish() })).toBe(JSON.stringify(markup.geometry))
  })
})

describe('Edit sketch repairs touching loops (IL-89)', () => {
  const square = (x: number, y: number, s: number): PdfMeasureVertex[] => [
    { x, y },
    { x: x + s, y },
    { x: x + s, y: y + s },
    { x, y: y + s },
  ]
  const chainsOf = (loops: PdfMeasureVertex[][]) => {
    const newId = ids()
    return loops.map((loop) => sketchChainOf(loop, true, newId))
  }

  it('accepts holes sharing an edge, merged, with the repair said', () => {
    const chains = chainsOf([square(0, 0, 100), square(20, 20, 10), square(30, 20, 10)])
    const check = checkPdfSketch('measure-area', chains)
    expect(check.valid).toBe(true)
    expect(check.repairs).toEqual(['Merged 2 touching holes into one.'])
    expect((check.geometry as { loops: unknown[] }).loops).toHaveLength(2)
  })

  it('turns a hole on the outline into a notch', () => {
    const chains = chainsOf([square(0, 0, 100), square(0, 40, 20)])
    const check = checkPdfSketch('measure-area', chains)
    expect(check.valid).toBe(true)
    expect((check.geometry as { loops: unknown[] }).loops).toHaveLength(1)
  })

  it('keeps a real crossing invalid, with its highlights', () => {
    const chains = chainsOf([square(0, 0, 100), square(90, 40, 20)])
    const check = checkPdfSketch('measure-area', chains)
    expect(check.valid).toBe(false)
    expect(check.offending.length).toBeGreaterThan(0)
    expect(check.repairs).toBeUndefined()
  })
})

describe('Edit sketch takes loops the analysis joined', () => {
  it('accepts an open chain whose ends meet (a gap closed by Trim/Extend), and two lines that meet', () => {
    const newId = ids()
    const outline = sketchChainOf(
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
        { x: 0, y: 100 },
      ],
      true,
      newId,
    )
    // A hole whose last point was trimmed back onto its first: open, ends meeting.
    const trimmed = sketchChainOf(
      [
        { x: 20, y: 20 },
        { x: 60, y: 20 },
        { x: 60, y: 60 },
        { x: 20, y: 20 },
      ],
      false,
      newId,
    )
    const check = checkPdfSketch('measure-area', [outline, trimmed])
    expect(check.message).toBe('')
    expect((check.geometry as { loops: unknown[][] }).loops.map((loop) => loop.length)).toEqual([
      4, 3,
    ])
    // The same hole as two lines meeting at both ends.
    const lines = [
      sketchChainOf(
        [
          { x: 20, y: 20 },
          { x: 60, y: 20 },
          { x: 60, y: 60 },
        ],
        false,
        newId,
      ),
      sketchChainOf(
        [
          { x: 60, y: 60 },
          { x: 20, y: 20 },
        ],
        false,
        newId,
      ),
    ]
    expect(checkPdfSketch('measure-area', [outline, ...lines]).valid).toBe(true)
  })
})

describe('polylines, polygons and clouds in Edit sketch (pdf-edit-nodes.md, NOD-1)', () => {
  let n = 0
  const vertexIds = () => `v${++n}`
  const arcPolygon = testMarkup(
    'polygon',
    {
      points: [
        { x: 0, y: 0, bulge: 0.5 },
        { x: 40, y: 0 },
        { x: 40, y: 30 },
      ],
    },
    'pg',
  )

  it('opens on polylines, polygons and clouds, not on rectangles, ellipses or lines', () => {
    expect(['polyline', 'polygon', 'cloud'].every(isPdfSketchMarkupKind)).toBe(true)
    expect(['rectangle', 'ellipse', 'line', 'ink'].some(isPdfSketchMarkupKind)).toBe(false)
  })

  it('round-trips a polygon with an arc exactly', () => {
    const chains = pdfSketchChains(arcPolygon, vertexIds)
    expect(chains).toHaveLength(1)
    expect(chains[0].closed).toBe(true)
    const check = checkPdfSketch('polygon', chains)
    expect(check.valid).toBe(true)
    expect(check.geometry).toEqual(arcPolygon.geometry)
  })

  it('lets a polygon cross itself, as the polygon tool draws it', () => {
    const bowtie = testMarkup(
      'polygon',
      {
        points: [
          { x: 0, y: 0 },
          { x: 40, y: 40 },
          { x: 40, y: 0 },
          { x: 0, y: 40 },
        ],
      },
      'bt',
    )
    expect(checkPdfSketch('polygon', pdfSketchChains(bowtie, vertexIds)).valid).toBe(true)
  })

  it('refuses a second outline in a polygon', () => {
    const chains = [
      ...pdfSketchChains(arcPolygon, vertexIds),
      ...pdfSketchChains(arcPolygon, vertexIds),
    ]
    chains[1] = {
      ...chains[1],
      vertices: chains[1].vertices.map((v) => ({ ...v, x: v.x + 100 })),
    }
    const check = checkPdfSketch('polygon', chains)
    expect(check.valid).toBe(false)
    expect(check.message).toBe(SHAPE_ONE_LOOP_MESSAGE)
  })

  it('saves a polyline as one open line with its arcs', () => {
    const line = testMarkup(
      'polyline',
      {
        points: [
          { x: 0, y: 0, bulge: -0.3 },
          { x: 20, y: 0 },
          { x: 20, y: 20 },
        ],
      },
      'pl',
    )
    const check = checkPdfSketch('polyline', pdfSketchChains(line, vertexIds))
    expect(check.geometry).toEqual(line.geometry)
  })
})
