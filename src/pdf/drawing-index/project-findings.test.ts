/**
 * A project's findings across sheet revisions (SR18, `SR-B`): a finding on an entry of an earlier
 * revision follows to the same entry on the current one when the alignment maps it (views by detail
 * number, tags by text near the mapped place, schedule rows by their text), else it is detached with
 * the entry near its old place as Re-attach's candidate, which moves it to the current revision.
 */
import { describe, expect, it } from 'vitest'
import type { ProjectSheet, RevisionAlignment } from '../../persistence/project-register'
import type { SetFinding } from '../../persistence/set-findings'
import type { DocumentIndex, IndexedSheet, IndexedView } from './index-view'
import {
  alignmentChain,
  followedDocuments,
  followProjectFindings,
  mapBoxPt,
  retargetedFinding,
} from './project-findings'

const PT = 72 / 25.4
const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })
const ptBox = (b: ReturnType<typeof box>) => ({
  x: b.minX * PT,
  y: b.minY * PT,
  width: (b.maxX - b.minX) * PT,
  height: (b.maxY - b.minY) * PT,
})

const OLD = { documentId: 'sf-old', pageId: 'sf-old-p0' }
const NEW = { documentId: 'sf-new', pageId: 'sf-new-p0' }

/** Moved 10 mm right between the revisions. */
const ALIGNED: RevisionAlignment = {
  fromRevision: OLD.pageId,
  transform: { scale: 1, rotationDeg: 0, translateMm: { x: 10, y: 0 } },
  method: 'grid',
  residualMm: 0.2,
  confidence: 'auto-good',
}

const registerOf = (alignment?: RevisionAlignment): ProjectSheet[] => [
  {
    id: 's1',
    number: 'A1.01',
    revisions: [
      { issueId: 'issue-1', ...OLD },
      { issueId: 'issue-1', ...NEW, ...(alignment ? { alignment } : {}) },
    ],
  },
]

const view = (
  entryId: string,
  number: string | null,
  b = box(100, 100, 300, 300),
): IndexedView => ({
  entryId,
  id: entryId,
  number,
  title: 'PLAN',
  kind: 'plan',
  level: null,
  scale: null,
  boxMm: b,
  confidence: 'high',
})

function index(
  at: { documentId: string; pageId: string },
  views: IndexedView[] | null,
  extra: Partial<DocumentIndex> = {},
): DocumentIndex {
  const sheet: IndexedSheet = {
    entryId: 'sheet:0',
    pageId: at.pageId,
    pageNumber: 1,
    sourceIndex: 0,
    sheetNumber: 'A1.01',
    title: null,
    discipline: 'architectural',
    scale: null,
    confidence: 'high',
    titleBlockMm: box(780, 15, 900, 105),
    views,
  }
  return {
    documentId: at.documentId,
    name: 'A1.01',
    pageCount: 1,
    indexedPages: 1,
    state: 'current',
    sheets: [sheet],
    tables: [],
    tags: [],
    callouts: [],
    shapePages: [],
    shapes: [],
    tagLinks: {},
    unclaimed: [],
    spots: [],
    gridPages: [at.pageId],
    tablePages: [at.pageId],
    counts: [],
    ...extra,
  }
}

const tag = (at: { pageId: string }, entryId: string, text: string, b: ReturnType<typeof box>) => ({
  entryId,
  pageId: at.pageId,
  text,
  boxMm: b,
})

const classification = (entryId: string, b?: ReturnType<typeof box>): SetFinding => ({
  id: `f-${entryId}`,
  kind: 'classification',
  source: 'user',
  confidence: 1,
  entry: { ...OLD, entryId, ...(b ? { box: ptBox(b) } : {}) },
  field: 'level',
  value: 'LEVEL 2',
})

const element = (tagId: string, at: ReturnType<typeof box>): SetFinding => ({
  id: `e-${tagId}`,
  kind: 'element',
  source: 'user',
  confidence: 1,
  elementKind: 'door',
  mark: '101A',
  occurrences: [
    { ...OLD, tagId, at: { x: ((at.minX + at.maxX) / 2) * PT, y: ((at.minY + at.maxY) / 2) * PT } },
  ],
})

const contextOf = (sheets: ProjectSheet[], indexes: DocumentIndex[]) => ({
  sheets,
  indexOf: (id: string) => indexes.find((each) => each.documentId === id) ?? null,
})

describe('findings across revisions (SR18)', () => {
  it('follows a view by its detail number to the current revision (no alignment needed)', () => {
    const old = index(OLD, [view('view:0:old', '3')])
    const now = index(NEW, [
      view('view:0:a', '1'),
      view('view:0:new', '3', box(400, 100, 600, 300)),
    ])
    const finding = classification('view:0:old', box(100, 100, 300, 300))
    const result = followProjectFindings([finding], contextOf(registerOf(), [old, now]))
    expect(result.followed.has(finding.id)).toBe(true)
    expect(result.findings[0]).toMatchObject({
      entry: { documentId: NEW.documentId, pageId: NEW.pageId, entryId: 'view:0:new' },
    })
    // Read-time: the saved finding is not changed.
    expect(finding).toMatchObject({ entry: { documentId: OLD.documentId } })
  })

  it('follows a tag by its text near the place the alignment maps it to', () => {
    const at = box(200, 200, 210, 205)
    const old = index(OLD, [], { tags: [tag(OLD, 'tag:0:o', '101A', at)] })
    const now = index(NEW, [], {
      tags: [
        tag(NEW, 'tag:0:other', '101A', box(500, 500, 510, 505)),
        tag(NEW, 'tag:0:n', '101A', box(210, 200, 220, 205)),
      ],
    })
    const finding = element('tag:0:o', at)
    const result = followProjectFindings([finding], contextOf(registerOf(ALIGNED), [old, now]))
    expect(result.followed.has(finding.id)).toBe(true)
    const moved = result.findings[0]
    expect(moved.kind === 'element' && moved.occurrences[0]).toMatchObject({
      documentId: NEW.documentId,
      pageId: NEW.pageId,
      tagId: 'tag:0:n',
    })
    expect(followedDocuments([finding], registerOf(ALIGNED)).sort()).toEqual(['sf-new', 'sf-old'])
  })

  it('lists a finding that does not map as detached, with the entry near its old place', () => {
    const at = box(200, 200, 210, 205)
    const old = index(OLD, [], { tags: [tag(OLD, 'tag:0:o', '101A', at)] })
    // Not aligned; the tag on the new revision reads "101B" at the same place.
    const now = index(NEW, [], { tags: [tag(NEW, 'tag:0:n', '101B', at)] })
    const finding = element('tag:0:o', at)
    const result = followProjectFindings([finding], contextOf(registerOf(), [old, now]))
    expect(result.followed.size).toBe(0)
    const detached = result.detached.get(finding.id)!
    expect(detached.missing).toEqual(['occurrences.0.tagId'])
    expect(detached.moves['occurrences.0.tagId']).toMatchObject({ entryId: 'tag:0:n' })
    const reattached = retargetedFinding(finding, detached.moves)
    expect(reattached.kind === 'element' && reattached.occurrences[0]).toMatchObject({
      documentId: NEW.documentId,
      pageId: NEW.pageId,
      tagId: 'tag:0:n',
    })
  })

  it('says nothing while the current revision is not indexed for the entry', () => {
    const old = index(OLD, [view('view:0:old', '3')])
    const now = index(NEW, null)
    const finding = classification('view:0:old')
    const result = followProjectFindings([finding], contextOf(registerOf(), [old, now]))
    expect(result.findings[0]).toBe(finding)
    expect(result.detached.size).toBe(0)
  })

  it('follows a schedule row by its text on the new table', () => {
    const table = (at: { pageId: string }, entryId: string, rows: string[][]) => ({
      entryId,
      pageId: at.pageId,
      pageNumber: 1,
      title: 'DOOR SCHEDULE',
      boxMm: box(100, 300, 400, 500),
      rows,
      ruled: true,
      confidence: 'high' as const,
    })
    const old = index(OLD, [], { tables: [table(OLD, 'table:0:o', [['MARK'], ['101A'], ['102']])] })
    const now = index(NEW, [], {
      tables: [table(NEW, 'table:0:n', [['MARK'], ['100'], ['101A'], ['102']])],
    })
    const finding: SetFinding = {
      id: 'row',
      kind: 'element',
      source: 'user',
      confidence: 1,
      elementKind: 'door',
      mark: '101A',
      row: {
        table: { ...OLD, entryId: 'table:0:o', box: ptBox(box(100, 300, 400, 500)) },
        index: 1,
      },
      occurrences: [],
    }
    const same = { ...ALIGNED, transform: { ...ALIGNED.transform, translateMm: { x: 0, y: 0 } } }
    const result = followProjectFindings([finding], contextOf(registerOf(same), [old, now]))
    const moved = result.findings[0]
    expect(moved.kind === 'element' && moved.row).toMatchObject({
      table: { documentId: NEW.documentId, entryId: 'table:0:n' },
      index: 2,
    })
  })

  it('chains the alignments and stops at a failed one', () => {
    expect(alignmentChain(registerOf(ALIGNED)[0], 0)).toEqual([ALIGNED.transform])
    expect(alignmentChain(registerOf({ ...ALIGNED, confidence: 'failed' })[0], 0)).toBeNull()
    expect(alignmentChain(registerOf()[0], 0)).toBeNull()
    const moved = mapBoxPt([ALIGNED.transform], ptBox(box(0, 0, 10, 10)))
    expect(moved.x / PT).toBeCloseTo(10, 6)
    expect(moved.width / PT).toBeCloseTo(10, 6)
  })
})
