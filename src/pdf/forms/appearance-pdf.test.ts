import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFString,
} from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { readPdfFormFields } from '../../integrations/pdf/form-fields'
import { formWidgetAppearance } from './appearance'
import {
  formWidgetBs,
  formWidgetMk,
  standardFormFonts,
  writeFormAppearanceStream,
  writeFormWidgetAppearance,
} from './appearance-pdf'
import { testOwnedField, testOwnedWidget } from './form-test-fixtures'

const PT = 72 / 25.4

/** A one-page PDF with an AcroForm whose widget dictionaries the test fills in. */
async function formDocument() {
  const doc = await PDFDocument.create()
  const page = doc.addPage([612, 792])
  const fields = doc.context.obj([])
  doc.catalog.set(PDFName.of('AcroForm'), doc.context.obj({ Fields: fields }))
  const add = (dict: PDFDict) => {
    const ref = doc.context.register(dict)
    fields.push(ref)
    page.node.addAnnot(ref)
    return ref
  }
  return { doc, page, add }
}

const streamText = (doc: PDFDocument, ref: PDFRef) => {
  const stream = doc.context.lookup(ref) as PDFRawStream
  return {
    dict: stream.dict,
    content: new TextDecoder().decode(decodePDFRawStream(stream).decode()),
  }
}

const numbers = (value: unknown) =>
  (value as PDFArray).asArray().map((n) => Math.round((n as PDFNumber).asNumber() * 1000) / 1000)

describe('writeFormAppearanceStream', () => {
  it('writes a form XObject with the box, the turn and the fonts, and reopens', async () => {
    const { doc, add } = await formDocument()
    const widget = testOwnedWidget('w', 'p1', [20, 30, 70, 38], { rotation: 90 })
    const field = testOwnedField('f', 'name', 'text', [widget])
    const list = formWidgetAppearance(field, widget, 'Ada')
    const ref = await writeFormAppearanceStream(doc, list, 90, standardFormFonts(doc), {
      marked: true,
    })
    const ap = doc.context.obj({ N: ref })
    add(
      doc.context.obj({
        Type: 'Annot',
        Subtype: 'Widget',
        FT: 'Tx',
        T: PDFString.of('name'),
        V: PDFString.of('Ada'),
        Rect: [20 * PT, 30 * PT, 70 * PT, 38 * PT],
        AP: ap,
        MK: formWidgetMk(doc, field, widget),
        BS: formWidgetBs(doc, widget),
        DA: PDFString.of('/Helv 0 Tf 0 g'),
      }),
    )
    const bytes = await doc.save()
    const reopened = await PDFDocument.load(bytes)
    const annots = reopened.getPage(0).node.Annots()!
    const dict = annots.lookup(0, PDFDict)
    const normal = dict.lookup(PDFName.of('AP'), PDFDict).get(PDFName.of('N')) as PDFRef
    const { dict: form, content } = streamText(reopened, normal)
    expect(form.get(PDFName.of('Subtype'))).toBe(PDFName.of('Form'))
    expect(numbers(form.lookup(PDFName.of('BBox')))).toEqual([
      0,
      0,
      Math.round(list.width * 1000) / 1000,
      Math.round(list.height * 1000) / 1000,
    ])
    expect(numbers(form.lookup(PDFName.of('Matrix')))).toEqual([
      0,
      1,
      -1,
      0,
      Math.round(list.height * 1000) / 1000,
      0,
    ])
    const fonts = form.lookup(PDFName.of('Resources'), PDFDict).lookup(PDFName.of('Font'), PDFDict)
    expect(fonts.keys().map((key) => key.decodeText())).toEqual(['Helv'])
    expect(content.startsWith('/Tx BMC')).toBe(true)
    expect(content).toMatch(/\/Helv [\d.]+ Tf/)
    expect(content).toContain('<416461> Tj')
    // The B2 reader reads the written widget's style back.
    const read = await readPdfFormFields(bytes)
    expect(read.fields[0].widgets[0]).toMatchObject({
      rotation: 90,
      borderColor: '#000000',
      borderWidthPt: 1,
      borderStyle: 'solid',
    })
  })

  it('draws text a standard face cannot encode with Inter when given, else with ?', async () => {
    const { doc } = await formDocument()
    const widget = testOwnedWidget('w', 'p1')
    const list = formWidgetAppearance(testOwnedField('f', 'a', 'text', [widget]), widget, 'Ω1')
    const plain = streamText(
      doc,
      await writeFormAppearanceStream(doc, list, 0, standardFormFonts(doc)),
    )
    expect(plain.content).toContain('<3F31> Tj')
    const inter = await doc.embedFont('Courier')
    // A stand-in "Inter" that encodes nothing more: the standard face's `?` still applies.
    const withInter = streamText(
      doc,
      await writeFormAppearanceStream(
        doc,
        list,
        0,
        standardFormFonts(doc, async () => inter),
      ),
    )
    expect(withInter.content).toContain('/Helv')
  })
})

describe('writeFormWidgetAppearance', () => {
  it('writes on and off states for a checkbox, named by its on value', async () => {
    const { doc } = await formDocument()
    const widget = testOwnedWidget('w', 'p1', [0, 0, 5, 5], {
      onValue: 'Agreed',
      style: { ...testOwnedWidget('x', 'p').style, checkStyle: 'cross' },
    })
    const field = testOwnedField('f', 'agree', 'checkbox', [widget])
    const written = await writeFormWidgetAppearance(doc, field, widget, true, {
      fonts: standardFormFonts(doc),
    })
    expect(written).toMatchObject({ onState: 'Agreed', state: 'Agreed' })
    const normal = written.ap.lookup(PDFName.of('N'), PDFDict)
    expect(
      normal
        .keys()
        .map((key) => key.decodeText())
        .sort(),
    ).toEqual(['Agreed', 'Off'])
    const on = streamText(doc, normal.get(PDFName.of('Agreed')) as PDFRef).content
    const off = streamText(doc, normal.get(PDFName.of('Off')) as PDFRef).content
    expect(on.split('\n').length).toBeGreaterThan(off.split('\n').length)
    const unticked = await writeFormWidgetAppearance(doc, field, widget, false, {
      fonts: standardFormFonts(doc),
    })
    expect(unticked.state).toBe('Off')
    const mk = formWidgetMk(doc, field, widget)
    expect((mk.lookup(PDFName.of('CA')) as PDFString).decodeText()).toBe('8')
  })

  it('writes one normal appearance for other kinds, with the formatted value', async () => {
    const { doc } = await formDocument()
    const widget = testOwnedWidget('w', 'p1')
    const field = testOwnedField('f', 'total', 'text', [widget])
    const written = await writeFormWidgetAppearance(doc, field, widget, '5', {
      fonts: standardFormFonts(doc),
      formatValue: (_field, text) => `$${text}.00`,
    })
    expect(written.onState).toBeUndefined()
    const { content } = streamText(doc, written.ap.get(PDFName.of('N')) as PDFRef)
    expect(content).toContain(`<${Buffer.from('$5.00').toString('hex').toUpperCase()}> Tj`)
  })

  it('writes /MK and /BS from the style', async () => {
    const { doc } = await formDocument()
    const widget = testOwnedWidget('w', 'p1', [0, 0, 20, 8], {
      rotation: 180,
      style: {
        ...testOwnedWidget('x', 'p').style,
        borderColor: '#ff0000',
        fillColor: '#00ff00',
        borderStyle: 'dashed',
        borderWidth: 2,
      },
    })
    const button = testOwnedField('f', 'go', 'button', [widget], {
      button: { label: 'Go', action: { kind: 'print' } },
    })
    const mk = formWidgetMk(doc, button, widget)
    expect((mk.lookup(PDFName.of('R')) as PDFNumber).asNumber()).toBe(180)
    expect(numbers(mk.lookup(PDFName.of('BC')))).toEqual([1, 0, 0])
    expect(numbers(mk.lookup(PDFName.of('BG')))).toEqual([0, 1, 0])
    expect((mk.lookup(PDFName.of('CA')) as PDFString).decodeText()).toBe('Go')
    const bs = formWidgetBs(doc, widget)
    expect((bs.lookup(PDFName.of('W')) as PDFNumber).asNumber()).toBe(2)
    expect(bs.lookup(PDFName.of('S'))).toBe(PDFName.of('D'))
  })
})
