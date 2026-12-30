/**
 * The after-work worked out from the saved project: the register's current drawing files missing a
 * queued pass go to the index queue at the lowest priority, later revisions with no alignment
 * record to the alignment queue; spec sections, member PDF pages, aligned and failed revisions are
 * left out, and calling it again queues only what is still owed. Revisions in the middle of a chain
 * (an intake placed into the history and cut off before its neighbour work, issue order D4) go to
 * the same queue as neighbour work, one item per sheet.
 */
import { describe, expect, it, vi } from 'vitest'
import type {
  DrawingIndexEntryMeta,
  DrawingIndexStore,
} from '../../persistence/drawing-index-store'
import { createProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import { type ProjectSheetRevision, registerAssetIds } from '../../persistence/project-register'
import { sheetFileDocumentId, sheetFilePageId } from '../../persistence/sheet-file-ref'
import { type IndexPass, PASS_VERSIONS } from '../drawing-index/passes'
import { createSheetIndexQueue, type SheetIndexItem } from '../drawing-index/sheet-queue'
import { isNeighbourWorkItem } from '../revisions/job'
import {
  INTAKE_AFTER_WORK,
  pendingAlignmentFiles,
  pendingNeighbourWork,
  queueIntakeAfterWork,
  unindexedSheetFiles,
} from './after-work'
import { QUEUED_PASSES, queueItems } from './index-queue'

const sha = (c: string) => c.repeat(64)
const pageOf = (sha256: string) => sheetFilePageId(sha256, 0)
const PROJECT = 'proj-1'

const file = (sha256: string, extra: Partial<ProjectSheetRevision> = {}): ProjectSheetRevision => ({
  documentId: sheetFileDocumentId(sha256),
  pageId: sheetFilePageId(sha256, 0),
  sha256,
  issueId: 'issue-1',
  ...extra,
})

const aligned = (from: string, confidence: 'auto-good' | 'failed' = 'auto-good') => ({
  alignment: {
    fromRevision: sheetFilePageId(from, 0),
    transform: { scale: 1, rotationDeg: 0, translateMm: { x: 0, y: 0 } },
    method: 'identity' as const,
    residualMm: 0,
    confidence,
  },
})

/**
 * A-101 revised, not aligned (pending); A-102 revised and aligned; A-103 one revision; A-104
 * revised, its alignment failed; a spec section revised; G-001 on a member PDF's page.
 */
function project(): ProjectDocument {
  return {
    ...createProjectDocument({ name: 'Fig', documentId: PROJECT }),
    issues: [{ id: 'issue-1', name: 'Issue 1', date: '2026-10-01', documentIds: [] }],
    sheets: [
      { id: 's1', number: 'A-101', revisions: [file(sha('1')), file(sha('2'))] },
      {
        id: 's2',
        number: 'A-102',
        revisions: [file(sha('3')), file(sha('4'), aligned(sha('3')))],
      },
      { id: 's3', number: 'A-103', revisions: [file(sha('5'))] },
      {
        id: 's4',
        number: 'A-104',
        revisions: [file(sha('6')), file(sha('7'), aligned(sha('6'), 'failed'))],
      },
      { id: 's5', number: '092900', kind: 'spec', revisions: [file(sha('8')), file(sha('9'))] },
      {
        id: 's6',
        number: 'G-001',
        revisions: [{ documentId: 'member-pdf', pageId: 'mp-1', issueId: 'issue-1' }],
      },
    ],
  }
}

const meta = (assetId: string, pass: IndexPass, complete = true): DrawingIndexEntryMeta => ({
  assetId,
  sourceIndex: 0,
  pass,
  passVersion: PASS_VERSIONS[pass],
  complete,
  writtenAt: 1,
  usedAt: 1,
})

/** An index store with entries for `files` (every queued pass unless named). */
function indexStore(files: Record<string, readonly IndexPass[] | 'all'>) {
  const entries = vi.fn(async (assetId: string) => {
    const passes = files[assetId]
    if (!passes) return []
    return (passes === 'all' ? [...QUEUED_PASSES, 'sheet' as const] : passes).map((pass) =>
      meta(assetId, pass),
    )
  })
  return { entries } satisfies Pick<DrawingIndexStore, 'entries'>
}

const fakeQueue = () => ({ enqueue: vi.fn() })

describe('intake after-work on open', () => {
  it('reads the cloud’s indexes back before indexing what is left (PW20)', async () => {
    const indexQueue = fakeQueue()
    const alignmentQueue = fakeQueue()
    const held: Record<string, readonly IndexPass[] | 'all'> = {}
    const store = {
      entries: async (assetId: string) =>
        held[assetId] ? indexStore(held).entries(assetId) : ([] as DrawingIndexEntryMeta[]),
    }
    const asked: string[][] = []
    const queued = await queueIntakeAfterWork(
      {
        indexStore: store,
        indexQueue,
        alignmentQueue,
        readBackIndexes: async (wanted) => {
          asked.push([...(await wanted())])
          // Back from the cloud: every file of the register but the last.
          for (const sha256 of asked[0]!.slice(0, -1)) held[sha256] = 'all'
          return asked[0]!.length - 1
        },
      },
      project(),
    )
    expect(asked[0]!.length).toBeGreaterThan(0)
    // Older revisions' files are asked for as well as the current ones.
    expect(new Set(asked[0])).toEqual(new Set(registerAssetIds(project().sheets)))
    const left = queued.index
    expect(left.length).toBeLessThanOrEqual(1)
    if (left.length)
      expect(indexQueue.enqueue).toHaveBeenCalledWith(queueItems(PROJECT, left), 'background')
  })

  it('leaves everything to this device with no read back, or nothing written', async () => {
    const queue = async (readBackIndexes?: () => Promise<number>) => {
      const indexQueue = fakeQueue()
      const { index } = await queueIntakeAfterWork(
        {
          indexStore: indexStore({}),
          indexQueue,
          alignmentQueue: fakeQueue(),
          ...(readBackIndexes && { readBackIndexes }),
        },
        project(),
      )
      return index
    }
    expect(await queue(async () => 0)).toEqual(await queue())
  })

  it('names the later drawing revisions with no alignment record', () => {
    // A-102's is aligned, A-104's failed (a person confirms it), the spec's is no drawing.
    expect(pendingAlignmentFiles(project())).toEqual([sha('2')])
  })

  it('leaves a revision whose record is from another revision to the neighbour work', () => {
    const doc = project()
    // The register was edited since: A-102's record names a revision no longer before it.
    doc.sheets![1].revisions = [file(sha('a')), file(sha('4'), aligned(sha('3')))]
    expect(pendingAlignmentFiles(doc)).toEqual([sha('2')])
    expect(pendingNeighbourWork(doc)).toEqual([
      {
        sheetId: 's2',
        revisions: [
          {
            revision: { documentId: sheetFileDocumentId(sha('4')), pageId: pageOf(sha('4')) },
            oldBefore: null,
            newBefore: { documentId: sheetFileDocumentId(sha('a')), pageId: pageOf(sha('a')) },
            added: false,
          },
        ],
        current: false,
      },
    ])
  })

  it('re-aligns the middle of a chain: a history revision and the one after it (issue order D4)', () => {
    const doc = project()
    // An intake placed Bulletin 1 (sha b) after Issue 1 on A-102 and was cut off before its
    // neighbour work: b has no record, Bulletin 2 (sha 4) still names Issue 1 (sha 3).
    doc.sheets![1].revisions = [file(sha('3')), file(sha('b')), file(sha('4'), aligned(sha('3')))]
    // A-103's first revision kept a record after a Move put it first.
    doc.sheets![2].revisions = [file(sha('5'), aligned(sha('c')))]
    // Not a chain cut off at its end: no sheet-file item (it would snapshot as if superseded).
    expect(pendingAlignmentFiles(doc)).toEqual([sha('2')])
    const ref = (c: string) => ({ documentId: sheetFileDocumentId(sha(c)), pageId: pageOf(sha(c)) })
    expect(pendingNeighbourWork(doc)).toEqual([
      {
        sheetId: 's2',
        revisions: [
          { revision: ref('b'), oldBefore: null, newBefore: ref('3'), added: false },
          { revision: ref('4'), oldBefore: null, newBefore: ref('b'), added: false },
        ],
        current: false,
      },
      {
        sheetId: 's3',
        revisions: [{ revision: ref('5'), oldBefore: null, newBefore: null, added: false }],
        current: false,
      },
    ])
  })

  it('queues the middle of a chain as one neighbour item per sheet, once per page', async () => {
    const doc = project()
    doc.sheets![1].revisions = [file(sha('3')), file(sha('b')), file(sha('4'), aligned(sha('3')))]
    const alignmentQueue = fakeQueue()
    const deps = { indexStore: null, indexQueue: fakeQueue(), alignmentQueue }
    expect(await queueIntakeAfterWork(deps, doc)).toEqual({
      index: [],
      align: [sha('2')],
      neighbours: ['s2'],
    })
    expect(alignmentQueue.enqueue).toHaveBeenCalledTimes(2)
    const [items] = alignmentQueue.enqueue.mock.calls[1]!
    expect(items).toHaveLength(1)
    expect(isNeighbourWorkItem(items[0])).toBe(true)
    expect(items[0].change.sheetId).toBe('s2')
    // Another tab, the auto-resume: the same work is not queued again by this page.
    expect((await queueIntakeAfterWork(deps, doc)).neighbours).toEqual([])
  })

  it('names the current drawing files missing a queued pass, in register order', async () => {
    const store = indexStore({
      // A-101's current: intake's passes only. A-102's: all. A-103's: one pass short.
      [sha('2')]: ['sheet', 'tags', 'callouts', 'text'],
      [sha('4')]: 'all',
      [sha('5')]: QUEUED_PASSES.filter((pass) => pass !== 'tables'),
      [sha('7')]: 'all',
    })
    expect(await unindexedSheetFiles(store, project())).toEqual([sha('2'), sha('5')])
    // Earlier revisions, spec sections and member PDF pages are not read.
    expect(store.entries.mock.calls.map(([assetId]) => assetId)).toEqual([
      sha('2'),
      sha('4'),
      sha('5'),
      sha('7'),
    ])
  })

  it('counts a pass that is incomplete or at an older version as missing', async () => {
    const store = {
      entries: vi.fn(async (assetId: string) =>
        QUEUED_PASSES.map((pass) =>
          pass === 'views' && assetId === sha('2')
            ? meta(assetId, pass, false)
            : pass === 'grids' && assetId === sha('4')
              ? { ...meta(assetId, pass), passVersion: PASS_VERSIONS.grids - 1 }
              : meta(assetId, pass),
        ),
      ),
    }
    expect(await unindexedSheetFiles(store, project())).toEqual([sha('2'), sha('4')])
  })

  it('reads the index in batches', async () => {
    const doc = project()
    const many = INTAKE_AFTER_WORK.checkBatch * 2 + 1
    doc.sheets = Array.from({ length: many }, (_, i) => ({
      id: `s${i}`,
      number: `A-${i}`,
      revisions: [file(i.toString(16).padStart(64, '0'))],
    }))
    let reading = 0
    let most = 0
    const store = {
      entries: vi.fn(async () => {
        most = Math.max(most, ++reading)
        await Promise.resolve()
        reading--
        return []
      }),
    }
    expect(await unindexedSheetFiles(store, doc)).toHaveLength(many)
    expect(most).toBe(INTAKE_AFTER_WORK.checkBatch)
  })

  it('queues the index at the lowest priority and the alignments, by project', async () => {
    const indexQueue = fakeQueue()
    const alignmentQueue = fakeQueue()
    const queued = await queueIntakeAfterWork(
      {
        indexStore: indexStore({ [sha('4')]: 'all', [sha('7')]: 'all' }),
        indexQueue,
        alignmentQueue,
      },
      project(),
    )
    expect(queued).toEqual({ index: [sha('2'), sha('5')], align: [sha('2')], neighbours: [] })
    expect(indexQueue.enqueue).toHaveBeenCalledWith(
      [
        { projectId: PROJECT, sha256: sha('2') },
        { projectId: PROJECT, sha256: sha('5') },
      ],
      'background',
    )
    expect(alignmentQueue.enqueue).toHaveBeenCalledWith([{ projectId: PROJECT, sha256: sha('2') }])
  })

  it('queues nothing for a complete project, and only alignments without an index store', async () => {
    const complete = project()
    complete.sheets = complete.sheets!.filter((sheet) => sheet.id !== 's1')
    const indexQueue = fakeQueue()
    const alignmentQueue = fakeQueue()
    const store = indexStore({ [sha('4')]: 'all', [sha('5')]: 'all', [sha('7')]: 'all' })
    expect(
      await queueIntakeAfterWork({ indexStore: store, indexQueue, alignmentQueue }, complete),
    ).toEqual({ index: [], align: [], neighbours: [] })
    expect(indexQueue.enqueue).not.toHaveBeenCalled()
    expect(alignmentQueue.enqueue).not.toHaveBeenCalled()

    expect(
      await queueIntakeAfterWork({ indexStore: null, indexQueue, alignmentQueue }, project()),
    ).toEqual({ index: [], align: [sha('2')], neighbours: [] })
    expect(indexQueue.enqueue).not.toHaveBeenCalled()
  })

  it('queues nothing once stopped', async () => {
    const indexQueue = fakeQueue()
    const alignmentQueue = fakeQueue()
    const controller = new AbortController()
    controller.abort()
    await expect(
      queueIntakeAfterWork(
        { indexStore: indexStore({}), indexQueue, alignmentQueue, signal: controller.signal },
        project(),
      ),
    ).rejects.toThrow()
    expect(indexQueue.enqueue).not.toHaveBeenCalled()
    expect(alignmentQueue.enqueue).not.toHaveBeenCalled()
  })

  it('runs a file once when called again (another tab, the auto-resume)', async () => {
    const ran: SheetIndexItem[] = []
    const indexQueue = createSheetIndexQueue({
      run: async (item) => {
        ran.push(item)
      },
    })
    const alignmentQueue = fakeQueue()
    const deps = { indexStore: indexStore({}), indexQueue, alignmentQueue }
    await queueIntakeAfterWork(deps, project())
    await indexQueue.idle()
    await queueIntakeAfterWork(deps, project())
    await indexQueue.idle()
    expect(ran.map((item) => item.sha256)).toEqual([sha('2'), sha('4'), sha('5'), sha('7')])
    indexQueue.dispose()
  })
})
