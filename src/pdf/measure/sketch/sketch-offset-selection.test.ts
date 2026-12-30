/**
 * Offset on the selected segments in the PDF's Edit sketch: the start with a cursor on the page,
 * the session's Undo and Cancel, the remembered distance, and what a gap does to the values per
 * segment and to Finish. The tool itself is tested in
 * `src/editor/sketch/modify-tools/offset-selection.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import type { SketchModifyState } from '../../../editor/sketch/modify-tools/tools'
import { DEFAULT_SNAP_SETTINGS } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { markupHistory } from '../../commands/test-fixtures'
import type { PdfDocument } from '../../model/document'
import { createMeasurementMarkup } from '../../model/factory'
import type { PdfMarkup } from '../../model/markup'
import type { PdfMeasureVertex } from '../../model/measurement'
import {
  memoryMarkupStyleDefaults,
  PDF_FINISH_FIELD,
  type PdfToolContext,
  type PdfToolEvent,
} from '../../tools/common'
import { pageToStack, stackPages } from '../../view/page-layout'
import { checkPdfSketch, pdfSketchSegmentTags, POLYLINE_ONE_LINE_MESSAGE } from './chains'
import {
  createPdfEditSketchTool,
  editSketchShownMarkup,
  type EditSketchState,
} from './edit-sketch-tool'
import { memorySketchOffset } from './offset-memory'
import {
  PDF_SKETCH_MEASURE_DRAFT,
  pdfSketchAccept,
  pdfSketchCheck,
  pdfSketchPrompt,
  type PdfSketchState,
  SKETCH_COMMAND_FIELD,
  SKETCH_MODE_FIELD,
  SKETCH_MODIFY_FIELD,
  SKETCH_OFFSET_TOOL_COPY_FIELD,
  SKETCH_OFFSET_TOOL_DISTANCE_FIELD,
  SKETCH_OFFSET_TOOL_MODE_FIELD,
} from './sketch-session'

const FREE = { ...DEFAULT_SNAP_SETTINGS, master: false }
const EXT = { edge: ['Exterior'] }
const GLZ = { edge: ['Glazing'] }

const room = [
  { x: 10, y: 10 },
  { x: 110, y: 10 },
  { x: 110, y: 110 },
  { x: 10, y: 110 },
]
/** On the room's first side, away from its move grip. */
const ON_FIRST = { x: 40, y: 10 }
/** Outside the room, below the first side. */
const OUTSIDE = { x: 40, y: 3 }

const areaOf = (kind: 'measure-area' | 'measure-perimeter', loop: PdfMeasureVertex[]) =>
  createMeasurementMarkup(
    markupHistory().document,
    { kind, pageId: 'page-1', geometry: { loops: [loop] }, author: 'Ann' },
    () => 'm1',
  ) as PdfMarkup

const lineOf = (points: Point2[]) =>
  createMeasurementMarkup(
    markupHistory().document,
    { kind: 'measure-polylength', pageId: 'page-1', geometry: { points }, author: 'Ann' },
    () => 'm1',
  ) as PdfMarkup

const typed = (field: string, value: number | string | boolean): PdfToolEvent => ({
  type: 'typed',
  input: { field, value },
})
const offsetTool = typed(SKETCH_MODIFY_FIELD, 'offset')
const numerical = typed(SKETCH_OFFSET_TOOL_MODE_FIELD, 'numerical')
const distance = (mm: number) => typed(SKETCH_OFFSET_TOOL_DISTANCE_FIELD, mm)
const finish = typed(PDF_FINISH_FIELD, true)

/** A document holding `markup`; with `tags`, the Edge type field its edges' values belong to. */
function documentOf(markup: PdfMarkup, tags = false): PdfDocument {
  if (!tags) return markupHistory([markup]).document
  const loops = (markup.geometry as { loops: PdfMeasureVertex[][] }).loops
  const plain = {
    ...markup,
    geometry: { loops: loops.map((l) => l.map(({ fields: _f, ...v }) => v)) },
  }
  const document = markupHistory([plain as PdfMarkup]).document
  ;(document.records.markups[0].geometry as { loops: PdfMeasureVertex[][] }).loops = loops
  document.records.fields = [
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
  ] as PdfDocument['records']['fields']
  return document
}

/** One Edit sketch session on `document`'s markup, step by step. */
function session(document: PdfDocument, memory = memorySketchOffset()) {
  let n = 0
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `t${++n}`,
  }
  const tool = createPdfEditSketchTool('m1', { offsetMemory: memory, detectMemory: null })
  let state: EditSketchState = tool.begin(context)
  const pointer = (p: Point2) => ({
    stack: pageToStack(context.stack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    snap: FREE,
  })
  const edits: unknown[] = []
  let done = false
  const send = (...events: PdfToolEvent[]) => {
    let error: string | undefined
    for (const event of events) {
      const step = tool.reduce(state, event, context)
      state = step.state
      error = step.error
      edits.push(...(step.edits ?? []))
      if (step.done) done = true
    }
    return { sketch: state.sketch as PdfSketchState, error }
  }
  return {
    send,
    edits,
    isDone: () => done,
    move: (p: Point2): PdfToolEvent => ({ type: 'move', pointer: pointer(p) }),
    click: (p: Point2): PdfToolEvent => ({ type: 'click', pointer: pointer(p) }),
    preview: () => tool.preview(state, context),
    shown: () => editSketchShownMarkup(state),
    memory,
  }
}

const modifyOf = (sketch: PdfSketchState) => sketch.machine.toolState as SketchModifyState
const chainsOf = (sketch: PdfSketchState) => sketch.machine.session!.chains

describe('Edit sketch: OF with a side of the outline selected', () => {
  it('starts on it with the cursor already on the page, the selection highlighted', () => {
    const run = session(documentOf(areaOf('measure-area', room)))
    const selected = run.send(run.move(ON_FIRST), run.click(ON_FIRST)).sketch
    expect(selected.machine.grip.selection).toHaveLength(1)
    const { sketch } = run.send(offsetTool)
    // The session's Offset starts Graphical: straight in the point step, the cursor sampled.
    expect(modifyOf(sketch).offsetRuns).toBeTruthy()
    expect(modifyOf(sketch).phase).toBe('second')
    expect(modifyOf(sketch).first).toMatchObject({ kind: 'session' })
    expect(sketch.machine.grip.selection).toHaveLength(1)
    expect(run.preview()!.modifyMarks?.picked).toHaveLength(1)
  })

  it('without a cursor on the page it previews at the first pointer move', () => {
    const run = session(documentOf(areaOf('measure-area', room)))
    run.send(run.move(ON_FIRST), run.click(ON_FIRST), {
      type: 'move',
      pointer: { left: true },
    } as unknown as PdfToolEvent)
    const started = run.send(offsetTool, numerical, distance(5)).sketch
    expect(modifyOf(started).pointer).toBeNull()
    expect(modifyOf(started).preview).toBeNull()
    const moved = run.send(run.move(OUTSIDE)).sketch
    expect(modifyOf(moved).preview).not.toBeNull()
  })

  it('Numerical, blank: no preview and the prompt; the Distance then previews and places', () => {
    const memory = memorySketchOffset()
    const run = session(documentOf(areaOf('measure-area', room)), memory)
    run.send(run.move(ON_FIRST), run.click(ON_FIRST))
    const blank = run.send(offsetTool, numerical, run.move(OUTSIDE), run.click(OUTSIDE)).sketch
    expect(modifyOf(blank).preview).toBeNull()
    expect(pdfSketchPrompt(blank)).toContain('Type a distance')
    expect(blank.machine.session!.past).toHaveLength(0)
    const typedIn = run.send(distance(5)).sketch
    expect(modifyOf(typedIn).preview).not.toBeNull()

    const placed = run.send(run.click(OUTSIDE)).sketch
    expect(placed.machine.session!.past).toHaveLength(1)
    expect(chainsOf(placed)[0].vertices.map((v) => [v.x, v.y])).toEqual([
      [10, 5],
      [110, 5],
      [110, 110],
      [10, 110],
    ])
    expect(chainsOf(placed)[0].closed).toBe(true)
    expect(memory.get()).toEqual({ mm: 5, calibrated: false })
    run.send(finish)
    expect(run.isDone()).toBe(true)
    expect(run.edits).toHaveLength(1)
  })

  it('a placement set by the point writes the remembered distance, on a run too', () => {
    const memory = memorySketchOffset()
    const run = session(documentOf(areaOf('measure-area', room)), memory)
    run.send(run.move(ON_FIRST), run.click(ON_FIRST), offsetTool)
    run.send(run.move(OUTSIDE), run.click(OUTSIDE))
    expect(memory.get()).toEqual({ mm: 7, calibrated: false })
  })

  it('Undo is one session step, and the running tool picks by hover afterwards', () => {
    const run = session(documentOf(areaOf('measure-area', room)))
    run.send(run.move(ON_FIRST), run.click(ON_FIRST), offsetTool)
    const before = chainsOf(run.send().sketch)
    const placed = run.send(run.move(OUTSIDE), run.click(OUTSIDE)).sketch
    expect(placed.machine.grip.selection).toHaveLength(1)
    const undone = run.send(typed(SKETCH_COMMAND_FIELD, 'undo')).sketch
    expect(undone.machine.session!.past).toHaveLength(0)
    expect(chainsOf(undone)).toEqual(before)
    expect(modifyOf(undone).offsetRuns).toBeUndefined()
    expect(undone.machine.grip.selection).toEqual([])
  })

  it('Cancel drops the lot', () => {
    const run = session(documentOf(areaOf('measure-area', room)))
    run.send(run.move(ON_FIRST), run.click(ON_FIRST), offsetTool, run.move(OUTSIDE))
    run.send(run.click(OUTSIDE), { type: 'cancel' })
    expect(run.isDone()).toBe(true)
    expect(run.edits).toHaveLength(0)
  })

  it('Escape drops the runs, then ends the tool, and the session stays open', () => {
    const run = session(documentOf(areaOf('measure-area', room)))
    run.send(run.move(ON_FIRST), run.click(ON_FIRST), offsetTool, run.move(OUTSIDE))
    const dropped = run.send({ type: 'escape' }).sketch
    expect(modifyOf(dropped).offsetRuns).toBeNull()
    expect(dropped.machine.grip.selection).toEqual([])
    const ended = run.send({ type: 'escape' }).sketch
    expect(ended.machine.toolState).toBeNull()
    expect(run.isDone()).toBe(false)
  })

  it('Copy on leaves an open copy, and Finish stays disabled until it is gone (AR-2)', () => {
    const run = session(documentOf(areaOf('measure-area', room)))
    run.send(run.move(ON_FIRST), run.click(ON_FIRST), offsetTool)
    run.send(numerical, distance(5), typed(SKETCH_OFFSET_TOOL_COPY_FIELD, true))
    const placed = run.send(run.move(OUTSIDE), run.click(OUTSIDE)).sketch
    expect(chainsOf(placed)).toHaveLength(2)
    expect(chainsOf(placed)[1].closed).toBe(false)
    expect(pdfSketchAccept(placed, 'Finish edit sketch').disabledReason).toBeTruthy()
    const undone = run.send(typed(SKETCH_COMMAND_FIELD, 'undo')).sketch
    expect(pdfSketchAccept(undone, 'Finish edit sketch').disabledReason).toBeUndefined()
  })
})

describe('Edit sketch: Escape after Offset (SOF14)', () => {
  const ESCAPE: PdfToolEvent = { type: 'escape' }

  it('a placed Offset: Escape steps back, then saves through Finish', () => {
    const run = session(documentOf(areaOf('measure-area', room)))
    run.send(run.move(ON_FIRST), run.click(ON_FIRST), offsetTool, numerical, distance(5))
    run.send(run.move(OUTSIDE), run.click(OUTSIDE))
    expect(run.edits).toEqual([])
    const stepped = run.send(ESCAPE).sketch
    expect(run.isDone()).toBe(false)
    expect(stepped.machine.toolState).toBeNull()
    expect(stepped.machine.grip.selection).toEqual([])
    run.send(ESCAPE)
    expect(run.isDone()).toBe(true)
    expect(run.edits).toHaveLength(1)
    const { geometry } = run.edits[0] as { geometry: { loops: Point2[][] } }
    expect(geometry.loops[0]).not.toEqual(room)
  })

  it('a preview is not placed: Escape drops it, ends the tool, then closes with nothing edited', () => {
    const run = session(documentOf(areaOf('measure-area', room)))
    run.send(run.move(ON_FIRST), run.click(ON_FIRST), offsetTool, numerical, distance(5))
    const previewing = run.send(run.move(OUTSIDE)).sketch
    expect(modifyOf(previewing).preview).not.toBeNull()
    run.send(ESCAPE)
    expect(run.isDone()).toBe(false)
    run.send(ESCAPE)
    expect(run.isDone()).toBe(false)
    run.send(ESCAPE)
    expect(run.isDone()).toBe(true)
    expect(run.edits).toEqual([])
  })

  it('an outline left open by Offset: Escape stays with the reason; undoing it closes untouched', () => {
    const run = session(documentOf(areaOf('measure-area', room)))
    run.send(run.move(ON_FIRST), run.click(ON_FIRST), offsetTool)
    run.send(numerical, distance(5), typed(SKETCH_OFFSET_TOOL_COPY_FIELD, true))
    const placed = run.send(run.move(OUTSIDE), run.click(OUTSIDE)).sketch
    const reason = pdfSketchAccept(placed, 'Finish edit sketch').disabledReason
    expect(reason).toBeTruthy()
    // The first Escape steps back; the second, with nothing left, is refused with the reason.
    const refused = run.send(ESCAPE, ESCAPE)
    expect(run.isDone()).toBe(false)
    expect(refused.error).toBe(reason)
    // A further Escape ends Show issue; the session still stays.
    const stays = run.send(ESCAPE)
    expect(run.isDone()).toBe(false)
    expect(stays.sketch.refusal ?? null).toBeNull()
    expect(chainsOf(stays.sketch)).toHaveLength(2)
    run.send(typed(SKETCH_COMMAND_FIELD, 'undo'), ESCAPE)
    expect(run.isDone()).toBe(true)
    expect(run.edits).toEqual([])
  })
})

describe('Edit sketch: the preview leaves the sketch as it is, the result dashed over it (SOF13)', () => {
  type Run = ReturnType<typeof session>
  /** The result's segments, as [x1, y1, x2, y2]: marks, drawn blue and dashed (TG5, TG9). */
  const dashed = (run: Run) =>
    (run.preview()!.modifyMarks?.result ?? []).map(({ start, end }) => [
      start.x,
      start.y,
      end.x,
      end.y,
    ])
  /** All that stands for the sketch's current state: must not change during a preview. */
  const current = (run: Run) => {
    const preview = run.preview()!
    return {
      lines: preview.drafts.filter((d) => d.id === 'pdf-tool-draft' && d.kind === 'polygon'),
      fills: preview.fills,
      // Where the handles are; a tool's cursor isn't one.
      handles: preview.markers
        .filter((m) =>
          ['edit', 'selected', 'hovered', 'selected-hovered', 'loose'].includes(m.role),
        )
        .map((m) => m.at),
      invalid: preview.drafts.filter((d) => d.id.startsWith('pdf-tool-draft-invalid')),
      label: preview.drafts.find((d) => d.id === PDF_SKETCH_MEASURE_DRAFT),
      shown: run.shown(),
    }
  }

  it('on a run, Copy off: the edge and the neighbours that stretch are dashed, and nothing moves until the click', () => {
    const run = session(documentOf(areaOf('measure-area', room)))
    run.send(run.move(ON_FIRST), run.click(ON_FIRST))
    const before = current(run)
    expect(before.lines).toHaveLength(1)
    expect(before.label).toBeTruthy()
    expect(before.fills).toHaveLength(1)
    const start = run.send(offsetTool, numerical, distance(5), run.move({ x: 40, y: 50 })).sketch
    const chains = chainsOf(start)
    const previewing = run.send(run.move(OUTSIDE)).sketch
    expect(modifyOf(previewing).preview).not.toBeNull()

    expect(chainsOf(previewing)).toBe(chains)
    expect(current(run)).toEqual(before)
    expect(pdfSketchCheck(previewing).valid).toBe(true)
    expect(pdfSketchAccept(previewing, 'Finish edit sketch').disabledReason).toBeUndefined()
    expect(dashed(run)).toEqual([
      [10, 5, 110, 5],
      [110, 5, 110, 110],
      [10, 110, 10, 5],
    ])

    const placed = run.send(run.click(OUTSIDE)).sketch
    expect(chainsOf(placed)).not.toBe(chains)
    expect(chainsOf(placed)[0].vertices.map((v) => [v.x, v.y])).toEqual([
      [10, 5],
      [110, 5],
      [110, 110],
      [10, 110],
    ])
    expect(dashed(run)).toEqual([])
    expect(current(run).lines).not.toEqual(before.lines)
  })

  it('on a run, Copy on: the copy alone is dashed, and it joins the sketch at the click', () => {
    const run = session(documentOf(areaOf('measure-area', room)))
    run.send(run.move(ON_FIRST), run.click(ON_FIRST))
    const before = current(run)
    run.send(offsetTool, numerical, distance(5), typed(SKETCH_OFFSET_TOOL_COPY_FIELD, true))
    const previewing = run.send(run.move(OUTSIDE)).sketch
    expect(chainsOf(previewing)).toHaveLength(1)
    expect(current(run)).toEqual(before)
    expect(pdfSketchAccept(previewing, 'Finish edit sketch').disabledReason).toBeUndefined()
    expect(dashed(run)).toEqual([[10, 5, 110, 5]])

    const placed = run.send(run.click(OUTSIDE)).sketch
    expect(chainsOf(placed)).toHaveLength(2)
    expect(dashed(run)).toEqual([])
  })

  it('on a run leaving a gap (SOF11): the outline stays closed and valid until the click', () => {
    const split = [{ x: 10, y: 10 }, { x: 60, y: 10 }, ...room.slice(1)]
    const run = session(documentOf(areaOf('measure-area', split)))
    run.send(run.move({ x: 90, y: 10 }), run.click({ x: 90, y: 10 }))
    const before = current(run)
    run.send(offsetTool)
    const previewing = run.send(run.move({ x: 90, y: 5 })).sketch
    expect(current(run)).toEqual(before)
    expect(chainsOf(previewing)[0].closed).toBe(true)
    expect(pdfSketchAccept(previewing, 'Finish edit sketch').disabledReason).toBeUndefined()
    // The in-line part stays put: not dashed. The far neighbour stretches.
    expect(dashed(run)).toEqual([
      [60, 5, 110, 5],
      [110, 5, 110, 110],
    ])
    const placed = run.send(run.click({ x: 90, y: 5 })).sketch
    expect(chainsOf(placed)[0].closed).toBe(false)
    expect(pdfSketchAccept(placed, 'Finish edit sketch').disabledReason).toBeTruthy()
  })

  const WHOLE = [
    [5, 5, 115, 5],
    [115, 5, 115, 115],
    [115, 115, 5, 115],
    [5, 115, 5, 5],
  ]

  it('hover on a whole chain, Numerical, Copy off and on: the whole result dashed', () => {
    for (const copy of [false, true]) {
      const run = session(documentOf(areaOf('measure-area', room)))
      run.send(run.move({ x: 60, y: 60 }))
      const before = current(run)
      run.send(offsetTool, numerical, distance(5), typed(SKETCH_OFFSET_TOOL_COPY_FIELD, copy))
      const near = { x: 40, y: 9.8 }
      const previewing = run.send(run.move(near)).sketch
      expect(modifyOf(previewing).preview).not.toBeNull()
      expect(current(run)).toEqual(before)
      expect(dashed(run)).toEqual(WHOLE)

      const placed = run.send(run.click(near)).sketch
      expect(chainsOf(placed)).toHaveLength(copy ? 2 : 1)
      expect(chainsOf(placed).at(-1)!.vertices[0]).toMatchObject({ x: 5, y: 5 })
    }
  })

  it('hover on a whole chain, Graphical, Copy off and on: dashed from the pick to the click', () => {
    for (const copy of [false, true]) {
      const run = session(documentOf(areaOf('measure-area', room)))
      run.send(run.move({ x: 60, y: 60 }))
      const before = current(run)
      run.send(offsetTool, typed(SKETCH_OFFSET_TOOL_COPY_FIELD, copy))
      run.send(run.move(ON_FIRST), run.click(ON_FIRST))
      const previewing = run.send(run.move({ x: 40, y: 5 })).sketch
      expect(modifyOf(previewing).preview).not.toBeNull()
      expect(current(run)).toEqual(before)
      expect(dashed(run)).toEqual(WHOLE)

      const placed = run.send(run.click({ x: 40, y: 5 })).sketch
      expect(chainsOf(placed)).toHaveLength(copy ? 2 : 1)
    }
  })

  it("Offset's result reaches the marks by role, and no modify overlay stays in the drafts", () => {
    const run = session(documentOf(areaOf('measure-area', room)))
    run.send(run.move(ON_FIRST), run.click(ON_FIRST))
    const drafts = run.preview()!.drafts.length
    run.send(offsetTool, numerical, distance(5), run.move({ x: 40, y: 50 }), run.move(OUTSIDE))
    const preview = run.preview()!
    expect(preview.modifyMarks?.result).toHaveLength(3)
    expect(preview.modifyMarks?.picked).toHaveLength(1)
    expect(preview.drafts).toHaveLength(drafts)
    expect(preview.drafts.filter((d) => d.style.linePattern === 'dashed')).toEqual([])
  })

  it("Graphical's badge keeps its line from the foot to the cursor", () => {
    const run = session(documentOf(areaOf('measure-area', room)))
    run.send(offsetTool, run.move(ON_FIRST), run.click(ON_FIRST), run.move({ x: 40, y: 5 }))
    const badge = run.preview()!.measurements.find((m) => m.label === 'Offset distance')
    expect(badge?.lines).toEqual([
      [
        { x: 40, y: 10 },
        { x: 40, y: 5 },
      ],
    ])
    expect(badge?.locked).toBe(false)
  })

  it('a curved segment is dashed along its true curve', () => {
    const arched = [{ x: 10, y: 10, bulge: 0.2 }, ...room.slice(1)]
    const run = session(documentOf(areaOf('measure-area', arched)))
    run.send(offsetTool, numerical, distance(5), run.move({ x: 110, y: 60.2 }))
    const previewing = run.send(run.move({ x: 110.2, y: 60 })).sketch
    expect(modifyOf(previewing).preview).not.toBeNull()
    const curved = run.preview()!.modifyMarks?.result ?? []
    expect(curved).toHaveLength(4)
    expect(curved.filter((segment) => segment.curve)).toHaveLength(1)
  })

  it('a refused preview: its reason, no dashed result, and the sketch as it is', () => {
    const run = session(documentOf(areaOf('measure-area', room)))
    run.send(run.move(ON_FIRST), run.click(ON_FIRST))
    const before = current(run)
    run.send(offsetTool, numerical, distance(150))
    const refused = run.send(run.move({ x: 40, y: 50 }))
    expect(modifyOf(refused.sketch).preview).toBeNull()
    expect(refused.sketch.error).toBeTruthy()
    expect(dashed(run)).toEqual([])
    expect(current(run)).toEqual(before)
  })

  it('another modify tool still shows its proposal as the working lines', () => {
    const run = session(documentOf(areaOf('measure-area', room)))
    run.send(run.move(ON_FIRST), run.click(ON_FIRST))
    const before = current(run).lines
    run.send(typed(SKETCH_MODIFY_FIELD, 'move'), run.click(ON_FIRST))
    run.send(run.move({ x: 40, y: 3 }))
    expect(current(run).lines).not.toEqual(before)
  })
})

describe('Edit sketch: a gap (SOF11) and what stands beside the chains', () => {
  /** The first side split in line at (60, 10); its two parts tagged differently. */
  const tagged = (): PdfMeasureVertex[] => [
    { x: 10, y: 10, fields: EXT },
    { x: 60, y: 10, fields: GLZ },
    { x: 110, y: 10 },
    { x: 110, y: 110, fields: EXT },
    { x: 10, y: 110 },
  ]
  const ON_SECOND = { x: 90, y: 10 }
  const OUT_SECOND = { x: 90, y: 5 }

  it('an area left open: Finish disabled, every piece keeps its tags, and Undo restores', () => {
    const run = session(documentOf(areaOf('measure-area', tagged()), true))
    const start = run.send(run.move(ON_SECOND), run.click(ON_SECOND)).sketch
    const before = chainsOf(start)
    const ids = before[0].vertices.map((v) => v.id)
    const placed = run.send(offsetTool, run.move(OUT_SECOND), run.click(OUT_SECOND)).sketch
    const chains = chainsOf(placed)
    // One gap at (60, 10): the closed outline opens there and starts at the moved run.
    expect(chains).toHaveLength(1)
    expect(chains[0].closed).toBe(false)
    expect(chains[0].vertices.map((v) => [v.x, v.y])).toEqual([
      [60, 5],
      [110, 5],
      [110, 110],
      [10, 110],
      [10, 10],
      [60, 10],
    ])
    const accept = pdfSketchAccept(placed, 'Finish edit sketch')
    expect(accept.disabledReason).toBeTruthy()
    expect(pdfSketchCheck(placed).valid).toBe(false)
    run.send(finish)
    expect(run.edits).toHaveLength(0)

    const tagsOf = (startVertexId: string) =>
      pdfSketchSegmentTags(placed.sides, chains, { chainId: chains[0].id, startVertexId })
    // Keyed by the segment's start vertex: nothing lost and nothing moved to another segment.
    expect(tagsOf(ids[0])).toEqual(EXT)
    expect(tagsOf(ids[1])).toEqual(GLZ)
    expect(tagsOf(ids[2])).toBeUndefined()
    expect(tagsOf(ids[3])).toEqual(EXT)
    expect(tagsOf(ids[4])).toBeUndefined()

    const undone = run.send(typed(SKETCH_COMMAND_FIELD, 'undo')).sketch
    expect(chainsOf(undone)).toEqual(before)
    expect(pdfSketchAccept(undone, 'Finish edit sketch').disabledReason).toBeUndefined()
  })

  it('the gap closed with a line: Finish saves each edge with its own tags', () => {
    const run = session(documentOf(areaOf('measure-area', tagged()), true))
    run.send(run.move(ON_SECOND), run.click(ON_SECOND))
    run.send(offsetTool, run.move(OUT_SECOND), run.click(OUT_SECOND))
    run.send(
      typed(SKETCH_MODE_FIELD, 'chain'),
      run.click({ x: 60, y: 10 }),
      run.click({ x: 60, y: 5 }),
      typed(SKETCH_MODE_FIELD, 'select'),
    )
    const { sketch } = run.send()
    const check = pdfSketchCheck(sketch)
    expect(check.valid).toBe(true)
    const loop = (check.geometry as unknown as { loops: PdfMeasureVertex[][] }).loops[0]
    const fieldsFrom = (x: number, y: number) =>
      loop.find((vertex) => vertex.x === x && vertex.y === y)?.fields
    expect(fieldsFrom(60, 5)).toEqual(GLZ)
    expect(fieldsFrom(10, 10)).toEqual(EXT)
    // The closing line ends on the vertex the first part ended on: its tags, by `segmentValuesBack`'s
    // rule for a segment with one vertex it knows.
    expect(fieldsFrom(60, 10)).toEqual(EXT)
    expect(fieldsFrom(110, 110)).toEqual(EXT)
  })

  it('a Linear split in two: Finish disabled with the one-line reason, nothing saved', () => {
    const run = session(
      documentOf(
        lineOf([
          { x: 10, y: 10 },
          { x: 60, y: 10 },
          { x: 110, y: 10 },
          { x: 110, y: 60 },
        ]),
      ),
    )
    run.send(run.move({ x: 30, y: 10 }), run.click({ x: 30, y: 10 }), offsetTool)
    const placed = run.send(run.move({ x: 30, y: 5 }), run.click({ x: 30, y: 5 })).sketch
    expect(chainsOf(placed)).toHaveLength(2)
    expect(chainsOf(placed).every((c) => !c.closed)).toBe(true)
    const check = pdfSketchCheck(placed)
    expect(check.valid).toBe(false)
    expect(check.message).toBe('A polylength is one open line.')
    expect(check.geometry).toBeNull()
    // The other piece is what the message is about.
    expect(check.offending.every((ref) => ref.chainId === chainsOf(placed)[1].id)).toBe(true)
    run.send(finish)
    expect(run.edits).toHaveLength(0)
    expect(run.isDone()).toBe(false)
  })

  it('a polyline split in two says the same in its words', () => {
    const piece = (id: string, y: number) => ({
      id,
      closed: false,
      vertices: [
        { id: `${id}0`, x: 0, y },
        { id: `${id}1`, x: 50, y },
      ],
    })
    const check = checkPdfSketch('polyline', [piece('a', 0), piece('b', 5)])
    expect(check.valid).toBe(false)
    expect(check.message).toBe(POLYLINE_ONE_LINE_MESSAGE)
    expect(check.offending.every((ref) => ref.chainId === 'b')).toBe(true)
  })

  it('a perimeter left open keeps Finish disabled, as an area', () => {
    const run = session(documentOf(areaOf('measure-perimeter', tagged()), true))
    run.send(run.move(ON_SECOND), run.click(ON_SECOND), offsetTool)
    const placed = run.send(run.move(OUT_SECOND), run.click(OUT_SECOND)).sketch
    expect(pdfSketchCheck(placed).valid).toBe(false)
    expect(pdfSketchAccept(placed, 'Finish edit sketch').disabledReason).toBeTruthy()
  })

  it('a closed Linear with one gap opens into one line, which saves as an open line', () => {
    const run = session(
      documentOf(
        lineOf([
          { x: 10, y: 10 },
          { x: 60, y: 10 },
          { x: 110, y: 10 },
          { x: 110, y: 60 },
          { x: 10, y: 10 },
        ]),
      ),
    )
    run.send(run.move({ x: 30, y: 10 }), run.click({ x: 30, y: 10 }), offsetTool)
    const placed = run.send(run.move({ x: 30, y: 5 }), run.click({ x: 30, y: 5 })).sketch
    expect(chainsOf(placed)).toHaveLength(1)
    expect(chainsOf(placed)[0].closed).toBe(false)
    const check = pdfSketchCheck(placed)
    expect(check.valid).toBe(true)
    const saved = (check.geometry as unknown as { points: Point2[] }).points
    expect(saved).toHaveLength(5)
    expect(saved[0]).toMatchObject({ x: 60, y: 10 })
    expect(saved.at(-1)).toMatchObject({ x: 60, y: 5 })
  })
})
