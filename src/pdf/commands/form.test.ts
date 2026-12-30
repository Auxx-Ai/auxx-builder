import { describe, expect, it } from 'vitest'
import type { PdfFormValue } from '../model/form'
import {
  FORM_FIELD_NAME_MESSAGE,
  FORM_VALUE_MESSAGE,
  resetPdfForm,
  setFormValueMutation,
  setPdfFormValue,
} from './form'
import { runPdfCommand } from './history'
import { markupHistory } from './test-fixtures'

describe('form commands (pdf-forms.md F2, F3)', () => {
  it('sets a value per field, each one undo step', () => {
    const history = markupHistory()
    expect(history.document.records).not.toHaveProperty('formValues')
    expect(setPdfFormValue(history, 'owner.name', 'Ann').status).toBe('committed')
    expect(setPdfFormValue(history, 'agree', true).status).toBe('committed')
    expect(setPdfFormValue(history, 'kind', { radio: 'new' }).status).toBe('committed')
    expect(setPdfFormValue(history, 'trades', ['a', 'b']).status).toBe('committed')
    expect(setPdfFormValue(history, 'owner.name', 'Bea').status).toBe('committed')
    expect(history.document.records.formValues).toEqual({
      'owner.name': 'Bea',
      agree: true,
      kind: { radio: 'new' },
      trades: ['a', 'b'],
    })
    history.undo()
    expect(history.document.records.formValues?.['owner.name']).toBe('Ann')
    history.undo()
    history.undo()
    history.undo()
    expect(history.document.records.formValues).toEqual({ 'owner.name': 'Ann' })
    history.undo()
    expect(history.document.records).not.toHaveProperty('formValues')
    history.redo()
    expect(history.document.records.formValues).toEqual({ 'owner.name': 'Ann' })
  })

  it('clearing a field is an override with an empty value', () => {
    const history = markupHistory()
    expect(setPdfFormValue(history, 'notes', '').status).toBe('committed')
    expect(setPdfFormValue(history, 'agree', false).status).toBe('committed')
    expect(setPdfFormValue(history, 'trades', []).status).toBe('committed')
    expect(history.document.records.formValues).toEqual({ notes: '', agree: false, trades: [] })
  })

  it('setting the current override changes nothing', () => {
    const history = markupHistory()
    setPdfFormValue(history, 'name', 'Ann')
    setPdfFormValue(history, 'trades', ['a', 'b'])
    setPdfFormValue(history, 'kind', { radio: 'new' })
    const before = history.document
    for (const [name, value] of [
      ['name', 'Ann'],
      ['trades', ['a', 'b']],
      ['kind', { radio: 'new' }],
    ] as [string, PdfFormValue][])
      expect(setPdfFormValue(history, name, value).status).toBe('no-change')
    expect(history.document).toEqual(before)
    // Undo goes back over the three real steps only.
    history.undo()
    history.undo()
    history.undo()
    expect(history.document.records).not.toHaveProperty('formValues')
  })

  it('keeps no reference to the caller’s value', () => {
    const history = markupHistory()
    const trades = ['a']
    const kind = { radio: 'new' }
    setPdfFormValue(history, 'trades', trades)
    setPdfFormValue(history, 'kind', kind)
    trades.push('b')
    kind.radio = 'renewal'
    expect(history.document.records.formValues).toEqual({ trades: ['a'], kind: { radio: 'new' } })
  })

  it('refuses a name or value a document cannot keep', () => {
    const history = markupHistory()
    expect(setPdfFormValue(history, '', 'x')).toMatchObject({
      status: 'rejected',
      errors: [FORM_FIELD_NAME_MESSAGE],
    })
    expect(setPdfFormValue(history, '__proto__', 'x')).toMatchObject({
      status: 'rejected',
      errors: [FORM_FIELD_NAME_MESSAGE],
    })
    expect(setPdfFormValue(history, 'a', 3 as unknown as PdfFormValue)).toMatchObject({
      status: 'rejected',
      errors: [FORM_VALUE_MESSAGE],
    })
    expect(
      runPdfCommand(history, setFormValueMutation('a', [1] as unknown as PdfFormValue)),
    ).toMatchObject({ status: 'rejected' })
    expect(history.document.records).not.toHaveProperty('formValues')
  })

  it('Reset form removes every override in one undo step', () => {
    const history = markupHistory()
    expect(resetPdfForm(history).status).toBe('no-change')
    setPdfFormValue(history, 'name', 'Ann')
    setPdfFormValue(history, 'agree', true)
    expect(resetPdfForm(history).status).toBe('committed')
    expect(history.document.records).not.toHaveProperty('formValues')
    expect(resetPdfForm(history).status).toBe('no-change')
    history.undo()
    expect(history.document.records.formValues).toEqual({ name: 'Ann', agree: true })
  })
})
