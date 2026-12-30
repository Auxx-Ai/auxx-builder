import { describe, expect, it } from 'vitest'
import { PDF_COMPARE } from '../../config/pdf-compare-policy'
import { COMPARE_SUBJECT, compareCloudMarkups } from '../compare/clouds'
import type { CompareRegion } from '../compare/diff'
import { COMPARE_LAYER_ID } from '../model/link'
import { DEFAULT_MARKUP_STATUS_ID } from '../model/markup'
import { addPdfCompareResults, compareRunMarkupIds, removePdfCompareRun } from './compare'
import { markupHistory, T0, testId } from './test-fixtures'

const regions: CompareRegion[] = [
  {
    change: 'added',
    newerMm: { minX: 10, minY: 20, maxX: 30, maxY: 25 },
    olderMm: { minX: 0, minY: 10, maxX: 20, maxY: 15 },
    addedPx: 100,
    removedPx: 0,
  },
  {
    change: 'removed',
    newerMm: { minX: 50, minY: 50, maxX: 60, maxY: 60 },
    olderMm: { minX: 40, minY: 40, maxX: 50, maxY: 50 },
    addedPx: 0,
    removedPx: 80,
  },
  {
    change: 'changed',
    newerMm: { minX: 70, minY: 70, maxX: 80, maxY: 80 },
    olderMm: { minX: 60, minY: 60, maxX: 70, maxY: 70 },
    addedPx: 40,
    removedPx: 40,
  },
]

const clouds = (runId: string, side: 'older' | 'newer' = 'newer', pageId = 'page-1') =>
  compareCloudMarkups({ runId, pageId, side, regions, author: 'Ann', now: T0, newId: testId })

describe('compareCloudMarkups', () => {
  it('makes one tagged cloud per region around its bounds plus the margin', () => {
    const [added, removed, changed] = clouds('run-1')
    const m = PDF_COMPARE.cloudMarginMm
    expect(added).toMatchObject({
      kind: 'cloud',
      pageId: 'page-1',
      subject: COMPARE_SUBJECT,
      statusId: DEFAULT_MARKUP_STATUS_ID,
      layerId: COMPARE_LAYER_ID,
      compare: { runId: 'run-1', side: 'newer', change: 'added' },
      geometry: {
        arcLengthMm: PDF_COMPARE.cloudArcMm,
        points: [
          { x: 10 - m, y: 20 - m },
          { x: 30 + m, y: 20 - m },
          { x: 30 + m, y: 25 + m },
          { x: 10 - m, y: 25 + m },
        ],
      },
      style: {
        strokeColor: PDF_COMPARE.addedColor.toLowerCase(),
        fillColor: null,
        lineWidthMm: PDF_COMPARE.cloudLineWidthMm,
      },
    })
    expect(removed.style.strokeColor).toBe(PDF_COMPARE.removedColor.toLowerCase())
    expect(changed.style.strokeColor).toBe(PDF_COMPARE.changedColor.toLowerCase())
  })

  it('uses the older bounds on the older side', () => {
    const [added] = clouds('run-1', 'older')
    expect(added.compare?.side).toBe('older')
    expect(added.kind === 'cloud' && added.geometry.points[0]).toEqual({
      x: 0 - PDF_COMPARE.cloudMarginMm,
      y: 10 - PDF_COMPARE.cloudMarginMm,
    })
  })
})

describe('compare result commands', () => {
  it('adds a run in one step and seeds the Compare layer', () => {
    const history = markupHistory()
    expect(history.document.layers.some((layer) => layer.id === COMPARE_LAYER_ID)).toBe(false)
    const result = addPdfCompareResults(history, { runId: 'run-1', markups: clouds('run-1') })
    expect(result.status).toBe('committed')
    expect(history.document.layers.find((l) => l.id === COMPARE_LAYER_ID)?.name).toBe('Compare')
    expect(compareRunMarkupIds(history.document, 'run-1')).toHaveLength(3)
    history.undo()
    expect(history.document.records.markups).toHaveLength(0)
    expect(history.document.layers.some((layer) => layer.id === COMPARE_LAYER_ID)).toBe(false)
  })

  it('refuses an empty run and a cloud of another run', () => {
    const history = markupHistory()
    expect(addPdfCompareResults(history, { runId: 'run-1', markups: [] }).status).not.toBe(
      'committed',
    )
    expect(
      addPdfCompareResults(history, { runId: 'run-2', markups: clouds('run-1') }).status,
    ).not.toBe('committed')
  })

  it('removes one run and leaves the others', () => {
    const history = markupHistory()
    addPdfCompareResults(history, { runId: 'run-1', markups: clouds('run-1') })
    addPdfCompareResults(history, { runId: 'run-2', markups: clouds('run-2') })
    expect(removePdfCompareRun(history, 'run-1').status).toBe('committed')
    expect(compareRunMarkupIds(history.document, 'run-1')).toEqual([])
    expect(compareRunMarkupIds(history.document, 'run-2')).toHaveLength(3)
    expect(removePdfCompareRun(history, 'run-1').status).not.toBe('committed')
  })
})
