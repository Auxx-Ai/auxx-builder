import { describe, expect, it } from 'vitest'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { setMarkupGeometriesMutation } from '../commands/markups'
import { slipSheetMutation } from '../commands/slip-sheet'
import type { PdfDocument, PdfPage } from '../model/document'
import type { PdfMarkupOfKind } from '../model/markup'
import { pdfDocumentErrors } from '../model/validation'
import type { VisualHit } from './model'
import { type VisualSearchRunner, VISUAL_SEARCH_UNAVAILABLE, rerunVisualSearch } from './rerun'
import {
  applyVisualSearchChangesMutation,
  countedPointsOf,
  staleVisualSearchPages,
  syncVisualSearchDecisions,
  visualSearchAppliedText,
  visualSearchChangesText,
  visualSearchChangesTotals,
} from './revisions'
import { deleteVisualSearchMutation, renameVisualSearchMutation } from './saved-commands'
import { countAs, hit, NOW, sequence, twoSheets } from './test-fixtures'

type Count = PdfMarkupOfKind<'measure-count'>

/** A runner that reports `hits` by page index for the pages asked. */
const fakeRunner =
  (hits: Record<number, VisualHit[]>, asked: number[][] = []): VisualSearchRunner =>
  async ({ options, onPage }) => {
    const pages = options.scope.kind === 'pages' ? options.scope.documentPages[0]!.pageIndexes : []
    asked.push(pages)
    for (const pageIndex of pages)
      onPage?.(
        { documentId: 'doc-1', pageIndex, hits: hits[pageIndex] ?? [], similar: [], ms: 1 },
        0,
      )
  }

const row = (y: number, xs: number[], pageIndex: number) => xs.map((x) => hit(pageIndex, x, y))

const newPage = (id: string, sourceIndex: number): PdfPage => ({
  id,
  sourceIndex,
  label: 'E-102',
  widthMm: 914.4,
  heightMm: 609.6,
  rotation: 0,
  scaleRegions: [],
})

/** E-101 with two symbols, E-102 with five and one rejected hit; then E-102 re-issued. */
function revised(): PdfHistory {
  const { history } = countAs(
    twoSheets(),
    [...row(100, [100, 200], 0), ...row(60, [50, 100, 150, 200, 250], 1)],
    [hit(1, 300, 60, 'strong')],
  )
  const result = runPdfCommand(
    history,
    slipSheetMutation({
      previousAssetId: history.document.source.assetId,
      source: { ...history.document.source, assetId: 'b'.repeat(64), pageCount: 3 },
      pages: [newPage('page-2b', 2)],
      replacements: [{ oldPageId: 'page-2', newPageId: 'page-2b' }],
      additions: [],
      carryMarkups: true,
      options: { newId: sequence('slip'), now: NOW },
    }),
  )
  expect(result.status).toBe('committed')
  return history
}

const search = (doc: PdfDocument) => doc.records.visualSearches![0]!

describe('saved Visual Searches on revisions (SSR-5)', () => {
  it('re-runs a slip sheet with three symbols moved and one removed to +3 −4 on that sheet only', async () => {
    const history = revised()
    const doc = history.document
    expect(staleVisualSearchPages(doc, search(doc))).toEqual([
      { pageId: 'page-2b', reason: 'revision' },
    ])
    const asked: number[][] = []
    // E-102 rev 1: one symbol where it was, three moved, one gone, and the rejected hit still there.
    const changes = await rerunVisualSearch(doc, search(doc), {
      run: fakeRunner(
        { 1: [...row(60, [50], 1), ...row(80, [100, 150, 200], 1), hit(1, 300, 60)] },
        asked,
      ),
    })
    expect(asked).toEqual([[1]])
    expect(changes.pages).toHaveLength(1)
    expect(changes.pages[0]!.added.map((p) => [p.x, p.y])).toEqual([
      [100, 80],
      [150, 80],
      [200, 80],
    ])
    expect(changes.pages[0]!.missing.map((p) => [p.x, p.y])).toEqual([
      [100, 60],
      [150, 60],
      [200, 60],
      [250, 60],
    ])
    expect(visualSearchChangesText(visualSearchChangesTotals([changes]))).toBe('+3 −4 on 1 sheet')

    // Apply: one undo step; the carried count updated, the page recorded as searched.
    let applied = ''
    const result = runPdfCommand(
      history,
      applyVisualSearchChangesMutation([changes], {
        author: 'Tester',
        now: NOW,
        newId: sequence('apply'),
        onApplied: (a) => (applied = visualSearchAppliedText(a)),
      }),
    )
    expect(result.status).toBe('committed')
    expect(applied).toBe('Counted 3 more and removed 4 on 1 sheet')
    const after = history.document
    expect(pdfDocumentErrors(after)).toEqual([])
    expect(countedPointsOf(after, 'search-1', 'page-2b').map((p) => [p.x, p.y])).toEqual([
      [50, 60],
      [100, 80],
      [150, 80],
      [200, 80],
    ])
    // The earlier version keeps its counts as they were.
    expect(countedPointsOf(after, 'search-1', 'page-2')).toHaveLength(5)
    expect(staleVisualSearchPages(after, search(after))).toEqual([])
    history.undo()
    expect(countedPointsOf(history.document, 'search-1', 'page-2b')).toHaveLength(5)
    expect(staleVisualSearchPages(history.document, search(history.document))).toHaveLength(1)
  })

  it('keeps hand edits as decisions: a deleted point is not added again, an added one is never missing', async () => {
    const { history } = countAs(twoSheets(), row(100, [100, 200, 300], 0))
    const count = history.document.records.markups.find(
      (markup) => markup.kind === 'measure-count',
    ) as Count
    // By hand: 300 deleted, 400 added.
    runPdfCommand(
      history,
      setMarkupGeometriesMutation([
        {
          id: count.id,
          geometry: {
            points: [
              { x: 100, y: 100 },
              { x: 200, y: 100 },
              { x: 400, y: 100 },
            ],
          },
        },
      ]),
    )
    const synced = syncVisualSearchDecisions(history.document, search(history.document))
    expect(synced.decisions).toEqual([
      { kind: 'rejected', documentId: 'doc-1', pageId: 'page-1', x: 300, y: 100 },
      { kind: 'added', documentId: 'doc-1', pageId: 'page-1', x: 400, y: 100 },
    ])
    // The same hits again on E-101 (a newer matcher re-runs every page).
    const changes = await rerunVisualSearch(history.document, search(history.document), {
      pageIds: ['page-1'],
      run: fakeRunner({ 0: row(100, [100, 200, 300], 0) }),
    })
    expect(changes.pages[0]).toMatchObject({ added: [], missing: [], review: 0 })
    // Apply records the decisions with the page.
    runPdfCommand(
      history,
      applyVisualSearchChangesMutation([changes], { author: 'Tester', now: NOW }),
    )
    expect(search(history.document).decisions).toHaveLength(2)
    expect(search(history.document).searched[0]!.points).toEqual([100, 100, 200, 100, 400, 100])
  })

  it('lists Review hits without adding them, keeps counted points any band finds, and leaves Not counted out', async () => {
    const { history } = countAs(twoSheets(), row(100, [100], 0))
    const changes = await rerunVisualSearch(history.document, search(history.document), {
      pageIds: ['page-1'],
      run: fakeRunner({
        0: [
          hit(0, 100.5, 100, 'review'),
          hit(0, 500, 100, 'review'),
          hit(0, 600, 100, 'exact', { excluded: 'legend' }),
          hit(0, 700, 100, 'strong', { mark: 'GFI' }),
        ],
      }),
    })
    expect(changes.pages[0]).toMatchObject({
      added: [{ x: 700, y: 100, rotation: 0, mark: 'GFI' }],
      missing: [],
      review: 1,
    })
    runPdfCommand(
      history,
      applyVisualSearchChangesMutation([changes], { author: 'Tester', now: NOW }),
    )
    const count = history.document.records.markups.find(
      (markup) => markup.kind === 'measure-count',
    ) as Count
    expect(count.geometry).toEqual({
      points: [
        { x: 100, y: 100 },
        { x: 700, y: 100 },
      ],
      marks: ['', 'GFI'],
    })
    expect(pdfDocumentErrors(history.document)).toEqual([])
  })

  it('keeps item groups through a re-run, a removed point’s id with it, a new one on the count’s', async () => {
    const { history } = countAs(twoSheets(), row(100, [100, 200, 300], 0))
    const before = history.document.records.markups.find(
      (markup) => markup.kind === 'measure-count',
    ) as Count
    const itemGroups = [
      { id: 'a', quantities: { heightMm: 4000 } },
      { id: 'b', quantities: { heightMm: 5000 } },
    ]
    runPdfCommand(
      history,
      setMarkupGeometriesMutation([
        {
          id: before.id,
          geometry: { ...before.geometry, itemGroupIds: ['a', 'b', ''], itemGroups },
        },
      ]),
    )
    const changes = await rerunVisualSearch(history.document, search(history.document), {
      pageIds: ['page-1'],
      run: fakeRunner({ 0: [hit(0, 300, 100), hit(0, 700, 100)] }),
    })
    runPdfCommand(
      history,
      applyVisualSearchChangesMutation([changes], { author: 'Tester', now: NOW }),
    )
    const after = history.document.records.markups.find(
      (markup) => markup.kind === 'measure-count',
    ) as Count
    expect(after.geometry.points.map((point) => point.x)).toEqual([300, 700])
    expect(after.geometry.itemGroupIds).toBeUndefined()
    expect(after.geometry.itemGroups).toBeUndefined()
    expect(pdfDocumentErrors(history.document)).toEqual([])
  })

  it('counts a new page as a new count of the condition, and re-runs every page for a newer matcher', async () => {
    const { history } = countAs(twoSheets(), row(100, [100], 0))
    const doc = history.document
    expect(staleVisualSearchPages(doc, search(doc), search(doc).matcherVersion + 1)).toEqual([
      { pageId: 'page-1', reason: 'matcher' },
      { pageId: 'page-2', reason: 'matcher' },
    ])
    const changes = await rerunVisualSearch(doc, search(doc), {
      pageIds: ['page-2'],
      run: fakeRunner({ 1: row(50, [10, 20], 1) }),
    })
    runPdfCommand(
      history,
      applyVisualSearchChangesMutation([changes], {
        author: 'Tester',
        now: NOW,
        newId: sequence('n'),
      }),
    )
    const counts = history.document.records.markups.filter(
      (markup) => markup.kind === 'measure-count' && markup.pageId === 'page-2',
    ) as Count[]
    expect(counts).toHaveLength(1)
    expect(counts[0]).toMatchObject({ typeId: 'duplex', searchId: 'search-1', author: 'Tester' })
    expect(counts[0]!.geometry.points).toHaveLength(2)
  })

  it('refuses through the default runner without the app’s sources (Node, headless)', async () => {
    const { history } = countAs(twoSheets(), row(100, [100], 0))
    await expect(
      rerunVisualSearch(history.document, search(history.document), { pageIds: ['page-1'] }),
    ).rejects.toThrow(VISUAL_SEARCH_UNAVAILABLE)
  })

  it('renames, and deletes keeping the counts without the search id', () => {
    const { history } = countAs(twoSheets(), row(100, [100], 0))
    expect(runPdfCommand(history, renameVisualSearchMutation('search-1', ' ')).status).not.toBe(
      'committed',
    )
    runPdfCommand(history, renameVisualSearchMutation('search-1', 'Receptacles'))
    expect(search(history.document).name).toBe('Receptacles')
    runPdfCommand(history, deleteVisualSearchMutation('search-1'))
    const doc = history.document
    expect(doc.records.visualSearches).toBeUndefined()
    const count = doc.records.markups.find((markup) => markup.kind === 'measure-count') as Count
    expect(count.searchId).toBeUndefined()
    expect(count.geometry.points).toHaveLength(1)
    expect(pdfDocumentErrors(doc)).toEqual([])
  })
})
