import { describe, expect, it } from 'vitest'
import { createPdfDocument, defaultMeasureFormat } from '../model/factory'
import { pageRegions, pageScaleOf, rectangleOutline } from '../measure/regions'
import { addPdfScaleRegion, type PdfScaleInput, setPdfScale } from './calibrations'
import { PdfHistory, runPdfCommand } from './history'
import {
  NO_PICKED_PAGES_MESSAGE,
  NO_SELECTED_PAGES_MESSAGE,
  PAGE_GONE_MESSAGE,
  PAGE_ORDER_MESSAGE,
  pagesOfPagesTarget,
  pagesTargetLabel,
  pageRangeOutOfBoundsMessage,
  pageTargetOf,
  parsePageTargetRange,
  resolvePageTarget,
  unknownPageLabelMessage,
} from './page-target'
import {
  copyPdfScale,
  NO_PAGE_SCALES_MESSAGE,
  noPageScaleToCopyMessage,
  regionNameExistsReason,
  regionOverlapReason,
  regionTooLargeReason,
  removePageScalesMutation,
  setPageScalesMutation,
} from './scale-pages'
import { testId } from './test-fixtures'

const imperial = defaultMeasureFormat('imperial')
const quarterInch: PdfScaleInput = {
  ratio: 48,
  source: { kind: 'preset', presetId: 'arch-48' },
  format: imperial,
}
const eighthInch: PdfScaleInput = {
  ratio: 96,
  source: { kind: 'preset', presetId: 'arch-96' },
  format: imperial,
}
const at = { newId: testId }
const box = (x0: number, y0: number, x1: number, y1: number) =>
  rectangleOutline({ x: x0, y: y0 }, { x: x1, y: y1 })

const LABELS = ['A-101', 'A-201', 'A-202', 'A-203', 'S-1']

/** Five pages labeled `LABELS`, the last one small (100 × 100 mm). */
function sheetSet(): PdfHistory {
  const document = createPdfDocument({
    assetId: 'c'.repeat(64),
    fileName: 'Set.pdf',
    byteLength: 10,
    pageCount: LABELS.length,
    pages: LABELS.map((_, index) => ({
      sourceIndex: index,
      widthMm: index === 4 ? 100 : 594,
      heightMm: index === 4 ? 100 : 420,
      rotation: 0 as const,
    })),
    documentId: 'set-1',
  })
  document.pages.forEach((page, index) => {
    page.id = `p${index + 1}`
    page.label = LABELS[index]
  })
  return new PdfHistory(document)
}

describe('page targets', () => {
  const { document } = sheetSet()
  const context = { currentPageId: 'p2', selectedPageIds: ['p4', 'p1', 'gone'] }

  it('resolves This page, Selected pages (document order) and All pages', () => {
    expect(resolvePageTarget(document, { kind: 'this' }, context)).toEqual({
      ok: true,
      pageIds: ['p2'],
    })
    expect(resolvePageTarget(document, { kind: 'selected' }, context)).toEqual({
      ok: true,
      pageIds: ['p1', 'p4'],
    })
    expect(resolvePageTarget(document, { kind: 'selected' }, { currentPageId: 'p1' })).toEqual({
      ok: false,
      error: NO_SELECTED_PAGES_MESSAGE,
    })
    expect(resolvePageTarget(document, { kind: 'all' }, context)).toMatchObject({
      pageIds: ['p1', 'p2', 'p3', 'p4', 'p5'],
    })
  })

  it('reads numbers, labels and label ranges in page order', () => {
    expect(parsePageTargetRange('1-2, 5', document.pages)).toEqual({ ok: true, indexes: [0, 1, 4] })
    expect(parsePageTargetRange('A-101, a-203', document.pages)).toEqual({
      ok: true,
      indexes: [0, 3],
    })
    expect(parsePageTargetRange('A-201-A-203', document.pages)).toEqual({
      ok: true,
      indexes: [1, 2, 3],
    })
    expect(parsePageTargetRange('A-201 – A-202; 5', document.pages)).toEqual({
      ok: true,
      indexes: [1, 2, 4],
    })
    expect(resolvePageTarget(document, { kind: 'range', text: 'S-1' }, context)).toEqual({
      ok: true,
      pageIds: ['p5'],
    })
  })

  it('refuses an unknown label, a backwards label range and numbers out of range', () => {
    expect(parsePageTargetRange('B-1', document.pages)).toEqual({
      ok: false,
      error: unknownPageLabelMessage('B-1'),
    })
    expect(parsePageTargetRange('A-203-A-201', document.pages)).toEqual({
      ok: false,
      error: PAGE_ORDER_MESSAGE,
    })
    expect(parsePageTargetRange('2-9', document.pages)).toEqual({
      ok: false,
      error: pageRangeOutOfBoundsMessage(5),
    })
  })

  it('resolves picked pages in document order and refuses one no longer in the document', () => {
    expect(resolvePageTarget(document, { kind: 'picked', pageIds: ['p3', 'p1'] }, context)).toEqual(
      { ok: true, pageIds: ['p1', 'p3'] },
    )
    expect(
      resolvePageTarget(document, { kind: 'picked', pageIds: ['p1', 'gone'] }, context),
    ).toEqual({ ok: false, error: PAGE_GONE_MESSAGE })
    expect(resolvePageTarget(document, { kind: 'picked', pageIds: [] }, context)).toEqual({
      ok: false,
      error: NO_PICKED_PAGES_MESSAGE,
    })
  })

  it('names what a Pages… value holds: picked pages still here, or a range that reads', () => {
    expect(pagesOfPagesTarget(document, { kind: 'picked', pageIds: ['p3', 'gone', 'p1'] })).toEqual(
      ['p1', 'p3'],
    )
    expect(pagesOfPagesTarget(document, { kind: 'range', text: '1-2' })).toEqual(['p1', 'p2'])
    expect(pagesOfPagesTarget(document, { kind: 'range', text: '' })).toEqual([])
    expect(pagesOfPagesTarget(document, { kind: 'all' })).toEqual([])
    expect(pagesTargetLabel(0)).toBe('Pick pages')
    expect(pagesTargetLabel(1, 'sheet')).toBe('1 sheet')
    expect(pagesTargetLabel(8)).toBe('8 pages')
    expect(pagesTargetLabel(0, 'sheet')).toBe('Pick sheets')
  })

  it('maps bar values, the earlier Apply to values included', () => {
    const picked = { kind: 'picked', pageIds: ['p2'] } as const
    expect(pageTargetOf('picked', picked)).toBe(picked)
    expect(pageTargetOf('picked')).toEqual({ kind: 'picked', pageIds: [] })
    expect(pageTargetOf('this-page')).toEqual({ kind: 'this' })
    expect(pageTargetOf('all-pages')).toEqual({ kind: 'all' })
    expect(pageTargetOf('selected')).toEqual({ kind: 'selected' })
    expect(pageTargetOf('range', { kind: 'range', text: '1-2' })).toEqual({
      kind: 'range',
      text: '1-2',
    })
  })
})

describe('remove and set page scales', () => {
  it('removes page scales but not regions, in one undo step', () => {
    const history = sheetSet()
    setPdfScale(history, { kind: 'page' }, ['p1', 'p2'], quarterInch, at)
    addPdfScaleRegion(
      history,
      { pageId: 'p1', name: 'Detail 5', outline: box(10, 10, 100, 100), scale: eighthInch },
      at,
    )
    expect(runPdfCommand(history, removePageScalesMutation(['p1', 'p2', 'p3'])).status).toBe(
      'committed',
    )
    expect(pageScaleOf(history.document, 'p1')).toBeNull()
    expect(pageScaleOf(history.document, 'p2')).toBeNull()
    expect(pageRegions(history.document, 'p1')).toHaveLength(1)
    history.undo()
    expect(pageScaleOf(history.document, 'p2')?.ratio).toBe(48)
    const refused = runPdfCommand(history, removePageScalesMutation(['p3']))
    expect(refused.status).toBe('rejected')
    expect((refused as { errors?: string[] }).errors?.[0]).toBe(NO_PAGE_SCALES_MESSAGE)
  })

  it('sets each page its own scale in one undo step', () => {
    const history = sheetSet()
    const result = runPdfCommand(
      history,
      setPageScalesMutation(
        [
          { pageId: 'p1', scale: quarterInch },
          { pageId: 'p2', scale: eighthInch },
        ],
        at,
      ),
    )
    expect(result.status).toBe('committed')
    expect(pageScaleOf(history.document, 'p1')?.ratio).toBe(48)
    expect(pageScaleOf(history.document, 'p2')?.ratio).toBe(96)
    history.undo()
    expect(history.document.records.calibrations).toEqual([])
  })
})

describe('copy scale', () => {
  it('copies a points page scale as its ratio, replacing a target scale in place', () => {
    const history = sheetSet()
    setPdfScale(
      history,
      { kind: 'page' },
      ['p1'],
      {
        ratio: 50,
        source: { kind: 'points', a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, realMm: 500 },
        format: imperial,
      },
      at,
    )
    setPdfScale(history, { kind: 'page' }, ['p2'], eighthInch, at)
    const p2Id = pageScaleOf(history.document, 'p2')!.id
    const { result, report } = copyPdfScale(
      history,
      'p1',
      ['p1', 'p2', 'p3'],
      { pageScale: true, regions: false },
      at,
    )
    expect(result.status).toBe('committed')
    expect(report).toEqual({ copiedPageIds: ['p2', 'p3'], refused: [] })
    const p2 = pageScaleOf(history.document, 'p2')!
    expect(p2.id).toBe(p2Id)
    expect(p2.ratio).toBe(50)
    expect(p2.source).toEqual({ kind: 'preset', presetId: 'custom' })
    expect(pageScaleOf(history.document, 'p3')?.ratio).toBe(50)
    history.undo()
    expect(pageScaleOf(history.document, 'p2')?.ratio).toBe(96)
    expect(pageScaleOf(history.document, 'p3')).toBeNull()
  })

  it('copies regions page by page, refusing a page too small, a taken name or an overlap', () => {
    const history = sheetSet()
    addPdfScaleRegion(
      history,
      { pageId: 'p1', name: 'Detail 5', outline: box(300, 200, 500, 400), scale: eighthInch },
      at,
    )
    addPdfScaleRegion(
      history,
      { pageId: 'p3', name: 'Detail 5', outline: box(10, 10, 50, 50), scale: quarterInch },
      at,
    )
    addPdfScaleRegion(
      history,
      { pageId: 'p4', name: 'Detail 3', outline: box(400, 300, 590, 410), scale: quarterInch },
      at,
    )
    const { result, report } = copyPdfScale(
      history,
      'p1',
      ['p2', 'p3', 'p4', 'p5'],
      { pageScale: true, regions: true },
      at,
    )
    expect(result.status).toBe('committed')
    expect(report?.copiedPageIds).toEqual(['p2'])
    expect(report?.refused).toEqual([
      { pageId: 'p3', label: 'A-202', reason: regionNameExistsReason('Detail 5') },
      { pageId: 'p4', label: 'A-203', reason: regionOverlapReason('Detail 3') },
      { pageId: 'p5', label: 'S-1', reason: regionTooLargeReason('Detail 5') },
    ])
    const copied = pageRegions(history.document, 'p2')
    expect(copied.map((region) => [region.region.name, region.ratio])).toEqual([['Detail 5', 96]])
    expect(copied[0].region.outline).toEqual(box(300, 200, 500, 400))
    // One undo step for every target.
    history.undo()
    expect(pageRegions(history.document, 'p2')).toEqual([])
  })

  it('replaces regions of the same name when asked', () => {
    const history = sheetSet()
    addPdfScaleRegion(
      history,
      { pageId: 'p1', name: 'Detail 5', outline: box(300, 200, 500, 400), scale: eighthInch },
      at,
    )
    addPdfScaleRegion(
      history,
      { pageId: 'p3', name: 'detail 5', outline: box(310, 210, 400, 300), scale: quarterInch },
      at,
    )
    const { report } = copyPdfScale(
      history,
      'p1',
      ['p3'],
      { pageScale: false, regions: true, replaceSameName: true },
      at,
    )
    expect(report?.copiedPageIds).toEqual(['p3'])
    expect(pageRegions(history.document, 'p3').map((region) => region.ratio)).toEqual([96])
  })

  it('refuses when there is nothing to copy or every page is refused', () => {
    const history = sheetSet()
    const none = copyPdfScale(history, 'p1', ['p2'], { pageScale: true, regions: false }, at)
    expect(none.result.status).toBe('rejected')
    expect((none.result as { errors?: string[] }).errors?.[0]).toBe(
      noPageScaleToCopyMessage('A-101'),
    )
    addPdfScaleRegion(
      history,
      { pageId: 'p1', name: 'Detail 5', outline: box(300, 200, 500, 400), scale: eighthInch },
      at,
    )
    const all = copyPdfScale(history, 'p1', ['p5'], { pageScale: false, regions: true }, at)
    expect(all.result.status).toBe('rejected')
    expect((all.result as { errors?: string[] }).errors?.[0]).toBe(
      `S-1: ${regionTooLargeReason('Detail 5')}`,
    )
  })
})
