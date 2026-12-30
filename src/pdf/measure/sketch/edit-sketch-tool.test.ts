import { barModes, fieldBarSwitches } from '../../../shell/ui/bar-key-fields'
import { describe, expect, it } from 'vitest'
import { rankCommand } from '../../../shell/command-line/rank'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { markupHistory, testMarkup, testRectangle, testZone } from '../../commands/test-fixtures'
import { PdfHistory, runPdfCommand } from '../../commands/history'
import { ZONE_VALUE_FIELD } from '../../inspector/zone-fields'
import { createMeasurementMarkup } from '../../model/factory'
import type { PdfDocument } from '../../model/document'
import type { PdfMarkup } from '../../model/markup'
import { OFFSET_ELLIPSE_REASON, SKETCH_ERROR_MESSAGES } from '../../../geometry/sketch'
import { NODE_LOOP_MINIMUM_MESSAGE } from '../../edit/nodes'

const CROSSING_MESSAGE = SKETCH_ERROR_MESSAGES.crossing
import {
  createPdfChainMeasureTool,
  MEASURE_FIELDS_FIELD,
  MEASURE_TYPE_FIELD,
} from '../../tools/measure/chain'
import {
  categoryChipValue,
  fieldChipValue,
  memoryMarkupStyleDefaults,
  PDF_FINISH_FIELD,
  PDF_MOD_KEY_FIELD,
  PDF_SPACE_FIELD,
  PDF_TAB_FIELD,
  type PdfHostedTool,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolStep,
} from '../../tools/common'
import { DETECT_OPTION_FIELD, LINEAR_DETECT_FIELD } from '../../tools/detect'
import { pdfBadgeValue } from '../../tools/host/badge-values'
import { beamSetOf } from '../../drawing/beam-edges'
import { DrawnPage } from '../../drawing/test-fixtures'
import { followOf } from '../../tools/measure/chain/line-follow-fixtures'
import {
  appLinearDetectMemory,
  beamHitIn,
  memoryLinearDetect,
  type PdfLinearDetect,
} from '../../tools/measure/chain/linear-detect'
import { pageToStack, stackPages } from '../../view/page-layout'
import {
  SKETCH_BOX_MESSAGE,
  SKETCH_LINK_BOX_MESSAGE,
  SKETCH_LOCKED_MESSAGE,
  SHAPE_OPEN_MESSAGE,
} from './chains'
import {
  createPdfEditSketchTool,
  editSketchPreview,
  editSketchShownMarkup,
  type EditSketchOptions,
  type EditSketchState,
  editSketchStatusRow,
} from './edit-sketch-tool'
import {
  pdfSketchNodeEntries,
  pdfSketchNodeValue,
  pdfSketchStatusFields,
  SKETCH_NODE_FIELD,
  SKETCH_ARRAY_COUNT_FIELD,
  SKETCH_DIMENSION_KIND_FIELD,
  SKETCH_DIMENSION_VALUE_FIELD,
  SKETCH_MIRROR_AXIS_FIELD,
  SKETCH_MIRROR_COPY_FIELD,
  SKETCH_TRIM_SINGLE_FIELD,
  SKETCH_MODE_FIELD,
  SKETCH_MODIFY_FIELD,
  SKETCH_OFFSET_DISTANCE_FIELD,
  SKETCH_OFFSET_FIELD,
  SKETCH_REGION_MODE_FIELD,
} from './sketch-session'

const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }

const room = [
  { x: 10, y: 10 },
  { x: 110, y: 10 },
  { x: 110, y: 110 },
  { x: 10, y: 110 },
]

function areaMarkup(locked = false): PdfMarkup {
  const markup = createMeasurementMarkup(
    markupHistory().document,
    { kind: 'measure-area', pageId: 'page-1', geometry: { loops: [room] }, author: 'Ann' },
    () => 'a1',
  ) as PdfMarkup
  return { ...markup, locked }
}

/** 1/4″ = 1′-0″ on page 1. */
function calibrate(document: PdfDocument) {
  document.records.calibrations.push({
    id: 'c1',
    pageId: 'page-1',
    region: null,
    ratio: 48,
    source: { kind: 'preset', presetId: 'arch-1-4' },
    format: {
      length: { units: 'imperial' as const, imperialDenominator: 16 },
      areaUnit: 'ft2' as const,
      areaDecimals: 2,
      volumeUnit: 'ft3' as const,
      volumeDecimals: 2,
      angleDecimals: 1,
      slopeFormat: 'rise-12' as const,
    },
  })
}

function harness<S>(document: PdfDocument, tool: PdfHostedTool<S>) {
  let n = 0
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `t${++n}`,
  }
  const pointer = (p: Point2, shift = false) => ({
    stack: pageToStack(context.stack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    snap: FREE,
    ...(shift ? { shift } : {}),
  })
  const run = (events: PdfToolEvent[]) => {
    let state: S = tool.begin(context)
    const steps: PdfToolStep<S>[] = []
    for (const event of events) {
      const step = tool.reduce(state, event, context)
      steps.push(step)
      state = step.state
      if (step.done) break
    }
    return {
      state,
      steps,
      edits: steps.flatMap((s) => s.edits ?? []),
      commits: steps.flatMap((s) => s.commit ?? []),
      done: steps.some((s) => s.done),
      preview: tool.preview(state, context),
    }
  }
  return { context, pointer, run }
}

function setup(markup: PdfMarkup = areaMarkup(), calibrated = false) {
  const document = markupHistory([markup]).document
  if (calibrated) calibrate(document)
  return harness<EditSketchState>(document, createPdfEditSketchTool(markup.id))
}

const mode = (value: string): PdfToolEvent => ({
  type: 'typed',
  input: { field: SKETCH_MODE_FIELD, value },
})
type Loops = { outer: Point2[]; cutouts: Point2[][] }
/** A region's loops as its first loop and the rest (the session keeps the chains' order). */
const loopsOf = (geometry: unknown): Loops => {
  const [outer, ...cutouts] = (geometry as { loops: Point2[][] }).loops
  return { outer, cutouts }
}

describe('Edit sketch on the builder session (PSM-3)', () => {
  it('draws a cutout with Rectangle and finishes with Enter as one edit', () => {
    const { pointer, run } = setup()
    const { edits, done } = run([
      mode('rectangle'),
      { type: 'click', pointer: pointer({ x: 30, y: 30 }) },
      { type: 'click', pointer: pointer({ x: 50, y: 50 }) },
      { type: 'enter' },
    ])
    expect(done).toBe(true)
    expect(edits).toHaveLength(1)
    const geometry = loopsOf(edits[0].geometry)
    expect(geometry.outer).toEqual(room)
    expect(geometry.cutouts).toHaveLength(1)
    expect(geometry.cutouts[0]).toHaveLength(4)
  })

  it('draws a Circle cutout, saved as two arcs', () => {
    const { pointer, run } = setup()
    const { edits } = run([
      mode('circle'),
      { type: 'click', pointer: pointer({ x: 60, y: 60 }) },
      { type: 'click', pointer: pointer({ x: 70, y: 60 }) },
      { type: 'enter' },
    ])
    const cutout = loopsOf(edits[0].geometry).cutouts[0] as { bulge?: number }[]
    expect(cutout).toHaveLength(2)
    expect(cutout.every((v) => Math.abs(Math.abs(v.bulge ?? 0) - 1) < 1e-9)).toBe(true)
  })

  it('drags a vertex in Modify and deletes a selected one', () => {
    const { pointer, run } = setup()
    const { edits } = run([
      { type: 'drag-start', pointer: pointer({ x: 110, y: 110 }) },
      { type: 'drag', pointer: pointer({ x: 130, y: 120 }) },
      { type: 'drag-end', pointer: pointer({ x: 130, y: 120 }) },
      { type: 'click', pointer: pointer({ x: 10, y: 110 }) },
      { type: 'typed', input: { field: 'sketch.command', value: 'delete' } },
      { type: 'enter' },
    ])
    expect(edits[0].geometry).toEqual({ loops: [[room[0], room[1], { x: 130, y: 120 }]] })
  })

  it('gives the Takeoff in 3D tile the markup with a running drag, Finish’s geometry', () => {
    const { pointer, run } = setup()
    const { state } = run([
      { type: 'drag-start', pointer: pointer({ x: 110, y: 110 }) },
      { type: 'drag', pointer: pointer({ x: 130, y: 120 }) },
    ])
    const shown = editSketchShownMarkup(state)
    expect(shown?.id).toBe('a1')
    expect(loopsOf(shown?.geometry).outer).toContainEqual({ x: 130, y: 120 })
    expect(loopsOf(shown?.geometry).outer).not.toContainEqual({ x: 110, y: 110 })
    const untouched = editSketchShownMarkup(run([]).state)
    expect(loopsOf(untouched?.geometry).outer).toEqual(room)
  })

  it('keeps a Linear’s segment justifications across the session (B13)', () => {
    const points = [
      { x: 10, y: 10, justification: 'left' as const },
      { x: 110, y: 10, justification: 'right' as const },
      { x: 110, y: 110 },
    ]
    const linear = () =>
      createMeasurementMarkup(
        markupHistory().document,
        { kind: 'measure-polylength', pageId: 'page-1', geometry: { points }, author: 'Ann' },
        () => 'l1',
      ) as PdfMarkup
    // Finished untouched: nothing to save.
    expect(setup(linear()).run([{ type: 'enter' }]).edits).toEqual([])
    const { pointer, run } = setup(linear())
    const { edits } = run([
      { type: 'drag-start', pointer: pointer({ x: 110, y: 110 }) },
      { type: 'drag', pointer: pointer({ x: 130, y: 120 }) },
      { type: 'drag-end', pointer: pointer({ x: 130, y: 120 }) },
      { type: 'enter' },
    ])
    expect(edits[0].geometry).toEqual({ points: [points[0], points[1], { x: 130, y: 120 }] })
  })

  it('undoes inside the session', () => {
    const { pointer, run } = setup()
    const { edits } = run([
      { type: 'drag-start', pointer: pointer({ x: 110, y: 110 }) },
      { type: 'drag', pointer: pointer({ x: 130, y: 120 }) },
      { type: 'drag-end', pointer: pointer({ x: 130, y: 120 }) },
      { type: 'typed', input: { field: 'sketch.command', value: 'undo' } },
      { type: 'enter' },
    ])
    // Back to the original: nothing to commit.
    expect(edits).toHaveLength(0)
  })

  it('moves a selected line with the session Move tool', () => {
    const { pointer, run } = setup()
    const { edits } = run([
      // The right edge, then Move by a base and a destination point.
      { type: 'click', pointer: pointer({ x: 110, y: 40 }) },
      { type: 'typed', input: { field: SKETCH_MODIFY_FIELD, value: 'move' } },
      { type: 'click', pointer: pointer({ x: 110, y: 40 }) },
      { type: 'click', pointer: pointer({ x: 120, y: 40 }) },
      { type: 'escape' },
      { type: 'enter' },
    ])
    expect(loopsOf(edits[0].geometry).outer).toEqual([
      room[0],
      { x: 120, y: 10 },
      { x: 120, y: 110 },
      room[3],
    ])
  })

  it('drives the geometry from a sketch dimension typed in calibrated units', () => {
    const { pointer, run, context } = setup(areaMarkup(), true)
    const document = context.document
    const placed = run([
      mode('dimension'),
      // The bottom edge twice: its length; then where the dimension line goes.
      { type: 'click', pointer: pointer({ x: 60, y: 10 }) },
      { type: 'click', pointer: pointer({ x: 60, y: 10 }) },
      { type: 'click', pointer: pointer({ x: 60, y: 0 }) },
    ])
    const session = placed.state.sketch!.machine.session!
    expect(session.dimensions).toHaveLength(1)
    // The dimension draws as a length dimension of the page (its calibrated value).
    expect(placed.preview?.drafts.some((d) => d.kind === 'measure-length')).toBe(true)
    // 12′-0″ real at 1/4″ = 1′-0″: 3 inches (76.2 mm) on paper.
    const selectEvents: PdfToolEvent[] = [
      mode('dimension'),
      { type: 'click', pointer: pointer({ x: 60, y: 10 }) },
      { type: 'click', pointer: pointer({ x: 60, y: 10 }) },
      { type: 'click', pointer: pointer({ x: 60, y: 0 }) },
      mode('modify'),
      { type: 'click', pointer: pointer({ x: 60, y: 0 }) },
    ]
    const selected = run(selectEvents)
    // The selected dimension's badge: 100 mm of paper shows as 15′-9″ (4800 mm); 12′ reads as 76.2 mm.
    const badge = selected.preview!.measurements.find(
      (m) => m.field === SKETCH_DIMENSION_VALUE_FIELD,
    )!
    const value = pdfBadgeValue(badge, document, 'page-1')
    expect(value.shown.value).toBeCloseTo(100 * 48, 6)
    expect(value.shown.displayText).toBe('15′-9″')
    const { edits, state } = run([
      ...selectEvents,
      {
        type: 'typed',
        input: {
          field: SKETCH_DIMENSION_VALUE_FIELD,
          value: value.toTool(12 * 304.8),
          commit: true,
        },
      },
      { type: 'enter' },
    ])
    expect(state.error).toBe('')
    const outer = loopsOf(edits[0].geometry).outer
    const bottom = Math.hypot(outer[1].x - outer[0].x, outer[1].y - outer[0].y)
    expect(bottom).toBeCloseTo(76.2, 6)
  })

  it('draws with Draw offset beside the clicked path', () => {
    const { pointer, run } = setup()
    const { edits } = run([
      { type: 'typed', input: { field: SKETCH_OFFSET_FIELD, value: true } },
      { type: 'typed', input: { field: SKETCH_OFFSET_DISTANCE_FIELD, value: 2 } },
      mode('rectangle'),
      { type: 'click', pointer: pointer({ x: 30, y: 30 }) },
      { type: 'click', pointer: pointer({ x: 50, y: 50 }) },
      { type: 'enter' },
    ])
    const cutout = loopsOf(edits[0].geometry).cutouts[0]
    const xs = cutout.map((p) => p.x)
    const width = Math.max(...xs) - Math.min(...xs)
    // 20 mm clicked, offset 2 mm to one side: 16 or 24 mm.
    expect([16, 24].some((w) => Math.abs(width - w) < 1e-6)).toBe(true)
  })

  it('keeps the session on an invalid Finish and ends without an edit on Cancel', () => {
    const { pointer, run } = setup()
    const invalid = run([
      mode('rectangle'),
      { type: 'click', pointer: pointer({ x: 100, y: 30 }) },
      { type: 'click', pointer: pointer({ x: 130, y: 50 }) },
      { type: 'enter' },
    ])
    expect(invalid.done).toBe(false)
    expect(invalid.state.error).toBe(CROSSING_MESSAGE)
    const canceled = run([{ type: 'cancel' }])
    expect(canceled.done).toBe(true)
    expect(canceled.edits).toHaveLength(0)
  })

  it('ends at once with the refusal for a locked measurement', () => {
    const { run } = setup(areaMarkup(true))
    const { done, steps } = run([
      { type: 'move', pointer: { stack: { x: 0, y: 0 }, mmPerPixel: 1 } },
    ])
    expect(done).toBe(true)
    expect(steps[0].error).toBe(SKETCH_LOCKED_MESSAGE)
  })
})

describe('the chain measure tools in the sketch session (Q1; S5, S6)', () => {
  it('draws a new area in the sketch session, saved on close, and stays armed', () => {
    const tool = createPdfChainMeasureTool('measure-area', { memory: null })
    const { pointer, run } = harness(markupHistory().document, tool)
    const { commits, state, done } = run([
      mode('rectangle'),
      { type: 'click', pointer: pointer({ x: 20, y: 20 }) },
      { type: 'click', pointer: pointer({ x: 60, y: 50 }) },
    ])
    expect(done).toBe(false)
    expect(commits).toHaveLength(1)
    expect(commits[0].kind).toBe('measure-area')
    expect(commits[0].pageId).toBe('page-1')
    expect(loopsOf(commits[0].geometry).outer).toHaveLength(4)
    expect(state.sketch?.machine.session?.chains).toHaveLength(0)
  })

  it('a Perimeter and a Linear always start in the session', () => {
    for (const kind of ['measure-area', 'measure-perimeter', 'measure-polylength'] as const) {
      const tool = createPdfChainMeasureTool(kind, { memory: null })
      expect(harness(markupHistory().document, tool).run([]).state.sketch).not.toBeNull()
    }
  })
})

describe('Edit sketch: the builder session in full (PSM-3 gaps)', () => {
  const modifyTool = (value: string): PdfToolEvent => ({
    type: 'typed',
    input: { field: SKETCH_MODIFY_FIELD, value },
  })
  const typed = (field: string, value: number | string | boolean): PdfToolEvent => ({
    type: 'typed',
    input: { field, value },
  })
  /** A 20 mm square cutout at (30, 30), then its four sides selected. */
  const squareCutout = (pointer: (p: Point2, shift?: boolean) => unknown): PdfToolEvent[] =>
    [
      mode('rectangle'),
      { type: 'click', pointer: pointer({ x: 30, y: 30 }) },
      { type: 'click', pointer: pointer({ x: 50, y: 50 }) },
      mode('modify'),
      { type: 'click', pointer: pointer({ x: 40, y: 30 }) },
      { type: 'click', pointer: pointer({ x: 50, y: 40 }, true) },
      { type: 'click', pointer: pointer({ x: 40, y: 50 }, true) },
      { type: 'click', pointer: pointer({ x: 30, y: 40 }, true) },
    ] as PdfToolEvent[]
  const bounds = (points: readonly Point2[]) => ({
    minX: Math.min(...points.map((p) => p.x)),
    maxX: Math.max(...points.map((p) => p.x)),
    minY: Math.min(...points.map((p) => p.y)),
    maxY: Math.max(...points.map((p) => p.y)),
  })

  it('offers Ellipse, Array, Scale and Mirror with a drawn axis in the bar', () => {
    const { run, context } = setup()
    const { state } = run([])
    const fields = pdfSketchStatusFields(state.sketch!, context.document)
    const values = (field: string) =>
      (
        fields.find((f) => 'field' in f && f.field === field) as unknown as {
          options: { value: string }[]
        }
      ).options.map((o) => o.value)
    expect(values(SKETCH_MODE_FIELD)).toContain('ellipse')
    expect(values(SKETCH_MODIFY_FIELD)).toEqual(
      expect.arrayContaining(['array', 'scale', 'mirror', 'mirror-draw']),
    )
  })

  it('draws an Ellipse cutout, saved as chords close to the curve', () => {
    const { pointer, run } = setup()
    const { edits } = run([
      mode('ellipse'),
      { type: 'click', pointer: pointer({ x: 60, y: 60 }) },
      { type: 'click', pointer: pointer({ x: 80, y: 60 }) },
      { type: 'click', pointer: pointer({ x: 60, y: 70 }) },
      { type: 'enter' },
    ])
    const cutout = loopsOf(edits[0].geometry).cutouts[0] as (Point2 & { bulge?: number })[]
    expect(cutout.length).toBeGreaterThan(8)
    expect(cutout.every((v) => v.bulge === undefined)).toBe(true)
    // Every chord point on the ellipse of half axes 20 and 10 about (60, 60).
    for (const v of cutout)
      expect(((v.x - 60) / 20) ** 2 + ((v.y - 60) / 10) ** 2).toBeCloseTo(1, 6)
  })

  it('arrays a selected cutout with a Count of 3', () => {
    const { pointer, run } = setup()
    const { edits } = run([
      ...squareCutout(pointer),
      modifyTool('array'),
      typed(SKETCH_ARRAY_COUNT_FIELD, 3),
      { type: 'click', pointer: pointer({ x: 30, y: 30 }) },
      { type: 'click', pointer: pointer({ x: 30, y: 55 }) },
      { type: 'escape' },
      { type: 'enter' },
    ])
    const cutouts = loopsOf(edits[0].geometry).cutouts
    expect(cutouts).toHaveLength(3)
    expect(cutouts.map((c) => bounds(c).minY).sort((a, b) => a - b)).toEqual([30, 55, 80])
  })

  it('scales a selected cutout about a picked origin', () => {
    const { pointer, run } = setup()
    const { edits } = run([
      ...squareCutout(pointer),
      modifyTool('scale'),
      { type: 'click', pointer: pointer({ x: 30, y: 30 }) },
      { type: 'click', pointer: pointer({ x: 50, y: 30 }) },
      { type: 'click', pointer: pointer({ x: 60, y: 30 }) },
      { type: 'escape' },
      { type: 'enter' },
    ])
    expect(bounds(loopsOf(edits[0].geometry).cutouts[0])).toEqual({
      minX: 30,
      maxX: 60,
      minY: 30,
      maxY: 60,
    })
  })

  it('mirrors a selected cutout about a drawn axis (Copy off)', () => {
    const { pointer, run } = setup()
    const { edits } = run([
      ...squareCutout(pointer),
      modifyTool('mirror-draw'),
      typed(SKETCH_MIRROR_COPY_FIELD, false),
      { type: 'click', pointer: pointer({ x: 60, y: 20 }) },
      { type: 'click', pointer: pointer({ x: 60, y: 90 }) },
      { type: 'escape' },
      { type: 'enter' },
    ])
    const cutouts = loopsOf(edits[0].geometry).cutouts
    expect(cutouts).toHaveLength(1)
    expect(bounds(cutouts[0])).toEqual({ minX: 70, maxX: 90, minY: 30, maxY: 50 })
  })

  it("keys the bar as the builder's: Mirror's axis and Copy, Copy, Array, Offset, Trim's switches", () => {
    const { pointer, run, context } = setup()
    const shown = (events: PdfToolEvent[]) => {
      const fields = pdfSketchStatusFields(run(events).state.sketch!, context.document)
      return { modes: barModes(fields), switches: fieldBarSwitches(fields) }
    }
    const selected = squareCutout(pointer)
    expect(shown([...selected, modifyTool('mirror')]).modes).toEqual([
      'mirror-pick',
      'mirror-draw',
      'mirror-copy',
    ])
    expect(shown([...selected, modifyTool('copy')]).modes).toEqual([
      'copy-last',
      'copy-original',
      'copy-multiple',
    ])
    expect(shown([...selected, modifyTool('array')]).modes).toEqual(['array-spacing', 'array-fit'])
    expect(shown([modifyTool('offset')]).modes).toEqual([
      'offset-graphical',
      'offset-numerical',
      'offset-copy',
    ])
    expect(shown([modifyTool('trim')]).switches).toEqual(['repeat', 'single'])
    expect(shown([modifyTool('trim'), typed(SKETCH_TRIM_SINGLE_FIELD, true)]).switches).toEqual([
      'repeat',
      'single',
      'multi',
    ])
    expect(shown([modifyTool('align')]).switches).toEqual(['repeat'])
    // Mirror started with a picked axis switches to a drawn one (D), as the builder's.
    const { edits } = run([
      ...selected,
      modifyTool('mirror'),
      typed(SKETCH_MIRROR_AXIS_FIELD, 'draw'),
      typed(SKETCH_MIRROR_COPY_FIELD, false),
      { type: 'click', pointer: pointer({ x: 60, y: 20 }) },
      { type: 'click', pointer: pointer({ x: 60, y: 90 }) },
      { type: 'escape' },
      { type: 'enter' },
    ])
    expect(bounds(loopsOf(edits[0].geometry).cutouts[0])).toEqual({
      minX: 70,
      maxX: 90,
      minY: 30,
      maxY: 50,
    })
  })

  it('draws angular and arc-length sketch dimensions as page measurements and picks them', () => {
    const { pointer, run } = setup()
    const angular = run([
      mode('dimension'),
      typed(SKETCH_DIMENSION_KIND_FIELD, 'angular'),
      { type: 'click', pointer: pointer({ x: 60, y: 10 }) },
      { type: 'click', pointer: pointer({ x: 110, y: 60 }) },
      { type: 'click', pointer: pointer({ x: 95, y: 25 }) },
      mode('modify'),
    ])
    const session = angular.state.sketch!.machine.session!
    expect(session.dimensions.map((d) => d.kind)).toEqual(['angular'])
    expect(angular.preview?.drafts.some((d) => d.kind === 'measure-angle')).toBe(true)
    // A click on its arc selects it; its badge is the angle.
    const radius = Math.abs(session.dimensions[0].placementMm)
    const onArc = { x: 110 - radius * Math.SQRT1_2, y: 10 + radius * Math.SQRT1_2 }
    const picked = run([
      mode('dimension'),
      typed(SKETCH_DIMENSION_KIND_FIELD, 'angular'),
      { type: 'click', pointer: pointer({ x: 60, y: 10 }) },
      { type: 'click', pointer: pointer({ x: 110, y: 60 }) },
      { type: 'click', pointer: pointer({ x: 95, y: 25 }) },
      mode('modify'),
      { type: 'click', pointer: pointer(onArc) },
    ])
    const pickedSession = picked.state.sketch!.machine.session!
    expect(picked.state.sketch!.machine.grip.dimensionId).toBe(pickedSession.dimensions[0].id)
    expect(picked.preview?.measurements.map((m) => m.label)).toContain('Angle')

    const arc = run([
      mode('circle'),
      { type: 'click', pointer: pointer({ x: 60, y: 60 }) },
      { type: 'click', pointer: pointer({ x: 70, y: 60 }) },
      mode('dimension'),
      typed(SKETCH_DIMENSION_KIND_FIELD, 'arc-length'),
      { type: 'click', pointer: pointer({ x: 60, y: 70 }) },
      { type: 'click', pointer: pointer({ x: 60, y: 75 }) },
      mode('modify'),
    ])
    expect(arc.state.sketch!.machine.session!.dimensions.map((d) => d.kind)).toEqual(['arc-length'])
    expect(arc.preview?.drafts.some((d) => d.kind === 'measure-arc-length')).toBe(true)
  })

  it('flips the Draw offset side with Space, and turns a selection a quarter turn', () => {
    const { pointer, run } = setup()
    const draw = (flip: boolean) =>
      run([
        typed(SKETCH_OFFSET_FIELD, true),
        typed(SKETCH_OFFSET_DISTANCE_FIELD, 2),
        mode('rectangle'),
        { type: 'click', pointer: pointer({ x: 30, y: 30 }) },
        ...(flip ? [typed(PDF_SPACE_FIELD, true)] : []),
        { type: 'click', pointer: pointer({ x: 50, y: 50 }) },
        { type: 'enter' },
      ])
    const width = (result: ReturnType<typeof draw>) => {
      const b = bounds(loopsOf(result.edits[0].geometry).cutouts[0])
      return b.maxX - b.minX
    }
    expect(width(draw(true)) + width(draw(false))).toBeCloseTo(40, 6)
    expect(width(draw(true))).not.toBeCloseTo(width(draw(false)), 3)

    // The bottom edge selected: Space turns it about its middle (60, 10) into a vertical line.
    const turned = run([
      { type: 'click', pointer: pointer({ x: 60, y: 10 }) },
      typed(PDF_SPACE_FIELD, true),
    ])
    const chain = turned.state.sketch!.machine.session!.chains[0]
    expect(chain.vertices[0].x).toBeCloseTo(60, 6)
    expect(chain.vertices[1].x).toBeCloseTo(60, 6)
  })
})

describe('calibrated badges and typed lengths in the sketch session (A1)', () => {
  const typed = (field: string, value: number | string | boolean): PdfToolEvent => ({
    type: 'typed',
    input: { field, value },
  })
  const bounds = (points: readonly Point2[]) => ({
    minX: Math.min(...points.map((p) => p.x)),
    maxX: Math.max(...points.map((p) => p.x)),
  })
  const field = (fields: ReturnType<typeof pdfSketchStatusFields>, name: string) =>
    fields.find((f) => 'field' in f && f.field === name) as unknown as {
      valueMm: number
      units: string
      preferences?: { displayUnits: string; imperialDenominator?: number }
    }
  /** 1/4″ = 1′-0″ left of x = 100 and 1/8″ = 1′-0″ right of it, no page scale. */
  function twoRegions(document: PdfDocument) {
    calibrate(document)
    const quarter = document.records.calibrations.pop()!
    const outline = (x0: number, x1: number) => [
      { x: x0, y: 0 },
      { x: x1, y: 0 },
      { x: x1, y: 297 },
      { x: x0, y: 297 },
    ]
    document.records.calibrations.push(
      { ...quarter, id: 'left', region: { name: 'Plan', outline: outline(0, 100) } },
      {
        ...quarter,
        id: 'right',
        ratio: 96,
        region: { name: 'Detail', outline: outline(100, 210) },
      },
    )
  }

  it('shows each drawn segment at the scale under its midpoint and reads typed lengths back', () => {
    const document = markupHistory([areaMarkup()]).document
    twoRegions(document)
    const { pointer, run } = harness<EditSketchState>(document, createPdfEditSketchTool('a1'))
    const lengthBadge = (result: ReturnType<typeof run>) =>
      result.preview!.measurements.find((m) => m.kind === 'length' && m.field.endsWith('length'))!
    // The segment from x 30 to x 55.4 lies left (1/4″): 25.4 mm of paper is 4′-0″.
    const left = run([
      mode('chain'),
      { type: 'click', pointer: pointer({ x: 30, y: 30 }) },
      { type: 'move', pointer: pointer({ x: 55.4, y: 30 }) },
    ])
    const leftBadge = lengthBadge(left)
    expect(leftBadge.value).toBeCloseTo(25.4, 6)
    expect(pdfBadgeValue(leftBadge, document, 'page-1').shown.displayText).toBe('4′-0″')
    // From x 130 to x 155.4, right (1/8″): 8′-0″.
    const right = run([
      mode('chain'),
      { type: 'click', pointer: pointer({ x: 130, y: 30 }) },
      { type: 'move', pointer: pointer({ x: 155.4, y: 30 }) },
    ])
    const rightValue = pdfBadgeValue(lengthBadge(right), document, 'page-1')
    expect(rightValue.shown.displayText).toBe('8′-0″')
    // 16′-0″ typed there is 50.8 mm of paper: the chain's second point lands at x 180.8.
    const typedRun = run([
      mode('chain'),
      { type: 'click', pointer: pointer({ x: 130, y: 30 }) },
      { type: 'move', pointer: pointer({ x: 155.4, y: 30 }) },
      {
        type: 'typed',
        input: { field: lengthBadge(right).field, value: rightValue.toTool(16 * 304.8) },
      },
      { type: 'move', pointer: pointer({ x: 155.4, y: 30 }) },
    ])
    expect(lengthBadge(typedRun).value).toBeCloseTo(50.8, 6)
  })

  it('shows and reads the Draw offset distance in the scale where the session works', () => {
    const { context, pointer, run } = setup(areaMarkup(), true)
    // 1′-0″ real at 1/4″ = 1′-0″: 6.35 mm of paper.
    const held = run([
      typed(SKETCH_OFFSET_FIELD, true),
      typed(SKETCH_OFFSET_DISTANCE_FIELD, 304.8),
      { type: 'move', pointer: pointer({ x: 30, y: 30 }) },
    ])
    const distance = field(
      pdfSketchStatusFields(held.state.sketch!, context.document),
      SKETCH_OFFSET_DISTANCE_FIELD,
    )
    expect(distance.valueMm).toBeCloseTo(304.8, 6)
    expect(distance.units).toBe('imperial')
    expect(distance.preferences?.displayUnits).toBe('imperial')
    const { edits } = run([
      typed(SKETCH_OFFSET_FIELD, true),
      typed(SKETCH_OFFSET_DISTANCE_FIELD, 304.8),
      mode('rectangle'),
      { type: 'click', pointer: pointer({ x: 30, y: 30 }) },
      { type: 'click', pointer: pointer({ x: 50, y: 50 }) },
      { type: 'enter' },
    ])
    const b = bounds(loopsOf(edits[0].geometry).cutouts[0])
    expect([20 - 12.7, 20 + 12.7].some((w) => Math.abs(b.maxX - b.minX - w) < 1e-6)).toBe(true)
  })

  it('takes a negative Draw offset distance as the other side (SOF-1)', () => {
    const { context, pointer, run } = setup()
    const draw = (distance: number) =>
      run([
        typed(SKETCH_OFFSET_FIELD, true),
        typed(SKETCH_OFFSET_DISTANCE_FIELD, distance),
        mode('rectangle'),
        { type: 'click', pointer: pointer({ x: 30, y: 30 }) },
        { type: 'click', pointer: pointer({ x: 50, y: 50 }) },
        { type: 'enter' },
      ])
    const width = (result: ReturnType<typeof draw>) => {
      const b = bounds(loopsOf(result.edits[0].geometry).cutouts[0])
      return b.maxX - b.minX
    }
    const held = run([typed(SKETCH_OFFSET_DISTANCE_FIELD, -2)])
    expect(
      field(
        pdfSketchStatusFields(held.state.sketch!, context.document),
        SKETCH_OFFSET_DISTANCE_FIELD,
      ).valueMm,
    ).toBeCloseTo(-2, 6)
    // 20 mm clicked: 2 mm to one side (16 or 24 mm wide) and 2 mm to the other.
    expect(Math.abs(width(draw(-2)) - width(draw(2)))).toBeCloseTo(8, 6)
    expect(width(draw(-2)) + width(draw(2))).toBeCloseTo(40, 6)
  })

  it('gives Draw offset on the Ellipse its reason, on the switch and on the Distance', () => {
    const { context, run } = setup()
    const reasons = (value: string) =>
      pdfSketchStatusFields(
        run([typed(SKETCH_OFFSET_FIELD, true), mode(value)]).state.sketch!,
        context.document,
      ).flatMap((f) =>
        'field' in f &&
        (f.field === SKETCH_OFFSET_FIELD || f.field === SKETCH_OFFSET_DISTANCE_FIELD)
          ? [(f as { disabledReason?: string }).disabledReason]
          : [],
      )
    expect(reasons('ellipse')).toEqual([OFFSET_ELLIPSE_REASON, OFFSET_ELLIPSE_REASON])
    expect(reasons('chain')).toEqual([undefined, undefined])
  })

  it('shows paper lengths in the paper units on an uncalibrated page', () => {
    const { context, run } = setup()
    const fields = pdfSketchStatusFields(run([]).state.sketch!, context.document, 'in')
    const distance = field(fields, SKETCH_OFFSET_DISTANCE_FIELD)
    expect(distance.preferences).toMatchObject({
      displayUnits: 'imperial',
      imperialDenominator: 64,
    })
  })
})

describe('the session bar with the ribbon (pdf-sketch-ribbon.md, ES2, ES3, ES7)', () => {
  it('lists every field by default, the Modify buttons too', () => {
    const { context, run } = setup()
    const fields = pdfSketchStatusFields(run([]).state.sketch!, context.document)
    expect(fields.some((f) => 'field' in f && f.field === SKETCH_MODIFY_FIELD)).toBe(true)
  })

  it('keeps the Draw tools with their letter chips', () => {
    const { context, run } = setup()
    const fields = pdfSketchStatusFields(run([]).state.sketch!, context.document)
    const draw = fields.find((f) => 'field' in f && f.field === SKETCH_MODE_FIELD) as unknown as {
      options: { value: string; barKey?: string }[]
    }
    expect(draw.options.find((o) => o.value === 'chain')?.barKey).toBeTruthy()
  })

  it('names the switch Draw offset, found by off and draw offset, below the Offset tool', () => {
    const { context, run } = setup()
    const fields = pdfSketchStatusFields(run([]).state.sketch!, context.document)
    const draw = fields.find((f) => 'field' in f && f.field === SKETCH_OFFSET_FIELD) as unknown as {
      label: string
      aliases: string[]
    }
    expect(draw.label).toBe('Draw offset')
    expect(draw.aliases).toEqual(expect.arrayContaining(['off', 'draw offset']))
    const named = { label: draw.label, aliases: draw.aliases }
    expect(rankCommand('off', named)).toBeGreaterThan(0)
    expect(rankCommand('draw offset', named)).toBeGreaterThan(0)
    expect(rankCommand('offset', { label: 'Offset' })).toBeGreaterThan(rankCommand('offset', named))
  })
})

describe('Escape in Edit sketch (SOF14, owner, November 5: accepting, amending October 23)', () => {
  const ESCAPE: PdfToolEvent = { type: 'escape' }
  const dragCorner = (pointer: ReturnType<typeof setup>['pointer']): PdfToolEvent[] => [
    { type: 'drag-start', pointer: pointer(room[0]) },
    { type: 'drag', pointer: pointer({ x: 0, y: 0 }) },
    { type: 'drag-end', pointer: pointer({ x: 0, y: 0 }) },
  ]
  const command = (value: string): PdfToolEvent => ({
    type: 'typed',
    input: { field: 'sketch.command', value },
  })
  const toSlab: PdfToolEvent = {
    type: 'typed',
    input: { field: MEASURE_TYPE_FIELD, value: 'slab' },
  }
  /** An area with a second condition to change to. */
  function withSlab(): PdfDocument {
    const document = structuredClone(markupHistory([areaMarkup()]).document)
    const base = document.records.measurementTypes.find((t) => t.kind === 'measure-area')!
    document.records.measurementTypes.push({
      ...structuredClone(base),
      id: 'slab',
      name: 'Slab',
      subject: 'Slab',
    })
    return document
  }

  it('a grip edit: the first Escape clears the selection, the next saves as Finish does', () => {
    const { pointer, run } = setup()
    const edited = dragCorner(pointer)
    expect(run([...edited, ESCAPE]).done).toBe(false)
    const accepted = run([...edited, ESCAPE, ESCAPE])
    expect(accepted.done).toBe(true)
    expect(accepted.edits).toHaveLength(1)
    expect(accepted.edits).toEqual(run([...edited, { type: 'enter' }]).edits)
  })

  it('no change: closes and leaves the markup untouched', () => {
    const { run } = setup()
    const closed = run([ESCAPE])
    expect(closed.done).toBe(true)
    expect(closed.edits).toEqual([])
    expect(closed.steps[0].mutation).toBeUndefined()
  })

  it('every step undone: closes on the original; one redone: saves', () => {
    const { pointer, run } = setup()
    const edited = dragCorner(pointer)
    const undone = run([...edited, ESCAPE, command('undo'), ESCAPE])
    expect(undone.done).toBe(true)
    expect(undone.edits).toEqual([])
    const redone = run([...edited, ESCAPE, command('undo'), command('redo'), ESCAPE])
    expect(redone.done).toBe(true)
    expect(redone.edits).toHaveLength(1)
  })

  it('an outline left open: stays with the reason, discards nothing; Cancel still cancels', () => {
    const polygon = testMarkup('polygon', { points: room.map((p) => ({ ...p })) }, 'pg')
    const { pointer, run } = setup(polygon)
    const opened: PdfToolEvent[] = [
      { type: 'click', pointer: pointer({ x: 60, y: 110 }) },
      command('delete'),
    ]
    const refused = run([...opened, ESCAPE])
    expect(refused.done).toBe(false)
    expect(refused.steps.at(-1)?.error).toBe(SHAPE_OPEN_MESSAGE)
    expect(refused.state.error).toBe(SHAPE_OPEN_MESSAGE)
    expect(refused.edits).toEqual([])
    expect(refused.state.sketch!.machine.session!.chains[0].vertices).toHaveLength(4)
    expect(run([...opened, ESCAPE, ESCAPE]).done).toBe(false)
    const cancelled = run([...opened, ESCAPE, { type: 'cancel' }])
    expect(cancelled.done).toBe(true)
    expect(cancelled.edits).toEqual([])
  })

  it('a tool armed in a sketch left empty steps back first, then stays with the reason', () => {
    const polygon = testMarkup('polygon', { points: room.map((p) => ({ ...p })) }, 'pg')
    const { pointer, run } = setup(polygon)
    const emptied = [
      { type: 'typed', input: { field: 'sketch.command', value: 'select-all' } },
      { type: 'drag-start', pointer: pointer({ x: 0, y: 0 }) },
      { type: 'drag', pointer: pointer({ x: 200, y: 200 }) },
      { type: 'drag-end', pointer: pointer({ x: 200, y: 200 }) },
      command('delete'),
      mode('chain'),
    ] as PdfToolEvent[]
    const armed = run(emptied)
    expect(armed.state.sketch!.machine.session!.chains).toEqual([])
    expect(armed.state.sketch!.machine.toolState).not.toBeNull()
    const stepped = run([...emptied, ESCAPE])
    expect(stepped.done).toBe(false)
    expect(stepped.state.sketch!.machine.toolState).toBeNull()
    const stays = run([...emptied, ESCAPE, ESCAPE])
    expect(stays.done).toBe(false)
    expect(stays.steps.at(-1)?.error).toBeTruthy()
  })

  it('a value of the bar alone is a change, written as Finish writes it', () => {
    const { run } = harness<EditSketchState>(withSlab(), createPdfEditSketchTool('a1'))
    const accepted = run([toSlab, ESCAPE])
    expect(accepted.done).toBe(true)
    expect(accepted.steps.at(-1)?.mutation).toBeTypeOf('function')
  })

  it('one undo step in the document: the geometry and the bar in one step, undone together', () => {
    const history = new PdfHistory(withSlab())
    const before = structuredClone(history.document.records.markups[0])
    const { pointer, run } = harness<EditSketchState>(
      history.document,
      createPdfEditSketchTool('a1'),
    )
    const accepted = run([toSlab, ...dragCorner(pointer), ESCAPE, ESCAPE])
    expect(accepted.done).toBe(true)
    expect(accepted.steps.filter((step) => step.mutation || step.edits?.length)).toHaveLength(1)
    expect(runPdfCommand(history, accepted.steps.at(-1)!.mutation!).status).toBe('committed')
    const saved = history.document.records.markups[0] as PdfMarkup & { typeId: string }
    expect(saved.typeId).toBe('slab')
    expect(saved.geometry).not.toEqual(before.geometry)
    history.undo()
    expect(history.document.records.markups[0]).toEqual(before)
  })

  it('Cancel names no key on the bar, since Escape may save; Finish keeps Enter', () => {
    const { context, run } = setup()
    const row = editSketchStatusRow(run([]).state, context.document)
    expect(row.cancel?.shortcut).toBeNull()
    expect(row.accept?.shortcut).toBeUndefined()
  })

  it('a new Area keeps its Escape: with nothing to step back it cancels, saving nothing', () => {
    const { pointer, run } = harness(
      markupHistory().document,
      createPdfChainMeasureTool('measure-area'),
    )
    const cancelled = run([
      { type: 'click', pointer: pointer({ x: 10, y: 10 }) },
      { type: 'click', pointer: pointer({ x: 110, y: 10 }) },
      ESCAPE,
      ESCAPE,
      ESCAPE,
      ESCAPE,
    ])
    expect(cancelled.done).toBe(true)
    expect(cancelled.commits).toEqual([])
    expect(cancelled.edits).toEqual([])
  })
})

describe('Edit sketch on polylines, polygons and clouds (pdf-edit-nodes.md, NOD-1)', () => {
  const square = room.map((p) => ({ ...p }))
  const polygon = () => testMarkup('polygon', { points: square }, 'pg')
  const polyline = () =>
    testMarkup(
      'polyline',
      {
        points: [
          { x: 10, y: 10 },
          { x: 60, y: 10 },
          { x: 60, y: 60 },
        ],
      },
      'pl',
    )
  const cloud = () => testMarkup('cloud', { points: square, arcLengthMm: 7 }, 'cl')

  it('inserts a vertex on a polygon from the menu, moves it and saves its points', () => {
    const { pointer, run } = setup(polygon())
    const { edits, done } = run([
      {
        type: 'typed',
        input: {
          field: SKETCH_NODE_FIELD,
          value: pdfSketchNodeValue('add-node', { x: 60, y: 10 }, 0.1),
        },
      },
      { type: 'drag-start', pointer: pointer({ x: 60, y: 10 }) },
      { type: 'drag', pointer: pointer({ x: 60, y: 0 }) },
      { type: 'drag-end', pointer: pointer({ x: 60, y: 0 }) },
      { type: 'enter' },
    ])
    expect(done).toBe(true)
    expect(edits).toEqual([
      {
        id: 'pg',
        geometry: { points: [square[0], { x: 60, y: 0 }, square[1], square[2], square[3]] },
      },
    ])
  })

  it('extends a polyline from either end with Line, and closes it end to end (owner, October 23)', () => {
    const { pointer, run } = setup(polyline())
    const { edits, done } = run([
      mode('chain'),
      { type: 'click', pointer: pointer({ x: 60, y: 60 }) },
      { type: 'click', pointer: pointer({ x: 100, y: 60 }) },
      { type: 'escape' },
      mode('chain'),
      { type: 'click', pointer: pointer({ x: 10, y: 10 }) },
      { type: 'click', pointer: pointer({ x: 10, y: 60 }) },
      { type: 'escape' },
      { type: 'enter' },
    ])
    expect(done).toBe(true)
    expect(edits).toEqual([
      {
        id: 'pl',
        geometry: {
          points: [
            { x: 10, y: 60 },
            { x: 10, y: 10 },
            { x: 60, y: 10 },
            { x: 60, y: 60 },
            { x: 100, y: 60 },
          ],
        },
      },
    ])
  })

  it('deletes a node of a polyline', () => {
    const { pointer, run } = setup(polyline())
    const { edits } = run([
      { type: 'click', pointer: pointer({ x: 60, y: 10 }) },
      { type: 'typed', input: { field: 'sketch.command', value: 'delete' } },
      { type: 'enter' },
    ])
    expect(edits[0].geometry).toEqual({
      points: [
        { x: 10, y: 10 },
        { x: 60, y: 60 },
      ],
    })
  })

  it('keeps a cloud’s scallop and saves a drawn arc as straight chords (Q2)', () => {
    const { pointer, run } = setup(cloud())
    const { edits } = run([
      // Delete the top edge (Q4: the outline opens), then close it again with an arc.
      { type: 'click', pointer: pointer({ x: 60, y: 110 }) },
      { type: 'typed', input: { field: 'sketch.command', value: 'delete' } },
      mode('arc'),
      { type: 'click', pointer: pointer({ x: 110, y: 110 }) },
      { type: 'click', pointer: pointer({ x: 10, y: 110 }) },
      { type: 'click', pointer: pointer({ x: 60, y: 140 }) },
      { type: 'enter' },
    ])
    expect(edits).toHaveLength(1)
    const geometry = edits[0].geometry as {
      points: { x: number; y: number; bulge?: number }[]
      arcLengthMm: number
    }
    expect(geometry.arcLengthMm).toBe(7)
    expect(geometry.points.length).toBeGreaterThan(6)
    expect(geometry.points.every((p) => p.bulge === undefined)).toBe(true)
    expect(Math.max(...geometry.points.map((p) => p.y))).toBeGreaterThan(130)
  })

  it('refuses Finish while a polygon’s outline is open (Q4)', () => {
    const { pointer, run } = setup(polygon())
    const { done, state } = run([
      { type: 'click', pointer: pointer({ x: 60, y: 110 }) },
      { type: 'typed', input: { field: 'sketch.command', value: 'delete' } },
      { type: 'enter' },
    ])
    expect(done).toBe(false)
    expect(state.error).toBe(SHAPE_OPEN_MESSAGE)
  })

  it('refuses a rectangle: Convert to polygon first (Q3)', () => {
    const { run } = setup(testRectangle('r'))
    const { done, steps } = run([
      { type: 'move', pointer: { stack: { x: 0, y: 0 }, mmPerPixel: 1 } },
    ])
    expect(done).toBe(true)
    expect(steps[0].error).toBe(SKETCH_BOX_MESSAGE)
  })
})

describe('Edit sketch on a polygon link (`ED` on links, owner October 28)', () => {
  const square = room.map((p) => ({ ...p }))
  const action = { kind: 'url' as const, url: 'https://example.com' }
  const look = { appearance: 'hidden' as const, hover: 'outline' as const }
  const link = (hotspot: object) =>
    testMarkup('link', { ...hotspot, action, ...look } as never, 'ln')

  it('edits the hotspot as a polygon and keeps the link’s action', () => {
    const { pointer, run } = setup(link({ shape: 'polygon', points: square }))
    const { edits, done } = run([
      {
        type: 'typed',
        input: {
          field: SKETCH_NODE_FIELD,
          value: pdfSketchNodeValue('add-node', { x: 60, y: 10 }, 0.1),
        },
      },
      { type: 'drag-start', pointer: pointer({ x: 60, y: 10 }) },
      { type: 'drag', pointer: pointer({ x: 60, y: 0 }) },
      { type: 'drag-end', pointer: pointer({ x: 60, y: 0 }) },
      { type: 'enter' },
    ])
    expect(done).toBe(true)
    expect(edits).toEqual([
      {
        id: 'ln',
        geometry: {
          shape: 'polygon',
          points: [square[0], { x: 60, y: 0 }, square[1], square[2], square[3]],
          action,
          ...look,
        },
      },
    ])
  })

  it('refuses a rectangle link: its Shape turns it into a polygon first', () => {
    const { run } = setup(
      link({
        shape: 'rectangle',
        box: { center: { x: 35, y: 35 }, widthMm: 50, heightMm: 50, rotationDeg: 0 },
      }),
    )
    const { done, steps } = run([
      { type: 'move', pointer: { stack: { x: 0, y: 0 }, mmPerPixel: 1 } },
    ])
    expect(done).toBe(true)
    expect(steps[0].error).toBe(SKETCH_LINK_BOX_MESSAGE)
  })
})

describe('nodes inside Edit sketch (pdf-edit-nodes.md, NOD-4)', () => {
  const square = room.map((p) => ({ ...p }))
  const polygon = () => testMarkup('polygon', { points: square }, 'pg')
  const node = (command: string, p: Point2): PdfToolEvent => ({
    type: 'typed',
    input: { field: SKETCH_NODE_FIELD, value: pdfSketchNodeValue(command as never, p, 0.1) },
  })

  it('takes ⌘/Ctrl clicks in Modify: on a line adds a node, on a point removes it', () => {
    const { pointer, run, context } = setup(polygon())
    const tool = createPdfEditSketchTool('pg')
    expect(tool.modClick?.(tool.begin(context))).toBe(true)
    const mod = (p: Point2): PdfToolEvent => ({
      type: 'click',
      pointer: { ...pointer(p), mod: true },
    })
    const { edits } = run([mod({ x: 40, y: 10 }), mod({ x: 110, y: 110 }), { type: 'enter' }])
    expect(edits[0].geometry).toEqual({
      points: [square[0], { x: 40, y: 10 }, square[1], square[3]],
    })
  })

  it('runs the menu’s entries as session steps, each undone on its own', () => {
    const { run } = setup(polygon())
    const { edits } = run([
      node('make-arc', { x: 60, y: 10 }),
      node('add-node', { x: 110, y: 60 }),
      { type: 'typed', input: { field: 'sketch.command', value: 'undo' } },
      { type: 'enter' },
    ])
    const points = (edits[0].geometry as { points: { bulge?: number }[] }).points
    expect(points).toHaveLength(4)
    expect(points[0].bulge).toBeGreaterThan(0)
  })

  it('offers Delete node on a point and the line entries on a line (no arcs on a cloud)', () => {
    const { context } = setup(polygon())
    const state = createPdfEditSketchTool('pg').begin(context).sketch!
    expect(pdfSketchNodeEntries(state, { x: 10, y: 10 }, 0.1)).toEqual(['delete-node'])
    expect(pdfSketchNodeEntries(state, { x: 60, y: 10 }, 0.1)).toEqual([
      'add-node',
      'make-arc',
      'delete-edge',
    ])
    expect(pdfSketchNodeEntries(state, { x: 60, y: 60 }, 0.1)).toEqual([])
    const cloudSetup = setup(testMarkup('cloud', { points: square, arcLengthMm: 5 }, 'cl'))
    const cloud = createPdfEditSketchTool('cl').begin(cloudSetup.context).sketch!
    expect(pdfSketchNodeEntries(cloud, { x: 60, y: 10 }, 0.1)).toEqual(['add-node', 'delete-edge'])
  })

  it('opens the outline with Delete edge and refuses a node below the minimum', () => {
    const { run } = setup(testMarkup('polygon', { points: square.slice(0, 3) }, 'pg'))
    const removed = run([node('delete-node', { x: 10, y: 10 })])
    expect(removed.state.error).toBe(NODE_LOOP_MINIMUM_MESSAGE)
    const opened = run([node('delete-edge', { x: 60, y: 10 }), { type: 'enter' }])
    expect(opened.done).toBe(false)
    expect(opened.state.error).toBe(SHAPE_OPEN_MESSAGE)
  })
})

describe('Edit sketch’s item values (pdf-sketch-look-and-line-drag.md, S8 and S9)', () => {
  const nic = (): PdfToolEvent => ({
    type: 'typed',
    input: { field: MEASURE_FIELDS_FIELD, value: fieldChipValue('scope', 'set', 'NIC') },
  })
  const typed = (field: string, value: string): PdfToolEvent => ({
    type: 'typed',
    input: { field, value },
  })
  /** An area of the Default condition, a Slab condition and a category set. */
  function areaDocument(): PdfDocument {
    const document = structuredClone(markupHistory([areaMarkup()]).document)
    const base = document.records.measurementTypes.find((t) => t.kind === 'measure-area')!
    document.records.measurementTypes.push({
      ...structuredClone(base),
      id: 'slab',
      name: 'Slab',
      subject: 'Slab',
    })
    document.records.fields = [
      {
        id: 'scope',
        name: 'Scope',
        kind: 'choice',
        order: 0,
        choices: [{ id: 'nic', name: 'NIC' }],
      },
    ]
    return document
  }
  const fieldIds = (state: EditSketchState, document: PdfDocument) =>
    (editSketchStatusRow(state, document).row?.fields ?? []).map((field) =>
      'field' in field ? field.field : field.kind,
    )

  it('puts Condition and Categories first, from the item', () => {
    const document = areaDocument()
    const { run } = harness(document, createPdfEditSketchTool('a1'))
    const { state } = run([])
    expect(fieldIds(state, document).slice(0, 4)).toEqual([
      MEASURE_TYPE_FIELD,
      MEASURE_FIELDS_FIELD,
      LINEAR_DETECT_FIELD,
      SKETCH_MODE_FIELD,
    ])
    const [condition] = editSketchStatusRow(state, document).row!.fields
    expect(condition).toMatchObject({ label: 'Condition', value: 'default-measure-area' })
  })

  it('writes a Condition and Categories change with the geometry on Finish, one undo step', () => {
    const document = areaDocument()
    const history = new PdfHistory(document)
    const { pointer, run } = harness(history.document, createPdfEditSketchTool('a1'))
    const { steps, edits, state } = run([
      typed(MEASURE_TYPE_FIELD, 'slab'),
      nic(),
      mode('rectangle'),
      { type: 'click', pointer: pointer({ x: 30, y: 30 }) },
      { type: 'click', pointer: pointer({ x: 50, y: 50 }) },
      { type: 'typed', input: { field: PDF_FINISH_FIELD, value: true } },
    ])
    // Edit sketch never saves on close: the cutout waited for Finish.
    expect(steps[4].done).toBeUndefined()
    expect(state.values).toMatchObject({ typeId: 'slab', fields: { scope: 'NIC' } })
    const last = steps.at(-1)!
    expect(last.done).toBe(true)
    expect(edits).toEqual([])
    expect(runPdfCommand(history, last.mutation!).status).toBe('committed')
    const edited = history.document.records.markups[0] as PdfMarkup & {
      typeId: string
      fields?: Record<string, string>
      geometry: { loops: unknown[] }
    }
    expect(edited.typeId).toBe('slab')
    expect(edited.subject).toBe('Slab')
    expect(edited.fields).toEqual({ scope: 'NIC' })
    expect(edited.geometry.loops).toHaveLength(2)
    history.undo()
    const undone = history.document.records.markups[0] as typeof edited
    expect(undone.typeId).toBe('default-measure-area')
    expect(undone.fields).toBeUndefined()
    expect(undone.geometry.loops).toHaveLength(1)
  })

  it('drops the values on Cancel; geometry alone stays a plain edit', () => {
    const document = areaDocument()
    const { pointer, run } = harness(document, createPdfEditSketchTool('a1'))
    const cancelled = run([typed(MEASURE_TYPE_FIELD, 'slab'), nic(), { type: 'cancel' }])
    expect(cancelled.done).toBe(true)
    expect(cancelled.steps.some((step) => step.mutation || step.edits)).toBe(false)
    // An unknown condition is not taken.
    expect(run([typed(MEASURE_TYPE_FIELD, 'nope')]).state.values).toMatchObject({
      typeId: 'default-measure-area',
    })
    const geometry = run([
      mode('rectangle'),
      { type: 'click', pointer: pointer({ x: 30, y: 30 }) },
      { type: 'click', pointer: pointer({ x: 50, y: 50 }) },
      { type: 'typed', input: { field: PDF_FINISH_FIELD, value: true } },
    ])
    expect(geometry.edits).toHaveLength(1)
    expect(geometry.steps.at(-1)?.mutation).toBeUndefined()
  })

  it('a zone: its Category first, a move to another set and value written on Finish', () => {
    const document = structuredClone(markupHistory().document)
    document.records.markups = [testZone({ id: 'z1', setId: 's', name: 'Bay 1', outline: room })]
    document.records.fields = [
      { id: 's', name: 'Zones', kind: 'choice', order: 0, choices: [{ id: 'b1', name: 'Bay 1' }] },
      { id: 't', name: 'Floors', kind: 'choice', order: 1 },
    ]
    const history = new PdfHistory(document)
    const { run } = harness(history.document, createPdfEditSketchTool('z1'))
    const begun = run([]).state
    expect(fieldIds(begun, document).slice(0, 3)).toEqual([
      ZONE_VALUE_FIELD,
      LINEAR_DETECT_FIELD,
      SKETCH_MODE_FIELD,
    ])
    expect(fieldIds(begun, document)).not.toContain(MEASURE_TYPE_FIELD)
    const { steps } = run([
      // A set that is gone is ignored; one pick gives the set and the value.
      typed(ZONE_VALUE_FIELD, categoryChipValue('gone', 'X')),
      typed(ZONE_VALUE_FIELD, categoryChipValue('t', 'Bay 7')),
      { type: 'typed', input: { field: PDF_FINISH_FIELD, value: true } },
    ])
    const last = steps.at(-1)!
    expect(last.edits).toBeUndefined()
    expect(runPdfCommand(history, last.mutation!).status).toBe('committed')
    expect(history.document.records.markups[0]).toMatchObject({
      zoneFields: { s: 'Bay 1', t: 'Bay 7' },
    })
    history.undo()
    expect(history.document.records.markups[0]).toMatchObject({ zoneFields: { s: 'Bay 1' } })
  })
})

/**
 * Detect in Edit sketch. The shared layer's rules are in `tools/detect/detect.test.ts` and
 * `tools/measure/chain/linear-detect.test.ts`.
 */
describe('Detect in Edit sketch (DF32 to DF37)', () => {
  const RING: [number, number][] = [
    [50, 50],
    [60, 50],
    [60, 60],
    [50, 60],
  ]
  const [NW, NE, SE, SW] = RING.map(([x, y]) => ({ x, y }))
  const column = followOf(
    new DrawnPage().line(RING, { widthMm: 0.5 }, true).fill([RING]).linework(),
  )
  const follow = () => column
  const midEast = { x: 60, y: 55 }
  const midSouth = { x: 55, y: 60 }

  const areaOf = (loops: Point2[][]): PdfMarkup =>
    createMeasurementMarkup(
      markupHistory().document,
      { kind: 'measure-area', pageId: 'page-1', geometry: { loops }, author: 'Ann' },
      () => 'd1',
    ) as PdfMarkup
  const linearOf = (points: Point2[], typeId?: string): PdfMarkup => {
    const markup = createMeasurementMarkup(
      markupHistory().document,
      { kind: 'measure-polylength', pageId: 'page-1', geometry: { points }, author: 'Ann' },
      () => 'd1',
    ) as PdfMarkup
    return typeId ? ({ ...markup, typeId } as PdfMarkup) : markup
  }

  /** The document of `markup`; a zone's needs its set. */
  function documentOf(markup: PdfMarkup): PdfDocument {
    if (markup.kind !== 'zone') return markupHistory([markup]).document
    const document = structuredClone(markupHistory().document)
    document.records.markups = [markup]
    return document
  }

  /** The tool on `markup`, driven event by event. */
  function session(
    markup: PdfMarkup,
    options: EditSketchOptions & { calibrated?: boolean; document?: PdfDocument } = {},
  ) {
    const { calibrated, document: given, ...tool } = options
    const document = given ?? documentOf(markup)
    if (calibrated) calibrate(document)
    const made = createPdfEditSketchTool(markup.id, {
      detectMemory: memoryLinearDetect(),
      detect: null,
      follow,
      ...tool,
    })
    const { context, pointer: at } = harness<EditSketchState>(document, made)
    let state = made.begin(context)
    const steps: PdfToolStep<EditSketchState>[] = []
    const send = (event: PdfToolEvent) => {
      const step = made.reduce(state, event, context)
      state = step.state
      steps.push(step)
      return step
    }
    const pointer = (p: Point2, mod = false) => ({ ...at(p), ...(mod ? { mod: true } : {}) })
    const move = (p: Point2) => send({ type: 'move', pointer: pointer(p) })
    return {
      tool: made,
      context,
      document,
      steps,
      send,
      move,
      state: () => state,
      click: (p: Point2, mod = false) => {
        send({ type: 'move', pointer: pointer(p, mod) })
        return send({ type: 'click', pointer: pointer(p, mod), detail: 1, presses: 1 })
      },
      /** The cursor along a straight line, in ten steps. */
      sweep: (a: Point2, b: Point2) => {
        for (let i = 1; i <= 10; i++)
          move({ x: a.x + ((b.x - a.x) * i) / 10, y: a.y + ((b.y - a.y) * i) / 10 })
      },
      tab: () => send({ type: 'typed', input: { field: PDF_TAB_FIELD, value: true } }),
      command: (value: string) =>
        send({ type: 'typed', input: { field: 'sketch.command', value } }),
      modKey: (value: boolean) =>
        send({ type: 'typed', input: { field: PDF_MOD_KEY_FIELD, value } }),
      helper: () => state.detection.route?.ahead?.points ?? null,
      /** The running Line's points; [] with none running. */
      line: () => {
        const running = state.sketch?.machine.toolState
        return running?.tool === 'chain' ? running.vertices.map(({ x, y }) => ({ x, y })) : []
      },
      chains: () => state.sketch?.machine.session?.chains ?? [],
      prompt: () => editSketchStatusRow(state, document).prompt,
    }
  }

  /** The session with the Line started at `start` and the helper showing along to `along`. */
  function inLine(markup: PdfMarkup, start: Point2, along: Point2, options = {}) {
    const run = session(markup, options)
    run.send(mode('chain'))
    run.click(start)
    run.sweep(start, along)
    return run
  }

  const farRoom = [
    { x: 100, y: 100 },
    { x: 150, y: 100 },
    { x: 150, y: 150 },
    { x: 100, y: 150 },
  ]
  const farLine = [
    { x: 100, y: 100 },
    { x: 150, y: 100 },
    { x: 150, y: 150 },
  ]
  const zone = () => testZone({ id: 'd1', setId: 's', name: 'Bay', outline: farRoom })
  const KINDS: [string, () => PdfMarkup, boolean][] = [
    ['an area', () => areaOf([farRoom]), true],
    [
      'a perimeter',
      () =>
        createMeasurementMarkup(
          markupHistory().document,
          {
            kind: 'measure-perimeter',
            pageId: 'page-1',
            geometry: { loops: [farRoom] },
            author: 'Ann',
          },
          () => 'd1',
        ) as PdfMarkup,
      true,
    ],
    ['a Linear', () => linearOf(farLine), false],
    ['a zone', zone, true],
    ['a polyline', () => testMarkup('polyline', { points: farLine }, 'd1'), false],
    ['a polygon', () => testMarkup('polygon', { points: farRoom }, 'd1'), true],
    ['a cloud', () => testMarkup('cloud', { points: farRoom, arcLengthMm: 5 }, 'd1'), true],
    [
      'a polygon link',
      () =>
        testMarkup(
          'link',
          {
            shape: 'polygon',
            points: farRoom,
            action: { kind: 'url', url: 'https://example.com' },
            appearance: 'hidden',
            hover: 'outline',
          } as never,
          'd1',
        ),
      true,
    ],
  ]

  it('shows the helper in the Line on every sketch kind, and Tab takes one line', () => {
    for (const [name, make] of KINDS) {
      const run = inLine(make(), SW, midSouth)
      expect(run.helper(), name).toEqual([SW, SE])
      expect(run.tool.tab?.(run.state()), name).toBe(true)
      const step = run.tab()
      expect(step.reveal, name).toEqual({ pageId: 'page-1', point: SE })
      expect(run.line(), name).toEqual([SW, SE])
      expect(run.helper(), name).toEqual([SE, NE])
    }
  })

  it('⌘/Ctrl-click goes round on every sketch kind: an outline closes, a line stops', () => {
    for (const [name, make, outline] of KINDS) {
      const run = inLine(make(), SW, midSouth)
      const before = run.chains().length
      const step = run.click(midSouth, true)
      expect(step.done, name).toBeUndefined()
      expect(step.edits, name).toBeUndefined()
      expect(step.commit, name).toBeUndefined()
      if (outline) {
        expect(run.line(), name).toEqual([])
        expect(run.chains(), name).toHaveLength(before + 1)
        expect(run.chains().at(-1)?.closed, name).toBe(true)
      } else {
        expect(run.line(), name).toEqual([SW, SE, NE, NW, SW])
      }
    }
  })

  it('has the switch in its bar, sharing the memory with drawing, on by default', () => {
    const shared = createPdfEditSketchTool('d1')
    const document = markupHistory([areaOf([farRoom])]).document
    const { context } = harness<EditSketchState>(document, shared)
    const field = (state: EditSketchState) =>
      editSketchStatusRow(state, document).row?.fields.find(
        (candidate) => 'field' in candidate && candidate.field === LINEAR_DETECT_FIELD,
      )
    const on = shared.begin(context)
    expect(field(on)).toMatchObject({ kind: 'detect', label: 'Detect', on: true, option: 'line' })
    const off = shared.reduce(
      on,
      { type: 'typed', input: { field: LINEAR_DETECT_FIELD, value: false } },
      context,
    ).state
    try {
      expect(appLinearDetectMemory.get()).toBe(false)
      expect(field(off)).toMatchObject({ on: false })
      expect(shared.begin(context).detection.on).toBe(false)
      // DO7: the option picked here is drawing's too, and the pick turns Detect back on.
      const picked = shared.reduce(
        off,
        { type: 'typed', input: { field: DETECT_OPTION_FIELD, value: 'shapes' } },
        context,
      ).state
      expect(field(picked)).toMatchObject({ on: true, option: 'shapes' })
      expect(appLinearDetectMemory.option()).toBe('shapes')
      expect(shared.begin(context).detection).toMatchObject({ on: true, option: 'shapes' })
    } finally {
      appLinearDetectMemory.set(true)
      appLinearDetectMemory.setOption('line')
    }
  })

  it('the switch off: no helper, Tab is not taken', () => {
    const run = session(areaOf([farRoom]))
    run.send(mode('chain'))
    run.click(SW)
    run.send({ type: 'typed', input: { field: LINEAR_DETECT_FIELD, value: false } })
    run.sweep(SW, midSouth)
    expect(run.helper()).toBeNull()
    expect(run.tool.tab?.(run.state())).toBe(false)
    expect(run.tab().state.sketch).toBe(run.state().sketch)
    expect(run.line()).toEqual([SW])
  })

  it('shows nothing in Modify, nor before the first point (DF35)', () => {
    const run = session(areaOf([[SW, SE, NE, NW]]))
    run.sweep(SW, midSouth)
    expect(run.helper()).toBeNull()
    expect(run.tool.tab?.(run.state())).toBe(false)
    // Tab means nothing new there.
    const sketch = run.state().sketch
    run.tab()
    expect(run.state().sketch).toBe(sketch)
    expect(run.state().detection.ghost ?? null).toBeNull()
    // Armed, no point placed: none yet.
    run.send(mode('chain'))
    run.sweep(SW, midSouth)
    expect(run.helper()).toBeNull()
    expect(run.tool.tab?.(run.state())).toBe(false)
  })

  it('other drawing tools show none', () => {
    const run = session(areaOf([farRoom]))
    run.send(mode('rectangle'))
    run.click(SW)
    run.sweep(SW, midSouth)
    expect(run.helper()).toBeNull()
    expect(editSketchPreview(run.state(), run.context)).toBeTruthy()
  })

  it('⌘/Ctrl-click in Modify still adds a node (NOD-4)', () => {
    const run = session(testMarkup('polygon', { points: farRoom }, 'd1'))
    expect(run.tool.modClick?.(run.state())).toBe(true)
    run.click({ x: 125, y: 100 }, true)
    expect(run.chains()[0].vertices).toHaveLength(5)
  })

  it('with no helper ⌘/Ctrl flips the Mode; with one it is Detect’s, in the Mode as set (DF14)', () => {
    const run = session(areaOf([farRoom]))
    run.send(mode('chain'))
    const away = { x: 20, y: 20 }
    run.click(away)
    run.send({
      type: 'move',
      pointer: {
        stack: pageToStack(run.context.stack.byId.get('page-1')!, { x: 25, y: 25 }),
        mmPerPixel: 0.1,
        snap: FREE,
        mod: true,
      },
    })
    expect(run.helper()).toBeNull()
    expect(run.tool.modClick?.(run.state())).toBe(true)
    expect(run.state().sketch?.machine.regionHeld).toBe(true)

    const taking = inLine(areaOf([farRoom]), SW, midSouth)
    expect(taking.tool.modClick?.(taking.state())).toBe(true)
    taking.click(midSouth, true)
    expect(taking.state().sketch?.machine.regionHeld ?? false).toBe(false)
    expect(taking.chains()).toHaveLength(2)
  })

  it('puts the detect prompt ahead of the bar’s, and draws the helper over the session', () => {
    const run = inLine(areaOf([farRoom]), SW, midSouth)
    expect(run.prompt()).toMatch(/^Tab takes the faint line; .* Click the next corner\./)
    const drafts = editSketchPreview(run.state(), run.context)?.drafts.map((draft) => draft.id)
    expect(drafts).toContain('pdf-tool-look-ahead')
  })

  it('a close never saves: Finish does, one edit (S6, DF37)', () => {
    const run = inLine(areaOf([farRoom]), SW, midSouth)
    const closing = run.click(midSouth, true)
    expect(run.chains().at(-1)?.closed).toBe(true)
    expect(closing.done).toBeUndefined()
    expect(run.steps.flatMap((step) => step.edits ?? [])).toEqual([])
    const finished = run.send({ type: 'finish' })
    expect(finished.done).toBe(true)
    const { loops } = finished.edits![0].geometry as { loops: Point2[][] }
    expect(loops).toHaveLength(2)
    expect(loops[0]).toEqual(farRoom)
  })

  it('a Tab that closes the outline does not save either', () => {
    const run = inLine(areaOf([farRoom]), SW, midSouth)
    for (let i = 0; i < 4; i++) {
      const step = run.tab()
      expect(step.done).toBeUndefined()
      expect(step.edits).toBeUndefined()
    }
    expect(run.line()).toEqual([])
    expect(run.chains().at(-1)?.closed).toBe(true)
  })

  it('steps back one ⌘/Ctrl-click whole by Backspace and by the typed Undo (DF37)', () => {
    for (const back of ['step-back', 'undo']) {
      const run = inLine(linearOf(farLine), SW, midSouth)
      run.tab()
      expect(run.line()).toEqual([SW, SE])
      run.click(midEast, true)
      expect(run.line()).toEqual([SW, SE, NE, NW, SW])
      if (back === 'undo') run.command('undo')
      else run.send({ type: 'step-back' })
      expect(run.line()).toEqual([SW, SE])
      // One Tab's commit is one point; below it, the session's step is one point.
      if (back === 'undo') run.command('undo')
      else run.send({ type: 'step-back' })
      expect(run.line()).toEqual([SW])
      expect(run.chains()).toHaveLength(1)
    }
  })

  describe('an open end of the sketch (DF34)', () => {
    /** An outline on the column with its east edge deleted: open ends at SE and NE. */
    const opened = (make: () => PdfMarkup) => {
      const run = session(make())
      run.click(midEast)
      run.command('delete')
      return run
    }
    const startLine = (run: ReturnType<typeof session>, start: Point2, along: Point2) => {
      run.send(mode('chain'))
      run.click(start)
      run.sweep(start, along)
    }
    const area = () => areaOf([[NW, NE, SE, SW]])
    const polygon = () => testMarkup('polygon', { points: [NW, NE, SE, SW] }, 'd1')
    const polyline = () => testMarkup('polyline', { points: [NE, NW, SW, SE] }, 'd1')

    it('on an Area, Tab walks to it, joins, ends the Line and closes the outline', () => {
      const run = opened(area)
      expect(run.chains().every((chain) => !chain.closed)).toBe(true)
      startLine(run, SE, midEast)
      expect(run.helper()).toEqual([SE, NE])
      expect(run.state().detection.route?.closes).toBe('open-end')
      expect(run.prompt()).toMatch(/joins the open end/)
      const step = run.tab()
      expect(step.done).toBeUndefined()
      expect(step.reveal).toEqual({ pageId: 'page-1', point: NE })
      // The Line ended: armed, no point, nothing of Detect's left.
      expect(run.state().sketch?.machine.tool).toBe('chain')
      expect(run.line()).toEqual([])
      expect(run.state().detection.route ?? null).toBeNull()
      expect(run.state().detection.ghost ?? null).toBeNull()
      expect(run.tool.tab?.(run.state())).toBe(false)
      expect(run.steps.flatMap((s) => s.edits ?? [])).toEqual([])
      // The outline is whole again: Finish takes it.
      const finished = run.send({ type: 'finish' })
      expect(finished.done).toBe(true)
      const { loops } = finished.edits![0].geometry as { loops: Point2[][] }
      expect(loops).toHaveLength(1)
      expect(loops[0]).toHaveLength(4)
    })

    it('on a polygon, joins into one closed chain', () => {
      const run = opened(polygon)
      startLine(run, SE, midEast)
      run.tab()
      expect(run.line()).toEqual([])
      expect(run.chains()).toHaveLength(1)
      expect(run.chains()[0].closed).toBe(true)
      expect(run.send({ type: 'finish' }).done).toBe(true)
    })

    it('⌘/Ctrl-click walks there too, and the session’s Undo then takes the join whole', () => {
      const run = opened(polygon)
      startLine(run, SE, midEast)
      run.click(midEast, true)
      expect(run.line()).toEqual([])
      expect(run.chains()[0].closed).toBe(true)
      run.command('undo')
      expect(run.line()).toEqual([])
      expect(run.chains()).toHaveLength(1)
      expect(run.chains()[0].closed).toBe(false)
    })

    it('a polyline from one end to the other: its own start is no stop, and it joins', () => {
      const run = opened(polyline)
      startLine(run, SE, midEast)
      expect(run.helper()).toEqual([SE, NE])
      run.tab()
      expect(run.line()).toEqual([])
      expect(run.chains()).toHaveLength(1)
      expect(run.send({ type: 'finish' }).done).toBe(true)
    })

    it('from a point on the drawn line off the sketch: ends on the open end, joined to it', () => {
      const run = opened(polygon)
      const middle = { x: 60, y: 57 }
      startLine(run, middle, midEast)
      expect(run.helper()).toEqual([middle, NE])
      run.tab()
      expect(run.line()).toEqual([])
      expect(run.chains()).toHaveLength(1)
      expect(run.chains()[0].closed).toBe(false)
      expect(run.chains()[0].vertices).toHaveLength(5)
    })

    it('a plain click on an open end is a plain point', () => {
      const run = opened(area)
      startLine(run, SE, midEast)
      run.click(NE)
      expect(run.line()).toEqual([SE, NE])
    })

    it('with the key held the rehearsal leaves the session as it is, and says the stop', () => {
      const run = opened(polygon)
      startLine(run, SE, midEast)
      const before = run.state()
      run.modKey(true)
      expect(run.state().sketch).toBe(before.sketch)
      expect(run.state().detection.loopPreview?.stop).toBe('open-end')
      expect(run.line()).toEqual([SE])
      expect(run.chains()).toBe(before.sketch?.machine.session?.chains)
      expect(run.prompt()).toMatch(/to an open end\./)
      run.modKey(false)
      expect(run.state().detection.loopPreview ?? null).toBeNull()
    })

    it('an end another open chain meets is no stop', () => {
      const run = opened(area)
      // A line of its own from the edge's middle to SE: SE is now met, and that middle is open.
      run.send(mode('chain'))
      run.click(midEast)
      run.click(SE)
      run.send({ type: 'enter' })
      expect(run.chains()).toHaveLength(2)
      run.click(NE)
      run.sweep(NE, { x: 60, y: 52 })
      // The Line runs from the open end NE to the line's open end at the middle.
      expect(run.helper()).toEqual([NE, midEast])
      expect(run.state().detection.route?.closes).toBe('open-end')
    })

    it('crosses a closed outline, so a shape can overlap it and be Added (DF34)', () => {
      const overlap = [
        { x: 55, y: 52 },
        { x: 70, y: 52 },
        { x: 70, y: 58 },
        { x: 55, y: 58 },
      ]
      const run = session(areaOf([overlap]))
      run.send({ type: 'typed', input: { field: SKETCH_REGION_MODE_FIELD, value: 'add' } })
      run.send(mode('chain'))
      run.click(SW)
      run.sweep(SW, midSouth)
      expect(run.helper()).toEqual([SW, SE])
      expect(run.state().detection.route?.closes ?? null).toBeNull()
      run.click(midSouth, true)
      expect(run.line()).toEqual([])
      // One merged outline, reaching both the column's and the room's far sides.
      expect(run.chains()).toHaveLength(1)
      const xs = run.chains()[0].vertices.map((vertex) => vertex.x)
      expect(Math.min(...xs)).toBe(50)
      expect(Math.max(...xs)).toBe(70)
    })
  })

  describe('a Linear’s beam (DF36)', () => {
    const lines = [
      { a: { x: 20, y: 48 }, b: { x: 120, y: 48 }, dashed: false },
      { a: { x: 20, y: 52 }, b: { x: 120, y: 52 }, dashed: false },
    ]
    const set = beamSetOf(lines, [])
    const detect: PdfLinearDetect = (query) => beamHitIn(set, query)
    const band = (drawAs: 'band' | 'line') => {
      const document = markupHistory([]).document
      const base = document.records.measurementTypes.find((t) => t.kind === 'measure-polylength')!
      document.records.measurementTypes.push({
        ...structuredClone(base),
        id: 'wall',
        name: 'wall',
        subject: 'wall',
        drawAs,
        thicknessMm: 192,
      })
      const markup = linearOf(farLine, 'wall')
      document.records.markups.push(markup)
      return session(markup, { calibrated: true, document, detect })
    }

    it('follows the pair with no whole-run save and no prompt', () => {
      const run = band('band')
      run.send(mode('chain'))
      const first = run.click({ x: 40, y: 49 })
      expect(first.commit).toBeUndefined()
      expect(first.edits).toBeUndefined()
      expect('linearRequest' in first).toBe(false)
      expect(run.line()).toHaveLength(1)
      expect(run.line()[0].y).toBeCloseTo(50)
      const second = run.click({ x: 80, y: 51 })
      expect('linearRequest' in second).toBe(false)
      expect(run.line()).toHaveLength(2)
      expect(run.line()[1].y).toBeCloseTo(50)
      expect(run.state().detection.beam?.strip).toBeTruthy()
      expect(run.prompt()).not.toMatch(/take this beam/)
    })

    it('reads the band from the bar’s condition and says so on the switch', () => {
      const run = band('band')
      const tooltip = () =>
        editSketchStatusRow(run.state(), run.document).row?.fields.find(
          (candidate) => 'field' in candidate && candidate.field === LINEAR_DETECT_FIELD,
        )
      expect(tooltip()).toMatchObject({
        tooltip: expect.stringMatching(/pair of drawn lines/),
      })
      const plain = band('line')
      plain.send(mode('chain'))
      plain.click({ x: 40, y: 49 })
      expect(plain.line()[0].y).toBeCloseTo(49)
      expect(plain.state().detection.beam?.strip ?? null).toBeNull()
    })

    it('with no scale on the page follows no pair', () => {
      const document = markupHistory([]).document
      const markup = linearOf(farLine)
      document.records.markups.push(markup)
      const run = session(markup, { document, detect })
      run.send(mode('chain'))
      run.click({ x: 40, y: 49 })
      expect(run.line()[0].y).toBeCloseTo(49)
    })
  })

  describe('the session around it', () => {
    it('switching tool mid-line drops the route', () => {
      const run = inLine(areaOf([farRoom]), SW, midSouth)
      run.send(mode('modify'))
      expect(run.state().detection.route ?? null).toBeNull()
      expect(run.tool.tab?.(run.state())).toBe(false)
    })

    it('a typed value hides the helper, and takes its place while typed', () => {
      const run = inLine(linearOf(farLine), SW, midSouth)
      expect(run.tool.typing?.(run.state())).toEqual({ to: 'badge', chars: 'digits' })
      run.send({ type: 'typed', input: { field: 'sketch:length', value: 3 } })
      expect(run.tool.tab?.(run.state())).toBe(false)
      expect(run.helper()).toBeNull()
      run.send({ type: 'typed', input: { field: 'sketch:length', value: 3, commit: true } })
      expect(run.line()).toHaveLength(2)
      const [a, b] = run.line()
      expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(3)
    })

    it('Escape drops the ghost with the running line’s step, and a line left apart stays with the reason (SOF14)', () => {
      const run = inLine(linearOf(farLine), SW, midSouth)
      run.tab()
      expect(run.state().detection.ghost).toBeTruthy()
      const peeled = run.send({ type: 'escape' })
      expect(peeled.done).toBeUndefined()
      expect(run.state().detection.ghost ?? null).toBeNull()
      expect(run.state().detection.route ?? null).toBeNull()
      expect(run.tool.tab?.(run.state())).toBe(false)
      let last = peeled
      for (let i = 0; i < 4 && !last.done; i++) last = run.send({ type: 'escape' })
      expect(last.done).toBeUndefined()
      expect(last.error).toBeTruthy()
      expect(last.edits).toBeUndefined()
    })

    it('Cancel saves nothing with a Line running on Detect', () => {
      const run = inLine(areaOf([farRoom]), SW, midSouth)
      run.tab()
      const step = run.send({ type: 'cancel' })
      expect(step.done).toBe(true)
      expect(step.edits).toBeUndefined()
    })

    it('leaving (finish) keeps a valid sketch and says why not an invalid one', () => {
      const run = inLine(testMarkup('polygon', { points: farRoom }, 'd1'), SW, midSouth)
      run.tab()
      expect(run.send({ type: 'finish' }).done).toBe(true)
      const open = session(testMarkup('polygon', { points: [NW, NE, SE, SW] }, 'd1'))
      open.click(midEast)
      open.command('delete')
      const left = open.send({ type: 'finish' })
      expect(left.done).toBe(true)
      expect(left.error).toMatch(/not kept/)
    })

    it('a helper’s bar values still work: Condition is the tool’s, not the session’s', () => {
      const run = inLine(areaOf([farRoom]), SW, midSouth)
      const before = run.state().sketch
      run.send({ type: 'typed', input: { field: MEASURE_TYPE_FIELD, value: 'nope' } })
      expect(run.state().sketch).toBe(before)
    })

    it('the bare tool with no drawn lines shows no helper', () => {
      const run = session(areaOf([farRoom]), { follow: null })
      run.send(mode('chain'))
      run.click(SW)
      run.sweep(SW, midSouth)
      expect(run.helper()).toBeNull()
      expect(run.state().sketch?.machine.toolState).toBeTruthy()
    })
  })
})
