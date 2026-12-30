/**
 * The PDF document's upgrade chain: the current schema is the chain's last, a current document
 * reads, and one of an older or newer schema is refused with the input unchanged.
 */
import { describe, expect, it } from 'vitest'
import {
  PDF_SUPPORTED_BASELINE_SCHEMA,
  PDF_SUPPORTED_CURRENT_SCHEMA,
} from '../../persistence/pdf-schema-bounds'
import { PDF_SCHEMA_VERSION, type PdfDocument } from './document'
import { createPdfDocument } from './factory'
import { PDF_BASELINE_SCHEMA } from './pdf-steps'
import { PDF_CHAIN, readPdfDocument } from './serialization'

let counter = 0
const sample = (): PdfDocument =>
  createPdfDocument(
    {
      assetId: 'a'.repeat(64),
      fileName: 'Set A.pdf',
      byteLength: 1234,
      pageCount: 1,
      pages: [{ sourceIndex: 0, widthMm: 914.4, heightMm: 609.6, rotation: 0, label: null }],
    },
    () => `id-${++counter}`,
  )

describe('PDF_CHAIN', () => {
  it('ends at the current PDF schema', () => {
    expect(PDF_CHAIN.current).toBe(PDF_SCHEMA_VERSION)
    expect(PDF_CHAIN.supported.at(-1)).toBe(PDF_SCHEMA_VERSION)
  })

  it('matches the persistence PDF schema bounds', () => {
    expect(PDF_SUPPORTED_BASELINE_SCHEMA).toBe(PDF_BASELINE_SCHEMA)
    expect(PDF_SUPPORTED_CURRENT_SCHEMA).toBe(PDF_SCHEMA_VERSION)
  })

  it('reads a current document as a copy, not upgraded', () => {
    const document = sample()
    const before = structuredClone(document)
    const read = readPdfDocument(document)
    expect(read).toMatchObject({ status: 'ok', upgraded: false, document: before })
    if (read.status === 'ok') expect(read.document).not.toBe(document)
    expect(document).toEqual(before)
  })

  it('refuses an older or newer schema, the input unchanged', () => {
    for (const version of [PDF_CHAIN.baseline - 1, PDF_CHAIN.current + 1]) {
      const document = { ...sample(), pdfSchemaVersion: version }
      const before = structuredClone(document)
      const read = readPdfDocument(document)
      expect(read.status, `schema ${version}`).toBe('refused')
      expect(document).toEqual(before)
    }
  })
})
