/**
 * Edits on sheets not loaded: a command writing on a sheet not loaded loads it, then applies as one
 * undo step; a single PDF's commands run once.
 */
import { describe, expect, it } from 'vitest'
import type { PdfDocument } from '../model/document'
import { projectFixture, SHEETS } from './project-test-fixtures'
import { runAfterLoading, runOrLoad } from './run-loading'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { createFileSheetStore } from './file-store'
import { storeFixture } from './test-fixtures'

async function tab() {
  const fixture = await projectFixture()
  const store = fixture.open()
  await store.ready
  await store.load([SHEETS.a])
  const template = store.viewOf().records.markups.find((markup) => markup.kind !== 'zone')!
  const onS201 = (candidate: PdfDocument) => {
    candidate.records.markups.push({ ...template, id: 'copied', pageId: 'page-2' })
  }
  return { store, onS201 }
}

describe('runOrLoad', () => {
  it('loads the sheets a command writes on, then commits it once', async () => {
    const { store, onS201 } = await tab()
    const run = runOrLoad(store, onS201, { label: 'Copy' })
    expect('pending' in run).toBe(true)
    if (!('pending' in run)) return
    expect((await run.pending).status).toBe('committed')
    expect(store.isLoaded(SHEETS.s)).toBe(true)
    expect(
      store
        .viewOf([{ documentId: '', pageId: 'page-2', sheetId: SHEETS.s }])
        .records.markups.some((m) => m.id === 'copied'),
    ).toBe(true)
    // One undo step takes it back.
    expect(store.undo()).toBe(true)
    expect(store.query.recordRefs({ ids: ['copied'] })).toEqual([])
  })

  it('answers at once when nothing is out of reach', async () => {
    const { store } = await tab()
    const run = runOrLoad(store, () => {
      throw new Error('Nothing to do.')
    })
    expect(run).toEqual({ result: { status: 'rejected', errors: ['Nothing to do.'] } })
    const { document } = storeFixture()
    const history = new PdfHistory(document)
    const file = createFileSheetStore({
      document: () => history.currentDocument,
      reader: () => null,
      run: (mutate, options) => runPdfCommand(history, mutate, options),
    })
    expect(runOrLoad(file, (candidate) => void (candidate.name = 'Run'))).toMatchObject({
      result: { status: 'committed' },
    })
  })

  it('keeps a refusal that loading does not change', async () => {
    const { store } = await tab()
    const refused = { status: 'rejected' as const, errors: ['No.'] }
    const mutate = () => {
      throw new Error('No.')
    }
    expect(await runAfterLoading(store, mutate, refused)).toBe(refused)
  })
})
