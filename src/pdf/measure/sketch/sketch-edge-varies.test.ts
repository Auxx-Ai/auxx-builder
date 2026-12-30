/**
 * Varies depths on the edges selected in Edit sketch.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../editor/snap/settings'
import type { SketchChain } from '../../../geometry/sketch'
import type { Point2 } from '../../../geometry/vec2'
import { MIXED_PLACEHOLDER } from '../../../ui/measurement-field'
import { runPdfCommand } from '../../commands/history'
import { setMarkupGeometriesMutation } from '../../commands/markups'
import { markupHistory } from '../../commands/test-fixtures'
import { VARYING_TEXTS } from '../../commands/varying-fields'
import type { PdfDocument } from '../../model/document'
import {
  createCalibration,
  createMeasurementMarkup,
  defaultMeasureFormat,
} from '../../model/factory'
import type { PdfMarkup } from '../../model/markup'
import type { PdfMeasureAreaGeometry } from '../../model/measurement'
import {
  memoryMarkupStyleDefaults,
  type PdfToolContext,
  type PdfToolEvent,
} from '../../tools/common'
import { pageToStack, stackPages } from '../../view/page-layout'
import { SKETCH_ARROW_VALUES, sketchArrowInput } from './arrow-tool'
import { checkPdfSketch, type PdfSketchSegmentRef } from './chains'
import { editSketchDraft } from './edit-sketch-draft'
import {
  beginEditSketch,
  type EditSketchState,
  editSketchShownMarkup,
  reduceEditSketch,
} from './edit-sketch-tool'
import { withSketchPointValues, withSketchSurface } from './fold-tool'
import { pdfSketchEdgeStates } from './sketch-edges'
import {
  pdfSketchFoldsLive,
  type PdfSketchEdgePoints,
  SKETCH_EDGE_POINTS_FIELD,
  SKETCH_EDGE_VARIES_FIELD,
  sketchEdgesInput,
  SKETCH_MODE_FIELD,
  pdfSketchNodeValue,
  SKETCH_NODE_FIELD,
} from './sketch-session'

const v = (id: string, x: number, y: number) => ({ id, x, y })
const square: SketchChain = {
  id: 'c1',
  closed: true,
  vertices: [v('a', 10, 10), v('n', 60, 10), v('b', 110, 10), v('c', 110, 110), v('d', 10, 110)],
}
const saved: PdfMeasureAreaGeometry = {
  varyingFieldIds: ['depth'],
  loops: [
    [
      { x: 10, y: 10, varying: { depth: 100 } },
      { x: 110, y: 10, varying: { depth: 100 } },
      { x: 110, y: 110, varying: { depth: 100 } },
      { x: 10, y: 110, varying: { depth: 100 } },
    ],
  ],
}
const heldPoints = {
  a: { depth: 100 },
  b: { depth: 100 },
  c: { depth: 100 },
  d: { depth: 100 },
  n: { depth: 700 },
}
const depthAt = (geometry: PdfMeasureAreaGeometry, x: number, y: number) =>
  geometry.loops.flat().find((p) => Math.abs(p.x - x) < 1e-6 && Math.abs(p.y - y) < 1e-6)?.varying
    ?.depth

const finish = (
  chains: SketchChain[],
  held: Record<string, Record<string, number>> = heldPoints,
) => {
  const check = checkPdfSketch('measure-area', chains)
  expect(check.valid).toBe(true)
  return withSketchSurface(
    check.geometry as PdfMeasureAreaGeometry,
    saved,
    chains,
    { points: held },
    [],
  )
}

describe('a value typed on a new point, through a Finish whose vertices no longer align', () => {
  it('a region Finish repairs: a square on the outline, a notch', () => {
    const over: SketchChain = {
      id: 'c2',
      closed: true,
      vertices: [v('e', 10, 40), v('f', 30, 40), v('g', 30, 60), v('h', 10, 60)],
    }
    const out = finish([square, over])
    expect(out.loops).toHaveLength(1)
    expect(depthAt(out, 60, 10)).toBe(700)
  })

  it('an outline opened and drawn shut again: two chains, one loop', () => {
    const line: SketchChain = {
      id: 'c1',
      closed: false,
      vertices: [
        v('a', 10, 10),
        v('n', 60, 10),
        v('b', 110, 10),
        v('c', 110, 110),
        v('d', 10, 110),
      ],
    }
    const drawn: SketchChain = {
      id: 'c2',
      closed: false,
      vertices: [v('d2', 10, 110), v('a2', 10, 10)],
    }
    const out = finish([line, drawn])
    expect(out.loops).toHaveLength(1)
    expect(depthAt(out, 60, 10)).toBe(700)
  })

  it('two loops of one size, a hole listed first: same counts, another order', () => {
    const hole: SketchChain = {
      id: 'c0',
      closed: true,
      vertices: [v('p', 30, 30), v('q', 50, 30), v('r', 50, 50), v('s', 30, 50)],
    }
    const outer: SketchChain = {
      id: 'c1',
      closed: true,
      vertices: [v('a', 10, 10), v('b', 110, 10), v('c', 110, 110), v('d', 10, 110)],
    }
    const out = finish([hole, outer], {
      a: { depth: 100 },
      b: { depth: 100 },
      c: { depth: 100 },
      d: { depth: 100 },
      p: { depth: 700 },
      q: { depth: 700 },
      r: { depth: 700 },
      s: { depth: 700 },
    })
    expect(depthAt(out, 30, 30)).toBe(700)
    expect(depthAt(out, 10, 10)).toBe(100)
  })
})

// ── Through the session: the rows' step, Finish, Undo and Cancel ─────────────────────────────

const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }
const room = [
  { x: 10, y: 10 },
  { x: 110, y: 10 },
  { x: 110, y: 110 },
  { x: 10, y: 110 },
]
const deep = (depth: number) => ({ varying: { depth } })
const flat = room.map((p) => ({ ...p, ...deep(100) }))
const TOP: Point2 = { x: 60, y: 10 }
const RIGHT: Point2 = { x: 110, y: 60 }
const BOTTOM: Point2 = { x: 60, y: 110 }
const DEPTH = { id: 'depth', name: 'Depth', kind: 'length', order: 0 }
const FOAM = { id: 'foam', name: 'Foam height', kind: 'length', order: 1, canVary: true }

function setup(
  geometry: unknown = { loops: [flat], varyingFieldIds: ['depth'] },
  kind = 'measure-area',
) {
  const markup = createMeasurementMarkup(
    markupHistory().document,
    { kind, pageId: 'page-1', geometry, author: 'Ann' } as never,
    () => 'a1',
  ) as PdfMarkup
  const history = markupHistory([markup], { fields: [DEPTH, FOAM] as never })
  const document = history.document as PdfDocument
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 1,
        source: { kind: 'preset', presetId: 'one' },
        format: defaultMeasureFormat('metric'),
      },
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
  const at = (p: Point2) => ({
    stack: pageToStack(context.stack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    snap: FREE,
  })
  const step = (state: EditSketchState, event: PdfToolEvent) =>
    reduceEditSketch(state, event, context, { detectMemory: null, detect: null, follow: null })
  const after = (state: EditSketchState, events: PdfToolEvent[]) =>
    events.reduce((now, event) => step(now, event).state, state)
  const begun = beginEditSketch('a1', context, null)
  const section = (state: EditSketchState) =>
    pdfSketchEdgeStates(editSketchDraft(context.document, state)!, state.sketch!)
  const click = (p: Point2): PdfToolEvent => ({ type: 'click', pointer: at(p) })
  const shift = (p: Point2): PdfToolEvent => ({
    type: 'click',
    pointer: { ...at(p), shift: true },
  })
  const drag = (from: Point2, to: Point2): PdfToolEvent[] => [
    { type: 'drag-start', pointer: at(from) },
    { type: 'drag', pointer: at(to) },
    { type: 'drag-end', pointer: at(to) },
  ]
  /** Finish, through the command the host runs: the saved geometry, and how many undo steps. */
  const finish = (state: EditSketchState) => {
    const before = structuredClone(history.document.records)
    const done = step(state, { type: 'enter' })
    expect(done.done).toBe(true)
    if (done.mutation) runPdfCommand(history, done.mutation)
    else if (done.edits?.length) runPdfCommand(history, setMarkupGeometriesMutation(done.edits))
    const geometry = structuredClone(
      (history.document as PdfDocument).records.markups[0].geometry,
    ) as PdfMeasureAreaGeometry
    // One undo step takes it all back.
    let steps = 0
    if (history.canUndo) {
      history.undo()
      steps = 1
      expect(history.document.records).toEqual(before)
      history.redo()
    }
    return { geometry, steps }
  }
  return { context, at, step, after, begun, section, click, shift, drag, finish }
}

type Setup = ReturnType<typeof setup>

const command = (value: string): PdfToolEvent => ({
  type: 'typed',
  input: { field: 'sketch.command', value },
})
const mode = (value: string): PdfToolEvent => ({
  type: 'typed',
  input: { field: SKETCH_MODE_FIELD, value },
})
const points = (
  refs: readonly PdfSketchSegmentRef[],
  end: PdfSketchEdgePoints['end'],
  value: number | null,
  fieldId = 'depth',
): PdfToolEvent => ({
  type: 'typed',
  input: {
    field: SKETCH_EDGE_POINTS_FIELD,
    value: sketchEdgesInput(refs, { fieldId, end, value } satisfies PdfSketchEdgePoints),
  },
})
const turnOn = (fieldId: string): PdfToolEvent => ({
  type: 'typed',
  input: { field: SKETCH_EDGE_VARIES_FIELD, value: fieldId },
})
const notch = (s: Setup): PdfToolEvent[] => [
  mode('rectangle'),
  s.click({ x: 10, y: 40 }),
  s.click({ x: 30, y: 60 }),
  mode('modify'),
]
/** The session with `value` written to `end` of the edge at `place`. */
const typed = (
  s: Setup,
  state: EditSketchState,
  place: Point2,
  end: PdfSketchEdgePoints['end'],
  value: number | null,
) => {
  const picked = s.after(state, [s.click(place)])
  return s.after(picked, [points(s.section(picked)!.refs, end, value)])
}
const depthRows = (s: Setup, state: EditSketchState) =>
  s.section(state)?.depths?.fields.find((field) => field.fieldId === 'depth')?.rows
const rowNamed = (rows: ReturnType<typeof depthRows>, title: string) =>
  rows?.find((row) => row.title === title)

describe('a new point typed on, then a further edit, through the session', () => {
  /** Insert vertex on the top edge's middle, then drawn up: a new point at (60, 5). */
  const NEW: Point2 = { x: 60, y: 5 }
  const withNew = (s: Setup) =>
    s.after(s.begun, [
      {
        type: 'typed',
        input: { field: SKETCH_NODE_FIELD, value: pdfSketchNodeValue('add-node', TOP, 0.1) },
      },
      ...s.drag(TOP, NEW),
    ])

  it('Finish keeps it where a square on the outline makes the region repair', () => {
    const s = setup()
    const written = typed(s, withNew(s), { x: 35, y: 7.5 }, 'end', 700)
    const { geometry } = s.finish(s.after(written, notch(s)))
    expect(geometry.loops).toHaveLength(1)
    expect(depthAt(geometry, NEW.x, NEW.y)).toBe(700)
  })

  it('and where it moved after it was typed', () => {
    const s = setup()
    const written = typed(s, withNew(s), { x: 35, y: 7.5 }, 'end', 700)
    const moved = s.after(written, [...notch(s), ...s.drag(NEW, { x: 70, y: 0 })])
    const { geometry } = s.finish(moved)
    expect(geometry.loops).toHaveLength(1)
    expect(depthAt(geometry, 70, 0)).toBe(700)
  })

  it('and where the outline was opened and drawn shut again', () => {
    const s = setup()
    const written = typed(s, withNew(s), { x: 35, y: 7.5 }, 'end', 700)
    const opened = s.after(written, [s.click(RIGHT), command('delete')])
    expect(editSketchDraft(s.context.document, opened)?.invalid).toBe(true)
    const shut = s.after(opened, [
      mode('chain'),
      s.click(room[1]),
      s.click(room[2]),
      { type: 'double-click' },
      mode('modify'),
    ])
    const { geometry } = s.finish(shut)
    expect(geometry.loops).toHaveLength(1)
    expect(depthAt(geometry, NEW.x, NEW.y)).toBe(700)
    expect(depthAt(geometry, 110, 10)).toBe(100)
  })

  it('a drag running shows the values on the points as they move, for the preview and the 3D tile', () => {
    const s = setup()
    const written = typed(s, s.begun, TOP, 'start', 500)
    const running = s.after(written, [
      { type: 'drag-start', pointer: s.at(room[0]) },
      { type: 'drag', pointer: s.at({ x: 5, y: 5 }) },
    ])
    const shown = editSketchShownMarkup(running)!.geometry as PdfMeasureAreaGeometry
    expect(depthAt(shown, 5, 5)).toBe(500)
    expect(depthAt(shown, 110, 110)).toBe(100)
  })
})

describe('the rows of one edge (SI7)', () => {
  it('one edge has a Start and an End, reading as its badge does on the sheet', () => {
    const s = setup()
    const top = s.after(s.begun, [s.click(TOP)])
    expect(depthRows(s, top)?.map((row) => row.title)).toEqual(['Depth start', 'Depth end'])
    expect(depthRows(s, top)?.map((row) => row.end)).toEqual(['start', 'end'])
    // The bottom edge runs right to left in its chain; its Start is still its left end.
    const bottom = s.after(s.begun, [s.click(BOTTOM)])
    expect(depthRows(s, bottom)?.map((row) => row.end)).toEqual(['end', 'start'])
  })

  it('Start and End reach their own points at Finish, in one undo step', () => {
    const s = setup()
    const written = typed(s, typed(s, s.begun, TOP, 'start', 300), TOP, 'end', 400)
    const rows = depthRows(s, written)
    expect(rowNamed(rows, 'Depth start')?.value).toContain('300')
    expect(rowNamed(rows, 'Depth end')?.value).toContain('400')
    const { geometry, steps } = s.finish(written)
    expect(steps).toBe(1)
    expect(geometry.loops[0].map((p) => p.varying?.depth)).toEqual([300, 400, 100, 100])
  })

  it('an end is shared: the neighbouring edge shows it', () => {
    const s = setup()
    const written = typed(s, s.begun, TOP, 'end', 400)
    const right = s.after(written, [s.click(RIGHT)])
    expect(rowNamed(depthRows(s, right), 'Depth start')?.value).toContain('400')
    expect(rowNamed(depthRows(s, right), 'Depth end')?.value).toContain('100')
  })

  it('a blank unsets the point, and it stays unset at Finish rather than taking its place’s value', () => {
    const s = setup()
    const written = typed(s, s.begun, TOP, 'start', null)
    expect(rowNamed(depthRows(s, written), 'Depth start')?.value).toBe('')
    const { geometry } = s.finish(written)
    expect(geometry.loops[0][0].varying).toBeUndefined()
    expect(geometry.loops[0][1].varying).toEqual({ depth: 100 })
  })

  it('a negative value is refused', () => {
    const s = setup()
    const picked = s.after(s.begun, [s.click(TOP)])
    const step = s.step(picked, points(s.section(picked)!.refs, 'start', -1))
    expect(step.error).toBe(VARYING_TEXTS.negative)
    expect(s.section(step.state)?.depths?.fields[0].rows[0].value).toContain('100')
  })

  it('writes to the edges the row captured, whatever is selected by then (risk 1)', () => {
    const s = setup()
    const top = s.after(s.begun, [s.click(TOP)])
    const { refs } = s.section(top)!
    const elsewhere = s.after(top, [s.click(BOTTOM), points(refs, 'end', 400)])
    expect(s.finish(elsewhere).geometry.loops[0].map((p) => p.varying?.depth)).toEqual([
      100, 400, 100, 100,
    ])
  })
})

describe('the row of several edges (SI7)', () => {
  it('one value on all their points', () => {
    const s = setup()
    const two = s.after(s.begun, [s.click(TOP), s.shift(BOTTOM)])
    const rows = depthRows(s, two)
    expect(rows?.map((row) => [row.title, row.end])).toEqual([['Depth', 'both']])
    const { geometry } = s.finish(s.after(two, [points(s.section(two)!.refs, 'both', 250)]))
    expect(geometry.loops[0].map((p) => p.varying?.depth)).toEqual([250, 250, 250, 250])
  })

  it('edges that differ read Mixed', () => {
    const s = setup()
    const written = typed(s, s.begun, TOP, 'start', 300)
    const row = depthRows(s, s.after(written, [s.click(TOP), s.shift(BOTTOM)]))?.[0]
    expect(row?.value).toBe('')
    expect(row?.placeholder).toBe(MIXED_PLACEHOLDER)
  })
})

describe('Undo and Cancel', () => {
  it('session Undo takes a value back, and Redo returns it', () => {
    const s = setup()
    const written = typed(s, s.begun, TOP, 'start', 300)
    const undone = s.after(written, [command('undo')])
    expect(undone.sketch!.surface!.points).toEqual(s.begun.sketch!.surface!.points)
    const redone = s.after(undone, [command('redo')])
    expect(s.finish(redone).geometry.loops[0][0].varying).toEqual({ depth: 300 })
  })

  it('Undo of a further edit leaves the value', () => {
    const s = setup()
    const written = typed(s, s.begun, TOP, 'start', 300)
    const undone = s.after(written, [...s.drag(room[2], { x: 120, y: 120 }), command('undo')])
    expect(s.finish(undone).geometry.loops[0].map((p) => p.varying?.depth)).toEqual([
      300, 100, 100, 100,
    ])
  })

  it('Cancel drops the values and the turned-on Varies', () => {
    const s = setup()
    const written = s.after(typed(s, s.begun, TOP, 'start', 300), [turnOn('foam')])
    const done = s.step(written, { type: 'cancel' })
    expect(done.done).toBe(true)
    expect(done.edits ?? []).toEqual([])
    expect(done.mutation).toBeUndefined()
  })
})

describe('a slope arrow holds the field', () => {
  const arrow = {
    specify: 'values' as const,
    tail: { x: 10, y: 60 },
    head: { x: 110, y: 60 },
    tailValue: 100,
    headValue: 300,
  }
  const plain = () =>
    setup({ loops: [room], varyingFieldIds: ['depth'], varyingArrows: { depth: arrow } })

  it('the rows read its plane, read only, and say why', () => {
    const s = plain()
    const field = s.section(s.after(s.begun, [s.click(TOP)]))?.depths?.fields[0]
    expect(field?.held).toBe(VARYING_TEXTS.arrowHolds('Depth'))
    expect(field?.rows.map((row) => row.value)).toEqual(['100 mm', '300 mm'])
  })

  it('the step refuses it', () => {
    const s = plain()
    const picked = s.after(s.begun, [s.click(TOP)])
    const step = s.step(picked, points(s.section(picked)!.refs, 'start', 200))
    expect(step.error).toBe(VARYING_TEXTS.arrowHolds('Depth'))
    expect(step.state.sketch!.surface).toBe(picked.sketch!.surface)
  })

  it('removed in the session, a value typed since wins over the plane it leaves', () => {
    const s = setup({ loops: [room], varyingFieldIds: ['depth'], varyingArrows: { depth: arrow } })
    const open = reduceFor(s, {
      type: 'typed',
      input: { field: SKETCH_ARROW_VALUES, value: sketchArrowInput({ remove: true }) },
    })
    const written = typed(s, open, TOP, 'start', 700)
    const { geometry } = s.finish(written)
    expect(geometry.varyingArrows).toBeUndefined()
    expect(depthAt(geometry, 10, 10)).toBe(700)
    expect(depthAt(geometry, 110, 10)).toBe(300)
  })
})

/** The session with the arrow's fields open, then `event`. */
function reduceFor(s: Setup, event: PdfToolEvent): EditSketchState {
  const context = s.context
  const open = beginEditSketch('a1', context, null, false, undefined, 'depth')
  return s.after(open, [event])
}

describe('turning Varies on in the session (SI8)', () => {
  const none = () => setup({ loops: [room] })

  it('a field that can vary is offered, and turning it on is held until Finish', () => {
    const s = none()
    const picked = s.after(s.begun, [s.click(TOP)])
    expect(picked.sketch!.surface?.arrowsOnly).toBe(true)
    expect(s.section(picked)?.depths?.offers.map((offer) => offer.fieldId)).toEqual([
      'depth',
      'foam',
    ])
    expect(s.section(picked)?.depths?.fields).toEqual([])
    const on = s.after(picked, [turnOn('depth')])
    expect(on.sketch!.surface?.arrowsOnly).toBeUndefined()
    expect(pdfSketchFoldsLive(on.sketch!)).toBe(true)
    expect(s.section(on)?.depths?.fields.map((field) => field.fieldId)).toEqual(['depth'])
    expect(s.section(on)?.depths?.offers.map((offer) => offer.fieldId)).toEqual(['foam'])
    const { geometry, steps } = s.finish(on)
    expect(steps).toBe(1)
    expect(geometry.varyingFieldIds).toEqual(['depth'])
  })

  it('blank and flagged until it has values (VF29)', () => {
    const s = none()
    const on = s.after(s.begun, [s.click(TOP), turnOn('depth')])
    const rows = depthRows(s, on)
    expect(rows?.[0].value).toBe('')
    expect(rows?.[0].placeholder).toBe('')
    expect(rows?.[0].flagged).toMatch(/^Depth varies/)
  })

  it('a first value typed shows in its row, with too few for a plane (VF29)', () => {
    const s = none()
    const on = s.after(s.begun, [s.click(TOP), turnOn('depth')])
    const [first] = depthRows(s, on) ?? []
    const written = s.after(on, [points(s.section(on)!.refs, first!.end, 300)])
    expect(rowNamed(depthRows(s, written), first!.title)?.value).toContain('300')
  })

  it('Undo turns it back off, Fold and all', () => {
    const s = none()
    const on = s.after(s.begun, [turnOn('depth')])
    const undone = s.after(on, [command('undo')])
    expect(undone.sketch!.surface?.arrowsOnly).toBe(true)
    expect(undone.sketch!.surface?.varyingFieldIds).toBeUndefined()
    expect(pdfSketchFoldsLive(undone.sketch!)).toBe(false)
  })

  it('a field not set up to vary is refused', () => {
    const s = none()
    s.context.document.records.fields!.push({
      id: 'beam',
      name: 'Beam',
      kind: 'length',
      order: 2,
    } as never)
    const step = s.step(s.begun, turnOn('beam'))
    expect(step.error).toBe(VARYING_TEXTS.notSetUp('Beam'))
  })

  it('values typed on it reach the document with it', () => {
    const s = none()
    const on = s.after(s.begun, [s.click(TOP), turnOn('depth')])
    const { refs } = s.section(on)!
    const { geometry } = s.finish(s.after(on, [points(refs, 'both', 500)]))
    expect(geometry.varyingFieldIds).toEqual(['depth'])
    expect(depthAt(geometry, 10, 10)).toBe(500)
    expect(depthAt(geometry, 110, 10)).toBe(500)
  })
})

describe('a new edge (the plan’s "A new edge shows")', () => {
  it('a new point on an edge shows the surface’s depth at that place, as Finish saves it', () => {
    const slope = setup({
      loops: [
        [
          { ...room[0], ...deep(100) },
          { ...room[1], ...deep(300) },
          { ...room[2], ...deep(300) },
          { ...room[3], ...deep(100) },
        ],
      ],
      varyingFieldIds: ['depth'],
    })
    const split = slope.after(slope.begun, [
      mode('fold'),
      slope.click(TOP),
      slope.click(BOTTOM),
      mode('modify'),
    ])
    const half = slope.after(split, [slope.click({ x: 35, y: 10 })])
    const shown = rowNamed(depthRows(slope, half), 'Depth end')
    expect(shown?.value).toContain('200')
    expect(depthAt(slope.finish(split).geometry, 60, 10)).toBe(200)
  })

  it('a new point takes the surface as typed, not as it began', () => {
    const s = setup()
    const written = typed(s, typed(s, s.begun, TOP, 'start', 300), TOP, 'end', 500)
    const split = s.after(written, [mode('fold'), s.click(TOP), s.click(BOTTOM), mode('modify')])
    expect(depthAt(s.finish(split).geometry, 60, 10)).toBe(400)
  })

  it('a neighbour typed later leaves a new point’s value as it stood', () => {
    const s = setup()
    const split = s.after(s.begun, [mode('fold'), s.click(TOP), s.click(BOTTOM), mode('modify')])
    const written = typed(s, split, { x: 35, y: 10 }, 'start', 900)
    expect(depthAt(s.finish(written).geometry, 60, 10)).toBe(100)
  })

  it('a rectangle apart is blank and worked out from the plane of the others, then flagged where none is', () => {
    const s = setup()
    const drawn = s.after(s.begun, [
      mode('rectangle'),
      s.click({ x: 130, y: 130 }),
      s.click({ x: 150, y: 150 }),
      mode('modify'),
      s.click({ x: 140, y: 130 }),
    ])
    const row = depthRows(s, drawn)?.[0]
    expect(row?.value).toBe('')
    expect(row?.placeholder).toContain('100')
    expect(row?.flagged).toBeNull()
  })

  it('areas only: a perimeter has no depth rows', () => {
    const s = setup({ loops: [room] }, 'measure-perimeter')
    expect(s.section(s.after(s.begun, [s.click(TOP)]))?.depths).toBeNull()
  })
})

describe('what is put back where a repair dropped a point', () => {
  it('the point splits the edge it lies on, which keeps its own values', () => {
    const over: SketchChain = {
      id: 'c2',
      closed: true,
      vertices: [v('e', 10, 40), v('f', 30, 40), v('g', 30, 60), v('h', 10, 60)],
    }
    const check = checkPdfSketch('measure-area', [square, over])
    const loops = (check.geometry as PdfMeasureAreaGeometry).loops.map((loop) =>
      loop.map((vertex) =>
        vertex.y === 10 && vertex.x === 10 ? { ...vertex, fields: { note: 1 } } : vertex,
      ),
    )
    const out = withSketchSurface({ loops }, saved, [square, over], { points: heldPoints }, [])
    const put = out.loops.flat().find((p) => p.x === 60 && p.y === 10)
    expect(put?.varying).toEqual({ depth: 700 })
  })
})

describe('vertices at one place', () => {
  it('a value goes on every vertex there, so the two cannot disagree', () => {
    const chains: SketchChain[] = [
      { id: 'c1', closed: false, vertices: [v('a', 0, 0), v('b', 100, 0)] },
      { id: 'c2', closed: false, vertices: [v('b2', 100, 0), v('c', 100, 100)] },
    ]
    const next = withSketchPointValues({ points: {} }, chains, [], ['b'], 'depth', 400)
    expect(next?.points.b).toEqual({ depth: 400 })
    expect(next?.points.b2).toEqual({ depth: 400 })
    expect(next?.points.a).toEqual({})
  })

  it('nothing changes: null, so no Undo step', () => {
    const chains: SketchChain[] = [
      { id: 'c1', closed: false, vertices: [v('a', 0, 0), v('b', 100, 0)] },
    ]
    const surface = { points: { a: { depth: 400 } } }
    expect(withSketchPointValues(surface, chains, [], ['a'], 'depth', 400)).toBeNull()
  })
})
