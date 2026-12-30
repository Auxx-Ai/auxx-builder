import { describe, expect, it } from 'vitest'
import { createPdfDocument } from '../model/factory'
import type { PdfDocument } from '../model/document'
import { isSupersededPage } from '../model/page-versions'
import { PROJECT_ID, projectFixture, SHEETS, sha } from '../store/project-test-fixtures'
import type { ProjectSheetStore } from '../store/project-store'
import {
  ALIGN_PAGES_PROJECT_REFUSALS,
  alignPagesRoute,
  createDocumentSource,
  type DocumentSourceInput,
  defaultAlignPagesRoute,
  defaultCompareRequestOf,
} from './document-source'
import { comparePlan, defaultCompareOptions, previousVersionCompareRequest } from './compare-model'

const TAB = `sheets.${PROJECT_ID}`

/** A session PDF of two pages. */
const sessionPdf = (): PdfDocument => {
  const document = createPdfDocument({
    assetId: 'c'.repeat(64),
    fileName: 'set.pdf',
    byteLength: 10,
    pageCount: 2,
    pages: [0, 1].map((sourceIndex) => ({
      sourceIndex,
      widthMm: 914.4,
      heightMm: 609.6,
      rotation: 0 as const,
    })),
    documentId: 'pdf-1',
  })
  document.pages.forEach((page, index) => {
    page.id = `pdf-page-${index}`
    page.label = `A-10${index}`
  })
  return document
}

/** The fixture's project as an open tab (`page-2-old`, then `page-2` Rev 1, Bulletin 1). */
async function source(options: Partial<DocumentSourceInput> = {}) {
  const fixture = await projectFixture()
  const store: ProjectSheetStore = fixture.open({ documentId: TAB })
  await store.ready
  const reads: string[] = []
  const pdf = sessionPdf()
  const input: DocumentSourceInput = {
    sessionDocuments: [pdf],
    sessionFile: async (id) => {
      reads.push(id)
      return id === 'pdf-1' ? new Uint8Array([1]) : null
    },
    projectTabs: [
      {
        documentId: TAB,
        projectId: PROJECT_ID,
        project: fixture.project,
        view: store.viewOf(),
        revisions: (ref) => store.sheetRevisions(ref),
      },
    ],
    sheetFile: async (_projectId, sha256) => {
      reads.push(sha256)
      return sha256 === sha(20) || sha256 === sha(2) ? new Uint8Array([2]) : null
    },
    ...options,
  }
  return { fixture, store, pdf, reads, source: createDocumentSource(input) }
}

describe('createDocumentSource', () => {
  it('lists the session’s PDFs as they are, then the project tab with every revision', async () => {
    const { source: documents, pdf, store } = await source()
    const [first, project] = documents.pickableDocuments()
    expect(first).toBe(pdf)
    expect(project.documentId).toBe(TAB)
    expect(project.pages.map((page) => page.label)).toEqual([
      'A-101 #1 (Issue 1)',
      'S-201 Rev 1 (Bulletin 1)',
      'M-301 #1 (Issue 1)',
    ])
    // The earlier revision is an earlier version, whether or not the view holds one.
    const { pageVersions: _held, ...bare } = store.viewOf()
    expect(previousVersionCompareRequest(bare, 'page-2')).toBeNull()
    expect(project.pages[1].previousVersionId).toBe('page-2-old')
    expect(project.pageVersions?.map((page) => [page.id, page.label, page.supersededBy])).toEqual([
      ['page-2-old', 'S-201 #1 (Issue 1)', 'page-2'],
    ])
    expect(isSupersededPage(project, 'page-2-old')).toBe(true)
    // Memoized per view and project document.
    expect(documents.pickableDocuments()[1]).toBe(project)
    expect(documents.document(TAB)).toBe(project)
    expect(documents.document('pdf-1')).toBe(pdf)
    expect(documents.document('gone')).toBeNull()
    expect(documents.viewOnly(TAB)).toBe(true)
    expect(documents.viewOnly('pdf-1')).toBe(false)
  })

  it('holds the revisions as pages, oldest first, for Overlay Pages', async () => {
    const { source: documents } = await source()
    const project = documents.document(TAB, 'pages')!
    expect(project.pages.map((page) => [page.id, page.label])).toEqual([
      ['page-1', 'A-101 #1 (Issue 1)'],
      ['page-2-old', 'S-201 #1 (Issue 1)'],
      ['page-2', 'S-201 Rev 1 (Bulletin 1)'],
      ['page-3', 'M-301 #1 (Issue 1)'],
    ])
    expect(project.pages.map((page) => page.sourceIndex)).toEqual([0, 1, 2, 3])
    expect(project.pageVersions).toBeUndefined()
  })

  it('carries the register’s revision alignments as the pick document’s page alignments', async () => {
    const { fixture, store } = await source()
    const transform = { scale: 1, rotationDeg: 0, translateMm: { x: 4, y: -2 } }
    const project = {
      ...fixture.project,
      sheets: fixture.project.sheets!.map((sheet) =>
        sheet.id === SHEETS.s
          ? {
              ...sheet,
              revisions: [
                sheet.revisions[0],
                {
                  ...sheet.revisions[1],
                  alignment: {
                    fromRevision: 'page-2-old',
                    transform,
                    method: 'grid' as const,
                    residualMm: 0.2,
                    confidence: 'auto-good' as const,
                  },
                },
              ],
            }
          : sheet,
      ),
    }
    const documents = createDocumentSource({
      sessionDocuments: [],
      sessionFile: async () => null,
      projectTabs: [
        {
          documentId: TAB,
          projectId: PROJECT_ID,
          project,
          view: store.viewOf(),
          revisions: (ref) => store.sheetRevisions(ref),
        },
      ],
      sheetFile: async () => null,
    })
    const pick = documents.document(TAB)!
    const request = previousVersionCompareRequest(pick, 'page-2')!
    expect(request.older).toEqual({ documentId: TAB, pageId: 'page-2-old' })
    const plan = comparePlan([pick], request)
    if (typeof plan === 'string') throw new Error(plan)
    expect(plan.pairs[0]).toMatchObject({ aligned: true, transform })
    expect(documents.revisionPair(request.older, request.newer)).toEqual({
      projectId: PROJECT_ID,
      sheetId: SHEETS.s,
      olderIndex: 0,
      newerIndex: 1,
      consecutive: true,
      transform,
    })
  })

  it('reads a page’s file: a session PDF’s at its page, a revision’s sheet file, once each', async () => {
    const { source: documents, reads } = await source()
    expect(await documents.pageFile('pdf-1', 'pdf-page-1')).toEqual({
      bytes: new Uint8Array([1]),
      pageIndex: 1,
      fileKey: 'c'.repeat(64),
    })
    expect(await documents.pageFile(TAB, 'page-2-old')).toEqual({
      bytes: new Uint8Array([2]),
      pageIndex: 0,
      fileKey: sha(20),
    })
    await documents.pageFile(TAB, 'page-2-old')
    await documents.pageFile('pdf-1', 'pdf-page-0')
    expect(reads).toEqual(['pdf-1', sha(20)])
    // Not stored on this device; not a page of the project.
    expect(await documents.pageFile(TAB, 'page-1')).toBeNull()
    expect(await documents.pageFile(TAB, 'gone')).toBeNull()
    expect(await documents.pageFile('pdf-1', 'gone')).toBeNull()
  })

  it('reads no file for a revision without a sheet file (SG7: member PDFs are not a target)', async () => {
    const fixture = await projectFixture()
    const project = {
      ...fixture.project,
      sheets: fixture.project.sheets!.map((sheet) =>
        sheet.id === SHEETS.a
          ? {
              ...sheet,
              revisions: [{ documentId: 'cover-pdf', pageId: 'cover-page', issueId: 'issue-1' }],
            }
          : sheet,
      ),
    }
    const store = fixture.open({ documentId: TAB, project: () => project })
    await store.ready
    const documents = createDocumentSource({
      sessionDocuments: [],
      sessionFile: async () => null,
      projectTabs: [
        {
          documentId: TAB,
          projectId: PROJECT_ID,
          project,
          view: store.viewOf(),
          revisions: (ref) => store.sheetRevisions(ref),
        },
      ],
      sheetFile: async () => null,
    })
    expect(await documents.pageFile(TAB, 'cover-page')).toBeNull()
  })
})

describe('the requests and routes through the resolver', () => {
  it('opens Compare on a project page against its revision before', async () => {
    const { source: documents } = await source()
    const options = defaultCompareOptions()
    expect(defaultCompareRequestOf(documents, TAB, 'page-2', options)).toEqual({
      mode: 'pages',
      older: { documentId: TAB, pageId: 'page-2-old' },
      newer: { documentId: TAB, pageId: 'page-2' },
      options: { ...options, markOlder: false },
    })
    // A sheet with one revision: the default pair, as for a PDF.
    expect(defaultCompareRequestOf(documents, TAB, 'page-1', options)?.newer).toEqual({
      documentId: TAB,
      pageId: 'page-1',
    })
  })

  it('routes Align pages: PDFs to the dialog, two revisions to the register, others refused', async () => {
    const { source: documents } = await source()
    const pdf = (pageId: string) => ({ documentId: 'pdf-1', pageId })
    const tab = (pageId: string) => ({ documentId: TAB, pageId })
    expect(
      alignPagesRoute(documents, { older: pdf('pdf-page-0'), newer: pdf('pdf-page-1') }),
    ).toEqual({ kind: 'pages', request: { older: pdf('pdf-page-0'), newer: pdf('pdf-page-1') } })
    expect(alignPagesRoute(documents, { older: tab('page-2-old'), newer: tab('page-2') })).toEqual({
      kind: 'revision',
      target: { projectId: PROJECT_ID, sheetId: SHEETS.s, pageId: 'page-2' },
    })
    for (const request of [
      { older: tab('page-2'), newer: tab('page-2-old') },
      { older: tab('page-1'), newer: tab('page-2') },
      { older: pdf('pdf-page-0'), newer: tab('page-2') },
    ])
      expect(alignPagesRoute(documents, request)).toEqual({
        kind: 'refused',
        message: ALIGN_PAGES_PROJECT_REFUSALS.pair,
      })
    expect(defaultAlignPagesRoute(documents, TAB, 'page-2')).toMatchObject({ kind: 'revision' })
    expect(defaultAlignPagesRoute(documents, TAB, 'page-1')).toEqual({
      kind: 'refused',
      message: ALIGN_PAGES_PROJECT_REFUSALS.first('A-101'),
    })
    expect(defaultAlignPagesRoute(documents, 'pdf-1', 'pdf-page-1')).toMatchObject({
      kind: 'pages',
      request: { newer: pdf('pdf-page-1') },
    })
  })
})
