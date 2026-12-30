import type { PdfTextMarkupGeometry } from '../model/markup'
import { noteContentFromPlain } from '../model/note'
import { describe, expect, it } from 'vitest'
import type { PdfRawAnnotation } from '../../integrations/pdf/annotations'
import {
  type MappedAnnotation,
  type MappedMeasurement,
  mapAnnotation,
  PENDING_ASSET_ID,
  plainFallback,
} from './markups'
import { imperialMeasure, MM, rawAnnotation } from './test-fixtures'

function mapped(raw: PdfRawAnnotation): MappedAnnotation {
  const result = mapAnnotation(raw)
  if (!('mapped' in result)) throw new Error(`kept: ${result.kept}`)
  return result.mapped
}

const p = (x: number, y: number) => ({ x, y })

describe('mapAnnotation: plain kinds', () => {
  it('maps lines and arrows with their line ends', () => {
    const line = mapped(
      rawAnnotation({ subtype: 'Line', line: [p(1, 2), p(30, 2)], lineEnds: ['Circle', 'Butt'] }),
    )
    expect(line).toMatchObject({
      kind: 'line',
      subject: 'Line',
      geometry: { start: p(1, 2), end: p(30, 2), lineEnds: ['circle', 'slash'] },
    })
    const arrow = mapped(
      rawAnnotation({
        subtype: 'Line',
        intent: 'LineArrow',
        subject: 'Arrow',
        line: [p(0, 0), p(5, 5)],
        lineEnds: ['None', 'OpenArrow'],
      }),
    )
    expect(arrow).toMatchObject({ kind: 'arrow', geometry: { lineEnds: ['none', 'open'] } })
  })

  it('maps polylines, polygons and clouds, dropping repeated points', () => {
    const polyline = mapped(
      rawAnnotation({ subtype: 'PolyLine', vertices: [p(0, 0), p(0, 0), p(5, 0), p(5, 5)] }),
    )
    expect(polyline).toMatchObject({
      kind: 'polyline',
      geometry: { points: [p(0, 0), p(5, 0), p(5, 5)] },
    })
    const polygon = mapped(
      rawAnnotation({ subtype: 'Polygon', vertices: [p(0, 0), p(5, 0), p(5, 5), p(0, 0)] }),
    )
    expect(polygon).toMatchObject({
      kind: 'polygon',
      geometry: { points: [p(0, 0), p(5, 0), p(5, 5)] },
    })
    const cloud = mapped(
      rawAnnotation({
        subtype: 'Polygon',
        intent: 'PolygonCloud',
        borderEffect: { style: 'C', intensity: 1 },
        vertices: [p(0, 0), p(5, 0), p(5, 5)],
      }),
    )
    expect(cloud.kind).toBe('cloud')
    expect(
      mapAnnotation(rawAnnotation({ subtype: 'Polygon', vertices: [p(0, 0), p(1, 1)] })),
    ).toEqual({ kept: 'invalid' })
  })

  it('maps squares and circles to boxes inside /RD, cloudy with /BE /C', () => {
    const rectangle = mapped(
      rawAnnotation({
        subtype: 'Square',
        rect: { minX: 10, minY: 10, maxX: 40, maxY: 30 },
        rectDifferencesMm: [1, 2, 3, 4],
        interiorColor: '#00ff00',
        opacity: 0.5,
        border: { widthMm: 2 * MM, style: 'D', dashMm: [16 * MM, 8 * MM] },
      }),
    )
    expect(rectangle).toMatchObject({
      kind: 'rectangle',
      geometry: {
        box: { center: { x: 24, y: 19 }, widthMm: 26, heightMm: 14, rotationDeg: 0 },
        cloudy: false,
      },
      style: { strokeColor: '#ff0000', fillColor: '#00ff00', opacity: 0.5, linePattern: 'dashed' },
    })
    expect(rectangle.style.lineWidthMm).toBeCloseTo(2 * MM)
    const ellipse = mapped(
      rawAnnotation({ subtype: 'Circle', borderEffect: { style: 'C', intensity: 2 } }),
    )
    expect(ellipse).toMatchObject({ kind: 'ellipse', geometry: { cloudy: true } })
  })

  it('maps text boxes with the font of /DS and /Q, and callouts with their leader', () => {
    const textBox = mapped(
      rawAnnotation({
        subtype: 'FreeText',
        contents: 'Pour B',
        defaultStyle: 'font: Arial 12pt; font-weight:bold; text-align:center; color:#0000FF',
        quadding: 2,
      }),
    )
    expect(textBox).toMatchObject({
      kind: 'text-box',
      geometry: {
        content: { paragraphs: [{ runs: [{ text: 'Pour B' }] }] },
        fit: 'grow',
        verticalAlign: 'top',
      },
      style: {
        font: {
          family: 'arimo',
          sizePt: 12,
          bold: true,
          italic: false,
          underline: false,
          strike: false,
          color: '#0000ff',
          align: 'right',
        },
      },
    })
    const fromDa = mapped(
      rawAnnotation({
        subtype: 'FreeText',
        contents: 'x',
        defaultAppearance: '0 0.5 0 rg /HeOb 9 Tf',
      }),
    )
    expect(fromDa.style.font).toMatchObject({
      sizePt: 9,
      italic: true,
      color: '#008000',
      align: 'left',
    })
    const callout = mapped(
      rawAnnotation({
        subtype: 'FreeText',
        intent: 'FreeTextCallout',
        contents: 'Check',
        rect: { minX: 0, minY: 0, maxX: 50, maxY: 30 },
        rectDifferencesMm: [20, 10, 0, 0],
        calloutLine: [p(1, 1), p(10, 15), p(20, 20)],
      }),
    )
    expect(callout).toMatchObject({
      kind: 'callout',
      geometry: {
        content: { paragraphs: [{ runs: [{ text: 'Check' }] }] },
        leaders: [{ side: 'left', knee: p(10, 15), tips: [p(1, 1)] }],
        // No `/LE`: no end (the PDF default; Bluebeam's callouts without an arrow).
        leaderEnd: 'none',
        box: { widthMm: 30, heightMm: 20 },
      },
    })
    const arrowed = mapped(
      rawAnnotation({
        subtype: 'FreeText',
        intent: 'FreeTextCallout',
        contents: 'Check',
        calloutLine: [p(1, 1), p(10, 15), p(20, 20)],
        lineEnds: ['OpenArrow'],
      }),
    )
    expect(arrowed.geometry).toMatchObject({ leaderEnd: 'open' })
    // Two points: the knee on the box point, which lies off the box here.
    const straight = mapped(
      rawAnnotation({
        subtype: 'FreeText',
        intent: 'FreeTextCallout',
        contents: 'Check',
        rect: { minX: 0, minY: 0, maxX: 50, maxY: 30 },
        rectDifferencesMm: [20, 10, 0, 0],
        calloutLine: [p(1, 1), p(10, 15)],
      }),
    )
    expect(straight.geometry).toMatchObject({
      leaders: [{ side: 'left', knee: p(10, 15), tips: [p(1, 1)] }],
    })
    // The callout intent without a line: a callout with no leader.
    const bare = mapped(
      rawAnnotation({ subtype: 'FreeText', intent: 'FreeTextCallout', contents: 'Check' }),
    )
    expect(bare).toMatchObject({ kind: 'callout', geometry: { leaders: [] } })
    const plainBox = mapped(rawAnnotation({ subtype: 'FreeText', contents: 'Check' }))
    expect(plainBox).toMatchObject({ kind: 'text-box', geometry: { leaders: [] } })
  })

  it('takes the text of /RC when /Contents is empty, and keeps a text box without text drawn', () => {
    const text = mapped(
      rawAnnotation({
        subtype: 'FreeText',
        richText: '<body><p>First &amp; one</p><p>Second</p></body>',
      }),
    )
    expect(text.geometry).toMatchObject({
      content: {
        paragraphs: [{ runs: [{ text: 'First & one' }] }, { runs: [{ text: 'Second' }] }],
      },
    })
    expect(mapAnnotation(rawAnnotation({ subtype: 'FreeText', contents: '  ' }))).toEqual({
      kept: 'invalid',
    })
  })

  it('maps ink as pen or highlighter', () => {
    const pen = mapped(rawAnnotation({ subtype: 'Ink', inkList: [[p(0, 0), p(1, 1)], [p(2, 2)]] }))
    expect(pen).toMatchObject({
      kind: 'pen',
      geometry: {
        strokes: [
          [p(0, 0), p(1, 1)],
          [p(2, 2), p(2, 2)],
        ],
      },
    })
    // Foreign ink has no points as drawn: it reads as drawn at smoothing 0.
    expect((pen as unknown as { geometry: object }).geometry).not.toHaveProperty('drawn')
    expect(
      mapped(
        rawAnnotation({ subtype: 'Ink', blendMode: 'Multiply', inkList: [[p(0, 0), p(1, 1)]] }),
      ).kind,
    ).toBe('highlighter')
  })

  it('maps text markups with quads in saved corner order', () => {
    // Acrobat's order: upper-left, upper-right, lower-left, lower-right.
    const highlight = mapped(
      rawAnnotation({
        subtype: 'Highlight',
        contents: 'word',
        strokeColor: '#ffff00',
        quadPoints: [[p(0, 10), p(20, 10), p(0, 0), p(20, 0)]],
      }),
    )
    expect(highlight).toMatchObject({
      kind: 'text-markup',
      subject: 'Highlight',
      geometry: {
        variant: 'highlight',
        text: 'word',
        quads: [[p(0, 0), p(20, 0), p(20, 10), p(0, 10)]],
      },
      style: { strokeColor: '#ffff00', fillColor: null },
    })
    const strike = mapped(
      rawAnnotation({
        subtype: 'StrikeOut',
        quadPoints: [[p(0, 0), p(20, 0), p(20, 10), p(0, 10)]],
      }),
    )
    expect(strike).toMatchObject({
      subject: 'Strikeout',
      geometry: { variant: 'strikeout', quads: [[p(0, 0), p(20, 0), p(20, 10), p(0, 10)]] },
    })
    expect(
      mapped(
        rawAnnotation({ subtype: 'Underline', quadPoints: [[p(0, 1), p(1, 1), p(0, 0), p(1, 0)]] }),
      ).geometry,
    ).toMatchObject({
      variant: 'underline',
    })
  })

  it('maps notes at the top-left of their rectangle', () => {
    expect(mapped(rawAnnotation({ subtype: 'Text', contents: 'Note text' }))).toMatchObject({
      kind: 'note',
      geometry: {
        anchor: p(10, 20),
        content: noteContentFromPlain('Note text'),
        // No `/Popup`: the default box beside the icon, closed, raised onto the page (N15).
        popup: { box: { x: 19.06, y: 40, widthMm: 60, heightMm: 40 }, open: false },
      },
      style: { noteIcon: 'comment', font: { color: '#000000', sizePt: 10 } },
    })
  })

  it('reads a note’s /RC, /Name and /Popup with its /Rect and /Open (N15)', () => {
    const note = rawAnnotation({
      subtype: 'Text',
      contents: 'Bold plain',
      richText:
        '<body xmlns="http://www.w3.org/1999/xhtml"><p><span style="font-weight:bold">Bold</span> plain</p></body>',
      serialized: { Name: '/Key' },
    })
    const popup = rawAnnotation({
      subtype: 'Popup',
      rect: { minX: 40, minY: 100, maxX: 120, maxY: 150 },
      serialized: { Open: 'true' },
    })
    const result = mapAnnotation(note, 1, { popup, page: { widthMm: 210, heightMm: 297 } })
    if (!('mapped' in result)) throw new Error('kept')
    expect(result.mapped).toMatchObject({
      kind: 'note',
      geometry: {
        content: { paragraphs: [{ runs: [{ text: 'Bold', bold: true }, { text: ' plain' }] }] },
        popup: { box: { x: 40, y: 150, widthMm: 80, heightMm: 50 }, open: true },
      },
      style: { noteIcon: 'key' },
    })
    // An unknown name is kept; a note's own `/Open` without a popup opens the default box.
    const own = mapped(
      rawAnnotation({
        subtype: 'Text',
        contents: 'x',
        serialized: { Name: '/Pushpin', Open: 'true' },
      }),
    )
    expect(own).toMatchObject({
      style: { noteIcon: '/Pushpin' },
      geometry: { popup: { open: true } },
    })
  })

  it('tells a text markup’s covered text from its note (N17)', () => {
    const quadPoints = [[p(0, 10), p(20, 10), p(0, 0), p(20, 0)]]
    const coveredText = () => 'Fire-rated  WALL'
    const map = (fields: Partial<PdfRawAnnotation>, covered = true) => {
      const result = mapAnnotation(
        rawAnnotation({ subtype: 'Highlight', quadPoints, ...fields }),
        1,
        covered ? { coveredText } : {},
      )
      if (!('mapped' in result)) throw new Error('kept')
      return result.mapped.geometry as PdfTextMarkupGeometry
    }
    // The page text under the quads, ignoring whitespace and case: the covered text (Bluebeam).
    expect(map({ contents: 'fire-rated wall' })).toMatchObject({
      text: 'fire-rated wall',
      note: null,
    })
    // Other text: the note, the covered text from the page (Acrobat).
    const note = map({ contents: 'Check the rating' })
    expect(note.text).toBe('Fire-rated  WALL')
    expect(note.note).toMatchObject({
      content: noteContentFromPlain('Check the rating'),
      popup: { open: false },
    })
    // Without the page text only `/RC` makes a note.
    expect(map({ contents: 'Check the rating' }, false)).toMatchObject({
      text: 'Check the rating',
      note: null,
    })
    expect(
      map({ contents: 'Check', richText: '<body><p>Check</p></body>' }, false).note,
    ).toMatchObject({ content: noteContentFromPlain('Check') })
  })

  it('maps stamps and snapshots to stamps that need their appearance', () => {
    const snapshot = mapped(
      rawAnnotation({
        subtype: 'Stamp',
        intent: 'StampSnapshot',
        appearance: { normal: '9 0 R', states: null, state: null, bbox: null, matrix: null },
      }),
    )
    expect(snapshot).toMatchObject({
      kind: 'stamp',
      subject: 'Snapshot',
      geometry: {
        source: { kind: 'snapshot', assetId: PENDING_ASSET_ID, mediaType: 'application/pdf' },
      },
      asset: { kind: 'stamp-pdf', appearanceRef: '9 0 R' },
    })
    const custom = mapped(
      rawAnnotation({ subtype: 'Stamp', subject: 'Approved', serialized: { Name: '/Approved' } }),
    )
    expect(custom.geometry).toMatchObject({ source: { kind: 'custom', name: 'Approved' } })
    expect(mapAnnotation(rawAnnotation({ subtype: 'Stamp', appearance: null }))).toEqual({
      kept: 'asset',
    })
  })

  it('reads a snapshot without our border and fill: its kept appearance draws the frame', () => {
    const framed: Partial<PdfRawAnnotation> = {
      subtype: 'Stamp',
      strokeColor: '#ff0000',
      interiorColor: '#ffff00',
      border: { widthMm: 0.5, style: 'S', dashMm: null },
      appearance: { normal: '9 0 R', states: null, state: null, bbox: null, matrix: null },
    }
    const snapshot = mapped(rawAnnotation({ ...framed, intent: 'StampSnapshot' }))
    expect(snapshot.style).toMatchObject({
      strokeColor: '#ff0000',
      lineWidthMm: 0,
      fillColor: null,
    })
    const custom = mapped(rawAnnotation(framed))
    expect(custom.style).toMatchObject({ lineWidthMm: 0.5, fillColor: '#ffff00' })
  })

  it('maps Bluebeam images to image markups that need their /Image', () => {
    const image = mapped(
      rawAnnotation({ subtype: 'Square', intent: 'SquareImage', serialized: { Image: '12 0 R' } }),
    )
    expect(image).toMatchObject({
      kind: 'image',
      subject: 'Image',
      asset: { kind: 'image', imageRef: '12 0 R' },
    })
  })

  it('keeps links, widgets and other subtypes drawn', () => {
    for (const subtype of ['Link', 'Widget', 'FileAttachment', '3D', 'Sound', 'Redact'])
      expect(mapAnnotation(rawAnnotation({ subtype }))).toEqual({ kept: 'unsupported' })
  })
})

describe('mapAnnotation: measurements', () => {
  const measure = imperialMeasure(96, '1/8 in = 1 ft')

  it('maps a length dimension with its offset, end marks, label and scale', () => {
    const length = mapped(
      rawAnnotation({
        subtype: 'Line',
        intent: 'LineDimension',
        subject: 'Length Measurement',
        contents: '24\'-0"',
        line: [p(10, 10), p(110, 10)],
        leaderMm: { length: -5, extension: 1, offset: 0 },
        lineEnds: ['Slash', 'Slash'],
        measure,
        bluebeam: {
          measurementTypes: 130,
          label: 'REBAR D-1',
          depth: null,
          depthUnit: null,
          patternName: null,
          lineStyleName: null,
          columnData: null,
          keys: {},
        },
      }),
    ) as MappedMeasurement
    expect(length).toMatchObject({
      kind: 'measure-length',
      subject: 'Length Measurement',
      geometry: { a: p(10, 10), b: p(110, 10), offsetMm: -5 },
      lineEnds: 'tick',
      label: 'REBAR D-1',
    })
    expect(length.scale?.ratio).toBe(96)
    expect(length.scale?.format.length).toEqual({ units: 'imperial', imperialDenominator: 8 })
  })

  it('maps polylength, angle, area, perimeter and volume', () => {
    expect(
      mapped(
        rawAnnotation({
          subtype: 'PolyLine',
          intent: 'PolyLineDimension',
          vertices: [p(0, 0), p(5, 0), p(5, 5)],
          measure,
        }),
      ).kind,
    ).toBe('measure-polylength')
    const angle = mapped(
      rawAnnotation({
        subtype: 'PolyLine',
        intent: 'PolyLineAngle',
        vertices: [p(10, 0), p(0, 0), p(0, 4)],
      }),
    )
    expect(angle).toMatchObject({
      kind: 'measure-angle',
      geometry: { a: p(10, 0), vertex: p(0, 0), b: p(0, 4), radiusMm: 2 },
    })
    const loop = [p(0, 0), p(10, 0), p(10, 10), p(0, 10)]
    const area = mapped(
      rawAnnotation({
        subtype: 'Polygon',
        intent: 'PolygonDimension',
        vertices: loop,
        measure,
        bluebeam: { ...rawAnnotation().bluebeam, measurementTypes: 129 },
      }),
    )
    expect(area).toMatchObject({ kind: 'measure-area', geometry: { loops: [loop] } })
    expect(
      mapped(
        rawAnnotation({
          subtype: 'Polygon',
          intent: 'PolygonDimension',
          subject: 'Perimeter',
          vertices: loop,
          measure,
        }),
      ).kind,
    ).toBe('measure-perimeter')
    const volume = mapped(
      rawAnnotation({
        subtype: 'Polygon',
        intent: 'PolygonVolume',
        vertices: loop,
        measure,
        bluebeam: { ...rawAnnotation().bluebeam, depth: 2, depthUnit: 'ft' },
      }),
    ) as MappedMeasurement
    expect(volume).toMatchObject({ kind: 'measure-area', quantities: { depthMm: 609.6 } })
  })

  it('maps Revu 2015 open perimeters as polylength', () => {
    expect(
      mapped(
        rawAnnotation({
          subtype: 'PolyLine',
          intent: 'PolyLineDimension',
          subject: 'Perimeter Measurement',
          vertices: [p(0, 0), p(5, 0)],
          measure,
        }),
      ).kind,
    ).toBe('measure-polylength')
  })

  it('reads a measure without a usable /X unit from /R, and none at all as uncalibrated', () => {
    const fromText = mapped(
      rawAnnotation({
        subtype: 'Line',
        intent: 'LineDimension',
        line: [p(0, 0), p(1, 0)],
        measure: { ...measure, realMmPerPaperMm: null, ratioText: '1/4" = 1\'-0"' },
      }),
    ) as MappedMeasurement
    expect(fromText.scale?.ratio).toBe(48)
    const none = mapped(
      rawAnnotation({ subtype: 'Line', intent: 'LineDimension', line: [p(0, 0), p(1, 0)] }),
    ) as MappedMeasurement
    expect(none.scale).toBeNull()
  })

  it('falls back to the plain kind when the measurement geometry is not valid', () => {
    const angle = rawAnnotation({
      subtype: 'PolyLine',
      intent: 'PolyLineAngle',
      vertices: [p(0, 0), p(1, 0)],
    })
    expect(mapAnnotation(angle)).toMatchObject({ mapped: { kind: 'polyline' } })
    expect(
      plainFallback(
        rawAnnotation({
          subtype: 'Line',
          intent: 'LineDimension',
          line: [p(0, 0), p(1, 0)],
          measure,
        }),
      ),
    ).toMatchObject({
      mapped: { kind: 'line' },
    })
  })
})

describe('polygons with holes (A5)', () => {
  const mappedRegion = (vertices: { x: number; y: number }[]) => {
    const result = mapAnnotation(
      rawAnnotation({
        subtype: 'Polygon',
        intent: 'PolygonDimension',
        vertices,
        measure: imperialMeasure(96, '1/8 in = 1 ft'),
        bluebeam: { ...rawAnnotation().bluebeam, measurementTypes: 129 },
      }),
    )
    if (!('mapped' in result)) throw new Error('not mapped')
    return (result.mapped as MappedMeasurement).geometry as { loops: unknown[][] }
  }

  it('reads closed rings one after another as the loops of one region', () => {
    const outer = [p(0, 0), p(100, 0), p(100, 100), p(0, 100)]
    const hole = [p(20, 20), p(40, 20), p(40, 40), p(20, 40)]
    const apart = [p(200, 0), p(220, 0), p(220, 20)]
    const geometry = mappedRegion([...outer, outer[0], ...hole, hole[0], ...apart, apart[0]])
    expect(geometry.loops).toEqual([outer, hole, apart])
  })

  it('keeps one outline when the rings do not make a valid region', () => {
    const outer = [p(0, 0), p(100, 0), p(100, 100), p(0, 100)]
    const crossing = [p(90, 20), p(140, 20), p(140, 40)]
    const geometry = mappedRegion([...outer, outer[0], ...crossing, crossing[0]])
    expect(geometry.loops).toHaveLength(1)
  })
})
