import {
  degrees,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  type PDFRef,
  PDFString,
} from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import {
  JobRegistry,
  type JobWorkerPort,
  type JobWorkerScope,
  browserJobRunner,
  serveJobs,
} from '../../jobs'
import type { JobRequest, JobResponse } from '../../jobs/protocol'
import { formFieldsJob } from './annotations-job'
import { readPdfFormFieldsInWorker } from './annotations-worker'
import { type PdfFormField, parseDa, readPdfFormFields } from './form-fields'

const MM = 25.4 / 72

/**
 * A synthetic AcroForm written with pdf-lib: two letter pages and a third turned 90°. Page 1 has
 * a text field, a multiline, a comb, a checkbox, a dropdown, a list box, a read-only and a
 * required field, a field with two widgets, a nested name, a push button and a signature; a radio
 * group spans pages 1 and 2; a field on page 2 has a JavaScript `/AA`; page 3 is rotated.
 */
async function formFixture(): Promise<Uint8Array> {
  const doc = await PDFDocument.create()
  const p1 = doc.addPage([612, 792])
  const p2 = doc.addPage([612, 792])
  const p3 = doc.addPage([612, 792])
  p3.setRotation(degrees(90))
  const form = doc.getForm()

  const name = form.createTextField('name')
  name.setText('Ada')
  name.addToPage(p1, { x: 72, y: 700, width: 200, height: 20 })
  // pdf-lib insets the box by the border; the reader is checked against these exact boxes.
  name.acroField.getWidgets()[0].setRectangle({ x: 72, y: 700, width: 200, height: 20 })

  const notes = form.createTextField('notes')
  notes.enableMultiline()
  notes.setText('line 1\nline 2')
  notes.addToPage(p1, { x: 72, y: 600, width: 200, height: 60 })

  const zip = form.createTextField('zip')
  zip.setMaxLength(5)
  zip.enableCombing()
  zip.addToPage(p1, { x: 72, y: 560, width: 100, height: 20 })

  const agree = form.createCheckBox('agree')
  agree.addToPage(p1, { x: 300, y: 700, width: 12, height: 12 })
  agree.check()

  const color = form.createDropdown('color')
  color.addOptions(['Red', 'Green', 'Blue'])
  color.enableEditing()
  color.select('Green')
  color.addToPage(p1, { x: 300, y: 650, width: 100, height: 20 })

  const sizes = form.createOptionList('sizes')
  sizes.addOptions(['S', 'M', 'L'])
  sizes.enableMultiselect()
  sizes.select(['S', 'L'])
  sizes.addToPage(p1, { x: 300, y: 560, width: 100, height: 60 })

  const permit = form.createTextField('permit')
  permit.setText('P-1')
  permit.enableReadOnly()
  permit.addToPage(p1, { x: 72, y: 520, width: 100, height: 20 })

  const email = form.createTextField('email')
  email.enableRequired()
  email.addToPage(p1, { x: 72, y: 480, width: 100, height: 20 })

  const project = form.createTextField('project')
  project.setText('Tower')
  project.addToPage(p1, { x: 72, y: 440, width: 100, height: 20 })
  project.addToPage(p2, { x: 72, y: 440, width: 100, height: 20 })

  const nested = form.createTextField('a.b.c')
  nested.setText('deep')
  nested.addToPage(p1, { x: 72, y: 400, width: 100, height: 20 })

  const button = form.createButton('submit')
  button.addToPage('Submit', p1, { x: 300, y: 400, width: 80, height: 24 })

  const choice = form.createRadioGroup('choice')
  choice.addOptionToPage('yes', p1, { x: 300, y: 500, width: 12, height: 12 })
  choice.addOptionToPage('no', p2, { x: 300, y: 500, width: 12, height: 12 })
  choice.select('no')

  const total = form.createTextField('total')
  total.addToPage(p2, { x: 72, y: 300, width: 100, height: 20 })
  total.acroField.dict.set(
    PDFName.of('AA'),
    doc.context.obj({
      C: { S: 'JavaScript', JS: PDFHexString.fromText('AFSimple_Calculate("SUM", ["a"])') },
    }),
  )

  const turned = form.createTextField('turned')
  turned.addToPage(p3, { x: 100, y: 100, width: 150, height: 20, rotate: degrees(90) })
  turned.acroField.getWidgets()[0].setRectangle({ x: 100, y: 100, width: 20, height: 150 })

  // A signature field (pdf-lib cannot create one): a merged field and widget.
  const { context } = doc
  const sig: PDFRef = context.register(
    context.obj({
      Type: 'Annot',
      Subtype: 'Widget',
      FT: 'Sig',
      T: PDFHexString.fromText('signature'),
      Rect: [400, 100, 560, 140],
      F: 4,
      P: p1.ref,
    }),
  )
  p1.node.addAnnot(sig)
  form.acroForm.addField(sig)

  return doc.save()
}

const read = async () => readPdfFormFields(await formFixture())

const byName = (fields: PdfFormField[]) => new Map(fields.map((field) => [field.name, field]))

describe('readPdfFormFields', () => {
  it('reads each kind with its value and flags', async () => {
    const result = await read()
    expect(result.pageCount).toBe(3)
    expect(result.isXfa).toBe(false)
    expect(result.encrypted).toBe(false)
    const fields = byName(result.fields)

    const name = fields.get('name')
    expect(name).toMatchObject({
      kind: 'text',
      value: 'Ada',
      defaultValue: null,
      readOnly: false,
      required: false,
      multiline: false,
      comb: false,
      password: false,
      maxLength: null,
    })
    expect(fields.get('notes')).toMatchObject({ multiline: true, value: 'line 1\nline 2' })
    expect(fields.get('zip')).toMatchObject({ comb: true, maxLength: 5, value: null })
    expect(fields.get('agree')).toMatchObject({ kind: 'checkbox', value: true })
    expect(fields.get('agree')?.widgets[0].onValue).toBe('Yes')

    expect(fields.get('color')).toMatchObject({
      kind: 'dropdown',
      value: 'Green',
      editable: true,
      options: [
        { exportValue: 'Red', label: 'Red' },
        { exportValue: 'Green', label: 'Green' },
        { exportValue: 'Blue', label: 'Blue' },
      ],
    })
    expect(fields.get('sizes')).toMatchObject({
      kind: 'listbox',
      multiSelect: true,
      value: ['S', 'L'],
    })
    expect(fields.get('permit')).toMatchObject({ readOnly: true, value: 'P-1' })
    expect(fields.get('email')).toMatchObject({ required: true, readOnly: false })
    expect(fields.get('submit')).toMatchObject({ kind: 'button', value: null })
    expect(fields.get('signature')).toMatchObject({ kind: 'signature', value: null })
    expect(fields.get('signature')?.widgets).toHaveLength(1)
  })

  it('places widgets in page mm on their pages', async () => {
    const fields = byName((await read()).fields)
    const [widget] = fields.get('name')?.widgets ?? []
    expect(widget.sourceIndex).toBe(0)
    expect(widget.rectMm.minX).toBeCloseTo(72 * MM, 6)
    expect(widget.rectMm.minY).toBeCloseTo(700 * MM, 6)
    expect(widget.rectMm.maxX).toBeCloseTo(272 * MM, 6)
    expect(widget.rectMm.maxY).toBeCloseTo(720 * MM, 6)
    expect(widget.rotation).toBe(0)
    expect(widget.align).toBe('left')
    expect(widget.hidden).toBe(false)
    expect(widget.fontName).toBe('Helvetica')
  })

  it('reads one field for two widgets with the same name', async () => {
    const project = byName((await read()).fields).get('project')
    expect(project?.value).toBe('Tower')
    expect(project?.widgets.map((w) => w.sourceIndex)).toEqual([0, 1])
  })

  it('gives the indirect objects of fields and widgets (form authoring, FA19)', async () => {
    const fields = byName((await read()).fields)
    const name = fields.get('name')
    expect(name?.ref).toMatchObject({ objectNumber: expect.any(Number), generation: 0 })
    const choice = fields.get('choice')
    const refs = choice?.widgets.map((w) => w.ref?.objectNumber)
    expect(refs?.every((n) => typeof n === 'number')).toBe(true)
    expect(new Set(refs).size).toBe(2)
  })

  it('joins nested names with dots', async () => {
    const result = await read()
    const nested = byName(result.fields).get('a.b.c')
    expect(nested).toMatchObject({ kind: 'text', value: 'deep' })
    expect(result.fields.some((f) => f.name === 'a' || f.name === 'a.b')).toBe(false)
  })

  it('reads a radio group across pages with each button’s value', async () => {
    const choice = byName((await read()).fields).get('choice')
    expect(choice?.kind).toBe('radio')
    expect(choice?.value).toBe('no')
    expect(choice?.widgets.map((w) => [w.sourceIndex, w.onValue])).toEqual([
      [0, 'yes'],
      [1, 'no'],
    ])
  })

  it('reports scripts, and a widget on a rotated page', async () => {
    const result = await read()
    expect(result.hasScripts).toBe(true)
    const [turned] = byName(result.fields).get('turned')?.widgets ?? []
    expect(turned.sourceIndex).toBe(2)
    expect(turned.rotation).toBe(90)
    // Page mm stay in the unrotated page frame.
    expect(turned.rectMm.minX).toBeCloseTo(100 * MM, 6)
    expect(turned.rectMm.minY).toBeCloseTo(100 * MM, 6)
  })

  it('lists widgets in the page’s annotation order', async () => {
    const fields = (await read()).fields
    const page1 = fields
      .flatMap((field) => field.widgets.filter((w) => w.sourceIndex === 0))
      .map((w) => w.annotIndex)
    expect(new Set(page1).size).toBe(page1.length)
  })

  it('has no scripts in a plain form, and no fields without one', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage()
    doc.getForm().createTextField('x').addToPage(page)
    const plain = await readPdfFormFields(await doc.save())
    expect(plain.hasScripts).toBe(false)
    expect(plain.fields.map((f) => f.name)).toEqual(['x'])

    const empty = await PDFDocument.create()
    empty.addPage()
    expect(await readPdfFormFields(await empty.save())).toEqual({
      pageCount: 1,
      fields: [],
      hasScripts: false,
      isXfa: false,
      encrypted: false,
    })
  })

  it('reports a calculation order as scripts and a pure XFA form', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage()
    const field = doc.getForm().createTextField('sum')
    field.addToPage(page)
    doc.getForm().acroForm.dict.set(PDFName.of('CO'), doc.context.obj([field.acroField.ref]))
    expect((await readPdfFormFields(await doc.save())).hasScripts).toBe(true)

    const xfa = await PDFDocument.create()
    xfa.addPage()
    xfa.catalog.set(
      PDFName.of('AcroForm'),
      xfa.context.obj({ Fields: [], XFA: xfa.context.register(xfa.context.stream('<xdp/>')) }),
    )
    const read = await readPdfFormFields(await xfa.save())
    expect(read.isXfa).toBe(true)
    expect(read.fields).toEqual([])
  })

  it('uses the crop box and UserUnit as pdf.js does', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage([600, 800])
    page.setCropBox(100, 100, 400, 600)
    page.node.set(PDFName.of('UserUnit'), doc.context.obj(2))
    const field = doc.getForm().createTextField('x')
    field.addToPage(page, { x: 150, y: 200, width: 50, height: 10 })
    field.acroField.getWidgets()[0].setRectangle({ x: 150, y: 200, width: 50, height: 10 })
    const [widget] = (await readPdfFormFields(await doc.save())).fields[0].widgets
    expect(widget.rectMm.minX).toBeCloseTo(50 * 2 * MM, 6)
    expect(widget.rectMm.minY).toBeCloseTo(100 * 2 * MM, 6)
    expect(widget.rectMm.maxX).toBeCloseTo(100 * 2 * MM, 6)
  })

  it('reads choice labels, /DA sizes, /Q and hidden widgets', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage()
    const form = doc.getForm()
    const list = form.createDropdown('pick')
    list.addToPage(page)
    list.acroField.dict.set(
      PDFName.of('Opt'),
      doc.context.obj([
        [PDFHexString.fromText('r'), PDFHexString.fromText('Red')],
        PDFHexString.fromText('g'),
      ]),
    )
    const text = form.createTextField('t')
    text.addToPage(page)
    text.setFontSize(9)
    text.acroField.dict.set(PDFName.of('Q'), doc.context.obj(2))
    const [widget] = text.acroField.getWidgets()
    widget.dict.set(PDFName.of('F'), doc.context.obj(2))
    const fields = byName((await readPdfFormFields(await doc.save())).fields)
    expect(fields.get('pick')?.options).toEqual([
      { exportValue: 'r', label: 'Red' },
      { exportValue: 'g', label: 'g' },
    ])
    expect(fields.get('t')?.widgets[0]).toMatchObject({
      fontSizePt: 9,
      align: 'right',
      hidden: true,
    })
  })

  it('maps radio /Opt export values onto the on states', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage()
    const group = doc.getForm().createRadioGroup('r')
    group.addOptionToPage('first', page, { x: 10, y: 10 })
    group.addOptionToPage('second', page, { x: 40, y: 10 })
    group.select('second')
    // Export values pdf-lib writes in `/Opt` when states are indexes.
    const opt = group.acroField.dict.lookup(PDFName.of('Opt'))
    const field = byName((await readPdfFormFields(await doc.save())).fields).get('r')
    expect(field?.widgets.map((w) => w.onValue)).toEqual(['first', 'second'])
    expect(field?.value).toBe('second')
    expect(opt).toBeInstanceOf(PDFArray)
  })

  it('reads checkboxes of one field with different on states as a choice', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage()
    const pair = doc.getForm().createCheckBox('pair')
    pair.addToPage(page, { x: 10, y: 10, width: 15, height: 15 })
    pair.addToPage(page, { x: 40, y: 10, width: 15, height: 15 })
    // Acrobat's Yes/No pair: the second box's on state is `No`, and it is the one ticked.
    const second = pair.acroField.getWidgets()[1]
    const states = second.dict.lookup(PDFName.of('AP'), PDFDict).lookup(PDFName.of('N'), PDFDict)
    states.set(PDFName.of('No'), states.get(PDFName.of('Yes'))!)
    states.delete(PDFName.of('Yes'))
    pair.acroField.dict.set(PDFName.of('V'), PDFName.of('No'))
    const field = byName((await readPdfFormFields(await doc.save())).fields).get('pair')
    expect(field?.kind).toBe('radio')
    expect(field?.widgets.map((w) => w.onValue)).toEqual(['Yes', 'No'])
    expect(field?.value).toBe('No')
  })

  it('refuses bytes that are not a PDF', async () => {
    await expect(readPdfFormFields(new TextEncoder().encode('nope'))).rejects.toThrow(
      'could not be read as a PDF',
    )
  })
})

describe('parseDa', () => {
  it('reads the last font operator and the text color', () => {
    expect(parseDa('/Helv 12 Tf 0 g')).toEqual({
      fontName: 'Helv',
      fontSizePt: 12,
      textColor: '#000000',
    })
    expect(parseDa('0 g /F1 0 Tf')).toEqual({ fontName: 'F1', fontSizePt: 0, textColor: '#000000' })
    expect(parseDa('/A 8 Tf /B 10.5 Tf')).toEqual({
      fontName: 'B',
      fontSizePt: 10.5,
      textColor: null,
    })
    expect(parseDa(null)).toEqual({ fontName: null, fontSizePt: 0, textColor: null })
    expect(parseDa('0 g')).toEqual({ fontName: null, fontSizePt: 0, textColor: '#000000' })
    expect(parseDa('/Helv 9 Tf 1 0 0 rg').textColor).toBe('#ff0000')
    expect(parseDa('/Helv 9 Tf 0 0 1 0 k').textColor).toBe('#ffff00')
    expect(parseDa('/Cour 0 Tf .5 g').textColor).toBe('#808080')
  })
})

describe('widget styles', () => {
  it('reads /MK colors and caption, /BS width and style, and the /DA color', async () => {
    const doc = await PDFDocument.create()
    const page = doc.addPage([612, 792])
    const form = doc.getForm()
    const text = form.createTextField('styled')
    text.addToPage(page, { x: 72, y: 700, width: 200, height: 20 })
    const widget = text.acroField.getWidgets()[0]
    const mk = doc.context.obj({ BC: [1, 0, 0], BG: [0.5], CA: PDFString.of('4') })
    widget.dict.set(PDFName.of('MK'), mk)
    widget.dict.set(PDFName.of('BS'), doc.context.obj({ W: 2, S: PDFName.of('D') }))
    widget.dict.set(PDFName.of('DA'), PDFHexString.fromText('/TiRo 10 Tf 0 0 1 rg'))
    const plain = form.createTextField('plain')
    plain.addToPage(page, { x: 72, y: 600, width: 200, height: 20 })
    const plainWidget = plain.acroField.getWidgets()[0]
    plainWidget.dict.delete(PDFName.of('MK'))
    plainWidget.dict.delete(PDFName.of('BS'))
    plainWidget.dict.set(PDFName.of('Border'), doc.context.obj([0, 0, 3]))
    const fields = await readPdfFormFields(await doc.save())
    const styled = fields.fields.find((f) => f.name === 'styled')!.widgets[0]
    expect(styled).toMatchObject({
      borderColor: '#ff0000',
      fillColor: '#808080',
      caption: '4',
      borderWidthPt: 2,
      borderStyle: 'dashed',
      textColor: '#0000ff',
      fontName: 'TiRo',
    })
    const bare = fields.fields.find((f) => f.name === 'plain')!.widgets[0]
    expect(bare.borderColor).toBeUndefined()
    expect(bare.fillColor).toBeUndefined()
    expect(bare.borderWidthPt).toBe(3)
    expect(bare.borderStyle).toBeUndefined()
  })
})

describe('readPdfFormFieldsInWorker', () => {
  it('reads through the worker protocol', async () => {
    /** A `pdf.form-fields` worker joined to the page in memory, made fresh for each start. */
    const memoryWorker = (): JobWorkerPort => {
      let terminated = false
      const page: ((event: { data: JobResponse }) => void)[] = []
      const worker: ((event: { data: JobRequest }) => void)[] = []
      const scope: JobWorkerScope = {
        addEventListener: (_type, listener) => worker.push(listener),
        postMessage(message, transfer) {
          const data = structuredClone(message, { transfer })
          queueMicrotask(() => {
            if (!terminated) for (const listener of page) listener({ data })
          })
        },
      }
      serveJobs({ 'pdf.form-fields': formFieldsJob }, scope)
      return {
        postMessage(message, transfer) {
          const data = structuredClone(message, { transfer })
          queueMicrotask(() => {
            for (const listener of worker) listener({ data })
          })
        },
        addEventListener(type: 'message' | 'error', listener: (event: never) => void) {
          if (type === 'message') page.push(listener as (event: { data: JobResponse }) => void)
        },
        terminate() {
          terminated = true
        },
      }
    }
    const registry = new JobRegistry()
    registry.register('pdf.form-fields', { worker: memoryWorker })
    const runner = browserJobRunner({
      registry,
      capabilities: { worker: true, offscreenCanvas: false },
      idleMs: 0,
      abortGraceMs: 0,
    })
    const result = await readPdfFormFieldsInWorker(await formFixture(), { runner })
    expect(result).toEqual(await read())
    await expect(
      readPdfFormFieldsInWorker(new TextEncoder().encode('nope'), { runner }),
    ).rejects.toThrow('could not be read as a PDF')
  })
})
