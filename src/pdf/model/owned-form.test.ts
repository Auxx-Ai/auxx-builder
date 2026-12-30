import { describe, expect, it } from 'vitest'
import {
  formCalculationCycle,
  formCalculationOrder,
  formFieldNameClash,
  formFieldNameError,
  normalizedTabOrder,
  numberedFormFieldName,
  ownedFormErrors,
  type PdfFormFieldRecord,
  type PdfFormWidgetRecord,
  type PdfOwnedForm,
  uniqueFormFieldName,
} from './owned-form'

const PAGES = new Set(['p1', 'p2'])

const widget = (id: string, extra: Partial<PdfFormWidgetRecord> = {}): PdfFormWidgetRecord => ({
  id,
  pageId: 'p1',
  box: { minX: 10, minY: 10, maxX: 60, maxY: 16 },
  rotation: 0,
  style: {
    font: 'helvetica',
    fontSize: 'auto',
    textColor: '#000000',
    borderWidth: 1,
    borderStyle: 'solid',
  },
  ...extra,
})

const text = (id: string, name: string, extra: Partial<PdfFormFieldRecord> = {}) =>
  ({
    id,
    name,
    kind: 'text',
    text: { align: 'left' },
    widgets: [widget(`${id}-w`)],
    ...extra,
  }) as PdfFormFieldRecord

/** A form over `fields` with the Tab order its widgets give. */
function formOf(fields: PdfFormFieldRecord[]): PdfOwnedForm {
  const form: PdfOwnedForm = { fields, tabOrder: {} }
  form.tabOrder = normalizedTabOrder(form)
  return form
}

describe('the owned form (pdf-form-authoring.md, Saved data)', () => {
  it('accepts every kind with its parts', () => {
    const form = formOf([
      text('a', 'owner.name', {
        tooltip: 'Owner',
        required: true,
        format: { kind: 'number', decimals: 2, separator: 'comma-dot', negative: 'minus' },
        defaultValue: '0',
      }),
      {
        id: 'b',
        name: 'agree',
        kind: 'checkbox',
        defaultValue: true,
        widgets: [
          widget('b-w', { onValue: 'Yes', style: { ...widget('x').style, checkStyle: 'cross' } }),
        ],
      },
      {
        id: 'c',
        name: 'kind',
        kind: 'radio',
        defaultValue: { radio: 'new' },
        widgets: [
          widget('c1', { onValue: 'new' }),
          widget('c2', { onValue: 'renewal', pageId: 'p2' }),
        ],
      },
      {
        id: 'd',
        name: 'trade',
        kind: 'dropdown',
        choice: { options: [{ value: 'el', label: 'Electrical' }], editable: true },
        link: { source: 'document', item: 'sheet-number' },
        widgets: [widget('d-w')],
      },
      {
        id: 'e',
        name: 'trades',
        kind: 'listbox',
        choice: { options: [], multiSelect: true },
        defaultValue: [],
        widgets: [widget('e-w')],
      },
      { id: 'f', name: 'sign', kind: 'signature', widgets: [widget('f-w')] },
      {
        id: 'g',
        name: 'reset',
        kind: 'button',
        button: { label: 'Reset', action: { kind: 'goto', pageId: 'p2' } },
        widgets: [widget('g-w', { rotation: 90, locked: true })],
      },
      text('h', 'total', {
        calculate: '[owner.name] * 2',
        fileRef: { objectNumber: 12, generation: 0, unchanged: true },
      }),
      text('i', 'qty', {
        link: {
          source: 'takeoff',
          measurementTypeId: 'type-1',
          quantity: 2,
          zone: { zoneSetId: 'zs', value: 'L1' },
        },
      }),
    ])
    expect(ownedFormErrors(form, PAGES)).toEqual([])
    expect(ownedFormErrors(undefined, PAGES)).toEqual([])
    expect(ownedFormErrors({ ...formOf([]), adoptedFrom: 'a'.repeat(64) }, PAGES)).toEqual([])
  })

  it('refuses names that are blank, repeated or hold one another', () => {
    expect(formFieldNameError('')).not.toBeNull()
    expect(formFieldNameError('a..b')).not.toBeNull()
    expect(formFieldNameError('a.')).not.toBeNull()
    expect(formFieldNameError('__proto__')).toMatch(/cannot be saved/)
    expect(formFieldNameError('owner.name')).toBeNull()
    expect(formFieldNameClash('a', ['a'])).toMatch(/already exists/)
    expect(formFieldNameClash('a', ['a.b'])).toMatch(/hold the other/)
    expect(formFieldNameClash('a.b', ['a'])).toMatch(/hold the other/)
    expect(formFieldNameClash('ab', ['a', 'a.c'])).toBeNull()
    const errors = ownedFormErrors(
      formOf([text('a', 'x'), text('b', 'x'), text('c', 'x.y')]),
      PAGES,
    )
    expect(errors.some((e) => /already exists/.test(e))).toBe(true)
    expect(errors.some((e) => /hold the other/.test(e))).toBe(true)
  })

  it('refuses parts a kind cannot have, and missing ones', () => {
    const bad = (field: Partial<PdfFormFieldRecord>) =>
      ownedFormErrors(formOf([{ ...text('a', 'a'), ...field } as PdfFormFieldRecord]), PAGES)
    expect(bad({ kind: 'checkbox' })).toEqual([expect.stringMatching(/text options/)])
    expect(bad({ text: undefined })).toEqual([expect.stringMatching(/needs its text options/)])
    expect(bad({ kind: 'bogus' as never })).toEqual([expect.stringMatching(/unknown kind/)])
    expect(bad({ text: { align: 'left', comb: true } })[0]).toMatch(/comb/)
    expect(bad({ defaultValue: true })[0]).toMatch(/default value/)
    expect(bad({ widgets: [] })[0]).toMatch(/at least one widget/)
    expect(bad({ widgets: [widget('w', { pageId: 'gone' })] })[0]).toMatch(/page of the document/)
    expect(bad({ widgets: [widget('w', { rotation: 45 as never })] })[0]).toMatch(/90/)
    expect(bad({ widgets: [widget('w', { onValue: 'Yes' })] })[0]).toMatch(/on value/)
    expect(bad({ calculate: 'a', link: { source: 'set' } }).some((e) => /not both/.test(e))).toBe(
      true,
    )
    expect(
      bad({ format: { kind: 'percent', decimals: 2, separator: 'comma-dot', range: {} } })[0],
    ).toMatch(/range needs an end/)
  })

  it('wants each radio button with its own value and a default among them', () => {
    const radio = (values: string[], defaultValue?: string): PdfFormFieldRecord => ({
      id: 'r',
      name: 'r',
      kind: 'radio',
      widgets: values.map((value, i) => widget(`w${i}`, { onValue: value })),
      ...(defaultValue ? { defaultValue: { radio: defaultValue } } : {}),
    })
    expect(ownedFormErrors(formOf([radio(['a', 'b'], 'a')]), PAGES)).toEqual([])
    expect(ownedFormErrors(formOf([radio(['a', 'a'])]), PAGES)[0]).toMatch(/two radio buttons/)
    expect(ownedFormErrors(formOf([radio(['a', 'b'], 'c')]), PAGES)[0]).toMatch(
      /none of its buttons/,
    )
    const noValue = radio(['a'])
    delete noValue.widgets[0].onValue
    expect(ownedFormErrors(formOf([noValue]), PAGES)[0]).toMatch(/needs its value/)
  })

  it('checks calculations: syntax, field names and cycles', () => {
    const errors = (fields: PdfFormFieldRecord[]) => ownedFormErrors(formOf(fields), PAGES)
    expect(
      errors([
        text('a', 'qty'),
        text('b', 'price'),
        text('c', 'sum', { calculate: 'qty * price' }),
      ]),
    ).toEqual([])
    // RFD13: a power is arithmetic, in a value and inside if's comparison.
    expect(
      errors([text('a', 'side'), text('b', 'sq', { calculate: 'if(side ^ 2 > 4, side ^ 2, 0)' })]),
    ).toEqual([])
    expect(
      errors([text('a', 'side'), text('b', 'sq', { calculate: 'if(side ^ 2, 1, 0)' })]),
    ).toHaveLength(1)
    expect(errors([text('a', 'x', { calculate: 'x + 1' })])[0]).toMatch(/itself/)
    expect(errors([text('a', 'x', { calculate: 'y + 1' })])[0]).toMatch(/no field/)
    expect(errors([text('a', 'x', { calculate: '1 +' })])[0]).toMatch(/calculation of "x"/)
    const cycle = [text('a', 'x', { calculate: 'y + 1' }), text('b', 'y', { calculate: 'x * 2' })]
    expect(errors(cycle).at(-1)).toMatch(/circle: x → y → x/)
    expect(formCalculationCycle(cycle)).toEqual(['x', 'y', 'x'])
    expect(
      formCalculationOrder([
        text('a', 'total', { calculate: 'sub + 1' }),
        text('b', 'sub', { calculate: 'qty * 2' }),
        text('c', 'qty'),
      ]),
    ).toEqual(['sub', 'total'])
  })

  it('keeps the Tab order exactly the widgets of each page', () => {
    const form = formOf([
      text('a', 'a'),
      text('b', 'b'),
      text('c', 'c', { widgets: [widget('c-w', { pageId: 'p2' })] }),
    ])
    expect(form.tabOrder).toEqual({ p1: ['a-w', 'b-w'], p2: ['c-w'] })
    expect(ownedFormErrors({ ...form, tabOrder: { p1: ['a-w'], p2: ['c-w'] } }, PAGES)[0]).toMatch(
      /exactly that page/,
    )
    expect(ownedFormErrors({ ...form, tabOrder: { p1: ['b-w', 'a-w'] } }, PAGES)[0]).toMatch(
      /missing page "p2"/,
    )
    // Kept order first, then new widgets in field order; gone pages dropped.
    expect(normalizedTabOrder({ ...form, tabOrder: { p1: ['b-w', 'gone'], p9: ['x'] } })).toEqual({
      p1: ['b-w', 'a-w'],
      p2: ['c-w'],
    })
  })

  it('numbers names', () => {
    expect(uniqueFormFieldName('qty', [])).toBe('qty')
    expect(uniqueFormFieldName('qty', ['qty', 'qty_2'])).toBe('qty_3')
    expect(uniqueFormFieldName('qty_4', ['qty_4'])).toBe('qty_5')
    expect(uniqueFormFieldName('a', ['a.b'])).toBe('a_2')
    expect(numberedFormFieldName('Text', ['Text1', 'Text2'])).toBe('Text3')
  })
})
