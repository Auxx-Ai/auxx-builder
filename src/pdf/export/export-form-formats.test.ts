/**
 * Field formats in the PDF (`FA-f`): `/AA /F`, `/K`, `/V` written with Acrobat's calls and read
 * back by the B2 reader into the same format (also through a saved and reloaded file), other
 * additional actions kept, format calls removed with the format, and a file field's formatted
 * appearance on Export (`/V` stays unformatted). Synthetic fixtures only.
 */
import {
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFStream,
  PDFString,
  decodePDFRawStream,
} from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { readPdfFormFields } from '../../integrations/pdf/form-fields'
import { adoptFileForm } from '../forms/adopt'
import { fieldFormat } from '../forms/formats'
import type { PdfFieldFormat } from '../model/owned-form'
import { writeFormValues } from './form'
import { fieldDictFormat, writeFieldFormatActions } from './form-formats'

const N = (name: string) => PDFName.of(name)

const FORMATS: Record<string, PdfFieldFormat> = {
  amount: {
    kind: 'number',
    decimals: 2,
    separator: 'dot-comma',
    negative: 'parentheses',
    currency: { symbol: ' €', position: 'after' },
    range: { min: 0, max: 1000 },
  },
  rate: { kind: 'percent', decimals: 1, separator: 'comma-dot', range: { max: 1 } },
  due: { kind: 'date', pattern: 'mmmm d, yyyy' },
  at: { kind: 'time', pattern: 'h:MM tt' },
  zip: { kind: 'special', special: 'zip4' },
}

async function formatted(): Promise<PDFDocument> {
  const pdf = await PDFDocument.create()
  const page = pdf.addPage([400, 600])
  const form = pdf.getForm()
  Object.entries(FORMATS).forEach(([name, format], i) => {
    const field = form.createTextField(name)
    field.addToPage(page, { x: 20, y: 500 - i * 40, width: 200, height: 20 })
    writeFieldFormatActions(field.acroField.dict, format)
  })
  return pdf
}

const script = (dict: PDFDict, key: string): string | undefined => {
  const aa = dict.lookup(N('AA'))
  if (!(aa instanceof PDFDict)) return undefined
  const action = aa.lookup(N(key))
  if (!(action instanceof PDFDict)) return undefined
  const js = action.lookup(N('JS'))
  return js && 'decodeText' in js ? (js as PDFString).decodeText() : undefined
}

describe('writeFieldFormatActions', () => {
  it('writes the calls Acrobat writes', async () => {
    const pdf = await formatted()
    const amount = pdf.getForm().getTextField('amount').acroField.dict
    expect(script(amount, 'F')).toBe('AFNumber_Format(2, 2, 2, 0, " €", false);')
    expect(script(amount, 'K')).toBe('AFNumber_Keystroke(2, 2, 2, 0, " €", false);')
    expect(script(amount, 'V')).toBe('AFRange_Validate(true, 0, true, 1000);')
    const due = pdf.getForm().getTextField('due').acroField.dict
    expect(script(due, 'F')).toBe('AFDate_FormatEx("mmmm d, yyyy");')
    expect(script(due, 'V')).toBeUndefined()
    const action = (due.lookup(N('AA')) as PDFDict).lookup(N('F')) as PDFDict
    expect(action.lookup(N('S'))).toBe(N('JavaScript'))
  })

  it('reads back through a saved file, in the reader, adoption and export', async () => {
    const bytes = await (await formatted()).save()
    const read = await readPdfFormFields(bytes)
    for (const field of read.fields) {
      expect(field.actions?.format).toBeDefined()
      expect(fieldFormat(field)).toEqual(FORMATS[field.name])
    }
    const reloaded = await PDFDocument.load(bytes)
    for (const [name, format] of Object.entries(FORMATS))
      expect(fieldDictFormat(reloaded.getForm().getTextField(name).acroField.dict)).toEqual(format)
    // Adoption carries the formats (FA17, FA27).
    const adopted = adoptFileForm(
      {
        pages: [{ id: 'p1', sourceIndex: 0 }],
        source: { assetId: 'asset-1' },
        records: {},
      } as unknown as Parameters<typeof adoptFileForm>[0],
      read,
      (() => {
        let n = 0
        return () => `id${++n}`
      })(),
    )
    expect(Object.fromEntries(adopted.form.fields.map((f) => [f.name, f.format]))).toEqual(FORMATS)
  })

  it('keeps other actions and removes only format calls without a format', async () => {
    const pdf = await formatted()
    const dict = pdf.getForm().getTextField('amount').acroField.dict
    const aa = dict.lookup(N('AA')) as PDFDict
    aa.set(
      N('C'),
      pdf.context.obj({
        S: N('JavaScript'),
        JS: PDFString.of('AFSimple_Calculate("SUM", ["a"]);'),
      }),
    )
    writeFieldFormatActions(dict, { kind: 'special', special: 'ssn' })
    expect(script(dict, 'F')).toBe('AFSpecial_Format(3);')
    expect(script(dict, 'V')).toBeUndefined()
    expect(script(dict, 'C')).toContain('AFSimple_Calculate')
    // A hand-written validate script stays when the format goes.
    aa.set(N('V'), pdf.context.obj({ S: N('JavaScript'), JS: PDFString.of('app.alert(1);') }))
    writeFieldFormatActions(dict, undefined)
    expect(script(dict, 'F')).toBeUndefined()
    expect(script(dict, 'K')).toBeUndefined()
    expect(script(dict, 'V')).toBe('app.alert(1);')
    expect(script(dict, 'C')).toContain('AFSimple_Calculate')
    // Nothing left: no `/AA`.
    const plain = pdf.getForm().getTextField('zip').acroField.dict
    writeFieldFormatActions(plain, undefined)
    expect(plain.has(N('AA'))).toBe(false)
  })

  it('escapes parentheses and backslashes in literal strings', async () => {
    const pdf = await PDFDocument.create()
    const page = pdf.addPage([200, 200])
    const field = pdf.getForm().createTextField('odd')
    field.addToPage(page, { x: 10, y: 10, width: 100, height: 20 })
    const format: PdfFieldFormat = {
      kind: 'date',
      pattern: '(d) \\\\ "mm"',
    }
    writeFieldFormatActions(field.acroField.dict, format)
    const bytes = await pdf.save()
    const read = await readPdfFormFields(bytes)
    expect(fieldFormat(read.fields[0])).toEqual(format)
  })
})

describe('Export of a file field with a format', () => {
  it('draws the formatted value and keeps /V unformatted', async () => {
    const pdf = await formatted()
    await writeFormValues(pdf, { amount: '-1234.5', zip: '123456789' }, async () => {
      throw new Error('no font needed')
    })
    const form = pdf.getForm()
    expect(form.getTextField('amount').getText()).toBe('-1234.5')
    const appearance = (name: string) => {
      const widget = form.getTextField(name).acroField.getWidgets()[0]
      const ap = widget.dict.lookup(N('AP'))
      const normal = ap instanceof PDFDict ? ap.lookup(N('N')) : undefined
      const stream = normal instanceof PDFStream ? normal : null
      if (!stream) return ''
      const bytes =
        stream instanceof PDFRawStream
          ? decodePDFRawStream(stream).decode()
          : (stream as unknown as { getUnencodedContents(): Uint8Array }).getUnencodedContents()
      return new TextDecoder('latin1').decode(bytes)
    }
    // pdf-lib writes the shown text as a hex string of the font's encoding.
    const hex = (text: string) =>
      [...text]
        .map((c) => (c === '€' ? '80' : c.charCodeAt(0).toString(16).padStart(2, '0')))
        .join('')
        .toUpperCase()
    expect(appearance('amount')).toContain(`<${hex('(1.234,50 €)')}>`)
    expect(appearance('zip')).toContain(`<${hex('12345-6789')}>`)
  })
})
