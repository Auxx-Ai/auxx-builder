/**
 * An area's holes, whatever they hold: `[Area]` is net of every hole, and zone parts carry their
 * own holes. What a hole holds: `hole-fields.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import { createPdfDocumentReader } from '../agent/document-reader'
import { createPdfQuantitySource } from '../agent/quantity-source'
import { runPdfCommand } from '../commands/history'
import { addConditionMutation } from '../commands/takeoff'
import { markupHistory, T0, testZone } from '../commands/test-fixtures'
import { measureValue } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import { createCalibration, createMeasurementMarkup, defaultMeasureFormat } from '../model/factory'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { serializePdfDocument } from '../model/serialization'
import { pdfDocumentErrors } from '../model/validation'
import type { PdfField } from '../model/field'
import { takeoffMeasures } from './measures'
import { holeAt } from '../inspector/hole-fields'

const FOOT = 304.8
const SF = FOOT * FOOT
let n = 0
const id = () => `h-${++n}`

const rect = (x: number, y: number, w: number, h: number) => [
  { x: x * FOOT, y: y * FOOT },
  { x: (x + w) * FOOT, y: y * FOOT },
  { x: (x + w) * FOOT, y: (y + h) * FOOT },
  { x: x * FOOT, y: (y + h) * FOOT },
]

/** Pour, a choice field zones set. */
const POURS: PdfField = {
  id: 'pours',
  name: 'Pour',
  kind: 'choice',
  order: 0,
  choices: [
    { id: 'p1', name: 'P1' },
    { id: 'p2', name: 'P2' },
  ],
}

/**
 * A 40 × 40 ft deck at 1:1 (feet) with a 3 × 3 ft hole (9 SF) at x 5 and a 10 × 20 ft hole
 * (200 SF) at x 25, on a Deck condition; with `zones`, a Pour set split
 * at x 20 ft (P1 west, P2 east).
 */
function deck(zones = false) {
  const history = markupHistory()
  let typeId = ''
  runPdfCommand(
    history,
    addConditionMutation(
      { kind: 'measure-area', name: 'Deck', folderId: null },
      { onAdded: (v) => (typeId = v) },
    ),
  )
  const document: PdfDocument = structuredClone(history.document)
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
  if (zones) {
    document.records.fields.push(structuredClone(POURS))
    document.records.markups.push(
      testZone({ setId: 'pours', name: 'P1', outline: rect(-1, -1, 21, 42) }),
      testZone({ setId: 'pours', name: 'P2', outline: rect(20, -1, 21, 42) }),
    )
  }
  const markup = createMeasurementMarkup(
    document,
    {
      kind: 'measure-area',
      pageId: 'page-1',
      typeId,
      geometry: { loops: [rect(0, 0, 40, 40), rect(5, 5, 3, 3), rect(25, 10, 10, 20)] },
      author: 'Ann',
      at: T0,
    },
    id,
  )
  document.records.markups.push(markup as PdfMarkup)
  return { document, markupId: markup.id, typeId }
}

const areaOf = (document: PdfDocument, markupId: string) =>
  document.records.markups.find((m) => m.id === markupId) as PdfMeasurementMarkup

const byName = (measures: readonly { name: string; value: number | null }[] = []) =>
  Object.fromEntries(measures.map((m) => [m.name, m.value!]))

describe('an area’s holes', () => {
  it('Area is net of every hole, and the holes are measured', () => {
    const { document, markupId } = deck()
    expect(pdfDocumentErrors(document)).toEqual([])
    const q = measureValue(document, areaOf(document, markupId)).quantities!
    expect(q.areaMm2! / SF).toBeCloseTo(1600 - 9 - 200, 6)
    expect(q.holes?.map((hole) => hole.loop)).toEqual([1, 2])
    const measures = byName(
      takeoffMeasures(document, { markup: areaOf(document, markupId) } as never),
    )
    expect(measures.Area / SF).toBeCloseTo(1391, 6)
    expect(measures['Hole count']).toBe(2)
    expect(measures['Hole area'] / SF).toBeCloseTo(209, 6)
    expect(measures['Hole perimeter'] / FOOT).toBeCloseTo(72, 6)
    // HF3: the system knows no kind of hole.
    expect(measures).not.toHaveProperty('Formed area')
    expect(measures).not.toHaveProperty('Blockout count')
  })

  it('keeps each hole in the zone part it lies in, through the port', async () => {
    const { document, markupId } = deck(true)
    expect(pdfDocumentErrors(document)).toEqual([])
    const source = createPdfQuantitySource(
      createPdfDocumentReader({
        library: {
          entries: async () => [{ id: document.documentId, kind: 'pdf', trashed: false }],
          readPdf: async () => JSON.parse(serializePdfDocument(document)),
          bytes: async () => null,
        },
        openPdfs: () => null,
      }),
    )
    const split = await source.markupParts!(null, {
      documentId: document.documentId,
      markupIds: [markupId],
      zoneSetIds: ['pours'],
    })
    if ('refusal' in split) throw new Error(split.refusal)
    const parts = Object.fromEntries(
      split.parts.map((part) => [part.zones[0].name, byName(part.measures)]),
    )
    // P1 (west half, 800 SF) holds the 9 SF hole; P2 the 200 SF hole.
    expect(parts.P1.Area / SF).toBeCloseTo(800 - 9, 6)
    expect(parts.P1['Hole count']).toBe(1)
    expect(parts.P2.Area / SF).toBeCloseTo(600, 6)
    expect(parts.P2['Hole count']).toBe(1)
    expect(parts.P2['Hole area'] / SF).toBeCloseTo(200, 6)
  })

  it('finds the hole under a point, and no hole on filled ground', () => {
    const { document, markupId } = deck()
    const area = areaOf(document, markupId)
    expect(holeAt(area, { x: 6 * FOOT, y: 6 * FOOT })).toBe(1)
    expect(holeAt(area, { x: 1 * FOOT, y: 1 * FOOT })).toBeNull()
  })
})
