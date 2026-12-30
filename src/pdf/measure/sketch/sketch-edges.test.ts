/**
 * The Inspector's edge section during Edit sketch: session refs to the draft's edges; the length on
 * a draft and while invalid; Edge tags through a row on one and several edges, through split, merge
 * and delete; Cancel and a new tag choice (risk 5); refs captured at focus (risk 1); Enter in a row
 * (risk 2).
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { markupHistory } from '../../commands/test-fixtures'
import { pdfFieldChipActions } from '../../app/status-fields'
import { runPdfCommand } from '../../commands/history'
import { pdfCommandRefusal } from '../../inspector/run-command'
import {
  createCalibration,
  createMeasurementMarkup,
  defaultMeasureFormat,
} from '../../model/factory'
import type { PdfDocument } from '../../model/document'
import type { PdfMarkup } from '../../model/markup'
import type { PdfMeasureVertex } from '../../model/measurement'
import {
  edgeTagChipValue,
  memoryMarkupStyleDefaults,
  type PdfToolContext,
  type PdfToolEvent,
} from '../../tools/common'
import { toolKeepsEnter } from '../../tools/host/use-pdf-tool-host'
import { clearStickyEdgeTags, stickyEdgeTags } from '../../tools/measure/chain/measure-tool-common'
import { pageToStack, stackPages } from '../../view/page-layout'
import { formatMeasureLength, NOT_CALIBRATED } from '../format'
import type { PdfSketchSegmentRef } from './chains'
import { editSketchDraft } from './edit-sketch-draft'
import { beginEditSketch, type EditSketchState, reduceEditSketch } from './edit-sketch-tool'
import { pdfSketchEdgesOnDraft, pdfSketchEdgeStates, SketchEdgeTarget } from './sketch-edges'
import {
  readSketchEdgesInput,
  SKETCH_EDGE_TAGS_FIELD,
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
const EXT = { edge: ['Exterior'] }
const GLAZING = { edge: ['Glazing'] }
const mm = (length: number) => formatMeasureLength(length, FORMAT)

function setup(geometry: unknown = { loops: [room] }, calibrated = true) {
  const markup = createMeasurementMarkup(
    markupHistory().document,
    { kind: 'measure-area', pageId: 'page-1', geometry, author: 'Ann' } as never,
    () => 'a1',
  ) as PdfMarkup
  const history = markupHistory([markup], {
    fields: [
      {
        id: 'edge',
        name: 'Edge type',
        kind: 'choice',
        order: 0,
        several: 'tags',
        appliesTo: 'edges',
        choices: [
          { id: 'v-ext', name: 'Exterior', color: '#e8590c' },
          { id: 'v-gl', name: 'Glazing', color: '#1971c2' },
        ],
      },
      { id: 'note', name: 'Note', kind: 'number', order: 1, appliesTo: 'edges' },
    ],
  })
  const document = history.document as PdfDocument
  // A real millimetre is two on the page.
  if (calibrated)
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
  /** The section for the state now, as the app works it out. */
  const section = (state: EditSketchState) =>
    pdfSketchEdgeStates(editSketchDraft(context.document, state)!, state.sketch!)
  const finish = (state: EditSketchState) =>
    (step(state, { type: 'enter' }).edits ?? [])[0]?.geometry as
      | { loops: PdfMeasureVertex[][] }
      | undefined
  return { history, document, context, at, step, after, begun, section, finish }
}

type Setup = ReturnType<typeof setup>

const click = (pointer: ReturnType<Setup['at']>): PdfToolEvent => ({ type: 'click', pointer })
/** What the Inspector's row sends for `refs` (`sendSketchEdges`). */
const rowTag = (
  refs: readonly PdfSketchSegmentRef[],
  op: 'add' | 'remove',
  name: string,
): PdfToolEvent => ({
  type: 'typed',
  input: {
    field: SKETCH_EDGE_TAGS_FIELD,
    value: sketchEdgesInput(refs, edgeTagChipValue('edge', op, name)),
  },
})
const command = (value: string): PdfToolEvent => ({
  type: 'typed',
  input: { field: 'sketch.command', value },
})
const fieldsOf = (loop: readonly PdfMeasureVertex[]) => loop.map((vertex) => vertex.fields)
const TOP: Point2 = { x: 60, y: 10 }
const RIGHT: Point2 = { x: 110, y: 60 }

beforeEach(() => clearStickyEdgeTags())

describe('session refs on the draft', () => {
  const edge = (a: Point2, b: Point2) => [a, b] as const

  it('finds an edge by place, whatever the order of the loops or the way it runs', () => {
    const hole = [
      { x: 30, y: 30 },
      { x: 50, y: 30 },
      { x: 50, y: 50 },
    ]
    const found = pdfSketchEdgesOnDraft({ loops: [hole, room] } as never, [
      edge(room[1], room[0]),
      edge(hole[1], hole[2]),
    ])
    expect(found.edges.map(({ loop, index }) => ({ loop, index }))).toEqual([
      { loop: 1, index: 0 },
      { loop: 0, index: 1 },
    ])
    expect(found.missed).toEqual([])
  })

  it('finds a Linear’s, and says which it does not save as they are', () => {
    const line = [room[0], room[1], room[2]]
    const found = pdfSketchEdgesOnDraft({ points: line } as never, [
      edge(room[1], room[2]),
      edge(room[0], room[2]),
    ])
    expect(found.edges.map(({ loop, index }) => ({ loop, index }))).toEqual([{ loop: 0, index: 1 }])
    expect(found.missed).toHaveLength(1)
  })

  it('tells two arcs between the same points apart by their bulge', () => {
    const a = { x: 0, y: 0, bulge: 1 }
    const b = { x: 10, y: 0, bulge: 1 }
    const found = pdfSketchEdgesOnDraft({ loops: [[a, b]] } as never, [
      [
        { x: 10, y: 0, bulge: 1 },
        { x: 0, y: 0 },
      ],
    ])
    expect(found.edges.map(({ index }) => index)).toEqual([1])
  })
})

describe('the section', () => {
  it('is there only with edges selected', () => {
    const { begun, after, at, section } = setup()
    expect(section(begun)).toBeNull()
    expect(section(after(begun, [click(at(TOP))]))?.refs).toHaveLength(1)
  })

  it('reads one edge’s length, or the total of several', () => {
    const { begun, after, at, section } = setup()
    const one = after(begun, [click(at(TOP))])
    expect(section(one)?.length).toBe(mm(200))
    const two = after(one, [click(at(RIGHT, true))])
    expect(section(two)?.refs).toHaveLength(2)
    expect(section(two)?.length).toBe(mm(400))
  })

  it('reads the length of the draft: a corner moved in the session counts', () => {
    const { begun, after, at, section } = setup()
    const moved = after(begun, [
      { type: 'drag-start', pointer: at(room[1]) },
      { type: 'drag', pointer: at({ x: 160, y: 10 }) },
      { type: 'drag-end', pointer: at({ x: 160, y: 10 }) },
    ])
    expect(section(after(moved, [click(at({ x: 85, y: 10 }))]))?.length).toBe(mm(300))
  })

  it('stays current while the sketch is invalid (SI5), measured from the session', () => {
    const { document, begun, after, at, section } = setup()
    // An edge deleted leaves the outline open: the draft keeps the saved geometry.
    const open = after(begun, [click(at(TOP)), command('delete')])
    expect(editSketchDraft(document, open)?.invalid).toBe(true)
    expect(section(after(open, [click(at(RIGHT))]))?.length).toBe(mm(200))
    const moved = after(open, [
      { type: 'drag-start', pointer: at(room[2]) },
      { type: 'drag', pointer: at({ x: 110, y: 160 }) },
      { type: 'drag-end', pointer: at({ x: 110, y: 160 }) },
      click(at({ x: 110, y: 85 })),
    ])
    expect(editSketchDraft(document, moved)?.invalid).toBe(true)
    expect(section(moved)?.length).toBe(mm(300))
  })

  it('reads Not calibrated without a scale, as the Edges section does', () => {
    const { begun, after, at, section } = setup({ loops: [room] }, false)
    expect(section(after(begun, [click(at(TOP))]))?.length).toBe(NOT_CALIBRATED)
  })

  it('shows a new edge’s live length and the chip’s sticky tags, as Finish would save', () => {
    const { begun, after, at, section, finish } = setup()
    // No edge selected: the row is not there, the chip sets the tags for lines drawn.
    const sticky = after(begun, [
      {
        type: 'typed',
        input: { field: SKETCH_EDGE_TAGS_FIELD, value: edgeTagChipValue('edge', 'add', 'Glazing') },
      },
      { type: 'typed', input: { field: SKETCH_MODE_FIELD, value: 'rectangle' } },
      click(at({ x: 30, y: 30 })),
      click(at({ x: 50, y: 50 })),
      { type: 'typed', input: { field: SKETCH_MODE_FIELD, value: 'modify' } },
    ])
    const picked = after(sticky, [click(at({ x: 40, y: 30 }))])
    expect(section(picked)?.length).toBe(mm(40))
    expect(section(picked)?.tags?.summary).toBe('Glazing')
    expect(fieldsOf(finish(picked)!.loops[1])).toEqual(Array(4).fill(GLAZING))
    // An edge drawn with no tags in force: none.
    clearStickyEdgeTags()
    const plain = setup()
    const drawn = plain.after(plain.begun, [
      { type: 'typed', input: { field: SKETCH_MODE_FIELD, value: 'rectangle' } },
      click(plain.at({ x: 30, y: 30 })),
      click(plain.at({ x: 50, y: 50 })),
      { type: 'typed', input: { field: SKETCH_MODE_FIELD, value: 'modify' } },
      click(plain.at({ x: 40, y: 30 })),
    ])
    expect(plain.section(drawn)?.tags?.summary).toBe('Edge tags')
  })

  it('has no tags row without a field on edges', () => {
    const { document, begun, after, at, section } = setup()
    document.records.fields = []
    expect(section(after(begun, [click(at(TOP))]))?.tags).toBeNull()
  })
})

describe('Edge tags through a row', () => {
  it('tags one edge, and Finish saves it', () => {
    const { begun, after, at, section, finish } = setup()
    const picked = after(begun, [click(at(TOP))])
    const tagged = after(picked, [rowTag(section(picked)!.refs, 'add', 'Exterior')])
    expect(section(tagged)?.tags?.summary).toBe('Exterior')
    expect(fieldsOf(finish(tagged)!.loops[0])).toEqual([EXT, undefined, undefined, undefined])
  })

  it('tags several edges, reading Mixed until a value is on all of them', () => {
    const { begun, after, at, section, finish } = setup()
    const one = after(begun, [click(at(TOP))])
    const first = after(one, [rowTag(section(one)!.refs, 'add', 'Exterior')])
    const both = after(first, [click(at(RIGHT, true))])
    expect(section(both)?.tags?.summary).toBe('Mixed')
    const tagged = after(both, [rowTag(section(both)!.refs, 'add', 'Exterior')])
    expect(section(tagged)?.tags?.summary).toBe('Exterior')
    expect(fieldsOf(finish(tagged)!.loops[0])).toEqual([EXT, EXT, undefined, undefined])
  })

  it('goes back with the session’s Undo, and Cancel drops it', () => {
    const { begun, after, at, section, step } = setup()
    const picked = after(begun, [click(at(TOP))])
    const tagged = after(picked, [rowTag(section(picked)!.refs, 'add', 'Exterior')])
    const undone = after(tagged, [command('undo'), click(at(TOP))])
    expect(section(undone)?.tags?.summary).toBe('Edge tags')
    const cancelled = step(tagged, { type: 'cancel' })
    expect(cancelled.done).toBe(true)
    expect(cancelled.edits ?? []).toEqual([])
  })

  it('stays on both halves of an edge split later', () => {
    const { begun, after, at, section, finish } = setup()
    const picked = after(begun, [click(at(TOP))])
    const tagged = after(picked, [rowTag(section(picked)!.refs, 'add', 'Exterior')])
    // Insert vertex on the line's menu, then a drag of the new vertex.
    const split = after(tagged, [
      {
        type: 'typed',
        input: { field: SKETCH_NODE_FIELD, value: pdfSketchNodeValue('add-node', TOP, 0.1) },
      },
      { type: 'drag-start', pointer: at(TOP) },
      { type: 'drag', pointer: at({ x: 60, y: 5 }) },
      { type: 'drag-end', pointer: at({ x: 60, y: 5 }) },
    ])
    const loop = finish(split)!.loops[0]
    expect(loop).toHaveLength(5)
    expect(fieldsOf(loop).filter(Boolean)).toEqual([EXT, EXT])
    const half = after(split, [click(at({ x: 35, y: 7.5 }))])
    expect(section(half)?.tags?.summary).toBe('Exterior')
  })

  it('unites the tags of two edges merged by deleting their vertex', () => {
    const { begun, after, at, section, finish } = setup()
    const one = after(begun, [click(at(TOP))])
    const first = after(one, [rowTag(section(one)!.refs, 'add', 'Exterior')])
    const two = after(first, [click(at(RIGHT))])
    const second = after(two, [rowTag(section(two)!.refs, 'add', 'Glazing')])
    const merged = after(second, [click(at(room[1])), command('delete')])
    const loop = finish(merged)!.loops[0]
    expect(loop).toHaveLength(3)
    expect(fieldsOf(loop)).toEqual([{ edge: ['Exterior', 'Glazing'] }, undefined, undefined])
  })

  it('loses them with an edge deleted, and a row holding it writes nothing', () => {
    const { begun, after, at, section } = setup()
    const picked = after(begun, [click(at(TOP))])
    const { refs } = section(picked)!
    const gone = after(picked, [command('delete')])
    const sides = gone.sketch?.sides
    expect(after(gone, [rowTag(refs, 'add', 'Exterior')]).sketch?.sides).toBe(sides)
  })
})

describe('a new tag choice (risk 5, existing behaviour)', () => {
  it('survives Cancel, which drops only its value on the edge', () => {
    const { history, context, begun, after, at, section, step } = setup()
    const actions = pdfFieldChipActions({
      document: () => history.document,
      run: (mutation) => pdfCommandRefusal(runPdfCommand(history, mutation)),
    })
    const picked = after(begun, [click(at(TOP))])
    expect(actions.createChoice!('edge', 'Curtain wall')).toEqual({ name: 'Curtain wall' })
    // The command's new document reaches the tool, as in the app.
    context.document = history.document
    expect(history.document.records.fields?.[0].choices?.map((choice) => choice.name)).toContain(
      'Curtain wall',
    )
    const tagged = after(picked, [rowTag(section(picked)!.refs, 'add', 'Curtain wall')])
    const cancelled = step(tagged, { type: 'cancel' })
    expect(cancelled.edits ?? []).toEqual([])
    expect(history.document.records.fields?.[0].choices?.map((choice) => choice.name)).toContain(
      'Curtain wall',
    )
    expect(history.document.records.markups.at(-1)?.geometry).toEqual({ loops: [room] })
  })
})

describe('refs captured at focus (risk 1)', () => {
  const A = [{ chainId: 'c', startVertexId: 'a' }]
  const B = [{ chainId: 'c', startVertexId: 'b' }]

  it('holds the edges of the focus until the row’s blur, and then follows the selection', () => {
    const target = new SketchEdgeTarget(A)
    expect(target.refs).toBe(A)
    target.focused()
    target.update(B, true)
    expect(target.refs).toBe(A)
    target.blurred()
    expect(target.refs).toBe(B)
  })

  it('follows the selection while focused with no draft open', () => {
    const target = new SketchEdgeTarget(A)
    target.focused()
    target.update(B, false)
    expect(target.refs).toBe(B)
    target.update(A, true)
    expect(target.refs).toBe(B)
  })

  it('a value sent for the captured edge lands there, not on the edge clicked since', () => {
    const { begun, after, at, section, finish } = setup()
    const picked = after(begun, [click(at(TOP))])
    const target = new SketchEdgeTarget(section(picked)!.refs)
    target.focused()
    const other = after(picked, [click(at(RIGHT))])
    target.update(section(other)!.refs, true)
    const written = after(other, [rowTag(target.refs, 'add', 'Exterior')])
    target.blurred()
    expect(fieldsOf(finish(written)!.loops[0])).toEqual([EXT, undefined, undefined, undefined])
    expect(target.refs).toEqual(section(other)!.refs)
  })

  it('a row’s value with no edges left never sets the sticky tags', () => {
    const { document, begun, after } = setup()
    after(begun, [rowTag([], 'add', 'Exterior')])
    expect(stickyEdgeTags(document)).toBeUndefined()
  })

  it('reads a row’s input, and not the chip’s', () => {
    expect(readSketchEdgesInput(sketchEdgesInput(A, 'edge\nadd\nExterior'))).toEqual({
      refs: A,
      value: 'edge\nadd\nExterior',
    })
    expect(readSketchEdgesInput('edge\nadd\nExterior')).toBeNull()
    expect(readSketchEdgesInput(null)).toBeNull()
  })
})

describe('Enter in a row (risk 2)', () => {
  const inGroup = (found: boolean) =>
    ({
      nodeType: 1,
      nodeName: 'BUTTON',
      closest: (selector: string) => (found && selector === '[data-tool-keeps-enter]' ? {} : null),
    }) as unknown as EventTarget

  it('stays with a control inside the session’s rows', () => {
    expect(toolKeepsEnter(inGroup(true))).toBe(true)
    expect(toolKeepsEnter(inGroup(false))).toBe(false)
    expect(toolKeepsEnter(null)).toBe(false)
  })

  it('a row’s commit is a step of the session, not its Finish', () => {
    const { begun, after, at, section, step } = setup()
    const picked = after(begun, [click(at(TOP))])
    const committed = step(picked, rowTag(section(picked)!.refs, 'add', 'Exterior'))
    expect(committed.done).toBeFalsy()
    expect(committed.edits ?? []).toEqual([])
    expect(committed.state.sketch).not.toBeNull()
  })
})

describe('the draft’s tags', () => {
  it('leaves other segment values of a row’s edges alone', () => {
    const { begun, after, at, section, finish } = setup({
      loops: [[{ ...room[0], fields: { ...GLAZING, note: 5 } }, room[1], room[2], room[3]]],
    })
    const picked = after(begun, [click(at(TOP))])
    const tagged = after(picked, [rowTag(section(picked)!.refs, 'add', 'Exterior')])
    expect(finish(tagged)!.loops[0][0].fields).toEqual({
      note: 5,
      edge: ['Glazing', 'Exterior'],
    })
  })
})
