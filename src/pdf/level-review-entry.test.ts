/**
 * The settings page's review: a project's sheet files read with no tab give the Drawing index's
 * list, the status line, staying live, and each action as a function a draft can replay.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { memoryDrawingIndexStore } from '../persistence/drawing-index-store'
import { sheetFileDocumentId, sheetFilePageId } from '../persistence/sheet-file-ref'
import { projectLevelsErrors } from '../persistence/project-levels'
import type { ProjectDocument } from '../persistence/project-document'
import { serializePdfDocument } from './model/serialization'
import { createPdfDocument } from './model/factory'
import { applyLevelReviewPatch } from '../persistence/level-review-patch'
import type { LevelReview, LevelReviewAction } from '../ui/level-review-port'
import { keepProposedLevel } from '../ui/project-levels-model'
import { type DocumentIndex, DocumentIndexReader, readStoreIndex } from './drawing-index/index-view'
import { levelListOfProject, levelRowKey } from './drawing-index/level-list'
import { levelReviewChange, levelReviewStatus } from './drawing-index/level-review'
import {
  namedProjectIndex,
  projectIndexSheets,
  projectSheetDocument,
} from './drawing-index/project-source'
import {
  type ReviewSheetSpec,
  reviewProject,
  reviewSha,
  storeReviewSheet,
} from './drawing-index/level-review-fixtures'
import { createLevelReviewSource, type LevelReviewLibrary } from './level-review-entry'
import { createProjectSheetStore } from './store/project-store'
import { memorySheetStorage } from './store/project-memory-storage'
import { memorySetupSource } from './store/project-test-fixtures'
import { projectSetupFromProject } from './store/project-setup'
import type { ProjectSheet } from '../persistence/project-register'
import type { LibraryStore } from '../platform/platform'
import type { AssetStore } from '../persistence/asset-store'
import { createSheetPageRenderer } from './sheet-beside-entry'

const SHEETS: ReviewSheetSpec[] = [
  { number: 'A-101', views: ['LEVEL 1 FLOOR PLAN'] },
  { number: 'A-102', views: ['LEVEL 2 FLOOR PLAN'] },
  { number: 'S-102', views: ['LEVEL 2 FRAMING PLAN'] },
  { number: 'S-103', views: ['LEVEL 3 FRAMING PLAN'] },
]

function testLibrary(pdfs: Record<string, unknown> = {}) {
  const others = new Set<() => void>()
  const own = new Set<() => void>()
  const revisions: Record<string, string> = Object.fromEntries(
    Object.keys(pdfs).map((id) => [id, 'r1']),
  )
  const library: LevelReviewLibrary = {
    readPdf: vi.fn(async (id: string) => {
      if (!(id in pdfs)) throw new Error('missing')
      return pdfs[id]
    }) as unknown as LevelReviewLibrary['readPdf'],
    documentRevisions: async () => revisions,
    subscribe: (listener) => {
      others.add(listener)
      return () => others.delete(listener)
    },
    subscribeOwnWrites: (listener) => {
      own.add(listener)
      return () => own.delete(listener)
    },
  }
  return {
    library,
    revisions,
    changed: () => {
      for (const listener of others) listener()
    },
  }
}

const NO_ASPECTS: never[] = []
const tags = { getSnapshot: () => NO_ASPECTS, subscribe: () => () => {} }

async function setup(specs: ReviewSheetSpec[] = SHEETS) {
  const store = memoryDrawingIndexStore()
  for (const [i, spec] of specs.entries()) await storeReviewSheet(store, i + 1, spec)
  return { store, project: reviewProject(specs), ...testLibrary() }
}

/** The session's next review (`after` asked first). */
function reviews(deps: Parameters<typeof createLevelReviewSource>[0], project: ProjectDocument) {
  const seen: LevelReview[] = []
  const waiters = new Set<() => void>()
  const session = createLevelReviewSource({ tags, ...deps }).open(project, (review) => {
    seen.push(review)
    for (const wake of waiters) wake()
  })
  const until = async (test: (review: LevelReview) => boolean) => {
    for (let i = 0; i < 400; i++) {
      const found = seen.at(-1)
      if (found && test(found)) return found
      await new Promise<void>((resolve) => {
        const wake = () => {
          waiters.delete(wake)
          resolve()
        }
        waiters.add(wake)
        setTimeout(wake, 10)
      })
    }
    throw new Error('No such review came.')
  }
  return { session, seen, until }
}

/** The action's patch applied to `project`; fails on a refusal. */
const run = async (review: LevelReview, action: LevelReviewAction, project: ProjectDocument) => {
  const patch = await review.actions.run(action)
  if ('refusal' in patch) throw new Error(patch.refusal)
  return applyLevelReviewPatch(project, patch)
}

describe('reading with no tab', () => {
  it('reads what a project tab’s store reads, and lists the same levels', async () => {
    const { store, project, library } = await setup()
    const { session, until } = reviews({ library, store }, project)
    const review = await until(() => true)
    session.close()

    const tab = createProjectSheetStore({
      projectId: project.documentId,
      documentId: `sheets.${project.documentId}`,
      project: () => project,
      setup: memorySetupSource(projectSetupFromProject(project)),
      storage: memorySheetStorage(),
      content: { readerOf: () => null },
      // A real page size: the reading does not depend on it.
      pageInfo: { pageInfo: () => ({ widthMm: 1189, heightMm: 841, rotation: 0 }) },
      reindex: false,
    })
    const read = await readStoreIndex(tab, store)
    const panel = levelListOfProject(read, project, [])
    expect(panel.levels.map((level) => level.name)).toEqual(['LEVEL 1', 'LEVEL 2', 'LEVEL 3'])
    expect(review.levels.map((level) => [level.id, level.name, level.status])).toEqual(
      panel.levels.map((level) => [level.id, level.name, level.status]),
    )
    expect(review.levels.map((level) => level.views.map((view) => view.key))).toEqual(
      panel.levels.map((level) => level.views.map((view) => view.key)),
    )
    expect(review.levels.find((level) => level.name === 'LEVEL 2')?.views).toHaveLength(2)
  })

  it('reads visible PDF members from the library, never a hidden source', async () => {
    const store = memoryDrawingIndexStore()
    const pdf = (documentId: string) =>
      JSON.parse(
        serializePdfDocument(
          createPdfDocument({
            documentId,
            assetId: reviewSha(documentId.length + 500),
            fileName: `${documentId}.pdf`,
            byteLength: 1,
            pageCount: 1,
            pages: [{ sourceIndex: 0, widthMm: 914, heightMm: 610, rotation: 0 }],
          }),
        ),
      )
    const { library } = testLibrary({ visible: pdf('visible'), hidden: pdf('hidden') })
    const project: ProjectDocument = {
      ...reviewProject([]),
      members: [
        { documentId: 'visible', kind: 'pdf' },
        { documentId: 'hidden', kind: 'pdf', role: 'source' },
      ] as ProjectDocument['members'],
    }
    const { session, until } = reviews({ library, store }, project)
    const review = await until(() => true)
    session.close()
    expect(library.readPdf).toHaveBeenCalledWith('visible')
    expect(library.readPdf).not.toHaveBeenCalledWith('hidden')
    expect(review.status.text).toBe('Not indexed yet')
  })
})

describe('the status line (LR7)', () => {
  const sheetDocument = (state: DocumentIndex['state'], indexedPages: number) =>
    ({
      documentId: sheetFileDocumentId(reviewSha(1)),
      pageCount: 1,
      indexedPages,
      state,
    }) as DocumentIndex
  const coverage = (registerSheets: number, notIndexed: number) => ({
    registerSheets,
    notIndexed,
  })

  it('says nothing without sheets', () => {
    expect(levelReviewStatus([], coverage(0, 0)).text).toBeNull()
  })

  it('reads Not indexed yet, then how many, then all', () => {
    expect(levelReviewStatus([sheetDocument('none', 0)], coverage(52, 52)).text).toBe(
      'Not indexed yet',
    )
    expect(levelReviewStatus([sheetDocument('partial', 0)], coverage(52, 6)).text).toBe(
      'Read from 46 of 52 sheets, 6 still indexing',
    )
    const done = levelReviewStatus([sheetDocument('current', 1)], coverage(52, 0))
    expect(done.text).toBe('Read from 52 of 52 sheets')
    expect(done.state).toBe('indexed')
  })

  it('reads every sheet: nothing past a limit', () => {
    expect(levelReviewStatus([sheetDocument('current', 1)], coverage(1200, 0)).text).toBe(
      'Read from 1200 of 1200 sheets',
    )
  })

  it('counts a session’s sheets', async () => {
    const specs: ReviewSheetSpec[] = [SHEETS[0], { ...SHEETS[1], complete: false }]
    const { store, project, library } = await setup(specs)
    const { session, until } = reviews({ library, store }, project)
    const review = await until(() => true)
    session.close()
    expect(review.status).toMatchObject({ state: 'indexing', read: 1, total: 2, indexing: 1 })
  })
})

describe('staying live', () => {
  it('reads again when the store is written for a file it read, those files only', async () => {
    const { store, project, library } = await setup([SHEETS[0], SHEETS[1]])
    const { session, until } = reviews({ library, store }, project)
    await until((review) => review.levels.length === 2)
    await storeReviewSheet(store, 2, { number: 'A-102', views: ['LEVEL 7 FLOOR PLAN'] })
    const review = await until((each) => each.levels.some((level) => level.name === 'LEVEL 7'))
    expect(review.levels.map((level) => level.name)).toEqual(['LEVEL 1', 'LEVEL 7'])
    session.close()
  })

  it('takes a draft without touching the store, and shows its saved values', async () => {
    const { store, project, library } = await setup()
    const { session, until } = reviews({ library, store }, project)
    const first = await until(() => true)
    const entries = vi.spyOn(store, 'entries')
    const draft = await run(first, { kind: 'confirm', keys: null }, project)
    session.update(draft)
    const next = await until((review) => review.levels.every((l) => l.status === 'confirmed'))
    expect(next.status.state).toBe('indexed')
    expect(entries).not.toHaveBeenCalled()
    session.close()
  })

  it('makes no new review when the library changes nothing it read', async () => {
    const { store, project, library, changed } = await setup()
    const { session, seen, until } = reviews({ library, store }, project)
    await until(() => true)
    changed()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(seen).toHaveLength(1)
    session.close()
  })

  it('reads a member PDF again when its revision moves on', async () => {
    const pdf = JSON.parse(
      serializePdfDocument(
        createPdfDocument({
          documentId: 'member',
          assetId: reviewSha(600),
          fileName: 'member.pdf',
          byteLength: 1,
          pageCount: 1,
          pages: [{ sourceIndex: 0, widthMm: 914, heightMm: 610, rotation: 0 }],
        }),
      ),
    )
    const { library, revisions, changed } = testLibrary({ member: pdf })
    const project: ProjectDocument = {
      ...reviewProject([]),
      members: [{ documentId: 'member', kind: 'pdf' }] as ProjectDocument['members'],
    }
    const { session, until } = reviews({ library, store: memoryDrawingIndexStore() }, project)
    await until(() => true)
    expect(library.readPdf).toHaveBeenCalledTimes(1)
    changed()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(library.readPdf).toHaveBeenCalledTimes(1)
    revisions.member = 'r2'
    changed()
    await vi.waitFor(() => expect(library.readPdf).toHaveBeenCalledTimes(2))
    session.close()
  })

  it('hears nothing after closing', async () => {
    const { store, project, library } = await setup([SHEETS[0]])
    const { session, seen, until } = reviews({ library, store }, project)
    await until(() => true)
    session.close()
    await storeReviewSheet(store, 1, { number: 'A-101', views: ['LEVEL 9 FLOOR PLAN'] })
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(seen).toHaveLength(1)
  })
})

describe('actions replayed through a draft', () => {
  const opened = async (specs: ReviewSheetSpec[] = SHEETS) => {
    const { store, project, library } = await setup(specs)
    const { session, until } = reviews({ library, store }, project)
    const review = await until(() => true)
    closers.push(() => session.close())
    return { store, library, project, review, session, until }
  }
  const closers: (() => void)[] = []
  afterEach(() => {
    for (const close of closers.splice(0)) close()
  })

  it('Confirm all saves the levels and their views’ levels', async () => {
    const { project, review } = await opened()
    expect(review.actions.rowsToConfirm(review.levels.map((level) => level.key))).toBe(3)
    const next = await run(review, { kind: 'confirm', keys: null }, project)
    expect(next.levels?.map((level) => [level.name, level.status])).toEqual([
      ['LEVEL 1', 'confirmed'],
      ['LEVEL 2', 'confirmed'],
      ['LEVEL 3', 'confirmed'],
    ])
    expect(next.findings?.length).toBe(4)
    expect(projectLevelsErrors(next.levels)).toEqual([])
    expect(project.levels ?? []).toEqual([])
  })

  it('gives what the Drawing index’s change gives', async () => {
    const { store, project, review } = await opened()
    const tab = new DocumentIndexReader(store)
    const read: DocumentIndex[] = []
    for (const sheet of projectIndexSheets(project))
      read.push(
        namedProjectIndex(await tab.read(projectSheetDocument(sheet)), {
          documentId: sheet.documentId,
          sheets: [sheet],
        }),
      )
    const direct = levelReviewChange({ kind: 'confirm', keys: null }, read, [])(project)
    const patched = await run(review, { kind: 'confirm', keys: null }, project)
    if ('refusal' in direct) throw new Error(direct.refusal)
    const plain = (each: ProjectDocument) => ({
      levels: each.levels,
      links: each.sheetLinks,
      findings: each.findings?.map(({ id: _id, ...rest }) => ({ ...rest, at: undefined })),
    })
    expect(plain(patched)).toEqual(plain(direct))
  })

  it('Confirm on ticked rows saves those; a replay on a later project keeps what it holds', async () => {
    const { project, review } = await opened()
    const level2 = review.levels.find((level) => level.name === 'LEVEL 2')!
    const patch = await review.actions.run({ kind: 'confirm', keys: [level2.key] })
    if ('refusal' in patch) throw new Error(patch.refusal)
    const next = applyLevelReviewPatch(project, patch)
    expect(next.levels?.map((level) => level.name)).toEqual(['LEVEL 2'])
    const later = await run(
      review,
      { kind: 'confirm', keys: [levelRowKey(review.levels[0].id)] },
      project,
    )
    expect(
      applyLevelReviewPatch(later, patch)
        .levels?.map((level) => level.name)
        .sort(),
    ).toEqual(['LEVEL 1', 'LEVEL 2'])
  })

  it('Reject and Restore', async () => {
    const { project, review, session } = await opened()
    const key = review.levels[2].key
    const rejected = await run(review, { kind: 'reject', keys: [key] }, project)
    expect(rejected.rejectedLevels?.map((level) => level.name)).toEqual(['LEVEL 3'])
    session.update(rejected)
    const restored = await run(review, { kind: 'restore', keys: [key] }, rejected)
    expect(restored.rejectedLevels ?? []).toEqual([])
  })

  it('Merge into… joins proposed levels, and refuses one left alone', async () => {
    const { project, review } = await opened()
    const [one, two] = review.levels
    const next = await run(
      review,
      { kind: 'merge', into: two.id, levels: [one.id, two.id] },
      project,
    )
    expect(next.levels?.find((level) => level.id === two.id)?.aliases).toContain('LEVEL 1')
    expect(
      await review.actions.run({ kind: 'merge', into: two.id, levels: [two.id] }),
    ).toMatchObject({ refusal: expect.any(String) })
  })

  it('keeps a proposal as Edited, only that one', async () => {
    const { project, review } = await opened()
    const level = review.levels[1]
    const next = keepProposedLevel(project, review.levels, level.id) as ProjectDocument
    expect(next.levels?.map((each) => [each.name, each.status])).toEqual([['LEVEL 2', 'proposed']])
    expect(keepProposedLevel(next, review.levels, level.id)).toBe(next)
    expect('refusal' in keepProposedLevel(project, review.levels, 'gone')).toBe(true)
  })

  it('places a view at another level, and back to the reading', async () => {
    const { store, library, project, review, session } = await opened()
    const [one, two] = review.levels
    const view = two.views[0]
    const place = (levelId: string | null, viewKey = view.key): LevelReviewAction => ({
      kind: 'place-view',
      viewKey,
      levelId,
    })
    const placed = await run(review, place(one.id), project)
    const shown = reviews({ library, store }, placed)
    const after = await shown.until(() => true)
    shown.session.close()
    expect(after.levels[0].views.map((each) => each.key)).toContain(view.key)
    expect(after.levels[1].views.map((each) => each.key)).not.toContain(view.key)
    session.update(placed)
    const back = await run(review, place(null), placed)
    expect(back.findings).not.toEqual(placed.findings)
    expect('refusal' in (await review.actions.run(place(one.id, 'no|view')))).toBe(true)
    expect('refusal' in (await review.actions.run(place('gone')))).toBe(true)
  })

  it('follows a level classification from an earlier revision to the current one', async () => {
    const { store, library, project, review } = await opened([
      { number: 'A-101', views: ['LEVEL 1 FLOOR PLAN'] },
      { number: 'A-102', views: ['LEVEL 2 FLOOR PLAN'] },
    ])
    const [one, two] = review.levels
    const placed = await run(
      review,
      { kind: 'place-view', viewKey: two.views[0].key, levelId: one.id },
      project,
    )
    // A-102 reissued as a new sheet file reading the same.
    await storeReviewSheet(store, 3, { number: 'A-102', views: ['LEVEL 2 FLOOR PLAN'] })
    const sha256 = reviewSha(3)
    const reissued: ProjectDocument = {
      ...placed,
      sheets: placed.sheets?.map((sheet) =>
        sheet.number === 'A-102'
          ? {
              ...sheet,
              revisions: [
                ...sheet.revisions,
                {
                  documentId: sheetFileDocumentId(sha256),
                  pageId: sheetFilePageId(sha256, 0),
                  sha256,
                  issueId: 'issue-1',
                },
              ],
            }
          : sheet,
      ),
    }
    const shown = reviews({ library, store }, reissued)
    const after = await shown.until(() => true)
    shown.session.close()
    expect(after.levels[0].name).toBe('LEVEL 1')
    expect(after.levels[0].views.map((view) => view.documentId)).toContain(
      sheetFileDocumentId(sha256),
    )
  })

  it('Confirm grid saves the proposed grid, with no saved fit', async () => {
    const grid = { numbers: 4, letters: 3 }
    const { project, review } = await opened(SHEETS.map((sheet) => ({ ...sheet, grid })))
    expect(review.grid).toMatchObject({ source: 'derived', status: null })
    expect(review.grid?.names).toEqual(['1', '2', '3', '4', 'A', 'B', 'C'])
    expect(review.grid?.viewCount).toBe(4)
    const next = await run(review, { kind: 'confirm-grid' }, project)
    expect(next.grid?.status).toBe('confirmed')
    expect(next.grid?.families.flatMap((family) => family.lines).length).toBe(7)
  })

  it('refuses Confirm grid when no plan views agree', async () => {
    const { review } = await opened()
    expect(review.grid).toBeNull()
    expect(await review.actions.run({ kind: 'confirm-grid' })).toMatchObject({
      refusal: expect.any(String),
    })
  })
})

describe('sheet-beside-entry', () => {
  const OLD = 'a'.repeat(64)
  const NEW = 'b'.repeat(64)
  const sheets: ProjectSheet[] = [
    {
      id: 'sheet-1',
      number: 'A-101',
      revisions: [
        { issueId: 'issue-1', documentId: `sf-${OLD}`, pageId: `sf-${OLD}-p0`, sha256: OLD },
        { issueId: 'issue-1', documentId: `sf-${NEW}`, pageId: `sf-${NEW}-p0`, sha256: NEW },
      ],
    },
  ]

  describe('createSheetPageRenderer follow', () => {
    const renderer = createSheetPageRenderer({
      library: {
        listLibrary: async () => [{ id: 'proj', kind: 'project', trashed: false }],
        readProject: async () => ({ sheets }),
        projectsContaining: async () => [],
        readPdf: async () => null,
      } as unknown as LibraryStore,
      assets: { get: async () => null } as unknown as AssetStore,
      projectSheets: { getSheetFile: async () => null } as never,
    })

    it('shows a register sheet at its current revision', async () => {
      const current = { sheetId: 'sheet-1', documentId: `sf-${NEW}`, pageId: `sf-${NEW}-p0` }
      expect(
        await renderer.follow!({
          sheetId: 'sheet-1',
          documentId: `sf-${OLD}`,
          pageId: `sf-${OLD}-p0`,
        }),
      ).toEqual(current)
      expect(await renderer.follow!({ documentId: `sf-${OLD}`, pageId: `sf-${OLD}-p0` })).toEqual(
        current,
      )
    })

    it('leaves a page outside a register alone', async () => {
      expect(await renderer.follow!({ documentId: 'pdf-1', pageId: 'p1' })).toEqual({
        documentId: 'pdf-1',
        pageId: 'p1',
      })
    })
  })
})
