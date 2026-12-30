import { describe, expect, it, vi } from 'vitest'
import type { ProjectDocument } from '../../persistence/project-document'
import type { IssueCompareResult } from '../../persistence/project-register'
import { PROJECT_ID, projectFixture, SHEETS } from '../store/project-test-fixtures'
import type { CompareResultPair } from './compare-model'
import { createDocumentSource } from './document-source'
import { filteredIssueCompare } from './issue-compare'
import {
  createCompareLayerCache,
  issueCompareReruns,
  NO_COMPARE_REGIONS,
  projectCompareLayer,
  withIssueCompareReruns,
  writeIssueCompareReruns,
} from './project-compare'
import { compareLayerClouds } from './project-compare-layer'

const TAB = `sheets.${PROJECT_ID}`
const box = (minX: number, minY: number, maxX: number, maxY: number) => ({
  minX,
  minY,
  maxX,
  maxY,
})
const wall = {
  change: 'added' as const,
  olderMm: box(100, 100, 200, 120),
  newerMm: box(100, 100, 200, 120),
}
const date = {
  change: 'changed' as const,
  olderMm: box(810, 10, 850, 20),
  newerMm: box(810, 10, 850, 20),
}
const TITLE_BLOCK = box(800, 0, 900, 200)

/** S-201's revisions in the fixture: `page-2-old` (vol-1), then `page-2` with Bulletin 1. */
const stored = (regions: IssueCompareResult['regions']): IssueCompareResult => ({
  sheetId: SHEETS.s,
  older: { documentId: 'vol-1', pageId: 'page-2-old' },
  newer: { documentId: 'vol-2', pageId: 'page-2' },
  regions,
})

/** The fixture's Bulletin 1 (after the initial set, Issue 1). */
const bulletin = (project: ProjectDocument) =>
  project.issues?.find((issue) => issue.id === 'bulletin-1')

const withStored = (project: ProjectDocument, result: IssueCompareResult): ProjectDocument => ({
  ...project,
  issues: project.issues!.map((issue) =>
    issue.id === 'bulletin-1' ? { ...issue, compare: [result] } : issue,
  ),
})

const runPair = (
  runId: string,
  newerPageId: string,
  regions: CompareResultPair['regions'],
  documentId = TAB,
): CompareResultPair => ({
  runId,
  older: { documentId, pageId: 'page-2-old' },
  newer: { documentId, pageId: newerPageId },
  olderLabel: 'S-201 #1',
  newerLabel: 'S-201 Rev 1',
  olderName: 'Sheets',
  markedOlder: false,
  regions,
})

async function source(project: ProjectDocument) {
  const fixture = await projectFixture()
  const store = fixture.open({ documentId: TAB, project: () => project })
  await store.ready
  return createDocumentSource({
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
}

describe('Compare regions as a view layer on a project tab (SR5)', () => {
  it('draws a run’s regions on the newer page of the tab, nothing of other documents', async () => {
    const { project } = await projectFixture()
    const regions = projectCompareLayer({
      documentId: TAB,
      project,
      pairs: [runPair('r1', 'page-2', [wall]), runPair('r2', 'q1', [wall], 'other-pdf')],
      include: { run: true, issue: false },
    })
    expect([...regions.keys()]).toEqual(['page-2'])
    expect(regions.get('page-2')).toEqual([
      { key: 'run:r1:0', change: 'added', boxMm: wall.newerMm, from: 'run' },
    ])
  })

  it('draws the latest issue’s stored regions on the current revision when asked', async () => {
    const project = withStored((await projectFixture()).project, stored([wall, date]))
    const input = { documentId: TAB, project, pairs: [] }
    expect(projectCompareLayer({ ...input, include: { run: true, issue: false } })).toBe(
      NO_COMPARE_REGIONS,
    )
    const regions = projectCompareLayer({ ...input, include: { run: true, issue: true } })
    expect(regions.get('page-2')?.map((region) => [region.from, region.boxMm])).toEqual([
      ['issue', wall.newerMm],
      ['issue', date.newerMm],
    ])
  })

  it('a run on the page draws instead of the stored regions; hidden draws nothing', async () => {
    const project = withStored((await projectFixture()).project, stored([wall, date]))
    const pairs = [runPair('r1', 'page-2', [date])]
    const both = projectCompareLayer({
      documentId: TAB,
      project,
      pairs,
      include: { run: true, issue: true },
    })
    expect(both.get('page-2')?.map((region) => region.from)).toEqual(['run'])
    expect(
      projectCompareLayer({
        documentId: TAB,
        project,
        pairs,
        include: { run: false, issue: false },
      }),
    ).toBe(NO_COMPARE_REGIONS)
  })

  it('keeps the same regions while its inputs are the same (no rebuild per render)', async () => {
    const { project } = await projectFixture()
    const cache = createCompareLayerCache()
    const pairs = [runPair('r1', 'page-2', [wall])]
    const include = { run: true, issue: false }
    const first = cache({ documentId: TAB, project, pairs, include })
    expect(cache({ documentId: TAB, project, pairs, include: { ...include } })).toBe(first)
    expect(cache({ documentId: TAB, project, pairs: [...pairs], include })).not.toBe(first)
  })

  it('draws the overlaid revision’s step on the page shown, through the overlay (OV-4)', async () => {
    const project = withStored((await projectFixture()).project, stored([wall]))
    const transform = { scale: 1, rotationDeg: 0, translateMm: { x: 10, y: 0 } }
    const overlay = { pageId: 'page-2-old', overlaidPageId: 'page-2', transform, color: '#00aaff' }
    const input = { documentId: TAB, project, pairs: [], include: { run: true, issue: true } }
    expect(projectCompareLayer(input).has('page-2-old')).toBe(false)
    const regions = projectCompareLayer({ ...input, overlay })
    const [region] = regions.get('page-2-old') ?? []
    expect(region).toMatchObject({ boxMm: wall.newerMm, overlay: { transform, color: '#00aaff' } })
    // Another issue chosen: not its step, nothing drawn through the overlay.
    const other = projectCompareLayer({
      ...input,
      overlay,
      choice: { kind: 'issue', issueId: 'issue-1' },
    })
    expect(other.has('page-2-old')).toBe(false)
    const [cloud] = compareLayerClouds([region])
    const [plain] = compareLayerClouds([{ ...region, overlay: undefined }])
    expect(cloud.color).toBe('#00aaff')
    expect(cloud.ring[0].x).toBeCloseTo(plain.ring[0].x + 10)
  })

  it('draws each region as Compare’s cloud: its box grown, colored by the change', () => {
    const [cloud] = compareLayerClouds([
      { key: 'k', change: 'added', boxMm: box(0, 0, 40, 20), from: 'run' },
    ])
    expect(cloud.key).toBe('k')
    expect(cloud.color).toMatch(/^#[0-9a-f]{6}$/)
    const xs = cloud.ring.map((point) => point.x)
    // Grown by the cloud margin, the arcs bulging outward.
    expect(Math.min(...xs)).toBeLessThan(0)
    expect(Math.max(...xs)).toBeGreaterThan(40)
  })
})

describe('Compare again on a sheet’s revision pair replaces the issue’s result (SR5)', () => {
  it('takes the issue’s pair, drops the title block, and marks reissued with nothing left', async () => {
    const { project } = await projectFixture()
    const titleBlockOf = vi.fn(async () => TITLE_BLOCK)
    const reruns = await issueCompareReruns(
      await source(project),
      [runPair('r1', 'page-2', [wall, date])],
      titleBlockOf,
    )
    expect(titleBlockOf).toHaveBeenCalledWith({ documentId: 'vol-2', pageId: 'page-2' })
    expect(reruns).toEqual([
      { projectId: PROJECT_ID, issueId: 'bulletin-1', number: 'S-201', result: stored([wall]) },
    ])
    const only = await issueCompareReruns(
      await source(project),
      [runPair('r1', 'page-2', [date])],
      async () => TITLE_BLOCK,
    )
    expect(only[0].result).toEqual({ ...stored([]), reissued: true })
  })

  it('leaves pairs that are no issue’s: other sheets, a revision without an issue', async () => {
    const { project } = await projectFixture()
    const other = {
      ...runPair('r1', 'page-2', [wall]),
      older: { documentId: TAB, pageId: 'page-1' },
    }
    expect(await issueCompareReruns(await source(project), [other], async () => null)).toEqual([])
  })

  it('replaces the stored result of the pair in one project step', async () => {
    const project = withStored((await projectFixture()).project, stored([wall, date]))
    const rerun = {
      projectId: PROJECT_ID,
      issueId: 'bulletin-1',
      number: 'S-201',
      result: filteredIssueCompare(stored([date]), TITLE_BLOCK),
    }
    expect(bulletin(withIssueCompareReruns(project, [rerun]))?.compare).toEqual([
      { ...stored([]), reissued: true },
    ])
    let saved = project
    const edit = vi.fn(
      async (
        _id: string,
        _label: string,
        change: (p: ProjectDocument) => ProjectDocument | string,
      ) => {
        const next = change(saved)
        if (typeof next === 'string') return { ok: false as const, reason: next }
        saved = next
        return { ok: true as const }
      },
    )
    expect(await writeIssueCompareReruns(edit, [rerun])).toBeNull()
    expect(edit).toHaveBeenCalledTimes(1)
    expect(edit.mock.calls[0][0]).toBe(PROJECT_ID)
    expect(edit.mock.calls[0][1]).toBe('Compare S-201')
    expect(bulletin(saved)?.compare?.[0].reissued).toBe(true)
    expect(await writeIssueCompareReruns(edit, [])).toBeNull()
    expect(edit).toHaveBeenCalledTimes(1)
  })
})
