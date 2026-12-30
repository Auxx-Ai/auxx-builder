import { describe, expect, it } from 'vitest'
import type { VisualBand, VisualHit, VisualPageResult, VisualTemplate } from './model'
import {
  excludedGroups,
  hitAt,
  hitIncluded,
  sheetRows,
  similarSummaries,
  visualTotals,
} from './results-model'
import { elevationsCounted, VisualSearchStore, withElevations } from './results-store'

const square = (x: number, y: number) => [
  { x: x - 1, y: y - 1 },
  { x: x + 1, y: y - 1 },
  { x: x + 1, y: y + 1 },
  { x: x - 1, y: y + 1 },
]
const hit = (
  x: number,
  band: VisualBand,
  pageIndex = 0,
  extra: Partial<VisualHit> = {},
): VisualHit => ({
  id: `d:${pageIndex}:${x}`,
  documentId: 'd',
  pageIndex,
  pose: { x, y: 0, rotation: 0, mirrored: false, scale: 1 },
  score: band === 'exact' ? 1 : band === 'strong' ? 0.92 : 0.8,
  band,
  source: 'coverage',
  outlineMm: square(x, 0),
  ...extra,
})
const page = (
  pageIndex: number,
  hits: VisualHit[],
  similar: VisualHit[] = [],
): VisualPageResult => ({
  documentId: 'd',
  pageIndex,
  hits,
  similar: similar.length ? [{ id: `s${pageIndex}`, signature: 'gfci', hits: similar }] : [],
  ms: 1,
})
const template: VisualTemplate = {
  kind: 'vector',
  source: { documentId: 'd', pageIndex: 0, boxMm: { minX: 0, minY: 0, maxX: 2, maxY: 2 } },
  segments: [0, 0, 1, 0],
  arcRadii: [],
  filled: false,
  radiusMm: 0.5,
  hash: 'h',
  mirrorHash: 'm',
  tag: null,
}

describe('Visual Search results (SSR-1 UI)', () => {
  const pages = [
    page(0, [hit(10, 'exact'), hit(20, 'review'), hit(30, 'strong', 0, { excluded: 'legend' })]),
    page(1, [hit(40, 'review', 1), hit(50, 'exact', 1)], [hit(60, 'review', 1)]),
  ]

  it('counts Exact and Strong by default; Review waits; excluded hits are Not counted', () => {
    const none = new Map()
    expect(visualTotals(pages, none)).toMatchObject({
      bands: { exact: 2, strong: 0, review: 2 },
      included: 2,
      toReview: 2,
      sheets: 2,
      notCounted: 1,
      similar: 1,
    })
    expect(sheetRows(pages, none).map((row) => row.hits.map((h) => h.pose.x))).toEqual([
      [10, 20],
      [50, 40],
    ])
    expect(excludedGroups(pages).map((group) => group.label)).toEqual(['1 in a legend'])
    expect(similarSummaries(pages)[0]).toMatchObject({ signature: 'gfci' })
    const kept = new Map([
      ['d:0:20', 'in' as const],
      ['d:0:10', 'out' as const],
    ])
    expect(hitIncluded(pages[0].hits[0], kept)).toBe(false)
    expect(visualTotals(pages, kept)).toMatchObject({ included: 2, toReview: 1 })
    expect(hitAt(pages[0].hits, { x: 20.5, y: 0.5 }, 0)?.id).toBe('d:0:20')
    expect(hitAt(pages[0].hits, { x: 25, y: 0 }, 0)).toBeNull()
  })

  it('takes streamed pages of the current run only, and toggles hits', () => {
    const store = new VisualSearchStore()
    store.setTemplate(template, 'p1')
    const first = store.begin(2)
    store.addPage(first, pages[0])
    const second = store.begin(2)
    store.addPage(first, pages[1])
    expect(store.getState().pages).toHaveLength(0)
    store.addPage(second, pages[0])
    store.addPage(second, pages[1])
    store.finish(second)
    expect(store.getState()).toMatchObject({ phase: 'done', progress: { done: 2, total: 2 } })
    store.toggle('d:0:10')
    expect(store.getState().decisions.get('d:0:10')).toBe('out')
    store.toggle('d:0:10')
    expect(store.getState().decisions.get('d:0:10')).toBe('in')
  })

  it('steps through the Review band with keep, reject, next and previous', () => {
    const store = new VisualSearchStore()
    store.setTemplate(template, 'p1')
    const run = store.begin(2)
    store.addPage(run, pages[0])
    store.addPage(run, pages[1])
    expect(store.startReview()?.id).toBe('d:0:20')
    expect(store.reviewDecide('in')?.id).toBe('d:1:40')
    expect(store.stepReview(-1)?.id).toBe('d:0:20')
    expect(store.stepReview(1)?.id).toBe('d:1:40')
    expect(store.reviewDecide('out')).toBeNull()
    expect(store.getState().review).toBeNull()
    expect([...store.getState().decisions]).toEqual([
      ['d:0:20', 'in'],
      ['d:1:40', 'out'],
    ])
  })

  it('adds elevations to the counted view kinds with the Elevations switch (SSR-D7)', () => {
    const store = new VisualSearchStore()
    const options = store.getState().options
    expect(options.countedViewKinds).toEqual(['plan', 'rcp'])
    expect(options.scope).toEqual({ kind: 'set' })
    const on = withElevations(options, true)
    expect(elevationsCounted(on)).toBe(true)
    expect(withElevations(on, false).countedViewKinds).toEqual(['plan', 'rcp'])
  })

  it('applies the Only switch to the results without a new search (SSR-7)', () => {
    const store = new VisualSearchStore()
    store.setTemplate(template, 'p1')
    const run = store.begin(1)
    store.addPage(
      run,
      page(0, [hit(10, 'exact', 0, { mark: 'FS2-3' }), hit(20, 'exact', 0, { mark: 'FS2-4' })]),
    )
    store.finish(run)
    const counted = () => visualTotals(store.getState().pages, store.getState().decisions).included
    expect(counted()).toBe(2)
    store.setOptions({ ...store.getState().options, tagLiteral: 'FS2-3' })
    expect(counted()).toBe(1)
    expect(excludedGroups(store.getState().pages).map((group) => group.label)).toEqual([
      '1 with another tag',
    ])
    expect(store.getState().found[0].hits.every((h) => !h.excluded)).toBe(true)
    store.setOptions({ ...store.getState().options, tagLiteral: undefined })
    expect(counted()).toBe(2)
  })
})
