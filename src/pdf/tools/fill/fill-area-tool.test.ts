/** Fill area as a hosted tool: the session, Fill click, the bar, Finish, F11. */
import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../../geometry/vec2'
import { PdfHistory, runPdfCommand } from '../../commands/history'
import { markupHistory, testMarkup } from '../../commands/test-fixtures'
import { buildFaceMap } from '../../drawing/face-map'
import { centredRun, DrawnPage } from '../../drawing/test-fixtures'
import type { FaceMapPageData } from '../../jobs/face-map'
import { SKETCH_COMMAND_FIELD } from '../../measure/sketch/sketch-session'
import type { PdfMarkup } from '../../model/markup'
import { defaultMeasurementType } from '../../model/measurement-type'
import { builtInSizeFields } from '../../model/built-in-fields'
import { pageToStack, stackPages } from '../../view/page-layout'
import {
  commitMarkupDrafts,
  commitMarkupEdits,
  fixedMarkupAuthor,
  memoryMarkupStyleDefaults,
  PDF_FINISH_FIELD,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolStep,
} from '../common'
import { fieldChipValue } from '../common'
import {
  clearStickyEdgeTags,
  clearStickyFields,
  MEASURE_FIELDS_FIELD,
  MEASURE_TYPE_FIELD,
} from '../measure/chain/measure-tool-common'
import { memoryFillAreaMemory } from './fill-area-memory'
import {
  createPdfFillAreaTool,
  fillAreaCursor,
  FILL_GAP_ATTENTION_CLASS,
  FILL_BOUNDARY_PROMPT,
  FILL_BRUSH_PROMPT,
  FILL_DRAW_FIELD,
  FILL_GAP_FIELD,
  FILL_MEASURE_TO_FIELD,
  FILL_PEN_PROMPT,
  FILL_MERGE_FIELD,
  FILL_FLOOD_MESSAGE,
  FILL_OPEN_MESSAGE,
  FILL_OUTPUT_FIELD,
  FILL_READING_MESSAGE,
  FILL_READY_FIELD,
  FILL_EDGES_FIELD,
  FILL_RELOAD_FIELD,
  FILL_SPLIT_FIELD,
  type FillAreaState,
  fillAreaPage,
  fillAreaPreview,
  fillAreaPrompt,
  fillAreaStatusFields,
  fillAreaStatusRow,
  fillAreaSteps,
  type PdfFillAreaSource,
} from './fill-area-tool'
import { POLYGON_MINIMUM_MESSAGE } from '../shapes/chain-shapes'

/**
 * Rooms A (20..70), B (70..120) and C (120..170) by 20..70 in a sheet border on page 1; the wall
 * between B and C has a 5 mm gap at y 40..45 (0.5 m at 1:100). "OFFICE" is written in room A.
 */
function pageData(): FaceMapPageData {
  const drawn = new DrawnPage()
  const rect = (x0: number, y0: number, x1: number, y1: number) =>
    drawn.line(
      [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ],
      {},
      true,
    )
  rect(20, 20, 170, 70)
  drawn.segment(70, 20, 70, 70)
  drawn.segment(120, 20, 120, 40).segment(120, 45, 120, 70)
  rect(5, 5, 205, 120)
  return {
    runs: [centredRun('OFFICE', 45, 45, 3)],
    linework: drawn.linework(),
    titleBlockMm: null,
    views: [],
    scales: { views: [], sheet: 100 },
  }
}

/** A source with the page and every map at once (1 mm cells, keyed as asked). */
function memorySource(data: FaceMapPageData | null = pageData()): PdfFillAreaSource & {
  maps: number
} {
  const page = data ? fillAreaPage('doc-1|page-1', 'page-1', data) : null
  const source = {
    maps: 0,
    page: () => page ?? { unreadable: 'Nothing to read.' },
    map: (request: Parameters<PdfFillAreaSource['map']>[0]) => {
      const read = page?.read()
      if (!read) return { unreadable: 'Nothing to read.' }
      source.maps++
      const map = buildFaceMap({
        read,
        at: request.at,
        gapRealMm: request.gapRealMm,
        boundaries: request.boundaries,
        pageKey: request.pageKey,
        cellMm: 1,
        maxDoorRealMm: request.maxDoorRealMm,
      })
      return { ...map, key: request.key }
    },
  }
  return source
}

const AREA_TYPE = { ...defaultMeasurementType('measure-area'), id: 'slab', name: 'Slab' }

function setup(markups: PdfMarkup[] = []) {
  const doc = structuredClone(markupHistory().document)
  doc.records.measurementTypes = [...doc.records.measurementTypes, structuredClone(AREA_TYPE)]
  doc.records.markups = markups
  const history = new PdfHistory(doc)
  const context: PdfToolContext = {
    document: history.document,
    stack: stackPages(history.document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
  }
  const pointer = (p: Point2, modifiers: { shift?: boolean; alt?: boolean } = {}) => ({
    stack: pageToStack(context.stack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    ...modifiers,
  })
  const click = (p: Point2, modifiers: { shift?: boolean; alt?: boolean } = {}): PdfToolEvent => ({
    type: 'click',
    pointer: pointer(p, modifiers),
  })
  const move = (p: Point2): PdfToolEvent => ({ type: 'move', pointer: pointer(p) })
  return { history, context, click, move, pointer }
}

const typed = (field: string, value: string | number | boolean): PdfToolEvent => ({
  type: 'typed',
  input: { field, value },
})

function session(
  context: PdfToolContext,
  options: Parameters<typeof createPdfFillAreaTool>[0] = {},
) {
  // No gaps closed and no necks split unless a test asks (RM-2 has its own tests).
  const memory = options.memory ?? memoryFillAreaMemory({ gapRealMm: 0, maxDoorRealMm: 0 })
  const tool = createPdfFillAreaTool({
    source: memorySource(),
    author: () => 'Tester',
    ...options,
    memory,
  })
  let state = tool.begin(context)
  const steps: PdfToolStep<FillAreaState>[] = []
  const send = (...events: PdfToolEvent[]) => {
    for (const event of events) {
      const step = tool.reduce(state, event, context)
      steps.push(step)
      state = step.state
    }
    return steps[steps.length - 1]
  }
  return { tool, send, state: () => state, memory }
}

const A = { x: 45, y: 30 }
const B = { x: 95, y: 30 }
const OUTSIDE = { x: 5.5, y: 60 }

describe('Fill area session (FA-2)', () => {
  it('reads the drawing first, then fills the clicked rooms with Shift adding', () => {
    const { context, click, move } = setup()
    const { tool, send, state } = session(context, {
      source: { page: () => null, map: () => null },
    })
    expect(fillAreaPrompt(state())).toBe('Point at a room on a page.')
    send(move(A))
    expect(fillAreaPrompt(state())).toBe(FILL_READING_MESSAGE)
    expect(send(click(A)).error).toBe(FILL_READING_MESSAGE)
    expect(tool.busy(state())).toBe(false)

    const live = session(context)
    live.send(move(A))
    expect(fillAreaPrompt(live.state())).toBe('Click a room to fill it.')
    expect(live.state().hover?.open).toBe(false)
    live.send(click(A), click(B, { shift: true }))
    const s = live.state()
    expect(s.entries.map((e) => e.kind === 'operation' && e.operation.mode)).toEqual(['new', 'add'])
    // Without gaps closed, B and C are one face: two parts.
    expect(s.parts).toHaveLength(2)
    expect(live.tool.busy(s)).toBe(true)
    const preview = fillAreaPreview(s)!
    expect(preview.pageId).toBe('page-1')
    expect(preview.drafts.some((d) => d.kind === 'measure-area')).toBe(true)
  })

  it('takes a click made while the drawing is read once it arrives, and Escape drops it', () => {
    for (const escaped of [false, true]) {
      const { context, click, move } = setup()
      const ready = memorySource()
      let arrived = false
      const { send, state } = session(context, {
        source: {
          page: (...args) => (arrived ? ready.page(...args) : null),
          map: (request) => (arrived ? ready.map(request) : null),
        },
      })
      expect(send(click(A)).error).toBe(FILL_READING_MESSAGE)
      if (escaped) send({ type: 'escape' })
      arrived = true
      const step = send(typed(FILL_READY_FIELD, true))
      expect(step.error, String(escaped)).toBeUndefined()
      expect(state().error, String(escaped)).toBe('')
      expect(state().parts, String(escaped)).toHaveLength(escaped ? 0 : 1)
      // The click is taken once.
      send(move(B), typed(FILL_READY_FIELD, true))
      expect(state().entries, String(escaped)).toHaveLength(escaped ? 0 : 1)
    }
  })

  it('subtracts with Alt and has its own undo and redo', () => {
    const { context, click } = setup()
    const { send, state } = session(context)
    send(click(A), click(B), click(A, { alt: true }))
    expect(state().parts).toHaveLength(1)
    expect(fillAreaSteps(state())).toEqual({ back: true, forward: false })
    send(typed(SKETCH_COMMAND_FIELD, 'undo'))
    expect(state().parts).toHaveLength(2)
    expect(fillAreaSteps(state())).toEqual({ back: true, forward: true })
    send({ type: 'step-forward' })
    expect(state().parts).toHaveLength(1)
    send({ type: 'step-back' }, { type: 'step-back' }, { type: 'step-back' })
    expect(state().entries).toHaveLength(0)
    expect(state().parts).toHaveLength(0)
  })

  it('refuses an open room with its leaks and the gap field highlighted, and takes it on a second click', () => {
    const { context, click } = setup()
    const { send, state } = session(context)
    const step = send(click(OUTSIDE))
    expect(step.error).toBe(FILL_OPEN_MESSAGE)
    expect(state().entries).toHaveLength(0)
    expect(fillAreaPreview(state())!.markers.length).toBeGreaterThan(0)
    const gap = fillAreaStatusFields(state(), context.document).find(
      (f) => 'field' in f && f.field === FILL_GAP_FIELD,
    ) as { className?: string }
    expect(gap.className).toBe(FILL_GAP_ATTENTION_CLASS)
    send(click(OUTSIDE))
    expect(state().entries).toHaveLength(1)
    expect(state().evaluation!.cells).toBeGreaterThan(0)
    expect(state().refused).toBeNull()
  })

  it('never takes an open face flooding most of the view (a wall line missing)', () => {
    const { context, click } = setup()
    // One room in a corner of a large page with no border: the rest of the page is one open face.
    const drawn = new DrawnPage()
      .line(
        [
          [20, 20],
          [60, 20],
          [60, 60],
          [20, 60],
        ],
        {},
        true,
      )
      .segment(300, 200, 301, 200)
    const data: FaceMapPageData = {
      runs: [],
      linework: drawn.linework(),
      titleBlockMm: null,
      views: [],
      scales: { views: [], sheet: 100 },
    }
    const { send, state } = session(context, { source: memorySource(data) })
    const far = { x: 200, y: 120 }
    expect(send(click(far)).error).toBe(FILL_FLOOD_MESSAGE)
    expect(send(click(far)).error).toBe(FILL_FLOOD_MESSAGE)
    expect(state().entries).toHaveLength(0)
    send(click({ x: 40, y: 40 }))
    expect(state().entries).toHaveLength(1)
  })

  it('re-resolves every room when the gap size changes (F7) and remembers it', () => {
    const { context, click } = setup()
    const memory = memoryFillAreaMemory({ gapRealMm: 0, maxDoorRealMm: 0 })
    const { send, state } = session(context, { memory })
    send(click(B))
    const joined = state().evaluation!.cells
    send(typed(FILL_GAP_FIELD, 1200))
    expect(state().evaluation!.cells).toBeLessThan(joined)
    expect(state().evaluation!.key).toContain('|g1200|')
    expect(memory.read().gapRealMm).toBe(1200)
    send(typed(FILL_MERGE_FIELD, true))
    expect(memory.read().merge).toBe(true)
  })

  it('Escape clears a refusal, then cancels the session', () => {
    const { context, click } = setup()
    const { send, state } = session(context)
    send(click(OUTSIDE))
    expect(send({ type: 'escape' }).done).toBeFalsy()
    expect(state().refused).toBeNull()
    expect(send({ type: 'escape' }).done).toBe(true)
  })
})

describe('Fill area with rooms split at their necks (RM-2)', () => {
  it('takes a room off a doorway, draws its virtual door dotted, and re-resolves when the width changes', () => {
    const { context, click } = setup()
    // B and C meet through a 0.5 m opening: split at the default 1.8 m, one face at 0.
    const memory = memoryFillAreaMemory({ gapRealMm: 0 })
    const { send, state } = session(context, { memory })
    send(click(B))
    const room = state().evaluation!.cells
    expect(state().evaluation!.key).toContain('|n1800')
    const doors = fillAreaPreview(state())!.drafts.filter(
      (d) => d.kind === 'line' && d.style.linePattern === 'dotted',
    )
    expect(doors).toHaveLength(1)
    const field = fillAreaStatusFields(state(), context.document).find(
      (f) => 'field' in f && f.field === FILL_SPLIT_FIELD,
    ) as { label: string; valueMm: number }
    expect(field.label).toBe('Split at openings up to')
    expect(field.valueMm).toBe(1800)
    send(typed(FILL_SPLIT_FIELD, 0))
    expect(state().evaluation!.cells).toBeGreaterThan(room)
    expect(memory.read().maxDoorRealMm).toBe(0)
  })

  it('takes the piece under the cursor of a room leaking out through a storefront opening', () => {
    const { context, click } = setup()
    // A room 6 × 4 m with a 1.5 m opening in its front wall and no sheet border.
    const drawn = new DrawnPage()
      .line([
        [60, 20],
        [20, 20],
        [20, 60],
        [80, 60],
        [80, 20],
        [75, 20],
      ])
      .segment(-60, -60, -59, -60)
      .segment(200, 160, 201, 160)
    const data: FaceMapPageData = {
      runs: [],
      linework: drawn.linework(),
      titleBlockMm: null,
      views: [],
      scales: { views: [], sheet: 100 },
    }
    const room = { x: 50, y: 40 }
    const leaking = session(context, { source: memorySource(data) })
    expect(leaking.send(click(room)).error).toBe(FILL_FLOOD_MESSAGE)
    const split = session(context, {
      source: memorySource(data),
      memory: memoryFillAreaMemory({ gapRealMm: 0 }),
    })
    const step = split.send(click(room))
    expect(step.error ?? '').toBe('')
    expect(split.state().entries).toHaveLength(1)
    const xs = split.state().parts[0].outer.map((p) => p.x)
    expect(Math.min(...xs)).toBeGreaterThan(19)
    expect(Math.max(...xs)).toBeLessThan(81)
  })
})

describe('Finish (FA-2)', () => {
  it('creates one Area per room in one undo step, named by the room name inside', async () => {
    const { context, click, history } = setup()
    const { send } = session(context, { conditionId: 'slab' })
    send(click(A), click(B), typed(FILL_GAP_FIELD, 1200))
    const step = send({ type: 'enter' })
    expect(step.done).toBe(true)
    expect(step.commit).toHaveLength(2)
    expect(step.commit!.every((d) => d.kind === 'measure-area' && d.pageId === 'page-1')).toBe(true)
    expect(step.commit!.every((d) => d.measurement?.typeId === 'slab')).toBe(true)
    expect(step.commit!.map((d) => d.subject)).toContain('OFFICE')
    const before = history.document.records.markups.length
    const result = await commitMarkupDrafts(
      {
        history: () => history,
        author: fixedMarkupAuthor('Tester'),
        styles: memoryMarkupStyleDefaults(),
      },
      step.commit!,
    )
    expect(result.status).toBe('committed')
    expect(history.document.records.markups.length).toBe(before + 2)
    history.undo()
    expect(history.document.records.markups.length).toBe(before)
  })

  it('merges every room into one Area, and makes Perimeters or zones by the Output', () => {
    const { context, click } = setup()
    const merged = session(context)
    merged.send(click(A), click(B), typed(FILL_MERGE_FIELD, true))
    const one = merged.send(typed(PDF_FINISH_FIELD, true))
    expect(one.commit).toHaveLength(1)
    // Rooms touching across one wall line make one outline (the wall between them filled).
    const loops = (one.commit![0].geometry as { loops: Point2[][] }).loops
    expect(loops).toHaveLength(1)
    const xs = loops[0].map((p) => p.x)
    expect(Math.min(...xs)).toBeCloseTo(20, 0)
    expect(Math.max(...xs)).toBeCloseTo(170, 0)

    const perimeter = session(context)
    perimeter.send(click(A), typed(FILL_OUTPUT_FIELD, 'perimeter'))
    expect(perimeter.send({ type: 'enter' }).commit?.[0].kind).toBe('measure-perimeter')

    const { history, context: zoneContext, click: zoneClick } = setup()
    const zones = session(zoneContext)
    zones.send(zoneClick(A), zoneClick(B), typed(FILL_OUTPUT_FIELD, 'zone'))
    const step = zones.send({ type: 'enter' })
    expect(step.commit).toBeUndefined()
    expect(runPdfCommand(history, step.mutation!).status).toBe('committed')
    const made = history.document.records.markups.filter((m) => m.kind === 'zone')
    expect(made).toHaveLength(2)
    expect(made.map((m) => m.subject)).toContain('OFFICE')
    // The zones give their names as values of a new "Zones" choice field (F12).
    expect(history.document.records.fields).toEqual([
      ...builtInSizeFields(),
      expect.objectContaining({ name: 'Zones', kind: 'choice' }),
    ])
    expect(made.every((m) => m.kind === 'zone' && !!m.zoneFields)).toBe(true)
    history.undo()
    expect(history.document.records.markups.filter((m) => m.kind === 'zone')).toHaveLength(0)
  })

  it('writes Measure to back to the condition as its own step', () => {
    const { context } = setup()
    const { send, state } = session(context, { conditionId: 'slab' })
    const step = send(typed(FILL_MEASURE_TO_FIELD, 'centerline'))
    expect(state().measureTo).toBe('centerline')
    expect(step.mutation).toBeDefined()
  })

  it('refuses Finish with nothing filled (Enter there is Done and ends: tool-finish-button.md, TF5)', () => {
    const { context } = setup()
    const { send } = session(context)
    const step = send(typed(PDF_FINISH_FIELD, true))
    expect(step.done).toBeFalsy()
    expect(step.error).toBeTruthy()
  })
})

describe('Fill area on a selected Area (F11)', () => {
  const square = (x0: number, y0: number, x1: number, y1: number) => [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ]

  it('opens on its loops and replaces its geometry in one undo step', () => {
    const area = {
      ...testMarkup('measure-area', { loops: [square(25, 25, 65, 65)] }, 'area-1'),
      typeId: 'slab',
      overrides: {},
    } as PdfMarkup
    const { context, click, history } = setup([area])
    const { send, state } = session(context, { markupId: 'area-1' })
    expect(state().target?.markupId).toBe('area-1')
    expect(state().entries).toHaveLength(1)
    expect(state().evaluation!.cells).toBeGreaterThan(0)
    // The first operation is not undone (it is the Area itself).
    expect(fillAreaSteps(state()).back).toBe(false)
    send(click(B))
    const step = send({ type: 'enter' })
    expect(step.commit).toBeUndefined()
    expect(step.edits).toHaveLength(1)
    expect(step.edits![0].id).toBe('area-1')
    expect((step.edits![0].geometry as { loops: unknown[] }).loops).toHaveLength(2)
    expect(
      commitMarkupEdits(
        {
          history: () => history,
          author: fixedMarkupAuthor('Tester'),
          styles: memoryMarkupStyleDefaults(),
        },
        step.edits!,
      ).status,
    ).toBe('committed')
    const markup = history.document.records.markups.find((m) => m.id === 'area-1')!
    expect((markup.geometry as { loops: unknown[] }).loops).toHaveLength(2)
    history.undo()
    const back = history.document.records.markups.find((m) => m.id === 'area-1')!
    expect((back.geometry as { loops: unknown[] }).loops).toHaveLength(1)
  })

  it('ends at once on a markup that is no Area', () => {
    const line = testMarkup(
      'line',
      { start: { x: 0, y: 0 }, end: { x: 1, y: 1 }, lineEnds: ['none', 'none'] },
      'l',
    )
    const { context } = setup([line])
    const { send } = session(context, { markupId: 'l' })
    const step = send(typed(FILL_READY_FIELD, true))
    expect(step.done).toBe(true)
    expect(step.error).toBeTruthy()
  })
})

describe('Fill brush, Pen, Rectangle and Boundary pen (FA-3)', () => {
  type Mods = { shift?: boolean; alt?: boolean }
  function draw(tool: string, options: Parameters<typeof createPdfFillAreaTool>[0] = {}) {
    const fixture = setup()
    const live = session(fixture.context, options)
    live.send(typed(FILL_DRAW_FIELD, tool))
    const { pointer } = fixture
    const at = (
      type: 'drag-start' | 'drag' | 'drag-end',
      p: Point2,
      m: Mods = {},
    ): PdfToolEvent => ({
      type,
      pointer: pointer(p, m),
    })
    const stroke = (points: Point2[], m: Mods = {}) => {
      live.send(at('drag-start', points[0], m))
      for (const p of points.slice(1, -1)) live.send(at('drag', p, m))
      return live.send(at('drag-end', points[points.length - 1], m))
    }
    return { ...fixture, ...live, at, stroke }
  }
  const operations = (state: FillAreaState) =>
    state.entries.flatMap((e) => (e.kind === 'operation' ? [e.operation] : []))

  it('Fill brush takes every room the stroke crosses as one operation, Alt-drag removes them', () => {
    const { send, state, at, stroke, move } = draw('fill-brush')
    send(move(A))
    expect(fillAreaPrompt(state())).toBe(FILL_BRUSH_PROMPT)
    // Alt-drag with nothing selected changes nothing (no undo step).
    stroke([A, B], { alt: true })
    expect(state().entries).toHaveLength(0)

    send(at('drag-start', A), at('drag', { x: 70.2, y: 30 }), at('drag', B))
    // While dragging, the rooms crossed so far are previewed; nothing is selected yet.
    expect(state().stroke?.faces).toHaveLength(2)
    expect(state().entries).toHaveLength(0)
    expect(fillAreaPreview(state())!.drafts.length).toBeGreaterThan(0)
    send(at('drag-end', B))
    expect(state().stroke).toBeNull()
    expect(operations(state())).toHaveLength(1)
    expect(operations(state())[0].shape.kind).toBe('faces')
    // A and B (B and C are one face without gaps closed): two parts.
    expect(state().parts).toHaveLength(2)

    stroke([{ x: 40, y: 50 }, A], { alt: true })
    expect(operations(state()).map((o) => o.mode)).toEqual(['new', 'subtract'])
    expect(state().parts).toHaveLength(1)
    // One undo step per stroke.
    send({ type: 'step-back' })
    expect(state().parts).toHaveLength(2)
    send({ type: 'step-back' })
    expect(state().entries).toHaveLength(0)
  })

  it('Pen closes by a click on the first point and by Enter, Backspace removes the last point, and cuts with Alt', () => {
    const { send, state, click, move } = draw('pen')
    send(move(A))
    expect(fillAreaPrompt(state())).toBe(FILL_PEN_PROMPT)
    // A square across rooms A and B, closed by clicking its first point.
    send(click({ x: 50, y: 30 }), click({ x: 90, y: 30 }), click({ x: 90, y: 60 }))
    expect(fillAreaSteps(state()).back).toBe(true)
    expect(state().entries).toHaveLength(0)
    send(click({ x: 50, y: 60 }), click({ x: 50, y: 30 }))
    expect(operations(state())).toHaveLength(1)
    expect(operations(state())[0].shape.kind).toBe('polygon')
    const square = state().evaluation!.cells
    expect(square).toBeGreaterThan(1000)

    // A second outline: a wrong point removed with Backspace, closed by Enter, Alt held: cut.
    send(
      click({ x: 60, y: 35 }, { alt: true }),
      click({ x: 80, y: 35 }, { alt: true }),
      click({ x: 100, y: 100 }, { alt: true }),
    )
    send({ type: 'step-back' })
    expect(state().chain!.sketch.vertices).toHaveLength(2)
    send(click({ x: 80, y: 55 }, { alt: true }), click({ x: 60, y: 55 }, { alt: true }))
    send({ type: 'enter' })
    expect(operations(state()).map((o) => o.mode)).toEqual(['new', 'subtract'])
    const cut = state().evaluation!.cells
    expect(cut).toBeLessThan(square)
    expect(square - cut).toBeGreaterThan(300)
    expect(state().parts[0].holes).toHaveLength(1)
    // Enter with nothing running finishes the session, the Pen edges kept where drawn.
    const step = send({ type: 'enter' })
    expect(step.done).toBe(true)
    expect(step.commit).toHaveLength(1)
  })

  it('Escape ends a Pen run without applying it, then cancels the session', () => {
    const { send, state, click } = draw('pen')
    send(click({ x: 30, y: 30 }), click({ x: 60, y: 30 }), click({ x: 60, y: 60 }))
    expect(send({ type: 'escape' }).done).toBeFalsy()
    expect(state().chain!.sketch.vertices).toHaveLength(0)
    expect(state().entries).toHaveLength(0)
    expect(send({ type: 'escape' }).done).toBe(true)
  })

  it('Rectangle adds a dragged box and two clicked corners by the mode', () => {
    const { send, state, stroke, click } = draw('rectangle')
    stroke([
      { x: 30, y: 30 },
      { x: 50, y: 40 },
      { x: 60, y: 50 },
    ])
    expect(operations(state())).toHaveLength(1)
    const one = state().evaluation!.cells
    expect(one).toBeGreaterThan(500)
    expect(one).toBeLessThan(700)
    send(click({ x: 100, y: 30 }, { shift: true }), click({ x: 110, y: 40 }, { shift: true }))
    expect(operations(state()).map((o) => o.mode)).toEqual(['new', 'add'])
    expect(state().parts).toHaveLength(2)
  })

  it('Boundary pen splits a selected room: it re-resolves to the side of its seed', () => {
    const { send, state, click } = draw('fill-click')
    send(click(A))
    const whole = state().evaluation!.cells
    const before = state().evaluation!.key
    send(typed(FILL_DRAW_FIELD, 'boundary-pen'))
    expect(fillAreaPrompt(state())).toBe(FILL_BOUNDARY_PROMPT)
    // A line across room A at x 55, ended by a double-click.
    send(click({ x: 55, y: 10 }), click({ x: 55, y: 80 }))
    send({ type: 'double-click' })
    const entries = state().entries
    expect(entries.map((e) => e.kind)).toEqual(['operation', 'boundary'])
    expect(entries[1].kind === 'boundary' && entries[1].segments).toHaveLength(1)
    // The map is asked again with the boundary, and the room is found again from its seed (x 45).
    expect(state().evaluation!.key).not.toBe(before)
    const split = state().evaluation!.cells
    expect(split).toBeLessThan(whole * 0.8)
    expect(split).toBeGreaterThan(whole * 0.5)
    // The boundary is drawn dashed and kept at Finish.
    expect(
      fillAreaPreview(state())!.drafts.some(
        (d) => d.kind === 'line' && d.style.linePattern === 'dashed',
      ),
    ).toBe(true)
    // Undo takes the boundary away: the whole room again.
    send(typed(SKETCH_COMMAND_FIELD, 'undo'))
    expect(state().evaluation!.cells).toBe(whole)
  })
})

describe('Condition and Fields on the Fill area bar', () => {
  it('comes first on the bar and sets the values the Areas and their edges take', () => {
    const { context } = setup()
    const document = structuredClone(context.document)
    document.records.fields = [
      { id: 'scope', name: 'Scope', kind: 'choice', order: 0, choices: [] },
      {
        id: 'edge',
        name: 'Edge',
        kind: 'choice',
        order: 1,
        choices: [],
        several: 'tags',
        appliesTo: 'edges',
      },
    ]
    const { send, state } = session({ ...context, document })
    const ids = fillAreaStatusFields(state(), document).map((field) =>
      'field' in field ? field.field : field.kind,
    )
    // The Fields chip holds the edge tags too (F10, F19).
    expect(ids.slice(0, 3)).toEqual([MEASURE_TYPE_FIELD, MEASURE_FIELDS_FIELD, FILL_DRAW_FIELD])
    send(typed(MEASURE_FIELDS_FIELD, fieldChipValue('scope', 'set', 'Base')))
    send(typed(MEASURE_FIELDS_FIELD, fieldChipValue('edge', 'add', 'Exterior')))
    expect(state().setup.fields).toEqual({ scope: 'Base' })
    expect(state().setup.edgeTags).toEqual({ edge: ['Exterior'] })
    clearStickyFields()
    clearStickyEdgeTags()
  })
})

describe('the Edges overlay and Not an edge in Fill area (SYM-4)', () => {
  it('switches the overlay in the bar; Alt-click on a line is Not an edge, elsewhere Subtract', () => {
    const { context, click } = setup()
    const ignored: { pageId: string; segment: number }[] = []
    const { send, state } = session(context, {
      notAnEdge: (pageId, segment) => ignored.push({ pageId, segment }),
    })
    const document = context.document
    const edgesField = () =>
      fillAreaStatusFields(state(), document).find(
        (field) => 'field' in field && field.field === FILL_EDGES_FIELD,
      )
    send(click(A), click(B))
    expect(edgesField()).toMatchObject({ kind: 'switch', on: false })
    // Off: Alt-click on the wall between A and B subtracts as before (nothing is on a line).
    send(click({ x: 70, y: 30 }, { alt: true }))
    expect(ignored).toEqual([])
    send(typed(FILL_EDGES_FIELD, true))
    expect(edgesField()).toMatchObject({ on: true })
    const parts = state().entries.length
    // On: Alt-click on the wall hands its segment over; the selection is unchanged.
    send(click({ x: 70.2, y: 30 }, { alt: true }))
    expect(ignored).toHaveLength(1)
    expect(ignored[0].pageId).toBe('page-1')
    const read = state().page!.read()!
    const c = read.input.linework!.coords
    const s = ignored[0].segment
    expect(c[4 * s]).toBeCloseTo(70)
    expect(c[4 * s + 2]).toBeCloseTo(70)
    expect(state().entries).toHaveLength(parts)
    // Alt-click inside a room still subtracts.
    send(click(A, { alt: true }))
    expect(ignored).toHaveLength(1)
    expect(state().entries).toHaveLength(parts + 1)
  })

  it('reads the page again when the set’s edge rules change, keeping the selection', () => {
    const { context, click } = setup()
    const { send, state } = session(context)
    send(click(A))
    const before = state().page
    expect(before).not.toBeNull()
    send(typed(FILL_RELOAD_FIELD, true))
    // The memory source answers at once: the page and map are read again, the room still filled.
    expect(state().entries).toHaveLength(1)
    expect(state().parts).toHaveLength(1)
  })
})

describe('Fill area cursor (tool-cursors.md)', () => {
  it('is the paint bucket while Fill click or Fill brush pick rooms, the crosshair otherwise', () => {
    expect(fillAreaCursor({ draw: 'fill-click' })).toBe('fill')
    expect(fillAreaCursor({ draw: 'fill-brush' })).toBe('fill')
    for (const draw of ['pen', 'rectangle', 'boundary-pen'] as const)
      expect(fillAreaCursor({ draw })).toBeUndefined()
  })
})

describe('Fill area: the red and green buttons and Escape (tool-finish-button.md, TF-4)', () => {
  const buttons = (state: FillAreaState, document: Parameters<typeof fillAreaStatusRow>[1]) => {
    const row = fillAreaStatusRow(state, document)
    return {
      red: [row.cancel?.text, row.cancel?.command.run],
      green: [row.accept?.text, row.accept?.command.run, row.accept?.disabledReason ?? null],
    }
  }

  it('reads Cancel and Done with nothing filled, Save area and Cancel with rooms filled', () => {
    const { context, click } = setup()
    const { send, state } = session(context)
    expect(buttons(state(), context.document)).toEqual({
      red: ['Cancel', 'end'],
      green: ['Done', 'end', null],
    })
    send(click(A))
    expect(buttons(state(), context.document)).toEqual({
      red: ['Cancel', 'end'],
      green: ['Save area', 'finish', null],
    })
    // Cancel leaves without the rooms; Escape would save them, so its tooltip names no key.
    const row = fillAreaStatusRow(state(), context.document)
    expect(row.cancel?.label).toMatch(/without saving the filled rooms/)
    expect(row.cancel?.shortcut).toBeNull()
    send(typed(FILL_OUTPUT_FIELD, 'perimeter'))
    expect(fillAreaStatusRow(state(), context.document).accept?.text).toBe('Save perimeter')
    send(typed(FILL_OUTPUT_FIELD, 'zone'))
    expect(fillAreaStatusRow(state(), context.document).accept?.text).toBe('Save zone')
  })

  it('ends on Enter with nothing filled (TF5)', () => {
    const { context } = setup()
    const { send } = session(context)
    const step = send({ type: 'enter' })
    expect(step.done).toBe(true)
    expect(step.commit).toBeUndefined()
  })

  it('saves the filled rooms on Escape with nothing running (Q2)', () => {
    const { context, click } = setup()
    const { send } = session(context, { conditionId: 'slab' })
    send(click(A), click(B))
    const step = send({ type: 'escape' })
    expect(step.done).toBe(true)
    expect(step.commit?.length).toBeGreaterThan(0)
    expect(step.commit!.every((d) => d.kind === 'measure-area')).toBe(true)
  })

  it('on a selected Area: Done until something changes, then Save area; Escape untouched ends it', () => {
    const area = {
      ...testMarkup(
        'measure-area',
        {
          loops: [
            [
              { x: 25, y: 25 },
              { x: 65, y: 25 },
              { x: 65, y: 65 },
              { x: 25, y: 65 },
            ],
          ],
        },
        'area-1',
      ),
      typeId: 'slab',
      overrides: {},
    } as PdfMarkup
    const { context, click } = setup([area])
    const untouched = session(context, { markupId: 'area-1' })
    expect(fillAreaStatusRow(untouched.state(), context.document).accept?.text).toBe('Done')
    const left = untouched.send({ type: 'escape' })
    expect(left.done).toBe(true)
    expect(left.edits).toBeUndefined()
    const changed = session(context, { markupId: 'area-1' })
    changed.send(click(B))
    expect(fillAreaStatusRow(changed.state(), context.document).accept?.text).toBe('Save area')
    expect(changed.send({ type: 'escape' }).edits).toHaveLength(1)
  })

  it('Pen: Close outline refused below three points, Discard points keeps the session', () => {
    const { context, click } = setup()
    const { send, state } = session(context)
    send(click(A))
    send(typed(FILL_DRAW_FIELD, 'pen'))
    send(click({ x: 130, y: 30 }), click({ x: 160, y: 30 }))
    expect(buttons(state(), context.document)).toEqual({
      red: ['Discard points', 'drop-draft'],
      green: ['Close outline', 'enter', POLYGON_MINIMUM_MESSAGE],
    })
    send(click({ x: 160, y: 60 }))
    expect(buttons(state(), context.document).green).toEqual(['Close outline', 'enter', null])
    const dropped = send({ type: 'drop-draft' })
    expect(dropped.done).toBeFalsy()
    expect(state().chain!.sketch.vertices).toHaveLength(0)
    expect(state().entries).toHaveLength(1)
    expect(buttons(state(), context.document).green).toEqual(['Save area', 'finish', null])
  })

  it('Boundary pen: Finish boundary refused below two points', () => {
    const { context, click } = setup()
    const { send, state } = session(context)
    send(typed(FILL_DRAW_FIELD, 'boundary-pen'))
    send(click({ x: 130, y: 30 }))
    expect(buttons(state(), context.document)).toEqual({
      red: ['Discard points', 'drop-draft'],
      green: ['Finish boundary', 'enter', 'Click at least two points.'],
    })
  })

  it("Rectangle: Discard corner; Enter on a corner alone is the session's (Done, or Save area)", () => {
    const { context, click } = setup()
    const empty = session(context)
    empty.send(typed(FILL_DRAW_FIELD, 'rectangle'))
    empty.send(click({ x: 30, y: 30 }))
    expect(buttons(empty.state(), context.document)).toEqual({
      red: ['Discard corner', 'drop-draft'],
      green: ['Done', 'end', null],
    })
    expect(empty.send({ type: 'drop-draft' }).done).toBeFalsy()
    expect(empty.state().box!.sketch.first).toBeFalsy()
    empty.send(click({ x: 30, y: 30 }))
    expect(empty.send({ type: 'enter' }).done).toBe(true)

    const filled = session(context)
    filled.send(click(A))
    filled.send(typed(FILL_DRAW_FIELD, 'rectangle'))
    filled.send(click({ x: 130, y: 30 }))
    expect(buttons(filled.state(), context.document).green).toEqual(['Save area', 'finish', null])
    const saved = filled.send({ type: 'enter' })
    expect(saved.done).toBe(true)
    expect(saved.commit?.length).toBeGreaterThan(0)
  })
})
