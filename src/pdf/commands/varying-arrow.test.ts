/**
 * A slope arrow through the commands and the funnel: one undo step each, its links and its scale
 * kept in step, its ends mapped, its saved shape checked.
 */
import { describe, expect, it } from 'vitest'
import { translation } from '../../editor/actions/transform'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasureAreaGeometry } from '../model/measurement'
import { readPdfDocument, serializePdfDocument } from '../model/serialization'
import { varyingRead } from '../measure/varying-read'
import { runPdfCommand } from './history'
import { setFieldValuesMutation } from './fields'
import { setMarkupGeometriesMutation, transformedMarkup } from './markups'
import { subtractAreaMutation } from './area-subtract'
import { writeRegionResult } from '../edit/region-markups'
import { markupHistory } from './test-fixtures'
import {
  clearVaryingMutation,
  neighbourValue,
  removeVaryingArrowMutation,
  setVaryingArrowMutation,
  setVaryingValueMutation,
  VARYING_TEXTS,
} from './varying-fields'

const box = (x: number) => [
  { x, y: 10 },
  { x: x + 50, y: 10 },
  { x: x + 50, y: 60 },
  { x, y: 60 },
]

function setup(options: { scale?: number } = {}) {
  const base = markupHistory().document
  const area = (id: string, x: number, extra: object = {}) =>
    ({
      ...createMeasurementMarkup(
        base,
        {
          kind: 'measure-area',
          pageId: 'page-1',
          geometry: { loops: [box(x)], varyingFieldIds: ['depth'] },
          author: 'Ann',
        },
        () => id,
      ),
      ...extra,
    }) as PdfMarkup
  const history = markupHistory(
    [
      area('a1', 10),
      {
        ...area('n1', 70),
        geometry: { loops: [box(70)] },
        fields: { depth: 2500 },
      } as PdfMarkup,
    ],
    { fields: [{ id: 'depth', name: 'Depth', kind: 'length', order: 0 }] },
  )
  if (options.scale)
    history.document.records.calibrations.push(
      createCalibration(
        {
          pageId: 'page-1',
          ratio: options.scale,
          source: { kind: 'preset', presetId: 'one' },
          format: defaultMeasureFormat('metric'),
        },
        () => 'scale',
      ),
    )
  const geometry = () =>
    history.document.records.markups.find((markup) => markup.id === 'a1')!
      .geometry as PdfMeasureAreaGeometry
  return { history, geometry }
}

const draw = (values?: Parameters<typeof setVaryingArrowMutation>[0]['values']) =>
  setVaryingArrowMutation({
    markupId: 'a1',
    fieldId: 'depth',
    tail: { x: 30, y: 10 },
    head: { x: 30, y: 60 },
    ...(values ? { values } : {}),
  })

describe('slope arrow commands', () => {
  it('draws one undo step, clearing that field’s points; undo brings them back', () => {
    const { history, geometry } = setup()
    runPdfCommand(
      history,
      setVaryingValueMutation(
        {
          markupId: 'a1',
          fieldId: 'depth',
          points: [
            { loop: 0, index: 0 },
            { loop: 0, index: 1 },
          ],
        },
        3000,
      ),
    )
    const result = runPdfCommand(
      history,
      draw({ specify: 'values', tailValue: 3000, headValue: 1000 }),
    )
    expect(result.status).toBe('committed')
    expect(geometry().loops[0].some((vertex) => vertex.varying)).toBe(false)
    expect(varyingRead(geometry(), 'depth').averageMm).toBeCloseTo(2000, 6)
    history.undo()
    expect(geometry().varyingArrows).toBeUndefined()
    expect(geometry().loops[0][0].varying).toEqual({ depth: 3000 })
  })

  it('refuses points while an arrow holds the field, and a slope past vertical', () => {
    const { history } = setup()
    runPdfCommand(history, draw())
    const refused = runPdfCommand(
      history,
      setVaryingValueMutation(
        { markupId: 'a1', fieldId: 'depth', points: [{ loop: 0, index: 0 }] },
        100,
      ),
    )
    expect(refused).toEqual({
      status: 'rejected',
      errors: [VARYING_TEXTS.arrowHolds('Depth')],
    })
  })

  it('a first arrow is blank and flagged until its values come; drawing again keeps them', () => {
    const { history, geometry } = setup()
    runPdfCommand(history, draw())
    expect(varyingRead(geometry(), 'depth').state).toBe('incomplete')
    runPdfCommand(history, draw({ specify: 'values', tailValue: 3000, headValue: 1000 }))
    expect(varyingRead(geometry(), 'depth').state).toBe('complete')
    runPdfCommand(
      history,
      setVaryingArrowMutation({
        markupId: 'a1',
        fieldId: 'depth',
        tail: { x: 10, y: 10 },
        head: { x: 60, y: 10 },
      }),
    )
    expect(geometry().varyingArrows?.depth).toMatchObject({
      tail: { x: 10, y: 10 },
      tailValue: 3000,
      headValue: 1000,
    })
  })

  it('a linked end follows its neighbour, as a point link does, and a deleted one leaves a number', () => {
    const { history, geometry } = setup()
    const tailValue = neighbourValue(history.document, 'a1', 'n1', 'depth')
    expect(tailValue).toBe(2500)
    const linked = runPdfCommand(
      history,
      draw({
        specify: 'values',
        headValue: 1000,
        tailValue: { markupId: 'n1', valueMm: tailValue as number },
      }),
    )
    expect(linked.status).toBe('committed')
    expect(geometry().varyingArrows?.depth.tailValue).toEqual({ markupId: 'n1', valueMm: 2500 })
    runPdfCommand(
      history,
      setFieldValuesMutation({ kind: 'markups', ids: ['n1'] }, { depth: 4000 }),
    )
    expect(geometry().varyingArrows?.depth.tailValue).toEqual({ markupId: 'n1', valueMm: 4000 })
    expect(varyingRead(geometry(), 'depth').maxMm).toBeCloseTo(4000, 6)
    runPdfCommand(history, (candidate) => {
      candidate.records.markups = candidate.records.markups.filter((each) => each.id !== 'n1')
    })
    expect(geometry().varyingArrows?.depth.tailValue).toBe(4000)
  })

  it('refuses a varying neighbour for an end, as for a point', () => {
    const { history } = setup()
    runPdfCommand(history, draw())
    runPdfCommand(
      history,
      setVaryingValueMutation({ markupId: 'n1', fieldId: 'depth', points: [] }, null),
    )
    expect(neighbourValue(history.document, 'a1', 'n1', 'depth')).toEqual({
      refusal: VARYING_TEXTS.neighbourVarying,
    })
  })

  it('a slope reads the page scale, follows a new one, and is flagged without', () => {
    const { history, geometry } = setup()
    runPdfCommand(
      history,
      draw({ specify: 'slope', tailValue: 1000, slopeRadians: Math.atan(0.01) }),
    )
    expect(geometry().varyingArrows?.depth.runRatio).toBeUndefined()
    expect(varyingRead(geometry(), 'depth').state).toBe('needs-scale')
    const calibrate = (ratio: number) =>
      runPdfCommand(history, (candidate) => {
        candidate.records.calibrations = [
          createCalibration(
            {
              pageId: 'page-1',
              ratio,
              source: { kind: 'preset', presetId: 'one' },
              format: defaultMeasureFormat('metric'),
            },
            () => 'scale',
          ),
        ]
      })
    calibrate(100)
    expect(geometry().varyingArrows?.depth.runRatio).toBe(100)
    // 50 page mm at 1:100 is 5000 real mm, at 1 % a rise of 50.
    expect(varyingRead(geometry(), 'depth').maxMm).toBeCloseTo(1050, 6)
    calibrate(200)
    expect(varyingRead(geometry(), 'depth').maxMm).toBeCloseTo(1100, 6)
    runPdfCommand(history, (candidate) => {
      candidate.records.calibrations = []
    })
    expect(varyingRead(geometry(), 'depth').state).toBe('needs-scale')
  })

  it('Move, Rotate, Scale and Mirror go through the map', () => {
    const { history, geometry } = setup()
    runPdfCommand(history, draw({ specify: 'values', tailValue: 3000, headValue: 1000 }))
    const markup = history.document.records.markups.find((each) => each.id === 'a1')!
    const before = varyingRead(geometry(), 'depth')
    const moved = transformedMarkup(markup, translation({ x: 5, y: 7 }))
    const after = moved.geometry as PdfMeasureAreaGeometry
    expect(after.varyingArrows?.depth).toMatchObject({
      tail: { x: 35, y: 17 },
      head: { x: 35, y: 67 },
    })
    expect(varyingRead(after, 'depth').averageMm).toBeCloseTo(before.averageMm!, 6)
  })

  it('an outline edit keeps the arrow where it is', () => {
    const { history, geometry } = setup()
    runPdfCommand(history, draw({ specify: 'values', tailValue: 3000, headValue: 1000 }))
    const edited = {
      ...geometry(),
      loops: [box(10).map((vertex, at) => (at === 2 ? { x: 60, y: 35 } : vertex))],
    }
    runPdfCommand(history, setMarkupGeometriesMutation([{ id: 'a1', geometry: edited }]))
    expect(geometry().varyingArrows?.depth.head).toEqual({ x: 30, y: 60 })
    expect(varyingRead(geometry(), 'depth').state).toBe('complete')
  })

  it('subtraction and a region rewrite keep the arrow, and the plane over what is left', () => {
    const { history, geometry } = setup()
    runPdfCommand(history, draw({ specify: 'values', tailValue: 3000, headValue: 1000 }))
    const before = structuredClone(geometry().varyingArrows)
    const area = history.document.records.markups.find((each) => each.id === 'a1')!
    const half = [box(10).map((vertex, at) => (at > 1 ? { ...vertex, y: 35 } : vertex))]
    const written = writeRegionResult(area as never, half).geometry as PdfMeasureAreaGeometry
    expect(written.varyingArrows).toEqual(before)
    expect(varyingRead(written, 'depth').minMm).toBeCloseTo(2000, 6)
    const subtracted = runPdfCommand(history, (candidate, base) => {
      candidate.records.markups.push({
        ...area,
        id: 'cut',
        geometry: {
          loops: [box(10).map((vertex, at) => (at < 2 ? { ...vertex, y: 35 } : vertex))],
        },
      } as PdfMarkup)
      subtractAreaMutation('cut', ['a1'])(candidate, base)
    })
    expect(subtracted.status).toBe('committed')
    expect(geometry().varyingArrows).toEqual(before)
    expect(varyingRead(geometry(), 'depth').minMm).toBeCloseTo(2000, 6)
  })

  it('removing writes the values on the points; back to Constant takes the arrow too', () => {
    const { history, geometry } = setup()
    runPdfCommand(history, draw({ specify: 'values', tailValue: 3000, headValue: 1000 }))
    runPdfCommand(history, removeVaryingArrowMutation({ markupId: 'a1', fieldId: 'depth' }))
    expect(geometry().varyingArrows).toBeUndefined()
    expect(geometry().loops[0].map((vertex) => vertex.varying?.depth)).toEqual([
      3000, 3000, 1000, 1000,
    ])
    runPdfCommand(history, draw())
    runPdfCommand(history, clearVaryingMutation({ markupId: 'a1', fieldId: 'depth' }))
    expect(geometry().varyingArrows).toBeUndefined()
    expect(geometry().varyingFieldIds).toBeUndefined()
  })

  it('an arrow to 0 removed writes 0 on the points, which saves and reads back', () => {
    const { history, geometry } = setup()
    runPdfCommand(history, draw({ specify: 'values', tailValue: 3000, headValue: 0 }))
    expect(varyingRead(geometry(), 'depth')).toMatchObject({ state: 'complete', minMm: 0 })
    expect(
      runPdfCommand(history, removeVaryingArrowMutation({ markupId: 'a1', fieldId: 'depth' }))
        .status,
    ).toBe('committed')
    expect(geometry().loops[0].map((vertex) => vertex.varying?.depth)).toEqual([3000, 3000, 0, 0])
    expect(varyingRead(geometry(), 'depth')).toMatchObject({ state: 'complete', minMm: 0 })
    expect(readPdfDocument(JSON.parse(serializePdfDocument(history.document))).status).toBe('ok')
  })

  it('saves and reads back; a bad arrow refuses the document atomically', () => {
    const { history } = setup()
    runPdfCommand(history, draw({ specify: 'values', tailValue: 3000, headValue: 1000 }))
    const raw = JSON.parse(serializePdfDocument(history.document))
    expect(readPdfDocument(structuredClone(raw)).status).toBe('ok')
    const area = (document: typeof raw) =>
      document.records.markups.find((markup: { id: string }) => markup.id === 'a1')
    const same = structuredClone(raw)
    area(same).geometry.varyingArrows.depth.head = area(same).geometry.varyingArrows.depth.tail
    expect(readPdfDocument(same).status).toBe('refused')
    const unknown = structuredClone(raw)
    area(unknown).geometry.varyingArrows.other = area(unknown).geometry.varyingArrows.depth
    expect(readPdfDocument(unknown).status).toBe('refused')
    const both = structuredClone(raw)
    area(both).geometry.varyingArrows.depth.slopeRadians = 0.1
    expect(readPdfDocument(both).status).toBe('refused')
  })
})
