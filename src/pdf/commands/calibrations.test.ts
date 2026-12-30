import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../geometry/vec2'
import type { PdfCalibration } from '../model/calibration'
import { defaultMeasureFormat } from '../model/factory'
import { SCALE_REGIONS_OVERLAP_MESSAGE } from '../model/measure-validation'
import { scaleAt } from '../measure/scale'
import { rectangleOutline } from '../measure/regions'
import {
  addPdfScaleRegion,
  applyToPageIds,
  CALIBRATION_POINTS_TOO_CLOSE_MESSAGE,
  deletePdfCalibrations,
  PAGE_RANGE_FORMAT_MESSAGE,
  type PdfScaleInput,
  pageRangeOutOfBoundsMessage,
  parsePageRange,
  pointsCalibrationRatio,
  pointsScaleInput,
  RATIO_RANGE_MESSAGE,
  REAL_LENGTH_MESSAGE,
  regionMissingOnPagesMessage,
  regionNameTakenMessage,
  renamePdfScaleRegion,
  setPdfCalibrationFormat,
  setPdfScale,
  setPdfScaleRegionOutline,
} from './calibrations'
import type { PdfHistory } from './history'
import { markupHistory, testId } from './test-fixtures'

const imperial = defaultMeasureFormat('imperial')
const metric = defaultMeasureFormat('metric')
const quarterInch: PdfScaleInput = {
  ratio: 48,
  source: { kind: 'preset', presetId: 'arch-48' },
  format: imperial,
}
const oneTo50: PdfScaleInput = {
  ratio: 50,
  source: { kind: 'preset', presetId: 'metric-50' },
  format: metric,
}
const at = { newId: testId }

const calibrations = (history: PdfHistory) => history.document.records.calibrations
const box = (x0: number, y0: number, x1: number, y1: number) =>
  rectangleOutline({ x: x0, y: y0 }, { x: x1, y: y1 })

/** A refusal leaves the document and the undo stack as they were and reports `message`. */
function expectRefused(history: PdfHistory, run: () => { status: string }, message?: string) {
  const before = structuredClone(history.document)
  const canUndo = history.canUndo
  const result = run() as { status: string; errors?: string[] }
  expect(result.status).toBe('rejected')
  if (message) expect(result.errors?.[0]).toBe(message)
  expect(history.document).toEqual(before)
  expect(history.canUndo).toBe(canUndo)
}

function addRegion(history: PdfHistory, outline: Point2[], name?: string, pageId = 'page-1') {
  return addPdfScaleRegion(history, { pageId, outline, scale: quarterInch, name }, at)
}

describe('parsePageRange', () => {
  it('reads numbers, ranges and lists into sorted unique indexes', () => {
    expect(parsePageRange('1-5, 8', 10)).toEqual({ ok: true, indexes: [0, 1, 2, 3, 4, 7] })
    expect(parsePageRange(' 3 ', 4)).toEqual({ ok: true, indexes: [2] })
    expect(parsePageRange('4 – 2; 2 1', 4)).toEqual({ ok: true, indexes: [0, 1, 2, 3] })
    expect(parsePageRange('2 - 3,3', 4)).toEqual({ ok: true, indexes: [1, 2] })
  })

  it('refuses text it cannot read and pages past the end', () => {
    expect(parsePageRange('', 4)).toEqual({ ok: false, error: PAGE_RANGE_FORMAT_MESSAGE })
    expect(parsePageRange('1-', 4)).toEqual({ ok: false, error: PAGE_RANGE_FORMAT_MESSAGE })
    expect(parsePageRange('a', 4)).toEqual({ ok: false, error: PAGE_RANGE_FORMAT_MESSAGE })
    expect(parsePageRange('1.5', 4)).toEqual({ ok: false, error: PAGE_RANGE_FORMAT_MESSAGE })
    expect(parsePageRange('0', 4)).toEqual({ ok: false, error: pageRangeOutOfBoundsMessage(4) })
    expect(parsePageRange('2-9', 4)).toEqual({ ok: false, error: pageRangeOutOfBoundsMessage(4) })
    expect(pageRangeOutOfBoundsMessage(1)).toBe('This PDF has one page.')
  })

  it('turns Apply to into page ids', () => {
    const { document } = markupHistory()
    expect(applyToPageIds(document, 'page-2', { kind: 'this' })).toEqual({
      ok: true,
      pageIds: ['page-2'],
    })
    expect(applyToPageIds(document, 'page-1', { kind: 'all' })).toEqual({
      ok: true,
      pageIds: ['page-1', 'page-2'],
    })
    expect(applyToPageIds(document, 'page-1', { kind: 'range', text: '2' })).toEqual({
      ok: true,
      pageIds: ['page-2'],
    })
    expect(applyToPageIds(document, 'page-1', { kind: 'range', text: '3' }).ok).toBe(false)
  })
})

describe('two-point ratio', () => {
  it('is the real length over the paper distance', () => {
    // 1/4″ = 1′-0″: 6.35 mm on paper is 304.8 mm.
    const result = pointsCalibrationRatio({ x: 0, y: 0 }, { x: 6.35, y: 0 }, 304.8)
    expect(result.ok && result.ratio).toBeCloseTo(48, 9)
  })

  it('refuses points too close, a non-positive length and a ratio out of range', () => {
    const a = { x: 0, y: 0 }
    expect(pointsCalibrationRatio(a, { x: 0.5, y: 0 }, 100)).toEqual({
      ok: false,
      error: CALIBRATION_POINTS_TOO_CLOSE_MESSAGE,
    })
    expect(pointsCalibrationRatio(a, { x: 10, y: 0 }, 0)).toEqual({
      ok: false,
      error: REAL_LENGTH_MESSAGE,
    })
    expect(pointsCalibrationRatio(a, { x: 10, y: 0 }, 1e9)).toEqual({
      ok: false,
      error: RATIO_RANGE_MESSAGE,
    })
  })

  it('keeps the points and the real length as its source', () => {
    const input = pointsScaleInput({ x: 1, y: 2 }, { x: 11, y: 2 }, 500, metric)
    expect(input.ok && input.scale).toEqual({
      ratio: 50,
      source: { kind: 'points', a: { x: 1, y: 2 }, b: { x: 11, y: 2 }, realMm: 500 },
      format: metric,
    })
  })
})

describe('page scales', () => {
  it('sets the page scale of many pages in one undo step and replaces in place', () => {
    const history = markupHistory()
    expect(
      setPdfScale(history, { kind: 'page' }, ['page-1', 'page-2'], quarterInch, at).status,
    ).toBe('committed')
    expect(calibrations(history).map((c) => [c.pageId, c.region, c.ratio])).toEqual([
      ['page-1', null, 48],
      ['page-2', null, 48],
    ])
    const ids = calibrations(history).map((c) => c.id)
    expect(setPdfScale(history, { kind: 'page' }, ['page-2'], oneTo50, at).status).toBe('committed')
    expect(calibrations(history).map((c) => c.id)).toEqual(ids)
    expect(calibrations(history)[1].ratio).toBe(50)
    expect(calibrations(history)[1].format).toEqual(metric)
    history.undo()
    expect(calibrations(history)[1].ratio).toBe(48)
    history.undo()
    expect(calibrations(history)).toEqual([])
  })

  it('updates the scale measurements find live', () => {
    const history = markupHistory()
    setPdfScale(history, { kind: 'page' }, ['page-1'], quarterInch, at)
    expect(scaleAt(history.document, 'page-1', { x: 5, y: 5 })?.ratio).toBe(48)
    setPdfScale(history, { kind: 'page' }, ['page-1'], oneTo50, at)
    expect(scaleAt(history.document, 'page-1', { x: 5, y: 5 })?.ratio).toBe(50)
  })

  it('refuses no pages, an unknown page and a ratio out of range', () => {
    const history = markupHistory()
    expectRefused(history, () => setPdfScale(history, { kind: 'page' }, [], quarterInch))
    expectRefused(history, () => setPdfScale(history, { kind: 'page' }, ['page-9'], quarterInch))
    expectRefused(
      history,
      () => setPdfScale(history, { kind: 'page' }, ['page-1'], { ...quarterInch, ratio: 0 }),
      RATIO_RANGE_MESSAGE,
    )
  })

  it('rounds two-point sources to the 0.001 mm grid', () => {
    const history = markupHistory()
    const input = pointsScaleInput({ x: 1.0004, y: 2.0006 }, { x: 11, y: 2 }, 500, metric)
    if (!input.ok) throw new Error(input.error)
    setPdfScale(history, { kind: 'page' }, ['page-1'], input.scale, at)
    const source = calibrations(history)[0].source
    expect(source.kind === 'points' && source.a).toEqual({ x: 1, y: 2.001 })
  })
})

describe('scale regions', () => {
  it('adds a region named Region N and finds it with scaleAt', () => {
    const history = markupHistory()
    setPdfScale(history, { kind: 'page' }, ['page-1'], oneTo50, at)
    const first = addRegion(history, box(10, 10, 50, 50))
    expect(first.result.status).toBe('committed')
    const second = addRegion(history, box(60, 10, 100, 50))
    const regions = calibrations(history).filter((c) => c.region)
    expect(regions.map((c) => c.region?.name)).toEqual(['Region 1', 'Region 2'])
    expect(regions[0].id).toBe(first.calibrationId)
    expect(regions[1].id).toBe(second.calibrationId)
    expect(scaleAt(history.document, 'page-1', { x: 20, y: 20 })?.id).toBe(first.calibrationId)
    expect(scaleAt(history.document, 'page-1', { x: 55, y: 20 })?.ratio).toBe(50)
  })

  it('refuses an overlapping region and nothing is added; touching is allowed', () => {
    const history = markupHistory()
    addRegion(history, box(10, 10, 50, 50))
    expectRefused(
      history,
      () => addRegion(history, box(40, 40, 80, 80)).result,
      SCALE_REGIONS_OVERLAP_MESSAGE,
    )
    expectRefused(
      history,
      () => addRegion(history, box(20, 20, 30, 30)).result,
      SCALE_REGIONS_OVERLAP_MESSAGE,
    )
    expect(addRegion(history, box(50, 10, 90, 50)).result.status).toBe('committed')
    // Another page is free.
    expect(addRegion(history, box(10, 10, 50, 50), undefined, 'page-2').result.status).toBe(
      'committed',
    )
  })

  it('refuses a crossing outline, an outline off its page and a taken name', () => {
    const history = markupHistory()
    const bowtie = [
      { x: 0, y: 0 },
      { x: 10, y: 10 },
      { x: 10, y: 0 },
      { x: 0, y: 10 },
    ]
    expectRefused(history, () => addRegion(history, bowtie).result)
    expectRefused(history, () => addRegion(history, box(150, 150, 250, 250)).result)
    addRegion(history, box(10, 10, 20, 20), 'Detail 5')
    expectRefused(
      history,
      () => addRegion(history, box(30, 30, 40, 40), 'detail 5').result,
      regionNameTakenMessage('detail 5'),
    )
  })

  it('edits an outline with the same refusals, ignoring the region itself', () => {
    const history = markupHistory()
    const a = addRegion(history, box(10, 10, 50, 50)).calibrationId!
    addRegion(history, box(60, 10, 100, 50))
    expect(setPdfScaleRegionOutline(history, a, box(5, 5, 55, 50)).status).toBe('committed')
    expect(calibrations(history)[0].region?.outline).toEqual(box(5, 5, 55, 50))
    expectRefused(
      history,
      () => setPdfScaleRegionOutline(history, a, box(5, 5, 70, 50)),
      SCALE_REGIONS_OVERLAP_MESSAGE,
    )
  })

  it('renames a region uniquely on its page', () => {
    const history = markupHistory()
    const a = addRegion(history, box(10, 10, 50, 50)).calibrationId!
    addRegion(history, box(60, 10, 100, 50))
    expect(renamePdfScaleRegion(history, a, '  Detail 5 ').status).toBe('committed')
    expect(calibrations(history)[0].region?.name).toBe('Detail 5')
    expectRefused(history, () => renamePdfScaleRegion(history, a, ' '))
    expectRefused(history, () => renamePdfScaleRegion(history, a, 'region 2'))
  })

  it('sets a region scale on the same-named regions of other pages', () => {
    const history = markupHistory()
    const a = addRegion(history, box(10, 10, 50, 50), 'Detail').calibrationId!
    addRegion(history, box(10, 10, 50, 50), 'detail', 'page-2')
    expect(
      setPdfScale(history, { kind: 'region', calibrationId: a }, ['page-1', 'page-2'], oneTo50)
        .status,
    ).toBe('committed')
    expect(calibrations(history).map((c) => c.ratio)).toEqual([50, 50])
    // A page without that region refuses the whole step.
    const b = addRegion(history, box(60, 60, 90, 90), 'Only here').calibrationId!
    expectRefused(
      history,
      () =>
        setPdfScale(history, { kind: 'region', calibrationId: b }, ['page-1', 'page-2'], oneTo50),
      regionMissingOnPagesMessage('Only here', ['2']),
    )
  })
})

describe('format and delete', () => {
  it('changes the format of several scales in one step', () => {
    const history = markupHistory()
    setPdfScale(history, { kind: 'page' }, ['page-1', 'page-2'], quarterInch, at)
    const ids = calibrations(history).map((c) => c.id)
    expect(setPdfCalibrationFormat(history, ids, metric).status).toBe('committed')
    expect(calibrations(history).every((c: PdfCalibration) => c.format.areaUnit === 'm2')).toBe(
      true,
    )
    expect(calibrations(history).map((c) => c.ratio)).toEqual([48, 48])
    expectRefused(history, () => setPdfCalibrationFormat(history, ['nope'], metric))
  })

  it('deletes scales; measurements fall back to the page scale or none', () => {
    const history = markupHistory()
    setPdfScale(history, { kind: 'page' }, ['page-1'], oneTo50, at)
    const region = addRegion(history, box(10, 10, 50, 50)).calibrationId!
    expect(deletePdfCalibrations(history, [region]).status).toBe('committed')
    expect(scaleAt(history.document, 'page-1', { x: 20, y: 20 })?.ratio).toBe(50)
    const page = calibrations(history)[0].id
    deletePdfCalibrations(history, [page])
    expect(scaleAt(history.document, 'page-1', { x: 20, y: 20 })).toBeNull()
    history.undo()
    history.undo()
    expect(calibrations(history)).toHaveLength(2)
    expectRefused(history, () => deletePdfCalibrations(history, ['nope']))
  })
})
