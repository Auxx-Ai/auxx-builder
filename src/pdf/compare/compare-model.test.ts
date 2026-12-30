import { describe, expect, it } from 'vitest'
import { PDF_COMPARE } from '../../config/pdf-compare-policy'
import { addCompareResultsMutation } from '../commands/compare'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { T0, testId } from '../commands/test-fixtures'
import type { CompareJobOutput } from '../jobs/compare'
import type { PdfDocument } from '../model/document'
import { createPdfDocument } from '../model/factory'
import type { PdfSimilarityTransform } from '../model/page-alignment'
import type { CompareRegion } from './diff'
import {
  COMPARE_REFUSALS,
  type CompareRequest,
  compareBoxCenter,
  compareBoxText,
  compareOlderIsVersion,
  comparePlan,
  compareResultGroups,
  compareResultPairs,
  compareRunDocuments,
  compareRunsOf,
  compareRunsToRemove,
  compareRunSteps,
  defaultCompareOptions,
  defaultCompareRequest,
  mergeCompareResults,
  previousVersionCompareRequest,
  steppedCompareRow,
  withoutCompareRun,
} from './compare-model'
import { createDocumentSource } from './document-source'
import { PROJECT_ID, projectFixture } from '../store/project-test-fixtures'

function pdf(id: string, name: string, labels: string[]): PdfDocument {
  const document = createPdfDocument({
    assetId: Array.from(id, (c) => c.charCodeAt(0).toString(16))
      .join('')
      .padEnd(64, '0')
      .slice(0, 64),
    fileName: `${name}.pdf`,
    byteLength: 10,
    pageCount: labels.length,
    pages: labels.map((_, sourceIndex) => ({
      sourceIndex,
      widthMm: 914.4,
      heightMm: 609.6,
      rotation: 0 as const,
    })),
    documentId: id,
  })
  document.pages.forEach((page, index) => {
    page.id = `${id}-p${index + 1}`
    page.label = labels[index]
  })
  return document
}

const ref = (document: PdfDocument, index: number) => ({
  documentId: document.documentId,
  pageId: document.pages[index].id,
})

const SHIFT: PdfSimilarityTransform = { scale: 1, rotationDeg: 0, translateMm: { x: 10, y: 5 } }

const region = (change: CompareRegion['change'], x: number): CompareRegion => ({
  change,
  newerMm: { minX: x, minY: 100, maxX: x + 20, maxY: 110 },
  olderMm: { minX: x - 10, minY: 95, maxX: x + 10, maxY: 105 },
  addedPx: change === 'removed' ? 0 : 50,
  removedPx: change === 'added' ? 0 : 50,
})

const output = (...regions: CompareRegion[][]): CompareJobOutput => ({
  pairs: regions.map((list, index) => ({
    olderPageIndex: index,
    newerPageIndex: index,
    regions: list,
    pxPerMm: 150 / 25.4,
    olderSizeMm: { widthMm: 914.4, heightMm: 609.6 },
    newerSizeMm: { widthMm: 914.4, heightMm: 609.6 },
  })),
})

const request = (
  older: PdfDocument,
  newer: PdfDocument,
  mode: CompareRequest['mode'] = 'documents',
  olderIndex = 0,
  newerIndex = 0,
): CompareRequest => ({
  mode,
  older: ref(older, olderIndex),
  newer: ref(newer, newerIndex),
  options: defaultCompareOptions(),
})

describe('compare plan', () => {
  const set = pdf('set', 'Set', ['A-201', 'A-202', 'A-203'])
  const rev = pdf('rev', 'Set rev 3', ['A-202', 'A-201', 'A-204'])
  rev.records.pageAlignments.push({
    id: 'align-1',
    older: ref(set, 1),
    newerPageId: rev.pages[0].id,
    transform: SHIFT,
    points: [
      { older: { x: 0, y: 0 }, newer: { x: 10, y: 5 } },
      { older: { x: 100, y: 0 }, newer: { x: 110, y: 5 } },
    ],
    residualMm: 0,
    createdAt: T0,
  })

  it('opens page against page on the active page and its same-label page', () => {
    const opened = defaultCompareRequest([rev, set], 'rev', rev.pages[1].id)
    expect(opened).toMatchObject({ mode: 'pages', newer: ref(rev, 1), older: ref(set, 0) })
    expect(opened?.options).toEqual(defaultCompareOptions())
    const options = { ...defaultCompareOptions(), markOlder: true }
    expect(defaultCompareRequest([rev, set], 'rev', null, options)?.options).toBe(options)
  })

  it('pairs documents by label, then order, lists the unmatched and takes remembered alignments', () => {
    const plan = comparePlan([set, rev], request(set, rev))
    if (typeof plan === 'string') throw new Error(plan)
    expect(plan.pairs.map((pair) => [pair.newer.label, pair.older.label, pair.by])).toEqual([
      ['A-202', 'A-202', 'label'],
      ['A-201', 'A-201', 'label'],
      ['A-204', 'A-203', 'order'],
    ])
    expect(plan.pairs[0]).toMatchObject({ aligned: true, transform: SHIFT })
    expect(plan.pairs[1].aligned).toBe(false)
    expect(plan.pairs[1].transform.translateMm).toEqual({ x: 0, y: 0 })
    expect(plan.unmatchedOlder).toEqual([])

    const shorter = pdf('short', 'Short', ['A-201'])
    const partial = comparePlan([set, shorter], request(set, shorter))
    if (typeof partial === 'string') throw new Error(partial)
    expect(partial.pairs).toHaveLength(1)
    expect(partial.unmatchedOlder.map((page) => page.label)).toEqual(['A-202', 'A-203'])
  })

  it('compares one page pair in Pages mode, also within one PDF', () => {
    const plan = comparePlan([set], request(set, set, 'pages', 0, 2))
    if (typeof plan === 'string') throw new Error(plan)
    expect(plan.pairs.map((pair) => [pair.older.label, pair.newer.label, pair.by])).toEqual([
      ['A-201', 'A-203', 'page'],
    ])
  })

  it("takes the request's alignment over the saved one in Pages mode (an issue's Compare)", () => {
    const turned = { scale: 1, rotationDeg: 90, translateMm: { x: 3, y: 4 } }
    const given = { ...request(set, rev, 'pages', 1, 0), alignment: turned }
    const plan = comparePlan([set, rev], given)
    if (typeof plan === 'string') throw new Error(plan)
    expect(plan.pairs[0]).toMatchObject({ aligned: true, transform: turned })
    const unaligned = { ...request(set, set, 'pages', 0, 2), alignment: turned }
    const other = comparePlan([set], unaligned)
    if (typeof other === 'string') throw new Error(other)
    expect(other.pairs[0]).toMatchObject({ aligned: true, transform: turned })
  })

  it('refuses the same page, the same PDF as documents, a closed PDF and a negative size', () => {
    expect(comparePlan([set], request(set, set, 'pages'))).toBe(COMPARE_REFUSALS.samePage)
    expect(comparePlan([set], request(set, set))).toBe(COMPARE_REFUSALS.sameDocument)
    expect(comparePlan([set], request(set, rev))).toBe(COMPARE_REFUSALS.notOpen)
    const negative = request(set, rev)
    negative.options.minChangeMm = -1
    expect(comparePlan([set, rev], negative)).toBe(COMPARE_REFUSALS.minChange)
  })
})

describe('compare run steps', () => {
  const older = pdf('older', 'Older', ['A-201', 'A-202'])
  const newer = pdf('newer', 'Newer', ['A-201', 'A-202'])
  const run = (req: CompareRequest, result: CompareJobOutput, docs = [older, newer]) => {
    const plan = comparePlan(docs, req)
    if (typeof plan === 'string') throw new Error(plan)
    const input = {
      runId: 'run-1',
      plan,
      output: result,
      options: req.options,
      author: 'Ann',
      now: T0,
      newId: testId,
    }
    return { steps: compareRunSteps(input), pairs: compareResultPairs(input) }
  }

  it('clouds the newer document only, with the run’s colors and cloud style', () => {
    const req = request(older, newer)
    req.options = {
      ...req.options,
      addedColor: '#0000FF',
      removedColor: '#FF00FF',
      lineWidthMm: 1.5,
      arcLengthMm: 12,
    }
    const { steps } = run(req, output([region('added', 100), region('removed', 300)], []))
    expect(steps).toHaveLength(1)
    expect(steps[0].documentId).toBe('newer')
    const [added, removed] = steps[0].markups
    expect(added).toMatchObject({
      pageId: newer.pages[0].id,
      compare: { runId: 'run-1', side: 'newer', change: 'added' },
      style: { strokeColor: '#0000ff', lineWidthMm: 1.5 },
      geometry: { arcLengthMm: 12 },
    })
    expect(removed.style.strokeColor).toBe('#ff00ff')
    const m = PDF_COMPARE.cloudMarginMm
    expect((added.geometry as { points: { x: number }[] }).points[0].x).toBe(100 - m)
  })

  it('also marks the older sheet as its own step, around the older bounds', () => {
    const req = request(older, newer)
    req.options.markOlder = true
    const { steps } = run(req, output([region('changed', 100)], [region('added', 50)]))
    expect(steps.map((step) => [step.documentId, step.markups.length])).toEqual([
      ['newer', 2],
      ['older', 2],
    ])
    const olderCloud = steps[1].markups[0]
    expect(olderCloud).toMatchObject({
      pageId: older.pages[0].id,
      compare: { side: 'older', change: 'changed' },
    })
    const m = PDF_COMPARE.cloudMarginMm
    expect((olderCloud.geometry as { points: { x: number }[] }).points[0].x).toBe(90 - m)
  })

  it('is one step when both pages are of one PDF', () => {
    const req = request(older, older, 'pages', 0, 1)
    req.options.markOlder = true
    const { steps } = run(req, output([region('added', 100)]), [older])
    expect(steps).toHaveLength(1)
    expect(steps[0].markups.map((markup) => [markup.pageId, markup.compare?.side])).toEqual([
      [older.pages[1].id, 'newer'],
      [older.pages[0].id, 'older'],
    ])
  })

  it('has no step without differences, but lists the pairs', () => {
    const req = request(older, newer)
    req.options.markOlder = true
    const { steps, pairs } = run(req, output([], []))
    expect(steps).toEqual([])
    expect(pairs.map((pair) => pair.regions.length)).toEqual([0, 0])
  })

  it('adds a run’s steps as one undo step per document', () => {
    const req = request(older, newer)
    req.options.markOlder = true
    const { steps } = run(req, output([region('added', 100)], []))
    for (const step of steps) {
      const document = step.documentId === 'newer' ? newer : older
      const history = new PdfHistory(structuredClone(document))
      const result = runPdfCommand(
        history,
        addCompareResultsMutation({ runId: 'run-1', markups: step.markups }),
      )
      expect(result.status).toBe('committed')
      expect(history.document.records.markups).toHaveLength(1)
      expect(history.undo()).not.toBeNull()
      expect(history.document.records.markups).toHaveLength(0)
    }
  })
})

describe('compare results', () => {
  const older = pdf('older', 'Older', ['A-201', 'A-202'])
  const newer = pdf('newer', 'Newer', ['A-201', 'A-202'])
  const pairsOf = (runId: string, regions: CompareRegion[][], markOlder = false) => {
    const req = request(older, newer)
    req.options.markOlder = markOlder
    const plan = comparePlan([older, newer], req)
    if (typeof plan === 'string') throw new Error(plan)
    return compareResultPairs({
      runId,
      plan,
      output: output(...regions),
      options: req.options,
      author: 'Ann',
      now: T0,
    })
  }

  it('lists the newer document’s regions per pair, centering each region', () => {
    const pairs = pairsOf('run-1', [[region('added', 100), region('removed', 300)], []])
    const groups = compareResultGroups(pairs, 'newer')
    expect(groups.map((group) => [group.heading, group.side, group.rows.length])).toEqual([
      ['A-201 against A-201 (Older)', 'newer', 2],
      ['A-202 against A-202 (Older)', 'newer', 0],
    ])
    const [first] = groups[0].rows
    expect(first).toMatchObject({ pageId: newer.pages[0].id, change: 'added' })
    expect(first.centerMm).toEqual({ x: 110, y: 105 })
    expect(compareBoxCenter(first.boundsMm)).toEqual(first.centerMm)
    expect(compareBoxText(first.boundsMm)).toBe('20 × 10 mm')
    // The older document sees the older bounds; another document nothing.
    const olderRows = compareResultGroups(pairs, 'older')[0].rows
    expect(olderRows[0]).toMatchObject({ pageId: older.pages[0].id, side: 'older' })
    expect(olderRows[0].centerMm).toEqual({ x: 100, y: 100 })
    expect(compareResultGroups(pairs, 'other')).toEqual([])
  })

  it('steps Previous and Next through every row, wrapping around', () => {
    const pairs = pairsOf('run-1', [[region('added', 100)], [region('removed', 300)]])
    const rows = compareResultGroups(pairs, 'newer').flatMap((group) => group.rows)
    expect(steppedCompareRow(rows, null, 1)?.key).toBe(rows[0].key)
    expect(steppedCompareRow(rows, null, -1)?.key).toBe(rows[1].key)
    expect(steppedCompareRow(rows, rows[0].key, 1)?.key).toBe(rows[1].key)
    expect(steppedCompareRow(rows, rows[1].key, 1)?.key).toBe(rows[0].key)
    expect(steppedCompareRow(rows, rows[0].key, -1)?.key).toBe(rows[1].key)
    expect(steppedCompareRow([], null, 1)).toBeNull()
  })

  it('keeps the last run per page pair, and drops a removed run', () => {
    const first = pairsOf('run-1', [[region('added', 100)], [region('added', 200)]])
    const second = pairsOf('run-2', [[region('removed', 300)], []]).slice(0, 1)
    const merged = mergeCompareResults(first, second)
    expect(merged.map((pair) => [pair.runId, pair.newerLabel])).toEqual([
      ['run-2', 'A-201'],
      ['run-1', 'A-202'],
    ])
    expect(withoutCompareRun(merged, 'run-2').map((pair) => pair.runId)).toEqual(['run-1'])
  })
})

describe('remove compare results', () => {
  it('finds a document’s runs, newest first, and the open documents with a run', () => {
    const older = pdf('older', 'Older', ['A-201'])
    const newer = pdf('newer', 'Newer', ['A-201'])
    const plan = comparePlan([older, newer], request(older, newer))
    if (typeof plan === 'string') throw new Error(plan)
    const options = { ...defaultCompareOptions(), markOlder: true }
    const stepsOf = (runId: string, now: string) =>
      compareRunSteps({
        runId,
        plan,
        output: output([region('added', 100), region('removed', 300)]),
        options,
        author: 'Ann',
        now,
        newId: testId,
      })
    for (const [runId, now] of [
      ['run-1', '2026-10-12T08:00:00.000Z'],
      ['run-2', '2026-10-12T09:00:00.000Z'],
    ]) {
      const [onNewer, onOlder] = stepsOf(runId, now)
      newer.records.markups.push(...onNewer.markups)
      if (runId === 'run-1') older.records.markups.push(...onOlder.markups)
    }
    expect(compareRunsOf(newer).map((run) => [run.runId, run.count])).toEqual([
      ['run-2', 2],
      ['run-1', 2],
    ])
    expect(compareRunDocuments([older, newer], 'run-1').map((d) => d.documentId)).toEqual([
      'older',
      'newer',
    ])
    expect(compareRunDocuments([older, newer], 'run-2').map((d) => d.documentId)).toEqual(['newer'])
    // Remove compare results: the selected clouds' runs, else the newest run.
    const [first, second] = newer.records.markups.filter((m) => m.compare?.runId === 'run-1')
    expect(compareRunsToRemove(newer, [first, second])).toEqual(['run-1'])
    expect(compareRunsToRemove(newer, [])).toEqual(['run-2'])
    expect(compareRunsToRemove(older, [])).toEqual(['run-1'])
    expect(compareRunsToRemove(null, [])).toEqual([])
  })
})

describe('compare with previous version (S5)', () => {
  /** A-101 slip-sheeted once: its first version (source page 0) replaced by source page 2. */
  function slipSheeted(): PdfDocument {
    const document = pdf('sheets', 'Sheets', ['A-101', 'A-102', 'A-101'])
    const [first, second, replacing] = document.pages
    replacing.previousVersionId = first.id
    document.pages = [replacing, second]
    document.pageVersions = [{ ...first, supersededBy: replacing.id }]
    return document
  }

  it('builds a page request of the earlier version against the current page, never marked', () => {
    const document = slipSheeted()
    const current = document.pages[0]
    const options = { ...defaultCompareOptions(), markOlder: true, sensitivity: 'high' as const }
    const opened = previousVersionCompareRequest(document, current.id, options)
    expect(opened).toEqual({
      mode: 'pages',
      older: { documentId: 'sheets', pageId: 'sheets-p1' },
      newer: { documentId: 'sheets', pageId: current.id },
      options: { ...options, markOlder: false },
    })
    expect(opened && compareOlderIsVersion([document], opened)).toBe(true)
    // A page without an earlier version has nothing to compare with.
    expect(previousVersionCompareRequest(document, document.pages[1].id)).toBeNull()
  })

  it('plans the version by its own source page and leaves it unmarked', () => {
    const document = slipSheeted()
    const opened = previousVersionCompareRequest(document, document.pages[0].id)
    if (!opened) throw new Error('no request')
    // Even with "Also mark the older sheet" asked for, the read-only version gets no clouds.
    opened.options.markOlder = true
    const plan = comparePlan([document], opened)
    if (typeof plan === 'string') throw new Error(plan)
    expect(plan.pairs.map((pair) => [pair.older.sourceIndex, pair.newer.sourceIndex])).toEqual([
      [0, 2],
    ])
    const input = {
      runId: 'run-v',
      plan,
      output: output([region('changed', 100)]),
      options: opened.options,
      author: 'Ann',
      now: T0,
      newId: testId,
    }
    const steps = compareRunSteps(input)
    expect(steps).toHaveLength(1)
    expect(steps[0].markups.map((markup) => markup.pageId)).toEqual([document.pages[0].id])
    const [pair] = compareResultPairs(input)
    expect(pair).toMatchObject({ olderLabel: 'A-101 (earlier version)', markedOlder: false })
    // The clouds go on the current page, which the command accepts.
    const result = runPdfCommand(
      new PdfHistory(structuredClone(document)),
      addCompareResultsMutation({ runId: 'run-v', markups: steps[0].markups }, { newId: testId }),
    )
    expect(result.status).toBe('committed')
  })
})

describe('previousVersionCompareRequest on project sheets', () => {
  it('pairs a sheet with its revision before, though the view holds no page version of it', async () => {
    const fixture = await projectFixture()
    const store = fixture.open({ documentId: `sheets.${PROJECT_ID}` })
    await store.ready
    // No records on S-201's earlier revision are loaded: the view has no page version of it.
    const view = store.viewOf()
    expect(view.pageVersions ?? []).toEqual([])
    expect(previousVersionCompareRequest(view, 'page-2')).toBeNull()
    const pick = createDocumentSource({
      sessionDocuments: [],
      sessionFile: async () => null,
      projectTabs: [
        {
          documentId: view.documentId,
          projectId: PROJECT_ID,
          project: fixture.project,
          view,
          revisions: (ref) => store.sheetRevisions(ref),
        },
      ],
      sheetFile: async () => null,
    }).document(view.documentId)!
    const request = previousVersionCompareRequest(pick, 'page-2')
    expect(request).toMatchObject({
      mode: 'pages',
      older: { documentId: view.documentId, pageId: 'page-2-old' },
      newer: { documentId: view.documentId, pageId: 'page-2' },
      options: { markOlder: false },
    })
    expect(compareOlderIsVersion([pick], request!)).toBe(true)
    // A sheet with one revision has none.
    expect(previousVersionCompareRequest(pick, 'page-1')).toBeNull()
  })
})
