/**
 * The reconcile step keeps field references: values and defaults of fields the project list lacks
 * go, as do values of the wrong kind, edge values of fields that do not apply to edges, and a
 * zone's value of a field the drawing reads. Repeat is held like a number field; nothing that
 * stands is copied.
 */
import { describe, expect, it } from 'vitest'
import type { PdfField } from '../model/field'
import type { PdfMarkup } from '../model/markup'
import { fieldHolds, keepFieldReferences } from './reconcile'
import { markupHistory, testMarkup, testZone } from './test-fixtures'

const FIELDS: PdfField[] = [
  { id: 'phase', name: 'Phase', kind: 'choice', order: 0, choices: [{ id: 'p', name: 'Podium' }] },
  { id: 'height', name: 'Height', kind: 'length', order: 1 },
  { id: 'thick', name: 'Thickness', kind: 'length', order: 2, drawingReads: true },
  {
    id: 'edge',
    name: 'Edge type',
    kind: 'choice',
    order: 3,
    several: 'tags',
    appliesTo: 'edges',
    choices: [{ id: 'g', name: 'Glazing' }],
  },
]

function documentWith(markups: PdfMarkup[]) {
  // Built empty, as a document holding wrong references is refused; the step then reads the list.
  const document = structuredClone(markupHistory().document)
  document.records.fields = structuredClone(FIELDS)
  document.records.markups = markups
  return document
}

const line = (extra: Record<string, unknown>): PdfMarkup =>
  ({
    ...testMarkup('measure-polylength', {
      points: [
        { x: 0, y: 0, fields: { edge: ['Glazing'], height: 3000 } },
        { x: 10, y: 0 },
      ],
    } as never),
    typeId: 'linear',
    ...extra,
  }) as PdfMarkup

describe('keepFieldReferences', () => {
  it('drops values of gone fields and of the wrong kind, keeps Repeat and the rest', () => {
    const document = documentWith([
      line({ fields: { phase: 'Podium', gone: 'X', height: 'tall', 'field:repeat': 9 } }),
    ])
    keepFieldReferences(document)
    const [markup] = document.records.markups as (PdfMarkup & { fields?: object })[]
    expect(markup.fields).toEqual({ phase: 'Podium', 'field:repeat': 9 })
  })

  it('keeps on an edge only fields that apply to edges', () => {
    const document = documentWith([line({})])
    keepFieldReferences(document)
    const geometry = (document.records.markups[0] as { geometry: { points: object[] } }).geometry
    expect(geometry.points[0]).toEqual({ x: 0, y: 0, fields: { edge: ['Glazing'] } })
  })

  it('takes from a zone a field the drawing reads (F8)', () => {
    const zone = testZone({ setId: 'phase', name: 'Podium', outline: [] })
    zone.zoneFields = { phase: 'Podium', thick: 200 }
    const document = documentWith([zone])
    keepFieldReferences(document)
    expect((document.records.markups[0] as typeof zone).zoneFields).toEqual({ phase: 'Podium' })
  })

  it('leaves a markup that holds nothing wrong as the same object', () => {
    const markup = line({ fields: { phase: 'Podium' } })
    const document = documentWith([markup])
    const before = document.records.markups[0]
    ;(before as { geometry: { points: { fields?: object }[] } }).geometry.points[0].fields = {
      edge: ['Glazing'],
    }
    keepFieldReferences(document)
    expect(document.records.markups[0]).toBe(before)
  })

  it('drops a condition default and an opt-out of a gone field', () => {
    const document = documentWith([])
    const type = document.records.measurementTypes[0]!
    type.fieldDefaults = {
      phase: { kind: 'constant', value: 'Podium' },
      gone: { kind: 'formula', text: '[Area]' },
    }
    type.fieldZoneOptOut = ['gone']
    keepFieldReferences(document)
    expect(type.fieldDefaults).toEqual({ phase: { kind: 'constant', value: 'Podium' } })
    expect(type.fieldZoneOptOut).toBeUndefined()
  })
})

describe('fieldHolds', () => {
  it('takes several values only on a field with several', () => {
    expect(fieldHolds({ kind: 'choice' }, ['A'])).toBe(false)
    expect(fieldHolds({ kind: 'choice', several: 'copies' }, ['A'])).toBe(true)
    expect(fieldHolds({ kind: 'length' }, Number.NaN)).toBe(false)
    expect(fieldHolds({ kind: 'boolean' }, true)).toBe(true)
  })
})
