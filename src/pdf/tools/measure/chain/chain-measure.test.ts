import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../../editor/snap/settings'
import type { Point2 } from '../../../../geometry/vec2'
import { markupHistory } from '../../../commands/test-fixtures'
import type { PdfDocument } from '../../../model/document'
import {
  createCalibration,
  createMeasurementMarkup,
  defaultMeasureFormat,
} from '../../../model/factory'
import type { PdfMarkup } from '../../../model/markup'
import { regionFilledArea, REGION_CROSSING_MESSAGE } from '../../../model/region'
import { PDF_SKETCH_LOOK } from '../../../../config/editor-policy'
import { pageToStack, stackPages, stackToPageMm } from '../../../view/page-layout'
import {
  commitMarkupDrafts,
  commitMarkupEdits,
  fixedMarkupAuthor,
  memoryMarkupStyleDefaults,
  PDF_ARC_TOGGLE_FIELD,
  PDF_SPACE_FIELD,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolStep,
} from '../../common'
import {
  assembleLoops,
  LOOP_CROSSES_MESSAGE,
  LOOP_MINIMUM_MESSAGE,
  loopIssue,
  polylengthGeometry,
  reversedChain,
  openChain,
} from './chain-geometry'
import {
  CONTINUE_FLOOR_MESSAGE,
  type ChainMeasureState,
  LINEAR_DETECT_FIELD,
} from './chain-measure'
import { measureChainGripEdit, measureChainGrips, chainContinueHandles } from './grips'
import {
  CHAIN_SWITCH_FIELD,
  chainMeasureStatusRow,
  createPdfChainMeasureTool,
  JUSTIFICATION_FIELD,
  MEASURE_CATEGORIES_FIELD,
  MEASURE_EDGE_TAGS_FIELD,
  MEASURE_TYPE_FIELD,
  memoryChainSwitch,
  memoryJustifications,
  type PdfChainMeasureKind,
} from './index'
import { memoryMeasureTypeMemory, type PdfMeasureTypeMemory } from './measure-tool-common'
import { storageMeasureTypeMemory } from '../dimension/measure-type-memory'
import {
  beginPdfSketch,
  type PdfSketchState,
  pdfSketchClosesFirstLoop,
  reducePdfSketch,
  SKETCH_COMMAND_FIELD,
  SKETCH_MODE_FIELD,
  SKETCH_OFFSET_DISTANCE_FIELD,
  SKETCH_OFFSET_FIELD,
  SKETCH_REGION_MODE_FIELD,
} from '../../../measure/sketch/sketch-session'
import type { PdfMeasureVertex } from '../../../model/measurement'

const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }

function withType(document: PdfDocument, kind: string, id: string, name: string) {
  const base = document.records.measurementTypes.find((t) => t.kind === kind)!
  document.records.measurementTypes.push({
    ...structuredClone(base),
    id,
    name,
    subject: name,
    style: { ...base.style, strokeColor: '#0000ff' },
  })
}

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
  const click = (p: Point2, pageId?: string): PdfToolEvent => ({
    type: 'click',
    pointer: at(p, pageId),
  })
  const move = (p: Point2): PdfToolEvent => ({ type: 'move', pointer: at(p) })
  return { context, at, click, move }
}

function run(
  kind: PdfChainMeasureKind,
  events: PdfToolEvent[],
  context: PdfToolContext,
  options: Parameters<typeof createPdfChainMeasureTool>[1] = {},
) {
  const memory: PdfMeasureTypeMemory = options.memory ?? memoryMeasureTypeMemory()
  // Linear's click-by-click drawing (a Continue run's) unless a test asks for the session.
  const tool = createPdfChainMeasureTool(kind, {
    plain: kind === 'measure-polylength',
    ...options,
    memory,
  })
  let state: ChainMeasureState = tool.begin(context)
  const steps: PdfToolStep<ChainMeasureState>[] = []
  for (const event of events) {
    const step = tool.reduce(state, event, context)
    steps.push(step)
    state = step.state
  }
  return {
    state,
    steps,
    tool,
    memory,
    commits: steps.flatMap((s) => s.commit ?? []),
    edits: steps.flatMap((s) => s.edits ?? []),
  }
}

const square = [
  { x: 10, y: 10 },
  { x: 50, y: 10 },
  { x: 50, y: 50 },
  { x: 10, y: 50 },
]

describe('chain geometry and validation', () => {
  it('needs three points or a bend to close, and refuses a crossing outline', () => {
    expect(loopIssue(square.slice(0, 2))).toBe(LOOP_MINIMUM_MESSAGE)
    expect(
      loopIssue([
        { x: 0, y: 0, bulge: 1 },
        { x: 10, y: 0, bulge: 1 },
      ]),
    ).toBeNull()
    expect(
      loopIssue([
        { x: 0, y: 0 },
        { x: 10, y: 10 },
        { x: 10, y: 0 },
        { x: 0, y: 10 },
      ]),
    ).toBe(LOOP_CROSSES_MESSAGE)
    expect(loopIssue(square)).toBeNull()
  })

  it('keeps the loops as drawn; nesting by depth gives the filled area (A5)', () => {
    const hole = [
      { x: 20, y: 20 },
      { x: 30, y: 20 },
      { x: 30, y: 30 },
    ]
    const result = assembleLoops([hole, square])
    expect(result.status).toBe('valid')
    if (result.status !== 'valid') return
    expect(result.geometry.loops).toEqual([hole, square])
    expect(regionFilledArea(result.geometry.loops)).toBeCloseTo(1600 - 50, 6)
  })

  it('accepts separate outlines and refuses overlapping loops', () => {
    const outside = [
      { x: 60, y: 60 },
      { x: 70, y: 60 },
      { x: 70, y: 70 },
    ]
    const apart = assembleLoops([square, outside])
    expect(apart.status).toBe('valid')
    if (apart.status === 'valid')
      expect(regionFilledArea(apart.geometry.loops)).toBeCloseTo(1650, 6)
    const a = [
      { x: 15, y: 15 },
      { x: 30, y: 15 },
      { x: 30, y: 30 },
      { x: 15, y: 30 },
    ]
    const b = a.map((p) => ({ x: p.x + 5, y: p.y + 5 }))
    expect(assembleLoops([square, a, b])).toEqual({
      status: 'invalid',
      issues: [REGION_CROSSING_MESSAGE],
    })
  })

  it('reverses a chain with its bulges and repeats the first point of a closed polylength', () => {
    const chain = [
      { x: 0, y: 0, bulge: 0.5 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ]
    expect(reversedChain(chain)).toEqual([
      { x: 10, y: 10 },
      { x: 10, y: 0, bulge: -0.5 },
      { x: 0, y: 0 },
    ])
    expect(reversedChain(reversedChain(chain))).toEqual(chain)
    expect(polylengthGeometry(chain, true)?.points.at(-1)).toEqual({ x: 0, y: 0 })
    expect(polylengthGeometry(chain.slice(0, 1))).toBeNull()
  })
})

describe('Area, Perimeter and Polylength tools', () => {
  it('closes an area on its first point and commits a measurement of the Default type', async () => {
    const { context, click } = setup()
    const { commits, state } = run(
      'measure-area',
      [...square.map((p) => click(p)), click(square[0])],
      context,
    )
    expect(commits).toHaveLength(1)
    const draft = commits[0]
    expect(draft.kind).toBe('measure-area')
    expect(draft.geometry).toEqual({ loops: [square] })
    expect(draft.measurement?.typeId).toBe('default-measure-area')
    expect(draft.subject).toBe('Area')
    // The close saved it (S6): the tool stays armed with a fresh session, Line drawing.
    expect(state.sketch?.machine.session?.chains).toEqual([])
    expect(state.sketch?.machine.tool).toBe('chain')
    // The draft commits as a valid measurement markup in one step.
    const history = markupHistory()
    const result = await commitMarkupDrafts(
      {
        history: () => history,
        author: fixedMarkupAuthor('Ann'),
        styles: memoryMarkupStyleDefaults(),
        now: () => '2026-10-12T00:00:00.000Z',
        newId: () => 'm1',
      },
      commits,
    )
    expect(result.status).toBe('committed')
    const markup = history.document.records.markups[0] as PdfMarkup & { typeId: string }
    expect(markup.typeId).toBe('default-measure-area')
  })

  it('closes a perimeter with Enter, refuses too few points and a crossing outline', () => {
    const { context, click } = setup()
    const enter: PdfToolEvent = { type: 'enter' }
    const ok = run(
      'measure-perimeter',
      [...square.slice(0, 3).map((p) => click(p)), enter],
      context,
    )
    expect(ok.commits[0]?.geometry).toEqual({ loops: [square.slice(0, 3)] })
    const few = run('measure-perimeter', [click(square[0]), click(square[1]), enter], context)
    expect(few.commits).toHaveLength(0)
    // The session keeps the two points as an open line and its Finish says why it cannot.
    const fewRow = chainMeasureStatusRow(few.state, context.document)
    expect(fewRow.accept?.disabledReason).toBeTruthy()
    const crossing = run(
      'measure-area',
      [
        click({ x: 0, y: 0 }),
        click({ x: 20, y: 20 }),
        click({ x: 20, y: 0 }),
        click({ x: 0, y: 20 }),
        enter,
      ],
      context,
    )
    expect(crossing.commits).toHaveLength(0)
    // The outline is kept in the session to be fixed, and Finish says why it cannot.
    expect(crossing.state.sketch?.machine.session?.chains).toHaveLength(1)
    expect(chainMeasureStatusRow(crossing.state, context.document).accept?.disabledReason).toMatch(
      /cross/,
    )
  })

  it('ends a polylength open with Enter, Escape or a double-click; a typed length fixes a point', () => {
    const { context, click, move } = setup()
    const enter = run(
      'measure-polylength',
      [click(square[0]), click(square[1]), click(square[2]), { type: 'enter' }],
      context,
    )
    expect(enter.commits[0]?.geometry).toEqual({ points: square.slice(0, 3) })
    const escape = run(
      'measure-polylength',
      [click(square[0]), click(square[1]), { type: 'escape' }],
      context,
    )
    expect(escape.commits[0]?.geometry).toEqual({ points: square.slice(0, 2) })
    const typed = run(
      'measure-polylength',
      [
        click({ x: 10, y: 10 }),
        move({ x: 40, y: 10 }),
        { type: 'typed', input: { field: 'length', value: 25, commit: true } },
        { type: 'enter' },
      ],
      context,
    )
    const points = (typed.commits[0].geometry as { points: Point2[] }).points
    expect(points[1].x).toBeCloseTo(35, 6)
    expect(points[1].y).toBeCloseTo(10, 6)
  })

  it('offers Remove last point in the bar as the step-back command (CL12)', () => {
    const { context, click } = setup()
    const button = (events: PdfToolEvent[]) =>
      chainMeasureStatusRow(
        run('measure-polylength', events, context).state,
        context.document,
      ).row?.fields.find((field) => 'field' in field && field.field === 'chain.stepBack')
    expect(button([])).toMatchObject({ kind: 'button', disabledReason: 'No point placed yet' })
    const placed = button([click(square[0]), click(square[1])])
    expect(placed).toMatchObject({ kind: 'button', command: { run: 'step-back' } })
    expect(placed).not.toHaveProperty('disabledReason')
  })

  it('draws a Linear segment by press-drag-release, continuing from the last point (PSL-5)', () => {
    const { context, at, click } = setup()
    const drag = (from: Point2, to: Point2): PdfToolEvent[] => [
      { type: 'drag-start', pointer: at(from) },
      { type: 'drag', pointer: at(to) },
      { type: 'drag-end', pointer: at(to) },
    ]
    const dragged = run(
      'measure-polylength',
      [
        ...drag(square[0], square[1]),
        // Pressed anywhere, the next segment starts from the last point.
        ...drag({ x: 90, y: 90 }, square[2]),
        click(square[3]),
        { type: 'enter' },
      ],
      context,
    )
    expect(dragged.commits[0]?.geometry).toEqual({ points: square })
    expect(dragged.commits[0]?.pageId).toBe('page-1')
    // Escape during a drag drops only that segment; the run goes on.
    const escaped = run(
      'measure-polylength',
      [
        ...drag(square[0], square[1]),
        { type: 'drag-start', pointer: at(square[1]) },
        { type: 'drag', pointer: at(square[2]) },
        { type: 'escape' },
        { type: 'drag-end', pointer: at(square[2]) },
      ],
      context,
    )
    expect(escaped.commits).toHaveLength(0)
    expect(escaped.steps.some((step) => step.done)).toBe(false)
    expect(escaped.state.draw.line.vertices.map((v) => ({ x: v.x, y: v.y }))).toEqual(
      square.slice(0, 2),
    )
  })

  it('with Chain off makes a single-segment Linear of every two clicks and stays armed (A13)', () => {
    const { context, click } = setup()
    const chainMemory = memoryChainSwitch(true)
    const off = run(
      'measure-polylength',
      [
        { type: 'typed', input: { field: CHAIN_SWITCH_FIELD, value: false } },
        click(square[0]),
        click(square[1]),
        click(square[2]),
        click(square[3]),
      ],
      context,
      { chainMemory },
    )
    expect(off.commits.map((draft) => draft.geometry)).toEqual([
      { points: square.slice(0, 2) },
      { points: square.slice(2, 4) },
    ])
    expect(off.steps.some((step) => step.done)).toBe(false)
    expect(chainMemory.get()).toBe(false)
    // The switch is remembered: the next run starts with Chain off; on, the path continues.
    const tool = createPdfChainMeasureTool('measure-polylength', {
      memory: memoryMeasureTypeMemory(),
      chainMemory,
    })
    expect(tool.begin(context).chain).toBe(false)
    const on = run(
      'measure-polylength',
      [click(square[0]), click(square[1]), click(square[2])],
      context,
      {
        chainMemory: memoryChainSwitch(true),
      },
    )
    expect(on.commits).toEqual([])
    const row = tool.statusRow!(tool.begin(context), { document: context.document } as never, null)
    expect(row?.title).toBe('Linear')
    expect(row?.keys).toBe('LI')
    expect(
      row?.row?.fields.some((field) => 'field' in field && field.field === CHAIN_SWITCH_FIELD),
    ).toBe(true)
  })

  it('draws an arc segment as a bulge and a rectangle as a closed outline', () => {
    const { context, click } = setup()
    const arc = run(
      'measure-polylength',
      [
        click({ x: 10, y: 10 }),
        { type: 'typed', input: { field: 'measure.mode', value: 'arc' } },
        click({ x: 30, y: 10 }),
        click({ x: 20, y: 0 }),
        { type: 'enter' },
      ],
      context,
    )
    const points = (arc.commits[0].geometry as { points: { bulge?: number }[] }).points
    expect(points).toHaveLength(2)
    // Through the point below the chord: a half circle bulging right of start → end (positive).
    expect(points[0].bulge).toBeCloseTo(1, 6)
    const rect = run(
      'measure-polylength',
      [
        { type: 'typed', input: { field: 'measure.mode', value: 'rectangle' } },
        click({ x: 10, y: 10 }),
        click({ x: 40, y: 30 }),
      ],
      context,
    )
    // A closed Linear repeats its first point.
    expect((rect.commits[0].geometry as { points: Point2[] }).points).toHaveLength(5)
    // Rectangle is refused once a chain is started.
    const refused = run(
      'measure-polylength',
      [
        click({ x: 10, y: 10 }),
        { type: 'typed', input: { field: 'measure.mode', value: 'rectangle' } },
      ],
      context,
    )
    expect(refused.state.draw.mode).toBe('line')
    expect(refused.state.error).toMatch(/rectangle/)
  })

  it('takes the Type field, remembers it per document and kind, and uses a Create Similar seed', () => {
    const document = structuredClone(markupHistory().document)
    withType(document, 'measure-area', 'slab', 'Slab area')
    const { context, click } = setup(document)
    const memory = memoryMeasureTypeMemory()
    const first = run(
      'measure-area',
      [
        { type: 'typed', input: { field: 'measure.type', value: 'slab' } },
        ...square.map((p) => click(p)),
        click(square[0]),
      ],
      context,
      { memory },
    )
    expect(first.commits[0]?.measurement?.typeId).toBe('slab')
    expect(first.commits[0]?.style.strokeColor).toBe('#0000ff')
    expect(first.commits[0]?.subject).toBe('Slab area')
    expect(memory.read('doc-1', 'measure-area')).toBe('slab')
    // The next run starts with the remembered type.
    const next = run('measure-area', [], context, { memory })
    expect(next.state.setup.typeId).toBe('slab')
    // A Create Similar run takes its seed and does not change the memory.
    const similar = run(
      'measure-area',
      [...square.map((p) => click(p)), click(square[0])],
      context,
      { memory, seed: { typeId: 'default-measure-area', label: 'Room' } },
    )
    expect(similar.commits[0]?.measurement).toMatchObject({
      typeId: 'default-measure-area',
      label: 'Room',
    })
    expect(memory.read('doc-1', 'measure-area')).toBe('slab')
  })

  it('continues a polylength from its start as one edit of the same markup', () => {
    const markup = createMeasurementMarkup(
      markupHistory().document,
      {
        kind: 'measure-polylength',
        pageId: 'page-1',
        geometry: { points: [square[0], square[1]] },
        author: 'Ann',
      },
      () => 'p1',
    )
    const history = markupHistory([markup as PdfMarkup])
    const { context, click } = setup(history.document)
    const { edits, commits } = run(
      'measure-polylength',
      [click({ x: 10, y: 80 }), { type: 'enter' }],
      context,
      { continueFrom: { markupId: 'p1', end: 'start' } },
    )
    expect(commits).toHaveLength(0)
    expect(edits).toEqual([
      { id: 'p1', geometry: { points: [{ x: 10, y: 80 }, square[0], square[1]] } },
    ])
    const result = commitMarkupEdits(
      {
        history: () => history,
        author: fixedMarkupAuthor('A'),
        styles: memoryMarkupStyleDefaults(),
      },
      edits,
    )
    expect(result.status).toBe('committed')
    expect(history.document.records.markups[0].geometry).toEqual(edits[0].geometry)
  })

  it('previews the rubber band and the measurement it would make', () => {
    const { context, click, move } = setup()
    const { state, tool } = run(
      'measure-polylength',
      [click(square[0]), click(square[1]), move(square[2])],
      context,
    )
    const preview = tool.preview(state, context)!
    expect(preview.drafts.map((d) => d.kind)).toEqual(['polyline', 'measure-polylength'])
    expect(preview.measurements.map((m) => m.field)).toEqual(['length', 'angle'])
  })
})

describe('chain measurement grips', () => {
  it('moves outer and cutout corners and offers Continue handles on a polylength', () => {
    const history = markupHistory()
    const area = createMeasurementMarkup(
      history.document,
      {
        kind: 'measure-area',
        pageId: 'page-1',
        geometry: {
          loops: [
            square,
            [
              { x: 20, y: 20 },
              { x: 30, y: 20 },
              { x: 30, y: 30 },
            ],
          ],
        },
        author: 'Ann',
      },
      () => 'a1',
    ) as PdfMarkup
    expect(measureChainGrips(area).map((g) => g.key)).toEqual([
      'vertex-0',
      'vertex-1',
      'vertex-2',
      'vertex-3',
      'cutout-0-0',
      'cutout-0-1',
      'cutout-0-2',
    ])
    const edited = measureChainGripEdit(area, 'cutout-0-2', { x: 25, y: 35 }) as {
      loops: Point2[][]
    }
    expect(edited.loops[1][2]).toEqual({ x: 25, y: 35 })
    expect(measureChainGripEdit(area, 'vertex-9', { x: 0, y: 0 })).toBeNull()
    // A varying area keeps what else it saves: without its fields, the funnel refuses its values.
    const varying = {
      ...area,
      geometry: {
        ...area.geometry,
        varyingFieldIds: ['d'],
        folds: [{ a: { x: 0, y: 0 }, b: { x: 1, y: 1 } }],
      },
    } as typeof area
    expect(measureChainGripEdit(varying, 'vertex-0', { x: 1, y: 2 })).toMatchObject({
      varyingFieldIds: ['d'],
      folds: [{ a: { x: 0, y: 0 }, b: { x: 1, y: 1 } }],
    })
    const line = createMeasurementMarkup(
      history.document,
      {
        kind: 'measure-polylength',
        pageId: 'page-1',
        geometry: { points: [square[0], square[1]] },
        author: 'Ann',
      },
      () => 'l1',
    ) as PdfMarkup
    const handles = chainContinueHandles(line, 1)
    expect(handles.map((h) => h.end)).toEqual(['start', 'end'])
    expect(handles[1].at.x).toBeGreaterThan(50)
  })
})

describe('type memory', () => {
  it('keeps the last type per document and kind in storage (auxx-pdf-measure-types v1)', () => {
    const store = new Map<string, string>()
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    }
    const memory = storageMeasureTypeMemory(() => storage)
    memory.rememberDimensionKind('measure-angle')
    memory.write('doc-1', 'measure-area', 'slab')
    memory.write('doc-2', 'measure-area', 'other')
    expect(memory.read('doc-1', 'measure-area')).toBe('slab')
    expect(memory.read('doc-1', 'measure-perimeter')).toBeNull()
    const stored = JSON.parse(store.get('auxx-pdf-measure-types')!)
    expect(stored.version).toBe(1)
    // One stored shape for every measure tool: the chain tools keep the Measure tool's last Kind.
    expect(stored.lastDimensionKind).toBe('measure-angle')
  })
})

describe('step back and forward while drawing (pdf-drawing-step-back.md, B3 to B10)', () => {
  const back: PdfToolEvent = { type: 'step-back' }
  const forward: PdfToolEvent = { type: 'step-forward' }
  const mode = (value: string): PdfToolEvent => ({
    type: 'typed',
    input: { field: 'measure.mode', value },
  })
  const placed = (state: ChainMeasureState) =>
    state.draw.line.vertices.map((v) => ({
      x: v.x,
      y: v.y,
      ...(v.curve ? { curve: v.curve } : {}),
    }))

  it('takes no steps with nothing placed, so Undo reaches the document', () => {
    const { context, move } = setup()
    const idle = run('measure-polylength', [move(square[0])], context)
    expect(idle.tool.steps?.(idle.state)).toEqual({ back: false, forward: false })
    const stepped = run('measure-polylength', [move(square[0]), back, forward], context)
    expect(stepped.state.draw).toBe(stepped.steps[0].state.draw)
    expect(stepped.state.pageId).toBeNull()
    // An Area always sketches (S5): the session has its own undo.
    const sketched = run('measure-area', [], context)
    expect(sketched.tool.steps?.(sketched.state)).toEqual({ back: false, forward: false })
  })

  it('removes the last point of a Linear and puts it back as it was', () => {
    const { context, click, move } = setup()
    const drawn = run(
      'measure-polylength',
      [click(square[0]), click(square[1]), click(square[2]), move(square[3])],
      context,
    )
    const { tool } = drawn
    expect(tool.steps?.(drawn.state)).toEqual({ back: true, forward: false })
    expect(chainMeasureStatusRow(drawn.state, context.document).prompt).toBe(
      'Click the next point. Enter or double-click finishes. Backspace removes the last point.',
    )
    const one = tool.reduce(drawn.state, back, context)
    expect(one.commit ?? one.edits ?? one.done).toBeUndefined()
    expect(placed(one.state)).toEqual(square.slice(0, 2))
    expect(one.state.pageId).toBe('page-1')
    expect(tool.steps?.(one.state)).toEqual({ back: true, forward: true })
    // The rubber band runs from the new last point to the cursor.
    expect(tool.preview(one.state, context)?.drafts[0].geometry).toEqual({
      points: [square[0], square[1], square[3]],
    })
    const again = tool.reduce(one.state, forward, context).state
    expect(again.draw.line.vertices).toEqual(drawn.state.draw.line.vertices)
    expect(tool.steps?.(again)).toEqual({ back: true, forward: false })
    const finished = tool.reduce(again, { type: 'enter' }, context)
    expect(finished.commit?.[0].geometry).toEqual({ points: square.slice(0, 3) })
  })

  it('forgets the removed points at the next placed point, a mode change and the end of the run', () => {
    const { context, click } = setup()
    const three = [click(square[0]), click(square[1]), click(square[2]), back]
    const point = run('measure-polylength', [...three, click(square[3]), forward], context)
    expect(point.tool.steps?.(point.state)).toEqual({ back: true, forward: false })
    expect(placed(point.state)).toEqual([square[0], square[1], square[3]])
    const arc = run('measure-polylength', [...three, mode('arc'), forward], context)
    expect(arc.tool.steps?.(arc.state)).toEqual({ back: true, forward: false })
    expect(placed(arc.state)).toHaveLength(2)
    const ended = run('measure-polylength', [...three, { type: 'enter' }, forward], context)
    expect(ended.commits[0].geometry).toEqual({ points: square.slice(0, 2) })
    expect(ended.tool.steps?.(ended.state)).toEqual({ back: false, forward: false })
  })

  it('holds its first point in a sketch too, so the page cannot change under it (STV-4)', () => {
    const { context, click } = setup()
    const idle = run('measure-area', [], context)
    expect(idle.tool.busy(idle.state)).toBe(false)
    const first = run('measure-area', [click(square[0])], context)
    expect(first.state.sketch).not.toBeNull()
    expect(first.tool.busy(first.state)).toBe(true)
  })

  it('empties the run at the first point: the page is free and the tool stays armed (B6)', () => {
    const { context, click } = setup()
    const { state, steps, tool } = run('measure-polylength', [click(square[0]), back], context)
    expect(steps.at(-1)?.done).toBeUndefined()
    expect(tool.busy(state)).toBe(false)
    expect(state.pageId).toBeNull()
    expect(tool.steps?.(state)).toEqual({ back: false, forward: true })
    // The next run may start on another page.
    const other = tool.reduce(state, click({ x: 20, y: 20 }, 'page-2'), context).state
    expect(other.pageId).toBe('page-2')
    expect(tool.steps?.(other)).toEqual({ back: true, forward: false })
    // Or the point comes back on its page.
    const restored = tool.reduce(state, forward, context).state
    expect(restored.pageId).toBe('page-1')
    expect(placed(restored)).toEqual([square[0]])
  })

  it('reads the cursor on the page a point comes back to, when it moved to another page', () => {
    const { context, click, at } = setup()
    const away: PdfToolEvent = { type: 'move', pointer: at({ x: 20, y: 20 }, 'page-2') }
    const { state, tool } = run('measure-polylength', [click(square[0]), back, away], context)
    expect(state.hover?.page.pageId).toBe('page-2')
    const restored = tool.reduce(state, forward, context).state
    expect(restored.pageId).toBe('page-1')
    expect(restored.hover?.page.pageId).toBe('page-1')
    // The rubber band runs from the point to the cursor in the page's own mm, at once.
    const cursor = stackToPageMm(context.stack.byId.get('page-1')!, away.pointer.stack)
    const rubber = tool.preview(restored, context)?.drafts[0].geometry as { points: Point2[] }
    expect(rubber.points[0]).toEqual(square[0])
    expect(rubber.points[1].x).toBeCloseTo(cursor.x, 6)
    expect(rubber.points[1].y).toBeCloseTo(cursor.y, 6)
  })

  it('clears a held typed value before any point', () => {
    const { context, click, move } = setup()
    const typed = run(
      'measure-polylength',
      [
        click(square[0]),
        click(square[1]),
        move(square[2]),
        { type: 'typed', input: { field: 'length', value: 25 } },
        back,
      ],
      context,
    )
    expect(typed.state.draw.line.typed).toEqual({})
    expect(placed(typed.state)).toEqual(square.slice(0, 2))
    expect(typed.tool.steps?.(typed.state).forward).toBe(false)
  })

  it('Arc mode: the picked end first, then the last arc with the bulge before it', () => {
    const { context, click } = setup()
    const arcEvents = [
      click(square[0]),
      mode('arc'),
      click({ x: 30, y: 10 }),
      click({ x: 20, y: 0 }),
    ]
    // One arc, then Line again: Arc is picked once more for the next end.
    const once = run('measure-polylength', arcEvents, context)
    expect(once.state.draw.mode).toBe('line')
    const drawn = run(
      'measure-polylength',
      [...arcEvents, mode('arc'), click({ x: 50, y: 10 })],
      context,
    )
    const { tool } = drawn
    expect(placed(drawn.state)[0].curve).toMatchObject({ kind: 'arc' })
    expect(drawn.state.draw.arc.end).toEqual({ x: 50, y: 10 })
    const end = tool.reduce(drawn.state, back, context).state
    expect(end.draw.arc.end).toBeNull()
    expect(placed(end)).toHaveLength(2)
    const arc = tool.reduce(end, back, context).state
    expect(placed(arc)).toEqual([square[0]])
    expect(arc.draw.arc.start).toEqual(square[0])
    // Forward twice: the arc, then the picked end.
    const arcBack = tool.reduce(arc, forward, context).state
    expect(arcBack.draw.line.vertices).toEqual(end.draw.line.vertices)
    expect(arcBack.draw.arc.start).toEqual({ x: 30, y: 10 })
    const endBack = tool.reduce(arcBack, forward, context).state
    expect(endBack.draw.arc.end).toEqual({ x: 50, y: 10 })
    expect(tool.steps?.(endBack)).toEqual({ back: true, forward: false })
    // An arc started without a chain: its end, then its start, and the run is empty.
    const own = run(
      'measure-polylength',
      [mode('arc'), click(square[0]), click(square[1])],
      context,
    )
    const start = tool.reduce(tool.reduce(own.state, back, context).state, back, context).state
    expect(start.draw.arc.start).toBeNull()
    expect(start.pageId).toBeNull()
    expect(tool.busy(start)).toBe(false)
    expect(tool.reduce(start, forward, context).state.draw.arc.start).toEqual(square[0])
  })

  it('removes an arc of more than a half circle whole', () => {
    const { context, click } = setup()
    // Through a point far above the chord: two saved segments.
    const drawn = run(
      'measure-polylength',
      [click(square[0]), mode('arc'), click({ x: 30, y: 10 }), click({ x: 20, y: 60 })],
      context,
    )
    expect(placed(drawn.state)).toHaveLength(3)
    const removed = drawn.tool.reduce(drawn.state, back, context).state
    expect(placed(removed)).toEqual([square[0]])
    const again = drawn.tool.reduce(removed, forward, context).state
    expect(again.draw.line.vertices).toEqual(drawn.state.draw.line.vertices)
  })

  it('Rectangle mode: the first corner', () => {
    const { context, click, move } = setup()
    const corner = run(
      'measure-polylength',
      [mode('rectangle'), click(square[0]), move(square[2])],
      context,
    )
    const { tool } = corner
    expect(tool.steps?.(corner.state)).toEqual({ back: true, forward: false })
    expect(chainMeasureStatusRow(corner.state, context.document).prompt).toMatch(
      /Backspace removes the first corner\.$/,
    )
    const removed = tool.reduce(corner.state, back, context).state
    expect(removed.draw.rect.first).toBeNull()
    expect(removed.pageId).toBeNull()
    expect(tool.steps?.(removed)).toEqual({ back: false, forward: true })
    const again = tool.reduce(removed, forward, context).state
    expect(again.draw.rect.first).toEqual(square[0])
    expect(again.pageId).toBe('page-1')
    const closed = tool.reduce(again, click(square[2]), context)
    expect((closed.commit![0].geometry as { points: Point2[] }).points).toHaveLength(5)
  })

  it('stops at the points a continued Linear had, with a message (B7)', () => {
    const markup = createMeasurementMarkup(
      markupHistory().document,
      {
        kind: 'measure-polylength',
        pageId: 'page-1',
        geometry: { points: [square[0], square[1]] },
        author: 'Ann',
      },
      () => 'p1',
    )
    const { context, click } = setup(markupHistory([markup as PdfMarkup]).document)
    const options = { continueFrom: { markupId: 'p1', end: 'end' as const } }
    const begun = run('measure-polylength', [], context, options)
    const { tool } = begun
    // Undo goes to the run, which answers at its floor.
    expect(tool.steps?.(begun.state)).toEqual({ back: true, forward: false })
    const prompt = (state: ChainMeasureState) =>
      chainMeasureStatusRow(state, context.document).prompt
    expect(prompt(begun.state)).toBe('Click the next point. Enter or double-click finishes.')
    const added = tool.reduce(begun.state, click(square[2]), context).state
    expect(prompt(added)).toMatch(/Backspace removes the last point\.$/)
    const removed = tool.reduce(added, back, context)
    expect(removed.error).toBeUndefined()
    expect(placed(removed.state)).toEqual(square.slice(0, 2))
    const floor = tool.reduce(removed.state, back, context)
    expect(floor.error).toBe(CONTINUE_FLOOR_MESSAGE)
    expect(floor.state.error).toBe(CONTINUE_FLOOR_MESSAGE)
    expect(placed(floor.state)).toEqual(square.slice(0, 2))
    expect(floor.state.pageId).toBe('page-1')
    expect(floor.state.continuing?.markupId).toBe('p1')
    // The removed point is still held.
    const again = tool.reduce(floor.state, forward, context).state
    const finished = tool.reduce(again, { type: 'enter' }, context)
    expect(finished.edits).toEqual([{ id: 'p1', geometry: { points: square.slice(0, 3) } }])
  })

  it('ignores the second press of a double-click on the last point; double-click finishes', () => {
    const { context, click } = setup()
    const second: PdfToolEvent = { ...click(square[2]), detail: 2 } as PdfToolEvent
    const { steps, commits } = run(
      'measure-polylength',
      [click(square[0]), click(square[1]), click(square[2]), second, { type: 'double-click' }],
      context,
    )
    expect(steps[3].error).toBeUndefined()
    expect(steps[3].state.draw.line.vertices).toHaveLength(3)
    expect(commits.map((c) => c.geometry)).toEqual([{ points: square.slice(0, 3) }])
  })

  it('places nothing on the second press of the host’s count, a hair off the first (B9)', () => {
    const { context, click } = setup()
    const near = { x: square[2].x + 0.002, y: square[2].y - 0.002 }
    const second = { ...click(near), detail: 2, presses: 2 } as PdfToolEvent
    const { steps, commits } = run(
      'measure-polylength',
      [click(square[0]), click(square[1]), click(square[2]), second, { type: 'double-click' }],
      context,
    )
    expect(steps[3].state.draw.line.vertices).toHaveLength(3)
    expect(commits.map((c) => c.geometry)).toEqual([{ points: square.slice(0, 3) }])
  })

  it('leaves Escape as it was: it finishes and saves what can be kept (B4)', () => {
    const { context, click } = setup()
    const { commits } = run(
      'measure-polylength',
      [click(square[0]), click(square[1]), click(square[2]), back, { type: 'escape' }],
      context,
    )
    expect(commits.map((c) => c.geometry)).toEqual([{ points: square.slice(0, 2) }])
  })
})

describe('Linear band justification (pdf-linear-justification.md, J3 to J5)', () => {
  function bandDocument(
    justification?: 'left' | 'right',
    document: PdfDocument = markupHistory().document,
  ) {
    withType(document, 'measure-polylength', 'wall', 'Wall')
    const wall = document.records.measurementTypes.find((t) => t.id === 'wall')!
    wall.drawAs = 'band'
    wall.thicknessMm = 200
    if (justification) wall.justification = justification
    withType(document, 'measure-polylength', 'beam', 'Beam')
    const beam = document.records.measurementTypes.find((t) => t.id === 'beam')!
    beam.drawAs = 'band'
    beam.thicknessMm = 100
    return document
  }
  const space: PdfToolEvent = { type: 'typed', input: { field: PDF_SPACE_FIELD, value: true } }
  const shiftSpace: PdfToolEvent = { ...space, shift: true }
  const justificationOf = (state: ChainMeasureState, context: PdfToolContext) =>
    chainMeasureStatusRow(state, context.document).row?.fields.find(
      (f) => 'field' in f && f.field === JUSTIFICATION_FIELD,
    )

  describe('the band in the session while drawing', () => {
    /** The run's preview in a session on a page at 1:50: the Wall type is 4 paper mm wide. */
    function drawing(
      events: (kit: ReturnType<typeof setup>) => PdfToolEvent[],
      typeId = 'wall',
      calibrated = true,
    ) {
      const document = bandDocument()
      if (calibrated)
        document.records.calibrations.push(
          createCalibration(
            {
              pageId: 'page-1',
              ratio: 50,
              source: { kind: 'preset', presetId: 'fifty' },
              format: defaultMeasureFormat('metric'),
            },
            () => 'scale-1',
          ),
        )
      const kit = setup(document)
      const { state, tool } = run('measure-polylength', events(kit), kit.context, {
        plain: false,
        seed: { typeId },
      })
      return tool.preview(state, kit.context)!
    }
    const boxOf = (rings: readonly (readonly Point2[])[]) => {
      const points = rings.flat()
      const xs = points.map((p) => p.x)
      const ys = points.map((p) => p.y)
      return {
        minX: Math.min(...xs),
        maxX: Math.max(...xs),
        minY: Math.min(...ys),
        maxY: Math.max(...ys),
      }
    }

    it('fills the width around the running line, under the pink line', () => {
      const preview = drawing(({ click, move }) => [
        click({ x: 10, y: 10 }),
        move({ x: 50, y: 10 }),
      ])
      expect(preview.fills).toHaveLength(1)
      expect(preview.fills![0]).toMatchObject({
        color: PDF_SKETCH_LOOK.fill,
        opacity: PDF_SKETCH_LOOK.fillOpacity,
      })
      expect(boxOf(preview.fills![0].rings)).toEqual({ minX: 10, maxX: 50, minY: 8, maxY: 12 })
      const pen = preview.drafts.find((draft) => draft.kind === 'polyline')!
      expect(pen.style.strokeColor).toBe(PDF_SKETCH_LOOK.line)
    })

    it('fills each segment on its own', () => {
      const preview = drawing(({ click, move }) => [
        click({ x: 10, y: 10 }),
        click({ x: 50, y: 10 }),
        move({ x: 50, y: 50 }),
      ])
      expect(preview.fills).toHaveLength(2)
    })

    it('fills the side the justification gives, following Space and Shift+Space', () => {
      const sideOf = (steps: PdfToolEvent[]) =>
        boxOf(
          drawing(({ click, move }) => [click({ x: 10, y: 10 }), ...steps, move({ x: 50, y: 10 })])
            .fills![0].rings,
        )
      const one = sideOf([space])
      const other = sideOf([space, shiftSpace])
      expect(one.maxY - one.minY).toBeCloseTo(4)
      expect(other.maxY - other.minY).toBeCloseTo(4)
      // One face on the line, the band on opposite sides of it.
      const [above, below] = one.minY < 10 ? [one, other] : [other, one]
      expect(above).toMatchObject({ minY: 6, maxY: 10 })
      expect(below).toMatchObject({ minY: 10, maxY: 14 })
    })

    it('shows the line alone for a Line condition or without a scale', () => {
      const events = ({ click, move }: ReturnType<typeof setup>) => [
        click({ x: 10, y: 10 }),
        move({ x: 50, y: 10 }),
      ]
      expect(drawing(events, 'wall', false).fills).toBeUndefined()
      const plain = bandDocument().records.measurementTypes.find(
        (type) => type.kind === 'measure-polylength' && type.drawAs !== 'band',
      )!
      expect(drawing(events, plain.id).fills).toBeUndefined()
    })
  })

  it('hides the field and ignores Space for a Line condition', () => {
    const { context, click } = setup(bandDocument())
    const line = run(
      'measure-polylength',
      [space, click(square[0]), click(square[1]), { type: 'enter' }],
      context,
      { justificationMemory: memoryJustifications() },
    )
    expect(line.tool.space?.(line.state)).toBe(false)
    expect(justificationOf(line.state, context)).toBeUndefined()
    expect(line.commits[0].geometry).toEqual({ points: square.slice(0, 2) })
    expect(line.commits[0].measurement?.overrides).toEqual({})
  })

  it('steps Left, Center, Right with Space, swaps with Shift+Space, and saves the override', () => {
    const { context, click } = setup(bandDocument())
    const options = { seed: { typeId: 'wall' }, justificationMemory: memoryJustifications() }
    const steps = run('measure-polylength', [space], context, options)
    expect(steps.tool.space?.(steps.state)).toBe(true)
    expect(steps.state.justification).toBe('right')
    expect(justificationOf(steps.state, context)).toMatchObject({ value: 'right' })
    expect(run('measure-polylength', [space, space], context, options).state.justification).toBe(
      'left',
    )
    expect(
      run('measure-polylength', [space, space, space], context, options).state.justification,
    ).toBe('center')
    expect(run('measure-polylength', [shiftSpace], context, options).state.justification).toBe(
      'center',
    )
    const drawn = run(
      'measure-polylength',
      [space, shiftSpace, click(square[0]), click(square[1]), { type: 'enter' }],
      context,
      options,
    )
    // Right swapped to Left; the path keeps the direction it was drawn in (J5).
    expect(drawn.commits[0].geometry).toEqual({ points: square.slice(0, 2) })
    expect(drawn.commits[0].measurement?.overrides).toEqual({ justification: 'left' })
    expect(drawn.steps.at(-1)?.state.justification).toBe('left')
    expect(chainMeasureStatusRow(drawn.state, context.document).prompt).toContain('Shift+Space')
  })

  it('takes the bar value; Center (the type’s) saves no override', () => {
    const { context, click } = setup(bandDocument())
    const pick = (value: string): PdfToolEvent => ({
      type: 'typed',
      input: { field: JUSTIFICATION_FIELD, value },
    })
    const options = { seed: { typeId: 'wall' }, justificationMemory: memoryJustifications() }
    const left = run(
      'measure-polylength',
      [pick('left'), click(square[0]), click(square[1]), { type: 'enter' }],
      context,
      options,
    )
    expect(left.commits[0].measurement?.overrides).toEqual({ justification: 'left' })
    const center = run(
      'measure-polylength',
      [pick('left'), pick('center'), pick('bogus'), click(square[0]), click(square[1])],
      context,
      options,
    )
    expect(center.state.justification).toBe('center')
    expect(
      run(
        'measure-polylength',
        [pick('center'), click(square[0]), click(square[1]), { type: 'enter' }],
        context,
        options,
      ).commits[0].measurement?.overrides,
    ).toEqual({})
  })

  it('remembers per condition for the session; a new condition starts at its own', () => {
    const { context } = setup(bandDocument('left'))
    const justificationMemory = memoryJustifications()
    const memory = memoryMeasureTypeMemory()
    memory.write(context.document.documentId, 'measure-polylength', 'wall')
    const first = run('measure-polylength', [], context, { memory, justificationMemory })
    expect(first.state.justification).toBe('left')
    const typeField = (value: string): PdfToolEvent => ({
      type: 'typed',
      input: { field: 'measure.type', value },
    })
    const changed = run('measure-polylength', [space, typeField('beam')], context, {
      memory,
      justificationMemory,
    })
    expect(changed.state.justification).toBe('center')
    expect(changed.state.setup.overrides).toEqual({})
    const back = run('measure-polylength', [typeField('wall')], context, {
      memory,
      justificationMemory,
    })
    // Space stepped Wall from Left to Center, remembered for the session.
    expect(back.state.justification).toBe('center')
    expect(back.state.setup.overrides).toEqual({ justification: 'center' })
  })

  it('takes Space in the session for the whole Linear', () => {
    const { context } = setup(bandDocument())
    const sketched = run('measure-polylength', [space], context, {
      seed: { typeId: 'wall' },
      plain: false,
      justificationMemory: memoryJustifications(),
    })
    expect(sketched.state.justification).toBe('right')
  })

  it('Continue takes the continued Linear’s justification; Create Similar seeds it', () => {
    const plain = createMeasurementMarkup(
      markupHistory().document,
      {
        kind: 'measure-polylength',
        pageId: 'page-1',
        geometry: { points: [square[0], square[1]] },
        author: 'Ann',
      },
      () => 'p1',
    )
    const history = markupHistory([plain as PdfMarkup])
    const document = bandDocument(undefined, history.document)
    const markup = document.records.markups[0] as PdfMarkup & {
      typeId: string
      overrides: Record<string, unknown>
    }
    markup.typeId = 'wall'
    markup.overrides = { justification: 'right' }
    const { context } = setup(document)
    const continued = run('measure-polylength', [], context, {
      continueFrom: { markupId: 'p1', end: 'end' },
      justificationMemory: memoryJustifications(),
    })
    expect(continued.state.justification).toBe('right')
    expect(continued.state.setup.overrides).toEqual({ justification: 'right' })
    const similar = run('measure-polylength', [], context, {
      seed: { typeId: 'wall', overrides: { justification: 'left' } },
      justificationMemory: memoryJustifications(),
    })
    expect(similar.state.justification).toBe('left')
    expect(justificationOf(similar.state, context)).toMatchObject({ value: 'left' })
  })

  describe('per segment (pdf-drawing-step-back.md, B16)', () => {
    const wallOptions = () => ({
      seed: { typeId: 'wall' },
      justificationMemory: memoryJustifications(),
    })
    /** A saved Wall band `p1`, Right, on `points`. */
    function wallDocument(points: { x: number; y: number; justification?: 'left' | 'right' }[]) {
      const plain = createMeasurementMarkup(
        markupHistory().document,
        { kind: 'measure-polylength', pageId: 'page-1', geometry: { points }, author: 'Ann' },
        () => 'p1',
      )
      const document = bandDocument(undefined, markupHistory([plain as PdfMarkup]).document)
      const markup = document.records.markups[0] as PdfMarkup & {
        typeId: string
        overrides: Record<string, unknown>
      }
      markup.typeId = 'wall'
      markup.overrides = { justification: 'right' }
      return document
    }

    it('Space changes the segment being drawn and the ones after it; placed ones keep theirs', () => {
      const { context, click, move } = setup(bandDocument())
      const drawn = run(
        'measure-polylength',
        [click(square[0]), click(square[1]), space, move(square[2])],
        context,
        wallOptions(),
      )
      expect(drawn.state.justification).toBe('right')
      expect(justificationOf(drawn.state, context)).toMatchObject({ value: 'right' })
      expect(chainMeasureStatusRow(drawn.state, context.document).prompt).toMatch(
        /Space steps the justification from this segment on, Shift\+Space flips the side\.$/,
      )
      // The preview draws each segment on its side.
      const draft = drawn.tool.preview(drawn.state, context)!.drafts.at(-1)!
      expect(draft.kind).toBe('measure-polylength')
      expect(draft.geometry).toEqual({
        points: [square[0], { ...square[1], justification: 'right' }, square[2]],
      })
      expect((draft as { overrides?: unknown }).overrides).toEqual({})
      const saved = drawn.tool.reduce(
        drawn.tool.reduce(
          drawn.tool.reduce(drawn.state, click(square[2]), context).state,
          click(square[3]),
          context,
        ).state,
        { type: 'enter' },
        context,
      )
      // The item is its first segment's (the type's Center: no override); vertices where it differs.
      expect(saved.commit?.[0].measurement?.overrides).toEqual({})
      expect(saved.commit?.[0].geometry).toEqual({
        points: [
          square[0],
          { ...square[1], justification: 'right' },
          { ...square[2], justification: 'right' },
          square[3],
        ],
      })
    })

    it('saves the first segment’s value as the item’s and a vertex value where a segment differs', () => {
      const { context, click } = setup(bandDocument())
      const { commits } = run(
        'measure-polylength',
        [
          space,
          click(square[0]),
          click(square[1]),
          shiftSpace,
          click(square[2]),
          shiftSpace,
          click(square[3]),
          { type: 'enter' },
        ],
        context,
        wallOptions(),
      )
      expect(commits[0].measurement?.overrides).toEqual({ justification: 'right' })
      expect(commits[0].geometry).toEqual({
        points: [square[0], { ...square[1], justification: 'left' }, square[2], square[3]],
      })
      // A closed Linear: the closing segment has the run's value.
      const closed = run(
        'measure-polylength',
        [click(square[0]), click(square[1]), click(square[2]), space, click(square[0])],
        context,
        wallOptions(),
      )
      expect(closed.commits[0].geometry).toEqual({
        points: [square[0], square[1], { ...square[2], justification: 'right' }, square[0]],
      })
    })

    it('with Chain off every segment is an item of its own justification', () => {
      const { context, click } = setup(bandDocument())
      const { commits } = run(
        'measure-polylength',
        [click(square[0]), click(square[1]), space, click(square[2]), click(square[3])],
        context,
        { ...wallOptions(), chainMemory: memoryChainSwitch(false) },
      )
      expect(commits.map((c) => c.measurement?.overrides)).toEqual([{}, { justification: 'right' }])
      expect(commits[1].geometry).toEqual({ points: [square[2], square[3]] })
    })

    it('a step back returns to the justification of the segment drawn again; forward restores', () => {
      const { context, click } = setup(bandDocument())
      const drawn = run(
        'measure-polylength',
        [click(square[0]), click(square[1]), space, click(square[2]), space],
        context,
        wallOptions(),
      )
      const { tool } = drawn
      expect(drawn.state.justification).toBe('left')
      const one = tool.reduce(drawn.state, { type: 'step-back' }, context).state
      expect(one.justification).toBe('right')
      expect(justificationOf(one, context)).toMatchObject({ value: 'right' })
      const two = tool.reduce(one, { type: 'step-back' }, context).state
      expect(two.justification).toBe('center')
      const three = tool.reduce(two, { type: 'step-back' }, context).state
      expect(three.justification).toBe('center')
      expect(tool.busy(three)).toBe(false)
      let again = three
      for (let i = 0; i < 3; i++)
        again = tool.reduce(again, { type: 'step-forward' }, context).state
      expect(again.justification).toBe('left')
      const saved = tool.reduce(
        tool.reduce(again, click(square[3]), context).state,
        { type: 'enter' },
        context,
      )
      expect(saved.commit?.[0].geometry).toEqual({
        points: [
          square[0],
          { ...square[1], justification: 'right' },
          { ...square[2], justification: 'left' },
          square[3],
        ],
      })
      // A point placed again from the second point takes the run's value there.
      const replaced = tool.reduce(
        tool.reduce(tool.reduce(one, shiftSpace, context).state, click(square[3]), context).state,
        { type: 'enter' },
        context,
      )
      expect(replaced.commit?.[0].geometry).toEqual({
        points: [square[0], { ...square[1], justification: 'left' }, square[3]],
      })
    })

    it('Continue from the end takes Space: the item’s segments keep their side', () => {
      const { context, click } = setup(wallDocument([square[0], square[1]]))
      const options = {
        continueFrom: { markupId: 'p1', end: 'end' as const },
        justificationMemory: memoryJustifications(),
      }
      const begun = run('measure-polylength', [], context, options)
      expect(begun.tool.space?.(begun.state)).toBe(true)
      expect(justificationOf(begun.state, context)).toMatchObject({ value: 'right' })
      const same = run(
        'measure-polylength',
        [click(square[2]), { type: 'enter' }],
        context,
        options,
      )
      expect(same.edits).toEqual([{ id: 'p1', geometry: { points: square.slice(0, 3) } }])
      const stepped = run(
        'measure-polylength',
        [space, click(square[2]), { type: 'enter' }],
        context,
        options,
      )
      expect(stepped.edits).toEqual([
        {
          id: 'p1',
          geometry: { points: [square[0], { ...square[1], justification: 'left' }, square[2]] },
        },
      ])
    })

    it('Continue from the start saves the sides along the saved path', () => {
      const p = { x: 10, y: 80 }
      const options = {
        continueFrom: { markupId: 'p1', end: 'start' as const },
        justificationMemory: memoryJustifications(),
      }
      const plain = setup(wallDocument([square[0], square[1]]))
      // Drawn backwards, the item's Right is Left.
      const begun = run('measure-polylength', [], plain.context, options)
      expect(begun.state.justification).toBe('left')
      const same = run(
        'measure-polylength',
        [plain.click(p), { type: 'enter' }],
        plain.context,
        options,
      )
      expect(same.edits).toEqual([{ id: 'p1', geometry: { points: [p, square[0], square[1]] } }])
      const flipped = run(
        'measure-polylength',
        [shiftSpace, plain.click(p), { type: 'enter' }],
        plain.context,
        options,
      )
      expect(flipped.edits).toEqual([
        {
          id: 'p1',
          geometry: { points: [{ ...p, justification: 'left' }, square[0], square[1]] },
        },
      ])
      // A first segment of its own side: the run starts there, and the new segment saves it.
      const mixed = setup(
        wallDocument([{ ...square[0], justification: 'left' }, square[1], square[2]]),
      )
      const own = run(
        'measure-polylength',
        [mixed.click(p), { type: 'enter' }],
        mixed.context,
        options,
      )
      expect(own.steps[0].state.justification).toBe('right')
      expect(own.edits).toEqual([
        {
          id: 'p1',
          geometry: {
            points: [
              { ...p, justification: 'left' },
              { ...square[0], justification: 'left' },
              square[1],
              square[2],
            ],
          },
        },
      ])
    })
  })
})

describe('Arc mode on A (pdf-arcs.md, A1 to A4)', () => {
  const toggle: PdfToolEvent = {
    type: 'typed',
    input: { field: PDF_ARC_TOGGLE_FIELD, value: true },
  }
  const pathOf = (markup: { geometry: unknown } | undefined) => {
    if (!markup) throw new Error('no Linear')
    return (markup.geometry as { points: { x: number; y: number; bulge?: number }[] }).points
  }

  it('draws a closed Linear: end, then height off the chord, then back to Line', () => {
    const { context, click } = setup()
    const { commits, steps } = run(
      'measure-polylength',
      [
        click({ x: 10, y: 10 }),
        click({ x: 50, y: 10 }),
        toggle,
        click({ x: 50, y: 50 }),
        // 10 mm right of the upward chord, level with its start: the height, not a point on it.
        click({ x: 60, y: 12 }),
        click({ x: 10, y: 50 }),
        click({ x: 10, y: 10 }),
      ],
      context,
    )
    expect(steps[4].state.draw.mode).toBe('line')
    // Closed on its first point, which it repeats.
    const loop = pathOf(commits[0])
    expect(loop).toHaveLength(5)
    // bulge = height / half chord = 10 / 20, to the right of (50, 10) → (50, 50).
    expect(loop[1].bulge).toBeCloseTo(0.5, 9)
    expect(loop.filter((v) => v.bulge)).toHaveLength(1)
  })

  it('A toggles Arc and back, dropping a picked end', () => {
    const { context, click } = setup()
    const { state, tool } = run(
      'measure-polylength',
      [click({ x: 10, y: 10 }), toggle, click({ x: 50, y: 10 })],
      context,
    )
    expect(state.draw.mode).toBe('arc')
    expect(state.draw.arc.end).toEqual({ x: 50, y: 10 })
    const line = tool.reduce(state, toggle, context).state
    expect(line.draw.mode).toBe('line')
    expect(line.draw.line.vertices).toHaveLength(1)
  })

  it('takes a typed height and shows Height and Radius in the height step', () => {
    const { context, click, move } = setup()
    const { state, tool, commits } = run(
      'measure-polylength',
      [click({ x: 10, y: 10 }), toggle, click({ x: 50, y: 10 }), move({ x: 30, y: 0 })],
      context,
    )
    const preview = tool.preview(state, context)!
    expect(preview.measurements.map((m) => m.field)).toEqual(['height', 'radius'])
    expect(preview.measurements[0].value).toBeCloseTo(10, 6)
    // Half chord 20, height 20: a half circle of radius 20.
    const typed = tool.reduce(
      state,
      { type: 'typed', input: { field: 'height', value: 20, commit: true } },
      context,
    ).state
    expect(typed.draw.line.vertices[0].curve).toMatchObject({ kind: 'arc' })
    expect(Math.abs((typed.draw.line.vertices[0].curve as { bulge: number }).bulge)).toBeCloseTo(
      1,
      9,
    )
    expect(commits).toHaveLength(0)
  })

  it('leaves a sketch session alone (its own A is the session Arc)', () => {
    const { context } = setup()
    // An Area is always in its session (S5).
    const sketching = run('measure-area', [], context)
    expect(sketching.state.sketch).not.toBeNull()
    const after = sketching.tool.reduce(sketching.state, toggle, context).state
    expect(after.draw.mode).toBe(sketching.state.draw.mode)
  })
})

describe('Area and Perimeter always in a sketch session (pdf-sketch-look-and-line-drag.md, PSL-4)', () => {
  const fieldIds = (state: ChainMeasureState, document: PdfDocument) =>
    (chainMeasureStatusRow(state, document).row?.fields ?? []).map((field) =>
      'field' in field ? field.field : field.kind,
    )
  const sketchMode = (value: string): PdfToolEvent => ({
    type: 'typed',
    input: { field: SKETCH_MODE_FIELD, value },
  })
  const chainsOf = (state: ChainMeasureState) => state.sketch?.machine.session?.chains ?? []

  it('every chain tool begins in a session that saves, without a Sketch switch', () => {
    const { context } = setup()
    for (const kind of ['measure-area', 'measure-perimeter', 'measure-polylength'] as const) {
      const begun = run(kind, [], context, { plain: false })
      expect(begun.state.sketch?.machine.tool).toBe('chain')
      expect(begun.state.sketch?.saveOnClose).toBe(true)
      expect(fieldIds(begun.state, context.document)).not.toContain('measure.sketch')
    }
  })

  it('Enter ending the first line saves a Linear; a fresh session keeps the tool', () => {
    const { context, click } = setup()
    const { commits, state } = run(
      'measure-polylength',
      [click(square[0]), click(square[1]), click(square[2]), { type: 'enter' }],
      context,
      { plain: false },
    )
    expect(commits).toHaveLength(1)
    expect(commits[0].kind).toBe('measure-polylength')
    expect(commits[0].geometry).toMatchObject({ points: { length: 3 } })
    expect(chainsOf(state)).toHaveLength(0)
    expect(state.sketch?.machine.tool).toBe('chain')
  })

  it('Backspace and Undo take the running Line’s last point', () => {
    const { context, click } = setup()
    const undo: PdfToolEvent = {
      type: 'typed',
      input: { field: SKETCH_COMMAND_FIELD, value: 'undo' },
    }
    const { commits } = run(
      'measure-polylength',
      [
        click(square[0]),
        click(square[1]),
        click(square[2]),
        click(square[3]),
        { type: 'step-back' },
        undo,
        { type: 'enter' },
      ],
      context,
      { plain: false },
    )
    expect(commits).toHaveLength(1)
    expect(commits[0].geometry).toMatchObject({ points: { length: 2 } })
  })

  it('a change of tool does not save a Linear', () => {
    const { context, click } = setup()
    const { commits, state } = run(
      'measure-polylength',
      [
        click(square[0]),
        click(square[1]),
        { type: 'typed', input: { field: SKETCH_MODE_FIELD, value: 'arc' } },
      ],
      context,
      { plain: false },
    )
    expect(commits).toHaveLength(0)
    expect(chainsOf(state)).toHaveLength(1)
  })

  it('Chain off: the second point saves a single-segment Linear in the session (A13)', () => {
    const { context, click } = setup()
    const { commits } = run(
      'measure-polylength',
      [
        { type: 'typed', input: { field: CHAIN_SWITCH_FIELD, value: false } },
        click(square[0]),
        click(square[1]),
        click(square[2]),
        click(square[3]),
      ],
      context,
      { plain: false },
    )
    expect(commits).toHaveLength(2)
    expect(commits[0].geometry).toMatchObject({ points: { length: 2 } })
  })

  it('closing the first loop saves it and opens a fresh session: room by room (S6)', () => {
    const { context, click } = setup()
    const room = (dx: number) => square.map((p) => ({ x: p.x + dx, y: p.y }))
    const rooms = [0, 50, 100].map(room)
    const { commits, state, steps } = run(
      'measure-area',
      rooms.flatMap((corners) => [...corners.map((p) => click(p)), click(corners[0])]),
      context,
    )
    expect(commits.map((draft) => draft.geometry)).toEqual(rooms.map((loop) => ({ loops: [loop] })))
    expect(steps.some((step) => step.done)).toBe(false)
    expect(chainsOf(state)).toEqual([])
    // A closing Rectangle counts the same; the fresh session keeps Rectangle.
    const rect = run(
      'measure-perimeter',
      [sketchMode('rectangle'), click({ x: 10, y: 10 }), click({ x: 40, y: 30 })],
      context,
    )
    expect(rect.commits).toHaveLength(1)
    expect((rect.commits[0].geometry as { loops: Point2[][] }).loops[0]).toHaveLength(4)
    expect(rect.state.sketch?.machine.tool).toBe('rectangle')
  })

  it('a press-drag-release that closes the first loop saves it too (S6 with PSL-5)', () => {
    const { context, at } = setup()
    const drag = (from: Point2, to: Point2): PdfToolEvent[] => [
      { type: 'drag-start', pointer: at(from) },
      { type: 'drag', pointer: at(to) },
      { type: 'drag-end', pointer: at(to) },
    ]
    const { commits, state, steps } = run(
      'measure-area',
      [
        ...drag(square[0], square[1]),
        ...drag(square[1], square[2]),
        ...drag(square[2], square[3]),
        ...drag(square[3], square[0]),
      ],
      context,
    )
    expect(commits.map((draft) => draft.geometry)).toEqual([{ loops: [square] }])
    expect(steps.some((step) => step.done)).toBe(false)
    expect(chainsOf(state)).toEqual([])
    expect(state.sketch?.machine.tool).toBe('chain')
  })

  it('waits for Enter with ⇧ held at the close, after a second loop, or after a Draw offset (S6)', () => {
    const { context, click, at } = setup()
    const shiftClick = (p: Point2): PdfToolEvent => ({
      type: 'click',
      pointer: { ...at(p), shift: true },
    })
    const held = run(
      'measure-area',
      [...square.map((p) => click(p)), shiftClick(square[0])],
      context,
    )
    expect(held.commits).toHaveLength(0)
    expect(chainsOf(held.state)).toHaveLength(1)
    // A second loop closed now does not save either; Enter saves both as one area.
    const inner = [
      { x: 20, y: 20 },
      { x: 30, y: 20 },
      { x: 30, y: 30 },
    ]
    const second = [...inner.map((p) => click(p)), click(inner[0])].reduce(
      (state, event) => held.tool.reduce(state, event, context).state,
      held.state,
    )
    expect(chainsOf(second)).toHaveLength(2)
    const entered = held.tool.reduce(second, { type: 'enter' }, context)
    expect((entered.commit![0].geometry as { loops: Point2[][] }).loops).toHaveLength(2)
    // A Draw offset result is a step of its own.
    const offset = run(
      'measure-area',
      [
        { type: 'typed', input: { field: SKETCH_OFFSET_FIELD, value: true } },
        { type: 'typed', input: { field: SKETCH_OFFSET_DISTANCE_FIELD, value: 2 } },
        ...square.map((p) => click(p)),
        click(square[0]),
      ],
      context,
    )
    expect(offset.commits).toHaveLength(0)
    expect(chainsOf(offset.state)).toHaveLength(1)
  })

  it('a step before the close (a grip edit, a modify tool) or Edit sketch keeps the session open', () => {
    const { context, click } = setup()
    const begun = run('measure-area', [], context).state.sketch!
    const closed = [...square.map((p) => click(p)), click(square[0])]
    /** Whether the session gave its geometry at the close (saved on close). */
    const saves = (start: PdfSketchState) => {
      let state = start
      for (const event of closed) {
        const step = reducePdfSketch(state, event, context)
        if (step.finished) return pdfSketchClosesFirstLoop(state, event, step.state)
        state = step.state
      }
      return false
    }
    expect(saves(begun)).toBe(true)
    // A session whose history has a step (a grip edit or modify tool, undone to nothing).
    const session = begun.machine.session!
    const stepped = {
      ...begun,
      machine: { ...begun.machine, session: { ...session, past: [session.chains] } },
    }
    expect(saves(stepped)).toBe(false)
    // Edit sketch's session never saves on close.
    const edit = beginPdfSketch({
      kind: 'measure-area',
      markupId: 'a1',
      pageId: 'page-1',
      original: null,
      style: null,
      chains: [],
      tool: 'chain',
      saveOnClose: true,
    })
    expect(edit.saveOnClose).toBeUndefined()
    expect(saves(edit)).toBe(false)
  })

  it('saves on close in Separate (the default) and Add; Subtract or ⌘/Ctrl held keeps the session open (S6 with SB-1, owner October 23)', () => {
    const { context, click, at } = setup()
    const modClick = (p: Point2): PdfToolEvent => ({
      type: 'click',
      pointer: { ...at(p), mod: true },
    })
    const regionMode = (value: string): PdfToolEvent => ({
      type: 'typed',
      input: { field: SKETCH_REGION_MODE_FIELD, value },
    })
    const corners = square.map((p) => click(p))
    // Separate (the default) saves the first loop, as before SB-1; so does Add.
    expect(run('measure-area', [...corners, click(square[0])], context).commits).toHaveLength(1)
    expect(
      run('measure-area', [regionMode('add'), ...corners, click(square[0])], context).commits,
    ).toHaveLength(1)
    // Subtract: the first shape takes nothing away, is refused and nothing saves.
    const subtract = run(
      'measure-area',
      [regionMode('subtract'), ...corners, click(square[0])],
      context,
    )
    expect(subtract.commits).toHaveLength(0)
    expect(subtract.state.sketch).not.toBeNull()
    // ⌘/Ctrl held at the close in Separate or Add (the shape subtracts): no save.
    expect(run('measure-area', [...corners, modClick(square[0])], context).commits).toHaveLength(0)
    expect(
      run('measure-area', [regionMode('add'), ...corners, modClick(square[0])], context).commits,
    ).toHaveLength(0)
    // ⌘/Ctrl held at the close in Subtract (the shape is Separate): the loop joins, but the
    // session stays open for Enter.
    const heldSubtract = run(
      'measure-area',
      [regionMode('subtract'), ...corners, modClick(square[0])],
      context,
    )
    expect(heldSubtract.commits).toHaveLength(0)
    expect(chainsOf(heldSubtract.state)).toHaveLength(1)
    const entered = heldSubtract.tool.reduce(heldSubtract.state, { type: 'enter' }, context)
    expect(entered.commit).toHaveLength(1)
    // ⌘/Ctrl let go before the close: a Separate close, so it saves.
    const released = run(
      'measure-area',
      [...square.map((p) => modClick(p)), click(square[0])],
      context,
    )
    expect(released.commits).toHaveLength(1)
    // The same for a closing Rectangle.
    const rect = run(
      'measure-perimeter',
      [sketchMode('rectangle'), click({ x: 10, y: 10 }), modClick({ x: 40, y: 30 })],
      context,
    )
    expect(rect.commits).toHaveLength(0)
  })

  it('Escape saves closed outlines (TF8); placed points step back one per press, then the tool ends', () => {
    const { context, click } = setup()
    const shiftClick = (p: Point2): PdfToolEvent => {
      const event = click(p) as Extract<PdfToolEvent, { type: 'click' }>
      return { ...event, pointer: { ...event.pointer, shift: true } }
    }
    // A loop closed with ⇧ waits for Enter; Escape saves it and the tool stays with a fresh
    // session; the next Escape ends the tool.
    const drawn = run(
      'measure-area',
      [...square.map((p) => click(p)), shiftClick(square[0])],
      context,
    )
    expect(drawn.commits).toHaveLength(0)
    expect(chainsOf(drawn.state)).toHaveLength(1)
    const first = drawn.tool.reduce(drawn.state, { type: 'escape' }, context)
    expect(first.done).toBeFalsy()
    expect(first.commit).toHaveLength(1)
    expect(chainsOf(first.state)).toHaveLength(0)
    const second = drawn.tool.reduce(first.state, { type: 'escape' }, context)
    expect(second.done).toBe(true)
    expect(second.commit ?? []).toHaveLength(0)
    // Points placed: each Escape takes the last point, as Backspace, and keeps no open line; with
    // none left the next Escape ends the tool.
    const placed = run(
      'measure-area',
      square.slice(0, 2).map((p) => click(p)),
      context,
    )
    const back = placed.tool.reduce(placed.state, { type: 'escape' }, context)
    expect(back.done).toBeFalsy()
    expect(chainsOf(back.state)).toHaveLength(0)
    const modify = placed.tool.reduce(back.state, { type: 'escape' }, context)
    expect(chainsOf(modify.state)).toHaveLength(0)
    expect(modify.done).toBeFalsy()
    const cancelled = placed.tool.reduce(modify.state, { type: 'escape' }, context)
    expect(cancelled.done).toBe(true)
    expect(cancelled.commit ?? []).toHaveLength(0)
  })

  it('puts Condition and Fields first (edge tags inside Fields, F19), then Detect, Draw and Mode on the bar', () => {
    const document = structuredClone(markupHistory().document)
    document.records.fields = [
      { id: 'scope', name: 'Scope', kind: 'choice', order: 0, choices: [] },
      {
        id: 'edge',
        name: 'Edge',
        kind: 'choice',
        order: 1,
        choices: [],
        appliesTo: 'edges',
        several: 'tags',
      },
    ]
    const { context } = setup(document)
    const area = run('measure-area', [], context)
    expect(fieldIds(area.state, document).slice(0, 5)).toEqual([
      MEASURE_TYPE_FIELD,
      MEASURE_CATEGORIES_FIELD,
      LINEAR_DETECT_FIELD,
      SKETCH_MODE_FIELD,
      SKETCH_REGION_MODE_FIELD,
    ])
    expect(fieldIds(area.state, document)).not.toContain(MEASURE_EDGE_TAGS_FIELD)
    const linear = run('measure-polylength', [], context, { plain: false })
    expect(fieldIds(linear.state, document).slice(0, 5)).toEqual([
      MEASURE_TYPE_FIELD,
      MEASURE_CATEGORIES_FIELD,
      CHAIN_SWITCH_FIELD,
      LINEAR_DETECT_FIELD,
      SKETCH_MODE_FIELD,
    ])
  })
})

describe('plain Linear: the red and green buttons (tool-finish-button.md, TF-2)', () => {
  const buttons = (state: ChainMeasureState, document: PdfDocument) => {
    const row = chainMeasureStatusRow(state, document)
    return {
      red: { text: row.cancel?.text, command: row.cancel?.command },
      green: { text: row.accept?.text, command: row.accept?.command },
    }
  }
  const IDLE = {
    red: { text: 'Cancel', command: { run: 'end' } },
    green: { text: 'Done', command: { run: 'end' } },
  }
  const chained = (on: boolean) => ({ chainMemory: memoryChainSwitch(on) })

  it('reads Cancel and Done with nothing drawn; Enter ends the tool', () => {
    const { context } = setup()
    const begun = run('measure-polylength', [], context, chained(true))
    expect(begun.state.plain).toBe(true)
    expect(buttons(begun.state, context.document)).toEqual(IDLE)
    const step = begun.tool.reduce(begun.state, { type: 'enter' }, context)
    expect(step.done).toBe(true)
    expect(step.commit).toBeUndefined()
  })

  it('keeps Done with one point; Enter ends the tool, nothing saved', () => {
    const { context, click } = setup()
    for (const on of [true, false]) {
      const one = run('measure-polylength', [click(square[0])], context, chained(on))
      expect(buttons(one.state, context.document)).toEqual({
        red: { text: on ? 'Discard points' : 'Discard corner', command: { run: 'drop-draft' } },
        green: IDLE.green,
      })
      const step = one.tool.reduce(one.state, { type: 'enter' }, context)
      expect(step.done).toBe(true)
      expect(step.commit).toBeUndefined()
    }
  })

  it('reads Finish linear once it can be saved; the green saves and the tool stays', () => {
    const { context, click } = setup()
    const two = run(
      'measure-polylength',
      [click(square[0]), click(square[1])],
      context,
      chained(true),
    )
    expect(buttons(two.state, context.document)).toEqual({
      red: { text: 'Discard points', command: { run: 'drop-draft' } },
      green: { text: 'Finish linear', command: { run: 'enter', focus: true } },
    })
    const step = two.tool.reduce(two.state, { type: 'enter' }, context)
    expect(step.commit?.[0].geometry).toEqual({ points: square.slice(0, 2) })
    expect(step.done).toBeUndefined()
    expect(buttons(step.state, context.document)).toEqual(IDLE)
  })

  it('drops the points unsaved and stays armed, where Escape keeps them', () => {
    const { context, click } = setup()
    const two = run(
      'measure-polylength',
      [click(square[0]), click(square[1])],
      context,
      chained(true),
    )
    const dropped = two.tool.reduce(two.state, { type: 'drop-draft' }, context)
    expect(dropped.commit).toBeUndefined()
    expect(dropped.done).toBeUndefined()
    expect(two.tool.busy(dropped.state)).toBe(false)
    expect(dropped.state.plain).toBe(true)
    expect(dropped.state.sketch).toBeNull()
    expect(two.tool.reduce(two.state, { type: 'escape' }, context).commit).toHaveLength(1)
    // With nothing drawn the Drop has nothing to do.
    const idle = run('measure-polylength', [], context, chained(true))
    const none = idle.tool.reduce(idle.state, { type: 'drop-draft' }, context)
    expect(none.done ?? none.commit).toBeUndefined()
    expect(none.state.draw).toBe(idle.state.draw)
  })
})

describe('chain-geometry', () => {
  describe('a segment justification on a rebuilt chain (DSB-5a, B13)', () => {
    const chain: PdfMeasureVertex[] = [
      { x: 0, y: 0, bulge: 0.5, justification: 'left' },
      { x: 10, y: 0 },
      { x: 10, y: 10, justification: 'center' },
      { x: 0, y: 10, justification: 'right' },
    ]

    it('reverses a chain with each segment justification, Left and Right swapped', () => {
      // The last point's value belongs to no segment and is dropped.
      expect(reversedChain(chain)).toEqual([
        { x: 0, y: 10, justification: 'center' },
        { x: 10, y: 10 },
        { x: 10, y: 0, bulge: -0.5, justification: 'right' },
        { x: 0, y: 0 },
      ])
      expect(reversedChain(reversedChain(chain))).toEqual(openChain(chain))
    })

    it('keeps it on an open chain except past the last point', () => {
      expect(openChain(chain)).toEqual([...chain.slice(0, 3), { x: 0, y: 10 }])
      expect(polylengthGeometry(chain)?.points).toEqual(openChain(chain))
    })
  })
})
