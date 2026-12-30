import { describe, expect, it, vi } from 'vitest'
import { newFormField } from '../commands/form-authoring'
import type { PdfFormValues } from '../model/form'
import { normalizedTabOrder, type PdfFormFieldRecord, type PdfOwnedForm } from '../model/owned-form'
import {
  decodePdfText,
  encodePdfName,
  encodePdfString,
  escapeXml,
  FORM_DATA_REASONS,
  FORM_DATA_REFUSALS,
  type FormDataItem,
  formDataFormatOf,
  formDataItems,
  formDataRowFor,
  parseCsv,
  parseXml,
  planFormDataImport,
  readFormData,
  readFormDataCsv,
  readFormDataFdf,
  readFormDataXfdf,
  writeFormDataCsv,
  writeFormDataFdf,
  writeFormDataSetCsv,
  writeFormDataXfdf,
} from './data-io'
import { documentForm } from './document-form'
import { formWidgetAppearance } from './appearance'
import { type FormPaintContext, fittedImageRect, paintFormDraws } from './appearance-paint'
import { createFormDrawing } from './form-drawing'
import { testOwnedField, testOwnedWidget } from './form-test-fixtures'

let n = 0
const id = () => `id${++n}`
const BOX = { minX: 10, minY: 10, maxX: 60, maxY: 16 }

function field(
  kind: PdfFormFieldRecord['kind'],
  name: string,
  extra: Partial<PdfFormFieldRecord> = {},
  onValue?: string,
): PdfFormFieldRecord {
  return { ...newFormField({ kind, pageId: 'page-1', box: BOX, name, onValue }, [], id), ...extra }
}

/** A document form of `fields` on page-1, with `values`. */
function formOf(fields: PdfFormFieldRecord[], values?: PdfFormValues) {
  const form: PdfOwnedForm = { fields, tabOrder: {} }
  form.tabOrder = normalizedTabOrder(form)
  const records = { form, ...(values ? { formValues: values } : {}) }
  return { form: documentForm({ pages: [], records } as never, null), values }
}

const radio = (): PdfFormFieldRecord => {
  const group = field('radio', 'size', {}, 'small')
  group.widgets.push({ ...group.widgets[0], id: id(), onValue: 'large' })
  return group
}

const sample = () =>
  formOf(
    [
      field('text', 'name'),
      field('checkbox', 'agree', {}, 'Agreed'),
      radio(),
      field('dropdown', 'color', {
        choice: {
          options: [
            { value: 'r', label: 'Red' },
            { value: 'g', label: 'Green' },
          ],
        },
      }),
      field('listbox', 'trades', {
        choice: {
          multiSelect: true,
          options: [
            { value: 'el', label: 'Electrical' },
            { value: 'pl', label: 'Plumbing' },
          ],
        },
      }),
      field('signature', 'sign'),
      field('text', 'secret', { noExport: true }),
    ],
    {
      name: 'Ann "A" Smith, Jr.',
      agree: true,
      size: { radio: 'large' },
      color: 'g',
      trades: ['el', 'pl'],
    },
  )

const asText = (bytes: Uint8Array) => String.fromCharCode(...bytes)

describe('form data items (FA38)', () => {
  it('writes each value field with its value on the wire, leaving out signatures and noExport', () => {
    const { form, values } = sample()
    expect(formDataItems(form, values)).toEqual([
      { name: 'name', value: 'Ann "A" Smith, Jr.', kind: 'text' },
      { name: 'agree', value: 'Agreed', kind: 'checkbox' },
      { name: 'size', value: 'large', kind: 'radio' },
      { name: 'color', value: 'g', kind: 'dropdown' },
      { name: 'trades', value: ['el', 'pl'], kind: 'listbox' },
    ])
  })

  it('writes Off for an unticked checkbox and a radio group without a choice', () => {
    const { form } = sample()
    const items = formDataItems(form, undefined)
    expect(items.find((item) => item.name === 'agree')?.value).toBe('Off')
    expect(items.find((item) => item.name === 'size')?.value).toBe('Off')
    expect(items.find((item) => item.name === 'trades')?.value).toEqual([])
    expect(items.find((item) => item.name === 'name')?.value).toBe('')
  })
})

describe('CSV (FA38)', () => {
  it('writes one header row and one row, quoting what needs it, with a byte order mark', () => {
    const text = writeFormDataCsv([
      { name: 'a', value: 'plain' },
      { name: 'b,c', value: 'say "hi"' },
      { name: 'list', value: ['x', 'y'] },
    ])
    expect(text).toBe('\uFEFFa,"b,c",list\r\nplain,"say ""hi""","x\ny"\r\n')
  })

  it('reads back what it writes', () => {
    const items: FormDataItem[] = [
      { name: 'a', value: ' padded ' },
      { name: 'b', value: 'line 1\r\nline 2' },
      { name: 'c', value: '' },
      { name: 'd', value: 'semi;colon\ttab' },
    ]
    const read = readFormDataCsv(writeFormDataCsv(items))
    expect(read).toEqual({ rows: [{ items }] })
  })

  it('parses semicolon and tab separated files and files without a byte order mark', () => {
    expect(parseCsv('a;b\n1;"2;3"\n')).toEqual([
      ['a', 'b'],
      ['1', '2;3'],
    ])
    expect(parseCsv('a\tb\r\n1\t2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
    expect(parseCsv('a,b\n\n1,2\n\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ])
  })

  it('refuses a file without a row of values or naming a field twice', () => {
    expect(readFormDataCsv('a,b\n')).toEqual({ refusal: FORM_DATA_REFUSALS.csvHeader })
    expect(readFormDataCsv('a,a\n1,2')).toEqual({ refusal: FORM_DATA_REFUSALS.csvTwice('a') })
  })

  it('writes a Set as one row per member with a document column, empty cells for missing fields', () => {
    const text = writeFormDataSetCsv([
      { document: 'A-101.pdf', items: [{ name: 'sheet', value: 'A-101' }] },
      {
        document: 'A-102.pdf',
        items: [
          { name: 'sheet', value: 'A-102' },
          { name: 'rev', value: '2' },
        ],
      },
    ])
    expect(text).toBe('\uFEFFdocument,sheet,rev\r\nA-101.pdf,A-101,\r\nA-102.pdf,A-102,2\r\n')
    const read = readFormDataCsv(text)
    if ('refusal' in read) throw new Error(read.refusal)
    expect(read.rows[1]).toEqual({
      document: 'A-102.pdf',
      items: [
        { name: 'sheet', value: 'A-102' },
        { name: 'rev', value: '2' },
      ],
    })
    expect(formDataRowFor(read.rows, ['A-102'])).toBe(read.rows[1])
    expect(formDataRowFor(read.rows, ['B-1'])).toEqual({ refusal: FORM_DATA_REFUSALS.noRow })
  })

  it('takes the only row without a document column, refuses several', () => {
    const one = readFormDataCsv('a\n1')
    if ('refusal' in one) throw new Error(one.refusal)
    expect(formDataRowFor(one.rows, ['x'])).toBe(one.rows[0])
    const two = readFormDataCsv('a\n1\n2')
    if ('refusal' in two) throw new Error(two.refusal)
    expect(formDataRowFor(two.rows, ['x'])).toEqual({ refusal: FORM_DATA_REFUSALS.csvRows })
  })
})

describe('PDF strings and names', () => {
  it('writes ASCII as a literal string with escapes and anything else as UTF-16BE hex', () => {
    expect(encodePdfString('a(b)\\c\n')).toBe('(a\\(b\\)\\\\c\\n)')
    expect(encodePdfString('é€')).toBe('<FEFF00E920AC>')
    expect(encodePdfString('😀')).toBe('<FEFFD83DDE00>')
  })

  it('writes names with #xx for delimiters, spaces and non-ASCII', () => {
    expect(encodePdfName('Yes')).toBe('/Yes')
    expect(encodePdfName('A B/#')).toBe('/A#20B#2F#23')
    expect(encodePdfName('é')).toBe('/#C3#A9')
  })

  it('decodes UTF-16BE, UTF-8 with its mark and PDFDocEncoding', () => {
    expect(decodePdfText(Uint8Array.from([0xfe, 0xff, 0x00, 0xe9, 0x20, 0xac]))).toBe('é€')
    expect(decodePdfText(Uint8Array.from([0xef, 0xbb, 0xbf, 0xc3, 0xa9]))).toBe('é')
    expect(decodePdfText(Uint8Array.from([0x80, 0x93, 0xa0, 0xe9]))).toBe('•ﬁ€é')
  })
})

describe('FDF (ISO 32000-1, 12.7.8)', () => {
  const items: FormDataItem[] = [
    { name: 'name', value: 'Ann (A) Smith\\', kind: 'text' },
    { name: 'agree', value: 'Agreed', kind: 'checkbox' },
    { name: 'size', value: 'Off', kind: 'radio' },
    { name: 'trades', value: ['el', 'pl'], kind: 'listbox' },
    { name: 'owner.first', value: 'Zoë', kind: 'text' },
    { name: 'owner.last', value: 'Ng', kind: 'text' },
  ]

  it('writes a catalog with the fields as a tree, names for checkboxes and radio groups', () => {
    const text = asText(writeFormDataFdf(items, { fileName: 'Form.pdf' }))
    expect(text.startsWith('%FDF-1.2\n%\xe2\xe3\xcf\xd3\n1 0 obj\n')).toBe(true)
    expect(text).toContain('<</T(name)/V(Ann \\(A\\) Smith\\\\)>>')
    expect(text).toContain('<</T(agree)/V/Agreed>>')
    expect(text).toContain('<</T(size)/V/Off>>')
    expect(text).toContain('<</T(trades)/V[(el) (pl)]>>')
    expect(text).toContain(
      '<</T(owner)/Kids[<</T(first)/V<FEFF005A006F00EB>>>\n<</T(last)/V(Ng)>>]>>',
    )
    expect(text).toContain('/F(Form.pdf)')
    expect(text.endsWith('trailer\n<</Root 1 0 R>>\n%%EOF\n')).toBe(true)
  })

  it('reads back what it writes', () => {
    const read = readFormDataFdf(writeFormDataFdf(items))
    expect(read).toEqual({ rows: [{ items: items.map(({ name, value }) => ({ name, value })) }] })
  })

  it('reads a file as Acrobat writes it: indirect fields, escapes, hex, dotted /T, streams', () => {
    const fdf = [
      '%FDF-1.2',
      '%\xe2\xe3\xcf\xd3',
      '1 0 obj',
      '<< /FDF << /Fields [ 2 0 R << /T (b.c) /V <48 69> >> ] /F (x.pdf) >> /Type /Catalog >>',
      'endobj',
      '2 0 obj',
      '<< /T (a) /V (line\\nnext \\101\\(\\)\\',
      'joined) /Kids [ << /T (k) /V /Name#20Two >> ] >>',
      'endobj',
      '3 0 obj',
      '<< /Length 5 >>',
      'stream',
      'endo)',
      'endstream',
      'endobj',
      'trailer',
      '<< /Root 1 0 R >>',
      '%%EOF',
    ].join('\r\n')
    const read = readFormDataFdf(fdf)
    expect(read).toEqual({
      rows: [
        {
          items: [
            { name: 'a', value: 'line\nnext A()joined' },
            { name: 'a.k', value: 'Name Two' },
            { name: 'b.c', value: 'Hi' },
          ],
        },
      ],
    })
  })

  it('refuses a file without an FDF dictionary', () => {
    expect(readFormDataFdf('%FDF-1.2\n1 0 obj\n<< /Foo 1 >>\nendobj\n')).toEqual({
      refusal: FORM_DATA_REFUSALS.fdf,
    })
    expect(readFormDataFdf('%FDF-1.2\n1 0 obj\n<< /FDF << >> >>\nendobj')).toEqual({
      refusal: FORM_DATA_REFUSALS.empty,
    })
  })
})

describe('XFDF (Adobe XFDF 3.0)', () => {
  const items: FormDataItem[] = [
    { name: 'name', value: 'A & B <c> "d"' },
    { name: 'trades', value: ['el', 'pl'] },
    { name: 'owner.first', value: 'Zoë' },
    { name: 'owner.last', value: 'line 1\r\nline 2' },
  ]

  it('writes nested fields with escaped values', () => {
    const text = writeFormDataXfdf(items, { fileName: 'Form.pdf' })
    expect(text).toContain('<xfdf xmlns="http://ns.adobe.com/xfdf/" xml:space="preserve">')
    expect(text).toContain('<f href="Form.pdf"/>')
    expect(text).toContain('<value>A &amp; B &lt;c&gt; &quot;d&quot;</value>')
    expect(text).toContain('<field name="owner">\n      <field name="first">')
    expect(text).toContain('<value>el</value>\n      <value>pl</value>')
  })

  it('reads back what it writes', () => {
    expect(readFormDataXfdf(writeFormDataXfdf(items))).toEqual({ rows: [{ items }] })
  })

  it('reads prefixes, CDATA, entities, comments and rich text', () => {
    const text = `<?xml version="1.0"?>
<!DOCTYPE xfdf [ <!ENTITY x "y"> ]>
<!-- written elsewhere -->
<x:xfdf xmlns:x="http://ns.adobe.com/xfdf/">
  <x:fields>
    <x:field name='a'><x:value><![CDATA[<raw> & text]]></x:value></x:field>
    <x:field name="b"><x:value>&#233;&#x20AC;&apos;</x:value></x:field>
    <x:field name="c"><x:value-richtext><body><p>Rich <b>text</b></p></body></x:value-richtext></x:field>
    <x:field name="empty"/>
  </x:fields>
</x:xfdf>`
    expect(readFormDataXfdf(text)).toEqual({
      rows: [
        {
          items: [
            { name: 'a', value: '<raw> & text' },
            { name: 'b', value: "é€'" },
            { name: 'c', value: 'Rich text' },
          ],
        },
      ],
    })
  })

  it('refuses broken XML and a file without xfdf', () => {
    expect(readFormDataXfdf('<xfdf><fields></xfdf>')).toEqual({ refusal: FORM_DATA_REFUSALS.xfdf })
    expect(readFormDataXfdf('<other/>')).toEqual({ refusal: FORM_DATA_REFUSALS.xfdf })
  })

  it('escapes characters XML cannot hold and keeps carriage returns', () => {
    expect(escapeXml('a\u0001b\r')).toBe('ab&#13;')
    expect(parseXml('<a>x</a>').children).toHaveLength(1)
  })
})

describe('reading any of the three', () => {
  it('tells the format by the content', () => {
    expect(formDataFormatOf('%FDF-1.2\n')).toBe('fdf')
    expect(formDataFormatOf('<?xml version="1.0"?><xfdf xmlns="x">')).toBe('xfdf')
    expect(formDataFormatOf('a,b\n1,2')).toBe('csv')
    const read = readFormData(new TextEncoder().encode('\uFEFFa\n1'))
    expect(read).toEqual({ format: 'csv', rows: [{ items: [{ name: 'a', value: '1' }] }] })
    expect(readFormData('<xfdf><fields/></xfdf>')).toEqual({ refusal: FORM_DATA_REFUSALS.empty })
  })
})

describe('planning an import (FA38)', () => {
  it('fills by name: checkbox and radio values, choices by value or label, lists by line', () => {
    const { form } = sample()
    const plan = planFormDataImport(form, [
      { name: 'name', value: 'Bea' },
      { name: 'agree', value: 'Agreed' },
      { name: 'size', value: 'small' },
      { name: 'color', value: 'Red' },
      { name: 'trades', value: 'Plumbing\nel' },
    ])
    expect(plan).toEqual({
      values: [
        { name: 'name', value: 'Bea' },
        { name: 'agree', value: true },
        { name: 'size', value: { radio: 'small' } },
        { name: 'color', value: 'r' },
        { name: 'trades', value: ['pl', 'el'] },
      ],
      unknown: [],
      refused: [],
    })
  })

  it('reads Off, yes and no for checkboxes and leaves a radio group given Off as it is', () => {
    const { form } = sample()
    const plan = planFormDataImport(form, [
      { name: 'agree', value: 'Off' },
      { name: 'size', value: 'Off' },
    ])
    expect(plan.values).toEqual([{ name: 'agree', value: false }])
    expect(planFormDataImport(form, [{ name: 'agree', value: 'yes' }]).values).toEqual([
      { name: 'agree', value: true },
    ])
  })

  it('reports unknown names (not empty ones) and refuses what a field cannot take', () => {
    const { form } = formOf([
      field('text', 'ro', { readOnly: true }),
      field('text', 'linked', { link: { source: 'document', item: 'page-label' } }),
      field('text', 'calc', { calculate: 'ro * 2' }),
      field('text', 'short', { text: { align: 'left', maxLength: 3 } }),
      field('checkbox', 'box'),
      radio(),
      field('dropdown', 'dd', { choice: { options: [{ value: 'a', label: 'A' }] } }),
      field('listbox', 'one', {
        choice: {
          options: [
            { value: 'a', label: 'A' },
            { value: 'b', label: 'B' },
          ],
        },
      }),
      field('signature', 'sig'),
    ])
    const plan = planFormDataImport(form, [
      { name: 'ghost', value: 'x' },
      { name: 'blank', value: '' },
      { name: 'ro', value: 'x' },
      { name: 'linked', value: 'x' },
      { name: 'calc', value: '1' },
      { name: 'short', value: 'abcd' },
      { name: 'box', value: 'maybe' },
      { name: 'size', value: 'medium' },
      { name: 'dd', value: 'z' },
      { name: 'one', value: ['a', 'b'] },
      { name: 'sig', value: 'x' },
    ])
    expect(plan.values).toEqual([])
    expect(plan.unknown).toEqual(['ghost'])
    expect(plan.refused.map((r) => [r.name, r.reason])).toEqual([
      ['ro', FORM_DATA_REASONS.readOnly],
      ['linked', FORM_DATA_REASONS.linked],
      ['calc', FORM_DATA_REASONS.calculated],
      ['short', FORM_DATA_REASONS.tooLong(3)],
      ['box', FORM_DATA_REASONS.checkbox],
      ['size', FORM_DATA_REASONS.radio],
      ['dd', FORM_DATA_REASONS.notChoice],
      ['one', FORM_DATA_REASONS.oneChoice],
      ['sig', FORM_DATA_REASONS.noValue],
    ])
    expect(plan.refused.find((r) => r.name === 'one')?.value).toBe('a, b')
  })

  it('takes typed text in an editable dropdown and asks the validator about text', () => {
    const { form } = formOf([
      field('dropdown', 'dd', { choice: { editable: true, options: [] } }),
      field('text', 'amount', {
        format: { kind: 'number', decimals: 2, separator: 'comma-dot', negative: 'minus' },
      }),
    ])
    const plan = planFormDataImport(
      form,
      [
        { name: 'dd', value: 'free' },
        { name: 'amount', value: '1,234.5' },
      ],
      {
        validate: (f, text) =>
          f.format?.kind === 'number' ? { text: text.replace(/,/g, '') } : { text },
      },
    )
    expect(plan.values).toEqual([
      { name: 'dd', value: 'free' },
      { name: 'amount', value: '1234.5' },
    ])
    const refused = planFormDataImport(form, [{ name: 'amount', value: 'abc' }], {
      validate: () => ({ refusal: 'Not a number.' }),
    })
    expect(refused.refused).toEqual([{ name: 'amount', value: 'abc', reason: 'Not a number.' }])
  })

  it('round trips the document’s values through each format', () => {
    const { form, values } = sample()
    const items = formDataItems(form, values)
    for (const file of [
      writeFormDataCsv(items),
      writeFormDataFdf(items),
      writeFormDataXfdf(items),
    ]) {
      const read = readFormData(file)
      if ('refusal' in read) throw new Error(read.refusal)
      const plan = planFormDataImport(form, read.rows[0].items)
      expect(plan.unknown).toEqual([])
      expect(plan.refused).toEqual([])
      expect(Object.fromEntries(plan.values.map((v) => [v.name, v.value]))).toEqual(values)
    }
  })
})

describe('button-images', () => {
  const ASSET = 'c'.repeat(64)
  const field = (imageAssetId?: string) =>
    testOwnedField('f', 'go', 'button', [testOwnedWidget('w', 'p1', [10, 10, 40, 20])], {
      button: {
        label: 'Go',
        action: { kind: 'print' },
        ...(imageAssetId ? { imageAssetId } : {}),
      },
    })

  function recorder() {
    const drawn: number[][] = []
    const ctx = {
      save() {},
      restore() {},
      setTransform() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      bezierCurveTo() {},
      closePath() {},
      rect() {},
      fill() {},
      stroke() {},
      clip() {},
      fillText() {},
      setLineDash() {},
      drawImage(_image: never, x: number, y: number, w: number, h: number) {
        drawn.push([x, y, w, h])
      },
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textBaseline: '',
    } satisfies FormPaintContext
    return { ctx, drawn }
  }

  describe('button images (pdf-form-authoring.md, FA28; FA-k)', () => {
    it('draws the image under the label, fitted with its aspect kept', () => {
      const list = formWidgetAppearance(field(ASSET), field(ASSET).widgets[0], null)
      const kinds = list.items.map((item) => item.kind)
      expect(kinds.indexOf('image')).toBeGreaterThan(-1)
      expect(kinds.lastIndexOf('clip')).toBeGreaterThan(kinds.indexOf('image'))
      expect(
        formWidgetAppearance(field(), field().widgets[0], null).items.some(
          (i) => i.kind === 'image',
        ),
      ).toBe(false)
      expect(fittedImageRect({ x: 0, y: 0, width: 100, height: 50 }, 10, 10)).toEqual({
        x: 25,
        y: 0,
        width: 50,
        height: 50,
      })
    })

    it('paints the image only when given, and the drawing loads it from the asset store', async () => {
      const list = formWidgetAppearance(field(ASSET), field(ASSET).widgets[0], null)
      const placed = [{ list, toPage: [1, 0, 0, 1, 0, 0] as const }]
      const { ctx, drawn } = recorder()
      paintFormDraws(ctx, placed, [1, 0, 0, 1, 0, 0])
      expect(drawn).toEqual([])

      const image = { source: {}, width: 2, height: 1 }
      const drawing = createFormDrawing(
        { setFormValues() {}, setEditingField() {} },
        async () => image,
      )
      const form: PdfOwnedForm = { fields: [field(ASSET)], tabOrder: { p1: ['w'] } }
      drawing.setOwnedForm(form)
      const bytes = vi.fn(async () => new Uint8Array([1]))
      drawing.setImageSource({ bytes })
      const bumped = vi.fn()
      drawing.subscribe(bumped)
      const before = drawing.pageKey(0, 'p1')
      expect(drawing.buttonImage(ASSET)).toBeNull()
      await vi.waitFor(() => expect(drawing.buttonImage(ASSET)).toBe(image))
      expect(bytes).toHaveBeenCalledTimes(1)
      expect(bumped).toHaveBeenCalled()
      expect(drawing.pageKey(0, 'p1')).not.toBe(before)
      paintFormDraws(ctx, placed, [1, 0, 0, 1, 0, 0], drawing.buttonImage)
      expect(drawn).toHaveLength(1)
    })
  })
})
