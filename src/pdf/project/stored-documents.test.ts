import { describe, expect, it } from 'vitest'
import { PersistenceError } from '../../persistence/library-store'
import { createPdfDocument } from '../model/factory'
import type { PdfDocument } from '../model/document'
import {
  KEPT_STORED_PDF_DOCUMENTS,
  storedPdfDocument,
  storedPdfDocuments,
} from './stored-documents'

const pdf = (documentId: string, revisionId = `${documentId}-1`): PdfDocument => ({
  ...createPdfDocument({
    documentId,
    name: documentId,
    assetId: 'a'.repeat(64),
    fileName: `${documentId}.pdf`,
    byteLength: 10,
    pageCount: 1,
    pages: [{ sourceIndex: 0, widthMm: 914.4, heightMm: 609.6, rotation: 0 as const }],
  }),
  revisionId,
})

function fakeLibrary(documents: PdfDocument[], withRevisions = true) {
  const pdfs = new Map(documents.map((document) => [document.documentId, document]))
  const library = {
    pdfs,
    reads: 0,
    readPdf: async (id: string) => {
      library.reads++
      const document = pdfs.get(id)
      if (!document) throw new PersistenceError('missing', 'PDF is not available.')
      return structuredClone(document) as never
    },
    ...(withRevisions && {
      documentRevisions: async () =>
        Object.fromEntries([...pdfs].map(([id, document]) => [id, document.revisionId])),
    }),
  }
  return library
}

describe('stored PDF documents kept by revision (ASW-2)', () => {
  it('reads each document once per revision, and shares concurrent reads', async () => {
    const library = fakeLibrary([pdf('a'), pdf('b')])
    const [one, two] = await Promise.all([
      storedPdfDocuments(library, ['a', 'b']),
      storedPdfDocuments(library, ['a']),
    ])
    expect(library.reads).toBe(2)
    expect(two.get('a')).toBe(one.get('a'))
    library.pdfs.set('b', pdf('b', 'b-2'))
    const three = await storedPdfDocuments(library, ['a', 'b'])
    expect(library.reads).toBe(3)
    expect(three.get('a')).toBe(one.get('a'))
    expect(three.get('b')?.revisionId).toBe('b-2')
  })

  it('leaves out missing documents and does not keep failed reads', async () => {
    const library = fakeLibrary([pdf('a')])
    expect(await storedPdfDocument(library, 'gone')).toBeNull()
    expect(library.reads).toBe(0)
    // Listed but its body unreadable: read again next time.
    library.readPdf = async () => {
      library.reads++
      throw new PersistenceError('missing', 'gone')
    }
    expect(await storedPdfDocument(library, 'a')).toBeNull()
    expect(await storedPdfDocument(library, 'a')).toBeNull()
    expect(library.reads).toBe(2)
  })

  it('reads every time without the headers, and keeps at most the limit', async () => {
    const plain = fakeLibrary([pdf('a')], false)
    await storedPdfDocument(plain, 'a')
    await storedPdfDocument(plain, 'a')
    expect(plain.reads).toBe(2)
    const ids = Array.from({ length: KEPT_STORED_PDF_DOCUMENTS + 1 }, (_, i) => `d${i}`)
    const many = fakeLibrary(ids.map((id) => pdf(id)))
    await storedPdfDocuments(many, ids)
    expect(many.reads).toBe(ids.length)
    // The most recently asked are kept; the first was dropped.
    await storedPdfDocument(many, ids.at(-1)!)
    expect(many.reads).toBe(ids.length)
    await storedPdfDocument(many, ids[0])
    expect(many.reads).toBe(ids.length + 1)
  })
})
