/**
 * Connect, Merge points, Select chain and Close gaps in the PDF's sketch session: the session's
 * steps on an area's Edit sketch and on a session of loose chains. The core's geometry is
 * `src/editor/sketch/core/points.test.ts`'s; here the wiring: one session step each (Undo), the
 * edge values kept, the Finish refusal's Close gaps and its hover preview, `J` closing the Line
 * tool's chain.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../editor/snap/settings'
import type { SketchChain } from '../../../geometry/sketch'
import type { Point2 } from '../../../geometry/vec2'
import { markupHistory } from '../../commands/test-fixtures'
import { createMeasurementMarkup } from '../../model/factory'
import type { PdfDocument } from '../../model/document'
import type { PdfMarkup } from '../../model/markup'
import type { PdfMeasureVertex } from '../../model/measurement'
import {
  memoryMarkupStyleDefaults,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolStep,
} from '../../tools/common'
import { pageToStack, stackPages } from '../../view/page-layout'
import { pdfSketchSegmentFields } from './chains'
import { createPdfEditSketchTool, type EditSketchState } from './edit-sketch-tool'
import {
  beginPdfSketch,
  pdfSketchCheck,
  pdfSketchPointsMenuEntries,
  pdfSketchPreview,
  pdfSketchSelectedSegments,
  reducePdfSketch,
  SKETCH_MODE_FIELD,
  type PdfSketchState,
} from './sketch-session'
import {
  PDF_SKETCH_POINTS_MESSAGES,
  type PdfSketchPointsCommand,
  pdfSketchCloseGapsPlan,
  pdfSketchPointsField,
  pdfSketchPointsReasons,
  SKETCH_POINTS_FIELD,
  SKETCH_POINTS_HOVER_FIELD,
} from './sketch-points'

const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }
const room = [
  { x: 10, y: 10 },
  { x: 110, y: 10 },
  { x: 110, y: 110 },
  { x: 10, y: 110 },
]
const EXT = { edge: ['Exterior'] }

const points = (command: PdfSketchPointsCommand): PdfToolEvent => ({
  type: 'typed',
  input: { field: SKETCH_POINTS_FIELD, value: command },
})
const hover = (command: PdfSketchPointsCommand | null): PdfToolEvent => ({
  type: 'typed',
  input: { field: SKETCH_POINTS_HOVER_FIELD, value: command },
})
const command = (value: string): PdfToolEvent => ({
  type: 'typed',
  input: { field: 'sketch.command', value },
})

function contextOf(document: PdfDocument): PdfToolContext {
  let n = 0
  return {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `t${++n}`,
  }
}

const pointerOf =
  (context: PdfToolContext) =>
  (p: Point2, shift = false) => ({
    stack: pageToStack(context.stack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    snap: FREE,
    ...(shift ? { shift } : {}),
  })

/** Edit sketch on a square area whose top edge (10,10)→(110,10) carries the Exterior tag. */
function editArea() {
  const loop: PdfMeasureVertex[] = [{ ...room[0], fields: EXT }, room[1], room[2], room[3]]
  const markup = createMeasurementMarkup(
    markupHistory().document,
    { kind: 'measure-area', pageId: 'page-1', geometry: { loops: [room] }, author: 'Ann' },
    () => 'a1',
  ) as PdfMarkup
  const document: PdfDocument = markupHistory([markup]).document
  // The history refuses tags of a field it lacks: the tags go on after the field.
  ;(document.records.markups[0].geometry as { loops: PdfMeasureVertex[][] }).loops = [loop]
  document.records.fields = [
    {
      id: 'edge',
      name: 'Edge type',
      kind: 'choice',
      order: 0,
      several: 'tags',
      appliesTo: 'edges',
      choices: [{ id: 'v-ext', name: 'Exterior', color: '#e8590c' }],
    },
  ]
  const context = contextOf(document)
  const tool = createPdfEditSketchTool(markup.id)
  const pointer = pointerOf(context)
  const run = (events: PdfToolEvent[], from: EditSketchState = tool.begin(context)) => {
    let state = from
    const steps: PdfToolStep<EditSketchState>[] = []
    for (const event of events) {
      const step = tool.reduce(state, event, context)
      steps.push(step)
      state = step.state
      if (step.done) break
    }
    return { state, steps, edits: steps.flatMap((s) => s.edits ?? []) }
  }
  const click = (p: Point2, shift = false): PdfToolEvent => ({
    type: 'click',
    pointer: pointer(p, shift),
  })
  // The top edge deleted: the outline is one open chain from (110,10) round to (10,10).
  const opened = [click({ x: 60, y: 10 }), command('delete')]
  return { document, context, run, click, pointer, opened }
}

const fieldsOf = (geometry: unknown) =>
  (geometry as { loops: PdfMeasureVertex[][] }).loops.map((loop) => loop.map((v) => v.fields))

/** A plain session of `chains` on page-1 (an area's: closed loops required). */
function session(chains: SketchChain[], kind: 'measure-area' | 'polygon' = 'measure-area') {
  const document = markupHistory().document
  const context = contextOf(document)
  const begun = beginPdfSketch({
    kind,
    markupId: 'm',
    pageId: 'page-1',
    original: null,
    style: null,
    chains,
  })
  const run = (events: PdfToolEvent[], from: PdfSketchState = begun) =>
    events.reduce((state, event) => reducePdfSketch(state, event, context).state, from)
  return { begun, run, context, pointer: pointerOf(context) }
}

const open = (id: string, vertices: Point2[]): SketchChain => ({
  id,
  closed: false,
  vertices: vertices.map((p, i) => ({ id: `${id}${i}`, ...p })),
})

describe('Connect in the PDF session (SCM1, SCM9 to SCM11)', () => {
  it("joins an area's two loose ends as one session step; the new edge carries no tags; Undo reopens", () => {
    const { run, click, opened } = editArea()
    // The top edge carries its tag in the session before it is deleted.
    const top = run([click({ x: 60, y: 10 })]).state.sketch!
    const [edge] = pdfSketchSelectedSegments(top)
    expect(pdfSketchSegmentFields(top.sides, top.machine.session!.chains, edge)).toEqual(EXT)
    const selected = [...opened, click(room[0]), click(room[1], true)]
    const before = run(selected).state.sketch!
    expect(pdfSketchPointsReasons(before).connect).toBeNull()
    expect(pdfSketchCheck(before).valid).toBe(false)
    const connected = run([...selected, points('connect')]).state.sketch!
    expect(pdfSketchCheck(connected).valid).toBe(true)
    expect(connected.machine.session!.past.length).toBe(before.machine.session!.past.length + 1)
    // The new line is selected (SCM11).
    expect(connected.machine.grip.selection).toEqual([expect.objectContaining({ kind: 'segment' })])
    // It runs where the tagged edge ran, between the same nodes, and takes no tag of it.
    const { edits } = run([...selected, points('connect'), { type: 'enter' }])
    expect(fieldsOf(edits[0].geometry).flat()).toEqual(Array(4).fill(undefined))
    const undone = run([...selected, points('connect'), command('undo')]).state.sketch!
    expect(pdfSketchCheck(undone).valid).toBe(false)
  })

  it('is greyed without exactly two nodes, and refused with that reason', () => {
    const { run, click, opened } = editArea()
    const one = run([...opened, click(room[0])]).state.sketch!
    expect(pdfSketchPointsReasons(one).connect).toBe(PDF_SKETCH_POINTS_MESSAGES.selectTwo)
    expect(pdfSketchPointsReasons(one).merge).toBe(PDF_SKETCH_POINTS_MESSAGES.selectTwo)
    // The bar's Connect and Merge points (SCM17) carry the same reasons.
    expect(pdfSketchPointsField(one)).toEqual([
      expect.objectContaining({
        kind: 'sketch-points',
        connect: PDF_SKETCH_POINTS_MESSAGES.selectTwo,
        merge: PDF_SKETCH_POINTS_MESSAGES.selectTwo,
      }),
    ])
    const two = run([...opened, click(room[0]), click(room[1], true)]).state.sketch!
    expect(pdfSketchPointsField(two)).toEqual([
      expect.objectContaining({ connect: null, merge: null }),
    ])
    const { steps } = run([...opened, click(room[0]), points('connect')])
    expect(steps.at(-1)?.error).toBe(PDF_SKETCH_POINTS_MESSAGES.selectTwo)
  })

  it('is offered with Merge points on a selected node’s menu, not on a node left out', () => {
    const { run, click, opened } = editArea()
    const sketch = run([...opened, click(room[0]), click(room[1], true)]).state.sketch!
    const entries = pdfSketchPointsMenuEntries(sketch, room[0], 0.1)
    expect(entries.map((entry) => entry.command)).toEqual(['connect', 'merge'])
    expect(entries.every((entry) => entry.disabledReason === null)).toBe(true)
    expect(pdfSketchPointsMenuEntries(sketch, room[2], 0.1)).toEqual([])
  })
})

describe('J in the Line tool (SCM12)', () => {
  it('closes the chain onto its first point and stays in Line; before two lines it says so', () => {
    const { run, click } = editArea()
    const line = { type: 'typed', input: { field: SKETCH_MODE_FIELD, value: 'chain' } } as const
    const triangle = [click({ x: 30, y: 30 }), click({ x: 60, y: 30 }), click({ x: 60, y: 60 })]
    const closed = run([line, ...triangle, points('connect')]).state.sketch!
    const chains = closed.machine.session!.chains
    expect(chains).toHaveLength(2)
    expect(chains[1]).toMatchObject({ closed: true })
    expect(chains[1].vertices).toHaveLength(3)
    expect(closed.machine.tool).toBe('chain')
    const early = run([line, ...triangle.slice(0, 2), points('connect')])
    expect(early.steps.at(-1)?.error).toBe(PDF_SKETCH_POINTS_MESSAGES.drawTwo)
    expect(early.state.sketch!.machine.session!.chains).toHaveLength(1)
  })
})

describe('Merge points in the PDF session (SCM7, SCM14)', () => {
  it('makes two neighbouring nodes one at the first selected, one session step', () => {
    const { run, click } = editArea()
    const merged = run([click(room[1]), click(room[2], true), points('merge')]).state.sketch!
    const [chain] = merged.machine.session!.chains
    expect(chain.vertices).toHaveLength(3)
    expect(chain.vertices.some((v) => v.x === room[1].x && v.y === room[1].y)).toBe(true)
    expect(merged.machine.session!.past).toHaveLength(1)
  })

  it('at center puts the node halfway; the hover shows where it lands first', () => {
    const { run, click, context } = editArea()
    const picked = [click(room[1]), click(room[2], true)]
    const hovered = run([...picked, hover('merge-center')]).state.sketch!
    const preview = pdfSketchPreview(hovered, context, () => null)
    expect(preview?.markers).toContainEqual({ at: { x: 110, y: 60 }, role: 'hovered' })
    const merged = run([...picked, points('merge-center')]).state.sketch!
    expect(merged.machine.session!.chains[0].vertices).toContainEqual(
      expect.objectContaining({ x: 110, y: 60 }),
    )
  })
})

describe('Close gaps (SCM8, SCM16; the bar offers it as Fix, sketch-issues.test.ts)', () => {
  it('merges ends nearer than the merge distance and joins the others with a line', () => {
    const near = [
      open('a', [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 100, y: 100 },
      ]),
    ]
    near.push(
      open('b', [
        { x: 100.5, y: 100 },
        { x: 0, y: 100 },
        { x: 0, y: 30 },
      ]),
    )
    const { begun, run } = session(near)
    const plan = pdfSketchCloseGapsPlan(begun, pdfSketchCheck(begun))
    expect(plan.map((gap) => gap.kind).sort()).toEqual(['connect', 'merge'])
    const closed = run([points('close-gaps')])
    expect(pdfSketchCheck(closed).valid).toBe(true)
    expect(closed.machine.session!.past).toHaveLength(1)
  })

  it('is not offered where Finish is not refused for loose ends', () => {
    const { begun } = session([{ ...open('a', room), closed: true }])
    expect(pdfSketchCloseGapsPlan(begun, pdfSketchCheck(begun))).toEqual([])
    // A polygon's open outline is one chain to close, not loose ends to join (`SHAPE_OPEN_MESSAGE`).
    const { begun: polygon, run } = session([open('a', room)], 'polygon')
    expect(pdfSketchCheck(polygon).valid).toBe(false)
    expect(pdfSketchCloseGapsPlan(polygon, pdfSketchCheck(polygon))).toEqual([])
    expect(run([points('close-gaps')]).error).toBe(PDF_SKETCH_POINTS_MESSAGES.noGaps)
  })
})

describe('Select chain (SCM6, SCM15; ET-6)', () => {
  it('a double-click on a segment or a node selects the chains joined end to end', () => {
    const joined = [
      open('a', [
        { x: 10, y: 10 },
        { x: 110, y: 10 },
        { x: 110, y: 110 },
      ]),
      open('b', [
        { x: 110, y: 110 },
        { x: 10, y: 110 },
        { x: 10, y: 10 },
      ]),
      open('c', [
        { x: 200, y: 10 },
        { x: 250, y: 10 },
      ]),
    ]
    const { run, pointer } = session(joined)
    const onSegment = run([
      { type: 'move', pointer: pointer({ x: 40, y: 10 }) },
      { type: 'double-click' },
    ])
    const chainsOf = (state: PdfSketchState) =>
      new Set(state.machine.grip.selection.map((item) => item.chainId))
    expect(onSegment.machine.grip.selection).toHaveLength(4)
    expect(chainsOf(onSegment)).toEqual(new Set(['a', 'b']))
    const onNode = run([
      { type: 'move', pointer: pointer({ x: 10, y: 110 }) },
      { type: 'double-click' },
    ])
    expect(chainsOf(onNode)).toEqual(new Set(['a', 'b']))
    // ⇧ adds them to what is selected.
    const added = run(
      [{ type: 'move', pointer: pointer({ x: 220, y: 10 }, true) }, { type: 'double-click' }],
      onNode,
    )
    expect(chainsOf(added)).toEqual(new Set(['a', 'b', 'c']))
  })
})
