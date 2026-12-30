/**
 * The Combine tool: pick, unpick, drag, the keeper by ⇧-click, step back and redo, Enter and
 * double-click, Escape, a refusal disabling Finish, other pages, refused markups and the
 * preference.
 */
import { describe, expect, it } from 'vitest'
import { pdfCombineKeptLabel, pdfCombineResultMessage } from '../../app/combine-meta'
import type { Point2 } from '../../../geometry/vec2'
import { PdfHistory, runPdfCommand } from '../../commands/history'
import { markupHistory, testMarkup } from '../../commands/test-fixtures'
import { markupRegionLoops, type PdfRegionMarkup } from '../../edit/region-markups'
import { createMeasurementMarkup } from '../../model/factory'
import type { PdfMarkup } from '../../model/markup'
import type { PdfMeasureVertex } from '../../model/measurement'
import { regionFilledArea } from '../../model/region'
import { pageToStack, stackPages } from '../../view/page-layout'
import {
  memoryMarkupStyleDefaults,
  PDF_FINISH_FIELD,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolStep,
} from '../common'
import {
  type CombineToolOptions,
  memoryCombineMemory,
  PDF_COMBINE_PREFERENCE_VERSION,
  restoreCombinePreference,
} from './combine-memory'
import {
  COMBINE_GAP_FIELD,
  COMBINE_NOTHING_MESSAGE,
  COMBINE_OPERATION_FIELD,
  type CombineState,
  combineCursor,
  combinePicked,
  combinePreview,
  combineStatusFields,
  combineStatusRow,
  createPdfCombineTool,
  evaluateCombine,
} from './combine-tool'

const TYPES = markupHistory([]).document

const rectangle = (
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  id: string,
  pageId = 'page-1',
): PdfMarkup =>
  testMarkup(
    'rectangle',
    {
      box: {
        center: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 },
        widthMm: x1 - x0,
        heightMm: y1 - y0,
        rotationDeg: 0,
      },
      cloudy: false,
      arcLengthMm: 5,
    },
    id,
    pageId,
  )

const square = (x0: number, y0: number, x1: number, y1: number): PdfMeasureVertex[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
]

const polygon = (x0: number, y0: number, x1: number, y1: number, id: string): PdfMarkup =>
  testMarkup('polygon', { points: square(x0, y0, x1, y1) }, id)

const area = (x0: number, y0: number, x1: number, y1: number, id: string): PdfMarkup =>
  createMeasurementMarkup(
    TYPES,
    {
      kind: 'measure-area',
      pageId: 'page-1',
      author: 'Ann',
      geometry: { loops: [square(x0, y0, x1, y1)] },
    },
    () => id,
  )

const line = (id: string): PdfMarkup =>
  testMarkup(
    'line',
    { start: { x: 150, y: 150 }, end: { x: 190, y: 150 }, lineEnds: ['none', 'none'] },
    id,
  )

function setup(markups: PdfMarkup[]) {
  const document = structuredClone(markupHistory([]).document)
  document.records.markups = markups
  const history = new PdfHistory(document)
  let n = 0
  const context = (): PdfToolContext => ({
    document: history.document,
    stack: stackPages(history.document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `new-${++n}`,
  })
  const pointer = (p: Point2, modifiers: { shift?: boolean } = {}, pageId = 'page-1') => ({
    stack: pageToStack(context().stack.byId.get(pageId)!, p),
    mmPerPixel: 0.1,
    ...modifiers,
  })
  return { history, context, pointer }
}

function tool(env: ReturnType<typeof setup>, options: Partial<CombineToolOptions> = {}) {
  const memory = memoryCombineMemory(options)
  const combine = createPdfCombineTool({ memory })
  let state = combine.begin(env.context())
  /** Sends an event; a step's mutation is committed as the host does. */
  const send = (event: PdfToolEvent): PdfToolStep<CombineState> => {
    const step = combine.reduce(state, event, env.context())
    state = step.state
    if (step.mutation) runPdfCommand(env.history, step.mutation)
    return step
  }
  const click = (p: Point2, modifiers: { shift?: boolean } = {}, pageId = 'page-1') => {
    send({ type: 'move', pointer: env.pointer(p, modifiers, pageId) })
    return send({ type: 'click', pointer: env.pointer(p, modifiers, pageId) })
  }
  const drag = (points: Point2[]) => {
    send({ type: 'move', pointer: env.pointer(points[0]) })
    send({ type: 'drag-start', pointer: env.pointer(points[0]) })
    for (const p of points.slice(1, -1)) send({ type: 'drag', pointer: env.pointer(p) })
    return send({ type: 'drag-end', pointer: env.pointer(points[points.length - 1]) })
  }
  const picked = () => combinePicked(state.picks, env.history.document)
  return { combine, send, click, drag, memory, picked, state: () => state }
}

const ids = (history: PdfHistory) => history.document.records.markups.map((markup) => markup.id)
const byId = (history: PdfHistory, id: string) =>
  history.document.records.markups.find((markup) => markup.id === id)!
const filled = (markup: PdfMarkup) => regionFilledArea(markupRegionLoops(markup as PdfRegionMarkup))

describe('the Combine tool (CB-3)', () => {
  it('picks a markup by a click inside it, filled or not, and unpicks it by a second click', () => {
    const env = setup([rectangle(10, 10, 50, 50, 'a'), rectangle(40, 10, 80, 50, 'b')])
    const t = tool(env)
    t.click({ x: 20, y: 30 })
    expect(t.picked().ids).toEqual(['a'])
    t.click({ x: 70, y: 30 })
    expect(t.picked().ids).toEqual(['a', 'b'])
    expect(t.combine.busy(t.state())).toBe(true)
    t.click({ x: 20, y: 30 })
    expect(t.picked().ids).toEqual(['b'])
  })

  it('merges two rectangles on Enter as one undo step and stays armed', () => {
    const env = setup([rectangle(10, 10, 50, 50, 'a'), rectangle(40, 10, 80, 50, 'b')])
    const t = tool(env)
    t.click({ x: 20, y: 30 })
    t.click({ x: 70, y: 30 })
    const step = t.send({ type: 'enter' })
    expect(step.mutation).toBeDefined()
    expect(step.done).toBeUndefined()
    expect(ids(env.history)).toEqual(['a'])
    expect(byId(env.history, 'a').kind).toBe('rectangle')
    expect(filled(byId(env.history, 'a'))).toBeCloseTo(70 * 40, 6)
    expect(t.picked().ids).toEqual([])
    expect(t.combine.busy(t.state())).toBe(false)
    env.history.undo()
    expect(ids(env.history)).toEqual(['a', 'b'])
  })

  it('subtracts a polygon from an Area, the Area kept whatever the pick order (CB3)', () => {
    const env = setup([area(10, 10, 90, 90, 'area'), polygon(70, 10, 90, 30, 'notch')])
    const t = tool(env, { operation: 'subtract' })
    t.click({ x: 80, y: 20 })
    t.click({ x: 30, y: 60 })
    expect(evaluateCombine(t.state(), env.history.document).keeper?.id).toBe('area')
    t.send({ type: 'enter' })
    expect(ids(env.history)).toEqual(['area'])
    expect(filled(byId(env.history, 'area'))).toBeCloseTo(80 * 80 - 20 * 20, 6)
  })

  it('adds every combinable markup a drag crosses and never removes one', () => {
    const env = setup([
      rectangle(10, 10, 30, 30, 'a'),
      rectangle(25, 10, 50, 30, 'b'),
      rectangle(45, 10, 70, 30, 'c'),
      line('l'),
    ])
    const t = tool(env)
    t.click({ x: 15, y: 20 })
    t.drag([
      { x: 12, y: 20 },
      { x: 40, y: 20 },
      { x: 65, y: 20 },
    ])
    expect(t.picked().ids).toEqual(['a', 'b', 'c'])
    const empty = t.drag([
      { x: 100, y: 200 },
      { x: 120, y: 220 },
    ])
    expect(empty.error).toBe(COMBINE_NOTHING_MESSAGE)
    expect(t.picked().ids).toEqual(['a', 'b', 'c'])
  })

  it('makes a pick the keeper with ⇧-click, drawn with the stronger outline', () => {
    const env = setup([rectangle(10, 10, 50, 50, 'a'), rectangle(40, 10, 80, 50, 'b')])
    const t = tool(env, { operation: 'subtract' })
    t.click({ x: 20, y: 30 })
    t.click({ x: 70, y: 30 })
    expect(evaluateCombine(t.state(), env.history.document).keeper?.id).toBe('a')
    t.click({ x: 70, y: 30 }, { shift: true })
    expect(t.picked()).toEqual({ ids: ['a', 'b'], keeperId: 'b' })
    const preview = combinePreview(t.state(), env.history.document)!
    const widths = preview.drafts.map((draft) => draft.style.lineWidthMm)
    expect(Math.max(...widths)).toBeGreaterThan(0.5)
    t.send({ type: 'enter' })
    expect(ids(env.history)).toEqual(['b'])
    expect(filled(byId(env.history, 'b'))).toBeCloseTo(30 * 40, 6)
  })

  it('steps back a pick with Backspace and brings it back with Redo inside the run', () => {
    const env = setup([rectangle(10, 10, 50, 50, 'a'), rectangle(40, 10, 80, 50, 'b')])
    const t = tool(env)
    t.click({ x: 20, y: 30 })
    t.click({ x: 70, y: 30 })
    expect(t.combine.steps!(t.state())).toEqual({ back: true, forward: false })
    t.send({ type: 'step-back' })
    expect(t.picked().ids).toEqual(['a'])
    expect(t.combine.steps!(t.state())).toEqual({ back: true, forward: true })
    t.send({ type: 'step-forward' })
    expect(t.picked().ids).toEqual(['a', 'b'])
  })

  it('applies on double-click, a first click that removed a pick taken back', () => {
    const env = setup([rectangle(10, 10, 50, 50, 'a'), rectangle(40, 10, 80, 50, 'b')])
    const t = tool(env)
    t.click({ x: 20, y: 30 })
    t.click({ x: 70, y: 30 })
    t.click({ x: 70, y: 30 })
    t.send({ type: 'click', pointer: env.pointer({ x: 70, y: 30 }), presses: 2 })
    t.send({ type: 'double-click' })
    expect(ids(env.history)).toEqual(['a'])
  })

  it('drops the picks on Escape and stays armed, then leaves', () => {
    const env = setup([rectangle(10, 10, 50, 50, 'a'), rectangle(40, 10, 80, 50, 'b')])
    const t = tool(env)
    t.click({ x: 20, y: 30 })
    t.click({ x: 70, y: 30 })
    expect(t.send({ type: 'escape' }).done).toBeUndefined()
    expect(t.picked().ids).toEqual([])
    expect(ids(env.history)).toEqual(['a', 'b'])
    expect(t.send({ type: 'escape' }).done).toBe(true)
  })

  it('reads Cancel and Done, then Combine and Discard picks (tool-finish-button.md, TF-4)', () => {
    const env = setup([rectangle(10, 10, 50, 50, 'a'), rectangle(40, 10, 80, 50, 'b')])
    const t = tool(env)
    const idle = combineStatusRow(t.state(), env.history.document)
    expect([idle.cancel?.text, idle.cancel?.command]).toEqual(['Cancel', { run: 'end' }])
    expect([idle.accept?.text, idle.accept?.command]).toEqual(['Done', { run: 'end' }])
    t.click({ x: 20, y: 30 })
    t.click({ x: 70, y: 30 })
    const row = combineStatusRow(t.state(), env.history.document)
    expect([row.cancel?.text, row.cancel?.command]).toEqual([
      'Discard picks',
      { run: 'reset-draft' },
    ])
    expect([row.accept?.text, row.accept?.label]).toEqual(['Combine', 'Merge the picked shapes'])
    expect(row.accept?.command.run).toBe('enter')
    expect(row.accept?.disabledReason).toBeUndefined()
    // The drop by its other name: the picks go, nothing combined, the tool stays.
    expect(t.send({ type: 'drop-draft' }).done).toBeFalsy()
    expect(t.picked().ids).toEqual([])
    expect(ids(env.history)).toEqual(['a', 'b'])
    expect(combineStatusRow(t.state(), env.history.document).accept?.text).toBe('Done')
  })

  it('ends on Enter with nothing picked (TF5)', () => {
    const env = setup([rectangle(10, 10, 50, 50, 'a')])
    const step = tool(env).send({ type: 'enter' })
    expect(step.done).toBe(true)
    expect(step.mutation).toBeUndefined()
  })

  it('shows a refusal in the bar and disables Combine; Enter refuses and keeps the picks', () => {
    const env = setup([rectangle(10, 10, 30, 30, 'a'), rectangle(60, 10, 80, 30, 'b')])
    const t = tool(env, { operation: 'intersect' })
    t.click({ x: 20, y: 20 })
    expect(combineStatusRow(t.state(), env.history.document).error).toBeNull()
    t.click({ x: 70, y: 20 })
    const row = combineStatusRow(t.state(), env.history.document)
    expect(row.error).toBe('The selected markups have no area in common.')
    expect(row.accept?.disabledReason).toBe('The selected markups have no area in common.')
    expect(t.combine.finishesOnLeave!(t.state())).toBe(false)
    const step = t.send({ type: 'enter' })
    expect(step.mutation).toBeUndefined()
    expect(step.error).toBe('The selected markups have no area in common.')
    expect(t.picked().ids).toEqual(['a', 'b'])
  })

  it('refuses a markup that cannot be combined or is locked, with the no-entry cursor', () => {
    const locked = { ...rectangle(100, 10, 120, 30, 'locked'), locked: true }
    const env = setup([rectangle(10, 10, 50, 50, 'a'), line('l'), locked])
    const t = tool(env)
    t.send({ type: 'move', pointer: env.pointer({ x: 170, y: 150 }) })
    expect(combineCursor(t.state())).toBe('refused')
    expect(t.click({ x: 170, y: 150 }).error).toMatch(/Combine works on/)
    t.send({ type: 'move', pointer: env.pointer({ x: 110, y: 20 }) })
    expect(combineCursor(t.state())).toBe('refused')
    t.click({ x: 110, y: 20 })
    expect(t.picked().ids).toEqual([])
    t.click({ x: 20, y: 20 })
    t.send({ type: 'move', pointer: env.pointer({ x: 20, y: 20 }) })
    expect(combineCursor(t.state())).toBe('select-remove')
  })

  it('applies the picks first when a pick lands on another page', () => {
    const env = setup([
      rectangle(10, 10, 50, 50, 'a'),
      rectangle(40, 10, 80, 50, 'b'),
      rectangle(10, 10, 40, 40, 'p2', 'page-2'),
    ])
    const t = tool(env)
    t.click({ x: 20, y: 30 })
    t.click({ x: 70, y: 30 })
    const step = t.click({ x: 20, y: 20 }, {}, 'page-2')
    expect(step.mutation).toBeDefined()
    expect(ids(env.history)).toEqual(['a', 'p2'])
    expect(t.picked().ids).toEqual(['p2'])
    expect(t.state().pageId).toBe('page-2')
  })

  it('applies a waiting combine when left, and the bar Finish applies and ends', () => {
    const env = setup([rectangle(10, 10, 50, 50, 'a'), rectangle(40, 10, 80, 50, 'b')])
    const t = tool(env)
    t.click({ x: 20, y: 30 })
    expect(t.combine.finishesOnLeave!(t.state())).toBe(false)
    t.click({ x: 70, y: 30 })
    expect(t.combine.finishesOnLeave!(t.state())).toBe(true)
    const step = t.send({ type: 'typed', input: { field: PDF_FINISH_FIELD, value: true } })
    expect(step.done).toBe(true)
    expect(ids(env.history)).toEqual(['a'])
  })

  it('draws the result over the picks, Subtract’s cutters dashed', () => {
    const env = setup([rectangle(10, 10, 50, 50, 'a'), rectangle(40, 10, 80, 50, 'b')])
    const t = tool(env, { operation: 'subtract' })
    t.click({ x: 20, y: 30 })
    t.click({ x: 70, y: 30 })
    const preview = combinePreview(t.state(), env.history.document)!
    expect(preview.pageId).toBe('page-1')
    expect(preview.fills).toHaveLength(2)
    expect(preview.drafts.some((draft) => draft.style.linePattern === 'dashed')).toBe(true)
    // The keeper, the cutter and the result's outline.
    expect(preview.drafts).toHaveLength(3)
  })

  it('remembers the operation and the gap; the gap shows for Merge only (A6)', () => {
    const env = setup([])
    const t = tool(env)
    expect(
      combineStatusFields(t.state()).map((field) => ('field' in field ? field.field : null)),
    ).toEqual([COMBINE_OPERATION_FIELD, COMBINE_GAP_FIELD])
    t.send({ type: 'typed', input: { field: COMBINE_GAP_FIELD, value: 1.5 } })
    t.send({ type: 'typed', input: { field: COMBINE_OPERATION_FIELD, value: 'intersect' } })
    expect(t.memory.read()).toEqual({ operation: 'intersect', gapPaperMm: 1.5 })
    expect(
      combineStatusFields(t.state()).map((field) => ('field' in field ? field.field : null)),
    ).toEqual([COMBINE_OPERATION_FIELD])
    t.send({ type: 'typed', input: { field: COMBINE_OPERATION_FIELD, value: 'nonsense' } })
    expect(t.state().options.operation).toBe('intersect')
    expect(
      restoreCombinePreference({
        version: PDF_COMBINE_PREFERENCE_VERSION,
        operation: 'subtract',
        gapPaperMm: 2,
      }),
    ).toEqual({ operation: 'subtract', gapPaperMm: 2 })
    expect(restoreCombinePreference({ version: 9, operation: 'subtract' })).toEqual({
      operation: 'merge',
      gapPaperMm: 0,
    })
    expect(restoreCombinePreference({ version: 1, operation: 'unite', gapPaperMm: -1 })).toEqual({
      operation: 'merge',
      gapPaperMm: 0,
    })
  })
})

describe('the Combine result message (CB5)', () => {
  it('says what was kept and removed, and the copies', () => {
    const result = { kept: 'a', created: [], removed: ['b'] }
    expect(pdfCombineResultMessage('merge', result, pdfCombineKeptLabel('rectangle'))).toMatch(
      /rectangle; 1 markup removed/,
    )
    expect(
      pdfCombineResultMessage(
        'merge',
        { kept: 'a', created: [], removed: ['b', 'c'] },
        pdfCombineKeptLabel('measure-area'),
      ),
    ).toMatch(/Area; 2 markups removed/)
    const subtracted = pdfCombineResultMessage(
      'subtract',
      { kept: 'a', created: ['x'], removed: ['b'] },
      'polygon',
    )
    expect(subtracted).toMatch(/polygon; 1 markup removed/)
    expect(subtracted).toMatch(/1 part .*copy/)
  })
})
