import { PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { readPdfFormFields } from '../../integrations/pdf/form-fields'
import { writeFormWidgetAppearance, standardFormFonts } from '../forms/appearance-pdf'
import { testOwnedField, testOwnedWidget } from '../forms/form-test-fixtures'
import type { PdfFormButtonAction, PdfOwnedForm } from '../model/owned-form'
import { buttonAction, embedFormButtonImages, formImageKind, sigFlags } from './form-buttons'
import { documentFormExportHooks } from './owned-form-hooks'

/** A 1 × 1 red PNG. */
const PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
)

const button = (id: string, action: PdfFormButtonAction) =>
  testOwnedField(`f-${id}`, id, 'button', [testOwnedWidget(id, 'p1', [10, 10, 40, 20])], {
    button: { label: id, action },
  })

describe('button and signature export (pdf-form-authoring.md, FA28, FA29; FA-k)', () => {
  it('writes each action as a widget /A that the reader reads back', async () => {
    const doc = await PDFDocument.create()
    const pages = [doc.addPage([200, 200]), doc.addPage([200, 200])]
    const pageOf = (id: string) => (id === 'p1' ? pages[0] : id === 'p2' ? pages[1] : null)
    const form = doc.getForm()
    const actions: PdfFormButtonAction[] = [
      { kind: 'reset' },
      { kind: 'print' },
      { kind: 'uri', uri: 'https://example.com/' },
      { kind: 'goto', pageId: 'p2' },
    ]
    actions.forEach((action, i) => {
      const field = button(`b${i}`, action)
      const pdfButton = form.createButton(`b${i}`)
      pdfButton.addToPage(`b${i}`, pages[0], { x: 10, y: 10 + i * 30, width: 40, height: 20 })
      const written = buttonAction(field, field.widgets[0], {
        doc,
        pageOf,
        fieldRefOf: () => null,
      })
      expect(written).not.toBeNull()
      pdfButton.acroField.getWidgets()[0].dict.set(PDFName.of('A'), written!)
    })
    const gone = button('gone', { kind: 'goto', pageId: 'missing' })
    expect(buttonAction(gone, gone.widgets[0], { doc, pageOf, fieldRefOf: () => null })).toBeNull()

    const read = await readPdfFormFields(await doc.save())
    expect(read.fields.map((f) => [f.name, f.kind, f.widgets[0].action])).toEqual([
      ['b0', 'button', { kind: 'reset' }],
      ['b1', 'button', { kind: 'print' }],
      ['b2', 'button', { kind: 'uri', uri: 'https://example.com/' }],
      ['b3', 'button', { kind: 'goto', pageIndex: 1 }],
    ])
  })

  it('sets /SigFlags only with a signature field', () => {
    const form: PdfOwnedForm = { fields: [button('b', { kind: 'print' })], tabOrder: {} }
    expect(sigFlags(form)).toBe(0)
    form.fields.push(
      testOwnedField('s', 'sign', 'signature', [testOwnedWidget('s1', 'p1', [0, 0, 50, 20])]),
    )
    expect(sigFlags(form)).toBe(1)
  })

  it('embeds button images once and draws them in the appearance', async () => {
    expect(formImageKind(PNG)).toBe('png')
    expect(formImageKind(new Uint8Array([1, 2, 3, 4]))).toBeNull()
    const doc = await PDFDocument.create()
    doc.addPage()
    const field = button('pic', { kind: 'print' })
    field.button!.imageAssetId = 'a'.repeat(64)
    const owned: PdfOwnedForm = {
      fields: [field, button('plain', { kind: 'reset' })],
      tabOrder: {},
    }
    let reads = 0
    const images = await embedFormButtonImages(doc, owned, async (id) => {
      reads++
      return id === 'a'.repeat(64) ? PNG : null
    })
    expect(reads).toBe(1)
    expect(images('a'.repeat(64))).toMatchObject({ width: 1, height: 1 })
    const { ap } = await writeFormWidgetAppearance(doc, field, field.widgets[0], null, {
      fonts: standardFormFonts(doc),
      images,
    })
    const normal = doc.context.lookup(ap.get(PDFName.of('N')) as PDFRef) as PDFRawStream
    const resources = normal.dict.lookup(PDFName.of('Resources')) as PDFDict
    expect((resources.lookup(PDFName.of('XObject')) as PDFDict).has(PDFName.of('Im1'))).toBe(true)
    expect(new TextDecoder().decode(normal.contents)).toContain('/Im1 Do')
  })
})

describe('the document export hooks (integration)', () => {
  it('give the button action and signature flags of `FA-k`', () => {
    const hooks = documentFormExportHooks({
      pages: [],
      records: { formValues: {}, form: { fields: [], tabOrder: {} } },
    } as unknown as Parameters<typeof documentFormExportHooks>[0])
    expect(hooks.buttonAction).toBe(buttonAction)
    expect(hooks.sigFlags).toBe(sigFlags)
  })
})
