/**
 * Varying fields through the resolver and the quantities (Test cases 1, 2, 3, 4, 5, 11, 18, 19 and
 * 20): an exact average per part with origin `drawing`, blank and flagged until complete, `[Bottom
 * area]`, `[Side area]` by edge and tag, `[<field> min]` and `max`, links. The page is at 1 real mm
 * per paper mm, in feet.
 */
import { describe, expect, it } from 'vitest'
import { markupHistory, T0, testZone } from '../commands/test-fixtures'
import { PdfHistory, runPdfCommand } from '../commands/history'
import {
  linkVaryingValueMutation,
  setVaryingValueMutation,
  setVaryingValuesMutation,
  VARYING_TEXTS,
} from '../commands/varying-fields'
import { addMarkupsMutation, deleteMarkupsMutation } from '../commands/markups'
import { setFieldValueMutation } from '../commands/fields'
import { pdfCommandRefusal } from '../inspector/run-command'
import { fieldRowsForSelection } from '../inspector/field-rows'
import { fieldIdNamed, fieldRefText, labelBadgeCatalogue } from '../measure/label'
import { isPlanarValues } from '../measure/varying-surface'
import { measureValue } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import {
  MEASURE_FIELD_IDS,
  sideAreaTagFieldId,
  varyingRangeFieldId,
  type PdfField,
  type PdfFieldValues,
} from '../model/field'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasureAreaGeometry, PdfMeasureVertex } from '../model/measurement'
import { parseLength } from '../../units/length'
import {
  fieldOriginText,
  fieldSplit,
  fieldValue,
  fieldFormulaValue,
  fieldValuesOfPart,
} from './field-values'
import { type PdfTakeoffMarkup, zoneCellSplit, zonePartQuantities } from './zone-split'

const FT = 304.8
const SF = FT * FT
const CF = FT * FT * FT
const DEPTH = 'input-depth'

const point = (
  x: number,
  y: number,
  depth?: number,
  fields?: PdfFieldValues,
): PdfMeasureVertex => ({
  x: x * FT,
  y: y * FT,
  ...(depth === undefined ? {} : { varying: { [DEPTH]: depth * FT } }),
  ...(fields ? { fields } : {}),
})

const BAND = (fields?: PdfFieldValues) => [
  point(0, 0, 16),
  point(17.25, 0, 8),
  point(17.25, 1, 8),
  point(0, 1, 16, fields),
]

function job(loops: PdfMeasureVertex[][], extra: (document: PdfDocument) => void = () => {}) {
  const document: PdfDocument = structuredClone(markupHistory().document)
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 1,
        source: { kind: 'preset', presetId: 'one' },
        format: defaultMeasureFormat('metric'),
      },
      () => 'cal',
    ),
  )
  const fields: PdfField[] = [
    { id: DEPTH, name: 'Depth', kind: 'length', order: 0 },
    { id: 'neat', name: 'Neat', kind: 'number', order: 3 },
    {
      id: 'pour',
      name: 'Pour',
      kind: 'choice',
      order: 1,
      choices: [
        { id: 'p1', name: 'Pour 1' },
        { id: 'p2', name: 'Pour 2' },
      ],
    },
    {
      id: 'edge',
      name: 'Edge type',
      kind: 'choice',
      order: 2,
      several: 'tags',
      appliesTo: 'edges',
      choices: [{ id: 'forms', name: 'Forms' }],
    },
  ]
  document.records.fields = fields
  const area = createMeasurementMarkup(
    document,
    {
      kind: 'measure-area',
      pageId: 'page-1',
      geometry: { loops, varyingFieldIds: [DEPTH] },
      author: 'Ann',
      at: T0,
    } as never,
    () => 'mat',
  ) as PdfMarkup
  document.records.markups.push(area)
  extra(document)
  return document
}
const matOf = (document: PdfDocument) =>
  document.records.markups.find((markup) => markup.id === 'mat') as PdfMeasurementMarkup
const quantities = (document: PdfDocument) => measureValue(document, matOf(document)).quantities!
const number = (document: PdfDocument, id: string, part?: { zoneIds: string[] }) =>
  fieldValue(document, matOf(document), id, part).value as number

const pourZones = (document: PdfDocument, at = 17.25 / 2) => {
  const box = (x: number, width: number) => [
    { x: x * FT, y: -1 * FT },
    { x: (x + width) * FT, y: -1 * FT },
    { x: (x + width) * FT, y: 2 * FT },
    { x: x * FT, y: 2 * FT },
  ]
  document.records.markups.push(
    testZone({
      id: 'west',
      setId: 'pour',
      name: 'Pour 1',
      zoneFields: { pour: 'Pour 1' },
      outline: box(-1, at + 1),
    }),
    testZone({
      id: 'east',
      setId: 'pour',
      name: 'Pour 2',
      zoneFields: { pour: 'Pour 2' },
      outline: box(at, 30),
    }),
  )
}

describe('a varying field read by the resolver (VF9)', () => {
  it('case 1: average 12′, 207 CF, 17.25 SF, bottom factor 1.1023', () => {
    const document = job([BAND()])
    const depth = fieldValue(document, matOf(document), DEPTH)
    expect(depth.origin).toBe('drawing')
    expect(depth.varying).toBe('complete')
    expect((depth.value as number) / FT).toBeCloseTo(12, 6)
    const real = quantities(document)
    expect(real.areaMm2! / SF).toBeCloseTo(17.25, 6)
    expect(real.volumeMm3! / CF).toBeCloseTo(207, 3)
    expect(real.bottomAreaMm2! / real.areaMm2!).toBeCloseTo(1.1023, 3)
    expect(number(document, MEASURE_FIELD_IDS.bottomArea) / SF).toBeCloseTo(17.25 * 1.1023, 2)
    expect(number(document, varyingRangeFieldId(DEPTH, 'min')) / FT).toBeCloseTo(8, 6)
    expect(number(document, varyingRangeFieldId(DEPTH, 'max')) / FT).toBeCloseTo(16, 6)
  })

  it('case 2: a triangle reads 13′-4″, the depth at its centroid', () => {
    const document = job([[point(0, 0, 16), point(0, 1, 16), point(17.25, 0.5, 8)]])
    expect(number(document, DEPTH) / FT).toBeCloseTo(40 / 3, 6)
  })

  it('case 3: a pour joint gives parts of 14′ and 10′ with the total unchanged', () => {
    const document = job([BAND()], pourZones)
    const parts = fieldSplit(document, matOf(document), ['pour', DEPTH])
    expect(parts).toHaveLength(2)
    const depths = parts.map((part) => (part.values[DEPTH].value as number) / FT).sort()
    expect(depths[0]).toBeCloseTo(10, 6)
    expect(depths[1]).toBeCloseTo(14, 6)
    const total = parts.reduce(
      (sum, part) => sum + (part.paper.areaMm2 as number) * (part.values[DEPTH].value as number),
      0,
    )
    expect(total / CF).toBeCloseTo(207, 3)
    const west = fieldValue(document, matOf(document), MEASURE_FIELD_IDS.bottomArea, {
      zoneIds: ['west'],
    })
    expect((west.value as number) / SF).toBeCloseTo((17.25 / 2) * 1.1023, 2)
  })

  it('case 3: each part’s volume and least value are its own; the parts sum to the whole', () => {
    const document = job([BAND()], pourZones)
    const volume = (zoneIds: string[]) =>
      fieldFormulaValue(document, matOf(document), 'neat', '[Area] * [Depth]', { zoneIds })
        .value as number
    expect(volume(['west']) / CF).toBeCloseTo((17.25 / 2) * 14, 3)
    expect(volume(['east']) / CF).toBeCloseTo((17.25 / 2) * 10, 3)
    const min = (zoneIds: string[]) =>
      number(document, varyingRangeFieldId(DEPTH, 'min'), { zoneIds }) / FT
    expect(min(['west'])).toBeCloseTo(12, 5)
    expect(min(['east'])).toBeCloseTo(8, 5)
    const split = zoneCellSplit(document, matOf(document) as PdfTakeoffMarkup, ['pour'])!
    const parts = split.parts.map((part) =>
      zonePartQuantities(document, matOf(document) as PdfTakeoffMarkup, part),
    )
    const volumes = parts.map((real) => real!.volumeMm3! / CF).sort((a, b) => a - b)
    expect(volumes[0]).toBeCloseTo((17.25 / 2) * 10, 3)
    expect(volumes[1]).toBeCloseTo((17.25 / 2) * 14, 3)
  })

  it('case 4: off one plane, blank and flagged until a fold; each fold its volume', () => {
    const a = point(0, 0, 16)
    const b = point(10, 0, 8)
    const c = point(10, 10, 3.5)
    const d = point(0, 10, 3.5)
    const none = job([[a, b, c, d]])
    expect(fieldValue(none, matOf(none), DEPTH).varying).toBe('needs-fold')
    expect(fieldValue(none, matOf(none), DEPTH).value).toBeNull()
    expect(measureValue(none, matOf(none)).issues.map((issue) => issue.code)).toContain(
      'varying-incomplete',
    )
    const folded = (fold: { a: PdfMeasureVertex; b: PdfMeasureVertex }) =>
      job([[a, b, c, d]], (document) => {
        ;(matOf(document).geometry as { folds?: unknown }).folds = [fold]
      })
    const hip = folded({ a, b: c })
    const other = folded({ a: b, b: d })
    expect(number(hip, DEPTH) / FT).toBeCloseTo(8.4167, 3)
    expect(number(other, DEPTH) / FT).toBeCloseTo(7.0833, 3)
  })

  it('case 5: a trapezoid reads 5.606′, not the 5.75′ of its ends', () => {
    const document = job([
      [point(0, 0, 8), point(55, 0, 8), point(68, 17, 3.5), point(-13, 17, 3.5)],
    ])
    const real = quantities(document)
    expect(real.areaMm2! / SF).toBeCloseTo(1156, 0)
    expect(number(document, DEPTH) / FT).toBeCloseTo(5.606, 2)
  })

  it('case 11: each zone’s part reads its own average; a zone cannot set the value', () => {
    const document = job([BAND()], (doc) => {
      pourZones(doc)
      const zone = doc.records.markups.find((markup) => markup.id === 'east') as {
        zoneFields?: PdfFieldValues
      }
      zone.zoneFields = { ...zone.zoneFields, [DEPTH]: 99 * FT }
    })
    const east = fieldValue(document, matOf(document), DEPTH, { zoneIds: ['east'] })
    expect(east.origin).toBe('drawing')
    expect(east.zoneId).toBeUndefined()
    expect((east.value as number) / FT).toBeCloseTo(10, 5)
    expect(number(document, DEPTH) / FT).toBeCloseTo(12, 5)
    expect(fieldValuesOfPart(document, matOf(document))[DEPTH].origin).toBe('drawing')
  })

  it('a point with no value takes the plane of those set, and a hole stays out', () => {
    const notch = job([
      [point(0, 0, 10), point(4, 0, 10), point(4, 4), point(0, 4, 10)],
      [point(1, 1), point(1, 3), point(3, 3), point(3, 1)],
    ])
    expect(number(notch, DEPTH) / FT).toBeCloseTo(10, 6)
    expect(quantities(notch).volumeMm3! / CF).toBeCloseTo(12 * 10, 3)
  })

  it('the plane rule checks planes only when a fourth point sets one', () => {
    expect(
      isPlanarValues([
        { x: 0, y: 0, value: 1 },
        { x: 1, y: 0, value: 2 },
        { x: 0, y: 1, value: 3 },
        { x: 1, y: 1, value: 4 },
      ]),
    ).toBe(true)
  })
})

describe('running to 0 (VF36)', () => {
  const WEDGE = () => [point(0, 0, 16), point(0, 10, 16), point(10, 10, 0), point(10, 0, 0)]

  it('[Depth] reads 8′, min 0, max 16′, 800 CF', () => {
    const document = job([WEDGE()])
    expect(number(document, DEPTH) / FT).toBeCloseTo(8, 9)
    expect(number(document, varyingRangeFieldId(DEPTH, 'min'))).toBe(0)
    expect(number(document, varyingRangeFieldId(DEPTH, 'max')) / FT).toBeCloseTo(16, 9)
    expect(
      (fieldFormulaValue(document, matOf(document), 'neat', '[Depth min] + 1').value as number) - 1,
    ).toBe(0)
    expect(quantities(document).volumeMm3! / CF).toBeCloseTo(800, 6)
    expect(measureValue(document, matOf(document)).issues).toEqual([])
    expect(fieldValue(document, matOf(document), DEPTH).varying).toBe('complete')
  })

  it('typing 0 saves 0, and a typed negative is refused', () => {
    const history = new PdfHistory(job([WEDGE()]))
    const points_ = [{ loop: 0, index: 2 }]
    const type = (value: number) =>
      runPdfCommand(
        history,
        setVaryingValueMutation({ markupId: 'mat', fieldId: DEPTH, points: points_ }, value),
      )
    expect(type(3 * FT).status).toBe('committed')
    expect(type(0).status).toBe('committed')
    expect(matOf(history.document).geometry).toMatchObject({
      loops: [[{}, {}, { varying: { [DEPTH]: 0 } }, {}]],
    })
    expect(type(-1)).toEqual({ status: 'rejected', errors: [VARYING_TEXTS.negative] })
    expect(parseLength('0', 'ft')).toEqual({ ok: true, millimeters: 0 })
    expect(parseLength('-1', 'ft')).toMatchObject({ ok: true })
  })

  it('a link to a neighbour reading 0 links, and reads 0', () => {
    const document = job([WEDGE()], (doc) => {
      doc.records.markups.push({
        ...(createMeasurementMarkup(
          doc,
          {
            kind: 'measure-area',
            pageId: 'page-1',
            geometry: { loops: [[point(20, 0), point(30, 0), point(30, 10), point(20, 10)]] },
            author: 'Ann',
            at: T0,
          } as never,
          () => 'zero',
        ) as PdfMarkup),
        fields: { [DEPTH]: 0 },
      } as PdfMarkup)
    })
    const history = new PdfHistory(document)
    expect(
      runPdfCommand(
        history,
        linkVaryingValueMutation({
          markupId: 'mat',
          fieldId: DEPTH,
          points: [{ loop: 0, index: 2 }],
          neighbourId: 'zero',
        }),
      ).status,
    ).toBe('committed')
    const held = (matOf(history.document).geometry as { loops: PdfMeasureVertex[][] }).loops[0][2]
    expect(held.varying![DEPTH]).toEqual({ markupId: 'zero', valueMm: 0 })
    expect(number(history.document, varyingRangeFieldId(DEPTH, 'min'))).toBe(0)
    expect(quantities(history.document).volumeMm3! / CF).toBeCloseTo(800, 6)
  })

  describe('on f18c8cc8’s outline', () => {
    const at = (x: number, y: number, depth?: number): PdfMeasureVertex => ({
      x,
      y,
      ...(depth === undefined ? {} : { varying: { [DEPTH]: depth * FT } }),
    })
    const min = (document: PdfDocument) => number(document, varyingRangeFieldId(DEPTH, 'min'))

    it('an arrow of 16′ to 0 reads complete, [Depth min] 0', () => {
      const document = job(
        [[at(204.91, 564.769), at(204.76, 650.579), at(736.473, 650.576), at(736.473, 564.848)]],
        (doc) => {
          ;(matOf(doc).geometry as PdfMeasureAreaGeometry).varyingArrows = {
            [DEPTH]: {
              tail: { x: 470, y: 564.8 },
              head: { x: 470, y: 650.578 },
              specify: 'values',
              tailValue: 16 * FT,
              headValue: 0,
            },
          }
        },
      )
      expect(fieldValue(document, matOf(document), DEPTH).varying).toBe('complete')
      expect(min(document)).toBe(0)
    })

    it('an unset corner on a 0.08 page mm skew reads 0, about 4.5 mm below it before', () => {
      const document = job([
        [
          at(204.91, 564.769),
          at(204.76, 650.579, 16),
          at(736.473, 650.576, 16),
          at(736.473, 564.848, 0),
        ],
      ])
      expect(fieldValue(document, matOf(document), DEPTH).varying).toBe('complete')
      expect(min(document)).toBe(0)
    })

    it('a corner really below zero, past the limit, is flagged', () => {
      const document = job([
        [
          at(204.91, 564.769),
          at(204.76, 650.579, 16),
          at(736.473, 650.576, 16),
          at(736.473, 584.848, 0),
        ],
      ])
      expect(fieldValue(document, matOf(document), DEPTH).varying).toBe('below-zero')
    })
  })

  it('a point worked out below zero is blank and flagged, with its words', () => {
    const document = job([[point(0, 0, 16), point(10, 0, 4), point(10, 10), point(0, 10, 4)]])
    const depth = fieldValue(document, matOf(document), DEPTH)
    expect(depth.value).toBeNull()
    expect(depth.varying).toBe('below-zero')
    expect(fieldOriginText(document, depth)).toBe('From drawing · reads below 0')
    const value = measureValue(document, matOf(document))
    expect(value.quantities!.volumeMm3).toBeUndefined()
    expect(value.issues.at(-1)).toMatchObject({
      code: 'varying-incomplete',
      message: 'Depth reads below 0 on this object. Change its values.',
    })
    expect(number(document, varyingRangeFieldId(DEPTH, 'min'))).toBeNull()
  })
})

describe('[Side area] (VF21)', () => {
  it('case 18: a 17′-3″ side, 16′ to 8′, reads 207 SF untagged and in its tag', () => {
    const untagged = job([BAND()])
    // The two sloped sides at 12′, the 16′ and 8′ ends 1′ wide.
    expect(number(untagged, MEASURE_FIELD_IDS.sideArea) / SF).toBeCloseTo(207 * 2 + 16 + 8, 2)
    const tagged = job([
      [
        point(0, 0, 16, { edge: ['Forms'] }),
        point(17.25, 0, 8),
        point(17.25, 1, 8),
        point(0, 1, 16),
      ],
    ])
    expect(number(tagged, MEASURE_FIELD_IDS.sideArea) / SF).toBeCloseTo(207 * 2 + 16 + 8, 2)
    expect(number(tagged, sideAreaTagFieldId('edge', 'forms')) / SF).toBeCloseTo(207, 3)
    expect(number(untagged, sideAreaTagFieldId('edge', 'forms'))).toBe(0)
  })

  it('a constant depth still reads the perimeter × depth', () => {
    const document = job([BAND().map(({ varying: _, ...rest }) => rest)], (doc) => {
      const mat = matOf(doc)
      ;(mat.geometry as { varyingFieldIds?: string[] }).varyingFieldIds = undefined
      delete (mat.geometry as { varyingFieldIds?: string[] }).varyingFieldIds
      mat.fields = { [DEPTH]: 2 * FT }
    })
    expect(number(document, MEASURE_FIELD_IDS.sideArea) / SF).toBeCloseTo(2 * (2 * 17.25 + 2), 3)
    expect(number(document, varyingRangeFieldId(DEPTH, 'max')) / FT).toBeCloseTo(2, 6)
  })
})

describe('incomplete (VF29)', () => {
  it('case 19: one edge set reads blank, volume blank, object flagged', () => {
    const document = job(
      [[point(0, 0, 16), point(0, 1, 16), point(17.25, 1), point(17.25, 0)]],
      (doc) => {
        matOf(doc).fields = { [DEPTH]: 5 * FT }
      },
    )
    const depth = fieldValue(document, matOf(document), DEPTH)
    expect(depth.value).toBeNull()
    expect(depth.varying).toBe('incomplete')
    const value = measureValue(document, matOf(document))
    expect(value.quantities!.volumeMm3).toBeUndefined()
    expect(value.quantities!.sideAreaMm2).toBeUndefined()
    expect(value.issues.map((issue) => issue.code)).toContain('varying-incomplete')
    expect(value.issues.at(-1)!.message).toBe('Depth varies and needs more values.')
  })

  it('case 19: a condition default of Varies gives the same until values are set', () => {
    const document = job([BAND()])
    const type = structuredClone(
      document.records.measurementTypes.find((entry) => entry.id === matOf(document).typeId)!,
    )
    type.id = 'transition'
    type.name = 'Mat transition'
    type.fieldVaryingDefaults = [DEPTH]
    document.records.measurementTypes.push(type)
    const history = new PdfHistory(document)
    const fresh = {
      ...structuredClone(matOf(document)),
      id: 'fresh',
      typeId: 'transition',
      geometry: { loops: [BAND().map(({ varying: _, ...rest }) => rest)] },
    } as PdfMarkup
    expect(pdfCommandRefusal(runPdfCommand(history, addMarkupsMutation([fresh])))).toBeNull()
    const added = history.document.records.markups.find(
      (markup) => markup.id === 'fresh',
    ) as PdfMeasurementMarkup
    expect((added.geometry as { varyingFieldIds?: string[] }).varyingFieldIds).toEqual([DEPTH])
    expect(fieldValue(history.document, added, DEPTH).value).toBeNull()
    expect(measureValue(history.document, added).quantities!.volumeMm3).toBeUndefined()
    const set = setVaryingValueMutation(
      {
        markupId: 'fresh',
        fieldId: DEPTH,
        points: [
          { loop: 0, index: 0 },
          { loop: 0, index: 3 },
        ],
      },
      16 * FT,
    )
    expect(pdfCommandRefusal(runPdfCommand(history, set))).toBeNull()
    expect(
      pdfCommandRefusal(
        runPdfCommand(
          history,
          setVaryingValueMutation(
            {
              markupId: 'fresh',
              fieldId: DEPTH,
              points: [
                { loop: 0, index: 1 },
                { loop: 0, index: 2 },
              ],
            },
            8 * FT,
          ),
        ),
      ),
    ).toBeNull()
    const done = history.document.records.markups.find(
      (markup) => markup.id === 'fresh',
    ) as PdfMeasurementMarkup
    expect(measureValue(history.document, done).quantities!.volumeMm3! / CF).toBeCloseTo(207, 3)
  })
})

describe('picking a neighbour (VF10, VF30)', () => {
  const twoMats = () => {
    const document = job([BAND()], (doc) => {
      const neighbour = (id: string, varying: boolean) =>
        createMeasurementMarkup(
          doc,
          {
            kind: 'measure-area',
            pageId: 'page-1',
            geometry: {
              loops: [[point(-10, 0), point(-1, 0), point(-1, 5), point(-10, 5)]],
              ...(varying ? { varyingFieldIds: [DEPTH] } : {}),
            },
            author: 'Ann',
            at: T0,
          } as never,
          () => id,
        ) as PdfMarkup
      const constant = neighbour('constant', false) as PdfMeasurementMarkup
      constant.fields = { [DEPTH]: 16 * FT }
      doc.records.markups.push(constant, neighbour('varying', true))
    })
    return new PdfHistory(document)
  }
  const points = [
    { loop: 0, index: 0 },
    { loop: 0, index: 3 },
  ]
  const stored = (history: PdfHistory) =>
    (matOf(history.document).geometry as { loops: PdfMeasureVertex[][] }).loops[0][0].varying?.[
      DEPTH
    ]

  it('case 20: a varying neighbour is refused, and asks for a typed value', () => {
    const history = twoMats()
    expect(
      pdfCommandRefusal(
        runPdfCommand(
          history,
          linkVaryingValueMutation({
            markupId: 'mat',
            fieldId: DEPTH,
            points,
            neighbourId: 'varying',
          }),
        ),
      ),
    ).toBe(VARYING_TEXTS.neighbourVarying)
  })

  it('case 20: a constant neighbour links, follows, and leaves its last value when deleted', () => {
    const history = twoMats()
    expect(
      pdfCommandRefusal(
        runPdfCommand(
          history,
          linkVaryingValueMutation({
            markupId: 'mat',
            fieldId: DEPTH,
            points,
            neighbourId: 'constant',
          }),
        ),
      ),
    ).toBeNull()
    expect(stored(history)).toEqual({ markupId: 'constant', valueMm: 16 * FT })
    expect(
      pdfCommandRefusal(
        runPdfCommand(
          history,
          setFieldValueMutation({ kind: 'markups', ids: ['constant'] }, DEPTH, 20 * FT),
        ),
      ),
    ).toBeNull()
    expect(stored(history)).toEqual({ markupId: 'constant', valueMm: 20 * FT })
    expect(number(history.document, varyingRangeFieldId(DEPTH, 'max')) / FT).toBeCloseTo(20, 6)
    expect(
      pdfCommandRefusal(runPdfCommand(history, deleteMarkupsMutation(['constant']))),
    ).toBeNull()
    expect(stored(history)).toBe(20 * FT)
  })
})

describe('set_varying_field’s command (VF4)', () => {
  it('refuses points off one plane with no fold', () => {
    const history = new PdfHistory(job([[point(0, 0), point(10, 0), point(10, 10), point(0, 10)]]))
    const at = (index: number, depth: number) => ({ loop: 0, index, value: depth * FT })
    expect(
      pdfCommandRefusal(
        runPdfCommand(
          history,
          setVaryingValuesMutation({
            markupId: 'mat',
            fieldId: DEPTH,
            values: [at(0, 16), at(1, 8), at(2, 3.5), at(3, 3.5)],
          }),
        ),
      ),
    ).toBe(VARYING_TEXTS.offPlane('Depth'))
    expect(
      pdfCommandRefusal(
        runPdfCommand(
          history,
          setVaryingValuesMutation({
            markupId: 'mat',
            fieldId: DEPTH,
            values: [at(0, 16), at(1, 8), at(2, 8), at(3, 16)],
          }),
        ),
      ),
    ).toBeNull()
  })
})

describe('the new measures in labels (VF12)', () => {
  it('resolves names, and lists them in the Insert list once it varies', () => {
    const document = job([BAND()])
    expect(fieldIdNamed(document, 'Depth max')).toBe(varyingRangeFieldId(DEPTH, 'max'))
    expect(fieldIdNamed(document, 'Bottom area')).toBe(MEASURE_FIELD_IDS.bottomArea)
    const names = (options: { varyingFieldIds?: string[] }) =>
      labelBadgeCatalogue(document, 'measure-area', options)
        .filter((badge) => badge.group === 'Measures')
        .map((badge) => badge.name)
    expect(names({})).toEqual([
      'Solid area',
      'Footprint area',
      'Footprint perimeter',
      'Bottom area',
      'Side area',
    ])
    expect(names({ varyingFieldIds: [DEPTH] })).toContain('Depth max')
    const text = fieldRefText(document, matOf(document), varyingRangeFieldId(DEPTH, 'min'), (mm) =>
      String(mm / FT),
    )
    expect(text).toEqual({ length: '8' })
  })
})

describe('the Inspector row (VF1, VF9)', () => {
  it('offers Constant or Varies; varying, it reads from the drawing with min and max', () => {
    const document = job([BAND()])
    const rows = fieldRowsForSelection(document, [matOf(document)])!
    const row = rows.rows.find((each) => each.field.id === DEPTH)!
    expect(row.varies).toEqual({ on: true, markupId: 'mat' })
    expect(row.readOnly).toBe(true)
    expect(row.source).toBe('drawing')
    expect(row.description).toBe('From drawing')
    const names = rows.rows
      .filter((each) => each.group === 'measure')
      .map((each) => each.field.name)
    expect(names).toEqual(expect.arrayContaining(['Depth min', 'Depth max', 'Bottom area']))
    const fresh = job([BAND().map(({ varying: _, ...rest }) => rest)])
    const blank = fieldRowsForSelection(fresh, [matOf(fresh)])!.rows.find(
      (each) => each.field.id === DEPTH,
    )!
    expect(blank.error).toBe('Depth varies and needs more values.')
    const constant = job([BAND().map(({ varying: _, ...rest }) => rest)], (doc) => {
      delete (matOf(doc).geometry as { varyingFieldIds?: string[] }).varyingFieldIds
    })
    expect(
      fieldRowsForSelection(constant, [matOf(constant)])!.rows.find(
        (each) => each.field.id === DEPTH,
      )!.varies,
    ).toEqual({ on: false, markupId: 'mat' })
  })
})
