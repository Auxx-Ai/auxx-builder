/**
 * A hole's values kept with its loop: loop edits, cuts, combines and seams carry them; validation
 * holds them to the field list.
 */
import { describe, expect, it } from 'vitest'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { setMarkupGeometriesMutation } from '../commands/markups'
import { markupHistory } from '../commands/test-fixtures'
import { regionHoles } from '../measure/quantities'
import { combinePieces, combineRegions } from '../edit/combine'
import { createMeasurementMarkup } from './factory'
import type { PdfField, PdfFieldValues } from './field'
import { carriedHoleFields, normalHoleFields, withHoleFields } from './hole-fields'
import type { PdfMarkup } from './markup'
import type { PdfMeasureAreaGeometry, PdfMeasureVertex } from './measurement'
import { seamNotchesOf } from './seam-item'
import { pdfDocumentErrors } from './validation'

const rect = (x: number, y: number, w: number, h: number): PdfMeasureVertex[] => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

const OUTER = rect(0, 0, 100, 100)
const A = rect(10, 10, 10, 10)
const B = rect(40, 40, 20, 20)
const BLOCKOUT: PdfFieldValues = { 'hole-type': 'Blockout' }

const HOLE_TYPE: PdfField = {
  id: 'hole-type',
  name: 'Hole type',
  kind: 'choice',
  order: 0,
  appliesTo: 'holes',
  choices: [
    { id: 'opening', name: 'Opening' },
    { id: 'blockout', name: 'Blockout' },
  ],
}

function areaDocument(loops: PdfMeasureVertex[][], holeFields?: (PdfFieldValues | null)[]) {
  const document = structuredClone(markupHistory().document)
  document.records.fields = [structuredClone(HOLE_TYPE)]
  const area = createMeasurementMarkup(
    document,
    {
      kind: 'measure-area',
      pageId: 'page-1',
      author: 'Ann',
      geometry: { loops, ...(holeFields ? { holeFields } : {}) },
    },
    () => 'area',
  )
  document.records.markups.push(area as PdfMarkup)
  return document
}

const areaHistory = (loops: PdfMeasureVertex[][], holeFields?: (PdfFieldValues | null)[]) =>
  new PdfHistory(areaDocument(loops, holeFields))

const geometryOf = (history: PdfHistory) =>
  (
    history.document.records.markups.find((m) => m.id === 'area') as {
      geometry: PdfMeasureAreaGeometry
    }
  ).geometry

describe('normal form', () => {
  it('holds a value on a hole only, and no field with none', () => {
    expect(normalHoleFields([OUTER, A], [BLOCKOUT, BLOCKOUT])).toEqual([null, BLOCKOUT])
    expect(normalHoleFields([OUTER, A], [null, null])).toBeUndefined()
    expect(normalHoleFields([OUTER, A], [null, {}])).toBeUndefined()
    expect('holeFields' in withHoleFields({ loops: [OUTER, A] }, [null, null])).toBe(false)
  })
})

describe('carrying', () => {
  it('keeps values by index when the loops stay one for one', () => {
    const moved = [OUTER, rect(12, 12, 10, 10), B]
    expect(
      carriedHoleFields({ loops: [OUTER, A, B], holeFields: [null, BLOCKOUT, null] }, moved),
    ).toEqual([null, BLOCKOUT, null])
  })

  it('takes the values of the old hole a new one overlaps, when they agree', () => {
    const before = { loops: [OUTER, A, B], holeFields: [null, BLOCKOUT, null] }
    expect(carriedHoleFields(before, [OUTER, B, A])).toEqual([null, null, BLOCKOUT])
    // Two old holes that disagree under one new one: it holds none.
    expect(carriedHoleFields(before, [OUTER, rect(5, 5, 70, 70)])).toBeUndefined()
  })

  it('reconciles an edit that drops the list, and refuses one of another length', () => {
    const history = areaHistory([OUTER, A, B], [null, BLOCKOUT, null])
    expect(pdfDocumentErrors(history.document)).toEqual([])
    runPdfCommand(
      history,
      setMarkupGeometriesMutation([{ id: 'area', geometry: { loops: [OUTER, B, A] } }]),
    )
    expect(geometryOf(history).holeFields).toEqual([null, null, BLOCKOUT])
    const bad = structuredClone(history.document)
    const held = bad.records.markups.find((m) => m.id === 'area')
    ;(held as unknown as { geometry: { holeFields: unknown } }).geometry.holeFields = [null]
    expect(pdfDocumentErrors(bad)).not.toEqual([])
  })

  it('refuses a value of another field or a choice that does not exist', () => {
    const nope = areaDocument([OUTER, A], [null, { 'hole-type': 'Nope' }])
    expect(pdfDocumentErrors(nope).join(' ')).toMatch(/Nope/)
    const edge = areaDocument([OUTER, A], [null, { gone: 'Opening' }])
    expect(pdfDocumentErrors(edge).join(' ')).toMatch(/unknown field/)
  })

  it('keeps an Area hole’s values through a merge', () => {
    const holed = createMeasurementMarkup(
      structuredClone(markupHistory().document),
      {
        kind: 'measure-area',
        pageId: 'page-1',
        author: 'Ann',
        geometry: {
          loops: [rect(0, 0, 40, 40), rect(10, 10, 20, 20)],
          holeFields: [null, BLOCKOUT],
        },
      },
      () => 'holed',
    ) as never
    const other = createMeasurementMarkup(
      structuredClone(markupHistory().document),
      {
        kind: 'measure-area',
        pageId: 'page-1',
        author: 'Ann',
        geometry: { loops: [rect(30, 0, 60, 40)] },
      },
      () => 'other',
    ) as never
    const result = combineRegions({ operation: 'merge', keeper: holed, others: [other] })
    if (!result.ok) throw new Error(result.message)
    expect(result.holeFields.filter(Boolean)).toEqual([BLOCKOUT])
    const pieces = combinePieces(result, holed, markupHistory().document)
    if (!pieces.ok) throw new Error(pieces.message)
    expect((pieces.kept.geometry as PdfMeasureAreaGeometry).holeFields?.filter(Boolean)).toEqual([
      BLOCKOUT,
    ])
  })
})

describe('a seam notch', () => {
  const notched: PdfMeasureVertex[] = [
    { x: 0, y: 0 },
    { x: 40, y: 0 },
    { x: 40, y: 10, seamHole: { share: 0.5, fields: BLOCKOUT } },
    { x: 30, y: 10, seamHole: { share: 0.5, fields: BLOCKOUT } },
    { x: 30, y: 20, seamHole: { share: 0.5, fields: BLOCKOUT } },
    { x: 40, y: 20 },
    { x: 40, y: 40 },
    { x: 0, y: 40 },
  ]

  it('holds its values beside its share, and reads them as its hole', () => {
    expect(seamNotchesOf(notched)[0].fields).toEqual(BLOCKOUT)
    const holes = regionHoles({ loops: [notched] })
    expect(holes).toHaveLength(1)
    expect(holes[0].fields).toEqual(BLOCKOUT)
    expect(holes[0].loop).toBeLessThan(0)
    expect(pdfDocumentErrors(areaHistory([notched]).document)).toEqual([])
  })
})
