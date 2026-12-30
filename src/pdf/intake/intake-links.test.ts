/**
 * Links per sheet after intake: added sheets are linked before any alignment settles, a revised
 * sheet only after its own; a sheet naming another of the intake waits for that one's views; the
 * pieces are one undo step; a cancel stops; `autoLinks: false` runs none.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { memoryDrawingIndexStore } from '../../persistence/drawing-index-store'
import { createProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import type { ProjectSheet } from '../../persistence/project-register'
import { sheetFileDocumentId, sheetFilePageId } from '../../persistence/sheet-file-ref'
import { projectSheetsDocumentId } from '../../shell/project-sheets-route'
import { textRun } from '../drawing/test-fixtures'
import type { DrawingView } from '../drawing/views'
import { configureDrawingIndex, indexKey } from '../drawing-index/cache'
import { readCalloutCandidates } from '../drawing-index/callout-resolver'
import { PASS_VERSIONS, sheetContext, viewsBasis } from '../drawing-index/passes'
import type { PdfLinkMarkup } from '../links/commands'
import { memorySheetStorage } from '../store/project-memory-storage'
import { projectSetupFromProject } from '../store/project-setup'
import { createProjectSheetStore, type ProjectSheetStore } from '../store/project-store'
import { memorySetupSource } from '../store/project-test-fixtures'
import type { IntakeOutcome } from './intake'
import { type IntakeLinksProgress, linksAfterIntake, serialWork, sheetGates } from './intake-links'
import { sheetFileDocument } from './sheet-file'

const PROJECT = 'proj'
const SIZE = { widthMm: 914, heightMm: 610, rotation: 0 as const }
const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })
const sha = (letter: string) => `${letter.repeat(63)}1`
type IndexStore = ReturnType<typeof memoryDrawingIndexStore>

const sheetNamed = (number: string) =>
  ({
    sheetNumber: { text: number, boxMm: box(860, 95, 890, 110) },
    title: null,
    scale: null,
    confidence: 'high',
    titleBlockMm: box(780, 15, 900, 300),
  }) as unknown as Parameters<typeof viewsBasis>[0]

async function sheetFile(
  index: IndexStore,
  hash: string,
  number: string,
  callouts: readonly [text: string, x: number, y: number][] = [],
  views: readonly DrawingView[] | null = null,
) {
  const document = sheetFileDocument({
    sha256: hash,
    fileName: `${number}.pdf`,
    byteLength: 1,
    pages: [{ ...SIZE, label: number }],
  })
  const sheet = sheetNamed(number)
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
  if (views) await writeViews(index, hash, number, views)
}

const writeViews = (
  index: IndexStore,
  hash: string,
  number: string,
  views: readonly DrawingView[],
) =>
  index.put(
    { assetId: hash, sourceIndex: 0, pass: 'views', passVersion: PASS_VERSIONS.views },
    {
      basis: viewsBasis(sheetNamed(number)),
      views,
    },
  )

const registerSheet = (id: string, number: string, ...hashes: string[]): ProjectSheet => ({
  id,
  number,
  revisions: hashes.map((hash, i) => ({
    documentId: sheetFileDocumentId(hash),
    pageId: sheetFilePageId(hash, 0),
    sha256: hash,
    issueId: `issue-${i + 1}`,
  })),
})

const detail5 = {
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

/**
 * A bulletin: A-101 (calling out 5/A-501 and S-201), A-501 and S-201 (calling out A-101) added;
 * S-301 (calling out A-101) received again.
 */
async function bulletin(index: IndexStore, options: { a501Views?: boolean } = {}) {
  await sheetFile(index, sha('a'), 'A-101', [
    ['5/A-501', 100, 400],
    ['SEE S-201', 300, 400],
  ])
  await sheetFile(index, sha('b'), 'A-501', [], options.a501Views === false ? null : [detail5])
  await sheetFile(index, sha('c'), 'S-201', [['SEE A-101', 100, 200]])
  await sheetFile(index, sha('d'), 'S-301', [['SEE A-101', 100, 200]])
  await sheetFile(index, sha('f'), 'S-301', [['SEE A-101', 100, 200]])
  const sheets = [
    registerSheet('s-a101', 'A-101', sha('a')),
    registerSheet('s-a501', 'A-501', sha('b')),
    registerSheet('s-s201', 'S-201', sha('c')),
    registerSheet('s-s301', 'S-301', sha('d'), sha('f')),
  ]
  const files = (
    [
      ['s-a101', sha('a'), 'added'],
      ['s-a501', sha('b'), 'added'],
      ['s-s201', sha('c'), 'added'],
      ['s-s301', sha('f'), 'revised'],
    ] as const
  ).map(([sheetId, hash, action]) => ({
    kind: 'drawing',
    sha256: hash,
    result: {
      sheetId,
      sha256: hash,
      documentId: sheetFileDocumentId(hash),
      pageId: sheetFilePageId(hash, 0),
      action,
    },
  })) as unknown as IntakeOutcome['files']
  return { sheets, outcome: { files } }
}

function harness(sheets: ProjectSheet[], extra: Partial<ProjectDocument> = {}) {
  const project: ProjectDocument = {
    ...createProjectDocument({ name: 'Fig Street', documentId: PROJECT }),
    sheets,
    ...extra,
  }
  const store = createProjectSheetStore({
    projectId: PROJECT,
    documentId: projectSheetsDocumentId(PROJECT),
    project: () => project,
    setup: memorySetupSource(projectSetupFromProject(project)),
    storage: memorySheetStorage(),
    content: { readerOf: () => null },
    pageInfo: { pageInfo: () => SIZE },
    reindex: false,
  })
  return { store, project }
}

const links = (store: ProjectSheetStore) =>
  store.viewOf().records.markups.filter((m): m is PdfLinkMarkup => m.kind === 'link')
const onPage = (store: ProjectSheetStore, letter: string) =>
  links(store).filter((link) => link.pageId === sheetFilePageId(sha(letter), 0))

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

const until = async (condition: () => boolean) => {
  for (let i = 0; i < 400; i++) {
    if (condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('Timed out.')
}

describe('links per sheet after intake (WO8, WO-5)', () => {
  afterEach(() => configureDrawingIndex(null))

  it('links added sheets before any alignment settles, a revised one after its own, as one undo step', async () => {
    const index = memoryDrawingIndexStore()
    configureDrawingIndex(index)
    const { sheets, outcome } = await bulletin(index)
    const h = harness(sheets)
    const alignment = deferred()
    const aligned: string[][] = []
    const progress: IntakeLinksProgress[] = []
    const runs: (string | undefined)[] = []
    const run = h.store.run.bind(h.store)
    h.store.run = (mutate, options) => {
      runs.push(options?.mergeTag)
      return run(mutate, options)
    }
    const done = linksAfterIntake(
      {
        readProject: async () => h.project,
        openStore: () => h.store,
        makeStore: () => h.store,
        settled: async () => undefined,
        aligned: (shas) => {
          aligned.push([...shas])
          return alignment.promise
        },
        index,
        batchMs: 0,
        onProgress: (each) => progress.push(each),
      },
      PROJECT,
      outcome,
    )
    // Only the revised sheet's own alignment is asked for.
    await until(() => onPage(h.store, 'a').length === 2 && onPage(h.store, 'c').length === 1)
    expect(aligned).toEqual([[sha('f')]])
    expect(onPage(h.store, 'f')).toEqual([])
    expect(progress.at(-1)).toEqual({ linked: 3, waitingForViews: 0, waitingForCompare: 1 })
    alignment.resolve()
    const result = await done
    expect(onPage(h.store, 'f').map((link) => link.generated?.matchedText)).toEqual(['A-101'])
    expect(result).toMatchObject({ added: 4, updated: 0, choose: 0 })
    // Two pieces, one merge tag, one Batch Link run: one Undo takes all of it back.
    expect(runs.length).toBeGreaterThanOrEqual(2)
    expect(new Set(runs).size).toBe(1)
    expect(new Set(links(h.store).map((link) => link.generated?.batchLinkRunId)).size).toBe(1)
    h.store.undo()
    expect(links(h.store)).toEqual([])
    expect(h.store.canUndo).toBe(false)
  })

  it('waits for the views of the sheets a sheet names, and for its scale step', async () => {
    const index = memoryDrawingIndexStore()
    configureDrawingIndex(index)
    const { sheets, outcome } = await bulletin(index, { a501Views: false })
    const h = harness(sheets)
    const a501 = deferred()
    const scales = sheetGates()
    const done = linksAfterIntake(
      {
        readProject: async () => h.project,
        openStore: () => h.store,
        makeStore: () => h.store,
        settled: (shas) => (shas[0] === sha('b') ? a501.promise : Promise.resolve()),
        aligned: async () => undefined,
        scaled: scales.wait,
        exclusive: serialWork(),
        index,
        batchMs: 0,
      },
      PROJECT,
      outcome,
    )
    // No sheet before its scale step.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(links(h.store)).toEqual([])
    scales.open(['s-s201', 's-a101'])
    // S-201 names A-101 alone; A-101 names A-501, whose views are not in yet.
    await until(() => onPage(h.store, 'c').length === 1)
    expect(onPage(h.store, 'a')).toEqual([])
    await writeViews(index, sha('b'), 'A-501', [detail5])
    await until(() => onPage(h.store, 'a').length === 2)
    // The detail callout opens its view, read once the views were in.
    const detail = onPage(h.store, 'a').find((link) => link.generated?.matchedText === '5/A-501')!
    const action = detail.geometry.action
    expect(action.kind === 'document' && action.region?.from).toMatchObject({ detail: '5' })
    scales.openAll()
    a501.resolve()
    expect(await done).toMatchObject({ added: 4 })
  })

  it('stops at a cancel, keeping what it wrote', async () => {
    const index = memoryDrawingIndexStore()
    configureDrawingIndex(index)
    const { sheets, outcome } = await bulletin(index)
    const h = harness(sheets)
    const cancel = new AbortController()
    const alignment = deferred()
    const done = linksAfterIntake(
      {
        readProject: async () => h.project,
        openStore: () => h.store,
        makeStore: () => h.store,
        settled: async () => undefined,
        aligned: () => alignment.promise,
        index,
        batchMs: 0,
        signal: cancel.signal,
        onProgress: (each) => {
          if (each.linked) cancel.abort()
        },
      },
      PROJECT,
      outcome,
    )
    const result = await done
    alignment.resolve()
    expect(result).toMatchObject({ added: 3 })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(onPage(h.store, 'f')).toEqual([])
    expect(links(h.store)).toHaveLength(3)
  })

  it('runs none when the project turned them off', async () => {
    const index = memoryDrawingIndexStore()
    configureDrawingIndex(index)
    const { sheets, outcome } = await bulletin(index)
    const h = harness(sheets, { autoLinks: false })
    const result = await linksAfterIntake(
      {
        readProject: async () => h.project,
        openStore: () => h.store,
        makeStore: () => h.store,
        settled: async () => undefined,
        aligned: async () => undefined,
        index,
        batchMs: 0,
      },
      PROJECT,
      outcome,
    )
    expect(result).toBeNull()
    expect(links(h.store)).toEqual([])
  })
})
