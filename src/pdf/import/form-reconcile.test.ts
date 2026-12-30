/**
 * An owned form saved with Auxx data and reopened (form authoring, "Saved data", Auxx data;
 * `FA-c`): as saved, the file's objects written back byte for byte by the next export; and as
 * another app changed it (a box moved, a value filled, a field deleted, one added).
 */
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFString } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { DEFAULT_FORM_WIDGET_STYLE } from '../commands/form-authoring'
import type { PdfDocument } from '../model/document'
import { createPdfDocument } from '../model/factory'
import { normalizedTabOrder, type PdfFormFieldRecord } from '../model/owned-form'
import { reopen, saveWithAuxx } from './auxx-test-fixtures'
import {
  addedFormFieldsMessage,
  changedFormFieldsMessage,
  deletedFormFieldsMessage,
  reconcileOwnedForm,
} from './form-reconcile'

const N = PDFName.of
const W_MM = (300 * 25.4) / 72
const H_MM = (400 * 25.4) / 72

async function blankPdf(): Promise<Uint8Array> {
  const pdf = await PDFDocument.create({ updateMetadata: false })
  pdf.addPage([300, 400]).drawRectangle({ x: 50, y: 50, width: 100, height: 100 })
  pdf.addPage([300, 400]).drawCircle({ x: 150, y: 150, size: 40 })
  return pdf.save()
}

const style = { ...DEFAULT_FORM_WIDGET_STYLE }

function formDocument(): PdfDocument {
  const document = createPdfDocument({
    assetId: 'a'.repeat(64),
    fileName: 'Form.pdf',
    byteLength: 1,
    pageCount: 2,
    pages: [0, 1].map((sourceIndex) => ({
      sourceIndex,
      widthMm: W_MM,
      heightMm: H_MM,
      rotation: 0 as const,
    })),
    documentId: 'form-doc',
  })
  document.pages[0].id = 'p0'
  document.pages[1].id = 'p1'
  const fields: PdfFormFieldRecord[] = [
    {
      id: 'f-name',
      name: 'client.name',
      kind: 'text',
      text: { align: 'left' },
      format: { kind: 'date', pattern: 'mm/dd/yyyy' },
      widgets: [
        {
          id: 'w-name',
          pageId: 'p0',
          box: { minX: 10, minY: 100, maxX: 60, maxY: 106 },
          rotation: 0,
          style,
        },
      ],
    },
    {
      id: 'f-agree',
      name: 'agree',
      kind: 'checkbox',
      widgets: [
        {
          id: 'w-agree',
          pageId: 'p0',
          box: { minX: 10, minY: 90, maxX: 14, maxY: 94 },
          rotation: 0,
          style,
          onValue: 'Yes',
        },
      ],
    },
    {
      id: 'f-size',
      name: 'size',
      kind: 'radio',
      widgets: [
        {
          id: 'w-small',
          pageId: 'p0',
          box: { minX: 10, minY: 80, maxX: 14, maxY: 84 },
          rotation: 0,
          style,
          onValue: 'small',
        },
        {
          id: 'w-large',
          pageId: 'p1',
          box: { minX: 10, minY: 80, maxX: 14, maxY: 84 },
          rotation: 0,
          style,
          onValue: 'large',
        },
      ],
    },
    {
      id: 'f-total',
      name: 'total',
      kind: 'text',
      text: { align: 'right' },
      calculate: '1 + 1',
      widgets: [
        {
          id: 'w-total',
          pageId: 'p1',
          box: { minX: 10, minY: 60, maxX: 60, maxY: 66 },
          rotation: 0,
          style,
        },
      ],
    },
  ]
  const form = { fields, tabOrder: {} }
  form.tabOrder = normalizedTabOrder(form)
  document.records.form = form
  document.records.formValues = { 'client.name': 'Ada', agree: true, size: { radio: 'large' } }
  return document
}

/** The widget dictionary with `/AuxxId` `id` in `pdf`. */
function widgetOf(pdf: PDFDocument, id: string): { ref: PDFRef; dict: PDFDict; page: number } {
  for (const [page, p] of pdf.getPages().entries())
    for (const entry of p.node.Annots()?.asArray() ?? []) {
      const dict = pdf.context.lookup(entry)
      const value = dict instanceof PDFDict ? dict.lookup(N('AuxxId')) : undefined
      if (
        (value instanceof PDFString || value instanceof PDFHexString) &&
        value.decodeText() === id
      )
        return { ref: entry as PDFRef, dict: dict as PDFDict, page }
    }
  throw new Error(`No widget ${id}`)
}

async function changed(bytes: Uint8Array, change: (pdf: PDFDocument) => void) {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false })
  change(pdf)
  return pdf.save()
}

describe('owned form reopened with Auxx data (FA-c)', () => {
  it('restores the form as saved and writes it back byte for byte', async () => {
    const source = await blankPdf()
    const saved = await saveWithAuxx(formDocument(), source)
    const outcome = await reopen(saved)
    if (outcome.status !== 'restored') throw new Error(outcome.status)
    expect(outcome.notices).toEqual([])
    const form = outcome.document.records.form
    expect(form?.adoptedFrom).toBe('f'.repeat(64))
    expect(form?.fields.map((f) => [f.name, f.fileRef?.unchanged])).toEqual([
      ['client.name', true],
      ['agree', true],
      ['size', true],
      ['total', true],
    ])
    // What only Auxx knows stays.
    expect(form?.fields[0].format).toEqual({ kind: 'date', pattern: 'mm/dd/yyyy' })
    expect(form?.fields[3].calculate).toBe('1 + 1')
    expect(outcome.document.records.formValues).toEqual({
      'client.name': 'Ada',
      agree: true,
      size: { radio: 'large' },
    })

    // Saved again from the reopened file: every widget is the file's object, unchanged.
    const again = await saveWithAuxx(outcome.document, saved)
    const before = await PDFDocument.load(saved)
    const after = await PDFDocument.load(again)
    for (const id of ['w-name', 'w-agree', 'w-small', 'w-large', 'w-total']) {
      const was = widgetOf(before, id)
      const is = widgetOf(after, id)
      expect(is.dict.toString()).toBe(was.dict.toString())
      expect(is.page).toBe(was.page)
    }
  })

  it('takes moves, values, deletions and new fields from the file', async () => {
    const source = await blankPdf()
    const saved = await saveWithAuxx(formDocument(), source)
    const edited = await changed(saved, (pdf) => {
      // The name box moved 10 pt right, its value filled in.
      const name = widgetOf(pdf, 'w-name')
      const rect = name.dict.lookup(N('Rect'), PDFArray).asArray().map(Number)
      name.dict.set(N('Rect'), pdf.context.obj([rect[0] + 10, rect[1], rect[2] + 10, rect[3]]))
      const field = pdf.context.lookup(name.dict.get(N('Parent')) as PDFRef, PDFDict)
      field.set(N('V'), PDFHexString.fromText('Grace'))
      // The total field deleted (off its page and out of the tree).
      const total = widgetOf(pdf, 'w-total')
      const page = pdf.getPage(total.page)
      const annots = page.node.Annots() as PDFArray
      page.node.set(
        N('Annots'),
        pdf.context.obj(annots.asArray().filter((entry) => entry !== total.ref)),
      )
      const form = pdf.catalog.lookup(N('AcroForm'), PDFDict)
      const parent = total.dict.get(N('Parent')) as PDFRef
      const fields = form.lookup(N('Fields'), PDFArray)
      form.set(N('Fields'), pdf.context.obj(fields.asArray().filter((entry) => entry !== parent)))
      // A field added in another app.
      const lib = pdf.getForm()
      const extra = lib.createTextField('remarks')
      extra.setText('Late')
      extra.addToPage(pdf.getPage(1), { x: 20, y: 300, width: 100, height: 20 })
    })
    const outcome = await reopen(edited)
    if (outcome.status !== 'restored') throw new Error(outcome.status)
    expect(outcome.notices).toEqual([
      changedFormFieldsMessage(1),
      deletedFormFieldsMessage(1),
      addedFormFieldsMessage(1),
    ])
    const form = outcome.document.records.form
    const byName = new Map(form?.fields.map((f) => [f.name, f]))
    expect([...byName.keys()]).toEqual(['client.name', 'agree', 'size', 'remarks'])
    const name = byName.get('client.name')
    expect(name?.fileRef?.unchanged).toBe(false)
    expect(name?.widgets[0].box.minX).toBeCloseTo(10 + (10 * 25.4) / 72, 3)
    expect(name?.format).toEqual({ kind: 'date', pattern: 'mm/dd/yyyy' })
    expect(byName.get('agree')?.fileRef?.unchanged).toBe(true)
    expect(byName.get('remarks')?.widgets[0].pageId).toBe('p1')
    expect(outcome.document.records.formValues).toEqual({
      'client.name': 'Grace',
      agree: true,
      size: { radio: 'large' },
      remarks: 'Late',
    })
    expect(form?.tabOrder.p1).toEqual(['w-large', form?.fields[3].widgets[0].id])
  })

  it('keeps the saved form, unbound from the file, when the file’s fields cannot be read', () => {
    const document = formDocument()
    const form = document.records.form
    if (!form) throw new Error('no form')
    form.fields[0].fileRef = { objectNumber: 9, generation: 0, unchanged: true }
    form.fields[0].widgets[0].fileRef = { objectNumber: 9, generation: 0 }
    const result = reconcileOwnedForm({ document, file: null, newId: () => 'x' })
    expect(result.form.fields[0].fileRef).toBeUndefined()
    expect(result.form.fields[0].widgets[0].fileRef).toBeUndefined()
    expect(result.values).toEqual(document.records.formValues)
  })
})
