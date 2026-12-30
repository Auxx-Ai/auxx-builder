/**
 * Links made by themselves: after an intake the callouts of the sheets taken in become link markups
 * with no Batch Link run, as one undo step of the project's store; choose rows are left; links
 * drawn by hand and locked links are untouched; a binding taken in later links the first one's
 * callouts to it; a re-run after a bulletin moves links to the current revision; the project's
 * setting turns it off.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { memoryDrawingIndexStore } from '../../persistence/drawing-index-store'
import { createProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import type { ProjectSheet } from '../../persistence/project-register'
import { sheetFileDocumentId, sheetFilePageId } from '../../persistence/sheet-file-ref'
import { ensureLinksLayer } from '../commands/layers'
import { addMarkupsMutation } from '../commands/markups'
import { projectSheetsDocumentId } from '../../shell/project-sheets-route'
import { linksStep } from '../auto-setup/steps/links'
import type { AutoSetupEnvironment } from '../auto-setup/step'
import { testIndex } from '../auto-setup/test-fixtures'
import { textRun } from '../drawing/test-fixtures'
import type { DrawingView } from '../drawing/views'
import { configureDrawingIndex, indexKey } from '../drawing-index/cache'
import { readCalloutCandidates } from '../drawing-index/callout-resolver'
import { PASS_VERSIONS, sheetContext, viewsBasis } from '../drawing-index/passes'
import { sheetFileDocument } from '../intake/sheet-file'
import { newLinkMarkup, type PdfLinkMarkup } from '../links/commands'
import type { PdfDocument } from '../model/document'
import { memorySheetStorage } from '../store/project-memory-storage'
import { projectSetupFromProject } from '../store/project-setup'
import { createProjectSheetStore, type ProjectSheetStore } from '../store/project-store'
import { memorySetupSource } from '../store/project-test-fixtures'
import {
  AUTO_LINKS_LABEL,
  autoLinkAfterIntake,
  autoLinkSheets,
  headlessProjectStore,
  sheetsNamingSheets,
} from './auto-links'
import { sheetsCalloutReading } from './sheets-callout-reading'

const PROJECT = 'proj'
const SIZE = { widthMm: 914, heightMm: 610, rotation: 0 as const }
const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })
// Never the project view's stand-in asset (`'a'.repeat(64)`), which no index key may use.
const sha = (letter: string) => `${letter.repeat(63)}1`

type IndexStore = ReturnType<typeof memoryDrawingIndexStore>

/** A sheet file as intake and the queue leave it: its sheet and callouts entries, views if any. */
async function sheetFile(
  index: IndexStore,
  hash: string,
  number: string,
  callouts: readonly [text: string, x: number, y: number][] = [],
  views: readonly DrawingView[] | null = null,
): Promise<PdfDocument> {
  const document = sheetFileDocument({
    sha256: hash,
    fileName: `${number}.pdf`,
    byteLength: 1,
    pages: [{ ...SIZE, label: number }],
  })
  const sheet = {
    sheetNumber: { text: number, boxMm: box(860, 95, 890, 110) },
    title: null,
    scale: null,
    confidence: 'high',
    titleBlockMm: box(780, 15, 900, 300),
  } as Parameters<typeof viewsBasis>[0]
  await index.put(
    { assetId: hash, sourceIndex: 0, pass: 'sheet', passVersion: PASS_VERSIONS.sheet },
    { context: sheetContext(hash, document.pages), sheet, layout: null },
  )
  await index.put(
    indexKey(document, document.pages[0].id, 'callouts')!,
    readCalloutCandidates(
      callouts.map(([text, x, y]) => textRun(text, x, y)),
      0,
    ),
  )
  if (views)
    await index.put(
      { assetId: hash, sourceIndex: 0, pass: 'views', passVersion: PASS_VERSIONS.views },
      { basis: viewsBasis(sheet), views },
    )
  return document
}

const registerSheet = (id: string, number: string, ...hashes: string[]): ProjectSheet => ({
  id,
  number,
  revisions: hashes.map((hash, i) => ({
    documentId: sheetFileDocumentId(hash),
    pageId: sheetFilePageId(hash, 0),
    sha256: hash,
    issueId: i ? `issue-${i + 1}` : 'issue-1',
    ...(i ? { revision: String(i) } : {}),
  })),
})

const detail5: DrawingView = {
  id: 'v1',
  number: '5',
  title: 'WALL SECTION',
  titleBoxMm: null,
  scale: null,
  boxMm: box(100, 100, 300, 250),
  rotation: 0,
  source: 'title',
  confidence: 'high',
} as unknown as DrawingView

/** Binding 1: A-101 calls out 5/A-501 and S-201 (and M-301, not in the project yet). */
async function bindingOne(index: IndexStore) {
  await sheetFile(index, sha('a'), 'A-101', [
    ['5/A-501', 100, 400],
    ['SEE S-201', 300, 400],
    ['SEE M-301', 500, 400],
  ])
  await sheetFile(index, sha('b'), 'A-501', [], [detail5])
  await sheetFile(index, sha('c'), 'S-201', [['SEE A-101', 100, 200]])
  return [
    registerSheet('s-a101', 'A-101', sha('a')),
    registerSheet('s-a501', 'A-501', sha('b')),
    registerSheet('s-s201', 'S-201', sha('c')),
  ]
}

function harness(sheets: ProjectSheet[]) {
  let project: ProjectDocument = {
    ...createProjectDocument({ name: 'Fig Street', documentId: PROJECT }),
    sheets,
  }
  const storage = memorySheetStorage()
  const open = () =>
    createProjectSheetStore({
      projectId: PROJECT,
      documentId: projectSheetsDocumentId(PROJECT),
      project: () => project,
      setup: memorySetupSource(projectSetupFromProject(project)),
      storage,
      content: { readerOf: () => null },
      pageInfo: { pageInfo: () => SIZE },
      reindex: false,
    })
  const store = open()
  return {
    store,
    storage,
    project: () => project,
    setProject(next: Partial<ProjectDocument>) {
      project = { ...project, ...next }
    },
    open,
  }
}

const links = (store: ProjectSheetStore) =>
  store.viewOf().records.markups.filter((m): m is PdfLinkMarkup => m.kind === 'link')

const target = (link: PdfLinkMarkup) => {
  const action = link.geometry.action
  return action.kind === 'document' ? action.documentId : action.kind
}

describe('links made by themselves after intake (SR-9)', () => {
  afterEach(() => configureDrawingIndex(null))

  it('links an intake’s callouts with no Batch Link run, as one undo step', async () => {
    const index = memoryDrawingIndexStore()
    configureDrawingIndex(index)
    const h = harness(await bindingOne(index))
    const result = await autoLinkAfterIntake(
      { readProject: async () => h.project(), openStore: () => h.store, makeStore: () => h.store },
      {
        projectId: PROJECT,
        results: ['s-a101', 's-a501', 's-s201'].map((sheetId) => ({ sheetId, action: 'added' })),
      },
    )
    expect(result).toMatchObject({ added: 3, updated: 0, choose: 0 })
    const made = links(h.store)
    expect(made.map((link) => [link.pageId, link.generated?.matchedText, target(link)])).toEqual([
      [sheetFilePageId(sha('a'), 0), '5/A-501', sheetFileDocumentId(sha('b'))],
      [sheetFilePageId(sha('a'), 0), 'S-201', sheetFileDocumentId(sha('c'))],
      [sheetFilePageId(sha('c'), 0), 'A-101', sheetFileDocumentId(sha('a'))],
    ])
    // The detail callout opens its view on A-501 (its views were in), not the page.
    const action = made[0].geometry.action
    expect(action.kind === 'document' && action.region?.from).toMatchObject({ detail: '5' })
    // One undo step takes the whole run back.
    expect(h.store.canUndo).toBe(true)
    h.store.undo()
    expect(links(h.store)).toEqual([])
    expect(h.store.canUndo).toBe(false)
    expect(AUTO_LINKS_LABEL).toBe('Link callouts')
  })

  it('links in pieces that yield, the same links as one run and one undo step (IR-5)', async () => {
    const index = memoryDrawingIndexStore()
    configureDrawingIndex(index)
    const sheets = await bindingOne(index)
    const ids = sheets.map((sheet) => sheet.id)
    const whole = harness(sheets)
    await autoLinkSheets(whole.store, whole.project(), ids)
    const pieces = harness(sheets)
    const runs: (string | undefined)[] = []
    const run = pieces.store.run.bind(pieces.store)
    pieces.store.run = (mutate, options) => {
      runs.push(options?.mergeTag)
      return run(mutate, options)
    }
    const result = await autoLinkSheets(pieces.store, pieces.project(), ids, { sheetsPerStep: 1 })
    expect(result).toMatchObject({ added: 3, updated: 0, choose: 0 })
    // A store run per sheet, all under one merge tag.
    expect(runs).toHaveLength(3)
    expect(new Set(runs).size).toBe(1)
    const made = (store: ProjectSheetStore) =>
      links(store).map((link) => [
        link.pageId,
        link.generated?.matchedText,
        target(link),
        link.geometry.action.kind === 'document' ? link.geometry.action.region?.from : null,
      ])
    expect(made(pieces.store)).toEqual(made(whole.store))
    // One Batch Link run id across the pieces, and one undo takes them all back.
    expect(new Set(links(pieces.store).map((link) => link.generated?.batchLinkRunId)).size).toBe(1)
    pieces.store.undo()
    expect(links(pieces.store)).toEqual([])
    expect(pieces.store.canUndo).toBe(false)
  })

  it('stops before its next piece when cancelled, keeping what it wrote (IR-5)', async () => {
    const index = memoryDrawingIndexStore()
    configureDrawingIndex(index)
    const sheets = await bindingOne(index)
    const h = harness(sheets)
    const cancel = new AbortController()
    const run = h.store.run.bind(h.store)
    h.store.run = (mutate, options) => {
      cancel.abort()
      return run(mutate, options)
    }
    const result = await autoLinkSheets(
      h.store,
      h.project(),
      sheets.map((sheet) => sheet.id),
      { sheetsPerStep: 1, signal: cancel.signal },
    )
    // A-101's piece only: S-201's callout to it is never linked.
    expect(result).toMatchObject({ added: 2, sheets: 1 })
    expect(links(h.store).map((link) => link.generated?.matchedText)).toEqual(['5/A-501', 'S-201'])
  })

  it('leaves callouts naming several sheets for Auto-setup', async () => {
    const index = memoryDrawingIndexStore()
    configureDrawingIndex(index)
    await sheetFile(index, sha('a'), 'A-101', [['SEE A-201', 100, 400]])
    await sheetFile(index, sha('b'), 'A-201')
    await sheetFile(index, sha('c'), 'A-201')
    const h = harness([
      registerSheet('s-a101', 'A-101', sha('a')),
      registerSheet('s-a201', 'A-201', sha('b')),
      registerSheet('s-a201b', 'A-201', sha('c')),
    ])
    const result = await autoLinkSheets(h.store, h.project(), ['s-a101'])
    expect(result).toMatchObject({ added: 0, updated: 0, choose: 1 })
    expect(links(h.store)).toEqual([])
    expect(h.store.canUndo).toBe(false)
  })

  it('never touches a link drawn by hand, nor a locked one; moves the others to a new revision', async () => {
    const index = memoryDrawingIndexStore()
    configureDrawingIndex(index)
    const sheets = await bindingOne(index)
    const h = harness(sheets)
    // A link drawn by hand over A-101's "SEE S-201".
    const { reading } = await sheetsCalloutReading(sheets, new Set(['s-a101']))
    const page = sheetFilePageId(sha('a'), 0)
    const callout = reading.callouts.get(page)!.find((c) => c.reference === 'S-201')!
    await h.store.load(['s-a101'])
    const drawn = h.store.run((candidate, base) => {
      const link = newLinkMarkup(
        page,
        { shape: 'rectangle', box: structuredClone(callout.hotspot) },
        { kind: 'page', pageId: page },
        { id: 'hand-1', author: 'me', now: '2026-10-23T00:00:00.000Z' },
      )
      const layerId = ensureLinksLayer(candidate)
      addMarkupsMutation([{ ...link, layerId }])(candidate, base)
    })
    expect(drawn).toMatchObject({ status: 'committed' })
    await autoLinkSheets(h.store, h.project(), ['s-a101', 's-s201'])
    expect(
      links(h.store).map((link) => [link.id === 'hand-1', link.generated?.matchedText]),
    ).toEqual([
      [true, undefined],
      [false, '5/A-501'],
      [false, 'A-101'],
    ])
    // Lock S-201's link to A-101; then a bulletin revises A-501 and A-101.
    const locked = links(h.store).find((link) => link.generated?.matchedText === 'A-101')!
    h.store.run((candidate) => {
      const markup = candidate.records.markups.find((m) => m.id === locked.id)!
      markup.locked = true
    })
    await sheetFile(index, sha('d'), 'A-501', [], [detail5])
    await sheetFile(index, sha('e'), 'A-101', [
      ['5/A-501', 100, 400],
      ['SEE S-201', 300, 400],
    ])
    h.setProject({
      sheets: [
        registerSheet('s-a101', 'A-101', sha('a'), sha('e')),
        registerSheet('s-a501', 'A-501', sha('b'), sha('d')),
        sheets[2]!,
      ],
    })
    const rerun = await autoLinkSheets(h.store, h.project(), ['s-s201'])
    expect(rerun).toMatchObject({ added: 0, updated: 0 })
    const after = links(h.store).find((link) => link.id === locked.id)!
    expect(target(after)).toBe(sheetFileDocumentId(sha('a')))
    // The revised A-101 gets its links on the new revision; the hand link stays on the old one.
    const revised = await autoLinkSheets(h.store, h.project(), ['s-a101'])
    expect(revised.added).toBe(2)
    const onNew = links(h.store).filter((link) => link.pageId === sheetFilePageId(sha('e'), 0))
    expect(onNew.map(target)).toEqual([
      sheetFileDocumentId(sha('d')),
      sheetFileDocumentId(sha('c')),
    ])
    expect(links(h.store).some((link) => link.id === 'hand-1')).toBe(true)
  })

  it('links the first binding’s callouts to a binding taken in later', async () => {
    const index = memoryDrawingIndexStore()
    configureDrawingIndex(index)
    const sheets = await bindingOne(index)
    const h = harness(sheets)
    const deps = {
      readProject: async () => h.project(),
      openStore: () => h.store,
      makeStore: () => h.store,
    }
    await autoLinkAfterIntake(deps, {
      projectId: PROJECT,
      results: sheets.map((sheet) => ({ sheetId: sheet.id, action: 'added' })),
    })
    expect(links(h.store).some((link) => link.generated?.matchedText === 'M-301')).toBe(false)
    // Binding 2 brings M-301: A-101's "SEE M-301" now resolves to it.
    await sheetFile(index, sha('f'), 'M-301')
    h.setProject({ sheets: [...sheets, registerSheet('s-m301', 'M-301', sha('f'))] })
    expect(await sheetsNamingSheets(h.project(), new Set(['s-m301']), new Set(), h.store)).toEqual([
      's-a101',
    ])
    const result = await autoLinkAfterIntake(deps, {
      projectId: PROJECT,
      results: [{ sheetId: 's-m301', action: 'added' }],
    })
    expect(result).toMatchObject({ added: 1, updated: 0 })
    const m301 = links(h.store).find((link) => link.generated?.matchedText === 'M-301')!
    expect(target(m301)).toBe(sheetFileDocumentId(sha('f')))
    expect(links(h.store)).toHaveLength(4)
  })

  it('writes nothing with the project’s setting off', async () => {
    const index = memoryDrawingIndexStore()
    configureDrawingIndex(index)
    const h = harness(await bindingOne(index))
    h.setProject({ autoLinks: false })
    const result = await autoLinkAfterIntake(
      { readProject: async () => h.project(), openStore: () => h.store, makeStore: () => h.store },
      { projectId: PROJECT, results: [{ sheetId: 's-a101', action: 'added' }] },
    )
    expect(result).toBeNull()
    expect(links(h.store)).toEqual([])
  })

  it('saves through a store made for the run when no tab is open', async () => {
    const index = memoryDrawingIndexStore()
    configureDrawingIndex(index)
    const h = harness(await bindingOne(index))
    const edits: string[] = []
    const result = await autoLinkAfterIntake(
      {
        readProject: async () => h.project(),
        openStore: () => null,
        makeStore: (project) =>
          headlessProjectStore(project, {
            storage: h.storage,
            async editProject(_id, label, change) {
              edits.push(label)
              const set = change(h.project())
              h.setProject(set)
              return { ok: true, changed: true, set, label }
            },
          }),
      },
      { projectId: PROJECT, results: [{ sheetId: 's-a101', action: 'added' }] },
    )
    // A-101's callouts, and S-201's naming the new A-101.
    expect(result).toMatchObject({ added: 3 })
    // The Links layer the first run seeds is one edit of the project document.
    expect(edits).toEqual([AUTO_LINKS_LABEL])
    const stored = await h.storage.getRecords(PROJECT, ['s-a101'])
    expect(
      stored
        .get('s-a101')
        ?.markups.map((m) => m as PdfLinkMarkup)
        .filter((m) => m.kind === 'link')
        .map((m) => m.generated?.matchedText),
    ).toEqual(['5/A-501', 'S-201'])
    // A tab opened afterwards shows them.
    const tab = h.open()
    await tab.load(['s-a101'])
    expect(links(tab)).toHaveLength(2)
  })

  it('gives Auto-setup’s links step its rows on the project’s sheets tab', async () => {
    const index = memoryDrawingIndexStore()
    configureDrawingIndex(index)
    const h = harness(await bindingOne(index))
    await h.store.load(['s-a101'])
    const view = h.store.viewOf()
    expect(view.documentId).toBe(projectSheetsDocumentId(PROJECT))
    const environment: AutoSetupEnvironment = {
      library: {
        projectsContaining: async () => [],
        readProject: async () => h.project(),
      } as unknown as AutoSetupEnvironment['library'],
      document: async () => null,
      register: async () => ({ projectId: PROJECT, sheets: h.project().sheets ?? [] }),
      // The tab's store names its project.
      sheets: () => h.store,
    }
    const data = await linksStep.load!({ document: view, index: testIndex(view), environment })
    const rows = linksStep.rows({ document: view, index: testIndex(view), data })
    // Only A-101's records are in the view: S-201 (not loaded) gets no rows.
    expect(rows.map((row) => [row.kind, row.payload.text])).toEqual([
      ['add', '5/A-501'],
      ['add', 'S-201'],
    ])
    const applied = h.store.run(
      linksStep.mutation(
        rows.map((row) => ({
          ...row,
          id: `links:${row.key}`,
          step: 'links' as const,
          ticked: true,
        })),
        { document: view, index: testIndex(view), data },
      ),
    )
    expect(applied).toMatchObject({ status: 'committed' })
    expect(links(h.store)).toHaveLength(2)
  })
})
