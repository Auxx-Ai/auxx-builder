import { describe, expect, it } from 'vitest'
import { documentForm } from '../forms/document-form'
import { testFileForm, testFormIndex } from '../forms/form-test-fixtures'
import { documentFormTabStops, nextDocumentFormTabStop } from '../forms/tab-order'
import type { FormAuthoringContext } from './form-authoring'
import { setFormTabOrdersMutation } from './form-authoring'
import { sortFormTabOrderMutation } from './form-tab-order'
import { runPdfCommand } from './history'
import { markupHistory } from './test-fixtures'

let n = 0
const context = (): FormAuthoringContext => ({ fileFields: testFileForm(), newId: () => `t${++n}` })
const names = (history: ReturnType<typeof markupHistory>, pageId: string) => {
  const form = documentForm(history.document, null)
  return form.pageWidgets(pageId).map((entry) => entry.field.name)
}

describe('Sort by rows and columns as a command (FA33)', () => {
  it('adopts the file form and sorts its pages in one undoable step', () => {
    const history = markupHistory()
    const result = runPdfCommand(
      history,
      sortFormTabOrderMutation({ pageIds: ['page-1', 'page-2'] }, 'rows', context()),
    )
    expect(result.status).toBe('committed')
    expect(history.document.records.form).toBeDefined()
    // The hidden `secret` is not adopted; the radio row is above `project`.
    expect(names(history, 'page-1')).toEqual(['kind', 'kind', 'kind', 'project'])
    history.undo()
    expect(history.document.records).not.toHaveProperty('form')
  })

  it('sorts a selection across pages, resolving the file form ids after adoption', () => {
    const history = markupHistory()
    const file = documentForm(history.document, testFormIndex(testFileForm().fields))
    const all = ['page-1', 'page-2'].flatMap((pageId) =>
      file.pageWidgets(pageId).map((entry) => entry.widget.id),
    )
    const reversed = ['page-1', 'page-2'].map((pageId) => ({
      pageId,
      widgetIds: file
        .pageWidgets(pageId)
        .filter((entry) => !entry.widget.hidden)
        .map((entry) => entry.widget.id)
        .reverse(),
    }))
    expect(runPdfCommand(history, setFormTabOrdersMutation(reversed, context())).status).toBe(
      'committed',
    )
    expect(names(history, 'page-1')).toEqual(['kind', 'kind', 'project', 'kind'])
    expect(names(history, 'page-2')).toEqual(['trades', 'project'])
    const owned = documentForm(history.document, null)
    const selection = ['page-1', 'page-2'].flatMap((pageId) =>
      owned.pageWidgets(pageId).map((entry) => entry.widget.id),
    )
    expect(all.length).toBeGreaterThan(selection.length)
    expect(
      runPdfCommand(history, sortFormTabOrderMutation({ widgetIds: selection }, 'columns')).status,
    ).toBe('committed')
    // Columns: the wide text field starts at the left edge; each radio button is a column.
    expect(names(history, 'page-1')).toEqual(['project', 'kind', 'kind', 'kind'])
  })

  it('changes nothing when the order is already sorted', () => {
    const history = markupHistory()
    runPdfCommand(history, sortFormTabOrderMutation({ pageIds: ['page-1'] }, 'rows', context()))
    const before = history.document
    const again = runPdfCommand(history, sortFormTabOrderMutation({ pageIds: ['page-1'] }, 'rows'))
    expect(again.status).not.toBe('rejected')
    expect(history.document.records.form).toEqual(before.records.form)
  })
})

describe('fill Tab order of an owned form (FA33)', () => {
  it('follows the saved order, one stop per radio group', () => {
    const history = markupHistory()
    runPdfCommand(history, sortFormTabOrderMutation({ pageIds: ['page-1'] }, 'rows', context()))
    const form = documentForm(history.document, null)
    const pages = history.document.pages
    const stops = documentFormTabStops(pages, form).map((stop) => stop.field.name)
    expect(stops).toEqual(['kind', 'project', 'project', 'trades'])
    const first = nextDocumentFormTabStop(pages, form, null)
    expect(first?.field.name).toBe('kind')
    const kindSecond = form.pageWidgets('page-1')[1].widget.id
    // Another button of the group counts at its place: the next stop is `project`.
    expect(nextDocumentFormTabStop(pages, form, kindSecond)?.field.name).toBe('project')
    expect(nextDocumentFormTabStop(pages, form, first?.widget.id ?? null, true)?.field.name).toBe(
      'trades',
    )
  })
})
