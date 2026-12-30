import { PDFArray, PDFDict, PDFDocument, PDFName, type PDFRef } from 'pdf-lib'
import { describe, expect, it, vi } from 'vitest'
import { sha256Hex } from '../../persistence/asset-store'
import type { PdfDocument } from '../model/document'
import { formatAnnotationRef } from '../model/imported'
import type { PdfMarkup } from '../model/markup'
import {
  OWNED_FORM_COPIES_KEPT,
  clearOwnedFormCopies,
  drawingCopyBytes,
  importedAnnotationRefs,
  pdfDrawingAssetId,
  pdfDrawingKey,
  storeDrawingCopy,
  writeDrawingCopy,
} from './drawing-copy'

const key = (ref: PDFRef) => formatAnnotationRef(ref.objectNumber, ref.generationNumber)

/**
 * Two pages: page 1 holds a square with a popup and a reply (and a reply to the reply), a group
 * member (`/RT /Group`) of the square and an unrelated line; page 2 a circle. Returns the refs.
 */
async function annotatedFile() {
  const pdf = await PDFDocument.create()
  const first = pdf.addPage([600, 400])
  const second = pdf.addPage([600, 400])
  const { context } = pdf
  const annot = (subtype: string, extra: Record<string, unknown> = {}) =>
    context.register(
      context.obj({ Type: 'Annot', Subtype: subtype, Rect: [10, 10, 50, 50], ...extra }),
    )
  const square = annot('Square')
  const popup = annot('Popup', { Parent: square })
  context.lookup(square, PDFDict).set(PDFName.of('Popup'), popup)
  const reply = annot('Text', { IRT: square })
  const replyToReply = annot('Text', { IRT: reply, RT: 'R' })
  const member = annot('Circle', { IRT: square, RT: 'Group' })
  const line = annot('Line')
  const circle = annot('Circle')
  first.node.set(
    PDFName.of('Annots'),
    context.obj([square, popup, reply, replyToReply, member, line]),
  )
  second.node.set(PDFName.of('Annots'), context.obj([circle]))
  return {
    bytes: await pdf.save(),
    refs: { square, popup, reply, replyToReply, member, line, circle },
  }
}

async function annotsOf(bytes: Uint8Array): Promise<string[][]> {
  const pdf = await PDFDocument.load(bytes)
  return pdf.getPages().map((page) => {
    const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray)
    return annots ? annots.asArray().map((ref) => key(ref as PDFRef)) : []
  })
}

const importedMarkup = (annotationRef: string) =>
  ({
    imported: { annotationRef, nm: null, extra: '<<>>', editedSinceImport: false },
  }) as unknown as PdfMarkup

describe('the derived drawing copy (P4-d)', () => {
  it('leaves out the imported annotations with their popups and replies, nothing else', async () => {
    const { bytes, refs } = await annotatedFile()
    const copy = await writeDrawingCopy(bytes, [key(refs.square), key(refs.circle)])
    expect(copy).not.toBeNull()
    expect(await annotsOf(copy!)).toEqual([[key(refs.member), key(refs.line)], []])
    // The source itself is unchanged.
    expect((await annotsOf(bytes))[0]).toHaveLength(6)
    expect((await PDFDocument.load(copy!)).getPageCount()).toBe(2)
  })

  it('is null when no imported annotation is on a page', async () => {
    const { bytes } = await annotatedFile()
    expect(await writeDrawingCopy(bytes, [])).toBeNull()
    expect(await writeDrawingCopy(bytes, ['999 0 R', 'not a ref'])).toBeNull()
  })

  it('writes the same bytes for the same import (a rebuilt copy keeps its asset id)', async () => {
    const { bytes, refs } = await annotatedFile()
    const a = await writeDrawingCopy(bytes, [key(refs.line)])
    const b = await writeDrawingCopy(bytes, [key(refs.line)])
    expect(await sha256Hex(a!)).toBe(await sha256Hex(b!))
  })

  it('keeps an indirect /Annots array shared by two pages intact for the other page', async () => {
    const pdf = await PDFDocument.create()
    const pages = [pdf.addPage([200, 200]), pdf.addPage([200, 200])]
    const { context } = pdf
    const a = context.register(
      context.obj({ Type: 'Annot', Subtype: 'Square', Rect: [0, 0, 1, 1] }),
    )
    const b = context.register(context.obj({ Type: 'Annot', Subtype: 'Line', Rect: [0, 0, 1, 1] }))
    const shared = context.register(context.obj([a, b]))
    for (const page of pages) page.node.set(PDFName.of('Annots'), shared)
    const copy = await writeDrawingCopy(await pdf.save(), [key(a)])
    // Both pages listed it, so it leaves both; `b` stays on both.
    expect(await annotsOf(copy!)).toEqual([[key(b)], [key(b)]])
  })

  it('stores the copy and names it by the id the keeper gives', async () => {
    const { bytes, refs } = await annotatedFile()
    const markups = [importedMarkup(key(refs.square)), importedMarkup(key(refs.square))]
    expect(importedAnnotationRefs(markups)).toEqual([key(refs.square)])
    const keep = vi.fn(async (copy: Uint8Array) => ({ id: await sha256Hex(copy) }))
    const id = await storeDrawingCopy({ bytes, markups, keep })
    expect(id).toMatch(/^[0-9a-f]{64}$/)
    expect(keep).toHaveBeenCalledOnce()
    expect(await storeDrawingCopy({ bytes, markups: [], keep })).toBeNull()
  })

  it('draws from the copy, rebuilds a missing one under the same id, else the source', async () => {
    const { bytes, refs } = await annotatedFile()
    const markups = [importedMarkup(key(refs.square))]
    const copy = (await writeDrawingCopy(bytes, [key(refs.square)]))!
    const sourceId = await sha256Hex(bytes)
    const drawingId = await sha256Hex(copy)
    const document = (drawingAssetId?: string) =>
      ({
        source: { assetId: sourceId, drawingAssetId },
        records: { markups },
      }) as unknown as Pick<PdfDocument, 'source' | 'records'>
    expect(pdfDrawingAssetId(document(drawingId).source)).toBe(drawingId)
    expect(pdfDrawingAssetId(document().source)).toBe(sourceId)

    const store = new Map<string, Uint8Array>([[sourceId, bytes]])
    const bytesOf = async (id: string) => store.get(id) ?? null
    const keep = vi.fn(async (b: Uint8Array) => void store.set(await sha256Hex(b), b))

    // No copy: the source.
    expect(await drawingCopyBytes({ document: document(), bytesOf, keep })).toBe(bytes)
    // Copy missing (an `.auxx` restore): rebuilt and kept under the same id.
    const rebuilt = await drawingCopyBytes({ document: document(drawingId), bytesOf, keep })
    expect(await sha256Hex(rebuilt!)).toBe(drawingId)
    expect(store.has(drawingId)).toBe(true)
    // Present: read as stored, not written again.
    keep.mockClear()
    expect(await drawingCopyBytes({ document: document(drawingId), bytesOf, keep })).toBe(
      store.get(drawingId),
    )
    expect(keep).not.toHaveBeenCalled()
    // Source missing as well: nothing to draw.
    store.clear()
    expect(await drawingCopyBytes({ document: document(drawingId), bytesOf })).toBeNull()
  })

  it('leaves out every widget for an owned form, and keys the reader by it (FA18)', async () => {
    const pdf = await PDFDocument.create()
    const page = pdf.addPage([600, 400])
    const form = pdf.getForm()
    const name = form.createTextField('name')
    name.addToPage(page, { x: 10, y: 10, width: 100, height: 20 })
    form.createCheckBox('agree').addToPage(page, { x: 10, y: 50, width: 12, height: 12 })
    const { context } = pdf
    const line = context.register(
      context.obj({ Type: 'Annot', Subtype: 'Line', Rect: [0, 0, 5, 5] }),
    )
    page.node.addAnnot(line)
    // A widget listed by value, not by reference.
    page.node.Annots()!.push(context.obj({ Type: 'Annot', Subtype: 'Widget', Rect: [0, 0, 5, 5] }))
    const bytes = await pdf.save()
    const without = (await writeDrawingCopy(bytes, [], { withoutWidgets: true }))!
    expect(await annotsOf(without)).toEqual([[key(line)]])
    // Nothing to leave out: null.
    const plain = await PDFDocument.create()
    plain.addPage()
    expect(await writeDrawingCopy(await plain.save(), [], { withoutWidgets: true })).toBeNull()

    const sourceId = await sha256Hex(bytes)
    const document = (owned: boolean) =>
      ({
        source: { assetId: sourceId },
        records: { markups: [], ...(owned ? { form: { fields: [], tabOrder: {} } } : {}) },
      }) as unknown as Pick<PdfDocument, 'source' | 'records'>
    expect(pdfDrawingKey(document(false))).toBe(sourceId)
    expect(pdfDrawingKey(document(true))).not.toBe(sourceId)
    const bytesOf = async (id: string) => (id === sourceId ? bytes : null)
    expect(await drawingCopyBytes({ document: document(false), bytesOf })).toBe(bytes)
    const drawn = (await drawingCopyBytes({ document: document(true), bytesOf }))!
    expect(await annotsOf(drawn)).toEqual([[key(line)]])
  })

  it('keeps the owned-form copy per file for the page, a copy for each caller (ASW-4)', async () => {
    clearOwnedFormCopies()
    const pdf = await PDFDocument.create()
    const page = pdf.addPage([600, 400])
    pdf.getForm().createTextField('name').addToPage(page, { x: 10, y: 10, width: 100, height: 20 })
    const bytes = await pdf.save()
    const sourceId = await sha256Hex(bytes)
    const document = {
      source: { assetId: sourceId },
      records: { markups: [], form: { fields: [], tabOrder: {} } },
    } as unknown as Pick<PdfDocument, 'source' | 'records'>
    const bytesOf = async (id: string) => (id === sourceId ? bytes : null)
    const load = vi.spyOn(PDFDocument, 'load')
    try {
      const first = (await drawingCopyBytes({ document, bytesOf }))!
      expect(load).toHaveBeenCalledOnce()
      const second = (await drawingCopyBytes({ document, bytesOf }))!
      expect(load).toHaveBeenCalledOnce()
      expect(second).not.toBe(first)
      expect([...second]).toEqual([...first])
      expect(await annotsOf(second)).toEqual([[]])
      // Others files push it out past the kept number; it is written again.
      for (let i = 0; i < OWNED_FORM_COPIES_KEPT; i++) {
        const other = await PDFDocument.create()
        other.addPage([100 + i, 100])
        other.getForm().createTextField(`f${i}`).addToPage(other.getPage(0), { x: 1, y: 1 })
        const otherBytes = await other.save()
        const otherId = await sha256Hex(otherBytes)
        await drawingCopyBytes({
          document: { ...document, source: { assetId: otherId } } as typeof document,
          bytesOf: async () => otherBytes,
        })
      }
      load.mockClear()
      await drawingCopyBytes({ document, bytesOf })
      expect(load).toHaveBeenCalledOnce()
    } finally {
      load.mockRestore()
      clearOwnedFormCopies()
    }
  })
})
