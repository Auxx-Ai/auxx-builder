/**
 * `SheetStore.createdMarkups` (missing store surface 6): of the markups a view gained, those the
 * store's history made. A project's sheet loading as it scrolls in makes none; a commit, Undo and
 * Redo do. A single PDF's view changes only by its history: every id.
 */
import { describe, expect, it } from 'vitest'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { deleteMarkupsMutation } from '../commands/markups'
import type { PdfDocument } from '../model/document'
import { createFileSheetStore } from './file-store'
import { projectFixture, SHEETS } from './project-test-fixtures'
import type { SheetStore } from './types'
import { storeFixture } from './test-fixtures'

/** A copy of the view's first measurement on `pageId` as a new markup `id`. */
const copyOn =
  (pageId: string, id: string) =>
  (draft: PdfDocument): void => {
    const source = draft.records.markups.find((m) => m.pageId === pageId && 'typeId' in m)!
    draft.records.markups.push({ ...structuredClone(source), id })
  }

const gainedIds = (store: SheetStore, before: PdfDocument) => {
  const had = new Set(before.records.markups.map((markup) => markup.id))
  return store
    .viewOf()
    .records.markups.filter((markup) => !had.has(markup.id))
    .map((markup) => markup.id)
}

describe('createdMarkups', () => {
  it('a project store: a sheet loading makes none; a commit, Undo and Redo do', async () => {
    const fixture = await projectFixture()
    const store = fixture.open()
    await store.ready
    await store.load([SHEETS.a])
    const before = store.viewOf()
    // S-201 scrolls in: its markups are new to the view, none made by the history.
    await store.load([SHEETS.s])
    const loaded = gainedIds(store, before)
    expect(loaded.length).toBeGreaterThan(0)
    expect(store.createdMarkups(loaded)).toEqual([])

    const loadedView = store.viewOf()
    expect(store.run(copyOn('page-2', 'made-1')).status).toBe('committed')
    expect(gainedIds(store, loadedView)).toEqual(['made-1'])
    expect(store.createdMarkups(['made-1', ...loaded])).toEqual(['made-1'])

    expect(store.undo()).toBe(true)
    expect(store.createdMarkups(['made-1'])).toEqual([])
    expect(store.redo()).toBe(true)
    expect(store.createdMarkups(['made-1'])).toEqual(['made-1'])
  })

  it('a project store: a loaded markup deleted and brought back by Undo was not made', async () => {
    const fixture = await projectFixture()
    const store = fixture.open()
    await store.ready
    await store.load([SHEETS.a])
    const first = store.viewOf().records.markups.find((m) => 'typeId' in m)!
    store.run(deleteMarkupsMutation([first.id]))
    store.undo()
    expect(store.viewOf().records.markups.some((m) => m.id === first.id)).toBe(true)
    expect(store.createdMarkups([first.id])).toEqual([])
  })

  it('a file store: every markup the document gained', () => {
    const { document } = storeFixture()
    const history = new PdfHistory(document)
    const store = createFileSheetStore({
      document: () => history.currentDocument,
      reader: () => null,
      run: (mutate, options) => runPdfCommand(history, mutate, options),
    })
    const before = store.viewOf()
    expect(store.run(copyOn('page-1', 'made-1')).status).toBe('committed')
    const gained = gainedIds(store, before)
    expect(gained).toEqual(['made-1'])
    expect(store.createdMarkups(gained)).toEqual(['made-1'])
  })
})
