import { describe, expect, it } from 'vitest'
import type { PdfCalibration } from './calibration'
import { PDF_SCHEMA_VERSION, type PdfDocument } from './document'
import {
  createCalibration,
  createMeasurementMarkup,
  createPdfDocument,
  defaultMeasureFormat,
} from './factory'
import { type PdfMarkup } from './markup'
import { SCALE_REGIONS_OVERLAP_MESSAGE } from './measure-validation'
import { PDF_MEASUREMENT_KINDS, type PdfMeasurementGeometryMap } from './measurement'
import {
  defaultMeasurementType,
  defaultMeasurementTypeId,
  type PdfMeasurementType,
} from './measurement-type'
import { flattenVertices, isSimplePolygon, polygonInside, polygonsOverlap } from './polygon'
import { parsePdfDocument, readPdfDocument, serializePdfDocument } from './serialization'
import { pdfDocumentErrors } from './validation'

const ASSET = 'c'.repeat(64)
const AT = '2026-10-12T10:00:00.000Z'

function base(): PdfDocument {
  let n = 0
  return createPdfDocument(
    {
      assetId: ASSET,
      fileName: 'Plans.pdf',
      byteLength: 10,
      pageCount: 2,
      pages: [0, 1].map((sourceIndex) => ({
        sourceIndex,
        widthMm: 914.4,
        heightMm: 609.6,
        rotation: 0,
      })),
    },
    () => `id-${++n}`,
  )
}

const rect = (x: number, y: number, w: number, h: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

/** 1/4″ = 1′-0″ on page 1, a 1″ = 1′-0″ detail region in its corner, 1:50 on page 2. */
function calibrations(doc: PdfDocument): PdfCalibration[] {
  let n = 0
  const id = () => `cal-${++n}`
  return [
    createCalibration(
      {
        pageId: doc.pages[0].id,
        ratio: 48,
        source: { kind: 'preset', presetId: 'arch-48' },
        format: defaultMeasureFormat('imperial'),
      },
      id,
    ),
    createCalibration(
      {
        pageId: doc.pages[0].id,
        region: { name: 'Detail 5', outline: rect(700, 400, 200, 200) },
        ratio: 12,
        source: { kind: 'points', a: { x: 710, y: 410 }, b: { x: 735.4, y: 410 }, realMm: 304.8 },
        format: defaultMeasureFormat('imperial'),
      },
      id,
    ),
    createCalibration(
      {
        pageId: doc.pages[1].id,
        ratio: 50,
        source: { kind: 'preset', presetId: 'metric-50' },
        format: defaultMeasureFormat('metric'),
      },
      id,
    ),
  ]
}

const GEOMETRY: PdfMeasurementGeometryMap = {
  // 24′-0″ at 1/4″ = 1′-0″: 152.4 mm of paper.
  'measure-length': { a: { x: 50, y: 50 }, b: { x: 202.4, y: 50 }, offsetMm: 6, stringId: 's-1' },
  'measure-polylength': {
    points: [
      { x: 10, y: 100, bulge: 0.4142 },
      { x: 60, y: 100 },
      { x: 60, y: 160 },
    ],
  },
  // 20′ × 30′ room with a 4′ × 6′ cutout at 1/4″.
  'measure-area': {
    loops: [rect(100, 200, 127, 190.5), rect(120, 220, 25.4, 38.1)],
  },
  'measure-perimeter': {
    loops: [
      [
        { x: 300, y: 200 },
        { x: 400, y: 200, bulge: -0.3 },
        { x: 400, y: 300 },
        { x: 300, y: 300 },
      ],
    ],
  },
  'measure-count': {
    points: [
      { x: 500, y: 100 },
      { x: 520, y: 100 },
      { x: 540, y: 110 },
    ],
  },
  'measure-angle': {
    vertex: { x: 500, y: 300 },
    a: { x: 560, y: 300 },
    b: { x: 500, y: 360 },
    radiusMm: 20,
  },
  // A 10′ radius arc at 1/4″: 63.5 mm.
  'measure-radius': { center: { x: 300, y: 450 }, radiusMm: 63.5, angleDeg: 30 },
  'measure-diameter': { center: { x: 300, y: 450 }, radiusMm: 63.5, angleDeg: 210 },
  'measure-arc-length': {
    center: { x: 300, y: 450 },
    radiusMm: 63.5,
    startDeg: 0,
    sweepDeg: 90,
    offsetMm: 5,
  },
}

/** A document with calibrations and one measurement of every kind. */
function measured(): PdfDocument {
  const doc = base()
  doc.records.calibrations = calibrations(doc)
  let n = 0
  doc.records.markups = PDF_MEASUREMENT_KINDS.map((kind) =>
    createMeasurementMarkup(
      doc,
      { kind, pageId: doc.pages[0].id, geometry: GEOMETRY[kind], author: 'Maria', at: AT },
      () => `m-${++n}`,
    ),
  ) as PdfMarkup[]
  return doc
}

const changed = (change: (doc: Record<string, any>) => void): Record<string, any> => {
  const doc = structuredClone(measured()) as Record<string, any>
  change(doc)
  return doc
}
const ofKind = (doc: Record<string, any>, kind: string): Record<string, any> =>
  doc.records.markups.find((m: PdfMarkup) => m.kind === kind)

describe('PDF schema 3 measurements', () => {
  it('round-trips calibrations and one measurement of every kind', () => {
    const doc = measured()
    expect(pdfDocumentErrors(doc)).toEqual([])
    expect(doc.pdfSchemaVersion).toBe(PDF_SCHEMA_VERSION)
    const read = parsePdfDocument(serializePdfDocument(doc))
    expect(read).toEqual({ status: 'ok', document: doc, upgraded: false })
    for (const kind of PDF_MEASUREMENT_KINDS) {
      const markup = ofKind(doc, kind)
      expect(markup.typeId).toBe(defaultMeasurementTypeId(kind))
      expect(markup.subject).toBe(defaultMeasurementType(kind).subject)
      expect(markup.overrides).toEqual({})
    }
  })

  it('rounds measurement and calibration points to 0.001 mm, region outlines to 0.01 mm, keeping sizes and bulges', () => {
    const doc = changed((d) => {
      ofKind(d, 'measure-length').geometry.a = { x: 50.0004, y: 49.9996 }
      ofKind(d, 'measure-length').geometry.offsetMm = 6.12345
      ofKind(d, 'measure-area').geometry.loops[1][0] = { x: 120.0001, y: 220.0009 }
      ofKind(d, 'measure-polylength').geometry.points[0] = { x: 10.0006, y: 100, bulge: 0.41421 }
      ofKind(d, 'measure-radius').geometry.center = { x: 300.3333, y: 450 }
      d.records.calibrations[1].source.a = { x: 710.0004, y: 410.0006 }
      d.records.calibrations[1].region.outline[0] = { x: 700.001, y: 400.002 }
    }) as PdfDocument
    const read = parsePdfDocument(serializePdfDocument(doc))
    if (read.status !== 'ok') throw new Error(read.errors.join(' '))
    const saved = read.document as unknown as Record<string, any>
    expect(ofKind(saved, 'measure-length').geometry).toMatchObject({
      a: { x: 50, y: 50 },
      offsetMm: 6.12345,
    })
    expect(ofKind(saved, 'measure-area').geometry.loops[1][0]).toEqual({ x: 120, y: 220.001 })
    expect(ofKind(saved, 'measure-polylength').geometry.points[0]).toEqual({
      x: 10.001,
      y: 100,
      bulge: 0.41421,
    })
    expect(ofKind(saved, 'measure-radius').geometry.center.x).toBe(300.333)
    expect(saved.records.calibrations[1].source.a).toEqual({ x: 710, y: 410.001 })
    expect(saved.records.calibrations[1].region.outline[0]).toEqual({ x: 700, y: 400 })
  })

  it('accepts adjacent regions, a region without a page scale and type overrides', () => {
    const doc = changed((d) => {
      d.records.calibrations.push({
        ...structuredClone(d.records.calibrations[1]),
        id: 'cal-beside',
        region: { name: 'Detail 6', outline: rect(500, 400, 200, 200) },
      })
      d.records.calibrations.push({
        ...structuredClone(d.records.calibrations[1]),
        id: 'cal-p2',
        pageId: d.pages[1].id,
      })
      d.records.calibrations.splice(2, 1)
      d.records.measurementTypes.push({
        ...defaultMeasurementType('measure-area'),
        id: 'slab',
        name: 'Slab area',
        quantities: { depthMm: 101.6, slopeRad: 0.4636, wastePercent: 10 },
      })
      d.records.measurementTypes.push({
        ...defaultMeasurementType('measure-length'),
        id: 'wall',
        name: 'Slab area',
        quantities: { heightMm: 2438.4 },
      })
      const area = ofKind(d, 'measure-area')
      area.typeId = 'slab'
      area.overrides = { quantities: { depthMm: 152.4 }, style: { fillColor: '#00ff00' } }
      ofKind(d, 'measure-perimeter').overrides = { quantities: { perimeterFrom: 'inner' } }
      ofKind(d, 'measure-count').overrides = { countSymbol: 'diamond', countSizeMm: 4 }
      ofKind(d, 'measure-angle').overrides = { lineEnds: 'tick', textColor: '#0000ff' }
    })
    expect(pdfDocumentErrors(doc)).toEqual([])
  })

  it('refuses every invalid PDF-3 record atomically', () => {
    const cases: Array<[string, (d: Record<string, any>) => void]> = [
      [
        'overlapping regions',
        (d) =>
          d.records.calibrations.push({
            ...structuredClone(d.records.calibrations[1]),
            id: 'cal-x',
            region: { name: 'Overlap', outline: rect(650, 350, 100, 100) },
          }),
      ],
      [
        'a region inside another',
        (d) =>
          d.records.calibrations.push({
            ...structuredClone(d.records.calibrations[1]),
            id: 'cal-x',
            region: { name: 'Inner', outline: rect(750, 450, 10, 10) },
          }),
      ],
      [
        'the same region twice',
        (d) =>
          d.records.calibrations.push({
            ...structuredClone(d.records.calibrations[1]),
            id: 'cal-x',
            region: { name: 'Copy', outline: rect(700, 400, 200, 200) },
          }),
      ],
      [
        'two page scales',
        (d) =>
          d.records.calibrations.push({ ...structuredClone(d.records.calibrations[0]), id: 'x' }),
      ],
      ['unknown page', (d) => (d.records.calibrations[0].pageId = 'nope')],
      ['repeated calibration id', (d) => (d.records.calibrations[1].id = 'cal-1')],
      ['ratio too small', (d) => (d.records.calibrations[0].ratio = 0.0001)],
      ['ratio too large', (d) => (d.records.calibrations[0].ratio = 1e6)],
      ['ratio NaN', (d) => (d.records.calibrations[0].ratio = Number.NaN)],
      [
        'self-crossing region',
        (d) =>
          (d.records.calibrations[1].region.outline = [
            { x: 700, y: 400 },
            { x: 800, y: 500 },
            { x: 800, y: 400 },
            { x: 700, y: 500 },
          ]),
      ],
      ['two-point region', (d) => d.records.calibrations[1].region.outline.splice(2)],
      ['blank region name', (d) => (d.records.calibrations[1].region.name = ' ')],
      ['source kind', (d) => (d.records.calibrations[0].source = { kind: 'guess' })],
      ['zero real length', (d) => (d.records.calibrations[1].source.realMm = 0)],
      ['area unit', (d) => (d.records.calibrations[0].format.areaUnit = 'acre')],
      ['decimals', (d) => (d.records.calibrations[0].format.areaDecimals = 9)],
      ['length units', (d) => (d.records.calibrations[0].format.length.units = 'cubits')],
      ['slope format', (d) => (d.records.calibrations[0].format.slopeFormat = 'grade')],
      ['unknown typeId', (d) => (ofKind(d, 'measure-length').typeId = 'nope')],
      [
        'typeId of another kind',
        (d) => (ofKind(d, 'measure-length').typeId = defaultMeasurementTypeId('measure-area')),
      ],
      ['missing overrides', (d) => delete ofKind(d, 'measure-length').overrides],
      ['override field', (d) => (ofKind(d, 'measure-length').overrides.extra = 1)],
      [
        'override color',
        (d) => (ofKind(d, 'measure-length').overrides.style = { strokeColor: 'red' }),
      ],
      [
        'quantity on the wrong kind',
        (d) => (ofKind(d, 'measure-length').overrides.quantities = { depthMm: 10 }),
      ],
      [
        'waste on an angle',
        (d) => (ofKind(d, 'measure-angle').overrides.quantities = { wastePercent: 5 }),
      ],
      [
        'slope of 90°',
        (d) => (ofKind(d, 'measure-area').overrides.quantities = { slopeRad: Math.PI / 2 }),
      ],
      ['end marks on an area', (d) => (ofKind(d, 'measure-area').overrides.lineEnds = 'tick')],
      ['label', (d) => (ofKind(d, 'measure-count').label = 3)],
      [
        'typeId on a plain markup',
        (d) =>
          d.records.markups.push({
            ...ofKind(d, 'measure-length'),
            kind: 'line',
            id: 'pl',
            geometry: { start: { x: 0, y: 0 }, end: { x: 1, y: 1 }, lineEnds: ['none', 'none'] },
          }),
      ],
      [
        'a loop twice',
        (d) =>
          ofKind(d, 'measure-area').geometry.loops.push(
            structuredClone(ofKind(d, 'measure-area').geometry.loops[0]),
          ),
      ],
      [
        'loops crossing',
        (d) => (ofKind(d, 'measure-area').geometry.loops[1] = rect(90, 210, 30, 30)),
      ],
      [
        'overlapping holes',
        (d) => ofKind(d, 'measure-area').geometry.loops.push(rect(130, 230, 30, 30)),
      ],
      ['no loops', (d) => (ofKind(d, 'measure-area').geometry.loops = [])],
      [
        'perimeter from',
        (d) =>
          (ofKind(d, 'measure-perimeter').overrides = { quantities: { perimeterFrom: 'all' } }),
      ],
      ['saved cutouts', (d) => (ofKind(d, 'measure-area').geometry.cutouts = [])],
      [
        'self-crossing outer loop',
        (d) =>
          (ofKind(d, 'measure-perimeter').geometry.loops[0] = [
            { x: 0, y: 0 },
            { x: 10, y: 10 },
            { x: 10, y: 0 },
            { x: 0, y: 10 },
          ]),
      ],
      ['count without points', (d) => (ofKind(d, 'measure-count').geometry.points = [])],
      ['NaN length point', (d) => (ofKind(d, 'measure-length').geometry.b.x = Number.NaN)],
      ['zero-length length', (d) => (ofKind(d, 'measure-length').geometry.b = { x: 50, y: 50 })],
      ['bulge past the end', (d) => (ofKind(d, 'measure-polylength').geometry.points[2].bulge = 1)],
      ['one-point polylength', (d) => ofKind(d, 'measure-polylength').geometry.points.splice(1)],
      ['angle radius', (d) => (ofKind(d, 'measure-angle').geometry.radiusMm = 0)],
      ['leader angle', (d) => (ofKind(d, 'measure-radius').geometry.angleDeg = 360)],
      ['zero sweep', (d) => (ofKind(d, 'measure-arc-length').geometry.sweepDeg = 0)],
      ['geometry field', (d) => (ofKind(d, 'measure-count').geometry.symbol = 'circle')],
      [
        'repeated type name in a kind',
        (d) =>
          d.records.measurementTypes.push({
            ...defaultMeasurementType('measure-area'),
            id: 'other',
            name: 'default',
          }),
      ],
      [
        'no type of a kind',
        (d) => {
          d.records.measurementTypes = d.records.measurementTypes.filter(
            (type: PdfMeasurementType) => type.kind !== 'measure-angle',
          )
          d.records.markups = d.records.markups.filter((m: PdfMarkup) => m.kind !== 'measure-angle')
        },
      ],
      ['type kind', (d) => (d.records.measurementTypes[0].kind = 'line')],
      ['type end marks on count', (d) => (d.records.measurementTypes[4].lineEnds = 'dot')],
      ['type count size', (d) => (d.records.measurementTypes[4].countSizeMm = 0)],
      ['type font', (d) => (d.records.measurementTypes[0].style.font = { sizePt: 10 })],
      ['missing list setup', (d) => delete d.records.markupsList],
      ['no columns', (d) => (d.records.markupsList.columns = [])],
      ['unknown column', (d) => d.records.markupsList.columns.push({ id: 'cost', widthPx: null })],
      [
        'repeated column',
        (d) => d.records.markupsList.columns.push({ id: 'subject', widthPx: 90 }),
      ],
      ['column width', (d) => (d.records.markupsList.columns[0].widthPx = 0)],
      ['filter kind', (d) => (d.records.markupsList.filter.kinds = ['sticker'])],
      ['filter text', (d) => delete d.records.markupsList.filter.text],
      ['sort', (d) => (d.records.markupsList.sort = { columnId: 'subject', direction: 'up' })],
      ['grouping', (d) => (d.records.markupsList.groupBy = 'color')],
      ['page scale regions', (d) => (d.pages[0].scaleRegions = [{}])],
    ]
    for (const [name, change] of cases) {
      const doc = changed(change)
      const before = structuredClone(doc)
      expect(pdfDocumentErrors(doc), name).not.toEqual([])
      expect(readPdfDocument(doc).status, name).toBe('refused')
      expect(() => serializePdfDocument(doc as PdfDocument), name).toThrow()
      expect(doc, name).toEqual(before)
    }
  })

  it('accepts a kind without its Default type while it keeps another', () => {
    const doc = changed((d) => {
      const type = d.records.measurementTypes.find(
        (t: PdfMeasurementType) => t.id === 'default-measure-count',
      )
      type.id = 'counts'
      for (const markup of d.records.markups)
        if (markup.typeId === 'default-measure-count') markup.typeId = 'counts'
    })
    expect(pdfDocumentErrors(doc)).toEqual([])
  })

  it('names the overlap in its refusal', () => {
    const doc = changed((d) =>
      d.records.calibrations.push({
        ...structuredClone(d.records.calibrations[1]),
        id: 'cal-x',
        region: { name: 'Overlap', outline: rect(650, 350, 100, 100) },
      }),
    )
    expect(pdfDocumentErrors(doc).join(' ')).toContain(SCALE_REGIONS_OVERLAP_MESSAGE)
  })

  it('creates measurements only of a known type of their kind', () => {
    const doc = base()
    const input = {
      kind: 'measure-count' as const,
      pageId: doc.pages[0].id,
      geometry: GEOMETRY['measure-count'],
      author: 'A',
    }
    expect(() => createMeasurementMarkup(doc, { ...input, typeId: 'nope' })).toThrow()
    expect(() =>
      createMeasurementMarkup(doc, { ...input, typeId: defaultMeasurementTypeId('measure-area') }),
    ).toThrow()
    const markup = createMeasurementMarkup(doc, {
      ...input,
      overrides: { style: { strokeColor: '#0000ff' } },
      label: 'Outlets',
    })
    expect(markup).toMatchObject({ subject: 'Count', labelText: 'Outlets', statusId: 'none' })
    expect(markup.style.strokeColor).toBe('#0000ff')
  })
})

describe('polygon helpers', () => {
  it('tells overlap from touching', () => {
    const a = rect(0, 0, 10, 10)
    expect(polygonsOverlap(a, rect(10, 0, 10, 10))).toBe(false)
    expect(polygonsOverlap(a, rect(10, 10, 5, 5))).toBe(false)
    expect(polygonsOverlap(a, rect(20, 0, 5, 5))).toBe(false)
    expect(polygonsOverlap(a, rect(5, 5, 10, 10))).toBe(true)
    expect(polygonsOverlap(a, rect(2, 2, 2, 2))).toBe(true)
    expect(polygonsOverlap(a, rect(0, 0, 10, 10))).toBe(true)
    // A cross: no corner of either inside the other.
    expect(polygonsOverlap(rect(4, -5, 2, 20), rect(-5, 4, 20, 2))).toBe(true)
  })

  it('checks simple polygons and containment', () => {
    expect(isSimplePolygon(rect(0, 0, 10, 10))).toBe(true)
    expect(
      isSimplePolygon([
        { x: 0, y: 0 },
        { x: 10, y: 10 },
        { x: 10, y: 0 },
        { x: 0, y: 10 },
      ]),
    ).toBe(false)
    expect(isSimplePolygon(rect(0, 0, 10, 0))).toBe(false)
    expect(polygonInside(rect(2, 2, 3, 3), rect(0, 0, 10, 10))).toBe(true)
    expect(polygonInside(rect(0, 0, 10, 5), rect(0, 0, 10, 10))).toBe(true)
    expect(polygonInside(rect(8, 2, 5, 3), rect(0, 0, 10, 10))).toBe(false)
  })

  it('flattens a bulge into an arc through the right side', () => {
    // A semicircle (bulge 1) from (0, 0) to (10, 0), counterclockwise: below the chord.
    const points = flattenVertices(
      [
        { x: 0, y: 0, bulge: 1 },
        { x: 10, y: 0 },
      ],
      false,
    )
    expect(points[0]).toEqual({ x: 0, y: 0 })
    const middle = points[Math.floor(points.length / 2)]
    expect(middle.x).toBeCloseTo(5, 6)
    expect(middle.y).toBeCloseTo(-5, 6)
    expect(points.at(-1)).toEqual({ x: 10, y: 0 })
  })
})
