/**
 * Side slope on the edges selected in Edit sketch: a value typed in the Inspector's row is held by
 * the session (SI1), through split, reversal, merge and delete, reaches the document at Finish in
 * one undo step with the fixed field, and Cancel drops it. Holes take none.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../editor/snap/settings'
import { reverseChain } from '../../../geometry/sketch'
import type { Point2 } from '../../../geometry/vec2'
import { SIDE_SLOPE_FIELD_ID } from '../../../project-records/fixed-fields'
import { runPdfCommand } from '../../commands/history'
import { setMarkupGeometriesMutation } from '../../commands/markups'
import { markupHistory } from '../../commands/test-fixtures'
import { sideSlopeFieldOf } from '../../model/condition-inputs'
import type { PdfDocument } from '../../model/document'
import {
  createCalibration,
  createMeasurementMarkup,
  defaultMeasureFormat,
} from '../../model/factory'
import type { PdfMarkup } from '../../model/markup'
import type { PdfMeasureVertex } from '../../model/measurement'
import {
  memoryMarkupStyleDefaults,
  type PdfToolContext,
  type PdfToolEvent,
} from '../../tools/common'
import { clearStickyEdgeTags } from '../../tools/measure/chain/measure-tool-common'
import { pageToStack, stackPages } from '../../view/page-layout'
import { checkPdfSketch, type PdfSketchSegmentRef, withSketchSegmentFields } from './chains'
import { editSketchDraft } from './edit-sketch-draft'
import { beginEditSketch, type EditSketchState, reduceEditSketch } from './edit-sketch-tool'
import { pdfSketchEdgeStates } from './sketch-edges'
import {
  SKETCH_EDGE_SIDE_SLOPE_FIELD,
  SKETCH_HOLE_SIDE_SLOPE_MESSAGE,
  sketchEdgesInput,
  SKETCH_MODE_FIELD,
  pdfSketchNodeValue,
  SKETCH_NODE_FIELD,
} from './sketch-session'

const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }
const FORMAT = defaultMeasureFormat('metric')
const room = [
  { x: 10, y: 10 },
  { x: 110, y: 10 },
  { x: 110, y: 110 },
  { x: 10, y: 110 },
]
const hole = [
  { x: 30, y: 30 },
  { x: 50, y: 30 },
  { x: 50, y: 50 },
  { x: 30, y: 50 },
]
const TOP: Point2 = { x: 60, y: 10 }
const RIGHT: Point2 = { x: 110, y: 60 }
const HOLE_TOP: Point2 = { x: 40, y: 30 }

const slope = (run: number) => ({ [SIDE_SLOPE_FIELD_ID]: run })

function setup(geometry: unknown = { loops: [room] }, fields?: object, listed: object[] = []) {
  const markup = createMeasurementMarkup(
    markupHistory().document,
    { kind: 'measure-area', pageId: 'page-1', geometry, author: 'Ann' } as never,
    () => 'a1',
  ) as PdfMarkup
  if (fields) (markup as { fields?: object }).fields = fields
  const history = markupHistory([markup], {
    fields: [
      // A document holding a value lists its field: the history refuses one that does not.
      ...(JSON.stringify([geometry, fields]).includes(SIDE_SLOPE_FIELD_ID)
        ? [sideSlopeFieldOf(undefined)]
        : []),
      { id: 'note', name: 'Note', kind: 'number', order: 1, appliesTo: 'edges' },
      ...(listed as never[]),
    ],
  })
  const document = history.document as PdfDocument
  document.records.calibrations.push(
    createCalibration(
      { pageId: 'page-1', ratio: 2, source: { kind: 'preset', presetId: 'two' }, format: FORMAT },
      () => 'c1',
    ),
  )
  let n = 0
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `t${++n}`,
  }
  const at = (p: Point2, shift = false) => ({
    stack: pageToStack(context.stack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    snap: FREE,
    ...(shift ? { shift } : {}),
  })
  const step = (state: EditSketchState, event: PdfToolEvent) =>
    reduceEditSketch(state, event, context, { detectMemory: null, detect: null, follow: null })
  const after = (state: EditSketchState, events: PdfToolEvent[]) =>
    events.reduce((now, event) => step(now, event).state, state)
  const begun = beginEditSketch('a1', context, null)
  const section = (state: EditSketchState) =>
    pdfSketchEdgeStates(editSketchDraft(context.document, state)!, state.sketch!)
  /** Finish through the command the host runs: the document after it. */
  const finish = (state: EditSketchState) => {
    const done = step(state, { type: 'enter' })
    expect(done.done).toBe(true)
    if (done.mutation) runPdfCommand(history, done.mutation)
    else if (done.edits?.length) runPdfCommand(history, setMarkupGeometriesMutation(done.edits))
    return history.document as PdfDocument
  }
  return { history, document, context, at, step, after, begun, section, finish }
}

type Setup = ReturnType<typeof setup>

const click = (pointer: ReturnType<Setup['at']>): PdfToolEvent => ({ type: 'click', pointer })
const command = (value: string): PdfToolEvent => ({
  type: 'typed',
  input: { field: 'sketch.command', value },
})
const mode = (value: string): PdfToolEvent => ({
  type: 'typed',
  input: { field: SKETCH_MODE_FIELD, value },
})
/** What the Inspector's row sends for `refs` (`sendSketchEdges`). */
const row = (refs: readonly PdfSketchSegmentRef[], run: unknown): PdfToolEvent => ({
  type: 'typed',
  input: { field: SKETCH_EDGE_SIDE_SLOPE_FIELD, value: sketchEdgesInput(refs, run) },
})
const dragged = (s: Setup, from: Point2, to: Point2): PdfToolEvent[] => [
  { type: 'drag-start', pointer: s.at(from) },
  { type: 'drag', pointer: s.at(to) },
  { type: 'drag-end', pointer: s.at(to) },
]
/** A rectangle drawn beside the room, its own filled part. */
const besideRoom = (s: Setup): PdfToolEvent[] => [
  mode('rectangle'),
  click(s.at({ x: 130, y: 130 })),
  click(s.at({ x: 150, y: 150 })),
  mode('modify'),
]
const BESIDE_EDGES: readonly Point2[] = [
  { x: 140, y: 130 },
  { x: 150, y: 140 },
  { x: 140, y: 150 },
  { x: 130, y: 140 },
]
const loopsOf = (document: PdfDocument) =>
  (document.records.markups[0].geometry as { loops: PdfMeasureVertex[][] }).loops
const runsOf = (loop: readonly PdfMeasureVertex[]) =>
  loop.map((vertex) => vertex.fields?.[SIDE_SLOPE_FIELD_ID])
const sideSlopeField = (document: PdfDocument) =>
  document.records.fields?.find((field) => field.id === SIDE_SLOPE_FIELD_ID)
/** The session with `run` typed on the edge at `point`. */
const typed = (s: Setup, state: EditSketchState, point: Point2, run: number | null) => {
  const picked = s.after(state, [click(s.at(point))])
  return s.after(picked, [row(s.section(picked)!.refs, run)])
}

beforeEach(() => clearStickyEdgeTags())

describe('values already on edges, through a session (no write)', () => {
  const saved = () =>
    setup({ loops: [[{ ...room[0], fields: slope(2) }, room[1], room[2], room[3]]] })

  it('an edge’s value stays when the session changes nothing', () => {
    const s = saved()
    expect(runsOf(loopsOf(s.finish(s.begun))[0])).toEqual([2, undefined, undefined, undefined])
  })

  it('stays when another corner moves', () => {
    const s = saved()
    const moved = s.after(s.begun, dragged(s, room[2], { x: 150, y: 150 }))
    expect(runsOf(loopsOf(s.finish(moved))[0])).toEqual([2, undefined, undefined, undefined])
  })
})

describe('typed through the session', () => {
  it('reaches the document at Finish, adding the fixed field when missing', () => {
    const s = setup()
    expect(sideSlopeField(s.document)).toBeUndefined()
    const document = s.finish(typed(s, s.begun, TOP, 2))
    expect(runsOf(loopsOf(document)[0])).toEqual([2, undefined, undefined, undefined])
    expect(sideSlopeField(document)).toMatchObject({ appliesTo: 'both', kind: 'number' })
  })

  it('leaves a field already in the list as it is', () => {
    const given = {
      id: SIDE_SLOPE_FIELD_ID,
      name: 'Batter',
      kind: 'number',
      order: 5,
      appliesTo: 'both',
    }
    const s = setup({ loops: [room] }, undefined, [given])
    const document = s.finish(typed(s, s.begun, TOP, 2))
    expect(sideSlopeField(document)).toEqual(given)
    expect(runsOf(loopsOf(document)[0])[0]).toBe(2)
  })

  it('Finish is one undo step, the field with the value', () => {
    const s = setup()
    const before = structuredClone(s.history.document.records)
    const document = s.finish(typed(s, s.begun, TOP, 2))
    expect(sideSlopeField(document)).toBeDefined()
    expect(s.history.canUndo).toBe(true)
    s.history.undo()
    expect(s.history.document.records).toEqual(before)
    expect(s.history.canUndo).toBe(false)
  })

  it('Cancel drops it: the document stays as it was', () => {
    const s = setup()
    const before = structuredClone(s.history.document)
    const cancelled = s.step(typed(s, s.begun, TOP, 2), { type: 'cancel' })
    expect(cancelled.done).toBe(true)
    expect(cancelled.edits ?? []).toEqual([])
    expect(cancelled.mutation).toBeUndefined()
    expect(s.history.document).toEqual(before)
  })

  it('is one step of the session: its Undo takes it back, Redo brings it again', () => {
    const s = setup()
    const picked = s.after(s.begun, [click(s.at(TOP))])
    const written = s.after(picked, [row(s.section(picked)!.refs, 2)])
    const past = (state: EditSketchState) => state.sketch!.machine.session!.past.length
    expect(past(written)).toBe(past(picked) + 1)
    const undone = s.after(written, [command('undo'), click(s.at(TOP))])
    expect(s.section(undone)?.sideSlope?.value).toBe('')
    const redone = s.after(undone, [command('redo'), click(s.at(TOP))])
    expect(s.section(redone)?.sideSlope?.value).toBe('1:2')
  })

  it('a row’s commit is no Finish', () => {
    const s = setup()
    const picked = s.after(s.begun, [click(s.at(TOP))])
    const committed = s.step(picked, row(s.section(picked)!.refs, 2))
    expect(committed.done).toBeFalsy()
    expect(committed.edits ?? []).toEqual([])
    expect(committed.mutation).toBeUndefined()
  })

  it('Vertical is a value: 0 overrides the object’s and is saved', () => {
    const s = setup({ loops: [room] }, slope(3))
    const written = typed(s, s.begun, TOP, 0)
    expect(s.section(written)?.sideSlope).toMatchObject({ value: 'Vertical', mixed: false })
    expect(runsOf(loopsOf(s.finish(written))[0])[0]).toBe(0)
  })

  it('blank goes back to the object’s value, the edge’s other values staying', () => {
    const s = setup({
      loops: [[{ ...room[0], fields: { ...slope(2), note: 5 } }, room[1], room[2], room[3]]],
    })
    const written = typed(s, s.begun, TOP, null)
    expect(s.section(written)?.sideSlope?.value).toBe('')
    expect(loopsOf(s.finish(written))[0][0].fields).toEqual({ note: 5 })
  })

  it('refuses what is no run', () => {
    const s = setup()
    const picked = s.after(s.begun, [click(s.at(TOP))])
    const { refs } = s.section(picked)!
    for (const value of [-1, 'steep', undefined])
      expect(s.step(picked, row(refs, value)).state.sketch?.sides).toBe(picked.sketch?.sides)
  })

  it('the draft takes it, the saved document does not', () => {
    const s = setup()
    const written = typed(s, s.begun, TOP, 2)
    const { document } = editSketchDraft(s.context.document, written)!
    expect(loopsOf(document)[0][0].fields).toEqual(slope(2))
    expect(loopsOf(s.history.document as PdfDocument)[0][0].fields).toBeUndefined()
  })
})

describe('what happens to a typed value in the session', () => {
  it('stays on both halves of an edge split later', () => {
    const s = setup()
    const split = s.after(typed(s, s.begun, TOP, 2), [
      {
        type: 'typed',
        input: { field: SKETCH_NODE_FIELD, value: pdfSketchNodeValue('add-node', TOP, 0.1) },
      },
      ...dragged(s, TOP, { x: 60, y: 5 }),
    ])
    const half = s.after(split, [click(s.at({ x: 35, y: 7.5 }))])
    expect(s.section(half)?.sideSlope?.value).toBe('1:2')
    const loop = loopsOf(s.finish(split))[0]
    expect(loop).toHaveLength(5)
    expect(runsOf(loop).filter((run) => run !== undefined)).toEqual([2, 2])
  })

  it('stays on an edge run the other way', () => {
    const s = setup()
    const written = typed(s, s.begun, TOP, 2)
    const { sides, machine } = written.sketch!
    const chains = machine.session!.chains
    const check = checkPdfSketch('measure-area', [reverseChain(chains[0])], undefined, sides)
    const loop = (check.geometry as { loops: PdfMeasureVertex[][] }).loops[0]
    const start = loop.findIndex((vertex) => vertex.x === room[1].x && vertex.y === room[1].y)
    expect(loop[(start + 1) % loop.length]).toMatchObject(room[0])
    expect(runsOf(loop)[start]).toBe(2)
    expect(runsOf(loop).filter((run) => run !== undefined)).toHaveLength(1)
  })

  it('two edges merged take the first edge’s value', () => {
    const s = setup()
    const merged = s.after(typed(s, typed(s, s.begun, TOP, 2), RIGHT, 3), [
      click(s.at(room[1])),
      command('delete'),
    ])
    const loop = loopsOf(s.finish(merged))[0]
    expect(loop).toHaveLength(3)
    expect(runsOf(loop)).toEqual([2, undefined, undefined])
  })

  it('a piece typed after a split wins over the value the whole edge began with', () => {
    const s = setup({ loops: [[{ ...room[0], fields: slope(1) }, room[1], room[2], room[3]]] })
    const split = s.after(s.begun, [
      {
        type: 'typed',
        input: { field: SKETCH_NODE_FIELD, value: pdfSketchNodeValue('add-node', TOP, 0.1) },
      },
      ...dragged(s, TOP, { x: 60, y: 5 }),
    ])
    const piece = typed(s, split, { x: 35, y: 7.5 }, 4)
    const merged = s.after(piece, [click(s.at({ x: 60, y: 5 })), command('delete')])
    const loop = loopsOf(s.finish(merged))[0]
    expect(loop).toHaveLength(4)
    expect(runsOf(loop)[0]).toBe(4)
  })

  it('is lost with its edge deleted, and a row holding that edge writes nothing', () => {
    const s = setup()
    const picked = s.after(s.begun, [click(s.at(TOP))])
    const { refs } = s.section(picked)!
    const written = s.after(picked, [row(refs, 2)])
    const gone = s.after(written, [click(s.at(TOP)), command('delete')])
    const sides = gone.sketch?.sides
    expect(s.after(gone, [row(refs, 3)]).sketch?.sides).toBe(sides)
  })

  it('a loop deleted takes its values with it', () => {
    const s = setup()
    const written = typed(s, s.after(s.begun, besideRoom(s)), BESIDE_EDGES[0], 2)
    expect(s.section(written)?.sideSlope?.value).toBe('1:2')
    const gone = s.after(written, [
      ...BESIDE_EDGES.map((edge, index) => click(s.at(edge, index > 0))),
      command('delete'),
    ])
    const loops = loopsOf(s.finish(gone))
    expect(loops).toHaveLength(1)
    expect(runsOf(loops[0]).every((run) => run === undefined)).toBe(true)
  })
})

describe('holes (`filledLoopIndexes`)', () => {
  it('takes none on a hole: the step refuses it and says why', () => {
    const s = setup({ loops: [room, hole] })
    const picked = s.after(s.begun, [click(s.at(HOLE_TOP))])
    const { refs } = s.section(picked)!
    const refused = s.step(picked, row(refs, 2))
    expect(refused.error).toBe(SKETCH_HOLE_SIDE_SLOPE_MESSAGE)
    expect(refused.state.sketch?.sides).toBe(picked.sketch?.sides)
  })

  it('the row of a hole has no edges to write to', () => {
    const s = setup({ loops: [room, hole] })
    const picked = s.after(s.begun, [click(s.at(HOLE_TOP))])
    expect(s.section(picked)?.sideSlope?.refs).toEqual([])
  })

  it('a hole among the selected is left out, whichever loop is first', () => {
    const s = setup({ loops: [hole, room] })
    const both = s.after(s.begun, [click(s.at(HOLE_TOP)), click(s.at(TOP, true))])
    const states = s.section(both)!
    expect(states.refs).toHaveLength(2)
    expect(states.sideSlope?.refs).toHaveLength(1)
    const loops = loopsOf(s.finish(s.after(both, [row(states.refs, 2)])))
    expect(runsOf(loops[0])).toEqual([undefined, undefined, undefined, undefined])
    expect(runsOf(loops[1])).toEqual([2, undefined, undefined, undefined])
  })

  it('still knows a hole while the sketch is invalid', () => {
    const s = setup({ loops: [room, hole] })
    const open = s.after(s.begun, [click(s.at(RIGHT)), command('delete'), click(s.at(HOLE_TOP))])
    expect(editSketchDraft(s.context.document, open)?.invalid).toBe(true)
    expect(s.section(open)?.sideSlope?.refs).toEqual([])
  })
})

describe('what the row reads', () => {
  it('a new edge: blank, the object’s value as inherited', () => {
    const s = setup({ loops: [room] }, slope(3))
    const beside = s.after(s.begun, [...besideRoom(s), click(s.at(BESIDE_EDGES[0]))])
    expect(s.section(beside)?.sideSlope).toMatchObject({
      value: '',
      mixed: false,
      inherited: '1:3',
    })
  })

  it('with nothing to inherit, Vertical', () => {
    const s = setup()
    const picked = s.after(s.begun, [click(s.at(TOP))])
    expect(s.section(picked)?.sideSlope).toMatchObject({ value: '', inherited: 'Vertical' })
  })

  it('several with different values read Mixed; the same value, it', () => {
    const s = setup()
    const one = typed(s, s.begun, TOP, 2)
    const mixed = s.after(one, [click(s.at(RIGHT, true))])
    expect(s.section(mixed)?.sideSlope).toMatchObject({ value: '', mixed: true })
    const same = s.after(mixed, [row(s.section(mixed)!.refs, 2)])
    expect(s.section(same)?.sideSlope).toMatchObject({ value: '1:2', mixed: false })
    expect(runsOf(loopsOf(s.finish(same))[0])).toEqual([2, 2, undefined, undefined])
  })

  it('an edge at the object’s value beside one inheriting it is not Mixed', () => {
    const s = setup({ loops: [room] }, slope(2))
    const one = typed(s, s.begun, TOP, 2)
    const both = s.after(one, [click(s.at(RIGHT, true))])
    expect(s.section(both)?.sideSlope).toMatchObject({ value: '1:2', mixed: false })
  })

  it('is only an area’s', () => {
    const s = setup()
    s.document.records.markups[0] = {
      ...s.document.records.markups[0],
      kind: 'measure-perimeter',
    } as PdfMarkup
    const begun = beginEditSketch('a1', s.context, null)
    const picked = s.after(begun, [click(s.at(TOP))])
    const { sideSlope, refs } = s.section(picked)!
    expect(sideSlope).toBeNull()
    expect(s.step(picked, row(refs, 2)).state.sketch?.sides).toBe(picked.sketch?.sides)
  })

  it('a field that does not reach the object’s family gives no row', () => {
    const s = setup()
    s.document.records.fields = [
      {
        id: SIDE_SLOPE_FIELD_ID,
        name: 'Side slope',
        kind: 'number',
        order: 0,
        appliesTo: 'both',
        usedBy: ['another-family'],
      } as never,
    ]
    const family = { id: 'this-family', name: 'Pits', order: 0, family: { fieldIds: [] } }
    s.document.records.takeoffFolders = [family as never]
    for (const type of s.document.records.measurementTypes) type.folderId = family.id
    const picked = s.after(s.begun, [click(s.at(TOP))])
    expect(s.section(picked)?.sideSlope).toBeNull()
  })

  it('a read-only field gives no row', () => {
    const s = setup()
    s.document.records.fields = [
      {
        id: SIDE_SLOPE_FIELD_ID,
        name: 'Side slope',
        kind: 'number',
        order: 0,
        appliesTo: 'both',
        readOnly: true,
      } as never,
    ]
    const picked = s.after(s.begun, [click(s.at(TOP))])
    expect(s.section(picked)?.sideSlope).toBeNull()
  })

  it('a seam’s cut takes none, as its badge does not', () => {
    const s = setup({
      loops: [[room[0], { ...room[1], seamEdge: true }, room[2], room[3]]],
    })
    const seam = s.after(s.begun, [click(s.at(RIGHT))])
    expect(s.section(seam)?.sideSlope?.refs).toEqual([])
    const plain = s.after(s.begun, [click(s.at(TOP))])
    expect(s.section(plain)?.sideSlope?.refs).toHaveLength(1)
  })
})

describe('a region Finish repairs (SI-2’s open point)', () => {
  /** A square drawn on the outline's left edge: Finish makes it a notch, one loop. */
  const notched = (s: Setup): PdfToolEvent[] => [
    mode('rectangle'),
    click(s.at({ x: 10, y: 40 })),
    click(s.at({ x: 30, y: 60 })),
    mode('modify'),
  ]
  /** The edge along the top, whichever way Finish runs the loop it repaired. */
  const topEdge = (loop: readonly PdfMeasureVertex[]) =>
    loop.find((vertex, index) => vertex.y === 10 && loop[(index + 1) % loop.length].y === 10)
  const repaired = (s: Setup, state: EditSketchState) => {
    expect(editSketchDraft(s.context.document, state)?.invalid).toBe(false)
    const check = checkPdfSketch(
      'measure-area',
      state.sketch!.machine.session!.chains,
      undefined,
      state.sketch!.sides,
    )
    expect(check.repairs?.length).toBeGreaterThan(0)
    return state
  }

  it('what the row reads is what Finish saves, for a value typed on the outline', () => {
    const s = setup()
    const written = repaired(s, typed(s, s.after(s.begun, notched(s)), TOP, 2))
    expect(s.section(written)?.sideSlope?.value).toBe('1:2')
    const loops = loopsOf(s.finish(written))
    expect(loops).toHaveLength(1)
    expect(topEdge(loops[0])?.fields).toEqual(slope(2))
  })

  it('and for an edge moved after it was typed', () => {
    const s = setup()
    const moved = repaired(
      s,
      s.after(
        typed(s, s.after(s.begun, notched(s)), TOP, 2),
        dragged(s, room[1], { x: 150, y: 10 }),
      ),
    )
    const picked = s.after(moved, [click(s.at({ x: 80, y: 10 }))])
    expect(s.section(picked)?.sideSlope?.value).toBe('1:2')
    expect(topEdge(loopsOf(s.finish(moved))[0])?.fields).toEqual(slope(2))
  })

  it('and for an edge that held its value when the session began, then moved', () => {
    const s = setup({ loops: [[{ ...room[0], fields: slope(2) }, room[1], room[2], room[3]]] })
    const moved = repaired(
      s,
      s.after(s.after(s.begun, notched(s)), dragged(s, room[1], { x: 150, y: 10 })),
    )
    const picked = s.after(moved, [click(s.at({ x: 80, y: 10 }))])
    expect(s.section(picked)?.sideSlope?.value).toBe('1:2')
    expect(topEdge(loopsOf(s.finish(moved))[0])?.fields).toEqual(slope(2))
  })

  it('a value cleared on the moved edge stays cleared', () => {
    const s = setup({ loops: [[{ ...room[0], fields: slope(2) }, room[1], room[2], room[3]]] })
    const moved = s.after(s.after(s.begun, notched(s)), dragged(s, room[1], { x: 150, y: 10 }))
    const cleared = repaired(s, typed(s, moved, { x: 80, y: 10 }, null))
    expect(s.section(cleared)?.sideSlope?.value).toBe('')
    expect(topEdge(loopsOf(s.finish(cleared))[0])?.fields).toBeUndefined()
  })

  it('an outline edge the notch cuts: both pieces hold it, as the row says', () => {
    const s = setup()
    const written = repaired(s, typed(s, s.after(s.begun, notched(s)), { x: 10, y: 90 }, 2))
    expect(s.section(written)?.sideSlope?.value).toBe('1:2')
    const held = loopsOf(s.finish(written))[0].filter((vertex) => vertex.fields)
    expect(held).toHaveLength(2)
    expect(held.every((vertex) => vertex.x === 10)).toBe(true)
  })

  it('the notch’s own edges read as a hole in the session, though Finish makes them the outline', () => {
    const s = setup()
    const picked = s.after(s.begun, [...notched(s), click(s.at({ x: 20, y: 40 }))])
    expect(s.section(picked)?.sideSlope?.refs).toEqual([])
  })
})

describe('the write path', () => {
  it('gives null when nothing changes', () => {
    const s = setup()
    const picked = s.after(s.begun, [click(s.at(TOP))])
    const { refs } = s.section(picked)!
    const chains = picked.sketch!.machine.session!.chains
    expect(withSketchSegmentFields(null, chains, refs, (fields) => fields)).toBeNull()
  })
})
