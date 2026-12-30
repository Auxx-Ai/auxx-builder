/**
 * "The Depth field" where it is not the fixed `input-depth` (`depthFieldIdOf`): a template's field
 * on an id of its own, read through the document. A rectangle of 10′ by 10′, Depth 8′ along the top
 * edge and 16′ along the bottom: 1200 CF, as with the fixed id.
 */
import { describe, expect, it } from 'vitest'
import { setFieldValueMutation } from '../commands/fields'
import { runPdfCommand } from '../commands/history'
import { markupHistory, T0, testZone } from '../commands/test-fixtures'
import { presetFormulas, SIDE_SLOPE_FIELD_ID } from '../../project-records/fixed-fields'
import { measureValue } from '../measure/scale'
import { sideSlopeEdges, sideSlopeOfMarkup, SIDE_SLOPE_TEXTS } from '../measure/side-slope'
import { resolveMeasurementSettings, measurementTypeOf } from '../measure/chain'
import { depthFieldIdOf, surfaceFieldOf, varyingDepthFieldOf } from '../measure/varying-read'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import { MEASURE_FIELD_IDS, varyingRangeFieldId, type PdfField } from '../model/field'
import type { PdfMeasurementMarkup } from '../model/markup'
import type { Takeoff3dAreaSolid } from '../../takeoff/contract/takeoff-3d'
import { sheetTakeoffScene } from '../takeoff-3d/sheet-scene'
import { fieldFormulaValue, fieldSplit, fieldValue } from './field-values'
import { zonePartQuantities } from './zone-split'

const FT = 304.8
const SF = FT * FT
const CF = SF * FT
const OWN = '8c20a89c-1f11-4c11-9a3e-depth'
const FIXED = 'input-depth'
const NEAT: PdfField = { id: 'neat', name: 'Neat', kind: 'number', order: 9 }

const linked = (templateId: string): PdfField => ({
  id: OWN,
  name: 'Depth',
  kind: 'length',
  order: 1,
  templateLink: { bookId: 'book', templateId },
})
const thickness = (more: Partial<PdfField> = {}): PdfField => ({
  id: FIXED,
  name: 'Thickness',
  kind: 'length',
  order: 0,
  ...more,
})

const varyingLoop = (id: string) =>
  [
    [0, 0, 8],
    [10, 0, 8],
    [10, 10, 16],
    [0, 10, 16],
  ].map(([x, y, depth]) => ({ x: x! * FT, y: y! * FT, varying: { [id]: depth! * FT } }))
const flatLoop = () =>
  [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
  ].map(([x, y]) => ({ x: x! * FT, y: y! * FT }))

function job(fields: PdfField[], varyingId: string | null, edit?: (doc: PdfDocument) => void) {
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
  document.records.fields = [...fields, NEAT]
  document.records.markups.push(
    createMeasurementMarkup(
      document,
      {
        kind: 'measure-area',
        pageId: 'page-1',
        geometry: varyingId
          ? { loops: [varyingLoop(varyingId)], varyingFieldIds: [varyingId] }
          : { loops: [flatLoop()] },
        author: 'Ann',
        at: T0,
      } as never,
      () => 'mat',
    ) as never,
  )
  edit?.(document)
  return document
}
const matOf = (document: PdfDocument) =>
  document.records.markups.find((markup) => markup.id === 'mat') as PdfMeasurementMarkup
const typeOf = (document: PdfDocument) => measurementTypeOf(document, matOf(document))
const formula = (document: PdfDocument, text: string) => {
  const read = fieldFormulaValue(document, matOf(document), NEAT.id, text)
  expect(read.error).toBeUndefined()
  return read.value as number
}
const tile = (document: PdfDocument) =>
  sheetTakeoffScene({
    document,
    page: document.pages[0],
    calibrationId: null,
    hiddenMarkupIds: new Set(),
  })

const VARYING: [string, PdfField[], string][] = [
  ['a template’s own field, no fixed field', [linked('book-depth-uuid')], OWN],
  [
    'a template’s own field, beside a blank fixed one',
    [thickness(), linked('book-depth-uuid')],
    OWN,
  ],
  ['a copy of the fixed field on its own id', [linked(FIXED)], OWN],
  ['a copy of the fixed field beside the seeded one', [thickness(), linked(FIXED)], OWN],
  [
    'the concrete template’s: the fixed id, linked, named Thickness',
    [thickness({ templateLink: { bookId: 'book', templateId: FIXED } })],
    FIXED,
  ],
  ['the fixed field itself', [thickness({ name: 'Depth' })], FIXED],
]

describe.each(VARYING)('a varying Depth on %s', (_name, fields, id) => {
  it('is the object’s Depth, by the one rule', () => {
    const document = job(fields, id)
    expect(depthFieldIdOf(document, matOf(document))).toBe(id)
    expect(varyingDepthFieldOf(document, matOf(document))).toBe(id)
    expect(surfaceFieldOf(matOf(document), document.records, undefined)).toBe(id)
  })

  it('gives the settings, the quantities and Volume', () => {
    const document = job(fields, id)
    expect(
      resolveMeasurementSettings(document, matOf(document)).quantities.depthMm! / FT,
    ).toBeCloseTo(12, 9)
    const real = measureValue(document, matOf(document)).quantities!
    expect(real.volumeMm3! / CF).toBeCloseTo(1200, 6)
    expect(real.solidAreaMm2! / SF).toBeCloseTo(100, 6)
    expect(real.bottomAreaMm2! / SF).toBeCloseTo(10 * Math.hypot(10, 8), 6)
  })

  it('reads the same through a preset Volume formula', () => {
    const volume = presetFormulas('measure-area')[0]
    const document = job(
      [...fields, { id: volume.id, name: 'Volume', kind: 'number', quantity: 'volume', order: 5 }],
      id,
      (doc) => {
        typeOf(doc).fieldDefaults = { [volume.id]: { kind: 'formula', text: volume.formula } }
      },
    )
    const real = measureValue(document, matOf(document)).quantities!
    expect(real.volumeMm3! / CF).toBeCloseTo(1200, 6)
    expect((fieldValue(document, matOf(document), volume.id).value as number) / CF).toBeCloseTo(
      1200,
      6,
    )
  })

  it('reads in formulas: [Depth], min, max, [Solid area], [Bottom area]', () => {
    const document = job(fields, id)
    expect(formula(document, '[Depth]') / FT).toBeCloseTo(12, 9)
    expect(formula(document, '[Depth min]') / FT).toBeCloseTo(8, 9)
    expect(formula(document, '[Depth max]') / FT).toBeCloseTo(16, 9)
    expect(formula(document, '[Solid area]') / SF).toBeCloseTo(100, 6)
    expect(formula(document, '[Bottom area]') / SF).toBeCloseTo(10 * Math.hypot(10, 8), 6)
    expect(formula(document, '[Solid area] * [Depth]') / CF).toBeCloseTo(1200, 6)
  })

  it('reads as a field, with its least and greatest', () => {
    const document = job(fields, id)
    const mat = matOf(document)
    expect((fieldValue(document, mat, id).value as number) / FT).toBeCloseTo(12, 9)
    expect(fieldValue(document, mat, id).varying).toBe('complete')
    expect(
      (fieldValue(document, mat, varyingRangeFieldId(id, 'min')).value as number) / FT,
    ).toBeCloseTo(8, 9)
    expect(
      (fieldValue(document, mat, MEASURE_FIELD_IDS.bottomArea).value as number) / SF,
    ).toBeCloseTo(10 * Math.hypot(10, 8), 6)
  })

  it('draws the 3D tile from the same field', () => {
    const document = job(fields, id)
    const scene = tile(document)
    expect(scene.notShown).toEqual([])
    const solid = scene.solids[0] as Takeoff3dAreaSolid
    expect(solid.depthMm / FT).toBeCloseTo(12, 9)
    expect(Object.values(solid.pointDepthsMm ?? {}).map((mm) => mm / FT)).toEqual([8, 8, 16, 16])
  })

  it('leaves out a Side slope, and says why', () => {
    const document = job(fields, id, (doc) => {
      typeOf(doc).fieldDefaults = { [SIDE_SLOPE_FIELD_ID]: { kind: 'constant', value: 2 } }
      doc.records.fields!.push({
        id: SIDE_SLOPE_FIELD_ID,
        name: 'Side slope',
        kind: 'number',
        order: 8,
      })
    })
    const mat = matOf(document)
    const { depthMm } = resolveMeasurementSettings(document, mat).quantities
    expect(sideSlopeOfMarkup(document, mat, typeOf(document), depthMm, 1)).toBeNull()
    expect(sideSlopeEdges(document, mat, typeOf(document))).toEqual([])
    expect(measureValue(document, mat).issues.map((issue) => issue.message)).toContain(
      SIDE_SLOPE_TEXTS.ownDepthVaries,
    )
  })

  it('gives each zone’s part its own average, and the parts sum to the whole', () => {
    const document = job(fields, id, (doc) => {
      const box = (y: number, height: number) => [
        { x: -FT, y: y * FT },
        { x: 11 * FT, y: y * FT },
        { x: 11 * FT, y: (y + height) * FT },
        { x: -FT, y: (y + height) * FT },
      ]
      doc.records.fields!.push({
        id: 'pour',
        name: 'Pour',
        kind: 'choice',
        order: 7,
        choices: [
          { id: 'p1', name: 'Pour 1' },
          { id: 'p2', name: 'Pour 2' },
        ],
      })
      doc.records.markups.push(
        testZone({
          id: 'near',
          setId: 'pour',
          name: 'Pour 1',
          zoneFields: { pour: 'Pour 1' },
          outline: box(-1, 6),
        }),
        testZone({
          id: 'far',
          setId: 'pour',
          name: 'Pour 2',
          zoneFields: { pour: 'Pour 2' },
          outline: box(5, 6),
        }),
      )
    })
    const parts = fieldSplit(document, matOf(document), ['pour', id])
    expect(parts).toHaveLength(2)
    const depths = parts.map((part) => (part.values[id].value as number) / FT).sort((a, b) => a - b)
    expect(depths[0]).toBeCloseTo(10, 6)
    expect(depths[1]).toBeCloseTo(14, 6)
    const volumes = parts
      .map((part) => zonePartQuantities(document, matOf(document) as never, part)!.volumeMm3! / CF)
      .sort((a, b) => a - b)
    expect(volumes[0]).toBeCloseTo(500, 6)
    expect(volumes[1]).toBeCloseTo(700, 6)
  })
})

describe('which field is Depth', () => {
  it('a fixed field holding a number stands, and the varying one is no Depth (F61)', () => {
    const document = job([thickness(), linked('book-depth-uuid')], OWN, (doc) => {
      typeOf(doc).fieldDefaults = { [FIXED]: { kind: 'constant', value: FT } }
    })
    const mat = matOf(document)
    expect(depthFieldIdOf(document, mat)).toBe(FIXED)
    expect(varyingDepthFieldOf(document, mat)).toBeNull()
    expect(measureValue(document, mat).quantities!.volumeMm3! / CF).toBeCloseTo(100, 6)
    const solid = tile(document).solids[0] as Takeoff3dAreaSolid
    expect(solid.depthMm).toBe(FT)
    expect(solid.pointDepthsMm).toBeUndefined()
  })

  it('another varying length field is not Depth, on either side', () => {
    const document = job([{ id: 'foam', name: 'Foam height', kind: 'length', order: 2 }], 'foam')
    const mat = matOf(document)
    expect(varyingDepthFieldOf(document, mat)).toBeNull()
    expect(measureValue(document, mat).quantities!.volumeMm3).toBeUndefined()
    expect(tile(document).notShown[0].reason).toBe('no-size')
    // With no Depth at all, the surface `[Bottom area]` reads is still that field (VF12).
    expect(surfaceFieldOf(mat, document.records, undefined)).toBe('foam')
  })

  it('[Bottom area] reads Depth, with another varying field listed before it', () => {
    const document = job(
      [{ id: 'foam', name: 'Foam height', kind: 'length', order: 2 }, linked('book-depth-uuid')],
      OWN,
      (doc) => {
        const mat = matOf(doc)
        if (mat.kind !== 'measure-area') return
        mat.geometry.loops[0].forEach((point) => {
          point.varying = { foam: 1000, ...point.varying }
        })
        mat.geometry.varyingFieldIds = ['foam', OWN]
      },
    )
    expect(surfaceFieldOf(matOf(document), document.records, undefined)).toBe(OWN)
    expect(measureValue(document, matOf(document)).quantities!.bottomAreaMm2! / SF).toBeCloseTo(
      10 * Math.hypot(10, 8),
      6,
    )
  })

  it('a field of another name is not Depth just by being linked', () => {
    const document = job(
      [{ ...linked('book-other'), name: 'Curb' }, thickness({ name: 'Depth' })],
      OWN,
    )
    expect(depthFieldIdOf(document, matOf(document))).toBe(FIXED)
  })

  it('a field Used by other families is not this object’s Depth (U5)', () => {
    const document = job([{ ...linked('book-depth-uuid'), usedBy: ['elsewhere'] }], null, (doc) => {
      doc.records.takeoffFolders.push(
        { id: 'here', name: 'Here', parentId: null, order: 0, family: { guideEntryIds: [] } },
        { id: 'elsewhere', name: 'There', parentId: null, order: 1, family: { guideEntryIds: [] } },
      )
      typeOf(doc).folderId = 'here'
      typeOf(doc).fieldDefaults = { [OWN]: { kind: 'constant', value: FT } }
    })
    expect(measureValue(document, matOf(document)).quantities!.volumeMm3).toBeUndefined()
  })
})

describe('a constant Depth on a template’s own field', () => {
  it('agrees between quantities and the tile whether set on condition or object', () => {
    const sources: readonly [string, (doc: PdfDocument) => void][] = [
      [
        'its condition',
        (doc) => {
          typeOf(doc).fieldDefaults = { [OWN]: { kind: 'constant', value: 2 * FT } }
        },
      ],
      [
        'the object',
        (doc) => {
          matOf(doc).fields = { [OWN]: 2 * FT }
        },
      ],
    ]
    for (const [from, edit] of sources) {
      for (const fields of [
        [linked('book-depth-uuid')],
        [thickness(), linked('book-depth-uuid')],
      ]) {
        const document = job(fields, null, edit)
        expect(
          measureValue(document, matOf(document)).quantities!.volumeMm3! / CF,
          from,
        ).toBeCloseTo(200, 6)
        expect(formula(document, '[Depth]') / FT, from).toBeCloseTo(2, 9)
        expect(tile(document).notShown, from).toEqual([])
        expect((tile(document).solids[0] as Takeoff3dAreaSolid).depthMm, from).toBeCloseTo(
          2 * FT,
          9,
        )
      }
    }
  })

  it('a typed value through the command reads the same', () => {
    const history = markupHistory()
    const result = runPdfCommand(history, (candidate) => {
      candidate.records.fields = [linked('book-depth-uuid')]
      candidate.records.calibrations.push(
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
      candidate.records.markups.push(
        createMeasurementMarkup(
          candidate,
          {
            kind: 'measure-area',
            pageId: 'page-1',
            geometry: { loops: [flatLoop()] },
            author: 'Ann',
            at: T0,
          } as never,
          () => 'mat',
        ) as never,
      )
    })
    expect(result.status).toBe('committed')
    runPdfCommand(history, setFieldValueMutation({ kind: 'markups', ids: ['mat'] }, OWN, 3 * FT))
    expect(
      measureValue(history.document, matOf(history.document)).quantities!.volumeMm3! / CF,
    ).toBeCloseTo(300, 6)
  })
})

describe('either word for the size (PO13)', () => {
  const own: PdfField = { ...linked('book-field'), name: 'Thickness' }
  const cases: [string, PdfField[], string][] = [
    ['the fixed field named Thickness', [thickness(), NEAT], FIXED],
    ['a field of its own named Thickness', [own, NEAT], OWN],
    ['a field of its own named Depth', [linked('book-field'), NEAT], OWN],
  ]

  it('reads under Depth and Thickness with its ends for fixed or own fields', () => {
    for (const [name, fields, id] of cases) {
      const document = job(fields, id)
      expect(depthFieldIdOf(document, matOf(document)), name).toBe(id)
      for (const word of ['Depth', 'Thickness']) {
        expect(formula(document, `[${word}]`) / FT, `${name} ${word}`).toBeCloseTo(12, 9)
        expect(formula(document, `[${word} min]`) / FT, `${name} ${word} min`).toBeCloseTo(8, 9)
        expect(formula(document, `[${word} max]`) / FT, `${name} ${word} max`).toBeCloseTo(16, 9)
      }
      expect(measureValue(document, matOf(document)).quantities!.volumeMm3! / CF, name).toBeCloseTo(
        1200,
        6,
      )
    }
  })
})
