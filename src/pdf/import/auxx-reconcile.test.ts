/**
 * Reading a saved file another app changed (`FILE-2` gate): annotations edited, deleted and added
 * with pdf-lib, the catalog key removed, data of a newer app, a page inserted and a page deleted.
 */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
} from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { readPdfAnnotations } from '../../integrations/pdf/annotations'
import { importPdfAnnotations } from '.'
import { AUXX_DATA_KEY, hasAuxxDataMarker } from './auxx-data-format'
import {
  AUXX_DATA_NEWER_MESSAGE,
  changedMarkupsMessage,
  deletedMarkupsMessage,
  unmatchedPagesMessage,
} from './auxx-data'
import { auxxFixtureDocument, auxxSourcePdf, reopen, saveWithAuxx } from './auxx-test-fixtures'
import { createPdfDocument } from '../model/factory'

const N = PDFName.of

async function saved(): Promise<Uint8Array> {
  return saveWithAuxx(auxxFixtureDocument(), await auxxSourcePdf())
}

/** The saved file changed by `change` and written again by pdf-lib (as another app saves it). */
async function changed(
  bytes: Uint8Array,
  change: (pdf: PDFDocument) => void | Promise<void>,
): Promise<Uint8Array> {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false })
  await change(pdf)
  return pdf.save()
}

const auxxId = (dict: PDFDict) => {
  const value = dict.lookup(N('AuxxId'))
  return value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : null
}

/** The page's annotation dictionary written for markup `id`. */
function annotationOf(pdf: PDFDocument, id: string, pageIndex = 0): { ref: PDFRef; dict: PDFDict } {
  const annots = pdf.getPage(pageIndex).node.lookup(N('Annots'), PDFArray)
  for (const entry of annots.asArray()) {
    const dict = pdf.context.lookup(entry as PDFRef, PDFDict)
    if (auxxId(dict) === id) return { ref: entry as PDFRef, dict }
  }
  throw new Error(`No annotation of ${id}`)
}

describe('Auxx data: a file changed in another app (FILE-2)', () => {
  it('reads an edited markup from the file and keeps what only Auxx knows of it', async () => {
    const bytes = await changed(await saved(), (pdf) => {
      const line = annotationOf(pdf, 'm-line').dict
      line.set(N('C'), pdf.context.obj([0, 0, 1]))
      line.set(N('M'), PDFString.of('D:20261014090000Z'))
      const area = annotationOf(pdf, 'm-area').dict
      const vertices = area.lookup(N('Vertices'), PDFArray)
      vertices.set(0, PDFNumber.of((vertices.lookup(0) as PDFNumber).asNumber() - 20))
    })
    const outcome = await reopen(bytes)
    if (outcome.status !== 'restored') throw new Error(outcome.status)
    expect(outcome.notices).toEqual([changedMarkupsMessage(2)])
    const byId = new Map(outcome.document.records.markups.map((m) => [m.id, m]))
    const line = byId.get('m-line')!
    expect(line.style.strokeColor).toBe('#0000ff')
    expect(line.groupId).toBe('g1')
    expect(line.imported?.editedSinceImport).toBe(false)
    const area = byId.get('m-area')!
    expect('typeId' in area && area.typeId).toBe('cond-slab')
    const original = auxxFixtureDocument().records.markups.find((m) => m.id === 'm-area')!
    expect(area.geometry).not.toEqual(original.geometry)
    // The rest came back as saved.
    expect(outcome.summary.restored).toBe(auxxFixtureDocument().records.markups.length - 4)
  })

  it('drops a markup deleted in another app and imports one added there', async () => {
    const bytes = await changed(await saved(), (pdf) => {
      const page = pdf.getPage(0)
      const { ref } = annotationOf(pdf, 'm-polygon')
      const annots = page.node.lookup(N('Annots'), PDFArray)
      page.node.set(N('Annots'), pdf.context.obj(annots.asArray().filter((entry) => entry !== ref)))
      const added = pdf.context.register(
        pdf.context.obj({
          Type: 'Annot',
          Subtype: 'Square',
          Rect: [300, 300, 350, 350],
          NM: PDFString.of('bluebeam-1'),
          C: [1, 0, 0],
        }),
      )
      page.node.addAnnot(added)
    })
    const outcome = await reopen(bytes)
    if (outcome.status !== 'restored') throw new Error(outcome.status)
    expect(outcome.notices).toEqual([deletedMarkupsMessage(1)])
    const ids = outcome.document.records.markups.map((m) => m.id)
    expect(ids).not.toContain('m-polygon')
    expect(outcome.summary.import.markups).toBe(1)
    const added = outcome.document.records.markups.find((m) => m.imported?.nm === 'bluebeam-1')
    expect(added?.kind).toBe('rectangle')
  })

  it('opens through the PDF-4 import with the markup ids when the catalog key is gone', async () => {
    const bytes = await changed(await saved(), (pdf) => {
      pdf.catalog.delete(N(AUXX_DATA_KEY))
    })
    const outcome = await reopen(bytes)
    expect(outcome.status).toBe('none')
    const raw = await readPdfAnnotations(bytes)
    const document = createPdfDocument({
      assetId: 'f'.repeat(64),
      fileName: 'A-101.pdf',
      byteLength: bytes.length,
      pageCount: raw.pageCount,
      pages: raw.pages.map((page) => ({
        sourceIndex: page.pageIndex,
        widthMm: page.widthMm,
        heightMm: page.heightMm,
        rotation: page.rotation,
      })),
    })
    const imported = await importPdfAnnotations(document, bytes, raw)
    const ids = imported.document.records.markups.map((m) => m.id)
    expect(ids).toEqual(expect.arrayContaining(['m-line', 'm-rectangle', 'm-area', 'm-count']))
  })

  it('opens data of a newer app through the PDF-4 import, with the notice', async () => {
    const bytes = await changed(await saved(), (pdf) => {
      const stream = pdf.catalog.lookup(N(AUXX_DATA_KEY))!
      const ref = pdf.catalog.get(N(AUXX_DATA_KEY)) as PDFRef
      const dict = (stream as unknown as { dict: PDFDict }).dict
      const newer = pdf.context.flateStream(JSON.stringify({ auxxDataVersion: 2 }), {
        Type: 'AuxxData',
        AuxxAssets: dict.lookup(N('AuxxAssets')) as PDFDict,
      })
      pdf.context.assign(ref, newer)
    })
    expect(hasAuxxDataMarker(bytes)).toBe(true)
    expect(await reopen(bytes)).toEqual({ status: 'fallback', notices: [AUXX_DATA_NEWER_MESSAGE] })
  })

  it('matches pages by their markups when a page was inserted before them', async () => {
    const bytes = await changed(await saved(), (pdf) => {
      pdf.insertPage(0, [400, 400])
    })
    const outcome = await reopen(bytes)
    if (outcome.status !== 'restored') throw new Error(outcome.status)
    expect(outcome.notices).toEqual([])
    const pages = outcome.document.pages
    expect(pages.map((p) => p.sourceIndex)).toEqual([0, 1, 2])
    expect(pages[1].id).toBe('page-a')
    expect(pages[2].id).toBe('page-c')
    expect(pages[0].id).not.toMatch(/^page-/)
    expect(outcome.summary.deleted).toBe(0)
  })

  it('does not restore a page deleted in another app, nor its records', async () => {
    const bytes = await changed(await saved(), (pdf) => {
      pdf.removePage(1)
    })
    const outcome = await reopen(bytes)
    if (outcome.status !== 'restored') throw new Error(outcome.status)
    expect(outcome.notices).toEqual([unmatchedPagesMessage(1)])
    expect(outcome.document.pages.map((p) => p.id)).toEqual(['page-a'])
    const ids = outcome.document.records.markups.map((m) => m.id)
    expect(ids).not.toContain('m-on-c')
    // Its earlier version went with it.
    expect(outcome.document.pageVersions).toBeUndefined()
    expect(ids).not.toContain('m-on-v')
  })
})
