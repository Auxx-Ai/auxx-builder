/**
 * The Drawing index's project source (SR18, `SR-B`): the register's drawing sheets at their current
 * revisions in register order, scoped (In view, On page), read from a sheet file's stored entries
 * by its key without opening the file, a member PDF's page left out, rows named by the register,
 * and the sheets not indexed yet.
 */
import { describe, expect, it } from 'vitest'
import { memoryDrawingIndexStore } from '../../persistence/drawing-index-store'
import type { ProjectSheet } from '../../persistence/project-register'
import { sheetFileDocumentId, sheetFilePageId } from '../../persistence/sheet-file-ref'
import { createPdfDocument } from '../model/factory'
import { sheetFileDocument } from '../intake/sheet-file'
import { DocumentIndexReader } from './index-view'
import { INDEX_PASSES, PASS_VERSIONS, sheetContext, viewsBasis, type IndexPass } from './passes'
import {
  namedProjectIndex,
  projectIndexDocuments,
  projectIndexPlace,
  projectIndexSheets,
  projectIndexText,
  PROJECT_INDEX,
  projectSheetDocument,
  scopedSheets,
  sheetFileIndexed,
  sheetOfPage,
  sheetsNotIndexed,
} from './project-source'

const sha = (c: string) => c.repeat(64)
const SHA_OLD = sha('a')
const SHA_NEW = sha('b')
const SHA_S = sha('c')
const SHA_SPEC = sha('d')

const fileRevision = (sha256: string, extra: object = {}) => ({
  documentId: sheetFileDocumentId(sha256),
  pageId: sheetFilePageId(sha256, 0),
  sha256,
  issueId: 'issue-1',
  ...extra,
})

const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })

/** A1.01 (two revisions, the current a sheet file), cover on a member PDF page, S1.01, a spec. */
const register = (): ProjectSheet[] => [
  {
    id: 's-a101',
    number: 'A1.01',
    title: 'FLOOR PLAN',
    revisions: [fileRevision(SHA_OLD), fileRevision(SHA_NEW, { revision: '1' })],
  },
  {
    id: 's-g001',
    number: 'G0.01',
    title: 'COVER',
    revisions: [{ issueId: 'issue-1', documentId: 'member-pdf', pageId: 'mp-2' }],
  },
  { id: 's-spec', number: '092900', kind: 'spec', revisions: [fileRevision(SHA_SPEC)] },
  { id: 's-s101', number: 'S1.01', revisions: [fileRevision(SHA_S)] },
]

const sheetRead = (number: string, title: string) => ({
  sheetNumber: { text: number, boxMm: box(800, 20, 880, 40) },
  title: { text: title, boxMm: box(800, 50, 880, 60) },
  scale: null,
  confidence: 'high' as const,
  titleBlockMm: box(780, 15, 900, 105),
})

const key = (assetId: string, sourceIndex: number, pass: IndexPass) => ({
  assetId,
  sourceIndex,
  pass,
  passVersion: PASS_VERSIONS[pass],
})

/** Every cheap pass of page 0 of sheet file `sha256` (read as `number`), at its real page size. */
async function seedSheetFile(
  store: ReturnType<typeof memoryDrawingIndexStore>,
  sha256: string,
  number: string,
  passes: readonly IndexPass[] = INDEX_PASSES,
) {
  // Written as intake and the queue write it: the file's own pages (A1, not the stand-in).
  const real = sheetFileDocument({
    sha256,
    fileName: 'x.pdf',
    byteLength: 1,
    pages: [{ widthMm: 841, heightMm: 594, rotation: 0 }],
  })
  const context = sheetContext(sha256, real.pages)
  const sheet = sheetRead(number, 'AS READ')
  const read = { pageId: real.pages[0].id, number: 1, ...sheet }
  for (const pass of passes) {
    const value =
      pass === 'sheet'
        ? { context, sheet, layout: null }
        : pass === 'views'
          ? {
              basis: viewsBasis(read),
              views: [
                {
                  id: 'v1',
                  number: '1',
                  title: 'LEVEL 1 FLOOR PLAN',
                  titleBoxMm: null,
                  scale: null,
                  boxMm: box(100, 100, 500, 400),
                  rotation: 0,
                  source: 'title',
                  confidence: 'high',
                },
              ],
            }
          : pass === 'tables'
            ? { basis: JSON.stringify(sheet.titleBlockMm), tables: [], ids: [] }
            : pass === 'tags'
              ? { pattern: 'p', tags: [] }
              : pass === 'callouts'
                ? { lines: [] }
                : { variants: {} }
    await store.put(key(sha256, 0, pass), value)
  }
}

describe('projectIndexSheets (SR18)', () => {
  it('lists the drawing sheets at their current revisions in register order, specs left out', () => {
    const sheets = projectIndexSheets({ sheets: register() })
    // G0.01's current revision is a member PDF's page: no project target.
    expect(sheets.map((sheet) => [sheet.number, sheet.documentId, sheet.sha256])).toEqual([
      ['A1.01', sheetFileDocumentId(SHA_NEW), SHA_NEW],
      ['S1.01', sheetFileDocumentId(SHA_S), SHA_S],
    ])
    expect(sheets.map((sheet) => sheet.rank)).toEqual([0, 3])
    expect(sheets[0].pageId).toBe(sheetFilePageId(SHA_NEW, 0))
  })

  it('narrows to the sheets In view (the scroll filter) and On page', () => {
    const sheets = projectIndexSheets({ sheets: register() })
    expect(scopedSheets(sheets, 'project', { inView: null, onPage: null })).toHaveLength(2)
    expect(
      scopedSheets(sheets, 'in-view', { inView: new Set(['s-s101', 's-a101']), onPage: null }).map(
        (sheet) => sheet.number,
      ),
    ).toEqual(['A1.01', 'S1.01'])
    // The scroll not known yet: the whole project.
    expect(scopedSheets(sheets, 'in-view', { inView: null, onPage: null })).toHaveLength(2)
    expect(
      scopedSheets(sheets, 'on-page', { inView: null, onPage: 's-s101' }).map((s) => s.number),
    ).toEqual(['S1.01'])
    expect(scopedSheets(sheets, 'on-page', { inView: null, onPage: null })).toEqual([])
    // On page of an earlier revision's page: its sheet.
    expect(sheetOfPage(register(), sheetFilePageId(SHA_OLD, 0))?.id).toBe('s-a101')
  })

  it('leaves out sheets whose current revision is a member PDF’s page (SG-21)', () => {
    const sheets: ProjectSheet[] = [
      { id: '1', number: 'A1', revisions: [{ issueId: 'issue-1', documentId: 'm', pageId: 'p1' }] },
      { id: '2', number: 'A2', revisions: [fileRevision(SHA_S)] },
    ]
    const documents = projectIndexDocuments(projectIndexSheets({ sheets }))
    expect(
      documents.map((each) => [each.documentId, each.sheets.map((sheet) => sheet.number)]),
    ).toEqual([[sheetFileDocumentId(SHA_S), ['A2']]])
  })
})

describe('reading the project’s sheets (SR18)', () => {
  it('reads a sheet file’s stored entries by its key without its page size, named by the register', async () => {
    const store = memoryDrawingIndexStore()
    await seedSheetFile(store, SHA_NEW, 'A-101 OLD')
    const [sheet] = projectIndexSheets({ sheets: register() })
    // Made without opening the file: the stand-in page size, not the file's.
    const document = projectSheetDocument(sheet)
    expect(document.pages[0].widthMm).not.toBe(841)
    const read = await new DocumentIndexReader(store).read(document)
    expect(read.state).toBe('current')
    const [documentOfSheet] = projectIndexDocuments([sheet])
    const index = namedProjectIndex(read, documentOfSheet)
    expect(index.name).toBe('A1.01 FLOOR PLAN')
    expect(index.sheets?.map((each) => [each.sheetNumber, each.title, each.discipline])).toEqual([
      ['A1.01', 'FLOOR PLAN', 'architectural'],
    ])
    expect(index.sheets?.[0].views?.map((view) => view.number)).toEqual(['1'])
    // The same read gives the same object (nothing computed from it again).
    expect(namedProjectIndex(read, documentOfSheet)).toBe(index)
  })

  it('names a view that carries a misread sheet title by the register; a view’s own title stays', async () => {
    const store = memoryDrawingIndexStore()
    await seedSheetFile(store, SHA_NEW, 'S2.B4')
    const [sheet] = projectIndexSheets({ sheets: register() })
    const read = await new DocumentIndexReader(store).read(projectSheetDocument(sheet))
    const seeded = read.sheets![0]
    const own = seeded.views![0]
    // A sheet file read alone: a label as its title, and the one view the page has carrying it.
    const carried = {
      ...own,
      number: null,
      title: 'PROJECT',
      kind: 'other' as const,
      planType: null,
      level: null,
    }
    const misread = { ...read, sheets: [{ ...seeded, title: 'PROJECT', views: [carried, own] }] }
    const [document] = projectIndexDocuments([
      { ...sheet, title: 'LEVEL B4 FRAMING PLAN - AREA A' },
    ])
    const [view, titled] = namedProjectIndex(misread, document).sheets![0].views!
    expect(view).toMatchObject({
      title: 'LEVEL B4 FRAMING PLAN - AREA A',
      kind: 'plan',
      planType: 'framing',
      level: 'LEVEL B4',
    })
    expect(titled).toBe(own)
  })

  it('takes no other file’s context for a library PDF (behaviour of PDFs unchanged)', async () => {
    const store = memoryDrawingIndexStore()
    await seedSheetFile(store, SHA_NEW, 'A-101')
    // A library document of the same file at another page size is another reading: not current.
    const library = createPdfDocument({
      documentId: 'pdf-1',
      assetId: SHA_NEW,
      fileName: 'a.pdf',
      byteLength: 1,
      pageCount: 1,
      pages: [{ sourceIndex: 0, widthMm: 914.4, heightMm: 609.6, rotation: 0 }],
    })
    const read = await new DocumentIndexReader(store).read(library)
    expect(read.sheets).toBeNull()
  })

  it('counts the sheets not indexed yet, and Analyze leaves out files the queue indexed', async () => {
    const store = memoryDrawingIndexStore()
    await seedSheetFile(store, SHA_NEW, 'A1.01')
    // S1.01: intake's passes only (sheet, tags, callouts).
    await seedSheetFile(store, SHA_S, 'S1.01', ['sheet', 'tags', 'callouts'])
    const sheets = projectIndexSheets({ sheets: register() })
    const reader = new DocumentIndexReader(store)
    const indexes = []
    for (const document of projectIndexDocuments(sheets)) {
      const sheet = document.sheets[0]
      const read = await reader.read(projectSheetDocument(sheet))
      indexes.push(namedProjectIndex(read, document))
    }
    expect(indexes.map((index) => index.state)).toEqual(['current', 'partial'])
    expect(sheetsNotIndexed(indexes)).toBe(1)
    // Documents of the scope not read are not indexed: an empty list is not a finished one.
    const expected = projectIndexDocuments(sheets)
    expect(sheetsNotIndexed(indexes, expected)).toBe(1)
    expect(sheetsNotIndexed([], expected)).toBe(expected.length)
    const queued = ['views', 'grids', 'levels', 'tables'] as const
    expect(await sheetFileIndexed(store, SHA_NEW, 0, queued)).toBe(true)
    expect(await sheetFileIndexed(store, SHA_S, 0, queued)).toBe(false)
  })

  it('shows a row’s place on the project tab, an earlier revision at the current one', () => {
    const sheets = register()
    const tab = 'sheets.p1'
    expect(
      projectIndexPlace(
        {
          documentId: sheetFileDocumentId(SHA_NEW),
          pageId: sheetFilePageId(SHA_NEW, 0),
          atMm: { x: 1, y: 2 },
        },
        tab,
        sheets,
      ),
    ).toEqual({ documentId: tab, pageId: sheetFilePageId(SHA_NEW, 0), atMm: { x: 1, y: 2 } })
    expect(
      projectIndexPlace(
        {
          documentId: sheetFileDocumentId(SHA_OLD),
          pageId: sheetFilePageId(SHA_OLD, 0),
          atMm: { x: 1, y: 2 },
        },
        tab,
        sheets,
      ),
    ).toEqual({ documentId: tab, pageId: sheetFilePageId(SHA_NEW, 0), atMm: null })
    const elsewhere = { documentId: 'other', pageId: 'p', atMm: null }
    expect(projectIndexPlace(elsewhere, tab, sheets)).toBe(elsewhere)
  })
})

describe('a sheet file read through a stand-in document (LR-6a)', () => {
  it('is the document intake makes, but for its revision', () => {
    const sha = 'c'.repeat(64)
    const made = (
      sheet: Parameters<typeof projectSheetDocument>[0],
      size: { widthMm: number; heightMm: number; rotation: number } | null,
    ) => {
      const page = size ?? PROJECT_INDEX.standInPage
      const { revisionId: _a, ...fast } = projectSheetDocument(sheet, size)
      const { revisionId: _b, ...full } = sheetFileDocument({
        sha256: sheet.sha256,
        fileName: `${sheet.number || sheet.sha256.slice(0, 12)}.pdf`,
        byteLength: 0,
        pages: Array.from({ length: sheet.sourceIndex + 1 }, () => ({
          widthMm: page.widthMm,
          heightMm: page.heightMm,
          rotation: page.rotation,
          ...(sheet.number ? { label: sheet.number } : {}),
        })),
        name: [sheet.number, sheet.title].filter(Boolean).join(' ') || 'Sheet',
      })
      return { fast, full }
    }
    for (const [sheet, size] of [
      [{ sha256: sha, number: 'A-101', title: 'FLOOR', sourceIndex: 0 }, null],
      [{ sha256: sha, number: 'S-2', title: null, sourceIndex: 2 }, null],
      [
        { sha256: sha, number: '', title: null, sourceIndex: 0 },
        { widthMm: 300, heightMm: 200, rotation: 450 },
      ],
    ] as const) {
      const { fast, full } = made(sheet, size)
      expect(fast).toEqual(full)
    }
    expect(
      projectSheetDocument({ sha256: sha, number: 'A', title: null, sourceIndex: 0 }).revisionId,
    ).not.toBe(
      projectSheetDocument({ sha256: sha, number: 'A', title: null, sourceIndex: 0 }).revisionId,
    )
  })
})

describe('projectIndexText (SR18)', () => {
  it('says the queue’s progress, else how many sheets are indexed', () => {
    const project = { shown: 308, notIndexed: 58 }
    expect(projectIndexText(project, { state: 'running', done: 3, total: 58 }, false)).toBe(
      'Indexing 3 of 58 sheets…',
    )
    expect(projectIndexText(project, null, true)).toBe('Reading the index…')
    expect(projectIndexText(project, null, false)).toBe('250/308 sheets done')
    expect(projectIndexText({ ...project, notIndexed: 0 }, null, false)).toBe('308/308 sheets done')
  })
})
