/** What a setup row's formula reads as over its objects. */
import { describe, expect, it } from 'vitest'
import { testZone } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import {
  createCalibration,
  createMeasurementMarkup,
  createPdfDocument,
  defaultMeasureFormat,
} from '../model/factory'
import type { PdfField, PdfFieldPlaceValues } from '../model/field'
import type { PdfMarkup, PdfZoneMarkup } from '../model/markup'
import { defaultMeasurementType } from '../model/measurement-type'
import {
  fieldFormulaObjects,
  fieldFormulaReadingOf,
  zoneFormulaReading,
} from './field-formula-reading'

let n = 0
const id = () => `r${++n}`

const FIELDS: PdfField[] = [
  {
    id: 'bay',
    name: 'Bay',
    kind: 'choice',
    order: 0,
    choices: [
      { id: 'high', name: 'High' },
      { id: 'low', name: 'Low' },
    ],
  },
  { id: 'load', name: 'Load', kind: 'number', order: 1, unit: 'psi' },
  { id: 'depth', name: 'Depth', kind: 'number', order: 2, quantity: 'volume' },
]

const square = (x: number, y: number, size: number) => [
  { x, y },
  { x: x + size, y },
  { x: x + size, y: y + size },
  { x, y: y + size },
]

function sample(): PdfDocument {
  const doc = createPdfDocument({
    assetId: 'c'.repeat(64),
    fileName: 'Sheet.pdf',
    byteLength: 10,
    pageCount: 1,
    pages: [{ sourceIndex: 0, widthMm: 300, heightMm: 300, rotation: 0 }],
  })
  doc.records.calibrations.push(
    createCalibration(
      {
        pageId: doc.pages[0].id,
        ratio: 100,
        source: { kind: 'preset', presetId: 'one' },
        format: defaultMeasureFormat('metric'),
      },
      id,
    ),
  )
  doc.records.fields = structuredClone(FIELDS)
  doc.records.takeoffFolders.push(
    { id: 'top', name: 'Top', parentId: null, order: 0, family: {} },
    { id: 'sub', name: 'Sub', parentId: 'top', order: 0, family: {} },
  )
  doc.records.measurementTypes.push(
    { ...defaultMeasurementType('measure-area'), id: 'a', name: 'A', folderId: 'sub' },
    { ...defaultMeasurementType('measure-area'), id: 'b', name: 'B', folderId: 'top' },
  )
  return doc
}

function addObject(
  doc: PdfDocument,
  typeId: string,
  x: number,
  size: number,
  fields?: Record<string, string | number>,
): PdfMarkup {
  const made = createMeasurementMarkup(
    doc,
    {
      kind: 'measure-area',
      typeId,
      pageId: doc.pages[0].id,
      geometry: { loops: [square(x, 10, size)] },
      author: 'me',
      at: '2026-11-04T00:00:00Z',
    },
    id,
  ) as PdfMarkup
  if (fields) Object.assign(made, { fields })
  doc.records.markups.push(made)
  return made
}

function addZone(
  doc: PdfDocument,
  zoneId: string,
  outline: { x: number; y: number }[],
  zoneFields: PdfFieldPlaceValues,
): PdfZoneMarkup {
  const made = {
    ...testZone({
      id: zoneId,
      setId: 'none',
      pageId: doc.pages[0].id,
      name: zoneId,
      categories: {},
      outline,
    }),
    zoneFields,
  } as PdfZoneMarkup
  doc.records.markups.push(made)
  return made
}

const typeOf = (doc: PdfDocument, typeId: string) =>
  doc.records.measurementTypes.find((type) => type.id === typeId)!
const ids = (markups: readonly PdfMarkup[]) => markups.map((markup) => markup.id)

describe('fieldFormulaObjects', () => {
  it('a condition covers its own objects', () => {
    const doc = sample()
    const a = addObject(doc, 'a', 10, 10)
    addObject(doc, 'b', 40, 10)
    expect(ids(fieldFormulaObjects(doc, 'load', { kind: 'condition', typeId: 'a' }))).toEqual([
      a.id,
    ])
  })

  it('a family covers the conditions under it, not one with a nearer default', () => {
    const doc = sample()
    const a = addObject(doc, 'a', 10, 10)
    const b = addObject(doc, 'b', 40, 10)
    const family = { kind: 'family', folderId: 'top' } as const
    expect(ids(fieldFormulaObjects(doc, 'load', family))).toEqual([a.id, b.id])
    doc.records.takeoffFolders[1].family = {
      fieldDefaults: { load: { kind: 'constant', value: 1 } },
    }
    expect(ids(fieldFormulaObjects(doc, 'load', family))).toEqual([b.id])
    typeOf(doc, 'b').fieldDefaults = { load: { kind: 'constant', value: 2 } }
    expect(ids(fieldFormulaObjects(doc, 'load', family))).toEqual([])
  })

  it('a field default leaves out conditions with a default of their own', () => {
    const doc = sample()
    addObject(doc, 'a', 10, 10)
    const b = addObject(doc, 'b', 40, 10)
    typeOf(doc, 'a').fieldDefaults = { load: { kind: 'constant', value: 1 } }
    expect(ids(fieldFormulaObjects(doc, 'load', { kind: 'field' }))).toEqual([b.id])
  })

  it('what a choice brings covers the objects holding the choice', () => {
    const doc = sample()
    const a = addObject(doc, 'a', 10, 10, { bay: 'High' })
    addObject(doc, 'a', 40, 10, { bay: 'Low' })
    addObject(doc, 'b', 70, 10)
    expect(
      ids(fieldFormulaObjects(doc, 'load', { kind: 'choice', fieldId: 'bay', choice: 'high' })),
    ).toEqual([a.id])
  })

  it('leaves out what is no takeoff object', () => {
    const doc = sample()
    addZone(doc, 'z', square(0, 0, 100), { load: 3 })
    expect(fieldFormulaObjects(doc, 'load', { kind: 'field' })).toEqual([])
  })
})

describe('fieldFormulaReadingOf', () => {
  const condition = { kind: 'condition', typeId: 'a' } as const

  it('reads as the formula with no reach, no text or no objects', () => {
    const doc = sample()
    expect(fieldFormulaReadingOf(doc, 'load', '2 + 3', undefined)).toEqual({ kind: 'none' })
    expect(fieldFormulaReadingOf(doc, 'load', '2 + 3', condition)).toEqual({ kind: 'none' })
    addObject(doc, 'a', 10, 10)
    expect(fieldFormulaReadingOf(doc, 'load', ' ', condition)).toEqual({ kind: 'none' })
  })

  it('shows one value in the field’s unit when the objects agree', () => {
    const doc = sample()
    addObject(doc, 'a', 10, 10)
    addObject(doc, 'a', 40, 20)
    expect(fieldFormulaReadingOf(doc, 'load', '2 + 3', condition)).toEqual({
      kind: 'value',
      text: '5 psi',
    })
  })

  it('shows a range when they differ', () => {
    const doc = sample()
    addObject(doc, 'a', 10, 10)
    addObject(doc, 'a', 40, 20)
    const reading = fieldFormulaReadingOf(doc, 'load', '[Area] * 2', condition)
    expect(reading.kind).toBe('range')
    expect(reading.kind === 'range' && reading.text).toMatch(/^[\d.,]+–[\d.,]+ psi$/)
  })

  it('reads the row’s formula, whatever a stronger level gives the object', () => {
    const doc = sample()
    addObject(doc, 'a', 10, 10, { load: 99 })
    expect(fieldFormulaReadingOf(doc, 'load', '2 + 3', condition)).toEqual({
      kind: 'value',
      text: '5 psi',
    })
  })

  it('is an error when it cannot run', () => {
    const doc = sample()
    addObject(doc, 'a', 10, 10)
    const reading = fieldFormulaReadingOf(doc, 'load', '[Load] + 1', condition)
    expect(reading.kind).toBe('error')
  })

  it('reads as the formula when a field it reads has no value', () => {
    const doc = sample()
    addObject(doc, 'a', 10, 10)
    doc.records.fields!.push({ id: 'blank', name: 'Blank', kind: 'number', order: 9 })
    expect(fieldFormulaReadingOf(doc, 'load', '[Blank] + 1', condition)).toEqual({ kind: 'none' })
  })
})

describe('zoneFormulaReading', () => {
  it('shows what the formula gives the zone alone', () => {
    const doc = sample()
    const zone = addZone(doc, 'z', square(0, 0, 100), { load: { kind: 'formula', text: '2 + 3' } })
    expect(zoneFormulaReading(doc, [zone], 'load')).toEqual({ kind: 'value', text: '5 psi' })
  })

  it('reads across the selected zones', () => {
    const doc = sample()
    const one = addZone(doc, 'z1', square(0, 0, 50), { load: { kind: 'formula', text: '2' } })
    const two = addZone(doc, 'z2', square(60, 0, 50), { load: { kind: 'formula', text: '7' } })
    expect(zoneFormulaReading(doc, [one, two], 'load')).toEqual({
      kind: 'range',
      text: '2–7 psi',
      count: 2,
    })
  })

  it('with an object’s measure, reads the parts inside the zone', () => {
    const doc = sample()
    const zone = addZone(doc, 'z', square(0, 0, 200), {
      load: { kind: 'formula', text: '[Area] * 2' },
    })
    addObject(doc, 'a', 10, 10)
    addObject(doc, 'a', 40, 20)
    const reading = zoneFormulaReading(doc, [zone], 'load')
    expect(reading.kind).toBe('range')
    expect(reading.kind === 'range' && reading.text).toMatch(/psi$/)
  })

  it('reads as the formula with a measure and no objects', () => {
    const doc = sample()
    const zone = addZone(doc, 'z', square(0, 0, 200), {
      load: { kind: 'formula', text: '[Area] * 2' },
    })
    expect(zoneFormulaReading(doc, [zone], 'load')).toEqual({ kind: 'none' })
  })
})
