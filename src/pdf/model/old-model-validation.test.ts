/**
 * The old takeoff model at the current schema (owner decision 3 of the second batch): sets,
 * categories, inputs, Formulas, edge tags and a zone's sets are refused; only the fields upgrade
 * reads them.
 */
import { describe, expect, it } from 'vitest'
import { markupHistory, testZone } from '../commands/test-fixtures'
import type { PdfDocument } from './document'
import { defaultMeasurementTypeId } from './measurement-type'
import type { PdfTakeoffFolder } from './takeoff'
import { pdfDocumentErrors } from './validation'

type Raw = Record<string, any>

const SQUARE = [
  { x: 0, y: 0 },
  { x: 10, y: 0 },
  { x: 10, y: 10 },
  { x: 0, y: 10 },
]

function document(): PdfDocument {
  const doc = structuredClone(markupHistory().document)
  doc.records.fields = [
    {
      id: 'phase',
      name: 'Phase',
      kind: 'choice',
      order: 0,
      choices: [{ id: 'p', name: 'Podium' }],
    },
  ]
  const zone = testZone({ setId: 'unused', name: 'Podium', outline: SQUARE }) as Raw
  zone.id = 'z'
  zone.zoneFields = { phase: 'Podium' }
  delete zone.categories
  doc.records.markups.push(zone as never)
  doc.records.takeoffFolders.push({
    id: 'walls',
    name: 'Walls',
    parentId: null,
    order: 0,
    family: { fieldDefaults: {} },
  } as PdfTakeoffFolder)
  return doc
}

const errors = (change: (doc: Raw) => void) => {
  const doc = document() as unknown as Raw
  change(doc)
  return pdfDocumentErrors(doc as PdfDocument).join(' ')
}
const area = (doc: Raw) =>
  doc.records.measurementTypes.find((t: Raw) => t.id === defaultMeasurementTypeId('measure-area'))

describe('the old takeoff model at the current schema', () => {
  it('passes the fields shape', () => expect(errors(() => {})).toBe(''))

  it('refuses the records’ sets', () =>
    expect(errors((doc) => (doc.records.zoneSets = []))).toMatch(/"zoneSets" of the old/))

  it('refuses a condition’s and a family’s old keys', () => {
    for (const key of [
      'categoryDefaults',
      'zoneOptOut',
      'inputFields',
      'formulas',
      'inputDefaults',
    ])
      expect(
        errors((doc) => (area(doc)[key] = {})),
        key,
      ).toMatch(/of the old takeoff model/)
    for (const key of ['categoryDefaults', 'inputFields', 'formulas'])
      expect(
        errors((doc) => (doc.records.takeoffFolders[0].family[key] = [])),
        key,
      ).toMatch(/of the old takeoff model/)
  })

  it('refuses an object’s and a count item’s values by hand', () => {
    const count = (doc: Raw) => ({
      ...structuredClone(doc.records.markups[0]),
      id: 'c',
      kind: 'measure-count',
      typeId: defaultMeasurementTypeId('measure-count'),
      overrides: {},
      geometry: { points: [{ x: 1, y: 1 }] },
    })
    for (const key of ['categories', 'moreCategories', 'inputValues']) {
      expect(
        errors((doc) => doc.records.markups.push({ ...count(doc), [key]: {} })),
        key,
      ).toMatch(/of the old takeoff model/)
      expect(
        errors((doc) => {
          const held = count(doc)
          held.geometry.itemGroupIds = ['g']
          held.geometry.itemGroups = [{ id: 'g', [key]: {} }]
          doc.records.markups.push(held)
        }),
        key,
      ).toMatch(/of the old takeoff model/)
    }
  })

  it('needs the field list: a current document cannot lack `records.fields`', () =>
    expect(errors((doc) => delete doc.records.fields)).toMatch(/needs its field list/))

  it('refuses a zone’s sets and property values', () => {
    const zone = (doc: Raw) => doc.records.markups.find((m: Raw) => m.id === 'z')
    expect(errors((doc) => (zone(doc).categories = { phase: 'Podium' }))).toMatch(
      /"categories" of the old/,
    )
    expect(errors((doc) => (zone(doc).values = { p: 1 }))).toMatch(/"values" of the old/)
  })
})
