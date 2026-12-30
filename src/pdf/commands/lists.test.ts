import { describe, expect, it } from 'vitest'
import type { PdfMarkup } from '../model/markup'
import { fileSheetQuery } from '../store/file-query'
import { addPdfMarkupComment, deletePdfMarkupComment, editPdfMarkupComment } from './comments'
import { type PdfHistory, runPdfCommand } from './history'
import {
  addPdfMarkupLayer,
  deletePdfMarkupLayers,
  markupLayerDeleteRefusal,
  renamePdfMarkupLayer,
  setPdfMarkupLayersVisible,
  visibleMarkupLayerIds,
} from './layers'
import {
  addPdfMarkupStatus,
  deletePdfMarkupStatus,
  deleteStatusesMutation,
  markupStatusDeleteRefusal,
  renamePdfMarkupStatus,
} from './statuses'
import { updatePdfMarkups } from './markups'
import { renamePdfPage } from './rename'
import { markupHistory, T0, T1, testId, testLine } from './test-fixtures'

const at = { now: T1, newId: testId }
const markup = (history: PdfHistory, id: string) =>
  history.document.records.markups.find((item) => item.id === id) as PdfMarkup

function expectRefused(history: PdfHistory, run: () => { status: string }) {
  const before = structuredClone(history.document)
  const canUndo = history.canUndo
  expect(run().status).toBe('rejected')
  expect(history.document).toEqual(before)
  expect(history.canUndo).toBe(canUndo)
}

describe('comments', () => {
  it('adds, edits and deletes, each one undoable step that sets modifiedAt', () => {
    const history = markupHistory([testLine('a')])
    const { result, commentId } = addPdfMarkupComment(history, 'a', ' Bo ', 'First', at)
    expect(result.status).toBe('committed')
    expect(markup(history, 'a').comments).toEqual([
      { id: commentId, author: 'Bo', text: 'First', createdAt: T1 },
    ])
    expect(markup(history, 'a').modifiedAt).toBe(T1)
    const id = commentId as string
    expect(editPdfMarkupComment(history, 'a', id, 'Second', { author: 'Bo' }).status).toBe(
      'committed',
    )
    expect(markup(history, 'a').comments[0].text).toBe('Second')
    expect(deletePdfMarkupComment(history, 'a', id).status).toBe('committed')
    expect(markup(history, 'a').comments).toEqual([])
    history.undo()
    history.undo()
    expect(markup(history, 'a').comments[0].text).toBe('First')
    expect(markup(history, 'a').modifiedAt).toBe(T1)
    history.undo()
    expect(markup(history, 'a').modifiedAt).toBe(T0)
  })

  it('refuses empty text, another author, missing comments and locked markups', () => {
    const comments = [{ id: 'c', author: 'Bo', text: 'x', createdAt: T0 }]
    const history = markupHistory([
      { ...testLine('a'), comments },
      { ...testLine('l'), locked: true },
    ])
    expectRefused(history, () => addPdfMarkupComment(history, 'a', 'Bo', '  ', at).result)
    expectRefused(history, () => addPdfMarkupComment(history, 'a', ' ', 'x', at).result)
    expectRefused(history, () => addPdfMarkupComment(history, 'l', 'Bo', 'x', at).result)
    expectRefused(history, () => editPdfMarkupComment(history, 'a', 'c', 'y', { author: 'Al' }))
    expectRefused(history, () => deletePdfMarkupComment(history, 'a', 'c', { author: 'Al' }))
    expectRefused(history, () => deletePdfMarkupComment(history, 'a', 'zz'))
    expect(editPdfMarkupComment(history, 'a', 'c', 'x').status).toBe('no-change')
  })
})

describe('statuses', () => {
  it('adds and renames with unique names', () => {
    const history = markupHistory()
    const { result, statusId } = addPdfMarkupStatus(history, ' Review ', at)
    expect(result.status).toBe('committed')
    expect(history.document.markupStatuses.at(-1)).toEqual({ id: statusId, name: 'Review' })
    expectRefused(history, () => addPdfMarkupStatus(history, 'accepted', at).result)
    expectRefused(history, () => addPdfMarkupStatus(history, ' ', at).result)
    expect(renamePdfMarkupStatus(history, 'accepted', 'Approved').status).toBe('committed')
    expectRefused(history, () => renamePdfMarkupStatus(history, 'accepted', 'review'))
    expect(renamePdfMarkupStatus(history, 'accepted', 'approved').status).toBe('committed')
    history.undo()
    history.undo()
    history.undo()
    expect(history.document.markupStatuses).toHaveLength(5)
  })

  it('deletes only unseeded statuses not in use', () => {
    const history = markupHistory([{ ...testLine('a') }])
    const { statusId } = addPdfMarkupStatus(history, 'Review', at)
    const id = statusId as string
    // A panel counts the markups through the store's usage (every page).
    const uses = (statusId: string) =>
      fileSheetQuery(history.document).usage({ kind: 'status', id: statusId }).markupIds.length
    expect(markupStatusDeleteRefusal('none', uses('none'))).toMatch(/default/)
    expectRefused(history, () => deletePdfMarkupStatus(history, 'rejected'))
    updatePdfMarkups(history, ['a'], { statusId: id }, at)
    expect(uses(id)).toBe(1)
    expect(markupStatusDeleteRefusal(id, uses(id))).toMatch(/in use/)
    expectRefused(history, () => deletePdfMarkupStatus(history, id))
    updatePdfMarkups(history, ['a'], { statusId: 'none' }, at)
    expect(markupStatusDeleteRefusal(id, uses(id))).toBeNull()
    expect(deletePdfMarkupStatus(history, id).status).toBe('committed')
    expectRefused(history, () => deletePdfMarkupStatus(history, id))
  })

  it('deletes several statuses as one step, or none of them', () => {
    const history = markupHistory()
    const first = addPdfMarkupStatus(history, 'Review', at).statusId as string
    const second = addPdfMarkupStatus(history, 'On hold', at).statusId as string
    expectRefused(history, () =>
      runPdfCommand(history, deleteStatusesMutation([first, 'accepted'])),
    )
    expect(runPdfCommand(history, deleteStatusesMutation([first, second])).status).toBe('committed')
    expect(history.document.markupStatuses).toHaveLength(5)
    history.undo()
    expect(history.document.markupStatuses).toHaveLength(7)
  })
})

describe('layers', () => {
  it('adds, renames and switches visibility as undoable steps', () => {
    const history = markupHistory()
    const { layerId } = addPdfMarkupLayer(history, 'Review', at)
    const id = layerId as string
    expect(history.document.layers.at(-1)).toEqual({ id, name: 'Review', visible: true })
    expectRefused(history, () => addPdfMarkupLayer(history, 'MARKUPS', at).result)
    expect(renamePdfMarkupLayer(history, id, 'Notes').status).toBe('committed')
    expectRefused(history, () => renamePdfMarkupLayer(history, 'zz', 'X'))
    expect(setPdfMarkupLayersVisible(history, ['markups', id], false).status).toBe('committed')
    expect(visibleMarkupLayerIds(history.document).size).toBe(0)
    expect(setPdfMarkupLayersVisible(history, [id], false).status).toBe('no-change')
    expectRefused(history, () => setPdfMarkupLayersVisible(history, ['zz'], true))
    history.undo()
    expect([...visibleMarkupLayerIds(history.document)]).toEqual(['markups', id])
  })

  it('deletes layers in one step, moving their markups to the default layer', () => {
    const history = markupHistory([testLine('a'), testLine('b')])
    const review = addPdfMarkupLayer(history, 'Review', at).layerId as string
    const notes = addPdfMarkupLayer(history, 'Notes', at).layerId as string
    updatePdfMarkups(history, ['a'], { layerId: review }, at)
    expect(markupLayerDeleteRefusal('markups')).not.toBeNull()
    expectRefused(history, () => deletePdfMarkupLayers(history, ['markups']))
    expectRefused(history, () => deletePdfMarkupLayers(history, [review, 'zz']))
    expectRefused(history, () => deletePdfMarkupLayers(history, []))
    expect(deletePdfMarkupLayers(history, [review, notes]).status).toBe('committed')
    expect(history.document.layers.map((layer) => layer.id)).toEqual(['markups'])
    expect(markup(history, 'a').layerId).toBe('markups')
    history.undo()
    expect(history.document.layers.map((layer) => layer.id)).toEqual(['markups', review, notes])
    expect(markup(history, 'a').layerId).toBe(review)
  })
})

describe('page labels', () => {
  it('renames a page label, trimmed, as one undoable step', () => {
    const history = markupHistory()
    expect(renamePdfPage(history, 'page-2', '  A-101 ').status).toBe('committed')
    expect(history.document.pages[1].label).toBe('A-101')
    expect(history.undo()?.pages[1].label).toBe('2')
  })

  it('refuses a blank label, a label another page has and a missing page', () => {
    const history = markupHistory()
    expectRefused(history, () => renamePdfPage(history, 'page-2', '  '))
    expectRefused(history, () => renamePdfPage(history, 'page-2', ' 1 '))
    expectRefused(history, () => renamePdfPage(history, 'page-9', 'A'))
    expect(renamePdfPage(history, 'page-1', '1').status).not.toBe('rejected')
  })
})
