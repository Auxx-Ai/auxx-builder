import { describe, expect, it } from 'vitest'
import { createProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import type { RevisionAlignment } from '../../persistence/project-register'
import { DEFAULT_PAGE_ALIGNMENT } from '../compare/alignment'
import { projectRegister } from './project-pages'
import { PROJECT_ID, projectFixture, SHEETS, sha } from './project-test-fixtures'
import { revisionTransformBetween, sheetRevisionPages } from './sheet-revisions'

const moved = (x: number, y: number, from: string): RevisionAlignment => ({
  fromRevision: from,
  transform: { scale: 1, rotationDeg: 0, translateMm: { x, y } },
  method: 'grid',
  residualMm: 0.1,
  confidence: 'auto-good',
})

/** A-201 in three revisions: Rev 1, Rev 2 (Bulletin 1, moved 10 mm right), Rev 3 (Bulletin 2). */
function project(third?: RevisionAlignment): ProjectDocument {
  return {
    ...createProjectDocument({ name: 'Fig Street', documentId: PROJECT_ID }),
    issues: [
      { id: 'b1', name: 'Bulletin 1', date: '2026-10-01', documentIds: [] },
      { id: 'b2', name: 'Bulletin 2', date: '2026-10-15', documentIds: [] },
    ],
    sheets: [
      {
        id: 'sheet-a201',
        number: 'A-201',
        revisions: [
          { issueId: 'issue-1', documentId: 'vol-1', pageId: 'r1', sha256: sha(1), revision: '1' },
          {
            documentId: 'vol-2',
            pageId: 'r2',
            sha256: sha(2),
            revision: '2',
            issueId: 'b1',
            alignment: moved(10, 0, 'r1'),
          },
          {
            documentId: 'vol-3',
            pageId: 'r3',
            sha256: sha(3),
            revision: '3',
            issueId: 'b2',
            ...(third ? { alignment: third } : {}),
          },
        ],
      },
    ],
  }
}

const sizes = {
  pageInfo: (id: string) =>
    id === sha(3) ? { widthMm: 914.4, heightMm: 609.6, rotation: 0 as const } : null,
}

describe('sheetRevisionPages', () => {
  it('lists every revision oldest first, labelled, with its issue, page entry and refs', () => {
    const pages = sheetRevisionPages(
      projectRegister(project(moved(0, 5, 'r2'))),
      'sheet-a201',
      sizes,
    )
    expect(pages.map((page) => [page.index, page.label, page.current, page.issue?.name])).toEqual([
      [0, 'A-201 Rev 1', false, undefined],
      [1, 'A-201 Rev 2', false, 'Bulletin 1'],
      [2, 'A-201 Rev 3', true, 'Bulletin 2'],
    ])
    const [first, , current] = pages
    expect(first.ref).toEqual({ sheetId: 'sheet-a201', documentId: 'vol-1', pageId: 'r1' })
    // `contentRef` names the revision's own page (no `sheetId`: it does not follow the sheet).
    expect(first.contentRef).toEqual({ documentId: 'vol-1', pageId: 'r1' })
    expect(current.page).toMatchObject({ id: 'r3', label: 'A-201', sourceIndex: 0, widthMm: 914.4 })
    expect(current.page.issue).toEqual({ name: 'Bulletin 2', date: '2026-10-15' })
  })

  it('composes each revision onto the current one along the chain', () => {
    const pages = sheetRevisionPages(
      projectRegister(project(moved(0, 5, 'r2'))),
      'sheet-a201',
      sizes,
    )
    expect(pages.map((page) => page.toCurrent?.translateMm)).toEqual([
      { x: 10, y: 5 },
      { x: 0, y: 5 },
      DEFAULT_PAGE_ALIGNMENT.translateMm,
    ])
  })

  it('gives null where a link of the chain is missing or failed', () => {
    const unaligned = sheetRevisionPages(projectRegister(project()), 'sheet-a201', sizes)
    expect(unaligned.map((page) => page.toCurrent)).toEqual([null, null, DEFAULT_PAGE_ALIGNMENT])
    const failed = sheetRevisionPages(
      projectRegister(project({ ...moved(0, 5, 'r2'), confidence: 'failed' })),
      'sheet-a201',
      sizes,
    )
    expect(failed.map((page) => page.toCurrent === null)).toEqual([true, true, false])
    // A record from another revision than the one before it (the register was edited since).
    const stale = sheetRevisionPages(
      projectRegister(project(moved(0, 5, 'r1'))),
      'sheet-a201',
      sizes,
    )
    expect(stale[1].toCurrent).toBeNull()
  })

  it('is empty for a sheet the register does not hold', () => {
    expect(sheetRevisionPages(projectRegister(project()), 'gone', sizes)).toEqual([])
  })
})

describe('revisionTransformBetween', () => {
  it('composes the links between two revisions, and refuses other pairs', () => {
    const sheet = project(moved(0, 5, 'r2')).sheets![0]
    expect(revisionTransformBetween(sheet, 'r1', 'r2')?.translateMm).toEqual({ x: 10, y: 0 })
    expect(revisionTransformBetween(sheet, 'r1', 'r3')?.translateMm).toEqual({ x: 10, y: 5 })
    expect(revisionTransformBetween(sheet, 'r2', 'r2')).toEqual(DEFAULT_PAGE_ALIGNMENT)
    expect(revisionTransformBetween(sheet, 'r3', 'r1')).toBeNull()
    expect(revisionTransformBetween(sheet, 'r1', 'gone')).toBeNull()
    expect(revisionTransformBetween(project().sheets![0], 'r2', 'r3')).toBeNull()
  })
})

describe('the project store: sheetRevisions', () => {
  it('answers a sheet’s revisions by any of its refs, drawn through contentRef', async () => {
    const fixture = await projectFixture()
    const store = fixture.open()
    await store.ready
    const byView = store.sheetRevisions({ documentId: store.viewOf().documentId, pageId: 'page-2' })
    expect(byView.map((page) => page.label)).toEqual(['S-201 #1', 'S-201 Rev 1'])
    expect(
      store.sheetRevisions({ sheetId: SHEETS.s, documentId: 'vol-2', pageId: 'page-2' }),
    ).toEqual(byView)
    // The earlier revision's own sheet file, where its `ref` follows to the current one.
    expect(store.contentOf(byView[0].contentRef)?.fileKey).toBe(sha(20))
    expect(store.contentOf(byView[0].ref)?.fileKey).toBe(sha(2))
    expect((await store.openContent(byView[0].contentRef))?.fileKey).toBe(sha(20))
    expect(store.sheetRevisions({ documentId: 'nope', pageId: 'nope' })).toEqual([])
  })
})
