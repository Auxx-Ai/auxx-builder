/**
 * The PDF sketch session made like the builder's: Offset's Copy, Trim/Extend's options, the live
 * check with Finish disabled, Finish ending a running tool, Escape stepping back without leaving,
 * the modify overlay in the preview and the marquee.
 */
import { afterEach, describe, expect, it } from 'vitest'
import type { CanvasMeasurement } from '../../../editor/measurement-types'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { markupHistory } from '../../commands/test-fixtures'
import { pdfMeasurementContext } from '../../inspector/measurement-context'
import { createMeasurementMarkup } from '../../model/factory'
import type { PdfDocument } from '../../model/document'
import type { PdfMarkup } from '../../model/markup'
import { createPdfChainMeasureTool } from '../../tools/measure/chain'
import { SKETCH_ERROR_MESSAGES } from '../../../geometry/sketch'
import { POLYLENGTH_ONE_LINE_MESSAGE } from '../../tools/measure/chain/chain-geometry'
import {
  memoryMarkupStyleDefaults,
  PDF_CONTEXT_FIELD,
  PDF_FINISH_FIELD,
  PDF_KEY_FIELD,
  type PdfHostedTool,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolMeasurement,
  type PdfToolStep,
  paperBadges,
  pdfToolMeasurementsAt,
} from '../../tools/common'
import { badgeText } from '../../../ui/measurement-badge-inputs'
import { pdfBadgeValue } from '../../tools/host/badge-values'
import { clickEvents } from '../../tools/host/use-pdf-tool-host'
import { pageToStack, stackPages } from '../../view/page-layout'
import { checkPdfSketch } from './chains'
import { createPdfEditSketchTool, type EditSketchState } from './edit-sketch-tool'
import { pdfSketchFollowing, SKETCH_GRIP_MOVE_FIELDS } from './sketch-grip-move'
import { appSketchOffsetMemory } from './offset-memory'
import {
  PDF_SKETCH_INVALID_DRAFT,
  pdfSketchStatusFields,
  SKETCH_COMMAND_FIELD,
  SKETCH_MODE_FIELD,
  SKETCH_MODIFY_FIELD,
  SKETCH_NOT_KEPT_MESSAGE,
  SKETCH_OFFSET_TOOL_COPY_FIELD,
  SKETCH_OFFSET_TOOL_DISTANCE_FIELD,
  SKETCH_OFFSET_TOOL_MODE_FIELD,
  SKETCH_REPEAT_FIELD,
  SKETCH_TRIM_MULTI_FIELD,
  SKETCH_TRIM_SINGLE_FIELD,
} from './sketch-session'

const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }

const CROSSING_MESSAGE = SKETCH_ERROR_MESSAGES.crossing

const room = [
  { x: 10, y: 10 },
  { x: 110, y: 10 },
  { x: 110, y: 110 },
  { x: 10, y: 110 },
]

function measure(kind: 'measure-area' | 'measure-polylength'): PdfMarkup {
  return createMeasurementMarkup(
    markupHistory().document,
    kind === 'measure-area'
      ? { kind, pageId: 'page-1', geometry: { loops: [room] }, author: 'Ann' }
      : { kind, pageId: 'page-1', geometry: { points: room.slice(0, 3) }, author: 'Ann' },
    () => 'm1',
  ) as PdfMarkup
}

function harness<S>(
  document: PdfDocument,
  tool: PdfHostedTool<S>,
  view: { rotation?: 0 | 90 | 180 | 270; screenRight?: Point2 } = {},
) {
  let n = 0
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, view.rotation ?? 0),
    ...(view.screenRight ? { screenRight: view.screenRight } : {}),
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
      row: tool.statusRow?.(state, context, null) ?? null,
    }
  }
  return { context, pointer, run }
}

// Edit sketch here keeps the app's offset memory; files share a worker, so none of it outlives a test.
afterEach(() => appSketchOffsetMemory.set(null))

const setup = (markup = measure('measure-area'), view: Parameters<typeof harness>[2] = {}) =>
  harness<EditSketchState>(
    markupHistory([markup]).document,
    createPdfEditSketchTool(markup.id),
    view,
  )

const typed = (field: string, value: number | string | boolean): PdfToolEvent => ({
  type: 'typed',
  input: { field, value },
})
const mode = (value: string) => typed(SKETCH_MODE_FIELD, value)
const modifyTool = (value: string) => typed(SKETCH_MODIFY_FIELD, value)
type Loops = { outer: Point2[]; cutouts: Point2[][] }
/** A region's loops as its first loop and the rest (the session keeps the chains' order). */
const loopsOf = (geometry: unknown): Loops => {
  const [outer, ...cutouts] = (geometry as { loops: Point2[][] }).loops
  return { outer, cutouts }
}

describe('the modify group of the session bar (A2)', () => {
  it('shows the modify tools as icon-only buttons named by their tooltips', () => {
    const { run, context } = setup()
    const fields = pdfSketchStatusFields(run([]).state.sketch!, context.document)
    const group = fields.find(
      (f) => 'field' in f && f.field === SKETCH_MODIFY_FIELD,
    ) as unknown as {
      iconOnly?: boolean
      options: { value: string; tooltip: string; icon?: unknown }[]
    }
    expect(group.iconOnly).toBe(true)
    expect(group.options).toHaveLength(11)
    expect(group.options.every((o) => !!o.icon)).toBe(true)
    expect(group.options.find((o) => o.value === 'move')!.tooltip).toBe('Move (MV)')
  })

  it('offsets a loop in place with Copy off (the default), and copies it with Copy on', () => {
    const { pointer, run } = setup()
    const offsetBy = (copy: boolean | null) =>
      run([
        modifyTool('offset'),
        typed(SKETCH_OFFSET_TOOL_MODE_FIELD, 'numerical'),
        typed(SKETCH_OFFSET_TOOL_DISTANCE_FIELD, 5),
        ...(copy === null ? [] : [typed(SKETCH_OFFSET_TOOL_COPY_FIELD, copy)]),
        { type: 'move', pointer: pointer({ x: 60, y: 10.3 }) },
        { type: 'click', pointer: pointer({ x: 60, y: 10.3 }) },
        typed(PDF_FINISH_FIELD, true),
      ] as PdfToolEvent[])
    const moved = offsetBy(null)
    expect(moved.done).toBe(true)
    const outer = loopsOf(moved.edits[0].geometry).outer
    expect(loopsOf(moved.edits[0].geometry).cutouts).toHaveLength(0)
    const xs = outer.map((p) => p.x)
    // Inward by 5 mm on every side: the outline itself moved, no second outline.
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(90, 6)
    const copied = offsetBy(true)
    // A copy inside is a cutout of the outline.
    expect(copied.done).toBe(true)
    expect(loopsOf(copied.edits[0].geometry).cutouts).toHaveLength(1)
  })

  it('shows Repeat, Single and (with Single) Multi for Trim/Extend and keeps them', () => {
    const { run, context } = setup()
    const names = (events: PdfToolEvent[]) =>
      pdfSketchStatusFields(run(events).state.sketch!, context.document).flatMap((f) =>
        'field' in f ? [`${f.field}${f.kind === 'switch' ? `=${f.on}` : ''}`] : [],
      )
    expect(names([modifyTool('trim')])).toEqual(
      expect.arrayContaining([`${SKETCH_REPEAT_FIELD}=true`, `${SKETCH_TRIM_SINGLE_FIELD}=false`]),
    )
    expect(names([modifyTool('trim')])).not.toContain(`${SKETCH_TRIM_MULTI_FIELD}=false`)
    const kept = names([
      modifyTool('trim'),
      typed(SKETCH_TRIM_SINGLE_FIELD, true),
      typed(SKETCH_REPEAT_FIELD, false),
      modifyTool('move'),
      modifyTool('trim'),
    ])
    expect(kept).toEqual(
      expect.arrayContaining([
        `${SKETCH_REPEAT_FIELD}=false`,
        `${SKETCH_TRIM_SINGLE_FIELD}=true`,
        `${SKETCH_TRIM_MULTI_FIELD}=false`,
      ]),
    )
  })
})

describe('live validation and Finish (A3)', () => {
  it('disables Finish with the first problem and highlights the crossing lines', () => {
    const { pointer, run } = setup()
    const { row, preview, state } = run([
      mode('rectangle'),
      { type: 'click', pointer: pointer({ x: 100, y: 30 }) },
      { type: 'click', pointer: pointer({ x: 130, y: 50 }) },
      mode('modify'),
    ])
    expect(state.sketch!.error).toBe('')
    expect(row!.accept!.disabledReason).toBe(CROSSING_MESSAGE)
    expect(row!.error).toBe(CROSSING_MESSAGE)
    const invalid = preview!.drafts.filter((d) => d.id.startsWith(PDF_SKETCH_INVALID_DRAFT))
    // The rectangle's two sides crossing the outline, and the outline's side they cross.
    expect(invalid).toHaveLength(3)
  })

  it('keeps Finish enabled for a valid sketch and finishes on ⌘/Ctrl Enter (the finish field)', () => {
    const { run } = setup()
    const { row } = run([])
    expect(row!.accept!.disabledReason).toBeUndefined()
    expect(row!.accept!.command).toEqual({ run: 'finish' })
    expect(run([typed(PDF_FINISH_FIELD, true)]).done).toBe(true)
  })

  it('warns at once when Copy makes a polylength two lines', () => {
    const { pointer, run } = setup(measure('measure-polylength'))
    const { row } = run([
      { type: 'click', pointer: pointer({ x: 60, y: 10 }) },
      modifyTool('copy'),
      { type: 'click', pointer: pointer({ x: 60, y: 10 }) },
      { type: 'click', pointer: pointer({ x: 60, y: 40 }) },
      { type: 'escape' },
    ])
    expect(row!.accept!.disabledReason).toBe(POLYLENGTH_ONE_LINE_MESSAGE)
    expect(row!.error).toBe(POLYLENGTH_ONE_LINE_MESSAGE)
  })

  it('reports the builder analysis first: an open outline names its problem', () => {
    const check = checkPdfSketch('measure-area', [
      {
        id: 'c',
        closed: false,
        vertices: [
          { id: 'a', x: 0, y: 0 },
          { id: 'b', x: 10, y: 0 },
          { id: 'd', x: 10, y: 10 },
        ],
      },
    ])
    expect(check.valid).toBe(false)
    expect(check.offending.length).toBeGreaterThan(0)
  })

  it('Finish ends a running modify tool and finishes, never acting as its Enter', () => {
    const { pointer, run } = setup()
    const { edits, done } = run([
      { type: 'click', pointer: pointer({ x: 110, y: 40 }) },
      modifyTool('move'),
      { type: 'click', pointer: pointer({ x: 110, y: 40 }) },
      { type: 'move', pointer: pointer({ x: 120, y: 40 }) },
      typed(PDF_FINISH_FIELD, true),
    ])
    expect(done).toBe(true)
    // The move was not placed: nothing changed.
    expect(edits).toHaveLength(0)
  })

  it('says why an invalid sketch is not kept when the session is left', () => {
    const { pointer, run } = setup()
    const { steps } = run([
      mode('rectangle'),
      { type: 'click', pointer: pointer({ x: 100, y: 30 }) },
      { type: 'click', pointer: pointer({ x: 130, y: 50 }) },
      { type: 'finish' },
    ])
    expect(steps.at(-1)!.done).toBe(true)
    expect(steps.at(-1)!.error).toBe(`${SKETCH_NOT_KEPT_MESSAGE} ${CROSSING_MESSAGE}`)
  })
})

describe('Escape: steps back, then ends the session (A3, owner October 23; Edit sketch: SOF14)', () => {
  it('steps back through the chain being drawn, returns to Modify, then stays on what Finish refuses', () => {
    const { pointer, run } = setup()
    const base: PdfToolEvent[] = [
      mode('chain'),
      { type: 'click', pointer: pointer({ x: 30, y: 30 }) },
      { type: 'click', pointer: pointer({ x: 50, y: 30 }) },
    ]
    const back = run([...base, { type: 'escape' }])
    expect(back.done).toBe(false)
    // The two points drawn stay as an open line (the builder's Escape), which the live check flags.
    expect(back.state.sketch!.machine.session!.chains).toHaveLength(2)
    const modify = run([...base, { type: 'escape' }, { type: 'escape' }])
    expect(modify.done).toBe(false)
    expect(modify.state.sketch!.machine.tool).toBe('modify')
    // Nothing left to step back, and the open line keeps Finish disabled: the session stays.
    const stays = run([...base, ...Array(3).fill({ type: 'escape' })])
    expect(stays.done).toBe(false)
    expect(stays.steps.at(-1)!.error).toBeTruthy()
    expect(stays.edits).toEqual([])
  })

  it("saves a new measurement's closed outlines once nothing is left to step back (tool-finish-button.md, TF8)", () => {
    const document = markupHistory().document
    const tool = createPdfChainMeasureTool('measure-area', { memory: null })
    const { pointer, run } = harness(document, tool)
    // ⇧ at the close keeps the outline in the session (S6), so Escape meets closed chains: the
    // armed Line holds no point, so the first Escape saves the area and the tool stays.
    const close = [
      { type: 'click', pointer: pointer({ x: 10, y: 10 }) },
      { type: 'click', pointer: pointer({ x: 60, y: 10 }) },
      { type: 'click', pointer: pointer({ x: 60, y: 60 }) },
      { type: 'click', pointer: pointer({ x: 10, y: 10 }, true) },
    ] as PdfToolEvent[]
    const first = run([...close, { type: 'escape' }])
    expect(first.done).toBe(false)
    expect(first.commits).toHaveLength(1)
    expect(first.state.sketch?.machine.session?.chains).toHaveLength(0)
    // The next Escape meets an empty session: the tool ends, nothing more saved.
    const second = run([...close, { type: 'escape' }, { type: 'escape' }])
    expect(second.done).toBe(true)
    expect(second.commits).toHaveLength(1)
  })

  it("steps back a new measurement's placed points one per Escape, as Backspace (TF7, owner November 10)", () => {
    const document = markupHistory().document
    const tool = createPdfChainMeasureTool('measure-area', { memory: null })
    const { pointer, run } = harness(document, tool)
    const points = [
      { type: 'click', pointer: pointer({ x: 10, y: 10 }) },
      { type: 'click', pointer: pointer({ x: 60, y: 10 }) },
      { type: 'click', pointer: pointer({ x: 60, y: 60 }) },
    ] as PdfToolEvent[]
    const vertices = (r: ReturnType<typeof run>) =>
      (r.state.sketch?.machine.toolState as { vertices?: unknown[] } | null)?.vertices?.length ?? 0
    // Escape removes the last point, no open line is kept, the Line stays armed.
    const one = run([...points, { type: 'escape' }])
    expect(one.done).toBe(false)
    expect(one.state.sketch!.machine.session!.chains).toHaveLength(0)
    expect(one.state.sketch!.machine.tool).toBe('chain')
    expect(vertices(one)).toBe(2)
    expect(vertices(run([...points, { type: 'step-back' }]))).toBe(2)
    const none = run([...points, ...Array(3).fill({ type: 'escape' })])
    expect(none.done).toBe(false)
    expect(vertices(none)).toBe(0)
    expect(none.state.sketch!.machine.session!.chains).toHaveLength(0)
    // With no point held, the next Escape ends the tool, nothing saved.
    const ended = run([...points, ...Array(4).fill({ type: 'escape' })])
    expect(ended.done).toBe(true)
    expect(ended.commits).toEqual([])
  })

  it("takes the first corner of a new measurement's Rectangle on Escape", () => {
    const document = markupHistory().document
    const tool = createPdfChainMeasureTool('measure-area', { memory: null })
    const { pointer, run } = harness(document, tool)
    const corner = [mode('rectangle'), { type: 'click', pointer: pointer({ x: 10, y: 10 }) }]
    const back = run([...corner, { type: 'escape' }] as PdfToolEvent[])
    expect(back.done).toBe(false)
    expect(back.state.sketch!.machine.tool).toBe('rectangle')
    expect(back.state.sketch!.machine.session!.chains).toHaveLength(0)
    expect(back.state.sketch!.machine.toolState).toMatchObject({ first: null })
  })
})

describe('press-drag-release in the session (PSL-5)', () => {
  it('draws one Line segment per drag, from the press, then from the last point', () => {
    const { pointer, run } = setup()
    const drag = (from: Point2, to: Point2): PdfToolEvent[] => [
      { type: 'drag-start', pointer: pointer(from) },
      { type: 'drag', pointer: pointer(to) },
      { type: 'drag-end', pointer: pointer(to) },
    ]
    const { state } = run([
      mode('chain'),
      ...drag({ x: 30, y: 30 }, { x: 50, y: 30 }),
      ...drag({ x: 90, y: 90 }, { x: 50, y: 60 }),
    ])
    const tool = state.sketch!.machine.toolState
    if (tool?.tool !== 'chain') throw new Error('no Line tool')
    expect(tool.vertices.map((v) => ({ x: v.x, y: v.y }))).toEqual([
      { x: 30, y: 30 },
      { x: 50, y: 30 },
      { x: 50, y: 60 },
    ])
  })
})

describe('the preview (AR-2)', () => {
  it("draws Move's line from the base point to the cursor", () => {
    const { pointer, run } = setup()
    const { preview } = run([
      { type: 'click', pointer: pointer({ x: 110, y: 40 }) },
      modifyTool('move'),
      { type: 'click', pointer: pointer({ x: 110, y: 40 }) },
      { type: 'move', pointer: pointer({ x: 130, y: 40 }) },
    ])
    expect(preview!.modifyMarks?.lines).toEqual([
      [
        { x: 110, y: 40 },
        { x: 130, y: 40 },
      ],
    ])
    // The base point is the marks' blue handle, not one of the session's pink ones.
    expect(preview!.modifyMarks?.markers).toEqual([{ x: 110, y: 40 }])
    expect(
      preview!.markers.filter((m) => m.role === 'edit' && m.at.x === 110 && m.at.y === 40),
    ).toEqual([])
  })

  it('keeps no modify overlay in the drafts, and no marks once the tool is gone', () => {
    const { pointer, run } = setup()
    const select = { type: 'click', pointer: pointer({ x: 110, y: 40 }) } as const
    const idle = run([select]).preview!
    expect(idle.modifyMarks).toBeUndefined()
    const moving = run([
      select,
      modifyTool('move'),
      { type: 'click', pointer: pointer({ x: 110, y: 40 }) },
      { type: 'move', pointer: pointer({ x: 130, y: 40 }) },
    ]).preview!
    // The working chains stay drafts, as many as before; none is dashed for the tool's line.
    expect(moving.drafts.filter((d) => d.style.linePattern === 'dashed')).toEqual([])
    expect(moving.drafts.filter((d) => d.id.includes('modify'))).toEqual([])
    expect(moving.modifyMarks?.hover).toBeNull()
  })

  it("gives the marks the page a straight reference's dashed line stops at", () => {
    const { context, pointer, run } = setup()
    const slot = context.stack.byId.get('page-1')!
    const { preview } = run([
      modifyTool('align'),
      { type: 'click', pointer: pointer({ x: 40, y: 10 }) },
    ])
    expect(preview!.modifyMarks?.reference).toHaveLength(1)
    expect(preview!.modifyMarks?.pageSize).toEqual(slot.pageSize)
  })

  it("flags Align's hovered candidate for the selection color", () => {
    const { pointer, run } = setup()
    const { preview } = run([
      modifyTool('align'),
      { type: 'click', pointer: pointer({ x: 40, y: 10 }) },
      { type: 'move', pointer: pointer({ x: 110, y: 40 }) },
    ])
    expect(preview!.modifyMarks?.hover).toMatchObject({ modify: true })
  })

  describe("the badges' lines and lock glyph (TG-4, TG7)", () => {
    const moving = (pointer: ReturnType<typeof setup>['pointer']): PdfToolEvent[] => [
      { type: 'click', pointer: pointer({ x: 110, y: 40 }) },
      modifyTool('move'),
      { type: 'click', pointer: pointer({ x: 110, y: 40 }) },
      { type: 'move', pointer: pointer({ x: 130, y: 40 }) },
    ]

    it("keeps a transform's dimension line, extension lines and angle arc, in page mm", () => {
      const { pointer, run } = setup()
      const { measurements } = run(moving(pointer)).preview!
      const length = measurements.find((m) => m.field === 'sketch:length')!
      const offset = 22 * 0.1
      expect(length.locked).toBe(false)
      expect(length.lines).toEqual([
        [
          { x: 110, y: 40 + offset },
          { x: 130, y: 40 + offset },
        ],
        [
          { x: 110, y: 40 },
          { x: 110, y: 40 + offset },
        ],
        [
          { x: 130, y: 40 },
          { x: 130, y: 40 + offset },
        ],
      ])
      const angle = measurements.find((m) => m.field === 'sketch:angle')!
      expect(angle.lines?.[0].length).toBeGreaterThan(2)
    })

    it('shows a held value locked, and its lock glyph frees it', () => {
      const { pointer, run } = setup()
      const typedLength = (value: number | null): PdfToolEvent => ({
        type: 'typed',
        input: { field: 'sketch:length', value },
      })
      const badge = (events: PdfToolEvent[]) =>
        run(events).preview!.measurements.find((m) => m.field === 'sketch:length')!
      const held = [...moving(pointer), typedLength(5)]
      expect(badge(held)).toMatchObject({ value: 5, locked: true })
      expect(badge([...held, typedLength(null)])).toMatchObject({ value: 20, locked: false })
    })

    it("carries Rotate's and Scale's value with no lines of their own", () => {
      const { pointer, run } = setup()
      for (const tool of ['rotate', 'scale']) {
        const { measurements } = run([
          { type: 'click', pointer: pointer({ x: 110, y: 40 }) },
          modifyTool(tool),
          { type: 'click', pointer: pointer({ x: 110, y: 40 }) },
          { type: 'move', pointer: pointer({ x: 130, y: 40 }) },
        ]).preview!
        expect(measurements).toHaveLength(1)
        expect(measurements[0]).toMatchObject({ lines: [], locked: false })
      }
    })

    it("recomputes a transform's lines at a new zoom, with no pointer event", () => {
      const { pointer, run } = setup()
      const preview = run(moving(pointer)).preview!
      const lengthOf = (ms: PdfToolMeasurement[]) => ms.find((m) => m.field === 'sketch:length')!
      expect(preview.measurementsAt).toBeDefined()
      // The pointer's own scale gives what the pointer's preview gave.
      expect(lengthOf(pdfToolMeasurementsAt(preview, 0.1))).toEqual(lengthOf(preview.measurements))
      const offsetOf = (m: PdfToolMeasurement) => Math.abs(m.lines![0][0].y - 40)
      const zoomedOut = lengthOf(pdfToolMeasurementsAt(preview, 0.4))
      expect(offsetOf(zoomedOut)).toBeCloseTo(offsetOf(lengthOf(preview.measurements)) * 4, 6)
      expect(zoomedOut.value).toBe(lengthOf(preview.measurements).value)
      // A calibration tool's paper lengths stay paper at the new zoom.
      const paper = paperBadges(preview)!
      expect(lengthOf(pdfToolMeasurementsAt(paper, 0.4)).paper).toBe(true)
    })

    it('keeps the fixed list for a drawing tool', () => {
      const { pointer, run } = setup()
      const preview = run([
        { type: 'typed', input: { field: SKETCH_MODE_FIELD, value: 'chain' } },
        { type: 'click', pointer: pointer({ x: 130, y: 20 }) },
        { type: 'move', pointer: pointer({ x: 160, y: 40 }) },
      ]).preview!
      expect(preview.measurementsAt).toBeUndefined()
      expect(pdfToolMeasurementsAt(preview, 0.4)).toBe(preview.measurements)
    })

    it("formats Scale's factor as a factor, not a length", () => {
      const { context, pointer, run } = setup()
      const { measurements } = run([
        { type: 'click', pointer: pointer({ x: 110, y: 40 }) },
        modifyTool('scale'),
        { type: 'click', pointer: pointer({ x: 110, y: 40 }) },
        { type: 'click', pointer: pointer({ x: 130, y: 40 }) },
        { type: 'move', pointer: pointer({ x: 160, y: 40 }) },
      ]).preview!
      const factor = measurements[0]
      expect(factor).toMatchObject({ kind: 'factor', value: 2.5 })
      const shown = pdfBadgeValue(factor, context.document, 'page-1').shown
      const badge: CanvasMeasurement = {
        id: factor.field,
        label: factor.label,
        kind: factor.kind,
        anchor: [0, 0, 0],
        lines: [],
        ...shown,
      }
      expect(badgeText(badge, pdfMeasurementContext(context.document, 'mm'))).toBe('2.5')
    })

    it('leaves a drawing tool its bare badge', () => {
      const { pointer, run } = setup()
      const { measurements } = run([
        { type: 'typed', input: { field: SKETCH_MODE_FIELD, value: 'chain' } },
        { type: 'click', pointer: pointer({ x: 130, y: 20 }) },
        { type: 'move', pointer: pointer({ x: 160, y: 40 }) },
      ]).preview!
      expect(measurements.length).toBeGreaterThan(0)
      for (const m of measurements) {
        expect(m).not.toHaveProperty('lines')
        expect(m).not.toHaveProperty('locked')
      }
    })
  })

  it('selects with a window from empty space and hands the marquee to the host while dragging', () => {
    const { pointer, run } = setup()
    const dragging = run([
      { type: 'drag-start', pointer: pointer({ x: 100, y: 0 }) },
      { type: 'drag', pointer: pointer({ x: 120, y: 120 }) },
    ])
    expect(dragging.preview!.marquee).toEqual({
      pageId: 'page-1',
      from: { x: 100, y: 0 },
      to: { x: 120, y: 120 },
      crossing: false,
    })
    // The shared overlay shows it: no draft draws the rectangle in the page.
    expect(dragging.preview!.drafts.some((d) => d.id.includes('marquee'))).toBe(false)
    const { state } = run([
      { type: 'drag-start', pointer: pointer({ x: 100, y: 0 }) },
      { type: 'drag', pointer: pointer({ x: 120, y: 120 }) },
      { type: 'drag-end', pointer: pointer({ x: 120, y: 120 }) },
    ])
    const selection = state.sketch!.machine.grip.selection
    // The right side and its two corners.
    expect(selection.filter((s) => s.kind === 'segment')).toHaveLength(1)
    expect(selection.filter((s) => s.kind === 'vertex')).toHaveLength(2)
  })

  it('calls a marquee crossing by the rule that selects, right to left in page mm', () => {
    const { pointer, run } = setup()
    const dragging = [
      { type: 'drag-start', pointer: pointer({ x: 120, y: 40 }) },
      { type: 'drag', pointer: pointer({ x: 100, y: 80 }) },
    ] as const
    expect(run([...dragging]).preview!.marquee!.crossing).toBe(true)
    // The right side only touches this box: a crossing takes it, a window from the left does not.
    const crossing = run([...dragging, { type: 'drag-end', pointer: pointer({ x: 100, y: 80 }) }])
    expect(crossing.state.sketch!.machine.grip.selection.length).toBeGreaterThan(0)
    const window = run([
      { type: 'drag-start', pointer: pointer({ x: 100, y: 40 }) },
      { type: 'drag', pointer: pointer({ x: 120, y: 80 }) },
      { type: 'drag-end', pointer: pointer({ x: 120, y: 80 }) },
    ])
    expect(window.preview!.marquee).toBeUndefined()
    expect(window.state.sketch!.machine.grip.selection).toHaveLength(0)
  })

  // The right side of the room only touches this box: a crossing takes it, a window does not.
  const box = [
    { x: 100, y: 40 },
    { x: 120, y: 80 },
  ] as const

  /** A drag of `box` from `from` to `to`: what the host is told, and what ends up selected. */
  const drag = (session: ReturnType<typeof setup>, from: Point2, to: Point2) => {
    const start: PdfToolEvent[] = [
      { type: 'drag-start', pointer: session.pointer(from) },
      { type: 'drag', pointer: session.pointer(to) },
    ]
    const { state } = session.run([...start, { type: 'drag-end', pointer: session.pointer(to) }])
    return {
      crossing: session.run(start).preview!.marquee!.crossing,
      selected: state.sketch!.machine.grip.selection.length,
    }
  }

  it.each([0, 90, 180, 270] as const)(
    'on a page turned %i degrees, left to right on screen is a window, right to left a crossing',
    (rotation) => {
      const session = setup(undefined, { rotation })
      const screenX = (p: Point2) => pageToStack(session.context.stack.byId.get('page-1')!, p).x
      const [left, right] = screenX(box[0]) < screenX(box[1]) ? [box[0], box[1]] : [box[1], box[0]]
      expect(screenX(left)).toBeLessThan(screenX(right))
      expect(drag(session, left, right)).toEqual({ crossing: false, selected: 0 })
      const crossing = drag(session, right, left)
      expect(crossing.crossing).toBe(true)
      expect(crossing.selected).toBeGreaterThan(0)
    },
  )

  it.each([0, 30, 90, 200, 315])(
    "on a clip at %i degrees on a board, the direction is the screen's too",
    (degrees) => {
      const angle = (degrees * Math.PI) / 180
      // The clip turned by the angle: this page direction runs right on screen.
      const screenRight = { x: Math.cos(angle), y: -Math.sin(angle) }
      const session = setup(undefined, { screenRight })
      const screenX = (p: Point2) => screenRight.x * p.x + screenRight.y * p.y
      const [left, right] = screenX(box[0]) < screenX(box[1]) ? [box[0], box[1]] : [box[1], box[0]]
      expect(drag(session, left, right).crossing).toBe(false)
      expect(drag(session, left, right).selected).toBe(0)
      expect(drag(session, right, left).crossing).toBe(true)
      expect(drag(session, right, left).selected).toBeGreaterThan(0)
    },
  )

  it('takes the marquee away on release and on Escape', () => {
    const { pointer, run } = setup()
    const dragging = [
      { type: 'drag-start', pointer: pointer({ x: 100, y: 0 }) },
      { type: 'drag', pointer: pointer({ x: 120, y: 120 }) },
    ] as const
    expect(
      run([...dragging, { type: 'drag-end', pointer: pointer({ x: 120, y: 120 }) }]).preview!
        .marquee,
    ).toBeUndefined()
    expect(run([...dragging, { type: 'escape' }]).preview!.marquee).toBeUndefined()
  })
})

describe('dragging a line (PSL-3)', () => {
  const xs = (state: EditSketchState) =>
    state.sketch!.machine.session!.chains[0].vertices.map((v) => Math.round(v.x))

  it('moves an unselected line by a press-drag, the lines at its ends stretching', () => {
    const { pointer, run } = setup()
    const { state } = run([
      { type: 'drag-start', pointer: pointer({ x: 110, y: 35 }) },
      { type: 'drag', pointer: pointer({ x: 120, y: 35 }) },
      { type: 'drag', pointer: pointer({ x: 130, y: 35 }) },
      { type: 'drag-end', pointer: pointer({ x: 130, y: 35 }) },
    ])
    expect(xs(state)).toEqual([10, 130, 130, 10])
    expect(state.sketch!.machine.grip.selection).toEqual([
      expect.objectContaining({ kind: 'segment' }),
    ])
  })

  it('selects an unselected line on a click and moves nothing', () => {
    const { pointer, run } = setup()
    const { state } = run([{ type: 'click', pointer: pointer({ x: 110, y: 35 }) }])
    expect(xs(state)).toEqual([10, 110, 110, 10])
    expect(state.sketch!.machine.grip.selection).toEqual([
      expect.objectContaining({ kind: 'segment' }),
    ])
    expect(state.sketch!.machine.grip.drag).toBeNull()
  })

  it('moves an unselected line by a press-drag on its middle, and inserts nothing', () => {
    const { pointer, run } = setup()
    const { state } = run([
      { type: 'drag-start', pointer: pointer({ x: 110, y: 60 }) },
      { type: 'drag', pointer: pointer({ x: 130, y: 60 }) },
      { type: 'drag-end', pointer: pointer({ x: 130, y: 60 }) },
    ])
    expect(xs(state)).toEqual([10, 130, 130, 10])
  })
})

describe('click to move (sketch-mode-grips.md, SMG3, SMG6)', () => {
  const grip = (state: EditSketchState) => state.sketch!.machine.grip
  const corners = (state: EditSketchState) =>
    state.sketch!.machine.session!.chains[0].vertices.map((v) => [v.x, v.y])
  const typed = (field: string, value: string | number | null, commit = false): PdfToolEvent => ({
    type: 'typed',
    input: { field, value, ...(commit ? { commit } : {}) },
  })
  /** The right side selected, then its move grip clicked 0.5 mm (5 px) off its center. */
  const clicked = (pointer: ReturnType<typeof setup>['pointer']): PdfToolEvent[] => [
    { type: 'click', pointer: pointer({ x: 110, y: 35 }) },
    { type: 'click', pointer: pointer({ x: 110.5, y: 60 }) },
  ]
  const start = [
    [10, 10],
    [110, 10],
    [110, 110],
    [10, 110],
  ]

  it('changes nothing on a still click off the center, and places on the next as one undo step', () => {
    const { context, pointer, run } = setup()
    const events = clicked(pointer)
    const following = run(events).state
    expect(corners(following)).toEqual(start)
    expect(following.sketch!.machine.session!.past).toHaveLength(0)
    expect(pdfSketchFollowing(following.sketch!)).toBe(true)
    expect(pdfSketchStatusFields(following.sketch!, context.document)).toContainEqual(
      expect.objectContaining({ field: SKETCH_MODIFY_FIELD, value: 'move' }),
    )
    const placed = run([
      ...events,
      { type: 'move', pointer: pointer({ x: 125.5, y: 60 }) },
      { type: 'click', pointer: pointer({ x: 130.5, y: 60 }) },
    ]).state
    // By the pointer's travel from the press, not to the pointer.
    expect(corners(placed)).toEqual([
      [10, 10],
      [130, 10],
      [130, 110],
      [10, 110],
    ])
    expect(placed.sketch!.machine.session!.past).toHaveLength(1)
    expect(grip(placed).drag).toBeNull()
  })

  it('puts the line back and keeps it selected on Escape, the right-click and Undo', () => {
    for (const cancel of [
      { type: 'escape' } as const,
      typed(PDF_CONTEXT_FIELD, 'open'),
      typed(SKETCH_COMMAND_FIELD, 'undo'),
    ]) {
      const { pointer, run } = setup()
      const { state } = run([
        ...clicked(pointer),
        { type: 'move', pointer: pointer({ x: 130, y: 60 }) },
        cancel,
      ])
      const key = JSON.stringify(cancel)
      expect(corners(state), key).toEqual(start)
      expect(grip(state).drag, key).toBeNull()
      expect(grip(state).selection, key).toEqual([expect.objectContaining({ kind: 'segment' })])
    }
  })

  it('takes a typed distance, and X and Y, while the grip follows', () => {
    const { pointer, run } = setup()
    const moved: PdfToolEvent[] = [
      ...clicked(pointer),
      { type: 'move', pointer: pointer({ x: 120, y: 60 }) },
    ]
    const axis = (state: EditSketchState) => grip(state).drag?.move?.axis
    expect(axis(run(moved).state)).toBe('normal')
    expect(axis(run([...moved, typed(PDF_KEY_FIELD, 'y')]).state)).toBe('y')
    expect(axis(run([...moved, typed(PDF_KEY_FIELD, 'y'), typed(PDF_KEY_FIELD, 'y')]).state)).toBe(
      'xy',
    )
    const { state } = run([...moved, typed(SKETCH_GRIP_MOVE_FIELDS.length, 25, true)])
    expect(corners(state).map(([x]) => x)).toEqual([10, 135, 135, 10])
  })

  it('moves nothing on a double-click whose second click lies a pixel away', () => {
    const { pointer, run } = setup()
    const { state } = run([
      { type: 'click', pointer: pointer({ x: 110, y: 35 }) },
      ...clickEvents(pointer({ x: 110, y: 60 }), 1, 1),
      ...clickEvents(pointer({ x: 110.2, y: 60 }), 2, 2),
    ])
    expect(corners(state)).toEqual(start)
    expect(state.sketch!.machine.session!.past).toHaveLength(0)
    expect(grip(state).drag).toBeNull()
    // The whole loop, as a double-click on a line selects.
    expect(grip(state).selection.length).toBeGreaterThan(1)
  })

  it('puts a following grip back before Redo, a tool and Finish', () => {
    for (const next of [
      typed(SKETCH_COMMAND_FIELD, 'redo'),
      typed(SKETCH_MODE_FIELD, 'chain'),
      typed(PDF_FINISH_FIELD, null),
    ]) {
      const { pointer, run } = setup()
      const { state } = run([
        ...clicked(pointer),
        { type: 'move', pointer: pointer({ x: 130, y: 60 }) },
        next,
      ])
      const key = JSON.stringify(next)
      expect(corners(state), key).toEqual(start)
      expect(grip(state).drag, key).toBeNull()
    }
  })

  it('puts a following node back when a Shift-click adds another', () => {
    const { pointer, run } = setup()
    const { state } = run([
      { type: 'click', pointer: pointer({ x: 10, y: 10 }) },
      { type: 'move', pointer: pointer({ x: 60, y: 30 }) },
      { type: 'click', pointer: { ...pointer({ x: 110, y: 10 }), shift: true } },
    ])
    expect(corners(state)).toEqual(start)
    expect(grip(state).drag).toBeNull()
    expect(grip(state).selection).toHaveLength(2)
  })

  it('only selects with a finger or pen, and with Shift', () => {
    for (const held of [{ pointerType: 'touch' as const }, { shift: true }]) {
      const { pointer, run } = setup()
      const { state } = run([
        { type: 'click', pointer: { ...pointer({ x: 110, y: 10 }), ...held } },
      ])
      expect(grip(state).drag, JSON.stringify(held)).toBeNull()
      expect(grip(state).selection, JSON.stringify(held)).toHaveLength(1)
    }
  })

  it('lines a moved node up with own nodes in the page view only (SMG-D8)', () => {
    const { pointer, run } = setup()
    const snap = { ...DEFAULT_SNAP_SETTINGS, master: true }
    const sample = (p: Point2, visible?: { min: Point2; max: Point2 }) => ({
      ...pointer(p),
      snap,
      ...(visible ? { visible } : {}),
    })
    /** The x of the first corner, carried near x 110 (the far corners' line), clear of every side. */
    const placedAt = (visible?: { min: Point2; max: Point2 }) =>
      corners(
        run([
          { type: 'click', pointer: sample({ x: 10, y: 10 }, visible) },
          { type: 'click', pointer: sample({ x: 109.7, y: 137.3 }, visible) },
        ]).state,
      )[0][0]
    expect(placedAt()).toBe(110)
    // A view of the page's place under the pointer, with no corner in it.
    const { stack } = pointer({ x: 110, y: 137 })
    const near = {
      min: { x: stack.x - 15, y: stack.y - 15 },
      max: { x: stack.x + 15, y: stack.y + 15 },
    }
    expect(placedAt(near)).toBeCloseTo(109.7, 6)
  })
})
