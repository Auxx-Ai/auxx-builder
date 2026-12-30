import { describe, expect, it } from 'vitest'
import { createProjectDocument, projectDocumentErrors } from '../../persistence/project-document'
import type { IssueCompareRegion } from '../../persistence/project-register'
import { runPdfCommand, PdfHistory } from '../commands/history'
import { createMeasurementMarkup, createPdfDocument } from '../model/factory'
import type { PdfDocument } from '../model/document'
import { carryAcrossFilesMutation, findCarriedCopy } from './carry-forward'
import {
  effectText,
  issueImpactRows,
  rereadIssueRows,
  resolveImpactRows,
  saveIssueCompare,
  withEstimateEffects,
} from './issue-impact'
import { applyIssue, fillRegister, planIssue } from './register'

const NOW = '2026-10-21T10:00:00.000Z'

function pdf(documentId: string, pageId: string, label: string): PdfDocument {
  const document = createPdfDocument({
    assetId: (documentId === 'bid' ? 'a' : 'b').repeat(64),
    fileName: `${documentId}.pdf`,
    byteLength: 10,
    pageCount: 1,
    pages: [{ sourceIndex: 0, widthMm: 400, heightMm: 300, rotation: 0 as const }],
    documentId,
  })
  document.pages[0].id = pageId
  document.pages[0].label = label
  return document
}

function area(document: PdfDocument, id: string, x: number) {
  const type = document.records.measurementTypes.find((t) => t.kind === 'measure-area')!
  const markup = createMeasurementMarkup(
    document,
    {
      kind: 'measure-area',
      pageId: document.pages[0].id,
      typeId: type.id,
      author: 'Ann',
      at: NOW,
      geometry: {
        loops: [
          [
            { x, y: 10 },
            { x: x + 20, y: 10 },
            { x: x + 20, y: 30 },
            { x, y: 30 },
          ],
        ],
      },
    } as never,
    () => id,
  )
  document.records.markups.push(markup)
  return { markup, typeId: type.id }
}

function run(document: PdfDocument, id: string, points: { x: number; y: number }[]) {
  const type = document.records.measurementTypes.find((t) => t.kind === 'measure-polylength')!
  const markup = createMeasurementMarkup(
    document,
    {
      kind: 'measure-polylength',
      pageId: document.pages[0].id,
      typeId: type.id,
      author: 'Ann',
      at: NOW,
      geometry: { points },
    } as never,
    () => id,
  )
  document.records.markups.push(markup)
}

describe('revision impact (PJ-8)', () => {
  it('flags takeoff under clouds, bound estimate lines, board clips and linked levels', () => {
    const older = pdf('bid', 'p1', 'A-101')
    const { typeId } = area(older, 'm-in', 10)
    area(older, 'm-out', 300)
    // SR3: a wall run whose bounding box crosses the cloud (0 to 50) though its line does not
    // (not flagged), and one whose line does.
    run(older, 'm-run', [
      { x: 40, y: 60 },
      { x: 100, y: 60 },
      { x: 100, y: 0 },
    ])
    run(older, 'm-wall', [
      { x: 30, y: 40 },
      { x: 120, y: 40 },
    ])
    const newer = pdf('add2', 'q1', 'A-101')
    let project = createProjectDocument({
      name: 'P',
      documentId: 'proj',
      members: [
        { documentId: 'bid', fileName: 'bid.pdf' },
        { documentId: 'add2', fileName: 'add2.pdf' },
      ],
    })
    project = fillRegister(project, [{ documentId: 'bid', pages: older.pages }], () => 'sheet-1')
    const applied = applyIssue(project, {
      issue: { id: 'i1', name: 'Addendum 2', date: '2026-10-21' },
      rows: planIssue(project, [
        { fileId: 'f', fileName: 'add2.pdf', pages: [{ label: 'A-101' }] },
      ]),
      pagesOf: () => ({ documentId: 'add2', pageIds: ['q1'] }),
    })
    project = saveIssueCompare(applied.project, 'i1', [
      {
        ...applied.pairs[0],
        regions: [
          {
            change: 'changed',
            olderMm: { minX: 0, minY: 0, maxX: 50, maxY: 50 },
            newerMm: { minX: 0, minY: 0, maxX: 50, maxY: 50 },
          },
        ],
      },
    ])
    project = {
      ...project,
      sheetLinks: [
        {
          id: 'link-1',
          pdf: { documentId: 'bid', pageId: 'p1' },
          design: { documentId: 'design-1', levelId: 'L1' },
          assetId: 'x',
          transform: [1, 0, 0, 1, 0, 0],
        },
      ],
    }
    expect(projectDocumentErrors(project)).toEqual([])
    const documents = new Map([
      ['bid', older],
      ['add2', newer],
    ])
    const inputs = {
      project,
      issueId: 'i1',
      documentOf: (id: string) => documents.get(id) ?? null,
      estimates: [
        {
          documentId: 'est',
          name: 'Bid',
          lines: [
            {
              id: 'l1',
              description: 'Slab',
              passes: [
                { id: 'a', source: { kind: 'markup', documentId: 'bid', markupId: 'm-in' } },
              ],
            },
            {
              id: 'l2',
              description: 'Cond',
              passes: [
                { id: 'b', source: { kind: 'condition', documentId: 'bid', conditionId: typeId } },
              ],
            },
            {
              id: 'l3',
              passes: [
                { id: 'c', source: { kind: 'markup', documentId: 'bid', markupId: 'm-out' } },
              ],
            },
          ],
        },
      ],
      boards: [
        {
          documentId: 'board',
          name: 'Pour 1',
          items: [
            {
              kind: 'clip',
              id: 'c1',
              source: {
                documentId: 'bid',
                pageId: 'p1',
                region: { kind: 'box' as const, box: { x: 5, y: 5, width: 10, height: 10 } },
              },
            },
            {
              kind: 'clip',
              id: 'c2',
              source: {
                documentId: 'bid',
                pageId: 'p1',
                region: { kind: 'box' as const, box: { x: 200, y: 200, width: 10, height: 10 } },
              },
            },
          ],
        },
      ],
      nameOf: () => 'Building',
    }
    const rows = issueImpactRows(inputs)
    expect(rows.map((row) => row.id)).toEqual([
      'drawing:sheet-1',
      'takeoff:bid:m-in',
      'takeoff:bid:m-wall',
      'estimate:est:l1',
      'estimate:est:l2',
      'board:board:c1',
      'model:link-1',
    ])
    const takeoff = rows[1]
    expect(takeoff).toMatchObject({ actions: ['carried', 'redraw', 'kept'], copyId: null })

    // Carry forward across files: the markup copied onto the new revision, then found as carried.
    const history = new PdfHistory(newer)
    const mutation = carryAcrossFilesMutation(older, 'p1', 'q1', {
      markupIds: ['m-in'],
      newId: () => 'copy-1',
      now: NOW,
    })!
    expect(runPdfCommand(history, mutation).status).toBe('committed')
    documents.set('add2', history.document)
    expect(findCarriedCopy(history.document, 'q1', older.records.markups[0])?.id).toBe('copy-1')
    expect(issueImpactRows(inputs)[1]).toMatchObject({
      actions: ['redraw', 'kept'],
      copyId: 'copy-1',
    })

    // Resolving every row closes the issue.
    const by = { by: 'Ann', at: NOW }
    const partly = resolveImpactRows(project, 'i1', rows, [
      { rowId: rows[0].id, action: 'reviewed', ...by },
    ])
    expect(partly.issues!.at(-1)!.closed).toBeUndefined()
    const all = resolveImpactRows(
      partly,
      'i1',
      rows,
      rows.map((row) => ({ rowId: row.id, action: row.actions[0], ...by, agent: true as const })),
    )
    expect(projectDocumentErrors(all)).toEqual([])
    expect(all.issues!.at(-1)!).toMatchObject({ closed: true })
    expect(all.issues!.at(-1)!.resolutions).toHaveLength(rows.length)
  })

  it('adds the $ effect of pending Source changes to estimate rows', async () => {
    const row = {
      id: 'estimate:est:l1',
      section: 'estimate' as const,
      title: 'Slab',
      detail: '',
      sheetId: null,
      actions: ['accepted', 'kept'] as const,
      resolution: null,
      estimateId: 'est',
      lineId: 'l1',
      markupIds: ['m'],
    }
    const priced = await withEstimateEffects([row], async (_estimateId, lineIds) =>
      lineIds.map((lineId) => ({ lineId, line: -1250, total: -1300, currency: 'USD', changes: 2 })),
    )
    expect(priced[0]).toMatchObject({ effect: { line: -1250, total: -1300, changes: 2 } })
    expect(effectText(-1250, 'USD')).toBe('−$1,250.00')
    expect(await withEstimateEffects([row], null)).toEqual([row])
  })
})

describe('Levels and grids rows (LG-3)', () => {
  /** An index of one sheet with one framing plan drawing grids 1–3 × A–C at 1/16", moved by `dx`. */
  function indexOf(documentId: string, pageId: string, dx: number, extra: string[] = []) {
    const crossings = ['1', '2', '3'].flatMap((n, i) =>
      ['A', 'B', 'C'].map((l, j) => ({
        grids: [n, l] as [string, string],
        point: { x: 50 + dx + (i * 6000) / 192, y: 50 + (j * 7000) / 192 },
      })),
    )
    return {
      documentId,
      name: documentId,
      pageCount: 1,
      indexedPages: 1,
      state: 'current' as const,
      sheets: [
        {
          entryId: 'sheet:0',
          pageId,
          pageNumber: 1,
          sourceIndex: 0,
          sheetNumber: 'S-104',
          title: '',
          discipline: 'structural' as const,
          scale: null,
          confidence: 'high' as const,
          titleBlockMm: null,
          views: [
            {
              entryId: 'view:0:v1',
              id: 'v1',
              number: '1',
              title: 'LEVEL 4 FRAMING PLAN',
              kind: 'plan' as const,
              planType: 'framing' as const,
              level: 'LEVEL 4',
              scale: '1/16" = 1\'-0"',
              boxMm: { minX: 30, minY: 30, maxX: 300, maxY: 200 },
              confidence: 'high' as const,
              grids: {
                names: ['1', '2', '3', 'A', 'B', 'C', ...extra],
                families: [
                  { angleDeg: 90, names: ['1', '2', '3'] },
                  { angleDeg: 0, names: ['A', 'B', 'C', ...extra] },
                ],
                crossings,
                range: '1–3 / A–C',
              },
            },
          ],
        },
      ],
      tables: [],
      tags: [],
      callouts: [],
      shapePages: [],
      shapes: [],
      tagLinks: {},
      unclaimed: [],
      spots: [],
      counts: [],
    }
  }

  it('adds a row for a plan view whose gridlines or fit changed on the new revision', () => {
    const older = pdf('bid', 'p1', 'S-104')
    const newer = pdf('add2', 'q1', 'S-104')
    let project = createProjectDocument({
      name: 'P',
      documentId: 'proj',
      members: [
        { documentId: 'bid', fileName: 'bid.pdf' },
        { documentId: 'add2', fileName: 'add2.pdf' },
      ],
    })
    project = fillRegister(project, [{ documentId: 'bid', pages: older.pages }], () => 'sheet-1')
    project = applyIssue(project, {
      issue: { id: 'i1', name: 'Addendum 2', date: '2026-10-21' },
      rows: planIssue(project, [
        { fileId: 'f', fileName: 'add2.pdf', pages: [{ label: 'S-104' }] },
      ]),
      pagesOf: () => ({ documentId: 'add2', pageIds: ['q1'] }),
    }).project
    const documents = new Map([
      ['bid', older],
      ['add2', newer],
    ])
    const rows = (indexes: ReturnType<typeof indexOf>[]) =>
      issueImpactRows({
        project,
        issueId: 'i1',
        documentOf: (id: string) => documents.get(id) ?? null,
        indexes,
      }).filter((row) => row.section === 'views')
    const moved = rows([indexOf('bid', 'p1', 0), indexOf('add2', 'q1', 40, ['C.5'])])
    expect(moved).toHaveLength(1)
    expect(moved[0]).toMatchObject({
      id: 'view:sheet-1:view:0:v1',
      title: 'S-104 #2 · LEVEL 4 FRAMING PLAN',
      detail: `grids C.5 added, fit moved ${40 * 192} mm`,
      actions: ['reviewed'],
      resolution: null,
    })
    expect(Math.round((moved[0] as { movedMm: number }).movedMm)).toBe(40 * 192)
    expect(rows([indexOf('bid', 'p1', 0), indexOf('add2', 'q1', 0)])).toEqual([])
    expect(rows([])).toEqual([])
  })
})

describe('saveIssueCompare on sheet files (SR13, `SR-5`)', () => {
  const sf = (n: number) => `sf-${n.toString(16).padStart(64, '0')}`
  const box = (minX: number, minY: number, maxX: number, maxY: number) => ({
    minX,
    minY,
    maxX,
    maxY,
  })
  const project = () => ({
    ...createProjectDocument({ name: 'Tower', documentId: 'proj' }),
    issues: [{ id: 'i1', name: 'Bulletin 1', date: '2026-10-22', documentIds: [] }],
  })
  const titleBlock = box(800, 0, 900, 200)
  const inTitle = {
    change: 'changed' as const,
    olderMm: box(810, 10, 850, 20),
    newerMm: box(810, 10, 850, 20),
  }
  const wall = {
    change: 'added' as const,
    olderMm: box(100, 100, 200, 120),
    newerMm: box(100, 100, 200, 120),
  }
  const pair = (n: number, regions: IssueCompareRegion[]) => ({
    sheetId: `sheet-${n}`,
    older: { documentId: sf(n), pageId: `${sf(n)}-p0` },
    newer: { documentId: sf(n + 100), pageId: `${sf(n + 100)}-p0` },
    regions,
  })

  it('drops the title block’s regions and marks a pair with none left reissued', () => {
    const saved = saveIssueCompare(
      project(),
      'i1',
      [pair(1, [inTitle, wall]), pair(2, [inTitle])],
      () => titleBlock,
    )
    expect(saved.issues?.[0].compare).toEqual([
      { ...pair(1, [wall]) },
      { ...pair(2, []), reissued: true },
    ])
  })

  it('keeps every region without a title block, and reissues a pair Compare found nothing on', () => {
    const saved = saveIssueCompare(project(), 'i1', [pair(1, [inTitle]), pair(2, [])])
    expect(saved.issues?.[0].compare).toEqual([
      pair(1, [inTitle]),
      { ...pair(2, []), reissued: true },
    ])
  })

  it('stores member PDF pairs as given, and replaces a pair compared again', () => {
    const member = {
      sheetId: 'sheet-m',
      older: { documentId: 'bid', pageId: 'p1' },
      newer: { documentId: 'add2', pageId: 'q1' },
      regions: [inTitle],
    }
    const first = saveIssueCompare(project(), 'i1', [member, pair(1, [wall])], () => titleBlock)
    const again = saveIssueCompare(first, 'i1', [pair(1, [inTitle])], () => titleBlock)
    expect(again.issues?.[0].compare).toEqual([member, { ...pair(1, []), reissued: true }])
  })
})

describe('What changed for a sheet-file issue (SR-3)', () => {
  const sha = (c: string) => c.repeat(64)
  const rev = (id: string, issueId?: string) => ({
    documentId: `sf-${sha(id)}`,
    pageId: `sf-${sha(id)}-p0`,
    sha256: sha(id),
    ...(issueId ? { issueId } : {}),
  })
  const changed = {
    change: 'added' as const,
    olderMm: { minX: 100, minY: 100, maxX: 200, maxY: 120 },
    newerMm: { minX: 100, minY: 100, maxX: 200, maxY: 120 },
  }
  const pairOf = (sheet: { id: string; revisions: ReturnType<typeof rev>[] }) => ({
    sheetId: sheet.id,
    older: { documentId: sheet.revisions[0].documentId, pageId: sheet.revisions[0].pageId },
    newer: { documentId: sheet.revisions[1].documentId, pageId: sheet.revisions[1].pageId },
  })

  function bulletin() {
    const sheets = [
      { id: 'a', number: 'A-101', title: 'FLOOR PLAN', revisions: [rev('1'), rev('2', 'b3')] },
      { id: 'b', number: 'A-102', title: 'LEVEL 2', revisions: [rev('3'), rev('4', 'b3')] },
      { id: 'c', number: 'A-103', title: 'NEW PLAN', revisions: [rev('5', 'b3')] },
      { id: 'd', number: 'A-104', title: 'UNTOUCHED', revisions: [rev('6')] },
    ]
    const project = {
      ...createProjectDocument({ name: 'Tower', documentId: 'set-1' }),
      sheets,
      issues: [
        {
          id: 'b3',
          name: 'Bulletin 3',
          date: '2026-11-04',
          documentIds: [],
          compare: [
            { ...pairOf(sheets[0]), regions: [changed, changed] },
            { ...pairOf(sheets[1]), regions: [], reissued: true },
          ],
        },
      ],
    }
    return project as never as Parameters<typeof issueImpactRows>[0]['project']
  }

  const measurement = (id: string, pageId: string, x: number) =>
    ({
      id,
      kind: 'measure-polylength',
      pageId,
      typeId: 'gyp',
      geometry: {
        points: [
          { x, y: 110 },
          { x: x + 50, y: 110 },
        ],
      },
    }) as never

  it('lists revised and new sheets as a summary, reissued ones apart, with no action', () => {
    const project = bulletin()
    const newer = rev('2', 'b3').pageId
    const rows = issueImpactRows({
      project,
      issueId: 'b3',
      documentOf: () => null,
      projectRecords: {
        markupsOn: (pageId) =>
          pageId === newer ? [measurement('on', newer, 120), measurement('off', newer, 400)] : [],
        conditionName: (typeId) => (typeId === 'gyp' ? 'Gyp board Type A' : null),
      },
    })
    expect(rows.map((row) => [row.section, row.title, row.detail])).toEqual([
      ['drawings', 'A-103 NEW PLAN', 'New sheet'],
      ['drawings', 'A-101 FLOOR PLAN', '2 changes'],
      ['reissued', 'A-102 LEVEL 2', 'No change found outside the title block'],
    ])
    expect(rows.every((row) => row.actions.length === 0 && !row.resolution)).toBe(true)
    const a = rows.find((row) => row.id === 'drawing:a')
    expect(a).toMatchObject({
      status: 'revised',
      hint: {
        text: 'Gyp board Type A on changed areas',
        conditions: ['Gyp board Type A'],
        markupIds: ['on'],
      },
    })
    // No Takeoff or Estimate section (SR10).
    expect(rows.some((row) => row.section === 'takeoff' || row.section === 'estimate')).toBe(false)
  })

  it('gives no hint without the project records', () => {
    const rows = issueImpactRows({ project: bulletin(), issueId: 'b3', documentOf: () => null })
    expect(rows.find((row) => row.id === 'drawing:a')).toMatchObject({ hint: null })
  })
})

describe('rereadIssueRows (issue order, D4, IO8)', () => {
  const resolution = (rowId: string) => ({
    rowId,
    action: 'reviewed' as const,
    by: 'Ann',
    at: '2026-10-23T10:00:00Z',
  })
  const a = { documentId: 'pdf-a', pageId: 'a1', issueId: 'i1' }
  const b = { documentId: 'pdf-b', pageId: 'b1', issueId: 'i2' }
  const project = (
    revisions: (typeof a)[],
    issue: { resolutions?: ReturnType<typeof resolution>[]; closed?: true },
  ) => ({
    ...createProjectDocument({ name: 'P', documentId: 'p1' }),
    issues: [
      { id: 'i1', name: 'Issue 1', date: '2026-09-01', documentIds: ['pdf-a'] },
      {
        id: 'i2',
        name: 'Bulletin 1',
        date: '2026-10-01',
        documentIds: ['pdf-b'],
        ...issue,
      },
    ],
    sheets: [{ id: 's1', number: 'A-101', revisions }],
  })

  it('keeps resolutions on rows that still exist, and the issue closed', () => {
    const start = project([a, b], {
      resolutions: [resolution('drawing:s1'), resolution('takeoff:pdf-a:m1')],
      closed: true,
    })
    expect(rereadIssueRows(start, 'i2', 's1')).toBe(start)
  })

  it('drops the resolution of a row gone (the revision now first), keeps the others', () => {
    const start = project([b, a], {
      resolutions: [resolution('drawing:s1'), resolution('drawing:s2')],
      closed: true,
    })
    const next = rereadIssueRows(start, 'i2', 's1')
    expect(next.issues![1].resolutions!.map((each) => each.rowId)).toEqual(['drawing:s2'])
    expect(next.issues![1].closed).toBe(true)
  })

  it('reopens an issue that gets an unresolved row', () => {
    const start = project([a, b], {
      resolutions: [resolution('drawing:s2')],
      closed: true,
    })
    const next = rereadIssueRows(start, 'i2', 's1')
    expect(next.issues![1].closed).toBeUndefined()
    expect(next.issues![1].resolutions).toEqual([resolution('drawing:s2')])
  })
})

describe('issue-impact-work-items', () => {
  const NOW = '2026-11-09T10:00:00.000Z'

  function pdf(documentId: string, pageId: string): PdfDocument {
    const document = createPdfDocument({
      assetId: (documentId === 'bid' ? 'a' : 'b').repeat(64),
      fileName: `${documentId}.pdf`,
      byteLength: 10,
      pageCount: 1,
      pages: [{ sourceIndex: 0, widthMm: 400, heightMm: 300, rotation: 0 as const }],
      documentId,
    })
    document.pages[0].id = pageId
    document.pages[0].label = 'S-201'
    return document
  }

  function area(document: PdfDocument, id: string, x: number) {
    const type = document.records.measurementTypes.find((t) => t.kind === 'measure-area')!
    const loop = [
      { x, y: 10 },
      { x: x + 20, y: 10 },
      { x: x + 20, y: 30 },
      { x, y: 30 },
    ]
    document.records.markups.push(
      createMeasurementMarkup(
        document,
        {
          kind: 'measure-area',
          pageId: document.pages[0].id,
          typeId: type.id,
          author: 'Ann',
          at: NOW,
          geometry: { loops: [loop] },
        } as never,
        () => id,
      ),
    )
    return type.id
  }

  describe('Issue impact reads work-item lines (we-2e)', () => {
    it('flags a work-item pass of a markup under a cloud, with its $ effect', async () => {
      const older = pdf('bid', 'p1')
      const typeId = area(older, 'm-in', 10)
      area(older, 'm-out', 300)
      const newer = pdf('add2', 'q1')
      let project = createProjectDocument({
        name: 'P',
        documentId: 'proj',
        members: [
          { documentId: 'bid', fileName: 'bid.pdf' },
          { documentId: 'add2', fileName: 'add2.pdf' },
        ],
      })
      project = fillRegister(project, [{ documentId: 'bid', pages: older.pages }], () => 'sheet-1')
      const applied = applyIssue(project, {
        issue: { id: 'i1', name: 'Addendum 2', date: '2026-11-09' },
        rows: planIssue(project, [
          { fileId: 'f', fileName: 'add2.pdf', pages: [{ label: 'S-201' }] },
        ]),
        pagesOf: () => ({ documentId: 'add2', pageIds: ['q1'] }),
      })
      project = saveIssueCompare(applied.project, 'i1', [
        {
          ...applied.pairs[0],
          regions: [
            {
              change: 'changed',
              olderMm: { minX: 0, minY: 0, maxX: 50, maxY: 50 },
              newerMm: { minX: 0, minY: 0, maxX: 50, maxY: 50 },
            },
          ],
        },
      ])
      const documents = new Map([
        ['bid', older],
        ['add2', newer],
      ])
      const workItemPass = (id: string, markupId: string) => ({
        id,
        source: {
          kind: 'workItem',
          setId: 'proj',
          documentId: 'bid',
          rowId: `markup:${markupId}`,
          workItemId: 'wi-forms',
          conditionId: typeId,
          markupId,
        },
      })
      const rows = issueImpactRows({
        project,
        issueId: 'i1',
        documentOf: (id: string) => documents.get(id) ?? null,
        estimates: [
          {
            documentId: 'est',
            name: 'Bid',
            lines: [
              {
                id: 'l-forms',
                description: 'Set and strip forms',
                passes: [workItemPass('a', 'm-in')],
              },
              { id: 'l-other', description: 'Rebar', passes: [workItemPass('b', 'm-out')] },
            ],
          },
        ],
      })
      const estimateRows = rows.filter((row) => row.section === 'estimate')
      expect(estimateRows.map((row) => row.id)).toEqual(['estimate:est:l-forms'])
      expect(estimateRows[0]).toMatchObject({
        title: 'Set and strip forms',
        lineId: 'l-forms',
        markupIds: ['m-in'],
      })
      const priced = await withEstimateEffects(estimateRows, async (_estimateId, lineIds) =>
        lineIds.map((lineId) => ({ lineId, line: 480, total: 520, currency: 'USD', changes: 1 })),
      )
      expect(priced[0]).toMatchObject({ effect: { line: 480, total: 520, changes: 1 } })
    })
  })
})
