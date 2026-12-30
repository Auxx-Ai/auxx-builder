/**
 * The Auxx data round trip (`FILE-1` gate): a document with every record kind exported with
 * annotations and Include Auxx data, then read back as an open reads it, gives the same document
 * (ids, timestamps, the source and the import's bookkeeping aside). Also: the annotations carry
 * `/AuxxId` and `/NM`, the markup files come back, an export without Auxx data (or flattened, or
 * None) carries none, and a second save of the reopened document writes the untouched annotations
 * back as they were.
 */
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRef } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { readPdfAnnotations } from '../../integrations/pdf/annotations'
import type { PdfDocument } from '../model/document'
import { serializePdfDocument } from '../model/serialization'
import { AUXX_DATA_KEY, annotationDigestText, hasAuxxDataMarker } from './auxx-data-format'
import { parseAuxxPayload } from './auxx-data'
import {
  auxxFixtureDocument,
  auxxSourcePdf,
  PNG_ASSET,
  reopen,
  reopenedSource,
  saveWithAuxx,
  TEST_PNG,
} from './auxx-test-fixtures'

/** A document as compared: no source, revisions, import dates or import bookkeeping. */
function comparable(document: PdfDocument): unknown {
  const json = JSON.parse(serializePdfDocument(document)) as Record<string, any>
  delete json.source
  delete json.revisionId
  delete json.parentRevisionId
  delete json.importedAt
  delete json.linksImportedAt
  delete json.modifiedAt
  for (const page of [...json.pages, ...(json.pageVersions ?? [])]) delete page.sourceIndex
  for (const markup of json.records.markups) delete markup.imported
  json.records.markups.sort((a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id))
  return json
}

async function annotationDicts(bytes: Uint8Array, pageIndex = 0): Promise<PDFDict[]> {
  const pdf = await PDFDocument.load(bytes)
  const annots = pdf.getPage(pageIndex).node.lookup(PDFName.of('Annots'))
  if (!(annots instanceof PDFArray)) return []
  return annots
    .asArray()
    .map((entry) => (entry instanceof PDFRef ? pdf.context.lookup(entry) : entry))
    .filter((dict): dict is PDFDict => dict instanceof PDFDict)
}

describe('Auxx data: write and read (FILE-1)', () => {
  it('reopens a document with every record kind as it was saved', async () => {
    const source = await auxxSourcePdf()
    const document = auxxFixtureDocument()
    const bytes = await saveWithAuxx(document, source)
    expect(hasAuxxDataMarker(bytes)).toBe(true)
    const outcome = await reopen(bytes)
    if (outcome.status !== 'restored') throw new Error(JSON.stringify(outcome))
    expect(outcome.notices).toEqual([])
    expect(outcome.summary).toMatchObject({ changed: 0, deleted: 0, unmatchedPages: 0 })
    expect(outcome.summary.import.markups).toBe(0)
    expect(comparable(outcome.document)).toEqual(comparable(document))
    // The identity is kept (D3.6), and the file's pages are the document's.
    expect(outcome.document.documentId).toBe('doc-auxx')
    expect(outcome.document.pages.map((p) => p.sourceIndex)).toEqual([0, 1])
    // The earlier version's page travels as a PDF appended after the file's pages.
    expect(outcome.document.pageVersions?.map((p) => p.sourceIndex)).toEqual([2])
    expect(outcome.pageVersions?.count).toBe(1)
    expect(outcome.document.source.pageCount).toBe(3)
    // D4: every written markup is an untouched import of the saved file (a count, written as
    // several annotations, is written again whole).
    const imported = outcome.document.records.markups.filter((m) => m.imported)
    expect(imported.map((m) => m.id).sort()).toEqual(
      document.records.markups
        .filter((m) => m.kind !== 'zone' && m.pageId !== 'page-v')
        .map((m) => m.id)
        .sort(),
    )
    for (const markup of imported)
      expect(markup.imported?.editedSinceImport).toBe(markup.kind === 'measure-count')
    // The markup files come back.
    const png = outcome.assets.find((asset) => asset.assetId === PNG_ASSET)
    expect(png?.bytes).toEqual(TEST_PNG)
    expect(png?.mime).toBe('image/png')
  })

  it('marks each annotation with /AuxxId and /NM', async () => {
    const source = await auxxSourcePdf()
    const bytes = await saveWithAuxx(auxxFixtureDocument(), source)
    const raw = await readPdfAnnotations(bytes)
    const ours = raw.pages[0].annotations.filter(
      (a) => a.replyType !== 'R' && a.subtype !== 'Popup',
    )
    expect(ours.every((a) => a.auxxId && a.nm)).toBe(true)
    // The count's three points share its id.
    expect(ours.filter((a) => a.auxxId === 'm-count')).toHaveLength(3)
    expect(ours.find((a) => a.auxxId === 'm-line')?.nm).toBe('m-line')
  })

  it('writes no Auxx data without the option, flattened or without markups', async () => {
    // From a file that had it: it is left out.
    const saved = await reopenedSource(
      await saveWithAuxx(auxxFixtureDocument(), await auxxSourcePdf()),
    )
    for (const options of [
      { includeAuxxData: false },
      { mode: 'flattened' as const },
      { mode: 'none' as const },
    ]) {
      const bytes = await saveWithAuxx(saved.document, saved.bytes, {
        ...options,
        assetBytes: saved.assetBytes,
      })
      const pdf = await PDFDocument.load(bytes)
      expect(pdf.catalog.has(PDFName.of(AUXX_DATA_KEY))).toBe(false)
      expect((await readPdfAnnotations(bytes)).auxxData).toBeUndefined()
    }
  })

  it('saves the reopened document again with its untouched annotations unchanged', async () => {
    const source = await auxxSourcePdf()
    const first = await saveWithAuxx(auxxFixtureDocument(), source)
    // The reopened source is the saved file with the earlier version's page appended.
    const reopened = await reopenedSource(first)
    const second = await saveWithAuxx(reopened.document, reopened.bytes, {
      assetBytes: reopened.assetBytes,
    })
    const again = await reopen(second, 's')
    if (again.status !== 'restored') throw new Error('not restored')
    expect(again.notices).toEqual([])
    expect(comparable(again.document)).toEqual(comparable(auxxFixtureDocument()))
    // The line went back as the same dictionary (its digest text is unchanged).
    const before = (await readPdfAnnotations(first)).pages[0].annotations.find(
      (a) => a.auxxId === 'm-line',
    )!
    const after = (await readPdfAnnotations(second)).pages[0].annotations.find(
      (a) => a.auxxId === 'm-line',
    )!
    expect(annotationDigestText([after.serialized])).toBe(annotationDigestText([before.serialized]))
    expect((await annotationDicts(second)).length).toBe((await annotationDicts(first)).length)
  })

  it('carries the form values with the records (pdf-forms.md, "Saved data")', async () => {
    const source = await auxxSourcePdf()
    const document = auxxFixtureDocument()
    document.records.formValues = {
      'applicant.name': 'Ann Lee',
      'applicant.notes': '',
      agree: true,
      trades: ['electrical', 'plumbing'],
      kind: { radio: 'new' },
      // A field the source does not have is kept (and ignored).
      'gone.field': 'kept',
    }
    const bytes = await saveWithAuxx(document, source)
    const outcome = await reopen(bytes)
    if (outcome.status !== 'restored') throw new Error(JSON.stringify(outcome))
    expect(outcome.document.records.formValues).toEqual(document.records.formValues)
    expect(comparable(outcome.document)).toEqual(comparable(document))
    // Without values the key stays absent.
    const plain = await reopen(await saveWithAuxx(auxxFixtureDocument(), source))
    if (plain.status !== 'restored') throw new Error('not restored')
    expect(plain.document.records).not.toHaveProperty('formValues')
  })

  it('keeps text beyond ASCII (UTF-8), and reads the one byte per character of earlier saves', async () => {
    const source = await auxxSourcePdf()
    const document = { ...auxxFixtureDocument(), name: 'Slab 18 ft² — 東京 ✓' }
    const outcome = await reopen(await saveWithAuxx(document, source))
    if (outcome.status !== 'restored') throw new Error(JSON.stringify(outcome))
    expect(outcome.notices).toEqual([])
    expect(outcome.document.name).toBe(document.name)
    // 0.1.29 handed pdf-lib the payload as a string: `²` went in as the byte 0xB2, `–` (U+2013)
    // as the control byte 0x13.
    const pdf = await PDFDocument.load(source)
    const text = JSON.stringify({ auxxDataVersion: 1, valueText: 'Area: 18 ft² L50–55 12×24' })
    pdf.catalog.set(PDFName.of(AUXX_DATA_KEY), pdf.context.register(pdf.context.flateStream(text)))
    expect((await readPdfAnnotations(await pdf.save())).auxxData?.text).toBe(text)
  })

  it('reads the payload version: newer and unreadable data fall back', () => {
    expect(parseAuxxPayload('{')).toEqual({ status: 'invalid' })
    expect(parseAuxxPayload(JSON.stringify({ auxxDataVersion: 2 }))).toEqual({ status: 'newer' })
    expect(
      parseAuxxPayload(
        JSON.stringify({
          auxxDataVersion: 1,
          document: { pdfSchemaVersion: 999 },
          annotations: {},
          pages: [],
        }),
      ),
    ).toEqual({ status: 'newer' })
  })
})
