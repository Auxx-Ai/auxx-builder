import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { CALIBRATION_POINTS_TOO_CLOSE_MESSAGE, type PdfApplyTo } from '../../commands/calibrations'
import { markupHistory } from '../../commands/test-fixtures'
import { rectangleOutline, SCALE_REGIONS_OVERLAP_MESSAGE } from '../../measure/regions'
import type { PdfCalibration } from '../../model/calibration'
import type { PdfDocument } from '../../model/document'
import { defaultMeasureFormat } from '../../model/factory'
import { pageToStack, stackPages } from '../../view/page-layout'
import { memoryMarkupStyleDefaults, type PdfToolContext, type PdfToolEvent } from '../common'
import {
  CALIBRATE_APPLY_TO_FIELD,
  CALIBRATE_PAGES_FIELD,
  calibrateStatusRow,
  PDF_CALIBRATE_TOOL,
  PDF_SCALE_REGION_TOOL,
  type PdfCalibrationRequest,
  type PdfCalibrationTool,
  SCALE_REGION_SHAPE_FIELD,
  scaleRegionStatusRow,
  seedCalibrate,
  withCalibrationRequests,
} from './index'

const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }

function setup(document: PdfDocument = markupHistory().document) {
  let n = 0
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `v${++n}`,
  }
  const at = (p: Point2, pageId = 'page-1') => ({
    stack: pageToStack(context.stack.byId.get(pageId)!, p),
    mmPerPixel: 0.1,
    snap: FREE,
  })
  return { context, at }
}

function run<S>(tool: PdfCalibrationTool<S>, events: PdfToolEvent[], context: PdfToolContext) {
  let state = tool.begin(context)
  const steps = events.map((event) => {
    const step = tool.reduce(state, event, context)
    state = step.state
    return step
  })
  return { state, steps, last: steps.at(-1)! }
}

const click = (pointer: ReturnType<ReturnType<typeof setup>['at']>): PdfToolEvent => ({
  type: 'click',
  pointer,
})

describe('Calibrate', () => {
  it('ends with the two picked points and commits no markup', () => {
    const { context, at } = setup()
    const { steps, last } = run(
      PDF_CALIBRATE_TOOL,
      [click(at({ x: 10, y: 20 })), click(at({ x: 60, y: 20 }))],
      context,
    )
    expect(steps.every((step) => !step.commit?.length)).toBe(true)
    expect(last.done).toBe(true)
    expect(last.request).toEqual({
      kind: 'calibrate-points',
      pageId: 'page-1',
      a: { x: 10, y: 20 },
      b: { x: 60, y: 20 },
      applyTo: { kind: 'this' },
    })
  })

  it("holds the bar's Apply to and hands it to the dialog with the points (S1)", () => {
    const { context, at } = setup()
    const typed = (field: string, value: string): PdfToolEvent => ({
      type: 'typed',
      input: { field, value },
    })
    const { state, last } = run(
      PDF_CALIBRATE_TOOL,
      [
        typed(CALIBRATE_APPLY_TO_FIELD, 'range'),
        typed(CALIBRATE_PAGES_FIELD, '1-2'),
        click(at({ x: 10, y: 20 })),
        click(at({ x: 60, y: 20 })),
      ],
      context,
    )
    expect(state.applyTo).toEqual({ kind: 'range', text: '1-2' })
    expect(last.request).toMatchObject({ applyTo: { kind: 'range', text: '1-2' } })
    const row = PDF_CALIBRATE_TOOL.statusRow!(state, context, null)
    expect(row.row?.fields.map((field) => ('label' in field ? field.label : null))).toEqual([
      'Apply to',
      'Pages',
    ])
    const all = run(PDF_CALIBRATE_TOOL, [typed(CALIBRATE_APPLY_TO_FIELD, 'all')], context)
    expect(all.state.applyTo).toEqual({ kind: 'all' })
    expect(PDF_CALIBRATE_TOOL.statusRow!(all.state, context, null).row?.fields).toHaveLength(1)
  })

  it('draws without the Line tool’s remembered ends: its look is fixed', () => {
    const { context } = setup()
    context.styles.writeLineEnds!('line', ['circle', 'closed'])
    expect(PDF_CALIBRATE_TOOL.begin(context).lineEnds).toEqual(['none', 'none'])
  })

  it("starts on the Calibrate dialog's Apply to and hands its pages back", () => {
    const { context, at } = setup()
    const picks = [click(at({ x: 10, y: 20 })), click(at({ x: 60, y: 20 }))]
    const begin = (applyTo: PdfApplyTo, selectedPageIds: string[] | null) => ({
      ...PDF_CALIBRATE_TOOL,
      begin: (ctx: PdfToolContext) =>
        seedCalibrate(PDF_CALIBRATE_TOOL.begin(ctx), applyTo, selectedPageIds),
    })
    const selected = run(begin({ kind: 'selected' }, ['page-1', 'page-2']), picks, context)
    expect(selected.last.request).toMatchObject({
      applyTo: { kind: 'selected' },
      selectedPageIds: ['page-1', 'page-2'],
    })
    const range = run(begin({ kind: 'range', text: '1-2' }, null), picks, context)
    expect(range.last.request).toMatchObject({ applyTo: { kind: 'range', text: '1-2' } })
    expect(range.last.request).not.toHaveProperty('selectedPageIds')
    // A change of Apply to in the bar drops the dialog's pages: Selected pages is the panel's again.
    const changed = run(
      begin({ kind: 'selected' }, ['page-1', 'page-2']),
      [
        { type: 'typed', input: { field: CALIBRATE_APPLY_TO_FIELD, value: 'all' } },
        { type: 'typed', input: { field: CALIBRATE_APPLY_TO_FIELD, value: 'selected' } },
        ...picks,
      ],
      context,
    )
    expect(changed.last.request).toMatchObject({ applyTo: { kind: 'selected' } })
    expect(changed.last.request).not.toHaveProperty('selectedPageIds')
  })

  it('gives up its first point on a step back and takes it again (pdf-drawing-step-back.md)', () => {
    const { context, at } = setup()
    const tool = PDF_CALIBRATE_TOOL
    expect(tool.steps?.(tool.begin(context))).toEqual({ back: false, forward: false })
    const first = run(tool, [click(at({ x: 10, y: 20 }))], context)
    expect(tool.steps?.(first.state)).toEqual({ back: true, forward: false })
    expect(calibrateStatusRow(first.state).prompt).toMatch(/Backspace removes the first point\.$/)
    const removed = tool.reduce(first.state, { type: 'step-back' }, context)
    expect(removed.done).toBeUndefined()
    expect(removed.request).toBeUndefined()
    expect(tool.busy(removed.state)).toBe(false)
    expect(removed.state.pageId).toBeNull()
    expect(removed.state.applyTo).toEqual({ kind: 'this' })
    expect(tool.steps?.(removed.state)).toEqual({ back: false, forward: true })
    const again = tool.reduce(removed.state, { type: 'step-forward' }, context).state
    const picked = tool.reduce(again, click(at({ x: 60, y: 20 })), context)
    expect(picked.request).toMatchObject({ a: { x: 10, y: 20 }, b: { x: 60, y: 20 } })
  })

  it('refuses points closer than the minimum and keeps the first point', () => {
    const { context, at } = setup()
    const { state, last } = run(
      PDF_CALIBRATE_TOOL,
      [click(at({ x: 10, y: 20 })), click(at({ x: 10.5, y: 20 }))],
      context,
    )
    expect(last.error).toBe(CALIBRATION_POINTS_TOO_CLOSE_MESSAGE)
    expect(last.done).toBeFalsy()
    expect(state.sketch.vertices).toHaveLength(1)
    const next = PDF_CALIBRATE_TOOL.reduce(state, click(at({ x: 40, y: 20 })), context)
    expect(next.request?.kind).toBe('calibrate-points')
  })

  it('passes requests to the app through withCalibrationRequests', () => {
    const { context, at } = setup()
    const seen: PdfCalibrationRequest[] = []
    const tool = withCalibrationRequests(PDF_CALIBRATE_TOOL, (request) => seen.push(request))
    let state = tool.begin(context)
    state = tool.reduce(state, click(at({ x: 10, y: 20 })), context).state
    tool.reduce(state, click(at({ x: 10, y: 70 })), context)
    expect(seen).toHaveLength(1)
    expect(tool.statusRow?.(state, context, null).title).toBe('Calibrate')
  })
})

describe('Scale region', () => {
  const existing = (): PdfCalibration => ({
    id: 'r1',
    pageId: 'page-1',
    region: { name: 'Region 1', outline: rectangleOutline({ x: 10, y: 10 }, { x: 50, y: 50 }) },
    ratio: 48,
    source: { kind: 'preset', presetId: 'arch-48' },
    format: defaultMeasureFormat('imperial'),
  })

  it('draws a rectangle by default and asks for the next region name', () => {
    const { document } = markupHistory()
    document.records.calibrations = [existing()]
    const { context, at } = setup(document)
    const { last } = run(
      PDF_SCALE_REGION_TOOL,
      [click(at({ x: 60, y: 10 })), click(at({ x: 100, y: 40 }))],
      context,
    )
    expect(last.commit).toBeUndefined()
    expect(last.done).toBe(true)
    expect(last.request).toEqual({
      kind: 'scale-region',
      pageId: 'page-1',
      name: 'Region 2',
      outline: [
        { x: 60, y: 10 },
        { x: 100, y: 10 },
        { x: 100, y: 40 },
        { x: 60, y: 40 },
      ],
    })
  })

  it('refuses an overlapping region and stays for another try', () => {
    const { document } = markupHistory()
    document.records.calibrations = [existing()]
    const { context, at } = setup(document)
    const { state, last } = run(
      PDF_SCALE_REGION_TOOL,
      [click(at({ x: 40, y: 40 })), click(at({ x: 80, y: 80 }))],
      context,
    )
    expect(last.error).toBe(SCALE_REGIONS_OVERLAP_MESSAGE)
    expect(last.done).toBeFalsy()
    expect(last.request).toBeUndefined()
    expect(PDF_SCALE_REGION_TOOL.statusRow?.(state, context, null).error).toBe(
      SCALE_REGIONS_OVERLAP_MESSAGE,
    )
  })

  it('steps back and forward over a polygon’s corners; a rectangle gives up its first corner', () => {
    const { context, at } = setup()
    const tool = PDF_SCALE_REGION_TOOL
    expect(tool.steps?.(tool.begin(context))).toEqual({ back: false, forward: false })
    const corner = run(tool, [click(at({ x: 10, y: 10 }))], context)
    // The corner is not held for a step forward: Redo stays the document's.
    expect(tool.steps?.(corner.state)).toEqual({ back: true, forward: false })
    expect(scaleRegionStatusRow(corner.state).prompt).toMatch(
      /Backspace removes the first corner\.$/,
    )
    const freed = tool.reduce(corner.state, { type: 'step-back' }, context)
    expect(freed.done).toBeUndefined()
    expect(tool.busy(freed.state)).toBe(false)
    expect(freed.state.inner.pageId).toBeNull()
    expect(tool.steps?.(freed.state)).toEqual({ back: false, forward: false })
    const drawn = run(
      tool,
      [
        { type: 'typed', input: { field: SCALE_REGION_SHAPE_FIELD, value: 'polygon' } },
        click(at({ x: 10, y: 10 })),
        click(at({ x: 50, y: 10 })),
        click(at({ x: 90, y: 90 })),
        { type: 'step-back' },
      ],
      context,
    )
    expect(tool.steps?.(drawn.state)).toEqual({ back: true, forward: true })
    expect(scaleRegionStatusRow(drawn.state).prompt).toMatch(/Backspace removes the last point\.$/)
    const closed = run(
      tool,
      [
        { type: 'typed', input: { field: SCALE_REGION_SHAPE_FIELD, value: 'polygon' } },
        click(at({ x: 10, y: 10 })),
        click(at({ x: 50, y: 10 })),
        click(at({ x: 90, y: 90 })),
        { type: 'step-back' },
        click(at({ x: 30, y: 40 })),
        { type: 'step-forward' },
        { type: 'enter' },
      ],
      context,
    )
    expect(closed.last.request).toMatchObject({
      kind: 'scale-region',
      outline: [
        { x: 10, y: 10 },
        { x: 50, y: 10 },
        { x: 30, y: 40 },
      ],
    })
  })

  it('draws a polygon after the shape switch, closed with Enter', () => {
    const { context, at } = setup()
    const { last } = run(
      PDF_SCALE_REGION_TOOL,
      [
        { type: 'typed', input: { field: SCALE_REGION_SHAPE_FIELD, value: 'polygon' } },
        click(at({ x: 10, y: 10 })),
        click(at({ x: 50, y: 10 })),
        click(at({ x: 30, y: 40 })),
        { type: 'enter' },
      ],
      context,
    )
    expect(last.request).toEqual({
      kind: 'scale-region',
      pageId: 'page-1',
      name: 'Region 1',
      outline: [
        { x: 10, y: 10 },
        { x: 50, y: 10 },
        { x: 30, y: 40 },
      ],
    })
  })
})
