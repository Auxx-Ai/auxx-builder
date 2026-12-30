import { describe, expect, it } from 'vitest'
import { fileWidgetId } from '../forms/adopt'
import { documentForm } from '../forms/document-form'
import { testFileForm } from '../forms/form-test-fixtures'
import type { PdfFormValue } from '../model/form'
import type { PdfFormFieldRecord } from '../model/owned-form'
import {
  addFormWidgetMutation,
  createFormFieldMutation,
  deleteFormFieldsMutation,
  deleteFormWidgetsMutation,
  FORM_GROUP_VALUES_MESSAGE,
  FORM_NAME_TAKEN_MESSAGE,
  FORM_TAB_ORDER_MESSAGE,
  FORM_WIDGET_LOCKED_MESSAGE,
  type FormAuthoringContext,
  formFieldReadMessage,
  groupFormRadiosMutation,
  newFormField,
  renameFormFieldMutation,
  setFormTabOrderMutation,
  splitFormWidgetsMutation,
  ungroupFormRadiosMutation,
  updateFormFieldsMutation,
  updateFormWidgetsMutation,
} from './form-authoring'
import { setFormValueMutation } from './form'
import { type PdfHistory, runPdfCommand } from './history'
import { deletePagesMutation } from './pages'
import { markupHistory } from './test-fixtures'

const setValue = (history: PdfHistory, name: string, value: PdfFormValue) =>
  expect(runPdfCommand(history, setFormValueMutation(name, value)).status).toBe('committed')

let n = 0
const context = (): FormAuthoringContext => ({ fileFields: testFileForm(), newId: () => `r${++n}` })
const BOX = { minX: 100, minY: 100, maxX: 150, maxY: 106 }

const form = (history: PdfHistory) => history.document.records.form!
const field = (history: PdfHistory, name: string): PdfFormFieldRecord =>
  form(history).fields.find((f) => f.name === name)!

/** A history whose form is owned: the file's adopted by a first command. */
function owned(): PdfHistory {
  const history = markupHistory()
  const ctx = context()
  const text = newFormField({ kind: 'text', pageId: 'page-1', box: BOX }, [], ctx.newId)
  expect(runPdfCommand(history, createFormFieldMutation(text, ctx)).status).toBe('committed')
  return history
}

describe('form authoring commands (pdf-form-authoring.md, FA-a)', () => {
  it('adopts the file form with the first change, one undo step back to the file’s', () => {
    const history = markupHistory()
    setValue(history, 'project', 'Typed')
    const ctx = context()
    const text = newFormField({ kind: 'text', pageId: 'page-1', box: BOX }, ['project'], ctx.newId)
    expect(text.name).toBe('Text1')
    expect(runPdfCommand(history, createFormFieldMutation(text, ctx)).status).toBe('committed')
    expect(form(history).fields.map((f) => f.name)).toEqual(['project', 'kind', 'trades', 'Text1'])
    expect(form(history).tabOrder['page-1'].at(-1)).toBe(text.widgets[0].id)
    expect(history.document.records.formValues).toEqual({
      project: 'Typed',
      kind: { radio: 'new' },
      trades: ['el'],
    })
    history.undo()
    expect(history.document.records).not.toHaveProperty('form')
    expect(history.document.records.formValues).toEqual({ project: 'Typed' })
  })

  it('accepts the ids documentForm gave the file’s fields', () => {
    const history = markupHistory()
    const before = documentForm(history.document, null)
    expect(before.owned).toBe(false)
    const ctx = context()
    const widgetId = fileWidgetId('page-2', 'project', 1)
    expect(
      runPdfCommand(
        history,
        updateFormWidgetsMutation([{ id: widgetId, patch: { box: BOX } }], ctx),
      ).status,
    ).toBe('committed')
    const project = field(history, 'project')
    expect(project.widgets[1].box).toEqual(BOX)
    // Its file object is no longer as the file had it (FA19) — but only after adoption.
    expect(project.fileRef?.unchanged).toBe(true)
    runPdfCommand(
      history,
      updateFormWidgetsMutation([{ id: project.widgets[0].id, patch: { box: BOX } }]),
    )
    expect(field(history, 'project').fileRef?.unchanged).toBe(false)
  })

  it('refuses a name another field has', () => {
    const history = owned()
    const ctx = context()
    const again = newFormField(
      { kind: 'text', pageId: 'page-1', box: BOX, name: 'x' },
      [],
      ctx.newId,
    )
    again.name = 'project'
    expect(runPdfCommand(history, createFormFieldMutation(again, ctx))).toMatchObject({
      status: 'rejected',
    })
  })

  it('renames with the value moving in the same step, calculations following', () => {
    const history = owned()
    runPdfCommand(
      history,
      updateFormFieldsMutation([field(history, 'Text1').id], { calculate: 'project * 2' }),
    )
    setValue(history, 'project', '3')
    const id = field(history, 'project').id
    expect(runPdfCommand(history, renameFormFieldMutation(id, ' site.name ')).status).toBe(
      'committed',
    )
    expect(field(history, 'site.name').id).toBe(id)
    expect(history.document.records.formValues).toMatchObject({ 'site.name': '3' })
    expect(history.document.records.formValues).not.toHaveProperty('project')
    expect(field(history, 'Text1').calculate).toBe('[site.name] * 2')
    expect(runPdfCommand(history, renameFormFieldMutation(id, 'kind'))).toMatchObject({
      status: 'rejected',
      errors: [FORM_NAME_TAKEN_MESSAGE],
    })
    history.undo()
    expect(field(history, 'project').id).toBe(id)
  })

  it('joins a field by name when asked, and splits boxes off again', () => {
    const history = owned()
    const text1 = field(history, 'Text1')
    setValue(history, 'Text1', 'gone')
    expect(
      runPdfCommand(history, renameFormFieldMutation(text1.id, 'project', { join: true })).status,
    ).toBe('committed')
    expect(field(history, 'project').widgets).toHaveLength(3)
    expect(history.document.records.formValues).not.toHaveProperty('Text1')
    const moved = text1.widgets[0].id
    expect(
      runPdfCommand(history, splitFormWidgetsMutation([moved], undefined, context())).status,
    ).toBe('committed')
    expect(field(history, 'project_2').widgets.map((w) => w.id)).toEqual([moved])
    expect(field(history, 'project').widgets).toHaveLength(2)
    const all = field(history, 'project').widgets.map((w) => w.id)
    expect(runPdfCommand(history, splitFormWidgetsMutation(all))).toMatchObject({
      status: 'rejected',
    })
  })

  it('joining a checkbox into a radio group gives it its own value', () => {
    const history = owned()
    const ctx = context()
    const check = newFormField(
      { kind: 'checkbox', pageId: 'page-1', box: BOX, onValue: 'new' },
      ['project', 'kind', 'trades', 'Text1'],
      ctx.newId,
    )
    runPdfCommand(history, createFormFieldMutation(check, ctx))
    runPdfCommand(history, renameFormFieldMutation(check.id, 'kind', { join: true }))
    expect(field(history, 'kind').widgets.map((w) => w.onValue)).toEqual([
      'new',
      'new_2',
      'Choice1',
      'new_3',
    ])
  })

  it('groups and ungroups radio buttons', () => {
    const history = owned()
    const ctx = context()
    const a = newFormField({ kind: 'checkbox', pageId: 'page-1', box: BOX }, ['x'], ctx.newId)
    const b = newFormField(
      { kind: 'checkbox', pageId: 'page-2', box: BOX, name: 'b' },
      ['x'],
      ctx.newId,
    )
    runPdfCommand(history, createFormFieldMutation(a, ctx))
    runPdfCommand(history, createFormFieldMutation(b, ctx))
    const ids = [a.widgets[0].id, b.widgets[0].id]
    setValue(history, 'b', true)
    expect(runPdfCommand(history, groupFormRadiosMutation(ids))).toMatchObject({
      status: 'rejected',
      errors: [FORM_GROUP_VALUES_MESSAGE],
    })
    expect(runPdfCommand(history, groupFormRadiosMutation(ids, { force: true }, ctx)).status).toBe(
      'committed',
    )
    const group = field(history, 'Group1')
    expect(group.kind).toBe('radio')
    expect(group.widgets.map((w) => w.onValue)).toEqual(['Yes', 'Yes_2'])
    expect(form(history).fields.some((f) => f.name === 'Check1' || f.name === 'b')).toBe(false)
    expect(history.document.records.formValues).not.toHaveProperty('b')
    setValue(history, 'Group1', { radio: 'Yes_2' })
    expect(runPdfCommand(history, ungroupFormRadiosMutation(ids, ctx)).status).toBe('committed')
    expect(field(history, 'Group1').widgets.map((w) => w.id)).toEqual([ids[0]])
    expect(field(history, 'Group1_2').widgets.map((w) => w.id)).toEqual([ids[1]])
    expect(history.document.records.formValues).toMatchObject({ Group1_2: { radio: 'Yes_2' } })
    expect(history.document.records.formValues).not.toHaveProperty('Group1')
  })

  it('changes a radio button’s value with the group’s choice', () => {
    const history = owned()
    const kind = field(history, 'kind')
    runPdfCommand(
      history,
      updateFormWidgetsMutation([{ id: kind.widgets[0].id, patch: { onValue: 'fresh' } }]),
    )
    expect(history.document.records.formValues?.kind).toEqual({ radio: 'fresh' })
    expect(field(history, 'kind').defaultValue).toEqual({ radio: 'fresh' })
  })

  it('changes kinds, dropping parts and values that no longer suit', () => {
    const history = owned()
    const trades = field(history, 'trades')
    runPdfCommand(history, updateFormFieldsMutation([trades.id], { kind: 'text' }))
    expect(field(history, 'trades')).toMatchObject({ kind: 'text', text: { align: 'left' } })
    expect(field(history, 'trades')).not.toHaveProperty('choice')
    expect(history.document.records.formValues).not.toHaveProperty('trades')
    runPdfCommand(
      history,
      updateFormFieldsMutation([field(history, 'kind').id], { kind: 'checkbox' }),
    )
    expect(field(history, 'kind').kind).toBe('checkbox')
    expect(history.document.records.formValues).not.toHaveProperty('kind')
    expect(
      runPdfCommand(history, updateFormFieldsMutation([trades.id], { tooltip: 'T' })).status,
    ).toBe('committed')
    expect(
      runPdfCommand(history, updateFormFieldsMutation([trades.id], { tooltip: undefined })).status,
    ).toBe('committed')
    expect(field(history, 'trades')).not.toHaveProperty('tooltip')
  })

  it('refuses changes to a locked widget but its unlock', () => {
    const history = owned()
    const id = field(history, 'Text1').widgets[0].id
    runPdfCommand(history, updateFormWidgetsMutation([{ id, patch: { locked: true } }]))
    expect(
      runPdfCommand(history, updateFormWidgetsMutation([{ id, patch: { box: BOX } }])),
    ).toMatchObject({
      status: 'rejected',
      errors: [FORM_WIDGET_LOCKED_MESSAGE],
    })
    expect(runPdfCommand(history, deleteFormWidgetsMutation([id])).status).toBe('rejected')
    expect(
      runPdfCommand(history, updateFormWidgetsMutation([{ id, patch: { locked: false } }])).status,
    ).toBe('committed')
  })

  it('deletes boxes and fields with their values, never one a calculation reads', () => {
    const history = owned()
    const text1 = field(history, 'Text1')
    runPdfCommand(history, updateFormFieldsMutation([text1.id], { calculate: 'project + 1' }))
    expect(
      runPdfCommand(history, deleteFormFieldsMutation([field(history, 'project').id])),
    ).toMatchObject({
      status: 'rejected',
      errors: [formFieldReadMessage('project', 'Text1')],
    })
    const kind = field(history, 'kind')
    expect(runPdfCommand(history, deleteFormWidgetsMutation([kind.widgets[0].id])).status).toBe(
      'committed',
    )
    expect(field(history, 'kind').widgets).toHaveLength(2)
    expect(
      runPdfCommand(
        history,
        deleteFormWidgetsMutation(field(history, 'kind').widgets.map((w) => w.id)),
      ).status,
    ).toBe('committed')
    expect(form(history).fields.some((f) => f.name === 'kind')).toBe(false)
    expect(history.document.records.formValues).not.toHaveProperty('kind')
  })

  it('adds a radio button to its group', () => {
    const history = owned()
    const kind = field(history, 'kind')
    const ctx = context()
    const button = { ...kind.widgets[0], id: 'new-button', box: BOX, fileRef: undefined }
    delete button.fileRef
    runPdfCommand(history, addFormWidgetMutation(kind.id, button, ctx))
    expect(field(history, 'kind').widgets.at(-1)?.onValue).toBe('new_3')
  })

  it('sets the Tab order of a page', () => {
    const history = owned()
    const order = [...form(history).tabOrder['page-1']].reverse()
    expect(runPdfCommand(history, setFormTabOrderMutation('page-1', order)).status).toBe(
      'committed',
    )
    expect(form(history).tabOrder['page-1']).toEqual(order)
    expect(runPdfCommand(history, setFormTabOrderMutation('page-1', order.slice(1)))).toMatchObject(
      {
        status: 'rejected',
        errors: [FORM_TAB_ORDER_MESSAGE],
      },
    )
  })

  it('Delete pages takes the boxes on them, and fields left empty', () => {
    const history = owned()
    expect(runPdfCommand(history, deletePagesMutation(['page-2'])).status).toBe('committed')
    expect(field(history, 'project').widgets.map((w) => w.pageId)).toEqual(['page-1'])
    expect(form(history).fields.some((f) => f.name === 'trades')).toBe(false)
    expect(form(history).tabOrder).not.toHaveProperty('page-2')
    expect(history.document.records.formValues).not.toHaveProperty('trades')
  })
})
