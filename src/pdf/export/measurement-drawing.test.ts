/** The drawings of exported measurements (P3-m): geometry in page mm and the drawn value text. */
import { describe, expect, it } from 'vitest'
import { MM_PER_POINT } from '../../units/paper'
import {
  createCalibration,
  createMeasurementMarkup,
  createPdfDocument,
  defaultMeasureFormat,
} from '../model/factory'
import type { PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasurementGeometryMap, PdfMeasurementKind } from '../model/measurement'
import { measureValue } from '../measure/scale'
import { markupHistory, testLine } from '../commands/test-fixtures'
import type { PdfMarkup } from '../model/markup'
import { plainMarkupLabel } from '../markups/render/plain-labels'
import { measureDrawingBounds } from './appearance'
import {
  drawnPrefixes,
  loadedPlainLabelDrawing,
  MEASURE_EXPORT_DRAWING,
  measurementDrawing,
  plainLabelDrawing,
  ringCentroid,
} from './measurement-drawing'

function setup() {
  const document = createPdfDocument({
    assetId: 'a'.repeat(64),
    fileName: 'Plans.pdf',
    byteLength: 1,
    pageCount: 1,
    pages: [{ sourceIndex: 0, widthMm: 400, heightMm: 300, rotation: 0 }],
    documentId: 'doc',
  })
  document.pages[0].id = 'p'
  document.records.calibrations = [
    createCalibration(
      {
        pageId: 'p',
        ratio: 48,
        source: { kind: 'preset', presetId: 'arch-48' },
        format: defaultMeasureFormat('imperial'),
      },
      () => 'cal',
    ),
  ]
  const draw = <K extends PdfMeasurementKind>(
    kind: K,
    geometry: PdfMeasurementGeometryMap[K],
    own: Pick<PdfMeasurementMarkup, 'labelText' | 'labelOffset'> = {},
  ) => {
    const markup = createMeasurementMarkup(
      document,
      { kind, pageId: 'p', geometry, author: 'Ann' },
      () => kind,
    ) as PdfMeasurementMarkup
    Object.assign(markup, own)
    return { markup, drawing: measurementDrawing(markup, measureValue(document, markup)) }
  }
  return { draw }
}

describe('measurement drawings', () => {
  it('draws a length as a dimension line at its offset with witness lines, end marks and the value', () => {
    const { drawing } = setup().draw('measure-length', {
      a: { x: 10, y: 10 },
      b: { x: 162.4, y: 10 },
      offsetMm: 6,
    })
    const dimension = drawing.strokes.find((s) => s.patterned)!
    expect(dimension.points).toEqual([
      { x: 10, y: 16 },
      { x: 162.4, y: 16 },
    ])
    // Two witness lines and two closed arrows (filled).
    expect(drawing.strokes.filter((s) => !s.patterned && !s.closed)).toHaveLength(2)
    expect(drawing.fills).toHaveLength(2)
    const [text] = drawing.texts
    expect(text.layout.lines[0].text).toBe('24′-0″')
    expect(text.at.y).toBeGreaterThan(16)
    expect(text.rotationRad).toBeCloseTo(0)
  })

  it('fills an area with its cutouts as holes and writes the value at the centroid', () => {
    const { drawing } = setup().draw('measure-area', {
      loops: [
        [
          { x: 0, y: 0 },
          { x: 40, y: 0 },
          { x: 40, y: 20 },
          { x: 0, y: 20 },
        ],
        [
          { x: 5, y: 5 },
          { x: 10, y: 5 },
          { x: 10, y: 10 },
        ],
      ],
    })
    expect(drawing.fills[0].rings).toHaveLength(2)
    expect(drawing.strokes).toHaveLength(2)
    expect(drawing.texts[0].at).toEqual({ x: 20, y: 10 })
  })

  it('draws every loop of a region in one even-odd fill, the value at the largest loop (A10)', () => {
    const { drawing } = setup().draw('measure-area', {
      loops: [
        // A hole first, then a small separate outline, then the outline around the hole.
        [
          { x: 5, y: 5 },
          { x: 10, y: 5 },
          { x: 10, y: 10 },
        ],
        [
          { x: 100, y: 0 },
          { x: 110, y: 0 },
          { x: 110, y: 10 },
          { x: 100, y: 10 },
        ],
        [
          { x: 0, y: 0 },
          { x: 40, y: 0 },
          { x: 40, y: 20 },
          { x: 0, y: 20 },
        ],
      ],
    })
    expect(drawing.fills).toHaveLength(1)
    expect(drawing.fills[0].rings).toHaveLength(3)
    expect(drawing.strokes).toHaveLength(3)
    expect(drawing.texts[0].at).toEqual({ x: 20, y: 10 })
  })

  it('draws a count symbol per point and the count once', () => {
    const { drawing } = setup().draw('measure-count', {
      points: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
    })
    expect(drawing.fills).toHaveLength(2)
    expect(drawing.texts).toHaveLength(1)
    expect(drawing.texts[0].layout.lines[0].text).toBe('2')
  })

  it('draws the arc length sign as an arc over the value and the diameter sign as Ø', () => {
    const { drawing } = setup().draw('measure-arc-length', {
      center: { x: 100, y: 100 },
      radiusMm: 20,
      startDeg: 0,
      sweepDeg: 90,
      offsetMm: 4,
    })
    expect(drawing.texts[0].layout.lines[0].text).not.toContain('⌒')
    const sign = drawing.strokes[drawing.strokes.length - 1]
    expect(sign.points).toHaveLength(9)
    expect(drawnPrefixes('⌀ 2′-0″')).toBe('Ø 2′-0″')
    expect(drawnPrefixes('⌒ 2′-0″')).toBe('2′-0″')
  })

  it('finds the centroid of a ring', () => {
    expect(
      ringCentroid([
        { x: 0, y: 0 },
        { x: 6, y: 0 },
        { x: 0, y: 6 },
      ]),
    ).toEqual({ x: 2, y: 2 })
  })
})

describe('labels in exported drawings (pdf-labels.md, LB11, LB17, LB22)', () => {
  const length = { a: { x: 10, y: 10 }, b: { x: 162.4, y: 10 }, offsetMm: 6 }

  it('draws a dimension’s lines up to the value above its line and the rest below', () => {
    const { drawing } = setup().draw('measure-length', length, {
      labelText: 'TYP\n[value]\nU.N.O.',
    })
    expect(drawing.texts).toHaveLength(2)
    const [above, below] = drawing.texts
    expect(above.layout.lines.map((l) => l.text)).toEqual(['TYP', '24′-0″'])
    expect(below.layout.lines.map((l) => l.text)).toEqual(['U.N.O.'])
    expect(above.at.y).toBeGreaterThan(16)
    expect(below.at.y).toBeLessThan(16)
  })

  it("starts a Length's witness lines at their saved starts and holds them in the bounds", () => {
    const { draw } = setup()
    const line = { a: { x: 10, y: 10 }, b: { x: 162.4, y: 10 }, offsetMm: 6 }
    const { drawing } = draw('measure-length', { ...line, witnessAMm: -30, witnessBMm: 20 })
    const [wa, wb] = drawing.strokes.filter((s) => !s.patterned && !s.closed)
    const gap = MEASURE_EXPORT_DRAWING.witnessGapMm
    const extension = MEASURE_EXPORT_DRAWING.witnessExtensionMm
    expect(wa.points[0].x).toBeCloseTo(10)
    expect(wa.points[0].y).toBeCloseTo(-20 + gap)
    expect(wa.points[1].y).toBeCloseTo(16 + extension)
    // Its start is past the dimension line, so it runs back to it and past it.
    expect(wb.points[0].x).toBeCloseTo(162.4)
    expect(wb.points[0].y).toBeCloseTo(30 - gap)
    expect(wb.points[1].y).toBeCloseTo(16 - extension)
    const bounds = measureDrawingBounds(drawing)
    expect(bounds.minY).toBeLessThanOrEqual(-20 + gap)
    expect(bounds.maxY).toBeGreaterThanOrEqual(30 - gap)
  })

  it("draws the same with a Length's witness starts of 0 as with none", () => {
    const { draw } = setup()
    const line = { a: { x: 10, y: 10 }, b: { x: 162.4, y: 40 }, offsetMm: -6 }
    const zero = draw('measure-length', { ...line, witnessAMm: 0, witnessBMm: 0 })
    expect(zero.drawing).toEqual(draw('measure-length', line).drawing)
  })

  it('draws the label only (no Wall area or Volume lines) and nothing for an empty label', () => {
    const { draw } = setup()
    const area = {
      loops: [
        [
          { x: 0, y: 0 },
          { x: 40, y: 0 },
          { x: 40, y: 20 },
          { x: 0, y: 20 },
        ],
      ],
    }
    const drawn = draw('measure-area', area, { labelText: 'Slab\n[q:1]' }).drawing
    expect(drawn.texts).toHaveLength(1)
    expect(drawn.texts[0].layout.lines.map((l) => l.text)[0]).toBe('Slab')
    expect(draw('measure-area', area, { labelText: '' }).drawing.texts).toHaveLength(0)
  })

  it('moves a label by its offset', () => {
    const { draw } = setup()
    const home = draw('measure-length', length).drawing.texts[0].at
    const moved = draw('measure-length', length, { labelOffset: { alongMm: 5, acrossMm: 3 } })
      .drawing.texts[0].at
    expect(moved.x - home.x).toBeCloseTo(5)
    expect(moved.y - home.y).toBeCloseTo(3)
    const square = {
      loops: [
        [
          { x: 0, y: 0 },
          { x: 40, y: 0 },
          { x: 40, y: 20 },
          { x: 0, y: 20 },
        ],
      ],
    }
    const centre = draw('measure-area', square, { labelOffset: { alongMm: 4, acrossMm: -2 } })
      .drawing.texts[0].at
    expect(centre).toEqual({ x: 24, y: 8 })
  })

  it('draws a leader from a label moved away, by the canvas rule (LB5, LB19)', () => {
    const { draw } = setup()
    const near = draw('measure-length', length, { labelOffset: { alongMm: 5, acrossMm: 0 } })
    const strokes = near.drawing.strokes.length
    const away = draw('measure-length', length, { labelOffset: { alongMm: 0, acrossMm: 40 } })
    // One more stroke: the plain leader line (dimensions end in no dot, LB7).
    expect(away.drawing.strokes.length).toBe(strokes + 1)
    const leader = away.drawing.strokes.at(-1)!
    expect(leader.points[1].y).toBeCloseTo(16)
  })

  it('extends the dimension line to a label slid along it past a witness (DLB13)', () => {
    const { draw } = setup()
    const home = draw('measure-length', length).drawing
    const end = home.strokes.find((s) => s.patterned)!.points[1]
    const span = end.x - home.strokes.find((s) => s.patterned)!.points[0].x
    const slid = draw('measure-length', length, {
      labelOffset: { alongMm: span / 2 + 30, acrossMm: 0 },
    }).drawing
    // One more dimension-line stroke from the witness on, and no leader.
    const lines = slid.strokes.filter((s) => s.patterned)
    expect(lines).toHaveLength(2)
    expect(lines[1].points[0].x).toBeCloseTo(end.x)
    expect(lines[1].points[0].y).toBeCloseTo(end.y)
    expect(lines[1].points.at(-1)!.x).toBeGreaterThan(end.x + 30)
    expect(slid.strokes.filter((s) => s.label)).toHaveLength(0)
  })
})

describe('plain markup labels exported (LB22)', () => {
  it('draws the label where the canvas does, with a dot leader when moved off a line', () => {
    const line = {
      ...testLine('l'),
      labelText: 'Pipe',
      labelOffset: { alongMm: 0, acrossMm: 30 },
    } as PdfMarkup
    const document = markupHistory([line]).document
    const drawing = plainLabelDrawing(document, line)!
    expect(drawing.texts[0].at).toEqual(plainMarkupLabel(document, line)!.at)
    expect(drawing.strokes).toHaveLength(1)
    expect(drawing.fills).toHaveLength(1)
    expect(plainLabelDrawing(document, testLine('bare'))).toBeNull()
  })
})

describe('a plain label in its label font (pdf-markup-type-fonts.md, TF-2)', () => {
  it('exports in the font’s family, face, size and color, its family loaded first', async () => {
    const line = {
      ...testLine('l'),
      labelText: 'FENCE',
      labelFont: { family: 'mono', sizePt: 12, bold: true, italic: false, color: '#0000ff' },
    } as PdfMarkup
    const document = markupHistory([line]).document
    const drawing = (await loadedPlainLabelDrawing(document, line))!
    const [text] = drawing.texts
    expect(text.layout.family).toBe('mono')
    expect(text.layout.face).toBe('bold')
    expect(text.layout.heightMm).toBeCloseTo(12 * MM_PER_POINT, 9)
    expect(text.color).toBe('#0000ff')
    // Without a label font: Inter at the label height in the line's color, as before.
    const plain = plainLabelDrawing(document, { ...line, labelFont: undefined } as PdfMarkup)!
    expect(plain.texts[0].layout).not.toHaveProperty('family')
    expect(plain.texts[0].color).toBe(line.style.strokeColor)
  })
})

describe('a plain label’s background (pdf-markup-type-fonts.md, the Label popover follow-up)', () => {
  it('exports a box of the background color before the text; none without one', () => {
    const line = {
      ...testLine('l'),
      labelText: 'FENCE',
      labelFont: { family: 'inter', sizePt: 10, bold: false, italic: false, background: '#fff3bf' },
    } as PdfMarkup
    const document = markupHistory([line]).document
    const drawing = plainLabelDrawing(document, line)!
    expect(drawing.fills).toHaveLength(1)
    expect(drawing.fills[0].color).toBe('#fff3bf')
    expect(drawing.fills[0].rings[0]).toHaveLength(4)
    const plain = plainLabelDrawing(document, { ...line, labelFont: undefined } as PdfMarkup)!
    expect(plain.fills).toEqual([])
  })
})
