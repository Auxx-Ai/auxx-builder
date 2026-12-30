/**
 * Fold lines in Edit sketch and through commands: drawn on the outline, surviving an outline edit
 * or dropped cleanly when their points go, one undo step.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../editor/snap/settings'
import { translation } from '../../../editor/actions/transform'
import type { Point2 } from '../../../geometry/vec2'
import { runPdfCommand } from '../../commands/history'
import { setMarkupGeometriesMutation, transformedMarkup } from '../../commands/markups'
import { markupHistory, testMarkup } from '../../commands/test-fixtures'
import { setFoldMutation } from '../../commands/varying-fields'
import { createMeasurementMarkup } from '../../model/factory'
import type { PdfMarkup } from '../../model/markup'
import type { PdfMeasureAreaGeometry, PdfMeasureVertex } from '../../model/measurement'
import {
  memoryMarkupStyleDefaults,
  type PdfToolContext,
  type PdfToolEvent,
} from '../../tools/common'
import { pdfGestureSnapSettings } from '../../snap/settings'
import { pageToStack, stackPages } from '../../view/page-layout'
import { createPdfEditSketchTool, editSketchSelectionAfter } from './edit-sketch-tool'
import { SKETCH_FOLD_MODE } from './fold-tool'
import { pdfSketchEscapeEnds, SKETCH_COMMAND_FIELD, SKETCH_MODE_FIELD } from './sketch-session'

const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }
const value = (depth: number) => ({ varying: { depth } })
const corner: PdfMeasureVertex[] = [
  { x: 10, y: 10, ...value(1600) },
  { x: 110, y: 10, ...value(800) },
  { x: 110, y: 110, ...value(350) },
  { x: 10, y: 110, ...value(350) },
]

function setup(extra: PdfMarkup[] = [], snap: SnapSettings = FREE) {
  const markup = createMeasurementMarkup(
    markupHistory().document,
    {
      kind: 'measure-area',
      pageId: 'page-1',
      geometry: { loops: [corner], varyingFieldIds: ['depth'] },
      author: 'Ann',
    },
    () => 'a1',
  ) as PdfMarkup
  const history = markupHistory([markup, ...extra])
  const document = history.document
  document.records.fields = [
    { id: 'depth', name: 'Depth', kind: 'length', order: 0 },
  ] as unknown as typeof document.records.fields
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
  const dragStart = (p: Point2): PdfToolEvent => ({ type: 'drag-start', pointer: pointer(p) })
  const dragEnd = (p: Point2): PdfToolEvent => ({ type: 'drag-end', pointer: pointer(p) })
  const tool = createPdfEditSketchTool('a1', { startFold: true, detectMemory: null })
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
    }
  }
  return { history, document, context, pointer, click, dragStart, dragEnd, run }
}

const FINISH: PdfToolEvent = { type: 'enter' }
const command = (value: string): PdfToolEvent => ({
  type: 'typed',
  input: { field: SKETCH_COMMAND_FIELD, value },
})
const mode = (value: string): PdfToolEvent => ({
  type: 'typed',
  input: { field: SKETCH_MODE_FIELD, value },
})

describe('Draw fold in Edit sketch', () => {
  it('draws a fold between two points; Finish saves it with the point values, one edit', () => {
    const { click, run } = setup()
    const { geometry, edits } = run([click(corner[0]), click(corner[2]), FINISH])
    expect(edits).toHaveLength(1)
    expect(geometry!.folds).toEqual([{ a: { x: 10, y: 10 }, b: { x: 110, y: 110 } }])
    expect(geometry!.varyingFieldIds).toEqual(['depth'])
    expect(geometry!.loops[0].map((v) => v.varying)).toEqual(corner.map((v) => v.varying))
  })

  it('a pick on an edge adds a point with the surface’s value there', () => {
    const { click, run } = setup()
    const { geometry } = run([click({ x: 60, y: 10 }), click(corner[3]), FINISH])
    expect(geometry!.loops[0]).toHaveLength(5)
    const added = geometry!.loops[0].find((v) => v.x === 60 && v.y === 10)!
    expect(added.varying).toEqual({ depth: 1200 })
    expect(geometry!.folds).toEqual([{ a: { x: 60, y: 10 }, b: { x: 10, y: 110 } }])
  })

  it('snaps to a printed line where it meets the outline', () => {
    // A line of the drawing ends on the outline's edge at 60: a press near it lands there.
    const hip = testMarkup('polyline', {
      points: [
        { x: 60, y: 10 },
        { x: 60, y: 50 },
      ],
    })
    const { click, run } = setup([hip], DEFAULT_SNAP_SETTINGS)
    const { geometry } = run([click({ x: 60.3, y: 10.2 }), click(corner[3]), FINISH])
    expect(geometry!.folds![0].a).toEqual({ x: 60, y: 10 })
  })

  it('refuses a press off the outline, an outside line and a crossing, and keeps the session', () => {
    const { click, run } = setup()
    expect(run([click({ x: 60, y: 60 })]).error).toMatch(/point or a straight edge/)
    expect(run([click(corner[0]), click(corner[1])]).error).toMatch(/inside/)
    const crossing = run([click(corner[0]), click(corner[2]), click(corner[1]), click(corner[3])])
    expect(crossing.error).toMatch(/cross/)
    expect(crossing.state.sketch).not.toBeNull()
  })

  it('session Undo takes a fold back, and Redo returns it', () => {
    const { click, run } = setup()
    const done = [click(corner[0]), click(corner[2])]
    expect(run([...done, command('undo')]).state.sketch!.folds).toEqual([])
    expect(run([...done, command('undo'), command('redo')]).state.sketch!.folds).toHaveLength(1)
  })

  it('Escape steps back: the first pick, then the tool, then the session', () => {
    const { click, run } = setup()
    const picked = run([click(corner[0]), { type: 'escape' }])
    expect(picked.state.sketch!.foldTool?.from).toBeNull()
    expect(pdfSketchEscapeEnds(picked.state.sketch!)).toBe(false)
    const left = run([{ type: 'escape' }])
    expect(left.state.sketch!.foldTool).toBeUndefined()
    expect(pdfSketchEscapeEnds(left.state.sketch!)).toBe(true)
  })

  it('draws folds in the preview, dashed', () => {
    const { click, run } = setup()
    const { preview } = run([click(corner[0]), click(corner[2])])
    const dashed = preview!.drafts.filter(
      (draft) => draft.kind === 'polyline' && draft.style.linePattern === 'dashed',
    )
    expect(dashed).toHaveLength(1)
  })

  it('Escape past the tool saves a drawn fold as Finish does, and the area is selected after (SOF14)', () => {
    const { click, run } = setup()
    const ESCAPE: PdfToolEvent = { type: 'escape' }
    const drawn = [click(corner[0]), click(corner[2])]
    const saved = run([...drawn, ESCAPE, ESCAPE])
    expect(saved.edits).toEqual(run([...drawn, FINISH]).edits)
    expect(saved.edits).toHaveLength(1)
    // SI4: every Finish and Cancel returns to the area; no drawn-on-surface flag decides it now.
    const id = saved.state.sketch?.markupId
    expect(id).toBeTruthy()
    expect(editSketchSelectionAfter(saved.state, ESCAPE)).toEqual([id])
  })

  it('Finish with nothing changed saves nothing, values and folds as they were', () => {
    const { run } = setup()
    expect(run([FINISH]).edits).toEqual([])
  })
})

describe('Draw fold with a hand and with Ortho', () => {
  const A = { x: 10, y: 10 }
  const C = { x: 110, y: 110 }

  it('a press to a release draws the fold; a sloppy click picks one end', () => {
    const { dragStart, dragEnd, run } = setup()
    const drawn = run([dragStart(A), dragEnd(C)])
    expect(drawn.error).toBe('')
    expect(drawn.state.sketch!.folds).toHaveLength(1)
    const picked = run([dragStart(A), dragEnd({ x: 10.4, y: 10 })])
    expect(picked.error).toBe('')
    expect(picked.state.sketch!.foldTool?.from?.point).toEqual(A)
    expect(picked.state.sketch!.foldTool?.drag).toBeUndefined()
  })

  it('Ortho does not hold a fold, which ends on the outline at any angle', () => {
    const shifted = pdfGestureSnapSettings(
      {
        ...DEFAULT_SNAP_SETTINGS,
        angle: { mode: 'increment', incrementDeg: 45, base: 'absolute', strength: 'attract' },
      },
      { shift: true },
    )
    expect(shifted.angle?.strength).toBe('hard')
    const { click, run } = setup([], shifted)
    const { state, error } = run([click(A), click(C)])
    expect(error).toBe('')
    expect(state.sketch!.folds).toHaveLength(1)
  })
})

describe('folds and Edit sketch’s outline edits', () => {
  const dragVertex = (
    pointer: ReturnType<typeof setup>['pointer'],
    from: Point2,
    to: Point2,
  ): PdfToolEvent[] => [
    { type: 'drag-start', pointer: pointer(from) },
    { type: 'drag', pointer: pointer(to) },
    { type: 'drag-end', pointer: pointer(to) },
  ]

  it('follow a dragged point, which keeps its value', () => {
    const { click, pointer, run } = setup()
    const to = { x: 120, y: 120 }
    const { geometry } = run([
      click(corner[0]),
      click(corner[2]),
      mode('modify'),
      ...dragVertex(pointer, corner[2], to),
      FINISH,
    ])
    expect(geometry!.folds).toEqual([{ a: { x: 10, y: 10 }, b: to }])
    expect(geometry!.loops[0][2]).toMatchObject({ ...to, varying: { depth: 350 } })
  })

  it('are dropped cleanly when their point is deleted', () => {
    const { click, pointer, run } = setup()
    const { geometry } = run([
      click(corner[0]),
      click(corner[2]),
      mode('modify'),
      { type: 'click', pointer: pointer(corner[2]) },
      command('delete'),
      FINISH,
    ])
    expect(geometry!.loops[0]).toHaveLength(3)
    expect(geometry!.folds).toBeUndefined()
    expect(geometry!.varyingFieldIds).toEqual(['depth'])
  })

  it('the Draw field starts the tool on a varying area, and another mode leaves it', () => {
    const { run } = setup()
    expect(run([mode('modify'), mode(SKETCH_FOLD_MODE)]).state.sketch!.foldTool).toBeDefined()
    expect(run([mode('chain')]).state.sketch!.foldTool).toBeUndefined()
  })
})

describe('the fold commands', () => {
  const fold = { a: { x: 10, y: 10 }, b: { x: 110, y: 110 } }
  it('sets and removes a fold, each one undo step', () => {
    const { history } = setup()
    expect(runPdfCommand(history, setFoldMutation({ markupId: 'a1', folds: [fold] })).status).toBe(
      'committed',
    )
    const area = () => history.document.records.markups[0].geometry as PdfMeasureAreaGeometry
    expect(area().folds).toEqual([fold])
    runPdfCommand(history, setFoldMutation({ markupId: 'a1', folds: [] }))
    expect(area().folds).toBeUndefined()
    history.undo()
    expect(area().folds).toEqual([fold])
    history.undo()
    expect(area().folds).toBeUndefined()
  })

  it('refuses a fold not between two points of the outline', () => {
    const { history } = setup()
    const result = runPdfCommand(
      history,
      setFoldMutation({ markupId: 'a1', folds: [{ a: fold.a, b: { x: 60, y: 60 } }] }),
    )
    expect(result.status).toBe('rejected')
  })

  it('a grip or node edit that keeps the folds moves or drops them', () => {
    const { history } = setup()
    runPdfCommand(history, setFoldMutation({ markupId: 'a1', folds: [fold] }))
    const area = () => history.document.records.markups[0].geometry as PdfMeasureAreaGeometry
    const moved = area().loops[0].map((v, i) => (i === 2 ? { ...v, x: 120, y: 120 } : v))
    runPdfCommand(
      history,
      setMarkupGeometriesMutation([{ id: 'a1', geometry: { ...area(), loops: [moved] } }]),
    )
    expect(area().folds).toEqual([{ a: fold.a, b: { x: 120, y: 120 } }])
    const fewer = area().loops[0].filter((_, i) => i !== 2)
    runPdfCommand(
      history,
      setMarkupGeometriesMutation([{ id: 'a1', geometry: { ...area(), loops: [fewer] } }]),
    )
    expect(area().folds).toBeUndefined()
  })

  it('Move takes the folds along', () => {
    const { history } = setup()
    runPdfCommand(history, setFoldMutation({ markupId: 'a1', folds: [fold] }))
    const moved = transformedMarkup(
      history.document.records.markups[0],
      translation({ x: 5, y: 7 }),
    )
    expect((moved.geometry as PdfMeasureAreaGeometry).folds).toEqual([
      { a: { x: 15, y: 17 }, b: { x: 115, y: 117 } },
    ])
  })
})
