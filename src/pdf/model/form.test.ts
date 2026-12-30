import { describe, expect, it } from 'vitest'
import { markupHistory } from '../commands/test-fixtures'
import { formValuesErrors, isPdfFormValue, sameFormValue } from './form'
import { pdfDocumentErrors } from './validation'

describe('form values (pdf-forms.md, "Saved data")', () => {
  it('accepts every value shape and nothing else', () => {
    for (const value of ['', 'text', true, false, [], ['a', 'b'], { radio: 'yes' }, { radio: '' }])
      expect(isPdfFormValue(value)).toBe(true)
    for (const value of [
      null,
      undefined,
      1,
      ['a', 1],
      [null],
      {},
      { radio: 1 },
      { radio: 'a', x: 1 },
    ])
      expect(isPdfFormValue(value)).toBe(false)
  })

  it('compares values by content', () => {
    expect(sameFormValue('a', 'a')).toBe(true)
    expect(sameFormValue('', false)).toBe(false)
    expect(sameFormValue(true, true)).toBe(true)
    expect(sameFormValue(['a', 'b'], ['a', 'b'])).toBe(true)
    expect(sameFormValue(['a', 'b'], ['b', 'a'])).toBe(false)
    expect(sameFormValue(['a'], 'a')).toBe(false)
    expect(sameFormValue({ radio: 'a' }, { radio: 'a' })).toBe(true)
    expect(sameFormValue({ radio: 'a' }, 'a')).toBe(false)
    expect(sameFormValue({ radio: 'a' }, ['a'])).toBe(false)
  })

  it('validates shapes only: any field name is kept', () => {
    expect(formValuesErrors(undefined)).toEqual([])
    expect(formValuesErrors({ 'not.in.the.file': 'x', 'a.b[0]': ['y'] })).toEqual([])
    expect(formValuesErrors([])).toEqual(['The form values must be an object.'])
    expect(formValuesErrors({}).join(' ')).toMatch(/absent when there is none/)
    expect(formValuesErrors({ '': 'x' }).join(' ')).toMatch(/needs its field name/)
    expect(formValuesErrors({ a: 1, b: 'ok', c: { radio: 2 } })).toHaveLength(2)
    expect(formValuesErrors(JSON.parse('{"__proto__": "x"}')).join(' ')).toMatch(/cannot be saved/)
  })

  it('is part of the document validation', () => {
    const document = structuredClone(markupHistory().document)
    document.records.formValues = { a: 'x' }
    expect(pdfDocumentErrors(document)).toEqual([])
    ;(document.records.formValues as Record<string, unknown>).b = 3
    expect(pdfDocumentErrors(document).join(' ')).toMatch(/form value of "b"/)
    document.records.formValues = {}
    expect(pdfDocumentErrors(document)).not.toEqual([])
  })
})
