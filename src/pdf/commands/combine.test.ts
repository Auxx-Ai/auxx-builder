import { describe, expect, it } from 'vitest'
import { pdfCommandRefusal } from '../inspector/run-command'
import { measurementFirstPoint, measurementScale } from '../measure/scale'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasureAreaGeometry, PdfMeasureVertex } from '../model/measurement'
import { regionFilledArea } from '../model/region'
import { markupRegionLoops, type PdfRegionMarkup } from '../edit/region-markups'
import {
  COMBINE_MESSAGES,
  combineMarkupsMutation,
  combineReason,
  type PdfCombineRequest,
  type PdfCombineResult,
} from './combine'
import { PdfHistory, runPdfCommand } from './history'
import { LOCKED_MARKUP_MESSAGE } from './markups'
import { markupHistory, T1, testMarkup, testZone } from './test-fixtures'

let n = 0
const options = { now: T1, newId: () => `new-${++n}` }
const TYPES = markupHistory([]).document

type XY = [number, number]
const loop = (...points: XY[]): PdfMeasureVertex[] => points.map(([x, y]) => ({ x, y }))
const rect = (x0: number, y0: number, x1: number, y1: number) =>
  loop([x0, y0], [x1, y0], [x1, y1], [x0, y1])

const area = (loops: PdfMeasureVertex[][], id: string) =>
  createMeasurementMarkup(
    TYPES,
    { kind: 'measure-area', pageId: 'page-1', author: 'Ann', geometry: { loops } },
    () => id,
  )
const rectangle = (x0: number, y0: number, x1: number, y1: number, id: string, pageId = 'page-1') =>
  testMarkup(
    'rectangle',
    {
      box: {
        center: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 },
        widthMm: x1 - x0,
        heightMm: y1 - y0,
        rotationDeg: 0,
      },
      cloudy: false,
      arcLengthMm: 5,
    },
    id,
    pageId,
  )
const comment = (id: string, text: string) => ({ id, author: 'Ann', text, createdAt: T1 })

function historyOf(markups: PdfMarkup[], configure?: (document: PdfHistory['document']) => void) {
  const document = structuredClone(markupHistory([]).document)
  document.records.markups = markups
  const choices = (...names: string[]) => names.map((name) => ({ id: `c-${name}`, name }))
  document.records.fields = [
    { id: 'bays', name: 'Bays', kind: 'choice', order: 0, choices: choices('z1', 'z3') },
    { id: 'rooms', name: 'Rooms', kind: 'choice', order: 1, choices: choices('z2') },
    {
      id: 'walls',
      name: 'Edge type',
      kind: 'choice',
      order: 2,
      several: 'tags',
      appliesTo: 'edges',
      choices: choices('Glazing'),
    },
  ]
  configure?.(document)
  return new PdfHistory(document)
}
const byId = (history: PdfHistory, id: string) =>
  history.document.records.markups.find((markup) => markup.id === id) as PdfMarkup
const ids = (history: PdfHistory) => history.document.records.markups.map((markup) => markup.id)
const filled = (markup: PdfMarkup) => regionFilledArea(markupRegionLoops(markup as PdfRegionMarkup))

/** Runs a combine; its refusal (null when committed) and what it reported. */
function run(history: PdfHistory, request: PdfCombineRequest) {
  let result: PdfCombineResult | null = null
  const refusal = pdfCommandRefusal(
    runPdfCommand(
      history,
      combineMarkupsMutation(request, {
        ...options,
        onResult: (heard) => (result = heard),
      }),
    ),
  )
  return { refusal, result: result as PdfCombineResult | null }
}

describe('Combine shapes, the command (CB-1)', () => {
  it('keeps the first selected markup, or the one picked, in its place in the draw order (CB4, A4)', () => {
    const markups = () => [
      rectangle(0, 0, 10, 10, 'below'),
      rectangle(0, 0, 40, 20, 'a'),
      rectangle(20, 10, 60, 40, 'b'),
      rectangle(100, 100, 110, 110, 'above'),
    ]
    const first = historyOf(markups())
    const { refusal, result } = run(first, { operation: 'merge', ids: ['a', 'b'] })
    expect(refusal).toBeNull()
    expect(result).toEqual({ kept: 'a', created: [], removed: ['b'] })
    expect(ids(first)).toEqual(['below', 'a', 'above'])
    expect(byId(first, 'a').kind).toBe('polygon')

    const picked = historyOf(markups())
    expect(run(picked, { operation: 'merge', ids: ['a', 'b'], keeperId: 'b' }).refusal).toBeNull()
    expect(ids(picked)).toEqual(['below', 'b', 'above'])
  })

  it('keeps a measurement over a plain shape selected first, with its data, and appends the others’ comments (CB3, CB5)', () => {
    const kept = {
      ...area([rect(0, 0, 60, 50)], 'area'),
      comments: [comment('c1', 'Mine')],
      subject: 'Slab A',
    } as PdfMarkup
    const shape = { ...rectangle(50, 0, 80, 50, 'r'), comments: [comment('c2', 'Theirs')] }
    const history = historyOf([shape, kept])
    const { refusal, result } = run(history, { operation: 'merge', ids: ['r', 'area'] })
    expect(refusal).toBeNull()
    expect(result?.kept).toBe('area')
    expect(result?.removed).toEqual(['r'])
    const merged = byId(history, 'area') as PdfMeasurementMarkup
    expect(merged.kind).toBe('measure-area')
    expect(merged.typeId).toBe((kept as PdfMeasurementMarkup).typeId)
    expect(merged.subject).toBe('Slab A')
    expect(merged.comments.map((item) => item.text)).toEqual(['Mine', 'Theirs'])
    expect(filled(merged)).toBeCloseTo(80 * 50)
  })

  it('writes a plain shape’s other parts as copies of the keeper right after it (CB7)', () => {
    const history = historyOf([
      rectangle(0, 0, 10, 10, 'a'),
      rectangle(20, 0, 50, 10, 'b'),
      rectangle(100, 100, 110, 110, 'top'),
    ])
    const { result } = run(history, { operation: 'merge', ids: ['a', 'b'] })
    expect(result?.created).toHaveLength(1)
    expect(ids(history)).toEqual(['a', result!.created[0], 'top'])
    expect(filled(byId(history, 'a'))).toBeCloseTo(300)
    expect(filled(byId(history, result!.created[0]))).toBeCloseTo(100)
  })

  it('refuses zones of two sets, zones with other kinds, a locked markup, two pages and one markup', () => {
    const zone = (id: string, setId: string, x0: number) =>
      testZone({ id, setId, name: id, outline: rect(x0, 0, x0 + 20, 20) })
    const history = historyOf([
      zone('z1', 'bays', 0),
      zone('z2', 'rooms', 10),
      zone('z3', 'bays', 20),
      rectangle(10, 0, 30, 20, 'r'),
      { ...rectangle(10, 0, 30, 20, 'locked'), locked: true },
      rectangle(0, 0, 10, 10, 'other', 'page-2'),
    ])
    const refused = (request: Omit<PdfCombineRequest, 'operation'>) =>
      run(history, { operation: 'merge', ...request }).refusal
    expect(refused({ ids: ['z1', 'z2'] })).toBe(COMBINE_MESSAGES.zones)
    expect(refused({ ids: ['z1', 'r'] })).toBe(COMBINE_MESSAGES.zones)
    expect(refused({ ids: ['r', 'locked'] })).toBe(LOCKED_MARKUP_MESSAGE)
    expect(refused({ ids: ['r', 'other'] })).toBe(COMBINE_MESSAGES.onePage)
    expect(refused({ ids: ['r'] })).toBe(COMBINE_MESSAGES.two)
    expect(history.canUndo).toBe(false)
    expect(combineReason(history.document, ['z1', 'z2'], 'merge')).toBe(COMBINE_MESSAGES.zones)
    expect(combineReason(history.document, [], 'merge')).toBe(COMBINE_MESSAGES.nothing)
    expect(combineReason(history.document, ['z1', 'z3'], 'subtract')).toBeNull()

    // Zones of one set combine; the keeper's name stays (CB6).
    expect(refused({ ids: ['z1', 'z3'] })).toBeNull()
    expect(byId(history, 'z1')).toMatchObject({ zoneFields: { bays: 'z1' } })
    expect(byId(history, 'z3')).toBeUndefined()
  })

  it('refuses a geometry refusal as a sentence', () => {
    const history = historyOf([
      area([rect(0, 0, 40, 20)], 'area'),
      rectangle(-5, -5, 50, 30, 'r'),
      rectangle(0, 0, 10, 10, 'a'),
      rectangle(20, 0, 30, 10, 'b'),
    ])
    expect(run(history, { operation: 'subtract', ids: ['area', 'r'] }).refusal).toBe(
      COMBINE_MESSAGES.covers,
    )
    expect(run(history, { operation: 'intersect', ids: ['a', 'b'] }).refusal).toBe(
      COMBINE_MESSAGES.noCommon,
    )
    expect(history.canUndo).toBe(false)
  })

  it('keeps edge values on the edges they were on', () => {
    const tagged = rect(0, 0, 40, 20)
    tagged[0] = { ...tagged[0], fields: { walls: ['Glazing'] } } // the bottom edge
    const history = historyOf([area([tagged], 'area'), rectangle(30, 5, 60, 15, 'r')])
    expect(run(history, { operation: 'merge', ids: ['area', 'r'] }).refusal).toBeNull()
    const [outline] = (byId(history, 'area').geometry as PdfMeasureAreaGeometry).loops
    const tags = outline.filter((vertex) => vertex.fields)
    expect(tags).toHaveLength(1)
    expect(tags[0]).toMatchObject({ y: 0, fields: { walls: ['Glazing'] } })
  })

  it('keeps the keeper’s scale when the result starts in another scale region (CB11)', () => {
    const format = defaultMeasureFormat('imperial')
    const history = historyOf(
      [
        area([rect(40, 0, 60, 20)], 'area'),
        testMarkup(
          'polygon',
          { points: loop([0, -50], [45, -50], [45, 70], [0, 70], [-10, 40], [-10, 0]) },
          'r',
        ),
      ],
      (document) => {
        document.records.calibrations = [
          createCalibration(
            {
              pageId: 'page-1',
              ratio: 48,
              source: { kind: 'preset', presetId: 'arch-48' },
              format,
            },
            () => 'page',
          ),
          createCalibration(
            {
              pageId: 'page-1',
              ratio: 96,
              source: { kind: 'preset', presetId: 'arch-96' },
              format,
              region: { name: 'Region 1', outline: loop([30, -10], [50, -10], [50, 30], [30, 30]) },
            },
            () => 'region',
          ),
        ]
      },
    )
    expect(
      measurementScale(history.document, byId(history, 'area') as PdfMeasurementMarkup)?.ratio,
    ).toBe(96)
    expect(run(history, { operation: 'merge', ids: ['r', 'area'] }).refusal).toBeNull()
    const merged = byId(history, 'area') as PdfMeasurementMarkup
    // The keeper started in the region; the result starts past it: the scale is saved as its own.
    expect(measurementFirstPoint(merged).x).toBeGreaterThan(50)
    expect(measurementScale(history.document, merged)?.ratio).toBe(96)
    expect(merged.ownScale?.ratio).toBe(96)
  })

  it('restores every markup with one undo step', () => {
    const before = [
      area([rect(0, 0, 40, 20)], 'area'),
      rectangle(30, -5, 50, 10, 'r'),
      rectangle(35, 15, 45, 30, 's'),
    ]
    const history = historyOf(structuredClone(before))
    expect(run(history, { operation: 'subtract', ids: ['area', 'r', 's'] }).refusal).toBeNull()
    expect(ids(history)).toEqual(['area'])
    expect(filled(byId(history, 'area'))).toBeCloseTo(800 - 100 - 25)
    history.undo()
    expect(history.document.records.markups).toEqual(before)
    expect(history.canUndo).toBe(false)
  })
})
