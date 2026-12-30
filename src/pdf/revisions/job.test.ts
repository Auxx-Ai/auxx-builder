/**
 * The revision alignment job: a new revision's sheet file aligned onto the revision before it, the
 * snapshot of the superseded revision's records kept, the record and the issue's Compare regions
 * written in one project step; skips and failures.
 */
import { describe, expect, it } from 'vitest'
import { createProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import {
  PROJECT_REGISTER_LIMITS,
  type ProjectSheetRevision,
  projectRegisterErrors,
} from '../../persistence/project-register'
import { applySimilarity, type PdfSimilarityTransform } from '../model/page-alignment'
import { memorySheetStorage } from '../store/project-memory-storage'
import type { RevisionPageGeometry } from './align'
import { neighbourChanges, registerOrder } from '../project/neighbour-changes'
import { revisionChain } from './chain'
import {
  alignSheetRevision,
  neighbourWorkItems,
  realignNeighbours,
  registerStepChanges,
  type RevisionAlignmentDeps,
  revisionGeometryFrom,
} from './job'
import { readRevisionSnapshot, revisionSnapshotId } from './snapshot'
import { revisionAlignmentPick, revisionAlignRequest } from './confirm'

const sha = (n: number) => n.toString(16).padStart(64, '0')
const OFFSET: PdfSimilarityTransform = { scale: 1, rotationDeg: 0, translateMm: { x: 12, y: -7 } }

const grid = (map: (p: { x: number; y: number }) => { x: number; y: number }) => [
  {
    crossings: ['A', 'B', 'C'].flatMap((letter, i) =>
      ['1', '2'].map((n, j) => ({
        grids: [letter, n] as [string, string],
        point: map({ x: 100 + 100 * i, y: 100 + 80 * j }),
      })),
    ),
  },
]

const project = (): ProjectDocument => ({
  ...createProjectDocument({ name: 'P', documentId: 'p1' }),
  // The initial set (Issue 1), then Bulletin 3 (`issues[1]`).
  issues: [
    { id: 'issue-1', name: 'Issue 1', date: '2026-09-01', documentIds: [] },
    { id: 'b3', name: 'Bulletin 3', date: '2026-11-04', documentIds: ['vol'] },
  ],
  sheets: [
    {
      id: 's1',
      number: 'S-201',
      revisions: [
        {
          issueId: 'issue-1',
          documentId: `sf-${sha(1)}`,
          pageId: `sf-${sha(1)}-p0`,
          sha256: sha(1),
        },
        {
          documentId: `sf-${sha(2)}`,
          pageId: `sf-${sha(2)}-p0`,
          sha256: sha(2),
          issueId: 'b3',
        },
      ],
    },
  ],
})

type Region = Awaited<ReturnType<RevisionAlignmentDeps['compare']>>['regions'][number]

function deps(
  changed: 'little' | 'everything' = 'little',
  options: {
    titleBlockMm?: { minX: number; minY: number; maxX: number; maxY: number }
    frameMm?: { minX: number; minY: number; maxX: number; maxY: number }
    regions?: Region[]
    start?: ProjectDocument
  } = {},
) {
  let current = options.start ?? project()
  const storage = memorySheetStorage()
  const geometry: Record<string, RevisionPageGeometry> = {
    [sha(1)]: { widthMm: 900, heightMm: 600, rotation: 0, gridViews: grid((p) => p) },
    [sha(2)]: {
      widthMm: 900,
      heightMm: 600,
      rotation: 0,
      gridViews: grid((p) => applySimilarity(OFFSET, p)),
      ...(options.titleBlockMm ? { titleBlockMm: options.titleBlockMm } : {}),
      ...(options.frameMm ? { frameMm: options.frameMm } : {}),
    },
  }
  const box = { minX: 300, minY: 100, maxX: 340, maxY: 140 }
  const compared: PdfSimilarityTransform[] = []
  const value: RevisionAlignmentDeps & { compared: typeof compared } = {
    compared,
    readProject: async () => current,
    async editProject(_id, _label, change) {
      const next = change(current)
      if (typeof next === 'string') return { ok: false, reason: next }
      current = next
      return { ok: true }
    },
    storage,
    geometryOf: async (_project, id) => geometry[id] ?? null,
    async compare(_project, _older, _newer, transform) {
      compared.push(transform)
      return {
        regions: options.regions ?? [
          {
            change: 'changed' as const,
            newerMm: changed === 'little' ? box : { minX: 0, minY: 0, maxX: 900, maxY: 600 },
            olderMm: box,
            addedPx: 500,
            removedPx: 500,
          },
        ],
        pxPerMm: 2,
        newerSizeMm: { widthMm: 900, heightMm: 600 },
        olderInkPx: 50_000,
        newerInkPx: 50_000,
      }
    },
  }
  return { deps: value, storage, project: () => current }
}

const item = { projectId: 'p1', sha256: sha(2) }
const signal = new AbortController().signal

describe('alignSheetRevision', () => {
  it('aligns, keeps a snapshot and writes the record and the issue’s Compare result', async () => {
    const { deps: d, storage, project: now } = deps()
    await storage.saveRecords('p1', {
      writes: [
        {
          sheetId: 's1',
          baseRevision: null,
          records: {
            pdfSchemaVersion: 40,
            setupRevision: 0,
            markups: [{ id: 'm1', pageId: `sf-${sha(1)}-p0` }],
            groups: [],
            calibrations: [],
          },
        },
      ],
    })
    const result = await alignSheetRevision(d, item, signal)
    expect(result.status).toBe('aligned')
    const revision = now().sheets![0].revisions[1]
    expect(revision.alignment).toMatchObject({
      fromRevision: `sf-${sha(1)}-p0`,
      method: 'grid',
      confidence: 'auto-good',
    })
    expect(revision.alignment!.transform.translateMm.x).toBeCloseTo(12)
    expect(projectRegisterErrors(now().sheets, now().issues)).toEqual([])
    expect(now().issues![1].compare).toEqual([
      expect.objectContaining({
        sheetId: 's1',
        newer: { documentId: `sf-${sha(2)}`, pageId: `sf-${sha(2)}-p0` },
        regions: [expect.objectContaining({ change: 'changed' })],
      }),
    ])
    const snapshot = await readRevisionSnapshot(storage, 'p1', 's1', `sf-${sha(1)}-p0`)
    expect(snapshot?.markups).toEqual([{ id: 'm1', pageId: `sf-${sha(1)}-p0` }])
    expect(await storage.sheetIds('p1')).toContain(revisionSnapshotId('s1', `sf-${sha(1)}-p0`))
    // Once aligned, the revision is not aligned again.
    expect((await alignSheetRevision(d, item, signal)).status).toBe('skipped')
  })

  it('records a failed alignment and saves no Compare result', async () => {
    const { deps: d, project: now } = deps('everything')
    const result = await alignSheetRevision(d, item, signal)
    expect(result.status).toBe('aligned')
    expect(now().sheets![0].revisions[1].alignment?.confidence).toBe('failed')
    expect(now().issues![1].compare).toBeUndefined()
  })

  it('skips a first revision, an unknown file and spec sections', async () => {
    const { deps: d } = deps()
    expect((await alignSheetRevision(d, { projectId: 'p1', sha256: sha(1) }, signal)).status).toBe(
      'skipped',
    )
    expect((await alignSheetRevision(d, { projectId: 'p1', sha256: sha(9) }, signal)).status).toBe(
      'skipped',
    )
  })
})

describe('alignSheetRevision: revised or reissued (SR-1)', () => {
  // The title block in the lower right corner; the date in it is the only change of a full set.
  const titleBlockMm = { minX: 780, minY: 480, maxX: 890, maxY: 590 }
  const region = (newerMm: Region['newerMm'], change: Region['change'] = 'changed'): Region => ({
    change,
    newerMm,
    olderMm: newerMm,
    addedPx: 40,
    removedPx: 40,
  })
  const date = region({ minX: 840, minY: 570, maxX: 870, maxY: 575 })

  it('records a revision whose only change is the title block date as reissued', async () => {
    const { deps: d, project: now } = deps('little', { titleBlockMm, regions: [date] })
    const result = await alignSheetRevision(d, item, signal)
    expect(result).toMatchObject({ status: 'aligned', change: 'reissued' })
    expect(now().sheets![0].revisions[1].alignment?.confidence).toBe('auto-good')
    expect(now().issues![1].compare).toEqual([
      expect.objectContaining({ sheetId: 's1', regions: [], reissued: true }),
    ])
    expect(projectRegisterErrors(now().sheets, now().issues)).toEqual([])
  })

  it('keeps a faint added line outside the title block: revised', async () => {
    const faint = region({ minX: 200, minY: 300, maxX: 201, maxY: 340 }, 'added')
    const { deps: d, project: now } = deps('little', { titleBlockMm, regions: [date, faint] })
    expect(await alignSheetRevision(d, item, signal)).toMatchObject({ change: 'revised' })
    const [stored] = now().issues![1].compare!
    expect(stored.reissued).toBeUndefined()
    expect(stored.regions).toEqual([expect.objectContaining({ change: 'added' })])
  })

  it('keeps a region straddling the title block’s border, and every region without one', async () => {
    const straddling = region({ minX: 770, minY: 500, maxX: 800, maxY: 520 })
    const first = deps('little', { titleBlockMm, regions: [straddling] })
    expect(await alignSheetRevision(first.deps, item, signal)).toMatchObject({ change: 'revised' })
    expect(first.project().issues![1].compare![0].regions).toHaveLength(1)
    const second = deps('little', { regions: [date] })
    expect(await alignSheetRevision(second.deps, item, signal)).toMatchObject({ change: 'revised' })
    expect(second.project().issues![1].compare![0].regions).toHaveLength(1)
  })

  it('does not read a revised sheet cut to no regions by the issue’s limit as reissued', async () => {
    const start = project()
    const full = Array.from({ length: PROJECT_REGISTER_LIMITS.regions }, () => ({
      change: 'added' as const,
      olderMm: { minX: 0, minY: 0, maxX: 1, maxY: 1 },
      newerMm: { minX: 0, minY: 0, maxX: 1, maxY: 1 },
    }))
    start.issues![1].compare = [
      {
        sheetId: 'other',
        older: { documentId: 'a', pageId: 'a0' },
        newer: { documentId: 'b', pageId: 'b0' },
        regions: full,
      },
    ]
    const faint = region({ minX: 200, minY: 300, maxX: 201, maxY: 340 }, 'added')
    const { deps: d, project: now } = deps('little', { titleBlockMm, regions: [faint], start })
    expect(await alignSheetRevision(d, item, signal)).toMatchObject({ change: 'revised' })
    const stored = now().issues![1].compare!.find((each) => each.sheetId === 's1')!
    expect(stored.regions).toEqual([])
    expect(stored.reissued).toBeUndefined()
  })

  it('reads a failed alignment as not compared', async () => {
    const { deps: d } = deps('everything', { titleBlockMm })
    expect(await alignSheetRevision(d, item, signal)).toMatchObject({ change: null })
  })
})

describe('alignSheetRevision: the margin outside the frame (WO9, WO-1)', () => {
  // The frame 10 mm in from the 900 × 600 sheet's edges; the plot stamp below it in the margin.
  const frameMm = { minX: 10, minY: 10, maxX: 890, maxY: 590 }
  const region = (newerMm: Region['newerMm']): Region => ({
    change: 'changed',
    newerMm,
    olderMm: newerMm,
    addedPx: 40,
    removedPx: 40,
  })
  const plotStamp = region({ minX: 20, minY: 2, maxX: 140, maxY: 6 })
  const filePath = region({ minX: 893, minY: 100, maxX: 897, maxY: 300 })

  it('drops a plot stamp outside the frame: a sheet with only margin changes is reissued', async () => {
    const { deps: d, project: now } = deps('little', { frameMm, regions: [plotStamp, filePath] })
    expect(await alignSheetRevision(d, item, signal)).toMatchObject({ change: 'reissued' })
    expect(now().issues![1].compare).toEqual([
      expect.objectContaining({ sheetId: 's1', regions: [], reissued: true }),
    ])
  })

  it('keeps a region straddling the frame and the changes inside it', async () => {
    const straddling = region({ minX: 20, minY: 4, maxX: 60, maxY: 30 })
    const inside = region({ minX: 300, minY: 100, maxX: 340, maxY: 140 })
    const { deps: d, project: now } = deps('little', {
      frameMm,
      regions: [plotStamp, straddling, inside],
    })
    expect(await alignSheetRevision(d, item, signal)).toMatchObject({ change: 'revised' })
    expect(now().issues![1].compare![0].regions.map((each) => each.newerMm)).toEqual([
      straddling.newerMm,
      inside.newerMm,
    ])
  })

  it('keeps every region of a sheet with no frame found', async () => {
    const { deps: d, project: now } = deps('little', { regions: [plotStamp] })
    expect(await alignSheetRevision(d, item, signal)).toMatchObject({ change: 'revised' })
    expect(now().issues![1].compare![0].regions).toHaveLength(1)
  })
})

describe('revisionGeometryFrom', () => {
  it('takes the plan views’ grids, the title block, the frame and the text', () => {
    const geometry = revisionGeometryFrom({
      widthMm: 900,
      heightMm: 600,
      rotation: 0,
      runs: [
        {
          text: 'SHEET NUMBER',
          startMm: { x: 1, y: 2 },
          endMm: { x: 3, y: 2 },
          upMm: { x: 0, y: 1 },
          boxMm: { minX: 1, minY: 2, maxX: 3, maxY: 3 },
          endsLine: true,
        },
      ],
      views: [
        {
          entryId: 'view:1',
          id: 'v1',
          number: '1',
          title: 'PLAN',
          kind: 'plan',
          level: null,
          scale: null,
          boxMm: { minX: 0, minY: 0, maxX: 10, maxY: 10 },
          confidence: 'high',
          grids: {
            names: [],
            families: [],
            crossings: [{ grids: ['A', '1'], point: { x: 5, y: 5 } }],
            range: null,
          },
        },
        {
          entryId: 'view:2',
          id: 'v2',
          number: '2',
          title: 'KEY PLAN',
          kind: 'plan',
          planType: 'key',
          level: null,
          scale: null,
          boxMm: { minX: 0, minY: 0, maxX: 10, maxY: 10 },
          confidence: 'high',
          grids: {
            names: [],
            families: [],
            crossings: [{ grids: ['A', '1'], point: { x: 5, y: 5 } }],
            range: null,
          },
        },
      ],
      titleBlockMm: { minX: 0, minY: 0, maxX: 50, maxY: 50 },
    })
    expect(geometry.gridViews).toHaveLength(1)
    expect(geometry.texts).toEqual([{ text: 'SHEET NUMBER', at: { x: 1, y: 2 } }])
    expect(geometry.frameMm).toBeNull()
  })
})

describe('realignNeighbours (issue order, D4)', () => {
  // Three drawings of S-201: Issue 1 (sha 1), Bulletin 3 (sha 3) and Bulletin 4 (sha 2), each
  // drawn at its own offset of the same grid.
  const B3: PdfSimilarityTransform = {
    scale: 1,
    rotationDeg: 0,
    translateMm: { x: 5, y: 3 },
  }
  const at = (transform: PdfSimilarityTransform) => grid((p) => applySimilarity(transform, p))
  const geometry: Record<string, RevisionPageGeometry> = {
    [sha(1)]: {
      widthMm: 900,
      heightMm: 600,
      rotation: 0,
      gridViews: grid((p) => p),
    },
    [sha(2)]: {
      widthMm: 900,
      heightMm: 600,
      rotation: 0,
      gridViews: at(OFFSET),
    },
    [sha(3)]: { widthMm: 900, heightMm: 600, rotation: 0, gridViews: at(B3) },
  }
  const ref = (n: number) => ({
    documentId: `sf-${sha(n)}`,
    pageId: `sf-${sha(n)}-p0`,
  })
  const revision = (n: number, issueId: string) => ({
    ...ref(n),
    sha256: sha(n),
    issueId,
  })
  const region = {
    change: 'changed' as const,
    olderMm: { minX: 300, minY: 100, maxX: 340, maxY: 140 },
    newerMm: { minX: 300, minY: 100, maxX: 340, maxY: 140 },
  }
  const resolution = (rowId: string) => ({
    rowId,
    action: 'reviewed' as const,
    by: 'Ann',
    at: '2026-10-23T10:00:00Z',
  })
  /** Issue 1, then Bulletin 4 (sha 2) aligned and compared onto it. */
  const start = (): ProjectDocument => ({
    ...createProjectDocument({ name: 'P', documentId: 'p1' }),
    issues: [
      { id: 'issue-1', name: 'Issue 1', date: '2026-09-01', documentIds: [] },
      {
        id: 'b4',
        name: 'Bulletin 4',
        date: '2026-11-04',
        documentIds: [],
        compare: [{ sheetId: 's1', older: ref(1), newer: ref(2), regions: [region] }],
        resolutions: [
          resolution('reissued:s1'),
          resolution('drawing:s1'),
          resolution('drawing:s9'),
        ],
      },
    ],
    sheets: [
      {
        id: 's1',
        number: 'S-201',
        revisions: [
          revision(1, 'issue-1'),
          {
            ...revision(2, 'b4'),
            alignment: {
              fromRevision: ref(1).pageId,
              transform: OFFSET,
              method: 'grid',
              residualMm: 0,
              confidence: 'confirmed',
            },
          },
        ],
      },
    ],
  })
  /** `project` with sheet s1's revisions in `order` and issue `issue` spliced in at `index`. */
  const reordered = (
    project: ProjectDocument,
    order: ProjectSheetRevision[],
    issue?: { id: string; name: string; index: number },
  ): ProjectDocument => {
    const issues = [...project.issues!]
    if (issue)
      issues.splice(issue.index, 0, {
        id: issue.id,
        name: issue.name,
        date: '2026-10-01',
        documentIds: [],
      })
    return {
      ...project,
      issues,
      sheets: [{ ...project.sheets![0], revisions: order }],
    }
  }

  function run(
    before: ProjectDocument,
    after: ProjectDocument,
    options: { frameMm?: RevisionPageGeometry['frameMm']; regions?: (typeof region)[] } = {},
  ) {
    let current = after
    const storage = memorySheetStorage()
    const compared: [string, string][] = []
    const d: RevisionAlignmentDeps = {
      readProject: async () => current,
      async editProject(_id, _label, change) {
        const next = change(current)
        if (typeof next === 'string') return { ok: false, reason: next }
        current = next
        return { ok: true }
      },
      storage,
      geometryOf: async (_project, id) =>
        geometry[id] ? { ...geometry[id], frameMm: options.frameMm ?? null } : null,
      async compare(_project, older, newer) {
        compared.push([older, newer])
        return {
          regions: (options.regions ?? [region]).map((each) => ({
            ...each,
            addedPx: 500,
            removedPx: 500,
          })),
          pxPerMm: 2,
          newerSizeMm: { widthMm: 900, heightMm: 600 },
          olderInkPx: 50_000,
          newerInkPx: 50_000,
        }
      },
    }
    const changes = neighbourChanges(registerOrder(before.sheets), after.sheets!)
    const [item] = neighbourWorkItems('p1', changes)
    return { deps: d, item: item!, storage, compared, project: () => current }
  }

  const records = (pageId: string) => ({
    writes: [
      {
        sheetId: 's1',
        baseRevision: null,
        records: {
          pdfSchemaVersion: 40,
          setupRevision: 0,
          markups: [{ id: 'm1', pageId }],
          groups: [],
          calibrations: [],
        },
      },
    ],
  })

  it('keeps an alignment confirmed in the step and compares the new pair through it (RL-2)', async () => {
    const before = start()
    const [r1, r2] = before.sheets![0].revisions
    const confirmed = {
      fromRevision: ref(3).pageId,
      transform: OFFSET,
      method: 'grid' as const,
      residualMm: 0,
      confidence: 'confirmed' as const,
    }
    const after = reordered(before, [r1, revision(3, 'b3'), { ...r2, alignment: confirmed }], {
      id: 'b3',
      name: 'Bulletin 3',
      index: 1,
    })
    const { deps: d, item, compared, project: now } = run(before, after)
    await realignNeighbours(d, item, signal)
    expect(compared).toContainEqual([sha(3), sha(2)])
    const sheet = now().sheets![0]
    expect(sheet.revisions[2].alignment).toEqual(confirmed)
    expect(now().issues!.find((issue) => issue.id === 'b4')!.compare).toMatchObject([
      { older: ref(3), newer: ref(2) },
    ])
  })

  it('aligns a revision placed in the middle and the one after it: every revision maps on', async () => {
    const before = start()
    const [r1, r2] = before.sheets![0].revisions
    const after = reordered(before, [r1, revision(3, 'b3'), r2], {
      id: 'b3',
      name: 'Bulletin 3',
      index: 1,
    })
    const { deps: d, item, storage, project: now } = run(before, after)
    await storage.saveRecords('p1', records(ref(1).pageId))
    const result = await realignNeighbours(d, item, signal)
    expect(result.aligned.map((each) => each.pageId)).toEqual([ref(3).pageId, ref(2).pageId])
    const sheet = now().sheets![0]
    expect(sheet.revisions[1].alignment?.fromRevision).toBe(ref(1).pageId)
    // The confirmed alignment from Issue 1 is replaced by one from Bulletin 3 (IO14).
    expect(sheet.revisions[2].alignment).toMatchObject({
      fromRevision: ref(3).pageId,
      confidence: 'auto-good',
    })
    for (const n of [1, 3]) {
      const chain = revisionChain(sheet, ref(n).pageId)
      expect(chain.kind).toBe('mapped')
      const point = { x: 250, y: 140 }
      const own = n === 1 ? point : applySimilarity(B3, point)
      if (chain.kind === 'mapped') {
        const mapped = applySimilarity(chain.transform, own)
        const expected = applySimilarity(OFFSET, point)
        expect(mapped.x).toBeCloseTo(expected.x)
        expect(mapped.y).toBeCloseTo(expected.y)
      }
    }
    // Bulletin 4's Compare is against Bulletin 3 now; Bulletin 3 has its own against Issue 1.
    const issue = (id: string) => now().issues!.find((each) => each.id === id)!
    expect(issue('b4').compare).toEqual([
      expect.objectContaining({ sheetId: 's1', older: ref(3), newer: ref(2) }),
    ])
    expect(issue('b3').compare).toEqual([
      expect.objectContaining({ sheetId: 's1', older: ref(1), newer: ref(3) }),
    ])
    // Resolutions stay on the rows that still exist (the sheet's Drawings row, another sheet's).
    expect(issue('b4').resolutions!.map((each) => each.rowId)).toEqual(['drawing:s1', 'drawing:s9'])
    // History: nothing superseded, no snapshot.
    expect(await readRevisionSnapshot(storage, 'p1', 's1', ref(1).pageId)).toBeNull()
    expect(projectRegisterErrors(now().sheets, now().issues)).toEqual([])
  })

  it('drops the margin outside the frame from the recomputed Compares (WO9)', async () => {
    const before = start()
    const [r1, r2] = before.sheets![0].revisions
    const after = reordered(before, [r1, revision(3, 'b3'), r2], {
      id: 'b3',
      name: 'Bulletin 3',
      index: 1,
    })
    const plotStamp = {
      ...region,
      olderMm: { minX: 20, minY: 2, maxX: 140, maxY: 6 },
      newerMm: { minX: 20, minY: 2, maxX: 140, maxY: 6 },
    }
    const {
      deps: d,
      item,
      project: now,
    } = run(before, after, {
      frameMm: { minX: 10, minY: 10, maxX: 890, maxY: 590 },
      regions: [plotStamp],
    })
    const result = await realignNeighbours(d, item, signal)
    expect(result.aligned.map((each) => each.change)).toEqual(['reissued', 'reissued'])
    for (const id of ['b3', 'b4'])
      expect(now().issues!.find((each) => each.id === id)!.compare).toEqual([
        expect.objectContaining({ sheetId: 's1', regions: [], reissued: true }),
      ])
  })

  it('recomputes Compare only where the revision before changed (an issue at the start)', async () => {
    const before = start()
    const [r1, r2] = before.sheets![0].revisions
    const after = reordered(before, [revision(3, 'b0'), r1, r2], {
      id: 'b0',
      name: 'Addendum',
      index: 0,
    })
    const { deps: d, item, compared, project: now } = run(before, after)
    const result = await realignNeighbours(d, item, signal)
    expect(result.aligned.map((each) => each.pageId)).toEqual([ref(1).pageId])
    expect(compared.every(([older, newer]) => older === sha(3) && newer === sha(1))).toBe(true)
    const sheet = now().sheets![0]
    expect(sheet.revisions[0].alignment).toBeUndefined()
    expect(sheet.revisions[1].alignment?.fromRevision).toBe(ref(3).pageId)
    // Bulletin 4's revision before did not change: its alignment and Compare are as they were.
    expect(sheet.revisions[2]).toEqual(r2)
    expect(now().issues!.find((each) => each.id === 'b4')).toEqual(before.issues![1])
    expect(now().issues!.find((each) => each.id === 'issue-1')!.compare).toEqual([
      expect.objectContaining({ older: ref(3), newer: ref(1) }),
    ])
  })

  it('drops the alignment and the old Compare of a revision now first', async () => {
    const before = start()
    const [r1, r2] = before.sheets![0].revisions
    const after = reordered(before, [r2, r1])
    const { deps: d, item, project: now } = run(before, after)
    const result = await realignNeighbours(d, item, signal)
    expect(result.first).toBe(1)
    const sheet = now().sheets![0]
    expect(sheet.revisions[0].alignment).toBeUndefined()
    expect(sheet.revisions[1].alignment?.fromRevision).toBe(ref(2).pageId)
    expect(now().issues!.find((each) => each.id === 'b4')!.compare).toBeUndefined()
    expect(revisionChain(sheet, ref(2).pageId).kind).toBe('mapped')
  })

  it('takes a snapshot only when a revision added at the end supersedes the current one', async () => {
    const before = start()
    const [r1, r2] = before.sheets![0].revisions
    const after = reordered(before, [r1, r2, revision(3, 'b5')], {
      id: 'b5',
      name: 'Bulletin 5',
      index: 2,
    })
    const { deps: d, item, storage } = run(before, after)
    expect(item.change.current).toBe(true)
    await storage.saveRecords('p1', records(ref(2).pageId))
    await realignNeighbours(d, item, signal)
    expect((await readRevisionSnapshot(storage, 'p1', 's1', ref(2).pageId))?.markups).toEqual([
      { id: 'm1', pageId: ref(2).pageId },
    ])
  })

  it('leaves a revision aligned from its revision before already (a second item)', async () => {
    const before = start()
    const [r1, r2] = before.sheets![0].revisions
    const after = reordered(before, [r1, revision(3, 'b3'), r2], {
      id: 'b3',
      name: 'Bulletin 3',
      index: 1,
    })
    const { deps: d, item, compared } = run(before, after)
    await realignNeighbours(d, item, signal)
    const runs = compared.length
    const again = await realignNeighbours(d, { ...item, sha256: 'again' }, signal)
    expect(again.aligned).toEqual([])
    expect(compared).toHaveLength(runs)
  })

  it('leaves a change the register does not show (not saved yet, or undone since)', async () => {
    const before = start()
    const [r1, r2] = before.sheets![0].revisions
    const after = reordered(before, [r2, r1])
    const { deps: d, item, compared } = run(before, after)
    const result = await realignNeighbours({ ...d, readProject: async () => before }, item, signal)
    expect(result).toEqual({ sheetId: 's1', aligned: [], first: 0 })
    expect(compared).toEqual([])
  })

  it('reads a register step’s neighbour changes from its sheets’ orders', () => {
    const before = start()
    const [r1, r2] = before.sheets![0].revisions
    const after = reordered(before, [r2, r1])
    const changes = registerStepChanges({
      sheetIds: ['s1'],
      before: { sheets: before.sheets! },
      after: { sheets: after.sheets! },
    })
    expect(changes).toEqual([expect.objectContaining({ sheetId: 's1', current: true })])
    expect(
      registerStepChanges({
        sheetIds: [],
        before: { sheets: before.sheets! },
        after: { sheets: after.sheets! },
      }),
    ).toEqual([])
  })
})

describe('confirm', () => {
  const sheet = {
    id: 's1',
    number: 'S-201',
    revisions: [
      { documentId: 'd1', pageId: 'r1', issueId: 'i1' },
      {
        documentId: 'd2',
        pageId: 'r2',
        issueId: 'i1',
        alignment: {
          fromRevision: 'r1',
          transform: { scale: 1, rotationDeg: 0, translateMm: { x: 0, y: 0 } },
          method: 'identity' as const,
          residualMm: 0,
          confidence: 'failed' as const,
        },
      },
    ],
  }

  describe('revisionAlignmentPick', () => {
    it('opens on the revision before and writes a confirmed record', async () => {
      expect(revisionAlignRequest(sheet, 'r2', 'project')).toEqual({
        older: { documentId: 'project', pageId: 'r1' },
        newer: { documentId: 'project', pageId: 'r2' },
      })
      expect(revisionAlignRequest(sheet, 'r1', 'project')).toBeNull()
      let project: ProjectDocument = {
        ...createProjectDocument({ name: 'P', documentId: 'p' }),
        sheets: [sheet],
      }
      let confirmed = false
      const pick = revisionAlignmentPick({
        sheetId: 's1',
        number: 'S-201',
        pageId: 'r2',
        by: 'Ann',
        async editProject(_label, change) {
          const next = change(project)
          if (typeof next === 'string') return { ok: false, reason: next }
          project = next
          return { ok: true }
        },
        onConfirmed: () => (confirmed = true),
      })
      const t = { scale: 1, rotationDeg: 0, translateMm: { x: 5, y: 2 } }
      const pairs = [
        { x: 0, y: 0 },
        { x: 300, y: 0 },
        { x: 0, y: 200 },
      ].map((older) => ({ older, newer: applySimilarity(t, older) }))
      expect(
        pick.result(pairs, revisionAlignRequest(sheet, 'r2', 'project')!).error,
      ).toBeUndefined()
      expect(await pick.save(pairs, revisionAlignRequest(sheet, 'r2', 'project')!)).toBeNull()
      expect(confirmed).toBe(true)
      expect(project.sheets![0].revisions[1].alignment).toMatchObject({
        confidence: 'confirmed',
        confirmedBy: 'Ann',
        method: 'points',
      })
      expect(
        pick.result(pairs.slice(0, 1), revisionAlignRequest(sheet, 'r2', 'project')!).error,
      ).toBe(true)
    })
  })
})
