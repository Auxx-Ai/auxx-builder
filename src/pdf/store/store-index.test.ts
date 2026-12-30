/**
 * The drawing index through the sheet store: `indexKeyOf`, `indexDocumentOf` and `indexOf` in both
 * stores. The file store keys and reads the PDF's own file as before; the project store keys each
 * page by its sheet file (SHA-256, `sourceIndex`) without opening it and reads one index per sheet
 * file, named by the register; the view's stand-in is never read. Twin sheets read the same entry
 * ids (R9), told apart by their pages (`pageEntryKey`).
 */
import { afterEach, describe, expect, it } from 'vitest'
import { memoryDrawingIndexStore } from '../../persistence/drawing-index-store'
import { createProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import type { ProjectSheet } from '../../persistence/project-register'
import { sheetFileDocumentId, sheetFilePageId } from '../../persistence/sheet-file-ref'
import { projectSheetsDocumentId } from '../../shell/project-sheets-route'
import { PdfHistory, runPdfCommand } from '../commands/history'
import type { DrawingView } from '../drawing/views'
import { configureDrawingIndex, storeIndexKey } from '../drawing-index/cache'
import {
  storedPageViews,
  storedPageViewsOf,
  storedSheetIndexOf,
} from '../drawing-index/callout-reading'
import { DocumentIndexReader, readDocumentIndex, readStoreIndex } from '../drawing-index/index-view'
import { PASS_VERSIONS, pageEntryKey, sheetContext, viewsBasis } from '../drawing-index/passes'
import { sheetFileDocument } from '../intake/sheet-file'
import type { PdfDocument } from '../model/document'
import { createFileSheetStore } from './file-store'
import { memorySheetStorage } from './project-memory-storage'
import { projectSetupFromProject } from './project-setup'
import { createProjectSheetStore } from './project-store'
import { memorySetupSource, sha } from './project-test-fixtures'
import { PROJECT_VIEW_SOURCE } from './project-view-source'
import { pageDocumentOf } from './store-index'
import { storeFixture } from './test-fixtures'

const PROJECT = 'proj'
const TAB = projectSheetsDocumentId(PROJECT)
const SIZE = { widthMm: 914, heightMm: 610, rotation: 0 as const }
const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })

type IndexStore = ReturnType<typeof memoryDrawingIndexStore>

const plan: DrawingView = {
  id: 'v1',
  number: '1',
  title: 'LEVEL 2 FRAMING PLAN',
  titleBoxMm: null,
  scale: null,
  boxMm: box(100, 100, 600, 500),
  rotation: 0,
  source: 'title',
  confidence: 'high',
} as unknown as DrawingView

/** A sheet file's sheet and views entries, as intake and the queue leave them. */
async function sheetFile(index: IndexStore, hash: string, number: string) {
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
    { assetId: hash, sourceIndex: 0, pass: 'views', passVersion: PASS_VERSIONS.views },
    { basis: viewsBasis(sheet), views: [plan] },
  )
}

const registerSheet = (id: string, number: string, hash: string): ProjectSheet => ({
  id,
  number,
  revisions: [
    {
      issueId: 'issue-1',
      documentId: sheetFileDocumentId(hash),
      pageId: sheetFilePageId(hash, 0),
      sha256: hash,
    },
  ],
})

/** Two twin floors (the same framing plan, so the same entry ids) and a sheet not indexed. */
async function twinProject(index: IndexStore) {
  await sheetFile(index, sha(1), 'S-102')
  await sheetFile(index, sha(2), 'S-103')
  const project: ProjectDocument = {
    ...createProjectDocument({ name: 'Fig Street', documentId: PROJECT }),
    sheets: [
      registerSheet('s-102', 'S-102', sha(1)),
      registerSheet('s-103', 'S-103', sha(2)),
      registerSheet('s-104', 'S-104', sha(3)),
    ],
  }
  const store = createProjectSheetStore({
    projectId: PROJECT,
    documentId: TAB,
    project: () => project,
    setup: memorySetupSource(projectSetupFromProject(project)),
    storage: memorySheetStorage(),
    content: { readerOf: () => null },
    pageInfo: { pageInfo: () => SIZE },
    reindex: false,
  })
  return { project, store }
}

const page = (hash: string) => sheetFilePageId(hash, 0)

afterEach(() => configureDrawingIndex(null))

describe('the file store’s index (SG-1)', () => {
  function fileStore(document: PdfDocument) {
    const history = new PdfHistory(document)
    return createFileSheetStore({
      document: () => history.currentDocument,
      reader: () => null,
      run: (mutate, options) => runPdfCommand(history, mutate, options),
    })
  }

  it('keys a page by the PDF’s own file and reads the PDF as before', async () => {
    const index = memoryDrawingIndexStore()
    configureDrawingIndex(index)
    const { document } = storeFixture()
    const store = fileStore(document)
    const second = document.pages[1]!
    const ref = { documentId: document.documentId, pageId: second.id }
    expect(store.indexKeyOf(ref)).toEqual({
      documentId: document.documentId,
      fileKey: document.source.assetId,
      sourceIndex: second.sourceIndex,
    })
    expect(store.indexKeyOf({ documentId: 'other', pageId: second.id })).toBeNull()
    expect(storeIndexKey(store, ref, 'views')).toEqual({
      assetId: document.source.assetId,
      sourceIndex: second.sourceIndex,
      pass: 'views',
      passVersion: PASS_VERSIONS.views,
    })
    expect(store.indexDocumentOf(ref)).toBe(store.viewOf())
    const [read] = await store.indexOf()
    expect(read).toEqual(await readDocumentIndex(document, index))
    expect(await store.indexOf([{ documentId: 'other', pageId: 'x' }])).toEqual([])
  })

  it('a document with no file of its own has no index key and no index', async () => {
    configureDrawingIndex(memoryDrawingIndexStore())
    const { document } = storeFixture()
    document.source.assetId = PROJECT_VIEW_SOURCE.assetId
    const store = fileStore(document)
    const ref = { documentId: document.documentId, pageId: document.pages[0]!.id }
    expect(store.indexKeyOf(ref)).toBeNull()
    expect(store.indexDocumentOf(ref)).toBeNull()
    expect(await store.indexOf()).toEqual([])
  })
})

describe('the project store’s index (SG-1)', () => {
  it('keys each page by its sheet file without opening it', async () => {
    const index = memoryDrawingIndexStore()
    configureDrawingIndex(index)
    const { store } = await twinProject(index)
    // Named by the tab (what a page view holds) or by the sheet file: the same key.
    for (const documentId of [TAB, sheetFileDocumentId(sha(2))])
      expect(store.indexKeyOf({ documentId, pageId: page(sha(2)) })).toEqual({
        documentId: sheetFileDocumentId(sha(2)),
        fileKey: sha(2),
        sourceIndex: 0,
      })
    expect(storeIndexKey(store, { documentId: TAB, pageId: page(sha(1)) }, 'sheet')?.assetId).toBe(
      sha(1),
    )
    expect(store.indexKeyOf({ documentId: TAB, pageId: 'nowhere' })).toBeNull()
    const document = store.indexDocumentOf({ documentId: TAB, pageId: page(sha(1)) })
    expect(document?.documentId).toBe(sheetFileDocumentId(sha(1)))
    expect(document?.pages.map((each) => each.id)).toEqual([page(sha(1))])
    // Made once: the same object again.
    expect(store.indexDocumentOf({ documentId: TAB, pageId: page(sha(1)) })).toBe(document)
  })

  it('reads one index per sheet file, named by the register; never the view’s', async () => {
    const index = memoryDrawingIndexStore()
    configureDrawingIndex(index)
    const { store } = await twinProject(index)
    const all = await store.indexOf()
    expect(all.map((each) => [each.documentId, each.name, each.state])).toEqual([
      [sheetFileDocumentId(sha(1)), 'S-102', 'partial'],
      [sheetFileDocumentId(sha(2)), 'S-103', 'partial'],
      [sheetFileDocumentId(sha(3)), 'S-104', 'none'],
    ])
    const [first, second] = all
    const view = (each: (typeof all)[number]) => each.sheets![0]!.views![0]!
    // R9: twin floors read the same entry ids; their pages tell them apart.
    expect(view(first!).entryId).toBe(view(second!).entryId)
    expect(first!.sheets![0]!.pageId).toBe(page(sha(1)))
    expect(pageEntryKey(first!.sheets![0]!.pageId, view(first!).entryId)).not.toBe(
      pageEntryKey(second!.sheets![0]!.pageId, view(second!).entryId),
    )
    // Some pages only; a reader kept across reads; the view's stand-in is never read.
    const reader = new DocumentIndexReader(index)
    const some = await reader.readStore(store, [{ documentId: TAB, pageId: page(sha(2)) }])
    expect(some.map((each) => each.documentId)).toEqual([sheetFileDocumentId(sha(2))])
    expect(await reader.readStore(store, [{ documentId: TAB, pageId: page(sha(2)) }])).toEqual(some)
    expect(
      (await readStoreIndex(store, index, [{ documentId: TAB, pageId: page(sha(1)) }]))[0]?.name,
    ).toBe('S-102')
    expect(await index.entries(PROJECT_VIEW_SOURCE.assetId)).toEqual([])
  })

  it('reads a page’s sheet index and views in its own file, by the tab’s ref', async () => {
    const index = memoryDrawingIndexStore()
    configureDrawingIndex(index)
    const { store } = await twinProject(index)
    const ref = { documentId: TAB, pageId: page(sha(2)) }
    expect(await storedPageViewsOf(store, ref)).toEqual({ sheet: 'S-103', views: [plan] })
    expect((await storedSheetIndexOf(store, ref))?.sheets[0]?.sheetNumber?.text).toBe('S-103')
    expect(await storedPageViewsOf(store, { documentId: TAB, pageId: page(sha(3)) })).toBeNull()
    // The view itself reads nothing: its stand-in has no key.
    expect(await storedPageViews(store.viewOf(), page(sha(2)))).toBeNull()
  })
})

describe('a page’s real document (SG-3)', () => {
  it('is the PDF in the file store and the sheet file in the project store', async () => {
    const { document } = storeFixture()
    const history = new PdfHistory(document)
    const file = createFileSheetStore({
      document: () => history.currentDocument,
      reader: () => null,
      run: (mutate, options) => runPdfCommand(history, mutate, options),
    })
    expect(pageDocumentOf(file, document.pages[1]!.id)).toBe(document.documentId)
    expect(pageDocumentOf(file, 'nowhere')).toBeNull()
    const { store } = await twinProject(memoryDrawingIndexStore())
    expect(pageDocumentOf(store, page(sha(2)))).toBe(sheetFileDocumentId(sha(2)))
    expect(pageDocumentOf(store, null)).toBeNull()
  })
})
