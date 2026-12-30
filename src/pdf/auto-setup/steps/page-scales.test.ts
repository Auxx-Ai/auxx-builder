import { describe, expect, it } from 'vitest'
import { markupHistory } from '../../commands/test-fixtures'
import { pageRegions, pageScaleOf } from '../../measure/regions'
import { testIndex } from '../test-fixtures'
import { boxOutline, clipInReadingOrder, polygonAreaMm2 } from './clip-views'
import { pageScalesStep, suggestedPageScale } from './page-scales'
import { scaleRegionsStep } from './scale-regions'

const box = (minX: number, minY: number, maxX: number, maxY: number) =>
  boxOutline({ minX, minY, maxX, maxY })

/* Auto-setup's page scales and scale regions. */
describe('page scales and scale regions', () => {
  it('takes the sheet scale, else the largest view’s (AS15)', () => {
    const views = [
      { scale: '1" = 1\'-0"', boxMm: { minX: 0, minY: 0, maxX: 10, maxY: 10 } },
      { scale: '1/4" = 1\'-0"', boxMm: { minX: 0, minY: 0, maxX: 100, maxY: 100 } },
    ].map((view, i) => ({
      ...view,
      entryId: `v${i}`,
      id: `v${i}`,
      number: null,
      title: null,
      kind: 'plan' as const,
      level: null,
      confidence: 'high' as const,
    }))
    expect(
      suggestedPageScale({ scale: 'SCALE: 1:50', confidence: 'high', views })?.scale.ratio,
    ).toBe(50)
    const fallback = suggestedPageScale({ scale: 'As indicated', confidence: 'high', views })
    expect(fallback).toMatchObject({
      from: 'largest-view',
      scale: { ratio: 48 },
      agreement: 'differ',
    })
    expect(suggestedPageScale({ scale: null, confidence: 'high', views: [] })).toBeNull()
    // The origin and whether its readings agree.
    expect(suggestedPageScale({ scale: 'SCALE: 1:50', confidence: 'high', views })).toMatchObject({
      from: 'title-block',
      agreement: 'single',
    })
    const same = views.map((view) => ({ ...view, scale: '1/4" = 1\'-0"' }))
    expect(suggestedPageScale({ scale: null, confidence: 'high', views: same })).toMatchObject({
      from: 'largest-view',
      agreement: 'all',
    })
    expect(
      suggestedPageScale({ scale: null, confidence: 'high', views: same.slice(0, 1) }),
    ).toMatchObject({ agreement: 'single' })
    const vp = (ratio: number) => ({ name: null, bbox: null, ratioText: null, ratio, unit: 'ft' })
    expect(
      suggestedPageScale({ scale: null, confidence: 'high', views: [] }, [vp(48), vp(48)]),
    ).toMatchObject({ from: 'vp', agreement: 'all', scale: { ratio: 48 } })
    expect(
      suggestedPageScale({ scale: null, confidence: 'high', views: [] }, [vp(48), vp(96)]),
    ).toMatchObject({ from: 'vp', agreement: 'differ' })
  })

  it('clips later views to polygons, keeps the arms of an L and skips small leftovers (AS7, AS14)', () => {
    const [first, second, third] = clipInReadingOrder(
      [
        { outline: box(0, 0, 50, 50), label: 'view 1' },
        { outline: box(25, 25, 100, 100), label: 'view 2' },
        { outline: box(0, 0, 55, 55), label: 'view 3' },
      ],
      [],
      0.25,
    )
    expect(first.clippedBy).toEqual([])
    expect(second.outline).toHaveLength(6)
    expect(polygonAreaMm2(second.outline ?? [])).toBeCloseTo(75 * 75 - 25 * 25)
    expect(second.clippedBy).toEqual(['view 1'])
    expect(third.outline).toBeNull()
  })

  it('writes page scales and regions, then updates its own and replaces hand-set ones (AS9, AS10)', () => {
    const document = structuredClone(markupHistory().document)
    const index = testIndex(document, [
      {
        pageId: 'page-1',
        scale: '1/4" = 1\'-0"',
        views: [
          {
            number: '5',
            title: 'WALL SECTION',
            scale: '1" = 1\'-0"',
            boxMm: { minX: 10, minY: 10, maxX: 60, maxY: 60 },
          },
          {
            number: '6',
            title: 'PLAN',
            scale: '1/4" = 1\'-0"',
            boxMm: { minX: 70, minY: 10, maxX: 200, maxY: 200 },
          },
          {
            number: '7',
            title: 'LEGEND',
            kind: 'legend',
            scale: '1:1',
            boxMm: { minX: 0, minY: 250, maxX: 50, maxY: 290 },
          },
        ],
      },
    ])
    const scaleRows = pageScalesStep.rows({ document, index, data: undefined })
    expect(scaleRows.map((row) => [row.pageId, row.kind])).toEqual([
      ['page-1', 'add'],
      ['page-2', 'skipped'],
    ])
    const chosen = (rows: typeof scaleRows) =>
      rows
        .filter((row) => row.kind !== 'skipped')
        .map((row) => ({ ...row, id: row.key, step: 'page-scales' as const, ticked: true }))
    pageScalesStep.mutation(chosen(scaleRows), { document, index, data: undefined })(
      document,
      document,
    )
    expect(pageScaleOf(document, 'page-1')).toMatchObject({
      ratio: 48,
      autoSetup: { step: 'page-scales' },
    })

    const regionRows = scaleRegionsStep.rows({ document, index, data: undefined })
    expect(regionRows.map((row) => [row.kind, row.suggestion])).toEqual([
      ['add', '5 · WALL SECTION · 1″ = 1′-0″'],
    ])
    scaleRegionsStep.mutation(
      regionRows.map((row) => ({
        ...row,
        id: row.key,
        step: 'scale-regions' as const,
        ticked: true,
      })),
      { document, index, data: undefined },
    )(document, document)
    expect(pageRegions(document, 'page-1').map((region) => region.region.name)).toEqual([
      '5 · WALL SECTION',
    ])

    // Re-read at another scale: Auto-setup's own scale is an update; one set by hand a replace.
    const revised = testIndex(document, [{ pageId: 'page-1', scale: '1/8" = 1\'-0"' }])
    expect(pageScalesStep.rows({ document, index: revised, data: undefined })[0].kind).toBe(
      'update',
    )
    delete pageScaleOf(document, 'page-1')?.autoSetup
    const replace = pageScalesStep.rows({ document, index: revised, data: undefined })[0]
    expect(replace.kind).toBe('replace')
  })
})
