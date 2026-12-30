/**
 * Repeat through the real resolver (8): a zone whose value brings ×9, a zone that sets Repeat
 * itself, and a value by hand, counted in the condition's totals, the Summary (its Levels lines
 * too) and the quantity port.
 */
import { describe, expect, it } from 'vitest'
import { markupHistory, T0, testZone } from '../commands/test-fixtures'
import { createPdfDocumentReader } from '../agent/document-reader'
import { createPdfQuantitySource } from '../agent/quantity-source'
import { serializePdfDocument } from '../model/serialization'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import { type PdfField, type PdfFieldValues, REPEAT_FIELD_ID } from '../model/field'
import type { PdfMarkup } from '../model/markup'
import { conditionTotalsInDocument } from './quantities-scan'
import { summaryCellTexts, summaryTable } from './summary'
import { fileSheetQuery } from '../store/file-query'

const FOOT = 304.8
let n = 0
const id = () => `r-${++n}`

const rect = (x: number, y: number, w: number, h: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
]

/** "Floor group": a zone sets it; "Typical L3–L11" brings Repeat 9 (F7). */
const GROUP: PdfField = {
  id: 'group',
  name: 'Floor group',
  kind: 'choice',
  order: 0,
  splitRows: true,
  choices: [
    { id: 'typical', name: 'Typical L3–L11', brings: { [REPEAT_FIELD_ID]: 9 } },
    { id: 'podium', name: 'Podium' },
  ],
}

/** Levels: several values, each a whole copy (F11). */
const LEVELS: PdfField = {
  id: 'input-levels',
  name: 'Levels',
  kind: 'choice',
  order: 1,
  several: 'copies',
  choices: [
    { id: 'l3', name: 'L3' },
    { id: 'l4', name: 'L4' },
  ],
}

/**
 * Page 1 at 1:1 (imperial) with the fields, one zone over x 0 to 2 ft that sets `zone`, and a
 * Default count with one point at x 0.5 ft holding `hand` by hand.
 */
function sample(zone: PdfFieldValues, hand: PdfFieldValues = {}) {
  const document: PdfDocument = structuredClone(markupHistory().document)
  document.records.fields = [structuredClone(GROUP), structuredClone(LEVELS)]
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 1,
        source: { kind: 'preset', presetId: 'one' },
        format: defaultMeasureFormat('imperial'),
      },
      id,
    ),
  )
  // A zone of fields only (F12): no category of a set.
  const { categories: _categories, ...drawn } = testZone({
    setId: 'none',
    name: 'Zone',
    outline: rect(0, 0, 2 * FOOT, 10 * FOOT),
  }) as PdfMarkup & { categories?: unknown }
  document.records.markups.unshift({ ...drawn, zoneFields: zone } as unknown as PdfMarkup)
  const count = createMeasurementMarkup(
    document,
    {
      kind: 'measure-count',
      pageId: 'page-1',
      geometry: { points: [{ x: 0.5 * FOOT, y: 5 * FOOT }] },
      author: 'Ann',
      at: T0,
    },
    id,
  )
  const held = (Object.keys(hand).length ? { ...count, fields: hand } : count) as PdfMarkup
  document.records.markups.push(held)
  return { document, count: held as PdfMarkup & { typeId: string } }
}

const countOf = (document: PdfDocument, typeId: string) =>
  conditionTotalsInDocument(document, typeId)?.quantities[1]?.value

const portOf = (document: PdfDocument) =>
  createPdfQuantitySource(
    createPdfDocumentReader({
      library: {
        entries: async () => [{ id: document.documentId, kind: 'pdf', trashed: false }],
        readPdf: async () => JSON.parse(serializePdfDocument(document)),
        bytes: async () => null,
      },
      openPdfs: () => null,
    }),
  )

describe('Repeat (F18)', () => {
  it('scenario 8: a "Typical L3–L11" zone brings ×9, and an object in it at two levels counts 18', async () => {
    const { document, count } = sample(
      { group: 'Typical L3–L11' },
      { 'input-levels': ['L3', 'L4'] },
    )
    expect(countOf(document, count.typeId)).toBe(18)
    // The object is one drawn object.
    expect(conditionTotalsInDocument(document, count.typeId)?.objectCount).toBe(1)

    // Summary: the condition's line counts 18, its tooltip names the factor; by Levels, two
    // lines of 9 (each copy keeps its level).
    const setup = {
      ...document.records.takeoffSummary,
      breakdown: [{ kind: 'field' as const, fieldId: 'input-levels' }],
    }
    const table = summaryTable(fileSheetQuery(document), document, setup, {
      expanded: new Set([`condition:${count.typeId}`]),
    })
    const line = table.rows.find((row) => row.conditionId === count.typeId)!
    const quantity = table.columns.find((column) => column.id === 'quantity1')!
    expect(summaryCellTexts(table, line)[table.columns.indexOf(quantity)]).toBe('18')
    expect(line.marks?.quantity1).toEqual({
      kind: 'title',
      title: 'Counted ×18 (Repeat and copies)',
    })
    const levels = table.rows.filter((row) =>
      row.id.startsWith(`summary:condition:${count.typeId}/`),
    )
    expect(levels.map((row) => summaryCellTexts(table, row).slice(0, 1)[0])).toEqual(['L3', 'L4'])
    expect(
      levels.map((row) => summaryCellTexts(table, row)[table.columns.indexOf(quantity)]),
    ).toEqual(['9', '9'])

    // The quantity port: a part per level, each ×9, its fields with their origins.
    const parts = await portOf(document).markupParts!(null, {
      documentId: document.documentId,
      markupIds: [count.id],
    })
    if ('refusal' in parts) throw new Error(parts.refusal)
    expect(parts.parts).toHaveLength(2)
    for (const [at, level] of ['L3', 'L4'].entries()) {
      const part = parts.parts[at]
      expect(part.repeat).toBe(9)
      expect(part.quantities[0].value).toBe(9)
      const fields = Object.fromEntries((part.fields ?? []).map((field) => [field.fieldId, field]))
      expect(fields['input-levels'].value).toEqual([level])
      expect(fields[REPEAT_FIELD_ID]).toMatchObject({
        name: 'Repeat',
        value: 9,
        origin: 'zone',
        broughtBy: { field: 'Floor group', choice: 'Typical L3–L11' },
      })
      expect(fields.group).toMatchObject({ value: 'Typical L3–L11', origin: 'zone' })
    }
    // The two parts are two rows: their places differ.
    expect(parts.parts[0].zones).not.toEqual(parts.parts[1].zones)
  })

  it('takes Repeat from a zone that sets it', () => {
    const { document, count } = sample({ [REPEAT_FIELD_ID]: 9 })
    expect(countOf(document, count.typeId)).toBe(9)
  })

  it('takes Repeat by hand over the zone', () => {
    const { document, count } = sample({ [REPEAT_FIELD_ID]: 9 }, { [REPEAT_FIELD_ID]: 3 })
    expect(countOf(document, count.typeId)).toBe(3)
  })

  it('counts once outside a zone that sets Repeat, and once more per level only', () => {
    const { document, count } = sample({ group: 'Podium' }, { 'input-levels': ['L3', 'L4'] })
    expect(countOf(document, count.typeId)).toBe(2)
    const plain = sample({ group: 'Podium' })
    expect(countOf(plain.document, plain.count.typeId)).toBe(1)
  })

  it('a value split across zones of different Repeat counts each sub-part at its own factor', async () => {
    // Two points: one in the ×9 zone, one beyond it; one Pour zone over both.
    const { document, count } = sample({ group: 'Typical L3–L11' })
    const geometry = (count as unknown as { geometry: { points: { x: number; y: number }[] } })
      .geometry
    geometry.points.push({ x: 5 * FOOT, y: 5 * FOOT })
    document.records.fields!.push({
      id: 'pour',
      name: 'Pour',
      kind: 'choice',
      order: 3,
      splitRows: true,
      choices: [{ id: 'p1', name: 'Pour 1' }],
    })
    const { categories: _categories, ...pour } = testZone({
      setId: 'none',
      name: 'Pour',
      outline: rect(0, 0, 10 * FOOT, 10 * FOOT),
    }) as PdfMarkup & { categories?: unknown }
    document.records.markups.push({
      ...pour,
      zoneFields: { pour: 'Pour 1' },
    } as unknown as PdfMarkup)
    expect(countOf(document, count.typeId)).toBe(10)

    // The Summary by Pour: one Pour 1 line, 9 + 1.
    const setup = {
      ...document.records.takeoffSummary,
      breakdown: [{ kind: 'zone-set' as const, setId: 'pour' }],
    }
    const table = summaryTable(fileSheetQuery(document), document, setup, {
      expanded: new Set([`condition:${count.typeId}`]),
    })
    const quantity = table.columns.findIndex((column) => column.id === 'quantity1')
    const pours = table.rows.filter((row) =>
      row.id.startsWith(`summary:condition:${count.typeId}/`),
    )
    expect(pours.map((row) => summaryCellTexts(table, row)[quantity])).toEqual(['10'])

    // The port by Pour: its quantities add to 10, each Repeat sub-part at its own factor.
    const parts = await portOf(document).markupParts!(null, {
      documentId: document.documentId,
      markupIds: [count.id],
      fieldIds: ['pour'],
    })
    if ('refusal' in parts) throw new Error(parts.refusal)
    const total = parts.parts.reduce((sum, part) => sum + (part.quantities[0].value ?? 0), 0)
    expect(total).toBe(10)
    // F21: Repeat is a number field, so one row; its factor is what its quantities carry (10 of 2).
    expect(parts.parts.map((part) => part.repeat)).toEqual([5])
  })
})
