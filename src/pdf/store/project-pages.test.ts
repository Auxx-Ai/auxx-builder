/**
 * The register's pages of a spec section (SH5): a section's file holds every page of the section,
 * the register resolves the pages after the first by their sheet file page ids, and the view shows
 * as many as the file has (or, until that is known, the first and those its records lie on).
 */
import { describe, expect, it } from 'vitest'
import { createProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import { sheetFileDocumentId, sheetFilePageId } from '../../persistence/sheet-file-ref'
import { issueOrder, revisionIndexAsOf } from '../../persistence/project-register'
import {
  asOfIssueOf,
  cachedSheetPageInfo,
  projectRegister,
  scrollPages,
  sectionPageOf,
  sheetPagesOf,
} from './project-pages'
import { sha } from './project-test-fixtures'
import { textReader } from './test-fixtures'

const revisionOf = (n: number) => ({
  documentId: sheetFileDocumentId(sha(n)),
  pageId: sheetFilePageId(sha(n), 0),
  sha256: sha(n),
  issueId: 'issue-1',
})

function project(): ProjectDocument {
  return {
    ...createProjectDocument({ name: 'Specs', documentId: 'project-specs' }),
    sheets: [
      { id: 'drawing', number: 'A-101', revisions: [revisionOf(1)] },
      { id: 'spec', number: '092900', kind: 'spec', revisions: [revisionOf(9), revisionOf(10)] },
    ],
  }
}

describe('spec section pages in the register', () => {
  it('resolves the pages after the first of a section file by their own ids', () => {
    const register = projectRegister(project())
    const second = register.page(sheetFilePageId(sha(10), 1))!
    expect(second.sheet.id).toBe('spec')
    expect(second.current).toBe(true)
    expect([second.sourceIndex, second.sectionPage]).toEqual([1, 1])
    expect(second.ref).toEqual({
      sheetId: 'spec',
      documentId: sheetFileDocumentId(sha(10)),
      pageId: sheetFilePageId(sha(10), 1),
    })
    // An earlier revision's file too; a drawing sheet's file has one page.
    expect(register.page(sheetFilePageId(sha(9), 2))?.current).toBe(false)
    expect(register.page(sheetFilePageId(sha(1), 1))).toBeUndefined()
    const current = register.revisions('spec').at(-1)!
    expect(sectionPageOf(register, current, 2)?.ref.pageId).toBe(sheetFilePageId(sha(10), 2))
    expect(sectionPageOf(register, second, 0)).toBe(current)
  })

  it('shows every page of a section once its page count is known', () => {
    const register = projectRegister(project())
    const current = register.revisions('spec').at(-1)!
    const ids = (pages: readonly { ref: { pageId: string } }[]) => pages.map((p) => p.ref.pageId)
    const counted = { pageInfo: () => null, pageCount: () => 3 }
    expect(ids(sheetPagesOf(register, current, counted))).toEqual(
      [0, 1, 2].map((i) => sheetFilePageId(sha(10), i)),
    )
    // Not known yet: the first page, and every page a record lies on up to it.
    const unknown = { pageInfo: () => null }
    expect(ids(sheetPagesOf(register, current, unknown))).toEqual([sheetFilePageId(sha(10), 0)])
    expect(ids(sheetPagesOf(register, current, unknown, [sheetFilePageId(sha(10), 2)]))).toEqual(
      [0, 1, 2].map((i) => sheetFilePageId(sha(10), i)),
    )
    // A drawing sheet shows its one page.
    const drawing = register.revisions('drawing')[0]!
    expect(sheetPagesOf(register, drawing, counted)).toEqual([drawing])
  })

  it('learns a file’s page count from its reader', async () => {
    const readers = new Map([[sha(10), textReader(['one', 'two', 'three'])]])
    const open = new Set<string>()
    const source = cachedSheetPageInfo(
      {
        readerOf: (id) => (open.has(id) ? (readers.get(id) ?? null) : null),
        load: async (id) => {
          open.add(id)
          return readers.get(id) ?? null
        },
      },
      new Map([[sha(10), { widthMm: 210, heightMm: 297, rotation: 0 }]]),
    )
    expect(source.pageCount?.(sha(10))).toBeNull()
    // Its size is known, so reading it gives the count only.
    expect(await source.readPageInfo?.(sha(10))).toEqual({
      widthMm: 210,
      heightMm: 297,
      rotation: 0,
    })
    expect(source.pageCount?.(sha(10))).toBe(3)
  })
})

// ── The set as issued ──────────────────

function issuedProject(): ProjectDocument {
  const rev = (n: number, issueId: string) => ({ ...revisionOf(n), issueId })
  return {
    ...createProjectDocument({ name: 'Issues', documentId: 'project-issues' }),
    // Two issues on one date keep the list's order (issue order, IO16: dates order nothing).
    issues: [
      { id: 'sd', name: 'SD', date: '2026-09-01', documentIds: [] },
      { id: 'cd100', name: '100CD', date: '2026-09-30', documentIds: [] },
      { id: 'b1', name: 'Bulletin 1', date: '2026-09-30', documentIds: [] },
      { id: 'ifc', name: 'IFC', date: '2026-10-12', documentIds: [] },
    ],
    sheets: [
      // Revised in 100CD and IFC.
      {
        id: 'a101',
        number: 'A-101',
        discipline: 'architectural',
        revisions: [rev(1, 'sd'), rev(2, 'cd100'), rev(3, 'ifc')],
      },
      // First issued in Bulletin 1, the same day as 100CD but after it.
      { id: 'a102', number: 'A-102', discipline: 'architectural', revisions: [rev(4, 'b1')] },
      // First issued with IFC.
      { id: 'a105', number: 'A-105', discipline: 'architectural', revisions: [rev(5, 'ifc')] },
      // Never revised.
      { id: 's201', number: 'S-201', discipline: 'structural', revisions: [rev(6, 'sd')] },
    ],
  }
}

describe('the set as issued (IS2)', () => {
  const pageIds = (pages: readonly { ref: { pageId: string } }[]) =>
    pages.map((page) => page.ref.pageId)

  it('orders issues by the project’s list, same-date issues included', () => {
    const order = issueOrder(issuedProject())
    expect([...order]).toEqual([
      ['sd', 0],
      ['cd100', 1],
      ['b1', 2],
      ['ifc', 3],
    ])
    const sheet = issuedProject().sheets![0]!
    expect(revisionIndexAsOf(sheet, order, 'sd')).toBe(0)
    expect(revisionIndexAsOf(sheet, order, 'b1')).toBe(1)
    expect(revisionIndexAsOf(sheet, order, 'ifc')).toBe(2)
    expect(revisionIndexAsOf(sheet, order, 'nope')).toBe(-1)
  })

  it('shows each sheet at its revision in force, leaving out sheets issued later', () => {
    const register = projectRegister(issuedProject())
    const asOf100 = scrollPages(register, { asOfIssueId: 'cd100' })
    expect(asOf100.map((page) => page.sheet.id)).toEqual(['a101', 's201'])
    // A-101 at its 100CD revision (superseded since), S-201 at its only (current) one.
    expect(pageIds(asOf100)).toEqual([sheetFilePageId(sha(2), 0), sheetFilePageId(sha(6), 0)])
    expect(asOf100.map((page) => page.current)).toEqual([false, true])
    // Bulletin 1 came the same day, after 100CD: A-102 is in its set, not in 100CD's.
    expect(scrollPages(register, { asOfIssueId: 'b1' }).map((page) => page.sheet.id)).toEqual([
      'a101',
      'a102',
      's201',
    ])
    // As of the latest issue: the current set.
    expect(pageIds(scrollPages(register, { asOfIssueId: 'ifc' }))).toEqual(
      pageIds(register.current),
    )
    // An issue the project does not hold is ignored.
    expect(pageIds(scrollPages(register, { asOfIssueId: 'gone' }))).toEqual(
      pageIds(register.current),
    )
    expect(asOfIssueOf(register, { asOfIssueId: 'gone' })).toBeUndefined()
  })

  it('applies the tab filter on top of the set as issued (IS5)', () => {
    const register = projectRegister(issuedProject())
    const ids = (filter: Parameters<typeof scrollPages>[1]) =>
      scrollPages(register, filter).map((page) => page.sheet.id)
    expect(ids({ asOfIssueId: 'b1', disciplines: ['structural'] })).toEqual(['s201'])
    expect(ids({ asOfIssueId: 'b1', excludeSheetIds: ['a102'] })).toEqual(['a101', 's201'])
    expect(ids({ asOfIssueId: 'b1', sheetIds: ['a101', 'a105'] })).toEqual(['a101'])
    // "Came with" reads the revision shown (the UI clears it while Show as issued is on).
    expect(ids({ asOfIssueId: 'b1', issueIds: ['cd100'] })).toEqual(['a101'])
    expect(ids({ asOfIssueId: 'b1', order: 'discipline' })).toEqual(['a101', 'a102', 's201'])
  })
})
