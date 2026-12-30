import { describe, expect, it } from 'vitest'
import { markupHistory } from '../commands/test-fixtures'
import { normalizedTabOrder } from '../model/owned-form'
import { pdfDocumentErrors } from '../model/validation'
import { adoptFileForm, adoptedFont, fileWidgetId } from './adopt'
import { documentFieldValue, documentForm } from './document-form'
import {
  testField,
  testFileForm as fileForm,
  testFormIndex,
  testWidget,
} from './form-test-fixtures'

let n = 0
const ids = () => `r${++n}`

describe('adopting the file form (pdf-form-authoring.md FA17)', () => {
  it('turns every shown field into records on the document pages', () => {
    const document = markupHistory().document
    document.records.formValues = { project: 'Override' }
    const { form, values, ids: map } = adoptFileForm(document, fileForm(), ids)
    expect(form.adoptedFrom).toBe(document.source.assetId)
    expect(form.fields.map((f) => f.name)).toEqual(['project', 'kind', 'trades'])
    const [project, kind, trades] = form.fields
    expect(project).toMatchObject({
      kind: 'text',
      text: { align: 'left', maxLength: 20 },
      fileRef: { objectNumber: 4, generation: 0, unchanged: true },
    })
    expect(project.widgets.map((w) => w.pageId)).toEqual(['page-1', 'page-2'])
    expect(project.widgets[0]).toMatchObject({
      box: { minX: 10, minY: 10, maxX: 60, maxY: 16 },
      style: { font: 'helvetica', fontSize: 9 },
      fileRef: { objectNumber: 5, generation: 0 },
    })
    // Repeated and missing radio values are made unique.
    expect(kind.widgets.map((w) => w.onValue)).toEqual(['new', 'new_2', 'Choice1'])
    expect(kind.defaultValue).toEqual({ radio: 'new' })
    expect(trades.choice).toEqual({
      options: [{ value: 'el', label: 'Electrical' }],
      multiSelect: true,
    })
    // The file's values without an override are kept as values; the override stands.
    expect(values).toEqual({ kind: { radio: 'new' }, trades: ['el'] })
    // Tab order: per page, the `/Annots` order.
    expect(form.tabOrder['page-1']).toEqual([
      kind.widgets[0].id,
      project.widgets[0].id,
      kind.widgets[1].id,
      kind.widgets[2].id,
    ])
    expect(form.tabOrder).toEqual(normalizedTabOrder(form))
    expect(map.get('kind')).toBe(kind.id)
    expect(map.get(fileWidgetId('page-2', 'project', 1))).toBe(project.widgets[1].id)
    document.records.form = form
    document.records.formValues = { ...document.records.formValues, ...values }
    expect(pdfDocumentErrors(document)).toEqual([])
  })

  it('leaves out widgets of deleted pages and cleans names the model cannot keep', () => {
    const document = markupHistory().document
    document.pages = document.pages.slice(0, 1)
    const file = fileForm()
    file.fields.push(testField('a..b', 'checkbox', [testWidget(0, 5)], { value: true }))
    const { form, values } = adoptFileForm(document, file, ids)
    expect(form.fields.map((f) => f.name)).toEqual(['project', 'kind', 'a.b'])
    expect(form.fields[2].widgets[0].onValue).toBe('Yes')
    expect(values['a.b']).toBe(true)
  })

  it('adopts an empty form from a source without fields', () => {
    expect(adoptFileForm(markupHistory().document, null, ids)).toMatchObject({
      form: { fields: [], tabOrder: {} },
      values: {},
    })
  })

  it('reads fonts from /DA names', () => {
    expect(adoptedFont('Helv')).toBe('helvetica')
    expect(adoptedFont('TiRo')).toBe('times')
    expect(adoptedFont('Courier-Bold')).toBe('courier')
    expect(adoptedFont(null)).toBe('helvetica')
  })
})

describe('the fields of a document', () => {
  it('gives the file fields on the document pages while the form is the file’s', () => {
    const document = markupHistory().document
    const form = documentForm(document, testFormIndex(fileForm().fields))
    expect(form.owned).toBe(false)
    expect(form.byName.get('project')?.widgets.map((w) => w.pageId)).toEqual(['page-1', 'page-2'])
    expect(form.pageWidgets('page-1').map(({ field }) => field.name)).toEqual([
      'kind',
      'project',
      'kind',
      'kind',
      'secret',
    ])
    const project = form.byName.get('project')!
    expect(documentFieldValue(project, undefined)).toBe('Tower')
    expect(documentFieldValue(project, { project: 'x' })).toBe('x')
    expect(documentForm(document, null).hasFields).toBe(false)
  })

  it('gives the records once the form is owned, in the saved Tab order', () => {
    const document = markupHistory().document
    const adoption = adoptFileForm(document, fileForm(), ids)
    document.records.form = adoption.form
    const [project, kind] = adoption.form.fields
    adoption.form.tabOrder['page-1'] = [project.widgets[0].id, ...kind.widgets.map((w) => w.id)]
    const form = documentForm(document, testFormIndex(fileForm().fields))
    expect(form.owned).toBe(true)
    expect(form.fields.map((f) => f.name)).toEqual(['project', 'kind', 'trades'])
    expect(form.pageWidgets('page-1').map(({ widget }) => widget.id)).toEqual(
      adoption.form.tabOrder['page-1'],
    )
    // An owned field shows its default without a value.
    expect(documentFieldValue(form.byName.get('kind')!, undefined)).toEqual({ radio: 'new' })
    expect(documentFieldValue(form.byName.get('project')!, undefined)).toBe('')
    expect(form.widgetById(kind.widgets[1].id)?.field.name).toBe('kind')
  })
})

describe('adopted widget styles (FA-b)', () => {
  it('carries colors, borders, the mark and the button caption', () => {
    const document = markupHistory().document
    const fields = {
      ...fileForm(),
      fields: [
        testField('agree', 'checkbox', [
          testWidget(0, 0, [10, 10, 14, 14], {
            onValue: 'Yes',
            caption: '8',
            textColor: '#ff0000',
            borderColor: '#0000ff',
            fillColor: '#eeeeee',
            borderWidthPt: 2,
            borderStyle: 'beveled',
          }),
        ]),
        testField('go', 'button', [testWidget(0, 1, [20, 10, 40, 16], { caption: 'Print' })]),
        testField('plain', 'text', [testWidget(0, 2)]),
      ],
    }
    const { form } = adoptFileForm(document, fields, ids)
    const [agree, go, plain] = form.fields
    expect(agree.widgets[0].style).toEqual({
      font: 'helvetica',
      fontSize: 'auto',
      textColor: '#ff0000',
      borderColor: '#0000ff',
      fillColor: '#eeeeee',
      borderWidth: 2,
      borderStyle: 'beveled',
      checkStyle: 'cross',
    })
    expect(go.button).toEqual({ label: 'Print', action: { kind: 'print' } })
    expect(plain.widgets[0].style).toEqual({
      font: 'helvetica',
      fontSize: 'auto',
      textColor: '#000000',
      borderWidth: 1,
      borderStyle: 'solid',
    })
  })
})

describe('adopting recognized calculations (pdf-form-authoring.md FA26)', () => {
  it('keeps a recognized /AA /C as the record’s formula, and shows its value before', () => {
    const document = markupHistory().document
    const file = fileForm()
    file.hasScripts = true
    file.strayScripts = false
    file.fields.push(
      testField('total', 'text', [testWidget(1, 3, [10, 70, 60, 76])], {
        scripts: { C: 'AFSimple_Calculate("SUM", new Array ("project", "secret"));' },
      }),
      testField('other', 'text', [testWidget(1, 4, [10, 80, 60, 86])], {
        scripts: { C: 'event.value = 1;' },
      }),
    )
    // Before adoption the file's form computes it (project "Tower" reads 0) and fill shows it.
    const before = documentForm(document, testFormIndex(file.fields))
    expect(before.byName.get('total')?.calculate).toBe('sum(project, secret)')
    expect(before.byName.get('other')?.calculate).toBeUndefined()
    // `secret` is hidden and so not adopted: the formula no longer checks out and is dropped.
    const { form } = adoptFileForm(document, file, ids)
    expect(form.fields.find((f) => f.name === 'total')?.calculate).toBeUndefined()
    file.fields[2].widgets[0].hidden = false
    const again = adoptFileForm(document, { ...file }, ids)
    expect(again.form.fields.find((f) => f.name === 'total')?.calculate).toBe(
      'sum(project, secret)',
    )
  })
})
