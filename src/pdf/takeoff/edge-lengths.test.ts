/**
 * Edge length by tag: an area's edges measured at the page scale (arcs exactly), lengths by tag and
 * untagged, edges cut by zones and multiplied by a zone's Repeat, a Linear band's edges on its
 * centerline, and the takeoff formulas `edgeLength` and `perimeter`. The page is at 2 real mm per
 * paper mm.
 */
import { describe, expect, it } from 'vitest'
import { evaluateAllowance, fileAllowanceTakeoff } from '../checklist/allowance'
import { markupHistory, T0, testZone } from '../commands/test-fixtures'
import type { GuideEntry } from '../../guides'
import { bulgedSegmentLength } from '../measure/quantities'
import { measureValue } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { edgeLengthFieldId, type PdfFieldValues, REPEAT_FIELD_ID } from '../model/field'
import { fieldSplit, fieldValue, fieldValuesOfPart, fieldValueText } from './field-values'
import type { PdfMeasureVertex } from '../model/measurement'
import {
  EDGE_LENGTH_MEASURE,
  edgeLengthMeasureName,
  edgeLengthMeasures,
  markupEdgeLengths,
  markupEdgePieces,
  measuredEdges,
  UNTAGGED_EDGE_LENGTH_MEASURE,
} from './edge-lengths'
import { takeoffObjectsByConditionInDocument } from './quantities-scan'

const RATIO = 2
const MM_PER_FT = 304.8
const GLASS: PdfFieldValues = { edge: ['Glazing system'] }
const SHAFT: PdfFieldValues = { edge: ['Elevator shaft'], grade: ['Below grade'] }
const square = (x: number, y: number, w: number, h = w) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

/** The slab: 100 × 80 paper mm, its bottom edge glazed, a 20 mm shaft hole with one tagged edge. */
const SLAB: PdfMeasureVertex[] = [
  { x: 0, y: 0, fields: GLASS },
  { x: 100, y: 0 },
  { x: 100, y: 80 },
  { x: 0, y: 80 },
]
const HOLE: PdfMeasureVertex[] = [
  { ...square(20, 20, 20)[0], fields: SHAFT },
  ...square(20, 20, 20).slice(1),
]

/**
 * A document with Edge type (edges), Grade (objects and edges) and Level (objects: zones Below
 * grade left of x 50, Above grade right of it) and the area condition "Slab" with the slab;
 * `extra` adds sets, markups or changes.
 */
function job(extra: (document: PdfDocument) => void = () => {}) {
  const document = structuredClone(markupHistory().document)
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: RATIO,
        source: { kind: 'preset', presetId: 'two' },
        format: defaultMeasureFormat('metric'),
      },
      () => 'cal',
    ),
  )
  // takeoff-fields.md F10, F11: edge tags are tags fields; Level a choice field zones set.
  document.records.fields = [
    {
      id: 'edge',
      name: 'Edge type',
      kind: 'choice',
      order: 0,
      several: 'tags',
      appliesTo: 'edges',
      choices: [
        { id: 'glass', name: 'Glazing system' },
        { id: 'shaft', name: 'Elevator shaft' },
        { id: 'plain', name: 'Plain' },
      ],
    },
    {
      id: 'grade',
      name: 'Grade',
      kind: 'choice',
      order: 1,
      several: 'tags',
      appliesTo: 'both',
      choices: [
        { id: 'below', name: 'Below grade' },
        { id: 'above', name: 'Above grade' },
      ],
    },
    {
      id: 'level',
      name: 'Level',
      kind: 'choice',
      order: 2,
      choices: [
        { id: 'below', name: 'Below grade' },
        { id: 'above', name: 'Above grade' },
      ],
    },
  ]
  const slab = document.records.measurementTypes.find((type) => type.kind === 'measure-area')!
  slab.name = 'Slab'
  document.records.markups.push(
    testZone({
      id: 'below',
      setId: 'level',
      name: 'Below grade',
      outline: square(-10, -10, 60, 200),
    }),
    testZone({
      id: 'above',
      setId: 'level',
      name: 'Above grade',
      outline: square(50, -10, 100, 200),
    }),
    createMeasurementMarkup(
      document,
      {
        kind: 'measure-area',
        pageId: 'page-1',
        geometry: { loops: [SLAB, HOLE] },
        author: 'Ann',
        at: T0,
      },
      () => 'slab',
    ) as PdfMarkup,
  )
  extra(document)
  return document
}

const slabOf = (document: PdfDocument) =>
  document.records.markups.find((markup) => markup.id === 'slab')!

const assumption = (formula: string): GuideEntry => ({
  id: 'T-1',
  kind: 'assumption',
  title: 'Test',
  summary: 'Test',
  body: '',
  allowance: { formula },
})
/** An allowance's value in feet (lf), and its evaluation. */
function feet(document: PdfDocument, formula: string) {
  const result = evaluateAllowance(
    assumption(formula),
    undefined,
    [document].map(fileAllowanceTakeoff),
  )
  if (result.error) throw new Error(result.error)
  return { value: (result.quantity ?? 0) * MM_PER_FT, result }
}

describe('measured edges (ET10)', () => {
  it('measures every edge of every loop at the page scale, with its tags', () => {
    const document = job()
    const edges = measuredEdges(document, slabOf(document))!
    expect(edges).toHaveLength(8)
    expect(edges.map((edge) => edge.lengthMm)).toEqual([200, 160, 200, 160, 40, 40, 40, 40])
    expect(edges[0]).toMatchObject({ loop: 0, index: 0, tags: GLASS, outer: true })
    expect(edges[4]).toMatchObject({ loop: 1, index: 0, tags: SHAFT, outer: false })
    expect(edges[1].tags).toBeUndefined()
  })

  it('sums lengths by tag, untagged and per set', () => {
    const document = job()
    expect(markupEdgeLengths(document, slabOf(document))).toEqual({
      totalMm: 880,
      untaggedMm: 640,
      bySet: {
        edge: { values: { 'Glazing system': 200, 'Elevator shaft': 40 }, untaggedMm: 640 },
        grade: { values: { 'Below grade': 40 }, untaggedMm: 840 },
      },
    })
  })

  it('measures an arc as an arc', () => {
    const document = job((d) => {
      const slab = d.records.markups.find((m) => m.id === 'slab') as PdfMarkup & {
        geometry: { loops: PdfMeasureVertex[][] }
      }
      slab.geometry.loops[0][0] = { ...slab.geometry.loops[0][0], bulge: -0.3 }
    })
    const [first] = measuredEdges(document, slabOf(document))!
    expect(first.lengthMm).toBeCloseTo(
      bulgedSegmentLength({ x: 0, y: 0 }, { x: 100, y: 0 }, -0.3) * RATIO,
      9,
    )
    expect(first.lengthMm).toBeGreaterThan(200)
  })

  it('needs a scale and edges', () => {
    const document = job((d) => {
      d.records.calibrations = []
    })
    expect(measuredEdges(document, slabOf(document))).toBeNull()
    expect(measuredEdges(job(), job().records.markups.find((m) => m.kind === 'zone')!)).toBeNull()
  })

  it('cuts edges by zones: the glazed edge half below, half above grade', () => {
    const document = job()
    const pieces = markupEdgePieces(document, slabOf(document), ['level'])!
    const glazed = pieces.filter((piece) => piece.loop === 0 && piece.index === 0)
    expect(glazed.map((piece) => [piece.zones[0].name, piece.lengthMm])).toEqual([
      ['Below grade', 100],
      ['Above grade', 100],
    ])
    expect(pieces.reduce((sum, piece) => sum + piece.lengthMm, 0)).toBeCloseTo(880, 9)
    expect(pieces.every((piece) => piece.factor === 1)).toBe(true)
  })

  it('gives edges traced a hair outside the zones to the zones they follow', () => {
    // The zones traced 0.2 paper mm inside the slab's outline: no edge lies in a zone.
    const document = job((d) => {
      for (const zone of d.records.markups)
        if (zone.kind === 'zone')
          zone.geometry.loops = [
            zone.id === 'below' ? square(0.2, 0.2, 49.8, 79.6) : square(50, 0.2, 49.8, 79.6),
          ]
    })
    const pieces = markupEdgePieces(document, slabOf(document), ['level'])!
    expect(pieces.filter((piece) => piece.zones[0].name === null)).toEqual([])
    const glazed = pieces.filter((piece) => piece.loop === 0 && piece.index === 0)
    expect(glazed.map((piece) => [piece.zones[0].name, piece.lengthMm])).toEqual([
      ['Below grade', expect.closeTo(100, 9)],
      ['Above grade', expect.closeTo(100, 9)],
    ])
    expect(pieces.reduce((sum, piece) => sum + piece.lengthMm, 0)).toBeCloseTo(880, 9)
  })

  it('lists Edge length measures of an object and of its zone part, multiplied', () => {
    const document = job((d) => {
      // A zone that sets Repeat ×3, as the Floors multiplier did.
      d.records.markups.push(
        testZone({
          id: 'typical',
          setId: REPEAT_FIELD_ID,
          name: 'Typical',
          zoneFields: { [REPEAT_FIELD_ID]: 3 },
          outline: square(-10, -10, 300, 300),
        }),
      )
    })
    const [object] = takeoffObjectsByConditionInDocument(document).get(
      document.records.measurementTypes.find((type) => type.name === 'Slab')!.id,
    )!
    const measures = edgeLengthMeasures(document, object)
    const value = (name: string) => measures.find((measure) => measure.name === name)?.value
    expect(value(EDGE_LENGTH_MEASURE)).toBeCloseTo(3 * 880, 9)
    expect(value(UNTAGGED_EDGE_LENGTH_MEASURE)).toBeCloseTo(3 * 640, 9)
    expect(value(edgeLengthMeasureName('Edge type', 'Glazing system'))).toBeCloseTo(600, 9)
    expect(value(edgeLengthMeasureName('Grade', 'Below grade'))).toBeCloseTo(120, 9)
    // Only the part below grade.
    const part = { ...object, zone: { setId: 'level', names: new Set(['Below grade']) } }
    const below = edgeLengthMeasures(document, part)
    expect(
      below.find((m) => m.name === edgeLengthMeasureName('Edge type', 'Glazing system'))?.value,
    ).toBeCloseTo(300, 9)
  })

  it('measures a Linear band’s edges on its centerline, segment by segment', () => {
    const document = job((d) => {
      const type = d.records.measurementTypes.find((t) => t.kind === 'measure-polylength')!
      Object.assign(type, { drawAs: 'band', thicknessMm: 20, justification: 'left' })
      d.records.markups.push(
        createMeasurementMarkup(
          d,
          {
            kind: 'measure-polylength',
            pageId: 'page-1',
            geometry: {
              points: [
                { x: 0, y: 200, fields: GLASS },
                { x: 100, y: 200 },
                { x: 100, y: 250 },
              ],
            },
            author: 'Ann',
            at: T0,
          },
          () => 'linear',
        ) as PdfMarkup,
      )
    })
    const linear = document.records.markups.find((m) => m.id === 'linear')!
    const edges = measuredEdges(document, linear)!
    expect(edges.map((edge) => [edge.index, edge.tags])).toEqual([
      [0, GLASS],
      [1, undefined],
    ])
    // On the centerline, 5 paper mm to the right of the path (the outside of the corner): 105
    // and 55, × 2; together the Linear's Length.
    expect(edges.map((edge) => edge.lengthMm)).toEqual([210, 110])
    expect(measureValue(document, linear as PdfMeasurementMarkup).quantities?.lengthMm).toBeCloseTo(
      320,
      9,
    )
  })
})

describe('edge length by tag in the resolver (takeoff-fields.md F3, F10)', () => {
  const GLAZING = edgeLengthFieldId('edge', 'glass')

  it('is a length measure of the drawing, the whole object’s and each part’s', () => {
    const document = job()
    const slab = slabOf(document)
    expect(fieldValue(document, slab, GLAZING)).toMatchObject({ value: 200, origin: 'drawing' })
    expect(fieldValueText(document, GLAZING, 200)).toBe('200 mm')
    // Listed with the object's values, a tag no edge holds left out.
    const values = fieldValuesOfPart(document, slab)
    expect(values[GLAZING]?.value).toBe(200)
    expect(values[edgeLengthFieldId('edge', 'shaft')]?.value).toBe(40)
    expect(values[edgeLengthFieldId('edge', 'plain')]).toBeUndefined()
    // Per part: the glazed edge is half below grade and half above.
    const parts = fieldSplit(document, slab, ['level'])
    expect(parts).toHaveLength(2)
    for (const part of parts)
      expect(fieldValue(document, slab, GLAZING, part.part).value).toBeCloseTo(100, 6)
    // An edge part reads its edge.
    expect(fieldValue(document, slab, GLAZING, { edge: { chain: 0, segment: 0 } }).value).toBe(200)
    expect(fieldValue(document, slab, GLAZING, { edge: { chain: 0, segment: 1 } }).value).toBe(0)
  })

  it('reads by name in a formula default', () => {
    const document = job((doc) =>
      doc.records.fields!.push({
        id: 'trim',
        name: 'Trim',
        kind: 'number',
        quantity: 'length',
        order: 3,
        default: { kind: 'formula', text: '[Edge type · Glazing system length] * 2' },
      }),
    )
    expect(fieldValue(document, slabOf(document), 'trim').value).toBe(400)
  })
})

describe('edgeLength and perimeter (ET11)', () => {
  it('reads the length of edges with a tag, cut by an object set’s zones', () => {
    const document = job()
    expect(feet(document, 'edgeLength("Slab", EdgeType = "Glazing system")').value).toBeCloseTo(
      200,
      9,
    )
    expect(feet(document, 'edgeLength("Slab", EdgeType = "Elevator shaft")').value).toBeCloseTo(
      40,
      9,
    )
    expect(
      feet(document, 'edgeLength("Slab", [Edge type] = "Glazing system", Level = "Below grade")')
        .value,
    ).toBeCloseTo(100, 9)
    // An Objects and edges set filters as an edge tag.
    expect(feet(document, 'edgeLength("Slab", Grade = "Below grade")').value).toBeCloseTo(40, 9)
    const read = feet(document, 'edgeLength("Slab", EdgeType = "Glazing system")').result
    expect(read.reads[0]).toMatchObject({ measure: 'edgeLength', unit: 'lf', objects: 1 })
    expect(read.untagged).toHaveLength(1)
  })

  it('reports untagged edges and leaves them out; != keeps the other tags', () => {
    const document = job()
    const { value, result } = feet(document, 'edgeLength("Slab", EdgeType != "Glazing system")')
    expect(value).toBeCloseTo(40, 9)
    expect(result.untagged).toEqual([{ documentId: document.documentId, markupId: 'slab' }])
    // Every edge tagged: nothing untagged.
    const tagged = job((d) => {
      const slab = d.records.markups.find((m) => m.id === 'slab') as PdfMarkup & {
        geometry: { loops: PdfMeasureVertex[][] }
      }
      slab.geometry.loops = slab.geometry.loops.map((loop) =>
        loop.map((vertex) => ({ ...vertex, fields: vertex.fields ?? { edge: ['Plain'] } })),
      )
    })
    const all = feet(tagged, 'edgeLength("Slab", EdgeType != "Glazing system")')
    expect(all.value).toBeCloseTo(680, 9)
    expect(all.result.untagged).toEqual([])
    expect(feet(tagged, 'edgeLength("Slab")').value).toBeCloseTo(880, 9)
  })

  it('reads the perimeter its Perimeter from counts, filtered by zones', () => {
    const document = job()
    // An area's Perimeter from is Outer by default: the hole is not perimeter.
    expect(feet(document, 'perimeter("Slab")').value).toBeCloseTo(720, 9)
    expect(feet(document, 'perimeter("Slab", Level = "Below grade")').value).toBeCloseTo(360, 9)
    const total = job((d) => {
      const type = d.records.measurementTypes.find((t) => t.name === 'Slab')!
      type.quantities = { ...type.quantities, perimeterFrom: 'total' }
    })
    expect(feet(total, 'perimeter("Slab")').value).toBeCloseTo(880, 9)
  })

  it('warns about a set the document does not have and reports the objects', () => {
    const document = job()
    const result = evaluateAllowance(
      assumption('edgeLength("Slab", Nothing = "x")'),
      undefined,
      [document].map(fileAllowanceTakeoff),
    )
    expect(result.quantity).toBe(0)
    expect(result.untagged).toHaveLength(1)
    expect(result.warnings[0]).toContain('No field “Nothing”')
  })
})
