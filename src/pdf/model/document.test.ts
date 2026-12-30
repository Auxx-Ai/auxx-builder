import { describe, expect, it } from 'vitest'
import { isPdfEntryHeader, type PdfEntryHeader } from '../../persistence/library-entry'
import { PDF_SCHEMA_VERSION, type PdfDocument } from './document'
import {
  createPdfDocument,
  createPdfPages,
  normalizePageRotation,
  pdfNameFromFileName,
} from './factory'
import { parsePdfDocument, readPdfDocument, serializePdfDocument } from './serialization'
import { pdfDocumentErrors } from './validation'

const ASSET = 'a'.repeat(64)
let counter = 0
const ids = () => `id-${++counter}`

function sample(pageCount = 3): PdfDocument {
  return createPdfDocument(
    {
      assetId: ASSET,
      fileName: 'Set A.pdf',
      byteLength: 1234,
      pageCount,
      pages: Array.from({ length: pageCount }, (_, sourceIndex) => ({
        sourceIndex,
        widthMm: 914.4,
        heightMm: 609.6,
        rotation: sourceIndex === 1 ? -90 : 0,
        label: sourceIndex === 0 ? 'A-101' : null,
      })),
    },
    ids,
  )
}
const mutated = (change: (doc: Record<string, any>) => void): unknown => {
  const doc = structuredClone(sample()) as Record<string, any>
  change(doc)
  return doc
}

describe('PdfDocument', () => {
  it('creates a valid document with seeded statuses and layers', () => {
    const doc = sample()
    expect(pdfDocumentErrors(doc)).toEqual([])
    expect(doc.name).toBe('Set A')
    expect(doc.pdfSchemaVersion).toBe(PDF_SCHEMA_VERSION)
    expect(doc.pages.map((page) => [page.label, page.rotation])).toEqual([
      ['A-101', 0],
      ['2', 270],
      ['3', 0],
    ])
    expect(doc.markupStatuses.map((status) => status.name)).toEqual([
      'None',
      'Accepted',
      'Rejected',
      'Canceled',
      'Completed',
    ])
    expect(doc.layers).toHaveLength(1)
    expect(doc.records.markups).toEqual([])
  })

  it('agrees with the library entry header', () => {
    const doc = sample()
    // Compile-time: a PdfDocument is a PdfEntryHeader.
    const header: PdfEntryHeader = doc
    expect(isPdfEntryHeader(header)).toBe(true)
    // A header refusal is a document refusal.
    expect(pdfDocumentErrors(mutated((d) => (d.source.assetId = 'ABC')))).not.toEqual([])
    expect(pdfDocumentErrors(mutated((d) => (d.kind = 'design')))).not.toEqual([])
  })

  it('refuses invalid documents', () => {
    const cases: Array<(d: Record<string, any>) => void> = [
      (d) => (d.name = '  '),
      (d) => (d.extra = 1),
      (d) => (d.pdfSchemaVersion = 1),
      (d) => (d.pdfSchemaVersion = PDF_SCHEMA_VERSION + 1),
      (d) => (d.parentRevisionId = 5),
      (d) => (d.revisionId = '__proto__'),
      (d) => delete d.source.pageCount,
      (d) => (d.source.surplus = true),
      (d) => (d.pages = []),
      (d) => (d.pages[1].id = d.pages[0].id),
      (d) => (d.pages[1].sourceIndex = 0),
      (d) => (d.pages[1].sourceIndex = 3),
      (d) => (d.pages[0].widthMm = 0),
      (d) => (d.pages[0].heightMm = Number.NaN),
      (d) => (d.pages[0].rotation = 45),
      (d) => (d.pages[0].label = 3),
      (d) => (d.pages[0].scaleRegions = [{}]),
      (d) => (d.records.markups = [{ id: 'm' }]),
      (d) => (d.records.other = []),
      (d) => (d.markupStatuses = []),
      (d) => d.markupStatuses.push({ id: 'none', name: 'Other' }),
      (d) => d.markupStatuses.push({ id: 'x', name: 'accepted' }),
      (d) => (d.layers[0].visible = 'yes'),
      (d) => (d.modifiedAt = 7),
      (d) => (d.colorPalettes = []),
      (d) => (d.colorPalettes = [{ id: 'p', name: 'P', colors: [{ color: 'red' }] }]),
    ]
    for (const change of cases) expect(pdfDocumentErrors(mutated(change))).not.toEqual([])
  })

  it('round-trips through JSON', () => {
    const doc = { ...sample(), modifiedAt: '2026-10-11T10:00:00.000Z' }
    const read = parsePdfDocument(serializePdfDocument(doc))
    expect(read).toEqual({ status: 'ok', document: doc, upgraded: false })
  })

  it('refuses newer, older and broken files atomically without changing the input', () => {
    const newer = { ...sample(), pdfSchemaVersion: PDF_SCHEMA_VERSION + 1 }
    expect(readPdfDocument(newer).status).toBe('refused')
    expect(readPdfDocument({ ...sample(), pdfSchemaVersion: 0 }).status).toBe('refused')
    expect(readPdfDocument('x').status).toBe('refused')
    expect(parsePdfDocument('{').status).toBe('refused')
    const invalid = mutated((d) => (d.pages[0].rotation = 45))
    const before = structuredClone(invalid)
    expect(readPdfDocument(invalid).status).toBe('refused')
    expect(invalid).toEqual(before)
    expect(() => serializePdfDocument(invalid as PdfDocument)).toThrow()
  })

  it('keeps page ids stable and independent of the order', () => {
    const doc = sample()
    const idsBySource = new Map(doc.pages.map((page) => [page.sourceIndex, page.id]))
    const reordered = { ...doc, pages: [...doc.pages].reverse() }
    const read = readPdfDocument(JSON.parse(serializePdfDocument(reordered)))
    expect(read.status).toBe('ok')
    if (read.status !== 'ok') return
    for (const page of read.document.pages) expect(page.id).toBe(idsBySource.get(page.sourceIndex))
    // Ids are not derived from the position: the same sources give new ids.
    const again = createPdfPages(doc.pages, ids)
    expect(again.map((page) => page.id)).not.toEqual(doc.pages.map((page) => page.id))
  })

  it('normalizes rotations and names', () => {
    expect([0, 90, -90, 450, 180].map(normalizePageRotation)).toEqual([0, 90, 270, 90, 180])
    expect(() => normalizePageRotation(45)).toThrow()
    expect(pdfNameFromFileName('plan.PDF')).toBe('plan')
    expect(pdfNameFromFileName('.pdf')).toBe('Untitled PDF')
  })
})
