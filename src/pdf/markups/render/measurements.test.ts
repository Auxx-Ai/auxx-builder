import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../../geometry/vec2'
import { testLine } from '../../commands/test-fixtures'
import type { PdfDocument } from '../../model/document'
import {
  createCalibration,
  createMeasurementMarkup,
  createPdfDocument,
  defaultMeasureFormat,
} from '../../model/factory'
import type { PdfMarkup, PdfMeasurementMarkup } from '../../model/markup'
import type { PdfMeasurementGeometryMap, PdfMeasurementKind } from '../../model/measurement'
import { fadedMarkup } from '../../measure/chain'
import type { BatchItemWriter, BatchPaint, BatchPen, BatchTextPlacement } from './batch-model'
import { drawMarkupBatch, type MarkupBatchDrawer } from './markup-batch-drawing'
import {
  countItemMarkerDisc,
  countSymbolShape,
  createMeasurementDrawer,
  drawMeasurementBatch,
  hatchSegments,
  inMeasurementLabelBox,
  MEASURE_DRAWING,
  type MeasurementLook,
  measurementDrawer,
  measurementLabelBox,
  measurementWholeLabelBox,
  readableRotation,
  ringCentroid,
  ringTriangles,
  segmentMiddle,
} from './measurements'
import { dimmedDrawer, PDF_DIMMED } from './dimmed-drawing'
import { PDF_IMAGE } from '../../../config/pdf-policy'
import { cappedTextureSize } from './markup-pictures'

type Call =
  | { op: 'line'; points: Point2[]; closed: boolean; pen: BatchPen }
  | { op: 'segments'; pairs: Point2[]; pen: BatchPen }
  | { op: 'fill'; rings: Point2[][]; paint: BatchPaint }
  | { op: 'text'; placement: BatchTextPlacement }
  | { op: 'outline'; points: Point2[]; closed: boolean }
  | { op: 'picture'; ring: Point2[] }

function recorder(): { out: BatchItemWriter; calls: Call[] } {
  const calls: Call[] = []
  return {
    calls,
    out: {
      line: (points, closed, pen) => calls.push({ op: 'line', points: [...points], closed, pen }),
      segments: (pairs, pen) => calls.push({ op: 'segments', pairs: [...pairs], pen }),
      fill: (rings, paint) => calls.push({ op: 'fill', rings: rings.map((r) => [...r]), paint }),
      text: (placement) => calls.push({ op: 'text', placement }),
      richText: () => {
        throw new Error('measurements draw no rich text')
      },
      outline: (points, closed) => calls.push({ op: 'outline', points: [...points], closed }),
      picture: (ring) => calls.push({ op: 'picture', ring: [...ring] }),
    },
  }
}

const LOOK: MeasurementLook = {
  lines: ['24′-0″'],
  strokeColor: '#ff0000',
  fillColor: '#ff0000',
  opacity: 1,
  fillOpacity: 1,
  lineWidthMm: 0.35,
  dash: null,
  lineEnds: 'arrow',
  textHeightMm: 3.5,
  textColor: '#ff0000',
  countSymbol: 'circle',
  countSizeMm: 3,
}

const textOf = (calls: Call[]) =>
  calls.flatMap((c) =>
    c.op === 'text' ? [c.placement.layout.lines.map((l) => l.text).join('\n')] : [],
  )
const ops = (calls: Call[]) => calls.map((c) => c.op)

function fixture(): PdfDocument {
  let n = 0
  const doc = createPdfDocument(
    {
      assetId: 'd'.repeat(64),
      fileName: 'Plan.pdf',
      byteLength: 10,
      pageCount: 2,
      pages: [0, 1].map((sourceIndex) => ({
        sourceIndex,
        widthMm: 400,
        heightMm: 300,
        rotation: 0,
      })),
    },
    () => `id-${++n}`,
  )
  doc.pages[0].id = 'page-1'
  doc.pages[1].id = 'page-2'
  doc.records.calibrations = [
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 48,
        source: { kind: 'preset', presetId: 'arch-48' },
        format: defaultMeasureFormat('imperial'),
      },
      () => 'cal-1',
    ),
  ]
  return doc
}

let m = 0
function measure<K extends PdfMeasurementKind>(
  doc: PdfDocument,
  kind: K,
  geometry: PdfMeasurementGeometryMap[K],
  pageId = 'page-1',
): PdfMeasurementMarkup {
  return createMeasurementMarkup(
    doc,
    { kind, pageId, geometry, author: 'T' },
    () => `m-${++m}`,
  ) as PdfMeasurementMarkup
}

const FT = 304.8 / 48

describe('length (DI Linear)', () => {
  it('draws two witness lines, the dimension line, two arrows and the value above it', () => {
    const doc = fixture()
    const markup = measure(doc, 'measure-length', {
      a: { x: 0, y: 0 },
      b: { x: 100, y: 0 },
      offsetMm: 10,
    })
    const { out, calls } = recorder()
    drawMeasurementBatch(markup, LOOK, out)
    expect(ops(calls)).toEqual(['segments', 'segments', 'line', 'outline', 'fill', 'fill', 'text'])
    const [w1] = calls.filter((c) => c.op === 'segments') as Extract<Call, { op: 'segments' }>[]
    const h = LOOK.textHeightMm
    expect(w1.pairs[0]).toEqual({ x: 0, y: MEASURE_DRAWING.referenceGap * h })
    expect(w1.pairs[1].y).toBeCloseTo(10 + MEASURE_DRAWING.extensionOverrun * h)
    const line = calls.find((c) => c.op === 'line') as Extract<Call, { op: 'line' }>
    expect(line.points).toEqual([
      { x: 0, y: 10 },
      { x: 100, y: 10 },
    ])
    const arrows = calls.filter((c) => c.op === 'fill') as Extract<Call, { op: 'fill' }>[]
    expect(arrows[0].rings[0][0]).toEqual({ x: 0, y: 10 })
    expect(arrows[1].rings[0][0]).toEqual({ x: 100, y: 10 })
    const text = calls.find((c) => c.op === 'text') as Extract<Call, { op: 'text' }>
    expect(text.placement.at.x).toBeCloseTo(50)
    expect(text.placement.at.y).toBeCloseTo(10 + MEASURE_DRAWING.gap * h)
    expect(text.placement.rotationRad).toBeCloseTo(0)
    expect(textOf(calls)).toEqual(['24′-0″'])
  })

  it('starts each witness line at its saved start, with the same gap and overrun', () => {
    const doc = fixture()
    const markup = measure(doc, 'measure-length', {
      a: { x: 0, y: 0 },
      b: { x: 100, y: 0 },
      offsetMm: 10,
      witnessAMm: -4,
      witnessBMm: 3,
    })
    const { out, calls } = recorder()
    drawMeasurementBatch(markup, LOOK, out)
    const [wa, wb] = calls.filter((c) => c.op === 'segments') as Extract<Call, { op: 'segments' }>[]
    const h = LOOK.textHeightMm
    const gap = MEASURE_DRAWING.referenceGap * h
    const overrun = MEASURE_DRAWING.extensionOverrun * h
    expect(wa.pairs[0].x).toBeCloseTo(0)
    expect(wa.pairs[0].y).toBeCloseTo(-4 + gap)
    expect(wa.pairs[1].y).toBeCloseTo(10 + overrun)
    expect(wb.pairs[0].x).toBeCloseTo(100)
    expect(wb.pairs[0].y).toBeCloseTo(3 + gap)
    expect(wb.pairs[1].y).toBeCloseTo(10 + overrun)
    const line = calls.find((c) => c.op === 'line') as Extract<Call, { op: 'line' }>
    expect(line.points).toEqual([
      { x: 0, y: 10 },
      { x: 100, y: 10 },
    ])
  })

  it('draws a witness line back to the dimension line from a start past it', () => {
    const doc = fixture()
    const markup = measure(doc, 'measure-length', {
      a: { x: 0, y: 0 },
      b: { x: 100, y: 0 },
      offsetMm: 10,
      witnessAMm: 20,
    })
    const { out, calls } = recorder()
    drawMeasurementBatch(markup, LOOK, out)
    const [wa] = calls.filter((c) => c.op === 'segments') as Extract<Call, { op: 'segments' }>[]
    const h = LOOK.textHeightMm
    expect(wa.pairs[0].y).toBeCloseTo(20 - MEASURE_DRAWING.referenceGap * h)
    expect(wa.pairs[1].y).toBeCloseTo(10 - MEASURE_DRAWING.extensionOverrun * h)
  })

  it('draws the same with witness starts of 0 as with none', () => {
    const doc = fixture()
    const line = { a: { x: 3, y: 7 }, b: { x: 90, y: 41 }, offsetMm: -12 }
    const plain = recorder()
    drawMeasurementBatch(measure(doc, 'measure-length', line), LOOK, plain.out)
    const zero = recorder()
    drawMeasurementBatch(
      measure(doc, 'measure-length', { ...line, witnessAMm: 0, witnessBMm: 0 }),
      LOOK,
      zero.out,
    )
    expect(zero.calls).toEqual(plain.calls)
  })

  it('draws ticks and dots as end marks, and none', () => {
    const doc = fixture()
    const markup = measure(doc, 'measure-length', {
      a: { x: 0, y: 0 },
      b: { x: 100, y: 0 },
      offsetMm: 0,
    })
    const tick = recorder()
    drawMeasurementBatch(markup, { ...LOOK, lineEnds: 'tick' }, tick.out)
    // No witness lines at offset 0; two tick slashes.
    expect(ops(tick.calls)).toEqual(['line', 'outline', 'segments', 'segments', 'text'])
    const dot = recorder()
    drawMeasurementBatch(markup, { ...LOOK, lineEnds: 'dot' }, dot.out)
    expect(ops(dot.calls).filter((op) => op === 'fill')).toHaveLength(2)
    const none = recorder()
    drawMeasurementBatch(markup, { ...LOOK, lineEnds: 'none' }, none.out)
    expect(ops(none.calls)).toEqual(['line', 'outline', 'text'])
  })

  it('sizes end marks by a set end mark size, the tick and dot in proportion (ES6)', () => {
    const doc = fixture()
    const markup = measure(doc, 'measure-length', {
      a: { x: 0, y: 0 },
      b: { x: 100, y: 0 },
      offsetMm: 0,
    })
    const arrowLength = (look: MeasurementLook) => {
      const { out, calls } = recorder()
      drawMeasurementBatch(markup, look, out)
      const fill = calls.find((c) => c.op === 'fill') as Extract<Call, { op: 'fill' }>
      return Math.max(...fill.rings[0].map((p) => p.x)) - Math.min(...fill.rings[0].map((p) => p.x))
    }
    // Auto: the text height; set: the size alone, whatever the text height.
    expect(arrowLength(LOOK)).toBeCloseTo(MEASURE_DRAWING.arrow * LOOK.textHeightMm)
    expect(arrowLength({ ...LOOK, endMarkSizeMm: 2 })).toBeCloseTo(2)
    expect(arrowLength({ ...LOOK, endMarkSizeMm: 2, textHeightMm: 9 })).toBeCloseTo(2)
    const tick = recorder()
    drawMeasurementBatch(markup, { ...LOOK, lineEnds: 'tick', endMarkSizeMm: 2 }, tick.out)
    const slash = tick.calls.find((c) => c.op === 'segments') as Extract<Call, { op: 'segments' }>
    const tickLength = Math.hypot(
      slash.pairs[1].x - slash.pairs[0].x,
      slash.pairs[1].y - slash.pairs[0].y,
    )
    expect(tickLength).toBeCloseTo((2 * MEASURE_DRAWING.tick) / MEASURE_DRAWING.arrow)
    const dot = recorder()
    drawMeasurementBatch(markup, { ...LOOK, lineEnds: 'dot', endMarkSizeMm: 2 }, dot.out)
    const disc = dot.calls.find((c) => c.op === 'fill') as Extract<Call, { op: 'fill' }>
    const xs = disc.rings[0].map((p) => p.x)
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(
      (2 * 2 * MEASURE_DRAWING.dot) / MEASURE_DRAWING.arrow,
      1,
    )
  })

  it('turns the value to read left to right on a line drawn right to left', () => {
    expect(readableRotation(Math.PI)).toBeCloseTo(0)
    expect(readableRotation(-Math.PI / 2)).toBeCloseTo(Math.PI / 2)
    expect(readableRotation(Math.PI / 2)).toBeCloseTo(Math.PI / 2)
  })
})

describe('polylength', () => {
  it('draws the chain with bulges as arcs and the value at its middle segment', () => {
    const doc = fixture()
    const markup = measure(doc, 'measure-polylength', {
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0, bulge: 1 },
        { x: 20, y: 0 },
      ],
    })
    const { out, calls } = recorder()
    drawMeasurementBatch(markup, LOOK, out)
    const line = calls.find((c) => c.op === 'line') as Extract<Call, { op: 'line' }>
    expect(line.points.length).toBeGreaterThan(3)
    const text = calls.find((c) => c.op === 'text') as Extract<Call, { op: 'text' }>
    expect(text.placement.at.x).toBeCloseTo(5)
  })

  it('finds the middle of a bulged segment on its arc', () => {
    // A counterclockwise half circle from (0,0) to (10,0) lies below the chord.
    const { at } = segmentMiddle({ x: 0, y: 0, bulge: 1 }, { x: 10, y: 0 })
    expect(at.x).toBeCloseTo(5)
    expect(at.y).toBeCloseTo(-5)
  })
})

describe('area and perimeter', () => {
  const geometry = {
    loops: [
      [
        { x: 0, y: 0 },
        { x: 20, y: 0 },
        { x: 20, y: 20 },
        { x: 0, y: 20 },
      ],
      [
        { x: 5, y: 5 },
        { x: 10, y: 5 },
        { x: 10, y: 10 },
        { x: 5, y: 10 },
      ],
    ],
  }

  it('fills the outline net of cutouts, hatches the cutouts and centers the value', () => {
    const doc = fixture()
    const markup = measure(doc, 'measure-area', geometry)
    const { out, calls } = recorder()
    drawMeasurementBatch(markup, LOOK, out)
    const fill = calls.find((c) => c.op === 'fill') as Extract<Call, { op: 'fill' }>
    const area = fill.rings.reduce(
      (sum, [a, b, c]) => sum + Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2,
      0,
    )
    expect(area).toBeCloseTo(400 - 25)
    expect(calls.filter((c) => c.op === 'line')).toHaveLength(2)
    const hatch = calls.find((c) => c.op === 'segments') as Extract<Call, { op: 'segments' }>
    expect(hatch.pairs.length).toBeGreaterThan(0)
    const text = calls.find((c) => c.op === 'text') as Extract<Call, { op: 'text' }>
    expect(text.placement.at).toEqual({ x: 10, y: 10 })
  })

  it('draws a perimeter as outlines without a fill or hatch', () => {
    const doc = fixture()
    const markup = measure(doc, 'measure-perimeter', geometry)
    const { out, calls } = recorder()
    drawMeasurementBatch(markup, LOOK, out)
    expect(ops(calls)).toEqual(['line', 'outline', 'line', 'outline', 'text'])
  })

  it('clips hatch lines to the ring and finds centroids and triangles', () => {
    const square = geometry.loops[0]
    const pairs = hatchSegments(square, 2)
    for (const p of pairs) {
      expect(p.x).toBeGreaterThanOrEqual(-1e-9)
      expect(p.x).toBeLessThanOrEqual(20 + 1e-9)
      expect(p.y).toBeGreaterThanOrEqual(-1e-9)
      expect(p.y).toBeLessThanOrEqual(20 + 1e-9)
    }
    expect(pairs.length % 2).toBe(0)
    expect(ringCentroid(square)).toEqual({ x: 10, y: 10 })
    expect(ringTriangles(square, [])).toHaveLength(2)
  })
})

describe('count', () => {
  it('draws a symbol per point in the markup color and the count beside the first', () => {
    const doc = fixture()
    const markup = measure(doc, 'measure-count', {
      points: [
        { x: 10, y: 10 },
        { x: 30, y: 10 },
        { x: 50, y: 10 },
      ],
    })
    const { out, calls } = recorder()
    drawMeasurementBatch(markup, { ...LOOK, lines: ['3'] }, out)
    expect(calls.filter((c) => c.op === 'fill')).toHaveLength(3)
    const text = calls.find((c) => c.op === 'text') as Extract<Call, { op: 'text' }>
    expect(text.placement.at.x).toBeGreaterThan(10 + LOOK.countSizeMm / 2)
    expect(text.placement.at.y).toBe(10)
    expect(textOf(calls)).toEqual(['3'])
  })

  it('has six symbols; check and cross are strokes', () => {
    for (const symbol of ['circle', 'square', 'triangle', 'diamond'] as const)
      expect(countSymbolShape(symbol, { x: 0, y: 0 }, 3).filled).toBe(true)
    expect(countSymbolShape('check', { x: 0, y: 0 }, 3).strokes).toHaveLength(1)
    expect(countSymbolShape('cross', { x: 0, y: 0 }, 3).strokes).toHaveLength(2)
    const square = countSymbolShape('square', { x: 0, y: 0 }, 3).rings[0]
    expect(Math.max(...square.map((p) => p.x)) - Math.min(...square.map((p) => p.x))).toBeCloseTo(3)
  })
})

describe('angle, radius, diameter, arc length', () => {
  it('draws an angle as a DI Angular arc with end marks', () => {
    const doc = fixture()
    const markup = measure(doc, 'measure-angle', {
      vertex: { x: 0, y: 0 },
      a: { x: 10, y: 0 },
      b: { x: 0, y: 10 },
      radiusMm: 20,
    })
    const { out, calls } = recorder()
    drawMeasurementBatch(markup, { ...LOOK, lines: ['90.0°'] }, out)
    const arc = calls.find((c) => c.op === 'line') as Extract<Call, { op: 'line' }>
    for (const p of arc.points) expect(Math.hypot(p.x, p.y)).toBeCloseTo(20)
    expect(arc.points[0]).toEqual({ x: 20, y: 0 })
    // Witness lines from the rays' ends out to the arc, two end marks, the value.
    expect(calls.filter((c) => c.op === 'segments')).toHaveLength(2)
    expect(calls.filter((c) => c.op === 'fill')).toHaveLength(2)
    const text = calls.find((c) => c.op === 'text') as Extract<Call, { op: 'text' }>
    expect(Math.hypot(text.placement.at.x, text.placement.at.y)).toBeGreaterThan(20)
  })

  it('draws a radius leader from the center with one arrow and a diameter across', () => {
    const doc = fixture()
    const radius = measure(doc, 'measure-radius', {
      center: { x: 0, y: 0 },
      radiusMm: 10,
      angleDeg: 0,
    })
    const r = recorder()
    drawMeasurementBatch(radius, LOOK, r.out)
    const leader = r.calls.find((c) => c.op === 'line') as Extract<Call, { op: 'line' }>
    expect(leader.points).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ])
    expect(r.calls.filter((c) => c.op === 'fill')).toHaveLength(1)
    const diameter = measure(doc, 'measure-diameter', {
      center: { x: 0, y: 0 },
      radiusMm: 10,
      angleDeg: 0,
    })
    const d = recorder()
    drawMeasurementBatch(diameter, LOOK, d.out)
    const across = d.calls.find((c) => c.op === 'line') as Extract<Call, { op: 'line' }>
    expect(across.points[0].x).toBeCloseTo(-10)
    expect(across.points[1].x).toBeCloseTo(10)
    expect(d.calls.filter((c) => c.op === 'fill')).toHaveLength(2)
  })

  it('draws an arc length on an offset arc with radial witness lines', () => {
    const doc = fixture()
    const markup = measure(doc, 'measure-arc-length', {
      center: { x: 0, y: 0 },
      radiusMm: 10,
      startDeg: 0,
      sweepDeg: 90,
      offsetMm: 5,
    })
    const { out, calls } = recorder()
    drawMeasurementBatch(markup, LOOK, out)
    const arc = calls.find((c) => c.op === 'line') as Extract<Call, { op: 'line' }>
    for (const p of arc.points) expect(Math.hypot(p.x, p.y)).toBeCloseTo(15)
    expect(calls.filter((c) => c.op === 'segments')).toHaveLength(2)
  })
})

describe('measurementLabelBox (DE-1)', () => {
  /** The center of the drawn text's box, page mm, from the recorded placement. */
  function drawnTextCenter(markup: PdfMeasurementMarkup, look: MeasurementLook): Point2 {
    const { out, calls } = recorder()
    drawMeasurementBatch(markup, look, out)
    const text = calls.find((c) => c.op === 'text') as Extract<Call, { op: 'text' }>
    const { layout, at, rotationRad } = text.placement
    const cx = (layout.box.minX + layout.box.maxX) / 2
    const cy = (layout.box.minY + layout.box.maxY) / 2
    const r = rotationRad ?? 0
    return {
      x: at.x + cx * Math.cos(r) - cy * Math.sin(r),
      y: at.y + cx * Math.sin(r) + cy * Math.cos(r),
    }
  }

  it('is the box the value text of each DI kind is drawn in', () => {
    const doc = fixture()
    const kinds: PdfMeasurementMarkup[] = [
      measure(doc, 'measure-length', { a: { x: 10, y: 10 }, b: { x: 60, y: 40 }, offsetMm: 8 }),
      measure(doc, 'measure-angle', {
        vertex: { x: 0, y: 0 },
        a: { x: 10, y: 0 },
        b: { x: 0, y: 10 },
        radiusMm: 20,
      }),
      measure(doc, 'measure-radius', { center: { x: 0, y: 0 }, radiusMm: 10, angleDeg: 30 }),
      measure(doc, 'measure-diameter', { center: { x: 0, y: 0 }, radiusMm: 10, angleDeg: 120 }),
      measure(doc, 'measure-arc-length', {
        center: { x: 0, y: 0 },
        radiusMm: 10,
        startDeg: 200,
        sweepDeg: 90,
        offsetMm: 5,
      }),
    ]
    for (const markup of kinds) {
      const box = measurementLabelBox(markup, LOOK)!
      const center = drawnTextCenter(markup, LOOK)
      expect(box.center.x).toBeCloseTo(center.x, 6)
      expect(box.center.y).toBeCloseTo(center.y, 6)
      expect(box.halfWidthMm).toBeGreaterThan(box.halfHeightMm)
      expect(inMeasurementLabelBox(box, center)).toBe(true)
      // Off the text by more than its size: outside, unless padded that far.
      const away = { x: center.x + 20, y: center.y + 20 }
      expect(inMeasurementLabelBox(box, away)).toBe(false)
      expect(inMeasurementLabelBox(box, away, 30)).toBe(true)
    }
  })

  it('has none for other kinds or a hidden value', () => {
    const doc = fixture()
    const length = measure(doc, 'measure-length', {
      a: { x: 0, y: 0 },
      b: { x: 50, y: 0 },
      offsetMm: 5,
    })
    expect(measurementLabelBox(length, { ...LOOK, lines: [] })).toBeNull()
    const count = measure(doc, 'measure-count', { points: [{ x: 0, y: 0 }] })
    expect(measurementLabelBox(count, LOOK)).toBeNull()
  })
})

describe('moved labels (pdf-labels.md, LB5, LB7, LB17, LB19)', () => {
  const textAt = (calls: Call[]) =>
    (calls.find((c) => c.op === 'text') as Extract<Call, { op: 'text' }>).placement.at
  const leaderSegments = (calls: Call[]) =>
    calls.filter(
      (c): c is Extract<Call, { op: 'segments' }> => c.op === 'segments' && c.pen.minPx === 1,
    )

  it('draws a dimension label at its offset, with a plain leader outside the witness lines', () => {
    const doc = fixture()
    const length = measure(doc, 'measure-length', {
      a: { x: 0, y: 0 },
      b: { x: 100, y: 0 },
      offsetMm: 10,
    })
    const home = recorder()
    drawMeasurementBatch(length, LOOK, home.out)
    // Slid along between the witness lines: moved, no leader.
    const along = recorder()
    drawMeasurementBatch({ ...length, labelOffset: { alongMm: 30, acrossMm: 0 } }, LOOK, along.out)
    expect(textAt(along.calls).x - textAt(home.calls).x).toBeCloseTo(30)
    expect(leaderSegments(along.calls)).toHaveLength(0)
    // Past the end, off the line: a leader to the dimension line's middle, no dot.
    const away = recorder()
    drawMeasurementBatch({ ...length, labelOffset: { alongMm: 80, acrossMm: 10 } }, LOOK, away.out)
    const [leader] = leaderSegments(away.calls)
    expect(leader.pairs[1]).toEqual({ x: 50, y: 10 })
    expect(away.calls.filter((c) => c.op === 'fill')).toHaveLength(
      home.calls.filter((c) => c.op === 'fill').length,
    )
    // Never: no leader.
    const never = recorder()
    drawMeasurementBatch(
      { ...length, labelOffset: { alongMm: 80, acrossMm: 0 } },
      { ...LOOK, labelLeader: 'never' },
      never.out,
    )
    expect(leaderSegments(never.calls)).toHaveLength(0)
    // Past the end, on the line: the dimension line extended to it in its own pen (DLB13).
    const slid = recorder()
    drawMeasurementBatch({ ...length, labelOffset: { alongMm: 80, acrossMm: 0 } }, LOOK, slid.out)
    expect(leaderSegments(slid.calls)).toHaveLength(0)
    const lines = slid.calls.filter((c): c is Extract<Call, { op: 'line' }> => c.op === 'line')
    expect(lines).toHaveLength(home.calls.filter((c) => c.op === 'line').length + 1)
    expect(lines[lines.length - 1].points[0]).toEqual({ x: 100, y: 10 })
  })

  it('an Area label moved out draws a leader ending in a dot on its edge', () => {
    const doc = fixture()
    const area = measure(doc, 'measure-area', {
      loops: [
        [
          { x: 0, y: 0 },
          { x: 40, y: 0 },
          { x: 40, y: 40 },
          { x: 0, y: 40 },
        ],
      ],
    })
    const moved = { ...area, labelOffset: { alongMm: 60, acrossMm: 0 } }
    const { out, calls } = recorder()
    drawMeasurementBatch(moved, { ...LOOK, fillColor: null }, out)
    const [leader] = leaderSegments(calls)
    expect(leader.pairs[1]).toEqual({ x: 40, y: 20 })
    expect(calls.filter((c) => c.op === 'fill')).toHaveLength(1)
    expect(measurementWholeLabelBox(moved, LOOK)?.center.x).toBeCloseTo(80, 0)
  })

  it('a Linear label follows its path', () => {
    const doc = fixture()
    const linear = measure(doc, 'measure-polylength', {
      points: [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
      ],
    })
    const { out, calls } = recorder()
    drawMeasurementBatch({ ...linear, labelOffset: { alongMm: 150, acrossMm: 0 } }, LOOK, out)
    const text = calls.find((c) => c.op === 'text') as Extract<Call, { op: 'text' }>
    // Up the second segment, turned along it.
    expect(text.placement.rotationRad).toBeCloseTo(Math.PI / 2)
    expect(text.placement.at.y).toBeCloseTo(50)
  })
})

describe('createMeasurementDrawer', () => {
  it('draws measurements with their live label and other markups as PDF-2', () => {
    const doc = fixture()
    const markup = measure(doc, 'measure-length', {
      a: { x: 0, y: 0 },
      b: { x: 24 * FT, y: 0 },
      offsetMm: 5,
    })
    // An own label.
    markup.labelText = 'Wall: [value]'
    const draw = createMeasurementDrawer(doc)
    const a = recorder()
    draw(markup, a.out)
    expect(textOf(a.calls)).toEqual(['Wall: 24′-0″'])
    const line = testLine('l') as PdfMarkup
    const b = recorder()
    const c = recorder()
    draw(line, b.out)
    drawMarkupBatch(line, c.out)
    expect(b.calls).toEqual(c.calls)
  })

  it('writes Not calibrated on a page without a scale', () => {
    const doc = fixture()
    const markup = measure(
      doc,
      'measure-length',
      { a: { x: 0, y: 0 }, b: { x: 50, y: 0 }, offsetMm: 5 },
      'page-2',
    )
    const { out, calls } = recorder()
    createMeasurementDrawer(doc)(markup, out)
    expect(textOf(calls)).toEqual(['Not calibrated'])
  })

  it('keeps one drawer while the scales and types are unchanged', () => {
    const doc = fixture()
    const first = measurementDrawer(doc)
    expect(measurementDrawer(structuredClone(doc))).toBe(first)
    const recalibrated = structuredClone(doc)
    recalibrated.records.calibrations[0].ratio = 96
    expect(measurementDrawer(recalibrated)).not.toBe(first)
  })

  it('keeps the drawers with and without a footprint apart, one for each', () => {
    const doc = fixture()
    const thumbnail = measurementDrawer(doc)
    const page = measurementDrawer(doc, { minFootprintMm: 2 })
    expect(page).not.toBe(thumbnail)
    expect(measurementDrawer(doc)).toBe(thumbnail)
    expect(measurementDrawer(doc, { minFootprintMm: 2 })).toBe(page)
    expect(measurementDrawer(doc, { minFootprintMm: 3 })).not.toBe(page)
    expect(measurementDrawer(doc)).toBe(thumbnail)
  })
})

describe('fadedMarkup (the veil over a sketch or a count’s item mode)', () => {
  it('fades what a measurement draws, its condition’s style in force', () => {
    const doc = fixture()
    const area = measure(doc, 'measure-area', {
      loops: [
        [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
        ],
      ],
    })
    doc.records.markups = [area]
    const faded = fadedMarkup(doc, area, 0.25) as PdfMeasurementMarkup
    const drawn = (markup: PdfMeasurementMarkup) => {
      const { out, calls } = recorder()
      measurementDrawer(doc)(markup, out)
      return calls.flatMap((call) => (call.op === 'fill' ? [call.paint.opacity] : []))
    }
    expect(drawn(faded)[0]).toBeCloseTo(drawn(area)[0] * 0.25)
    expect(area.overrides.style).toBeUndefined()
  })

  it('fades any other markup’s own style', () => {
    const doc = fixture()
    const line = testLine('a')
    expect(fadedMarkup(doc, line, 0.5).style.opacity).toBeCloseTo(line.style.opacity * 0.5)
  })
})

describe('the marker of an item with its own values (pdf-count-items.md, `CNT-4`)', () => {
  const count = (
    geometry: Partial<Extract<PdfMarkup, { kind: 'measure-count' }>['geometry']> = {},
  ) =>
    ({
      kind: 'measure-count',
      geometry: {
        points: [
          { x: 10, y: 10 },
          { x: 30, y: 10 },
        ],
        ...geometry,
      },
    }) as Extract<PdfMeasurementMarkup, { kind: 'measure-count' }>
  const HELD = { itemGroupIds: ['', 'g'], itemGroups: [{ id: 'g', quantities: { heightMm: 1 } }] }
  const fills = (markup: PdfMeasurementMarkup, look: MeasurementLook) => {
    const { out, calls } = recorder()
    drawMeasurementBatch(markup, { ...look, lines: [] }, out)
    return calls.filter((call) => call.op === 'fill')
  }
  const ROUND = { x: 30, y: 10 }

  it('draws no marker on an item on the count’s values', () => {
    const plain = fills(count(), LOOK)
    expect(fills(count({ itemGroupIds: ['', ''] }), LOOK)).toHaveLength(plain.length)
  })

  it('marks the holding item alone, inside its symbol’s box', () => {
    const plain = fills(count(), LOOK)
    const held = fills(count(HELD), LOOK)
    expect(held).toHaveLength(plain.length + 2)
    const disc = countItemMarkerDisc(LOOK, ROUND, null)
    expect(disc.center.x + disc.radiusMm).toBeCloseTo(ROUND.x + LOOK.countSizeMm / 2)
    expect(disc.center.y + disc.radiusMm).toBeCloseTo(ROUND.y + LOOK.countSizeMm / 2)
  })

  it('keeps the marker on a footprint and at the zoomed-out fallback to the symbol', () => {
    const outline = {
      kind: 'polygon' as const,
      points: [
        { x: 25, y: 5 },
        { x: 35, y: 5 },
        { x: 35, y: 15 },
        { x: 25, y: 15 },
      ],
    }
    const outlines = {
      shape: 'rectangular' as const,
      outlines: [outline, outline],
      symbolSizeMm: LOOK.countSizeMm,
    }
    const look = { ...LOOK, countOutlines: outlines } as MeasurementLook
    expect(fills(count(HELD), look).length - fills(count(), look).length).toBe(2)
    const far = { ...look, minFootprintMm: 100 }
    expect(fills(count(HELD), far).length - fills(count(), far).length).toBe(2)
  })

  it('sits in a footprint’s upper right, however small it is drawn', () => {
    const ring = [
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 2, y: 2 },
      { x: 0, y: 2 },
    ]
    const disc = countItemMarkerDisc({ countSizeMm: 10 }, { x: 1, y: 1 }, ring)
    expect(disc.radiusMm).toBeCloseTo(0.5)
    expect(disc.center).toEqual({ x: 1.5, y: 1.5 })
  })
})

describe('dimmed-drawing', () => {
  describe('dimmed markups (HI-1)', () => {
    it('draws every primitive grey at a fifth of its opacity; a picture as a grey ring', () => {
      const written: unknown[][] = []
      const out = new Proxy({} as BatchItemWriter, {
        get:
          (_, name) =>
          (...args: unknown[]) =>
            written.push([name, ...args]),
      })
      const draw: MarkupBatchDrawer = (_markup, writer) => {
        writer.line([], false, { widthMm: 1, color: '#ff0000', opacity: 1, blend: 'multiply' })
        writer.fill([], { color: '#00ff00', opacity: 0.5 })
        writer.text({ layout: {} as never, at: { x: 0, y: 0 }, rotationRad: 0, color: '#000000' })
        writer.picture([{ x: 0, y: 0 }])
      }
      const dimmed = dimmedDrawer(draw)
      expect(dimmedDrawer(draw)).toBe(dimmed)
      dimmed({} as never, out)
      expect(written[0][3]).toMatchObject({
        color: PDF_DIMMED.color,
        opacity: 0.2,
        blend: 'normal',
      })
      expect(written[1][2]).toMatchObject({ color: PDF_DIMMED.color, opacity: 0.1 })
      expect(written[2][1]).toMatchObject({ color: PDF_DIMMED.color, opacity: 0.2 })
      expect(written[3][0]).toBe('fill')
    })
  })
})

describe('markup-pictures', () => {
  describe('the texture cap of placed images (pdf-images.md, PIM-1)', () => {
    it('keeps a picture that fits', () => {
      expect(cappedTextureSize(4096, 4096)).toBeNull()
      expect(cappedTextureSize(800, 600)).toBeNull()
      expect(cappedTextureSize(0, 10)).toBeNull()
    })

    it('makes a larger one smaller, keeping its shape', () => {
      // A stored image at the import's pixel limit: 8,192 × 6,144.
      const capped = cappedTextureSize(8192, 6144)
      if (!capped) throw new Error('not capped')
      expect(capped.width * capped.height).toBeLessThanOrEqual(PDF_IMAGE.maxTexturePixels)
      expect(capped.width / capped.height).toBeCloseTo(8192 / 6144, 2)
      expect(cappedTextureSize(200, 100, 5000)).toEqual({ width: 100, height: 50 })
    })
  })
})
