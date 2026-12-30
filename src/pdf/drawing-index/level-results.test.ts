/**
 * The level results through the engine and its client: what the worker sends and the page rebuilds
 * is what the Drawing index read on its thread, and one written sheet sends its own part. Runs the
 * worker's module in Node, so it also shows that none of it needs a window to load.
 */
import { describe, expect, it, vi } from 'vitest'
import { memoryDrawingIndexStore } from '../../persistence/drawing-index-store'
import { applyLevelReviewPatch, levelReviewPatch } from '../../persistence/level-review-patch'
import {
  patchProjectDocument,
  type ProjectDocument,
  reviseProjectDocument,
} from '../../persistence/project-document'
import { createPdfDocument } from '../model/factory'
import { DocumentIndexReader, type DocumentIndex } from './index-view'
import { levelChecks } from './level-checks'
import { readLevelList } from './level-list'
import {
  reviewProject,
  type ReviewSheetSpec,
  reviewSha,
  storeReviewSheet,
} from './level-review-fixtures'
import {
  createLevelEngine,
  indexablePdf,
  type LevelResultPart,
  type LevelResultsInput,
} from './level-results'
import { type LevelResults, openLevelResults, withLiveViews } from './level-results-client'
import { namedProjectIndex, projectIndexSheets, projectSheetDocument } from './project-source'
import { readViewFits } from './view-fits'

const GRID = { numbers: 4, letters: 3 }
const SHEETS: ReviewSheetSpec[] = [
  { number: 'A-101', views: ['LEVEL 1 FLOOR PLAN'], grid: GRID },
  { number: 'A-102', views: ['LEVEL 2 FLOOR PLAN', 'LEVEL 3 FLOOR PLAN'], grid: GRID },
  { number: 'S-102', views: ['LEVEL 2 FRAMING PLAN'], grid: GRID },
  { number: 'S-103', views: ['LEVEL 3 FRAMING PLAN'], grid: GRID },
]

async function setup(specs = SHEETS) {
  const store = memoryDrawingIndexStore()
  for (const [i, spec] of specs.entries()) await storeReviewSheet(store, i + 1, spec)
  return { store, project: reviewProject(specs) }
}

/** The indexes as the Drawing index holds them on its thread. */
async function mainIndexes(
  store: ReturnType<typeof memoryDrawingIndexStore>,
  project: ProjectDocument,
) {
  const reader = new DocumentIndexReader(store)
  const out: DocumentIndex[] = []
  for (const sheet of projectIndexSheets(project))
    out.push(
      namedProjectIndex(await reader.read(projectSheetDocument(sheet)), {
        documentId: sheet.documentId,
        sheets: [sheet],
      }),
    )
  return out
}

/** Results of one in-process session, as they come. */
function session(
  store: ReturnType<typeof memoryDrawingIndexStore>,
  project: ProjectDocument,
  wants: 'index' | 'review' = 'index',
) {
  const seen: LevelResults[] = []
  const opened = openLevelResults({
    store,
    wants,
    sheets: true,
    onResults: (each) => seen.push(each),
  })
  opened.update({ project, aspects: [], findings: project.findings ?? [] })
  return {
    opened,
    seen,
    first: () =>
      vi.waitFor(() => seen[0] ?? Promise.reject(new Error('none')), { timeout: 60_000 }),
  }
}

const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown

describe('the same results as the Drawing index on its thread', () => {
  it('list, fits and checks match, with the page’s own views back', async () => {
    const { store, project } = await setup()
    const { opened, first } = session(store, project)
    const sent = await first()
    opened.close()
    const indexes = await mainIndexes(store, project)
    const context = {
      findings: project.findings ?? [],
      register: project.sheets,
      members: project.members,
      aspects: [],
      levels: project.levels,
      rejectedLevels: project.rejectedLevels,
      levelShifts: project.levelShifts,
    }
    const list = readLevelList(indexes, context)
    const fits = readViewFits(indexes, {
      findings: context.findings,
      grid: project.grid,
      register: project.sheets,
    })
    const checks = levelChecks(indexes, { ...context, grid: project.grid })
    const live = withLiveViews(sent, indexes)

    expect(plain(live.list.levels)).toEqual(plain(list.levels))
    expect(plain(live.list.unplaced)).toEqual(plain(list.unplaced))
    expect(plain(live.list.rejected)).toEqual(plain(list.rejected))
    expect(plain(live.fits.fits)).toEqual(plain(fits.fits))
    expect(plain(live.fits.grid)).toEqual(plain(fits.grid))
    expect(plain(live.checks)).toEqual(plain(checks))
    expect(list.levels.length).toBeGreaterThan(1)

    const view = list.levels[0].views[0]
    expect(plain(live.list.view(view.documentId, view.view.entryId))).toEqual(plain(view))
    expect(live.list.view('no', 'view')).toBeUndefined()
    expect(plain(live.fits.fit(view.documentId, view.view.entryId))).toEqual(
      plain(fits.fit(view.documentId, view.view.entryId)),
    )
    // The rows are the page's index objects again, with the grids the worker does not send.
    expect(sent.list.levels[0].views[0].view.grids).toBeNull()
    expect(live.list.levels[0].views[0].view).toBe(
      indexes
        .find((index) => index.documentId === view.documentId)
        ?.sheets?.flatMap((sheet) => sheet.views ?? [])
        .find((each) => each.entryId === view.view.entryId),
    )
  })
})

describe('the engine', () => {
  const run = (engine: ReturnType<typeof createLevelEngine>, input: LevelResultsInput) =>
    engine.handle(input)
  const start = async (specs: ReviewSheetSpec[]) => {
    const { store, project } = await setup(specs)
    const engine = createLevelEngine(() => store)
    await run(engine, { op: 'open', session: 's', wants: 'index', sheets: true })
    for (const [field, value] of Object.entries(project))
      await run(engine, { op: 'put', session: 's', into: 'project', field, value })
    return { store, project, engine }
  }
  const changed = (output: unknown) =>
    ((output as { parts: LevelResultPart[] }).parts ?? []).filter((part) => part.bytes)

  it('one written sheet sends that document’s bucket and the header, not everything', async () => {
    const specs: ReviewSheetSpec[] = Array.from({ length: 120 }, (_, i) => ({
      number: `A-${100 + i}`,
      views: [`LEVEL ${1 + (i % 5)} FLOOR PLAN`],
    }))
    const { store, engine } = await start(specs)
    const all = await run(engine, { op: 'compute', session: 's', written: null })
    expect(changed(all).length).toBeGreaterThan(4)
    await storeReviewSheet(store, 120, { ...specs[119], views: ['LEVEL 9 FLOOR PLAN'] })
    const entries = vi.spyOn(store, 'entries')
    const after = await run(engine, {
      op: 'compute',
      session: 's',
      written: [reviewSha(120)],
    })
    const keys = changed(after).map((part) => part.key)
    expect(entries).toHaveBeenCalledTimes(1)
    expect(keys).toContain('header')
    expect(keys.filter((key) => key.startsWith('v:'))).toEqual(['v:2.0'])
    expect(keys.filter((key) => key.startsWith('v:')).length).toBeLessThan(
      changed(all).filter((part) => part.key.startsWith('v:')).length,
    )
  })

  it('sends nothing when nothing changed', async () => {
    const { engine } = await start(SHEETS)
    await run(engine, { op: 'compute', session: 's', written: null })
    expect(await run(engine, { op: 'compute', session: 's', written: [] })).toMatchObject({
      parts: [],
    })
  })

  it('a session it does not hold answers lost; slices of a long field arrive whole', async () => {
    const { project, engine } = await start(SHEETS)
    expect(await run(engine, { op: 'compute', session: 'gone', written: null })).toEqual({
      lost: true,
    })
    const sheets = project.sheets ?? []
    await run(engine, {
      op: 'put',
      session: 's',
      into: 'project',
      field: 'sheets',
      value: sheets.slice(0, 2),
      slice: { start: 0, total: sheets.length },
    })
    await run(engine, {
      op: 'put',
      session: 's',
      into: 'project',
      field: 'sheets',
      value: sheets.slice(2),
      slice: { start: 2, total: sheets.length },
    })
    const output = await run(engine, { op: 'compute', session: 's', written: null })
    expect(changed(output).length).toBeGreaterThan(0)
  })
})

describe('the client', () => {
  it('sends a project of more sheets than a slice holds, and only what changed after', {
    timeout: 120_000,
  }, async () => {
    const specs: ReviewSheetSpec[] = Array.from({ length: 1100 }, (_, i) => ({
      number: `A-${1000 + i}`,
      views: i % 200 === 0 ? ['LEVEL 1 FLOOR PLAN'] : [],
    }))
    const { store, project } = await setup(specs)
    const { opened, seen, first } = session(store, project)
    await first()
    expect(seen).toHaveLength(1)
    const levels = patchProjectDocument(project, {
      levels: [{ id: 'level-x', name: 'LEVEL X', order: 0, status: 'confirmed' }],
    })
    opened.update({ project: levels, aspects: [], findings: [] })
    await vi.waitFor(() => expect(seen.length).toBe(2), { timeout: 60_000 })
    expect(seen[1].list.levels.map((level) => level.name)).toContain('LEVEL X')
    opened.close()
  })

  it('reads PDFs from pages and source alone', async () => {
    const store = memoryDrawingIndexStore()
    const pdf = createPdfDocument({
      documentId: 'member',
      assetId: reviewSha(700),
      fileName: 'member.pdf',
      byteLength: 1,
      pageCount: 1,
      pages: [{ sourceIndex: 0, widthMm: 914, heightMm: 610, rotation: 0 }],
    })
    const stripped = indexablePdf(pdf)
    expect(stripped.records).toBeUndefined()
    await expect(new DocumentIndexReader(store).read(stripped)).resolves.toMatchObject({
      documentId: 'member',
      pageCount: 1,
    })
  })
})

describe('the patch of an action', () => {
  const base = reviewProject(SHEETS)
  const level = (id: string, name: string, order: number) =>
    ({ id, name, order, status: 'confirmed' }) as const

  it('gives exactly the action’s result on the project it was worked out on', () => {
    const before = patchProjectDocument(base, {
      levels: [level('a', 'A', 0), level('b', 'B', 1)],
    })
    const after = reviseProjectDocument(before, (draft) => {
      draft.levels = [level('b', 'B2', 0), level('c', 'C', 1)]
      draft.rejectedLevels = [{ id: 'a', name: 'A' }] as never
    })
    const replay = applyLevelReviewPatch(before, levelReviewPatch(before, after))
    expect(replay.levels).toEqual(after.levels)
    expect(replay.rejectedLevels).toEqual(after.rejectedLevels)
    expect(replay.sheets).toBe(before.sheets)
  })

  it('on a project changed meanwhile, keeps what the other edit did', () => {
    const before = patchProjectDocument(base, { levels: [level('a', 'A', 0)] })
    const after = patchProjectDocument(before, { levels: [level('a', 'A2', 0)] })
    const patch = levelReviewPatch(before, after)
    const other = patchProjectDocument(before, {
      levels: [level('a', 'A', 0), level('z', 'Z', 1)],
    })
    expect(applyLevelReviewPatch(other, patch).levels?.map((each) => each.name)).toEqual([
      'A2',
      'Z',
    ])
  })

  it('an empty patch leaves the project itself', () => {
    expect(applyLevelReviewPatch(base, levelReviewPatch(base, base))).toBe(base)
  })
})

it('patchProjectDocument normalizes as reviseProjectDocument does', () => {
  const base = reviewProject(SHEETS)
  const fields = {
    levels: [{ id: 'b', name: ' B ', order: 5, status: 'confirmed' as const }],
    findings: [],
    rejectedLevels: [],
  }
  const patched = patchProjectDocument(base, fields)
  const revised = reviseProjectDocument(base, (draft) => {
    Object.assign(draft, fields)
  })
  const { revisionId: _a, modifiedAt: _b, ...a } = patched
  const { revisionId: _c, modifiedAt: _d, ...b } = revised
  expect(a).toEqual(b)
  expect(patched.sheets).toBe(base.sheets)
})
