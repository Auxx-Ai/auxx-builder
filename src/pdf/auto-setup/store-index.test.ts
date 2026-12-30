/**
 * Auto-setup on a project's sheets tab: the index read through the sheet store and joined under the
 * tab's page ids, the steps chosen by the store's capabilities (SG3: no labels or bookmarks), rows
 * for loaded sheets only, a mixed Apply that succeeds, a recompute on a sheet file's index write,
 * and an unchanged recompute that keeps its setup.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { memoryDrawingIndexStore } from '../../persistence/drawing-index-store'
import { sheetFilePageId } from '../../persistence/sheet-file-ref'
import { configureDrawingIndex } from '../drawing-index/cache'
import { DocumentIndexReader } from '../drawing-index/index-view'
import { PASS_VERSIONS } from '../drawing-index/passes'
import { pageRegions, pageScaleOf } from '../measure/regions'
import { sha } from '../store/project-test-fixtures'
import { levelMergeOffer } from './level-merge-offer'
import { autoSetupMutation, autoSetupOf, loadAutoSetup, sameAutoSetup } from './model'
import { autoSetupStepsFor } from './step'
import { AUTO_SETUP_STEPS } from './steps'
import {
  autoSetupFileKeys,
  autoSetupIndexOf,
  loadedPageIds,
  watchAutoSetupWrites,
} from './store-index'
import { type ScaledSheetFile, scaledSheetsProject, writeScaledSheetFile } from './test-fixtures'

const QUARTER = '1/4" = 1\'-0"'
const HALF = '1/2" = 1\'-0"'

const FILES: ScaledSheetFile[] = [
  // A plan and a detail at another scale: a page scale and a scale region.
  { hash: sha(11), number: 'A-101', scale: QUARTER, views: [QUARTER, HALF] },
  { hash: sha(12), number: 'A-102', scale: HALF, views: [HALF] },
  // Not loaded: no rows, nothing refused.
  { hash: sha(13), number: 'A-103', scale: QUARTER, views: [QUARTER] },
]
const page = (file: ScaledSheetFile) => sheetFilePageId(file.hash, 0)

afterEach(() => configureDrawingIndex(null))

async function loadedTab() {
  const index = memoryDrawingIndexStore()
  configureDrawingIndex(index)
  for (const file of FILES) await writeScaledSheetFile(index, file)
  const fixture = scaledSheetsProject(FILES)
  await fixture.store.ready
  await fixture.store.load(['sheet-A-101', 'sheet-A-102'])
  return { ...fixture, index }
}

async function setupOf(
  store: Awaited<ReturnType<typeof loadedTab>>['store'],
  reader?: DocumentIndexReader,
) {
  const view = store.viewOf()
  const index = await autoSetupIndexOf(view, store, reader ?? null)
  const data = await loadAutoSetup(
    view,
    index,
    { sheets: () => store },
    {
      capabilities: store.capabilities,
    },
  )
  return {
    view,
    index,
    setup: autoSetupOf({ document: view, index, data, capabilities: store.capabilities }),
  }
}

describe('Auto-setup through a project’s sheet store (SG-4)', () => {
  it('reads the loaded sheets’ own files, rows naming the tab’s pages', async () => {
    const { store, index: indexStore } = await loadedTab()
    const { view, index } = await setupOf(store)
    expect([...(loadedPageIds(view) ?? [])].sort()).toEqual([page(FILES[0]), page(FILES[1])].sort())
    expect(index.documentId).toBe(view.documentId)
    expect(index.sheets?.map((sheet) => [sheet.pageId, sheet.scale])).toEqual([
      [page(FILES[0]), QUARTER],
      [page(FILES[1]), HALF],
    ])
    // A reader kept across reads: the same reads give the same index (nothing computed again).
    const reader = new DocumentIndexReader(indexStore)
    const kept = await autoSetupIndexOf(view, store, reader)
    expect(await autoSetupIndexOf(view, store, reader)).toBe(kept)
  })

  it('leaves labels and bookmarks out by the store’s capabilities', async () => {
    const { store } = await loadedTab()
    const { setup } = await setupOf(store)
    expect(setup.steps.map((step) => step.kind)).toEqual(['page-scales', 'scale-regions', 'links'])
    expect(autoSetupStepsFor(AUTO_SETUP_STEPS).map((step) => step.kind)).toContain('labels')
    expect(autoSetupMutation(setup, { steps: ['labels'] })).toBe('Auto-setup has nothing to apply.')
  })

  it('gives rows for loaded sheets only, and Apply writes them in one step', async () => {
    const { store } = await loadedTab()
    const { setup } = await setupOf(store)
    const scales = setup.steps.find((step) => step.kind === 'page-scales')!
    expect(scales.rows.map((row) => [row.pageId, row.kind, row.suggestion])).toEqual([
      [page(FILES[0]), 'add', '1/4″ = 1′-0″'],
      [page(FILES[1]), 'add', '1/2″ = 1′-0″'],
    ])
    const regions = setup.steps.find((step) => step.kind === 'scale-regions')!
    expect(regions.rows.map((row) => [row.pageId, row.kind])).toEqual([[page(FILES[0]), 'add']])
    const plan = autoSetupMutation(setup)
    if (typeof plan === 'string') throw new Error(plan)
    const done = store.run(plan.mutate, { label: 'Auto-setup' })
    expect(done.status).toBe('committed')
    const after = store.viewOf()
    expect(pageScaleOf(after, page(FILES[0]))?.autoSetup).toBeTruthy()
    expect(pageScaleOf(after, page(FILES[1]))).toBeTruthy()
    expect(pageRegions(after, page(FILES[0]))).toHaveLength(1)
    // Computed again: nothing left to add.
    const again = (await setupOf(store)).setup
    expect(again.steps.find((step) => step.kind === 'page-scales')!.rows).toEqual([])
  })

  it('counts the pages the index reads, the loaded sheets, not the tab’s (SG-13)', async () => {
    const { store } = await loadedTab()
    const { view, setup } = await setupOf(store)
    expect(view.pages.length).toBe(3)
    expect(setup.pageCount).toBe(2)
    // No sheet loaded: nothing read, and nothing to read.
    const empty = scaledSheetsProject(FILES)
    await empty.store.ready
    const none = await autoSetupIndexOf(empty.store.viewOf(), empty.store, null)
    expect([none.indexedPages, none.pageCount]).toEqual([0, 0])
  })

  it('an unchanged recompute keeps its setup', async () => {
    const { store } = await loadedTab()
    const first = (await setupOf(store)).setup
    const second = (await setupOf(store)).setup
    expect(second).not.toBe(first)
    expect(sameAutoSetup(first, second)).toBe(true)
    await store.load(['sheet-A-103'])
    expect(sameAutoSetup(first, (await setupOf(store)).setup)).toBe(false)
  })

  it('computes again on a write for one of the loaded sheet files', async () => {
    const { store, index } = await loadedTab()
    const keys = autoSetupFileKeys(store, store.viewOf())
    expect([...keys].sort()).toEqual([FILES[0].hash, FILES[1].hash].sort())
    let changed = 0
    const stop = watchAutoSetupWrites(
      index,
      () => keys,
      () => changed++,
    )
    await writeScaledSheetFile(index, { ...FILES[1], views: [QUARTER] }, ['views'])
    expect(changed).toBe(1)
    // Another file (a sheet not loaded): no recompute.
    await index.put(
      { assetId: FILES[2].hash, sourceIndex: 0, pass: 'views', passVersion: PASS_VERSIONS.views },
      { basis: '', views: [] },
    )
    expect(changed).toBe(1)
    stop()
  })

  it('offers the levels of the tab’s own project (the store’s scope)', async () => {
    const { store, project } = await loadedTab()
    const read: string[] = []
    const library = {
      projectsContaining: async () => [],
      readProject: async (id: string) => {
        read.push(id)
        return project
      },
    }
    await levelMergeOffer(store.viewOf().documentId, {
      library,
      projectId: store.query.scope?.projectId ?? null,
    })
    expect(read).toEqual([project.documentId])
  })
})
