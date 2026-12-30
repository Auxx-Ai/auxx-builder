import { describe, expect, it } from 'vitest'
import {
  createProjectDocument,
  projectDocumentErrors,
  type ProjectDocument,
} from '../../persistence/project-document'
import { currentRevision, isSupersededInRegister } from '../../persistence/project-register'
import {
  applyIssue,
  currentRevisionDocument,
  editRegisterSheet,
  fillRegister,
  issuePairs,
  planIssue,
  transmittalCsv,
  transmittalRows,
  withIssueRowAction,
} from './register'
import { sheetFileDocumentId, sheetFilePageId } from '../../persistence/sheet-file-ref'
import type { ProjectSheetsTarget } from '../../shell/project-sheets-route'
import {
  openRegisterRevision,
  registerFileNameOf,
  SHEET_FILE_REVISION_UNAVAILABLE,
  sheetFileRevisionNames,
} from './register-revision'

let counter = 0
const newId = () => `s${++counter}`
/** The issue `fillRegister` gives the revisions it adds ("Issue N", IO4). */
const filling = { id: 'fill', date: '2026-10-01' }

const project = () =>
  createProjectDocument({
    name: '100 Main',
    documentId: 'proj',
    members: [
      { documentId: 'bid', fileName: 'Bid set.pdf' },
      { documentId: 'add2', fileName: 'Addendum 2.pdf' },
    ],
  })

describe('the drawing register (PJ-7)', () => {
  it('fills from the index, else own labels, earlier versions first; hand edits win', () => {
    counter = 0
    const filled = fillRegister(
      project(),
      [
        {
          documentId: 'bid',
          pages: [
            { id: 'p1', label: 'A-101', previousVersionId: 'p0' },
            { id: 'p2', label: '2' },
            { id: 'p3', label: 'S-201' },
          ],
          pageVersions: [{ id: 'p0', label: 'A-101' }],
          indexed: new Map([['p1', { sheetNumber: 'A-101', title: 'Level 1 Plan' }]]),
        },
      ],
      newId,
      filling,
    )
    expect(projectDocumentErrors(filled)).toEqual([])
    expect(filled.issues).toEqual([
      { id: 'fill', name: 'Issue 1', date: '2026-10-01', documentIds: ['bid'] },
    ])
    expect(filled.sheets).toEqual([
      {
        id: 's1',
        number: 'A-101',
        title: 'Level 1 Plan',
        discipline: 'architectural',
        revisions: [
          { documentId: 'bid', pageId: 'p0', issueId: 'fill' },
          { documentId: 'bid', pageId: 'p1', issueId: 'fill' },
        ],
      },
      {
        id: 's2',
        number: 'S-201',
        discipline: 'structural',
        revisions: [{ documentId: 'bid', pageId: 'p3', issueId: 'fill' }],
      },
    ])
    expect(isSupersededInRegister(filled.sheets, 'bid', 'p0')).toBe(true)
    // Unchanged on a second fill.
    const again = fillRegister(filled, [
      { documentId: 'bid', pages: [{ id: 'p3', label: 'S-201' }] },
    ])
    expect(again).toBe(filled)
    const edited = editRegisterSheet(filled, 's1', { title: 'First floor' })
    expect(edited.sheets![0]).toMatchObject({ title: 'First floor', edited: true })
    const refilled = fillRegister(edited, [
      {
        documentId: 'bid',
        pages: [{ id: 'p1', label: 'A-101' }],
        indexed: new Map([['p1', { sheetNumber: 'A-101', title: 'Level 1 Plan' }]]),
      },
    ])
    expect(refilled).toBe(edited)
  })

  it('brings in an issue: revisions across files, new sheets, pairs and the transmittal log', () => {
    counter = 0
    const filled = fillRegister(
      project(),
      [
        {
          documentId: 'bid',
          pages: [
            { id: 'p1', label: 'A-101' },
            { id: 'p2', label: 'A-102' },
          ],
        },
      ],
      newId,
      filling,
    )
    let rows = planIssue(filled, [
      {
        fileId: 'f1',
        fileName: 'Addendum 2.pdf',
        pages: [{ label: 'a-101 ' }, { label: 'A-501' }, { label: null }],
      },
    ])
    expect(rows.map((row) => row.action)).toEqual([
      { kind: 'revise', sheetId: 's1' },
      { kind: 'new' },
      { kind: 'new' },
    ])
    rows = withIssueRowAction(rows, 2, { kind: 'skip' })
    const { project: next, pairs } = applyIssue(filled, {
      issue: { id: 'i1', name: 'Addendum 2', date: '2026-10-21', phase: 'Addendum' },
      rows,
      pagesOf: () => ({ documentId: 'add2', pageIds: ['q1', 'q2', 'q3'] }),
      newId,
    })
    expect(projectDocumentErrors(next)).toEqual([])
    expect(pairs).toEqual([
      {
        sheetId: 's1',
        older: { documentId: 'bid', pageId: 'p1' },
        newer: { documentId: 'add2', pageId: 'q1' },
      },
    ])
    expect(issuePairs(next, 'i1')).toEqual(pairs)
    expect(currentRevision(next.sheets![0])).toEqual({
      documentId: 'add2',
      pageId: 'q1',
      issueId: 'i1',
      date: '2026-10-21',
    })
    expect(next.sheets!.map((sheet) => sheet.number)).toEqual(['A-101', 'A-102', 'A-501'])
    expect(next.issues).toEqual([
      { id: 'fill', name: 'Issue 1', date: '2026-10-01', documentIds: ['bid'] },
      {
        id: 'i1',
        name: 'Addendum 2',
        date: '2026-10-21',
        phase: 'Addendum',
        documentIds: ['add2'],
      },
    ])
    const log = transmittalRows(next, (id) => (id === 'add2' ? 'Addendum 2.pdf' : id))
    // The bid set's own issue (Issue 1, dated first) and then the addendum's sheets.
    expect(log.map((row) => `${row.issue}: ${row.sheet}`)).toEqual([
      'Issue 1: A-101',
      'Issue 1: A-102',
      'Addendum 2: A-101',
      'Addendum 2: A-501',
    ])
    expect(transmittalCsv(log).split('\r\n')[0]).toBe('Issue,Date,Phase,Sheet,Title,Revision,File')
  })

  it('reads a document at its current revisions only', () => {
    counter = 0
    const filled = fillRegister(
      project(),
      [{ documentId: 'bid', pages: [{ id: 'p1', label: 'A-101' }] }],
      newId,
    )
    const { project: next } = applyIssue(filled, {
      issue: { id: 'i1', name: 'Add 1', date: '2026-10-21' },
      rows: planIssue(filled, [{ fileId: 'f', fileName: 'a.pdf', pages: [{ label: 'A-101' }] }]),
      pagesOf: () => ({ documentId: 'add2', pageIds: ['q1'] }),
      newId,
    })
    const bid = { documentId: 'bid', pages: [{ id: 'p1' }, { id: 'p9' }] }
    expect(currentRevisionDocument(bid, next.sheets).pages).toEqual([{ id: 'p9' }])
    expect(currentRevisionDocument(bid, undefined)).toBe(bid)
  })
})

/* An issue slipped into the drawings. */

describe('an issue slipped into the drawings', () => {
  const tower = () =>
    createProjectDocument({
      name: 'Tower',
      documentId: 'proj',
      members: [
        { documentId: 'struct', fileName: 'Structural drawings.pdf' },
        { documentId: 'rev', fileName: 'revised structural drawings.pdf', role: 'issue' },
      ],
    })
  const before = {
    documentId: 'struct',
    pages: [
      { id: 's1', label: 'S-101' },
      { id: 's2', label: 'S-102' },
    ],
  }

  it('leaves hidden members out of the register', () => {
    counter = 0
    const filled = fillRegister(
      tower(),
      [before, { documentId: 'rev', pages: [{ id: 'r1', label: 'S-102' }] }],
      newId,
    )
    expect(filled.sheets?.flatMap((sheet) => sheet.revisions.map((r) => r.documentId))).toEqual([
      'struct',
      'struct',
    ])
  })

  it('leaves the pages of a PDF already in the register in their issue (every revision has one)', () => {
    counter = 0
    const filled = fillRegister(
      project(),
      [{ documentId: 'bid', pages: [{ id: 'p1', label: 'A-101' }] }],
      newId,
      filling,
    )
    const { project: next } = applyIssue(filled, {
      issue: { id: 'bid-set', name: 'Bid set', date: '2026-10-01' },
      rows: planIssue(filled, [
        { fileId: 'f', fileName: 'Bid set.pdf', pages: [{ label: 'A-101' }] },
      ]),
      pagesOf: () => ({ documentId: 'bid', pageIds: ['p1'] }),
      newId,
    })
    expect(next.sheets?.[0]?.revisions).toEqual([
      { documentId: 'bid', pageId: 'p1', issueId: 'fill' },
    ])
    expect(projectDocumentErrors(next)).toEqual([])
  })
})

describe('bringing in an issue at its place (issue order, IO-3, D3)', () => {
  /** A-101 and A-102 filled ("Issue 1"), then Addendum 2 revising A-101 at the end. */
  const withAddendum = () => {
    counter = 0
    const filled = fillRegister(
      project(),
      [
        {
          documentId: 'bid',
          pages: [
            { id: 'p1', label: 'A-101' },
            { id: 'p2', label: 'A-102' },
          ],
        },
      ],
      newId,
      filling,
    )
    return applyIssue(filled, {
      issue: { id: 'add2', name: 'Addendum 2', date: '2026-10-21' },
      rows: planIssue(filled, [
        { fileId: 'f', fileName: 'Addendum 2.pdf', pages: [{ label: 'A-101' }] },
      ]),
      pagesOf: () => ({ documentId: 'add2', pageIds: ['q1'] }),
      newId,
    }).project
  }
  const add1 = (
    from: ReturnType<typeof project>,
    place?: Parameters<typeof applyIssue>[1]['place'],
  ) =>
    applyIssue(from, {
      issue: { id: 'add1', name: 'Addendum 1', date: '2026-10-25' },
      ...(place ? { place } : {}),
      rows: planIssue(from, [
        {
          fileId: 'f',
          fileName: 'Addendum 1.pdf',
          pages: [{ label: 'A-101' }, { label: 'A-102' }],
        },
      ]),
      pagesOf: () => ({ documentId: 'add1', pageIds: ['r1', 'r2'] }),
      newId,
    })

  it('appends without a place, as before', () => {
    const { project: next, pairs, neighbours } = add1(withAddendum())
    expect(next.issues!.map((issue) => issue.id)).toEqual(['fill', 'add2', 'add1'])
    expect(currentRevision(next.sheets![0]!).documentId).toBe('add1')
    expect(pairs.map((pair) => pair.sheetId)).toEqual(['s1', 's2'])
    expect(neighbours.map((change) => [change.sheetId, change.current])).toEqual([
      ['s1', true],
      ['s2', true],
    ])
  })

  it('puts an older issue into the history: no pair where it is not current', () => {
    const {
      project: next,
      pairs,
      neighbours,
    } = add1(withAddendum(), {
      kind: 'after',
      issueId: 'fill',
    })
    expect(projectDocumentErrors(next)).toEqual([])
    expect(next.issues!.map((issue) => issue.id)).toEqual(['fill', 'add1', 'add2'])
    expect(next.sheets![0]!.revisions.map((revision) => revision.documentId)).toEqual([
      'bid',
      'add1',
      'add2',
    ])
    // A-102 had only the bid set: Addendum 1 is its current revision and its pair.
    expect(currentRevision(next.sheets![1]!).documentId).toBe('add1')
    expect(pairs.map((pair) => pair.sheetId)).toEqual(['s2'])
    expect(neighbours[0]).toEqual({
      sheetId: 's1',
      revisions: [
        {
          revision: { documentId: 'add1', pageId: 'r1' },
          oldBefore: null,
          newBefore: { documentId: 'bid', pageId: 'p1' },
          added: true,
        },
        {
          revision: { documentId: 'add2', pageId: 'q1' },
          oldBefore: { documentId: 'bid', pageId: 'p1' },
          newBefore: { documentId: 'add1', pageId: 'r1' },
          added: false,
        },
      ],
      current: false,
    })
  })
})

describe('register-revision', () => {
  const A = 'a'.repeat(64)
  const B = 'b'.repeat(64)
  const project = {
    sheets: [
      {
        id: 's1',
        number: 'S-103',
        revisions: [
          { documentId: 'member', pageId: 'pg1' },
          {
            documentId: sheetFileDocumentId(A),
            pageId: sheetFilePageId(A, 0),
            sha256: A,
            source: { documentId: 'volume', sourceIndexes: [3] },
          },
        ],
      },
      {
        id: 's2',
        number: 'S-104',
        revisions: [
          { documentId: sheetFileDocumentId(B), pageId: sheetFilePageId(B, 0), sha256: B },
        ],
      },
    ],
  } as unknown as Pick<ProjectDocument, 'sheets'>
  const library = new Map([
    ['member', 'Structural.pdf'],
    ['volume', 'Binding 1A'],
  ])

  describe('register revisions of sheet files', () => {
    it('names a sheet file by its received volume and sheet number, else "Sheet file"', () => {
      const sheetFiles = sheetFileRevisionNames(project, (id) => library.get(id))
      const nameOf = (id: string) => registerFileNameOf(id, library, sheetFiles)
      expect(nameOf('member')).toBe('Structural.pdf')
      expect(nameOf(sheetFileDocumentId(A))).toBe('Binding 1A · S-103')
      expect(nameOf(sheetFileDocumentId(B))).toBe('Sheet file · S-104')
      expect(nameOf(sheetFileDocumentId('c'.repeat(64)))).toBe('Sheet file')
      expect(nameOf('gone')).toBe('gone')
    })

    it('opens a sheet file in the project sheets tab and a member page in its PDF', () => {
      const places: unknown[] = []
      const targets: ProjectSheetsTarget[] = []
      const host = (opens: boolean) => ({
        showPlace: (ref: unknown) => places.push(ref),
        openProjectSheets: (target: ProjectSheetsTarget) => {
          targets.push(target)
          return opens
        },
      })
      const sheetFile = { documentId: sheetFileDocumentId(A), pageId: sheetFilePageId(A, 0) }
      expect(openRegisterRevision('p1', 's1', sheetFile, host(true))).toBeNull()
      expect(targets).toEqual([{ projectId: 'p1', sheetId: 's1' }])
      expect(openRegisterRevision('p1', 's1', sheetFile, host(false))).toBe(
        SHEET_FILE_REVISION_UNAVAILABLE,
      )
      expect(places).toEqual([])
      expect(
        openRegisterRevision('p1', 's1', { documentId: 'member', pageId: 'pg1' }, host(false)),
      ).toBeNull()
      expect(places).toEqual([{ documentId: 'member', pageId: 'pg1' }])
      expect(targets).toHaveLength(2)
    })
  })
})
