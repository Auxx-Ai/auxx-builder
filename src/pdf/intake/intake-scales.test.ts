/**
 * Scales set at intake: only the readings the steps rate unambiguous are written, as one project
 * step per batch, never over a scale set by hand, and started by the index store's write of a sheet
 * file's views entry.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MemoryDrawingIndexBackend,
  memoryDrawingIndexStore,
} from '../../persistence/drawing-index-store'
import { sheetFileDocumentId, sheetFilePageId } from '../../persistence/sheet-file-ref'
import { indexScaleOf, matchScaleInput } from '../auto-setup/steps/page-scales'
import {
  type ScaledSheetFile,
  scaledSheetFileReads,
  scaledSheetsProject,
  writeScaledSheetFile,
} from '../auto-setup/test-fixtures'
import { setScaleMutation } from '../commands/calibrations'
import { configureDrawingIndex } from '../drawing-index/cache'
import { pageRegions, pageScaleOf } from '../measure/regions'
import { PROJECT_VIEW_SOURCE } from '../store/project-view-source'
import { sha } from '../store/project-test-fixtures'
import type { IntakeOutcome } from './intake'
import { INTAKE_SCALES_LABEL, scalesAfterIntake, setClearScales } from './intake-scales'
import { indexSheetFileAtIntake } from './sheet-index-at-intake'

// A sheet file's `/VP` by its first byte: 1, one scale twice; 2, two scales.
vi.mock('../../integrations/pdf/viewports', async (importOriginal) => {
  const vp = (ratio: number) => ({ name: null, bbox: null, ratioText: null, ratio, unit: 'ft' })
  return {
    ...(await importOriginal<object>()),
    readPdfViewports: async (bytes: Uint8Array) =>
      bytes[0] === 1 ? [[vp(48), vp(48)]] : bytes[0] === 2 ? [[vp(48), vp(96)]] : [],
  }
})

const QUARTER = '1/4" = 1\'-0"'
const HALF = '1/2" = 1\'-0"'

const CLEAR: ScaledSheetFile = {
  hash: sha(31),
  number: 'A-101',
  scale: QUARTER,
  views: [QUARTER, HALF],
}
// "As indicated": the largest view's scale is a guess.
const GUESS: ScaledSheetFile = {
  hash: sha(32),
  number: 'A-102',
  scale: null,
  views: [HALF, QUARTER],
}
const LOW: ScaledSheetFile = { hash: sha(33), number: 'A-103', scale: QUARTER, confidence: 'low' }
const BY_HAND: ScaledSheetFile = { hash: sha(34), number: 'A-104', scale: QUARTER }
const FILES = [CLEAR, GUESS, LOW, BY_HAND]

const page = (file: ScaledSheetFile) => sheetFilePageId(file.hash, 0)
const sheetId = (file: ScaledSheetFile) => `sheet-${file.number}`

afterEach(() => configureDrawingIndex(null))

async function project(written: readonly ScaledSheetFile[] = FILES) {
  const index = memoryDrawingIndexStore()
  configureDrawingIndex(index)
  for (const file of written) await writeScaledSheetFile(index, file)
  const fixture = scaledSheetsProject(FILES)
  await fixture.store.ready
  // A scale set by hand on A-104.
  await fixture.store.load([sheetId(BY_HAND)])
  const fifty = matchScaleInput(indexScaleOf('1:50')!, undefined)
  expect(
    fixture.store.run(setScaleMutation({ kind: 'page' }, [page(BY_HAND)], fifty), {
      label: 'Scale',
    }).status,
  ).toBe('committed')
  return { ...fixture, index }
}

const outcomeOf = (files: readonly ScaledSheetFile[]): Pick<IntakeOutcome, 'files'> => ({
  files: files.map((file) => ({
    kind: 'drawing',
    result: {
      sha256: file.hash,
      sheetId: sheetId(file),
      action: 'added',
      documentId: sheetFileDocumentId(file.hash),
      pageId: page(file),
    },
  })) as unknown as IntakeOutcome['files'],
})

describe('scales set at intake (SG-5)', () => {
  it('writes only clear readings, never over a scale set by hand, in one step', async () => {
    const { store, project: doc } = await project()
    const runs: string[] = []
    const run = store.run.bind(store)
    store.run = (mutate, options) => {
      runs.push(options?.label ?? '')
      return run(mutate, options)
    }
    const scaled = await setClearScales(store, doc, FILES.map(sheetId))
    expect(scaled).toBe(1)
    expect(runs).toEqual([INTAKE_SCALES_LABEL])
    const view = store.viewOf()
    expect(pageScaleOf(view, page(CLEAR))?.autoSetup).toBeTruthy()
    expect(pageRegions(view, page(CLEAR))).toHaveLength(1)
    expect(pageScaleOf(view, page(GUESS))).toBeNull()
    expect(pageRegions(view, page(GUESS))).toHaveLength(0)
    expect(pageScaleOf(view, page(LOW))).toBeNull()
    // Set by hand: kept.
    const kept = pageScaleOf(view, page(BY_HAND))
    expect(kept?.autoSetup).toBeUndefined()
    expect(kept?.ratio).toBeCloseTo(50)
    // Run again: nothing clear is left, nothing is written.
    expect(await setClearScales(store, doc, FILES.map(sheetId))).toBe(0)
    expect(runs).toEqual([INTAKE_SCALES_LABEL, INTAKE_SCALES_LABEL])
  })

  it('writes a batch in pieces that yield, the same scales as one run and one undo step (IR-5)', async () => {
    const { store, project: doc } = await project()
    const tags: (string | undefined)[] = []
    const run = store.run.bind(store)
    store.run = (mutate, options) => {
      tags.push(options?.mergeTag)
      return run(mutate, options)
    }
    const deps = {
      readProject: async () => doc,
      openStore: () => store,
      makeStore: () => store,
      settled: async () => undefined,
      batchMs: 0,
      sheetsPerStep: 1,
    }
    expect(await scalesAfterIntake(deps, doc.documentId, outcomeOf(FILES))).toBe(1)
    // A store run per sheet, under one merge tag; the readings are those of one run.
    expect(tags).toHaveLength(FILES.length)
    expect(new Set(tags).size).toBe(1)
    const view = store.viewOf()
    expect(pageScaleOf(view, page(CLEAR))?.autoSetup).toBeTruthy()
    expect(pageRegions(view, page(CLEAR))).toHaveLength(1)
    expect(pageScaleOf(view, page(GUESS))).toBeNull()
    expect(pageScaleOf(view, page(LOW))).toBeNull()
    expect(pageScaleOf(view, page(BY_HAND))?.autoSetup).toBeUndefined()
    // One undo takes the batch back; the scale set by hand before it stays.
    store.undo()
    expect(pageScaleOf(store.viewOf(), page(CLEAR))).toBeNull()
    expect(pageScaleOf(store.viewOf(), page(BY_HAND))?.ratio).toBeCloseTo(50)
  })

  it('leaves the page scale of a sheet intake carried over alone and counts it (WO-2)', async () => {
    const { store, project: doc } = await project()
    const outcome = outcomeOf([CLEAR, GUESS])
    outcome.files[0]!.scaleCarried = true
    const deps = {
      readProject: async () => doc,
      openStore: () => store,
      makeStore: () => store,
      settled: async () => undefined,
      batchMs: 0,
    }
    // A-101 would be given its clear reading; carried, it is only counted.
    expect(await scalesAfterIntake(deps, doc.documentId, outcome)).toBe(1)
    expect(pageScaleOf(store.viewOf(), page(CLEAR))).toBeNull()
  })

  it('stops before the next piece when cancelled (IR-5)', async () => {
    const { store, project: doc } = await project()
    const cancel = new AbortController()
    let runs = 0
    const run = store.run.bind(store)
    store.run = (mutate, options) => {
      runs++
      cancel.abort()
      return run(mutate, options)
    }
    const total = await scalesAfterIntake(
      {
        readProject: async () => doc,
        openStore: () => store,
        makeStore: () => store,
        // The queue never settles: a cancel does not wait for it.
        settled: () => new Promise(() => {}),
        batchMs: 0,
        sheetsPerStep: 1,
        signal: cancel.signal,
      },
      doc.documentId,
      // A-102 first (nothing clear): A-101's piece never runs.
      outcomeOf([GUESS, CLEAR]),
    )
    expect(total).toBe(0)
    expect(runs).toBe(1)
    expect(pageScaleOf(store.viewOf(), page(CLEAR))).toBeNull()
  })

  it('starts from the index store’s write of a sheet file’s views entry', async () => {
    // A-101's views are in already; A-102's sheet only.
    const later: ScaledSheetFile = { ...CLEAR, hash: sha(35), number: 'A-105' }
    const index = memoryDrawingIndexStore()
    configureDrawingIndex(index)
    await writeScaledSheetFile(index, CLEAR)
    await writeScaledSheetFile(index, later, ['sheet'])
    const fixture = scaledSheetsProject([CLEAR, later])
    let settle = () => {}
    const settled = new Promise<void>((resolve) => (settle = resolve))
    const batches: string[][] = []
    const done = scalesAfterIntake(
      {
        readProject: async () => fixture.project,
        openStore: () => fixture.store,
        makeStore: () => {
          throw new Error('The open tab’s store is used.')
        },
        settled: () => settled,
        index,
        batchMs: 0,
      },
      fixture.project.documentId,
      outcomeOf([CLEAR, later]),
    )
    const run = fixture.store.run.bind(fixture.store)
    fixture.store.run = (mutate, options) => {
      batches.push([...fixture.store.viewOf().pages.map((each) => each.id)])
      return run(mutate, options)
    }
    await vi.waitFor(() => expect(pageScaleOf(fixture.store.viewOf(), page(CLEAR))).toBeTruthy())
    expect(pageScaleOf(fixture.store.viewOf(), page(later))).toBeNull()
    // The queue writes A-105's views: its batch.
    await writeScaledSheetFile(index, later, ['views'])
    await vi.waitFor(() => expect(pageScaleOf(fixture.store.viewOf(), page(later))).toBeTruthy())
    settle()
    expect(await done).toBe(2)
    expect(batches).toHaveLength(2)
  })

  it('waits for a revised sheet’s alignment, so its earlier scale follows first and none collides', async () => {
    const fixture = scaledSheetsProject([CLEAR])
    const index = memoryDrawingIndexStore()
    configureDrawingIndex(index)
    await writeScaledSheetFile(index, CLEAR)
    let align = () => {}
    const aligned = new Promise<void>((resolve) => (align = resolve))
    const asked: string[][] = []
    const outcome = outcomeOf([CLEAR])
    for (const file of outcome.files) file.result!.action = 'revised'
    const done = scalesAfterIntake(
      {
        readProject: async () => fixture.project,
        openStore: () => fixture.store,
        makeStore: () => fixture.store,
        settled: async () => undefined,
        aligned: (shas) => {
          asked.push([...shas])
          return aligned
        },
        index,
        batchMs: 0,
      },
      fixture.project.documentId,
      outcome,
    )
    await vi.waitFor(() => expect(asked).toEqual([[CLEAR.hash]]))
    expect(pageScaleOf(fixture.store.viewOf(), page(CLEAR))).toBeNull()
    align()
    expect(await done).toBe(1)
    expect(pageScaleOf(fixture.store.viewOf(), page(CLEAR))?.autoSetup).toBeTruthy()
  })

  it('takes the views intake’s own linework pass wrote before it started (perf/sheet-parse-once)', async () => {
    const backend = new MemoryDrawingIndexBackend()
    const index = memoryDrawingIndexStore(backend)
    configureDrawingIndex(index)
    await writeScaledSheetFile(index, CLEAR, ['sheet'])
    // Intake's pass writes the views (keyed by the file's SHA-256) inside `runIntake`, before
    // `scalesAfterIntake` listens: the first sweep takes them.
    const { document, sheet, views } = scaledSheetFileReads(CLEAR)
    const { left } = await indexSheetFileAtIntake(
      document,
      new Uint8Array(1),
      [{ sheet, runs: [] }],
      { layouts: [], sheets: [{ ...sheet, pageId: document.pages[0]!.id, number: 1 }] },
      {
        run: async () => ({
          pages: [{ sourceIndex: 0, views: { value: views }, preview: null, lineworkError: null }],
        }),
      },
    )
    expect(left).not.toContain('views')
    const fixture = scaledSheetsProject([CLEAR])
    const total = await scalesAfterIntake(
      {
        readProject: async () => fixture.project,
        openStore: () => fixture.store,
        makeStore: () => fixture.store,
        settled: async () => undefined,
        index,
        batchMs: 0,
      },
      fixture.project.documentId,
      outcomeOf([CLEAR]),
    )
    expect(total).toBe(1)
    expect(pageScaleOf(fixture.store.viewOf(), page(CLEAR))?.autoSetup).toBeTruthy()
    // Every entry is the sheet file's, none under the project view's stand-in asset.
    const assets = new Set([...backend.entries.values()].map(({ meta }) => meta.assetId))
    expect(assets).toEqual(new Set([CLEAR.hash]))
    expect(assets.has(PROJECT_VIEW_SOURCE.assetId)).toBe(false)
  })

  it('writes in a store made for the batch when no tab is open, and nothing for unchanged sheets', async () => {
    const { project: doc } = await project([CLEAR])
    const made = scaledSheetsProject(FILES)
    let flushed = 0
    const flush = made.store.flush.bind(made.store)
    made.store.flush = () => {
      flushed++
      return flush()
    }
    const total = await scalesAfterIntake(
      {
        readProject: async () => doc,
        makeStore: () => made.store,
        settled: async () => undefined,
        batchMs: 0,
      },
      doc.documentId,
      outcomeOf([CLEAR]),
    )
    expect(total).toBe(1)
    expect(flushed).toBe(1)
    expect(
      await scalesAfterIntake(
        {
          readProject: async () => doc,
          makeStore: () => made.store,
          settled: async () => undefined,
        },
        doc.documentId,
        { files: [] },
      ),
    ).toBe(0)
  })

  it('sets scales from the largest view or `/VP` when the readings agree (L1, SG-13)', async () => {
    const files: ScaledSheetFile[] = [
      // Every scaled view names one scale.
      { hash: sha(41), number: 'A-201', scale: null, views: [QUARTER, QUARTER] },
      // One view, read clearly.
      { hash: sha(42), number: 'A-202', scale: null, views: [HALF] },
      // One view, read with low confidence.
      { hash: sha(43), number: 'A-203', scale: null, views: [HALF], viewConfidence: 'low' },
      // No scale in the index: the file's `/VP` gives one scale twice, or two.
      { hash: sha(44), number: 'A-204', scale: null },
      { hash: sha(45), number: 'A-205', scale: null },
    ]
    const index = memoryDrawingIndexStore()
    configureDrawingIndex(index)
    for (const file of files) await writeScaledSheetFile(index, file)
    const { store, project: doc, storage } = scaledSheetsProject(files)
    await storage.putSheetFile('proj', sha(44), new Blob([new Uint8Array([1])]))
    await storage.putSheetFile('proj', sha(45), new Blob([new Uint8Array([2])]))
    expect(await setClearScales(store, doc, files.map(sheetId))).toBe(3)
    const view = store.viewOf()
    const ratio = (file: ScaledSheetFile) => pageScaleOf(view, page(file))?.ratio ?? null
    expect(files.map(ratio)).toEqual([48, 24, null, 48, null])
  })
})
