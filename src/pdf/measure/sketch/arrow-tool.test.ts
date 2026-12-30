/**
 * The Slope arrow tool in Edit sketch: two clicks, Finish clears the field's points, session Undo
 * takes it back, an outline edit keeps it.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { markupHistory } from '../../commands/test-fixtures'
import { createMeasurementMarkup } from '../../model/factory'
import type { PdfMarkup } from '../../model/markup'
import type { PdfMeasureAreaGeometry, PdfMeasureVertex } from '../../model/measurement'
import {
  memoryMarkupStyleDefaults,
  type PdfToolContext,
  type PdfToolEvent,
} from '../../tools/common'
import { pageToStack, stackPages } from '../../view/page-layout'
import { ARROW_TEXTS } from '../varying-arrow'
import {
  ARROW_PROMPTS,
  type PdfSketchArrowInput,
  SKETCH_ARROW_FIELD,
  SKETCH_ARROW_MODE,
  SKETCH_ARROW_VALUES,
  sketchArrowInput,
  sketchArrowStrokes,
} from './arrow-tool'
import { pdfGestureSnapSettings } from '../../snap/settings'
import { createPdfEditSketchTool } from './edit-sketch-tool'
import {
  pdfSketchEscapeEnds,
  pdfSketchFoldsLive,
  SKETCH_COMMAND_FIELD,
  SKETCH_MODE_FIELD,
} from './sketch-session'

const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }
const value = (depth: number) => ({ varying: { depth } })
const corner: PdfMeasureVertex[] = [
  { x: 10, y: 10, ...value(1600) },
  { x: 110, y: 10, ...value(1600) },
  { x: 110, y: 110, ...value(350) },
  { x: 10, y: 110, ...value(350) },
]
const TAIL = { x: 60, y: 30 }
const HEAD = { x: 60, y: 90 }

/** Snapping on with nothing to snap to but the angle: Orthogonal as a choice. */
const NO_KINDS = Object.fromEntries(
  Object.keys(DEFAULT_SNAP_SETTINGS.kinds).map((kind) => [kind, false]),
) as SnapSettings['kinds']
/** A 45° choice with Shift held: Orthogonal for the gesture (`pdfGestureSnapSettings`). */
const ORTHO: SnapSettings = pdfGestureSnapSettings(
  {
    ...DEFAULT_SNAP_SETTINGS,
    kinds: NO_KINDS,
    angle: { mode: 'increment', incrementDeg: 45, base: 'absolute', strength: 'attract' },
  },
  { shift: true },
)

function setup(
  options: {
    startArrow?: string
    openArrow?: string
    onArrowDrawn?(markupId: string, fieldId: string): void
  } = {
    startArrow: 'depth',
  },
  geometry: Partial<PdfMeasureAreaGeometry> = {},
  fields: { id: string; name: string; kind: string; order: number }[] = [
    { id: 'depth', name: 'Depth', kind: 'length', order: 0 },
  ],
  snap: SnapSettings = FREE,
  others: PdfMarkup[] = [],
) {
  const markup = createMeasurementMarkup(
    markupHistory().document,
    {
      kind: 'measure-area',
      pageId: 'page-1',
      geometry: { loops: [corner], varyingFieldIds: fields.map((field) => field.id), ...geometry },
      author: 'Ann',
    },
    () => 'a1',
  ) as PdfMarkup
  const history = markupHistory([markup, ...others])
  const document = history.document
  document.records.fields = fields as unknown as typeof document.records.fields
  let n = 0
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `t${++n}`,
  }
  const pointer = (p: Point2) => ({
    stack: pageToStack(context.stack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    snap,
  })
  const click = (p: Point2): PdfToolEvent => ({ type: 'click', pointer: pointer(p) })
  const move = (p: Point2): PdfToolEvent => ({ type: 'move', pointer: pointer(p) })
  const dragStart = (p: Point2): PdfToolEvent => ({ type: 'drag-start', pointer: pointer(p) })
  const dragEnd = (p: Point2): PdfToolEvent => ({ type: 'drag-end', pointer: pointer(p) })
  const tool = createPdfEditSketchTool('a1', { ...options, detectMemory: null })
  const run = (events: PdfToolEvent[]) => {
    let state = tool.begin(context)
    const edits: { geometry: unknown }[] = []
    let error = ''
    for (const event of events) {
      const step = tool.reduce(state, event, context)
      state = step.state
      edits.push(...((step.edits ?? []) as { geometry: unknown }[]))
      error = step.error ?? ''
      if (step.done) break
    }
    return {
      state,
      error,
      edits,
      geometry: edits[0]?.geometry as PdfMeasureAreaGeometry | undefined,
      preview: tool.preview(state, context),
      row: tool.statusRow?.(state, context, {} as never),
    }
  }
  return { click, move, dragStart, dragEnd, run }
}

const FINISH: PdfToolEvent = { type: 'enter' }
const typed = (field: string, value: string): PdfToolEvent => ({
  type: 'typed',
  input: { field, value },
})

describe('Slope arrow in Edit sketch', () => {
  it('two clicks draw it; Finish saves it and clears that field’s points, one edit', () => {
    const { click, run } = setup()
    const { geometry, edits } = run([click(TAIL), click(HEAD), FINISH])
    expect(edits).toHaveLength(1)
    expect(geometry!.varyingArrows).toEqual({
      depth: { specify: 'values', tail: TAIL, head: HEAD },
    })
    expect(geometry!.loops[0].every((vertex) => vertex.varying === undefined)).toBe(true)
    expect(geometry!.varyingFieldIds).toEqual(['depth'])
  })

  it('opens from the Draw field too, and says what Finish clears', () => {
    const { click, run } = setup({})
    const drawn = run([typed(SKETCH_MODE_FIELD, SKETCH_ARROW_MODE), click(TAIL), click(HEAD)])
    expect(drawn.state.sketch!.arrows?.depth.head).toEqual(HEAD)
    expect(drawn.state.sketch!.arrowTool).toBeUndefined()
    expect(JSON.stringify(drawn.row)).toContain(ARROW_PROMPTS.clears)
  })

  it('Draw offers it next to Fold', () => {
    const { run } = setup({})
    expect(JSON.stringify(run([]).row)).toContain(SKETCH_ARROW_MODE)
  })

  it('session Undo takes it back; Finish then leaves the points', () => {
    const { click, run } = setup()
    const { state, edits } = run([
      click(TAIL),
      click(HEAD),
      typed(SKETCH_COMMAND_FIELD, 'undo'),
      FINISH,
    ])
    expect(state.sketch!.arrows).toEqual({})
    expect(edits).toEqual([])
  })

  it('refuses tail and head on one place, and keeps the session', () => {
    const { click, run } = setup()
    expect(run([click(TAIL), click(TAIL)]).error).toMatch(/tail and head apart/)
  })

  it('Escape steps back before it ends anything', () => {
    const { click, run } = setup()
    const picked = run([click(TAIL)])
    expect(picked.state.sketch!.arrowTool?.from).toEqual(TAIL)
    expect(pdfSketchEscapeEnds(picked.state.sketch!)).toBe(false)
    const back = run([click(TAIL), { type: 'escape' }])
    expect(back.state.sketch!.arrowTool?.from).toBeNull()
    const left = run([click(TAIL), { type: 'escape' }, { type: 'escape' }])
    expect(left.state.sketch!.arrowTool).toBeUndefined()
  })

  it('draws it solid in the preview, not dashed', () => {
    const { click, run } = setup()
    const { preview } = run([click(TAIL), click(HEAD)])
    const lines = preview!.drafts.filter((draft) => draft.kind === 'polyline')
    expect(lines.length).toBeGreaterThanOrEqual(2)
    expect(lines.every((draft) => draft.style.linePattern !== 'dashed')).toBe(true)
    expect(sketchArrowStrokes(TAIL, HEAD)[1][1]).toEqual(HEAD)
  })

  it('drawing again replaces it, keeping its values; other fields and folds untouched', () => {
    const saved = {
      depth: {
        tail: { x: 20, y: 20 },
        head: { x: 20, y: 80 },
        specify: 'values' as const,
        tailValue: 3000,
        headValue: 1000,
      },
    }
    const { click, run } = setup(
      { startArrow: 'depth' },
      { loops: [corner.map(({ x, y }) => ({ x, y }))], varyingArrows: saved },
    )
    const { geometry } = run([click(TAIL), click(HEAD), FINISH])
    expect(geometry!.varyingArrows?.depth).toEqual({
      ...saved.depth,
      tail: TAIL,
      head: HEAD,
    })
  })

  it('an outline edit in the session keeps a saved arrow as it stood', () => {
    const saved = {
      depth: {
        tail: { x: 20, y: 20 },
        head: { x: 20, y: 80 },
        specify: 'values' as const,
        tailValue: 3000,
        headValue: 1000,
      },
    }
    const { run } = setup(
      {},
      { loops: [corner.map(({ x, y }) => ({ x, y }))], varyingArrows: saved },
    )
    expect(run([FINISH]).edits).toEqual([])
    expect(run([]).state.sketch!.arrows).toEqual(saved)
  })

  it('with several fields, the bar picks which one', () => {
    const { click, run } = setup({ startArrow: 'depth' }, {}, [
      { id: 'depth', name: 'Depth', kind: 'length', order: 0 },
      { id: 'height', name: 'Height', kind: 'length', order: 1 },
    ])
    const { state } = run([typed(SKETCH_ARROW_FIELD, 'height'), click(TAIL), click(HEAD)])
    expect(Object.keys(state.sketch!.arrows!)).toEqual(['height'])
  })

  it('offers nothing and starts no tool for a field that is not on the area', () => {
    const { run } = setup({ startArrow: 'other' })
    expect(run([]).state.sketch!.arrowTool).toBeUndefined()
  })

  it('runs for a template-linked Depth on its own id, Finish keeping the arrow', () => {
    const id = '8c20a89c-9e86-4cda-b9b8-736174f20e7e'
    const drawn: string[][] = []
    const { click, run } = setup(
      { startArrow: id, onArrowDrawn: (markupId, fieldId) => drawn.push([markupId, fieldId]) },
      { loops: [corner.map(({ x, y }) => ({ x, y }))] },
      [{ id, name: 'Depth', kind: 'length', order: 0 }],
    )
    const started = run([])
    expect(started.state.sketch!.arrowTool?.fieldId).toBe(id)
    const { geometry, state } = run([click(TAIL), click(HEAD), FINISH])
    expect(Object.keys(geometry!.varyingArrows!)).toEqual([id])
    expect(state.drewArrowField).toBe(id)
    expect(drawn).toEqual([['a1', id]])
  })

  it('tells the app which field Finish drew, and nothing when none was', () => {
    const fields = [
      { id: 'depth', name: 'Depth', kind: 'length', order: 0 },
      { id: 'height', name: 'Height', kind: 'length', order: 1 },
    ]
    const drawn: string[][] = []
    const onArrowDrawn = (markupId: string, fieldId: string) => drawn.push([markupId, fieldId])
    const none = setup({ startArrow: 'height', onArrowDrawn }, {}, fields)
    none.run([FINISH])
    expect(drawn).toEqual([])
    const some = setup({ startArrow: 'height', onArrowDrawn }, {}, fields)
    some.run([some.click(TAIL), some.click(HEAD), FINISH])
    expect(drawn).toEqual([['a1', 'height']])
  })

  it('the bar names the field ahead of Draw, which a narrow bar would push it behind', () => {
    const { run } = setup({ startArrow: 'depth' }, {}, [
      { id: 'depth', name: 'Depth', kind: 'length', order: 0 },
      { id: 'height', name: 'Height', kind: 'length', order: 1 },
    ])
    const row = JSON.stringify(run([]).row)
    expect(row.indexOf(SKETCH_ARROW_FIELD)).toBeGreaterThan(-1)
    expect(row.indexOf(SKETCH_ARROW_FIELD)).toBeLessThan(row.indexOf(SKETCH_MODE_FIELD))
  })

  describe('a press with travel, which a hand makes', () => {
    it('press to release draws it, as the Line tool does', () => {
      const { dragStart, dragEnd, run } = setup()
      const { state, error } = run([dragStart(TAIL), dragEnd(HEAD)])
      expect(error).toBe('')
      expect(state.sketch!.arrows?.depth).toEqual({ specify: 'values', tail: TAIL, head: HEAD })
    })

    it('a sloppy click places the tail and says nothing', () => {
      const { dragStart, dragEnd, run } = setup()
      const { state, error } = run([dragStart(TAIL), dragEnd({ x: TAIL.x + 0.4, y: TAIL.y })])
      expect(error).toBe('')
      expect(state.sketch!.arrowTool?.from).toEqual(TAIL)
      expect(state.sketch!.arrowTool?.drag).toBeUndefined()
    })

    it('a sloppy click for the head takes its release', () => {
      const { click, dragStart, dragEnd, run } = setup()
      const near = { x: HEAD.x + 0.4, y: HEAD.y }
      const { state } = run([click(TAIL), dragStart(HEAD), dragEnd(near)])
      expect(state.sketch!.arrows?.depth.head).toEqual(near)
    })

    it('Escape during the drag drops it; the release places nothing', () => {
      const { dragStart, dragEnd, run } = setup()
      const { state } = run([dragStart(TAIL), { type: 'escape' }, dragEnd(HEAD)])
      expect(state.sketch!.arrowTool?.from).toBeNull()
      expect(state.sketch!.arrows).toBeUndefined()
    })
  })

  describe('the angle snap, as the Line tool has it', () => {
    const OFF = { x: 83, y: 33 }
    const STEEP = { x: 63, y: 90 }

    it('Orthogonal holds the live line and the placed head on the axes', () => {
      const { click, move, run } = setup({ startArrow: 'depth' }, {}, undefined, ORTHO)
      const live = run([click(TAIL), move(OFF)]).state.sketch!.arrowTool!.live!
      expect(live.y).toBeCloseTo(TAIL.y, 6)
      expect(live.x).toBeCloseTo(OFF.x, 6)
      const { state } = run([click(TAIL), move(OFF), click(OFF)])
      const placed = state.sketch!.arrows!.depth.head
      expect(placed.y).toBeCloseTo(TAIL.y, 6)
      expect(placed.x).toBeCloseTo(OFF.x, 6)
      const up = run([click(TAIL), click(STEEP)]).state.sketch!.arrows!.depth.head
      expect(up.x).toBeCloseTo(TAIL.x, 6)
      expect(up.y).toBeCloseTo(STEEP.y, 6)
    })

    it('leaves the tail where it is clicked: no ray before there is a start', () => {
      const { click, run } = setup({ startArrow: 'depth' }, {}, undefined, ORTHO)
      expect(run([click(OFF)]).state.sketch!.arrowTool!.from).toEqual(OFF)
    })

    it('a free head stays free with snapping off', () => {
      const { click, run } = setup()
      expect(run([click(TAIL), click(OFF)]).state.sketch!.arrows!.depth.head).toEqual(OFF)
    })
  })
})

describe('the arrow’s fields in the session (`VF-9`)', () => {
  const input = (change: PdfSketchArrowInput): PdfToolEvent => ({
    type: 'typed',
    input: { field: SKETCH_ARROW_VALUES, value: sketchArrowInput(change) },
  })
  const plain = corner.map(({ x, y }) => ({ x, y }))
  const fieldsOf = (row: { row?: { fields: readonly unknown[] } } | undefined) =>
    (row?.row?.fields ?? []) as { kind?: string }[]

  it('the head’s click shows the fields; values wait for Finish, in one undo step', () => {
    const { click, run } = setup()
    const drawn = run([click(TAIL), click(HEAD)])
    expect(drawn.state.sketch!.arrowEdit).toMatchObject({ fieldId: 'depth' })
    expect(drawn.edits).toHaveLength(0)
    const values = [input({ end: 'tail', value: 0 }), input({ end: 'head', value: 3000 })]
    const typedIn = run([click(TAIL), click(HEAD), ...values])
    expect(typedIn.state.sketch!.arrows?.depth).toMatchObject({ tailValue: 0, headValue: 3000 })
    expect(typedIn.edits).toHaveLength(0)
    const done = run([click(TAIL), click(HEAD), ...values, FINISH])
    expect(done.edits).toHaveLength(1)
    expect(done.geometry?.varyingArrows?.depth).toMatchObject({ tailValue: 0, headValue: 3000 })
  })

  it('a value below 0 is refused and leaves the arrow as it was', () => {
    const { click, run } = setup()
    const { state, error } = run([click(TAIL), click(HEAD), input({ end: 'head', value: -5 })])
    expect(state.sketch!.arrows?.depth).not.toHaveProperty('headValue')
    expect(error).toBe(ARROW_TEXTS.negative)
  })

  it('session Undo takes a value back, and Cancel saves nothing', () => {
    const { click, run } = setup()
    const steps = [click(TAIL), click(HEAD), input({ end: 'tail', value: 1000 })]
    const undone = run([...steps, typed(SKETCH_COMMAND_FIELD, 'undo')])
    expect(undone.state.sketch!.arrows?.depth).toBeDefined()
    expect(undone.state.sketch!.arrows?.depth).not.toHaveProperty('tailValue')
    expect(run([...steps, { type: 'cancel' }]).edits).toHaveLength(0)
  })

  it('Escape closes the fields before it ends the session', () => {
    const { click, run } = setup()
    expect(pdfSketchEscapeEnds(run([click(TAIL), click(HEAD)]).state.sketch!)).toBe(false)
    const closed = run([click(TAIL), click(HEAD), { type: 'escape' }]).state.sketch!
    expect(closed.arrowEdit).toBeUndefined()
    expect(closed.arrows?.depth).toBeDefined()
  })

  it('a click on a drawn arrow shows its fields again', () => {
    const { click, run } = setup()
    const { state } = run([click(TAIL), click(HEAD), { type: 'escape' }, click({ x: 60, y: 60 })])
    expect(state.sketch!.arrowEdit).toMatchObject({ fieldId: 'depth' })
  })

  it('Redraw runs the tool again on that field, keeping its values', () => {
    const { click, run } = setup()
    const { state } = run([
      click(TAIL),
      click(HEAD),
      input({ end: 'tail', value: 1000 }),
      input({ redraw: true }),
      click({ x: 20, y: 30 }),
      click({ x: 90, y: 30 }),
    ])
    expect(state.sketch!.arrows?.depth).toMatchObject({
      tail: { x: 20, y: 30 },
      head: { x: 90, y: 30 },
      tailValue: 1000,
    })
    expect(state.sketch!.arrowEdit?.fieldId).toBe('depth')
  })

  it('Remove in the session writes the plane’s values onto the points at Finish', () => {
    const arrow = {
      specify: 'values' as const,
      tail: { x: 10, y: 10 },
      head: { x: 10, y: 110 },
      tailValue: 1000,
      headValue: 2000,
    }
    const { run } = setup(
      { openArrow: 'depth' },
      { loops: [plain], varyingArrows: { depth: arrow } },
    )
    const { geometry } = run([input({ remove: true }), FINISH])
    expect(geometry?.varyingArrows).toBeUndefined()
    expect(geometry?.loops[0].map((vertex) => vertex.varying?.depth)).toEqual([
      1000, 1000, 2000, 2000,
    ])
  })

  it('opens on a drawn arrow’s fields, with no tool running', () => {
    const arrow = { specify: 'values' as const, tail: TAIL, head: HEAD }
    const { run } = setup({ openArrow: 'depth' }, { varyingArrows: { depth: arrow } })
    const { state } = run([])
    expect(state.sketch!.arrowEdit).toMatchObject({ fieldId: 'depth' })
    expect(state.sketch!.arrowTool).toBeUndefined()
  })

  it('VF38: an area that varies in nothing yet takes an arrow, not a fold; Finish sets Varies', () => {
    const { click, run } = setup({}, { loops: [plain], varyingFieldIds: undefined as never })
    const begun = run([]).state.sketch!
    expect(begun.surface).toMatchObject({ arrowsOnly: true, fieldIds: ['depth'] })
    expect(pdfSketchFoldsLive(begun)).toBe(false)
    const { geometry } = run([
      typed(SKETCH_MODE_FIELD, SKETCH_ARROW_MODE),
      click(TAIL),
      click(HEAD),
      FINISH,
    ])
    expect(geometry?.varyingFieldIds).toEqual(['depth'])
    expect(geometry?.varyingArrows?.depth).toMatchObject({ tail: TAIL, head: HEAD })
  })

  it('VF38: with no field that can vary the session has no arrow', () => {
    const { run } = setup({}, { loops: [plain], varyingFieldIds: undefined as never }, [
      { id: 'other', name: 'Other', kind: 'length', order: 0 },
    ])
    expect(run([]).state.sketch!.surface).toBeUndefined()
  })

  it('the bar shows the fields, with what they read and why they read blank', () => {
    const { click, run } = setup()
    const shown = (events: PdfToolEvent[]) =>
      fieldsOf(run([click(TAIL), click(HEAD), ...events]).row).find(
        (field) => field.kind === 'slope-arrow',
      )
    expect(shown([])).toMatchObject({ label: 'Depth', specify: 'values', tail: null, head: null })
    expect(
      shown([input({ end: 'tail', value: 100 }), input({ end: 'head', value: 0 })]),
    ).toMatchObject({ tail: 100, head: 0, notice: expect.stringContaining('below 0') })
  })

  it('a click on the sheet with a row focused ends the pick and fills nothing', () => {
    const { click, run } = setup()
    const none = run([click(TAIL), click(HEAD), input({ pick: 'tail' }), click({ x: 300, y: 300 })])
    expect(none.state.sketch!.arrowEdit?.pick).toBeUndefined()
    expect(none.state.sketch!.arrows?.depth).not.toHaveProperty('tailValue')
  })

  it('a click over a neighbour is as one on nothing (owner, November 5)', () => {
    const beside = createMeasurementMarkup(
      markupHistory().document,
      {
        kind: 'measure-area',
        pageId: 'page-1',
        geometry: {
          loops: [
            [
              { x: 200, y: 10 },
              { x: 300, y: 10 },
              { x: 300, y: 110 },
              { x: 200, y: 110 },
            ],
          ],
        },
        author: 'Ann',
      },
      () => 'beside',
    ) as PdfMarkup
    const { click, run } = setup(undefined, {}, undefined, FREE, [beside])
    const after = run([click(TAIL), click(HEAD), input({ pick: 'tail' }), click({ x: 250, y: 60 })])
    expect(after.error).toBe('')
    expect(after.state.sketch!.arrowEdit?.pick).toBeUndefined()
    expect(after.state.sketch!.arrows?.depth).not.toHaveProperty('tailValue')
  })

  it('offers no click on a neighbour in its prompts (owner, November 5)', () => {
    for (const words of Object.values(ARROW_PROMPTS)) expect(words).not.toMatch(/object/)
  })
})
