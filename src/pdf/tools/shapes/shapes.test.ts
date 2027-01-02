import { plainNoteGeometry } from '../../model/note'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { markupHistory, testLine } from '../../commands/test-fixtures'
import { GUEST_MARKUP_AUTHOR, type PdfMarkup } from '../../model/markup'
import type { PdfDocument } from '../../model/document'
import { pageToStack, stackPages } from '../../view/page-layout'
import {
  applyStyleField,
  commitMarkupDrafts,
  fixedMarkupAuthor,
  END_SIZE_AUTO,
  LINE_END_FIELD,
  LINE_END_SIZE_FIELD,
  LINE_START_FIELD,
  LINE_START_SIZE_FIELD,
  memoryMarkupStyleDefaults,
  OFF_PAGES_MESSAGE,
  pageUnderPoint,
  PDF_ARC_TOGGLE_FIELD,
  type PdfToolContext,
  FILL_OPACITY_FIELD,
  LINE_OPACITY_FIELD,
  styleStatusFields,
  type PdfToolEvent,
  type PdfToolStep,
  TEXT_REQUIRED_MESSAGE,
} from '../common'
import { markupTargetSink as markupSnapTargets } from '../../snap/markup-targets'
import {
  beginChainShape,
  CHAIN_FIELD,
  CLOUD_MINIMUM_MESSAGE,
  type ChainShapeState,
  reduceChainShape,
  SHAPE_DRAW_FIELD,
} from './chain-shapes'
import { SKETCH_MODE_FIELD } from '../../measure/sketch/sketch-session'
import type { PolygonSketchState } from './polygon-sketch'
import { PDF_SHAPE_TOOLS, type PdfShapeKind, type PdfShapeToolState, shapeStatusRow } from './index'
import {
  beginFreehand,
  FREEHAND_SMOOTHING_FIELD,
  type FreehandState,
  freehandPreview,
  freehandShiftStepDeg,
  reduceFreehand,
  straightSegmentEnd,
} from './freehand'
import { smoothInk } from '../../markups/geometry/ink'
import {
  memoryFreehandMemory,
  PDF_FREEHAND_PREFERENCE_VERSION,
  restoreFreehandPreference,
} from './freehand-memory'
import { PDF_FREEHAND } from '../../../config/pdf-policy'

/** No angle increment and no snapping: points land where the cursor is. */
const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }

function setup(document: PdfDocument = markupHistory().document) {
  let n = 0
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `v${++n}`,
  }
  /** A pointer at page mm `p` of page `pageId`. */
  const at = (p: Point2, pageId = 'page-1', mmPerPixel = 0.1) => ({
    stack: pageToStack(context.stack.byId.get(pageId)!, p),
    mmPerPixel,
    snap: FREE,
  })
  return { context, at }
}

/** Runs events through a shape tool and collects every commit. */
function run(kind: PdfShapeKind, events: PdfToolEvent[], context: PdfToolContext) {
  const tool = PDF_SHAPE_TOOLS[kind]
  let state: PdfShapeToolState = tool.begin(context)
  const steps: PdfToolStep<PdfShapeToolState>[] = []
  for (const event of events) {
    const step = tool.reduce(state, event, context)
    steps.push(step)
    state = step.state
  }
  return { state, steps, commits: steps.flatMap((s) => s.commit ?? []), tool }
}

/** Runs events through the chain shapes' reducer itself (its polygon serves Scale region and others). */
function runChain(kind: 'polygon', events: PdfToolEvent[], context: PdfToolContext) {
  let state: ChainShapeState = beginChainShape(kind, context)
  const steps: PdfToolStep<ChainShapeState>[] = []
  for (const event of events) {
    const step = reduceChainShape(state, event, context)
    steps.push(step)
    state = step.state
  }
  return { state, steps, commits: steps.flatMap((s) => s.commit ?? []) }
}

const near = (a: Point2, b: Point2) => {
  expect(a.x).toBeCloseTo(b.x, 6)
  expect(a.y).toBeCloseTo(b.y, 6)
}

describe('tool contract (common)', () => {
  it('finds the page under a point', () => {
    const { context, at } = setup()
    expect(pageUnderPoint(context.stack, at({ x: 5, y: 5 }).stack)?.pageId).toBe('page-1')
    expect(pageUnderPoint(context.stack, at({ x: 5, y: 5 }, 'page-2').stack)?.pageId).toBe('page-2')
    expect(pageUnderPoint(context.stack, { x: 10_000, y: 0 })).toBeNull()
  })

  it('offers snap targets of visible markups on the page only', () => {
    const history = markupHistory([testLine('a')])
    const targets = markupSnapTargets(history.document, 'page-1')
    expect(targets.points.map((p) => p.point)).toEqual([
      { x: 10, y: 10 },
      { x: 50, y: 10 },
    ])
    expect(targets.segments).toHaveLength(1)
    expect(markupSnapTargets(history.document, 'page-2').points).toHaveLength(0)
    expect(markupSnapTargets(history.document, 'page-1', new Set(['markups'])).points).toHaveLength(
      0,
    )
  })

  it('reads and refuses bar style fields', () => {
    const { context } = setup()
    const style = context.styles.read('rectangle')
    expect(applyStyleField(style, 'style.fillColor', '#0000FF')?.fillColor).toBe('#0000ff')
    expect(applyStyleField(style, 'style.fillColor', 'none')?.fillColor).toBeNull()
    expect(applyStyleField(style, 'style.lineWidthPt', '2')?.lineWidthMm).toBeCloseTo(0.7056, 4)
    expect(applyStyleField(style, 'style.opacityPct', '50')).toMatchObject({
      opacity: 0.5,
      fillOpacity: 0.5,
    })
    expect(applyStyleField(style, 'style.strokeColor', 'red')).toBeNull()
    expect(applyStyleField(style, 'length', 5)).toBeNull()
  })

  it('writes each color’s own opacity from its part, never under the 1 % of a tool', () => {
    const { context } = setup()
    const style = { ...context.styles.read('rectangle'), opacity: 1, fillOpacity: 1 }
    expect(applyStyleField(style, FILL_OPACITY_FIELD, 40)).toEqual({ ...style, fillOpacity: 0.4 })
    expect(applyStyleField(style, LINE_OPACITY_FIELD, 40)).toEqual({ ...style, opacity: 0.4 })
    expect(applyStyleField(style, FILL_OPACITY_FIELD, 0)).toBeNull()
    expect(applyStyleField(style, LINE_OPACITY_FIELD, 101)).toBeNull()
    const [line, fill, pattern] = styleStatusFields(
      { ...style, fillOpacity: 0.3 },
      { fill: true, fillPattern: true },
    )
    const part = { mixed: false, min: 1 }
    expect(line).toMatchObject({ opacity: { ...part, field: LINE_OPACITY_FIELD, value: 100 } })
    expect(fill).toMatchObject({ opacity: { ...part, field: FILL_OPACITY_FIELD, value: 30 } })
    expect(pattern).toMatchObject({ opacity: { ...part, field: FILL_OPACITY_FIELD, value: 30 } })
    // No color, no slider of it.
    const image = styleStatusFields(style, { stroke: true, lines: false })
    expect(image[0]).toMatchObject({ kind: 'line-style', opacity: { value: 100 } })
    const frame = styleStatusFields(style, { stroke: false })
    expect(frame[0]).toMatchObject({ kind: 'line-style', color: null, opacity: null })
  })

  it('takes a bar slider through `typed`: the draft and the memory carry it, the line stays', async () => {
    const { context, at } = setup()
    const before = context.styles.read('rectangle')
    const { commits } = run(
      'rectangle',
      [
        { type: 'typed', input: { field: FILL_OPACITY_FIELD, value: 25 } },
        { type: 'click', pointer: at({ x: 10, y: 10 }) },
        { type: 'click', pointer: at({ x: 40, y: 40 }) },
      ],
      context,
    )
    expect(commits[0].style).toEqual({ ...before, fillOpacity: 0.25 })
    await commitMarkupDrafts(
      { history: () => markupHistory(), author: fixedMarkupAuthor('Ann'), styles: context.styles },
      commits,
    )
    expect(context.styles.read('rectangle')).toMatchObject({
      opacity: before.opacity,
      fillOpacity: 0.25,
    })
  })

  it('shows Mixed in the bar’s Opacity where line and fill differ, on kinds with a fill', () => {
    const { context } = setup()
    const style = { ...context.styles.read('rectangle'), opacity: 1, fillOpacity: 0.4 }
    const opacityOf = (fields: ReturnType<typeof styleStatusFields>) =>
      fields.find((field) => 'field' in field && field.field === 'style.opacityPct')
    expect(opacityOf(styleStatusFields(style, { fill: true }))).toMatchObject({ mixed: true })
    expect(opacityOf(styleStatusFields(style))).not.toHaveProperty('mixed')
    expect(
      opacityOf(styleStatusFields({ ...style, fillOpacity: 1 }, { fill: true })),
    ).not.toHaveProperty('mixed')
  })

  it('puts line width, pattern and color in one Line field of the bar', () => {
    const { context } = setup()
    const style = context.styles.read('rectangle')
    const [line, fill, opacity] = styleStatusFields(style, { fill: true })
    expect(line).toMatchObject({
      kind: 'line-style',
      widthPt: { value: expect.any(Number), mixed: false },
      pattern: { value: style.linePattern, mixed: false },
      color: { value: style.strokeColor, mixed: false },
      colorLabel: 'Line color',
      allowNone: true,
    })
    expect([fill, opacity].map((field) => 'field' in field && field.field)).toEqual([
      'style.fillColor',
      'style.opacityPct',
    ])
    // The Fill opens the shared color popover: any color, not a list of basic ones.
    expect(fill).toMatchObject({
      kind: 'fill',
      label: 'Fill',
      value: { value: style.fillColor, mixed: false },
    })
    expect(opacity).toMatchObject({ kind: 'slider', value: 100, min: 1, max: 100, unit: '%' })
    const pen = styleStatusFields(context.styles.read('pen'), { pattern: false })
    expect(pen[0]).toMatchObject({ kind: 'line-style', pattern: null, colorLabel: 'Color' })
    const note = styleStatusFields(context.styles.read('note'), { lines: false })
    expect(note[0]).toMatchObject({ widthPt: null, pattern: null })
    const image = styleStatusFields(context.styles.read('image'), { lines: false, stroke: false })
    expect(image.map((field) => field.kind)).toEqual(['slider'])
  })

  it('commits drafts as one step with the author and remembers the style', async () => {
    const history = markupHistory()
    const styles = memoryMarkupStyleDefaults()
    const style = { ...styles.read('line'), strokeColor: '#0000ff' }
    const result = await commitMarkupDrafts(
      {
        history: () => history,
        author: fixedMarkupAuthor('Ann'),
        styles,
        now: () => '2026-10-11T10:00:00.000Z',
        newId: () => 'm1',
      },
      [
        {
          kind: 'line',
          pageId: 'page-1',
          style,
          geometry: { start: { x: 1, y: 1 }, end: { x: 9, y: 1 }, lineEnds: ['none', 'none'] },
        },
      ],
    )
    expect(result.status).toBe('committed')
    const markup = history.document.records.markups[0]
    expect(markup).toMatchObject({ id: 'm1', author: 'Ann', subject: 'Line', statusId: 'none' })
    expect(history.canUndo).toBe(true)
    expect(styles.read('line').strokeColor).toBe('#0000ff')
  })

  it('takes Guest when the author prompt is cancelled and refuses blank text', async () => {
    const history = markupHistory()
    const env = {
      history: () => history,
      author: { request: async () => null },
      styles: memoryMarkupStyleDefaults(),
    }
    const line = {
      kind: 'line' as const,
      pageId: 'page-1',
      style: env.styles.read('line'),
      geometry: {
        start: { x: 1, y: 1 },
        end: { x: 9, y: 1 },
        lineEnds: ['none', 'none'] as ['none', 'none'],
      },
    }
    await commitMarkupDrafts(env, [line])
    expect(history.document.records.markups[0].author).toBe(GUEST_MARKUP_AUTHOR)
    const blank = await commitMarkupDrafts(env, [
      {
        kind: 'note',
        pageId: 'page-1',
        style: env.styles.read('note'),
        geometry: plainNoteGeometry({ x: 5, y: 5 }, '  '),
      },
    ])
    expect(blank).toEqual({ status: 'refused', message: TEXT_REQUIRED_MESSAGE })
    expect(history.document.records.markups).toHaveLength(1)
  })
})

describe('line and arrow', () => {
  it('commits on the second point and stays armed', () => {
    const { context, at } = setup()
    const { commits, state, tool } = run(
      'arrow',
      [
        { type: 'click', pointer: at({ x: 10, y: 20 }) },
        { type: 'move', pointer: at({ x: 60, y: 20 }) },
        { type: 'click', pointer: at({ x: 60, y: 20 }) },
      ],
      context,
    )
    expect(commits).toHaveLength(1)
    const draft = commits[0]
    expect(draft.kind).toBe('arrow')
    if (draft.kind !== 'arrow') return
    near(draft.geometry.start, { x: 10, y: 20 })
    near(draft.geometry.end, { x: 60, y: 20 })
    expect(draft.geometry.lineEnds).toEqual(['none', 'open'])
    expect(tool.busy(state)).toBe(false)
  })

  it('keeps later points on the page of the first point, past its edge too', () => {
    const { context, at } = setup()
    const { commits } = run(
      'line',
      [
        { type: 'click', pointer: at({ x: 10, y: 10 }) },
        // On page 2 now: the point stays in page 1's mm, below its bottom edge.
        { type: 'click', pointer: at({ x: 50, y: 50 }, 'page-2') },
      ],
      context,
    )
    expect(commits[0].pageId).toBe('page-1')
    if (commits[0].kind !== 'line') return
    const end = commits[0].geometry.end
    expect(end.y).toBeLessThan(0)
  })

  it('refuses a first point off every page', () => {
    const { context } = setup()
    const { steps, commits } = run(
      'line',
      [{ type: 'click', pointer: { stack: { x: 10_000, y: 0 }, mmPerPixel: 0.1 } }],
      context,
    )
    expect(steps[0].error).toBe(OFF_PAGES_MESSAGE)
    expect(commits).toHaveLength(0)
  })

  it('places a typed length along the cursor direction', () => {
    const { context, at } = setup()
    const { commits } = run(
      'line',
      [
        { type: 'click', pointer: at({ x: 10, y: 10 }) },
        { type: 'move', pointer: at({ x: 30, y: 10 }) },
        { type: 'typed', input: { field: 'length', value: 50, commit: true } },
      ],
      context,
    )
    if (commits[0]?.kind !== 'line') throw new Error('no line')
    near(commits[0].geometry.end, { x: 60, y: 10 })
  })
})

describe('line ends in the tool (pdf-tool-bar-parity.md, BP4)', () => {
  const POINTS = [
    { x: 10, y: 10 },
    { x: 50, y: 10 },
    { x: 90, y: 10 },
  ]
  const end = (value: string | number, field = LINE_END_FIELD): PdfToolEvent => ({
    type: 'typed',
    input: { field, value },
  })
  const fieldsOf = (state: PdfShapeToolState) => shapeStatusRow(state).row?.fields ?? []
  const choice = (state: PdfShapeToolState, field: string) =>
    fieldsOf(state).find((each) => each.kind === 'line-end' && each.field === field)

  it('offers Start and End after the style, on line and arrow only', () => {
    const { context } = setup()
    const names = (kind: PdfShapeKind) =>
      fieldsOf(run(kind, [], context).state).map((each) => ('field' in each ? each.field : ''))
    expect(names('arrow').slice(-3)).toEqual(['style.opacityPct', LINE_START_FIELD, LINE_END_FIELD])
    expect(choice(run('arrow', [], context).state, LINE_END_FIELD)).toMatchObject({
      label: 'End',
      sizeField: LINE_END_SIZE_FIELD,
      value: 'open',
      size: { value: null, mixed: false },
    })
    expect(choice(run('line', [], context).state, LINE_START_FIELD)).toMatchObject({
      label: 'Start',
      value: 'none',
    })
    for (const kind of ['polyline', 'cloud', 'rectangle', 'pen'] as const)
      expect(names(kind)).not.toContain(LINE_END_FIELD)
  })

  it('takes the ends from the bar into the draft; an invalid value changes nothing', () => {
    const { context, at } = setup()
    const { state, commits } = run(
      'arrow',
      [
        end('closed'),
        end('diamond', LINE_START_FIELD),
        end('spiral'),
        { type: 'click', pointer: at(POINTS[0]) },
        { type: 'click', pointer: at(POINTS[1]) },
      ],
      context,
    )
    expect(commits[0].kind === 'arrow' && commits[0].geometry.lineEnds).toEqual([
      'diamond',
      'closed',
    ])
    expect(choice(state, LINE_END_FIELD)).toMatchObject({ value: 'closed' })
  })

  it('shows the ends on the rubber band', () => {
    const { context, at } = setup()
    const { state, tool } = run(
      'line',
      [
        end('square'),
        { type: 'click', pointer: at(POINTS[0]) },
        { type: 'move', pointer: at(POINTS[1]) },
      ],
      context,
    )
    const [drawn] = tool.preview!(state, context)!.drafts
    expect(drawn.kind === 'line' && drawn.geometry.lineEnds).toEqual(['none', 'square'])
  })

  it('keeps the ends across a chain and for the next line after a restart', () => {
    const { context, at } = setup()
    const chained = run(
      'line',
      [
        end('circle'),
        { type: 'typed', input: { field: CHAIN_FIELD, value: true } },
        ...POINTS.map((point) => ({ type: 'click' as const, pointer: at(point) })),
      ],
      context,
    )
    expect(chained.commits).toHaveLength(2)
    for (const draft of chained.commits)
      expect(draft.kind === 'line' && draft.geometry.lineEnds).toEqual(['none', 'circle'])
    const again = run(
      'arrow',
      [
        end('slash'),
        { type: 'click', pointer: at(POINTS[0]) },
        { type: 'click', pointer: at(POINTS[1]) },
        { type: 'click', pointer: at(POINTS[1]) },
        { type: 'click', pointer: at(POINTS[2]) },
      ],
      context,
    )
    for (const draft of again.commits)
      expect(draft.kind === 'arrow' && draft.geometry.lineEnds).toEqual(['none', 'slash'])
  })

  it('remembers the ends per kind at the commit, under the rule of the style (BP10)', async () => {
    const { context, at } = setup()
    const history = markupHistory()
    const env = { history: () => history, author: fixedMarkupAuthor('Ann'), styles: context.styles }
    const { commits } = run(
      'arrow',
      [
        end('circle'),
        { type: 'click', pointer: at(POINTS[0]) },
        { type: 'click', pointer: at(POINTS[1]) },
      ],
      context,
    )
    await commitMarkupDrafts(env, commits, { rememberStyles: false })
    expect(choice(run('arrow', [], context).state, LINE_END_FIELD)).toMatchObject({ value: 'open' })
    await commitMarkupDrafts(env, commits)
    expect(choice(run('arrow', [], context).state, LINE_END_FIELD)).toMatchObject({
      value: 'circle',
    })
    expect(choice(run('line', [], context).state, LINE_END_FIELD)).toMatchObject({ value: 'none' })
  })
})

describe('end sizes in the tool (pdf-line-end-size.md, ES3, ES10)', () => {
  const POINTS = [
    { x: 10, y: 10 },
    { x: 50, y: 10 },
  ]
  const typed = (field: string, value: string | number): PdfToolEvent => ({
    type: 'typed',
    input: { field, value },
  })
  const field = (state: PdfShapeToolState, name: string) =>
    (shapeStatusRow(state).row?.fields ?? []).find(
      (each) => each.kind === 'line-end' && each.field === name,
    )

  it('takes each end’s size from the bar into the draft and the rubber band, apart', () => {
    const { context, at } = setup()
    const { state, tool, commits } = run(
      'arrow',
      [
        typed(LINE_END_SIZE_FIELD, 4),
        typed(LINE_START_SIZE_FIELD, 99),
        { type: 'click', pointer: at(POINTS[0]) },
        { type: 'move', pointer: at(POINTS[1]) },
      ],
      context,
    )
    const [drawn] = tool.preview!(state, context)!.drafts
    expect(drawn.kind === 'arrow' && drawn.geometry.endSizesMm).toEqual([null, 4])
    expect(field(state, LINE_END_FIELD)).toMatchObject({ size: { value: 4 } })
    expect(field(state, LINE_START_FIELD)).toMatchObject({ size: { value: null } })
    expect(commits).toHaveLength(0)
  })

  it('clears a size back to Auto, and saves no sizes when both are Auto', () => {
    const { context, at } = setup()
    const { commits } = run(
      'line',
      [
        typed(LINE_START_SIZE_FIELD, 3),
        typed(LINE_START_SIZE_FIELD, END_SIZE_AUTO),
        { type: 'click', pointer: at(POINTS[0]) },
        { type: 'click', pointer: at(POINTS[1]) },
      ],
      context,
    )
    expect(commits[0].geometry).not.toHaveProperty('endSizesMm')
  })
})

describe('chained lines', () => {
  const chainOn: PdfToolEvent = { type: 'typed', input: { field: 'chain', value: true } }
  const chainField = (state: PdfShapeToolState, context: PdfToolContext) =>
    PDF_SHAPE_TOOLS[state.kind]
      .statusRow?.(state, context, null)
      .row?.fields.find((field) => field.kind === 'toggle')

  it('offers Chain on the Line bar only, off at the start', () => {
    const { context } = setup()
    const line = run('line', [], context)
    expect(chainField(line.state, context)).toMatchObject({ label: 'Chain', on: false })
    expect(chainField(run('line', [chainOn], context).state, context)).toMatchObject({ on: true })
    expect(chainField(run('arrow', [], context).state, context)).toBeUndefined()
  })

  it('starts each line at the end of the last one, as separate lines', () => {
    const { context, at } = setup()
    const { commits, state, tool } = run(
      'line',
      [
        chainOn,
        { type: 'click', pointer: at({ x: 10, y: 10 }) },
        { type: 'click', pointer: at({ x: 60, y: 10 }) },
        { type: 'click', pointer: at({ x: 60, y: 40 }) },
      ],
      context,
    )
    expect(commits.map((draft) => draft.kind)).toEqual(['line', 'line'])
    if (commits[1].kind !== 'line') return
    near(commits[1].geometry.start, { x: 60, y: 10 })
    near(commits[1].geometry.end, { x: 60, y: 40 })
    expect(commits[1].pageId).toBe('page-1')
    expect(tool.busy(state)).toBe(true)
  })

  it('ends the chain on Enter and Escape and stays armed', () => {
    const { context, at } = setup()
    for (const end of ['enter', 'escape', 'double-click'] as const) {
      const { commits, state, steps, tool } = run(
        'line',
        [
          chainOn,
          { type: 'click', pointer: at({ x: 10, y: 10 }) },
          { type: 'click', pointer: at({ x: 60, y: 10 }) },
          { type: end },
          { type: 'click', pointer: at({ x: 20, y: 80 }) },
          { type: 'click', pointer: at({ x: 40, y: 80 }) },
        ],
        context,
      )
      expect(steps.some((step) => step.done)).toBe(false)
      expect(commits).toHaveLength(2)
      if (commits[1].kind !== 'line') return
      near(commits[1].geometry.start, { x: 20, y: 80 })
      expect(tool.busy(state)).toBe(true)
    }
  })
})

describe('press-drag-release draws a segment (PSL-5)', () => {
  type Pointer = Extract<PdfToolEvent, { type: 'drag' }>['pointer']
  const drag = (from: Pointer, to: Pointer): PdfToolEvent[] => [
    { type: 'drag-start', pointer: from },
    { type: 'drag', pointer: to },
    { type: 'drag-end', pointer: to },
  ]

  it('places a line and an arrow from the press to the release and ends the run', () => {
    const { context, at } = setup()
    for (const kind of ['line', 'arrow'] as const) {
      const { commits, state, tool } = run(
        kind,
        drag(at({ x: 10, y: 20 }), at({ x: 60, y: 30 })),
        context,
      )
      expect(commits).toHaveLength(1)
      const draft = commits[0]
      if (draft.kind !== 'line' && draft.kind !== 'arrow') throw new Error('no line')
      expect(draft.kind).toBe(kind)
      expect(draft.pageId).toBe('page-1')
      near(draft.geometry.start, { x: 10, y: 20 })
      near(draft.geometry.end, { x: 60, y: 30 })
      expect(tool.busy(state)).toBe(false)
    }
  })

  it('snaps both ends of a dragged line', () => {
    // The markup line runs from (10, 10) to (50, 10).
    const { context, at } = setup(markupHistory([testLine('a')]).document)
    const snap = (p: Point2) => ({ ...at(p), snap: DEFAULT_SNAP_SETTINGS })
    const { commits } = run(
      'line',
      drag(snap({ x: 10.2, y: 30.1 }), snap({ x: 50.2, y: 10.1 })),
      context,
    )
    if (commits[0]?.kind !== 'line') throw new Error('no line')
    near(commits[0].geometry.end, { x: 50, y: 10 })
    const both = run('line', drag(snap({ x: 10.2, y: 10.1 }), snap({ x: 50.2, y: 9.9 })), context)
    if (both.commits[0]?.kind !== 'line') throw new Error('no line')
    near(both.commits[0].geometry.start, { x: 10, y: 10 })
    near(both.commits[0].geometry.end, { x: 50, y: 10 })
  })

  it('continues a polyline from its last point; clicks still work in between', () => {
    const { context, at } = setup()
    const { commits } = run(
      'polyline',
      [
        ...drag(at({ x: 10, y: 10 }), at({ x: 40, y: 10 })),
        // Pressed anywhere, the next segment starts at the last point.
        ...drag(at({ x: 90, y: 90 }), at({ x: 40, y: 40 })),
        { type: 'click', pointer: at({ x: 10, y: 40 }) },
        { type: 'enter' },
      ],
      context,
    )
    if (commits[0]?.kind !== 'polyline') throw new Error('no polyline')
    const points = commits[0].geometry.points
    expect(points).toHaveLength(4)
    near(points[2], { x: 40, y: 40 })
  })

  it('chains dragged lines end to end', () => {
    const { context, at } = setup()
    const { commits } = run(
      'line',
      [
        { type: 'typed', input: { field: 'chain', value: true } },
        ...drag(at({ x: 10, y: 10 }), at({ x: 60, y: 10 })),
        ...drag(at({ x: 60, y: 10 }), at({ x: 60, y: 40 })),
      ],
      context,
    )
    expect(commits).toHaveLength(2)
    if (commits[1].kind !== 'line') return
    near(commits[1].geometry.start, { x: 60, y: 10 })
    near(commits[1].geometry.end, { x: 60, y: 40 })
  })

  it('Escape during a drag drops only that segment', () => {
    const { context, at } = setup()
    const polyline = run(
      'polyline',
      [
        { type: 'click', pointer: at({ x: 10, y: 10 }) },
        { type: 'click', pointer: at({ x: 40, y: 10 }) },
        { type: 'drag-start', pointer: at({ x: 40, y: 10 }) },
        { type: 'drag', pointer: at({ x: 40, y: 40 }) },
        { type: 'escape' },
        { type: 'drag-end', pointer: at({ x: 40, y: 40 }) },
      ],
      context,
    )
    expect(polyline.commits).toHaveLength(0)
    expect(polyline.steps.some((step) => step.done)).toBe(false)
    if (polyline.state.kind !== 'polyline') throw new Error('not a polyline')
    expect(polyline.state.sketch.vertices).toHaveLength(2)
    const line = run(
      'line',
      [
        { type: 'drag-start', pointer: at({ x: 10, y: 10 }) },
        { type: 'escape' },
        { type: 'drag-end', pointer: at({ x: 60, y: 10 }) },
      ],
      context,
    )
    expect(line.commits).toHaveLength(0)
    expect(line.tool.busy(line.state)).toBe(false)
    expect(line.steps.some((step) => step.done)).toBe(false)
  })
})

describe('polyline, polygon and cloud', () => {
  it('finishes a polyline with Enter', () => {
    const { context, at } = setup()
    const { commits } = run(
      'polyline',
      [
        { type: 'click', pointer: at({ x: 10, y: 10 }) },
        { type: 'click', pointer: at({ x: 40, y: 10 }) },
        { type: 'click', pointer: at({ x: 40, y: 40 }) },
        { type: 'enter' },
      ],
      context,
    )
    if (commits[0]?.kind !== 'polyline') throw new Error('no polyline')
    expect(commits[0].geometry.points).toHaveLength(3)
  })

  it('closes a cloud on its first point, with the default arc length', () => {
    const { context, at } = setup()
    const { commits } = run(
      'cloud',
      [
        { type: 'click', pointer: at({ x: 10, y: 10 }) },
        { type: 'click', pointer: at({ x: 60, y: 10 }) },
        { type: 'click', pointer: at({ x: 60, y: 60 }) },
        { type: 'click', pointer: at({ x: 10, y: 10 }) },
      ],
      context,
    )
    if (commits[0]?.kind !== 'cloud') throw new Error('no cloud')
    expect(commits[0].geometry.points).toHaveLength(3)
    expect(commits[0].geometry.arcLengthMm).toBeGreaterThan(0)
  })

  it('draws a cloud around the box of the first drag, one side along a line or after a point', () => {
    const { context, at } = setup()
    const drag = (pointerType: string | undefined, to: { x: number; y: number }) => {
      const pointer = (p: { x: number; y: number }) => ({
        ...at(p),
        ...(pointerType ? { pointerType } : {}),
      })
      return run(
        'cloud',
        [
          { type: 'drag-start', pointer: pointer({ x: 10, y: 10 }) },
          { type: 'drag', pointer: pointer(to) },
          { type: 'drag-end', pointer: pointer(to) },
        ],
        context,
      )
    }
    for (const pointerType of ['touch', undefined]) {
      const boxed = drag(pointerType, { x: 70, y: 50 })
      if (boxed.commits[0]?.kind !== 'cloud') throw new Error('no cloud')
      expect(boxed.commits[0].geometry.points, pointerType).toEqual([
        { x: 10, y: 10 },
        { x: 70, y: 10 },
        { x: 70, y: 50 },
        { x: 10, y: 50 },
      ])
      expect(boxed.tool.busy(boxed.state)).toBe(false)
      // Along a line the drag stays one side of a cloud still open.
      const side = drag(pointerType, { x: 70, y: 10 })
      expect(side.commits).toHaveLength(0)
      expect(side.tool.busy(side.state)).toBe(true)
    }
    // After a placed point a drag adds to that cloud's outline, no box.
    const later = run(
      'cloud',
      [
        { type: 'click', pointer: at({ x: 10, y: 10 }) },
        { type: 'drag-start', pointer: at({ x: 60, y: 10 }) },
        { type: 'drag', pointer: at({ x: 60, y: 60 }) },
        { type: 'drag-end', pointer: at({ x: 60, y: 60 }) },
      ],
      context,
    )
    expect(later.commits).toHaveLength(0)
    expect(later.tool.busy(later.state)).toBe(true)
  })

  it('keeps a cloud of two points open and says why on Enter', () => {
    const { context, at } = setup()
    const { steps, commits, state, tool } = run(
      'cloud',
      [
        { type: 'click', pointer: at({ x: 10, y: 10 }) },
        { type: 'click', pointer: at({ x: 60, y: 10 }) },
        { type: 'enter' },
      ],
      context,
    )
    expect(commits).toHaveLength(0)
    expect(steps.at(-1)?.error).toBe(CLOUD_MINIMUM_MESSAGE)
    expect(tool.busy(state)).toBe(true)
  })

  it('finishes a polygon when the tool is left, and ends on Escape when idle', () => {
    const { context, at } = setup()
    // ⇧ at the close keeps the session waiting (S6); leaving the tool saves the outline.
    const { commits, steps } = run(
      'polygon',
      [
        { type: 'click', pointer: at({ x: 10, y: 10 }) },
        { type: 'click', pointer: at({ x: 60, y: 10 }) },
        { type: 'click', pointer: at({ x: 60, y: 60 }) },
        { type: 'click', pointer: { ...at({ x: 10, y: 10 }), shift: true } },
        { type: 'finish' },
      ],
      context,
    )
    expect(commits).toHaveLength(1)
    expect(commits[0]?.kind).toBe('polygon')
    expect(steps.at(-1)?.done).toBe(true)
    // Escape with nothing drawn ends the tool, its Line armed or not.
    const idle = run('polygon', [{ type: 'escape' }], context)
    expect(idle.steps[0].done).toBe(true)
    const placed = run(
      'polygon',
      [{ type: 'click', pointer: at({ x: 10, y: 10 }) }, { type: 'escape' }],
      context,
    )
    expect(placed.steps[1].done).toBeUndefined()
    // Escape takes the last placed point, as Backspace: no open line.
    const two = run(
      'polygon',
      [
        { type: 'click', pointer: at({ x: 10, y: 10 }) },
        { type: 'click', pointer: at({ x: 60, y: 10 }) },
        { type: 'escape' },
      ],
      context,
    )
    const sketch = (two.state as PolygonSketchState).sketch
    expect(sketch.machine.session?.chains).toEqual([])
    expect(sketch.machine.toolState).toMatchObject({ tool: 'chain', vertices: [{}] })
  })

  it('draws a polygon in a sketch session that saves on close, in its markup style (S7)', () => {
    const { context, at } = setup()
    const corners = [
      { x: 10, y: 10 },
      { x: 60, y: 10 },
      { x: 60, y: 60 },
    ]
    const tool = PDF_SHAPE_TOOLS.polygon
    const begun = tool.begin(context) as PolygonSketchState
    expect(begun.sketch.kind).toBe('polygon')
    expect(begun.sketch.saveOnClose).toBe(true)
    expect(begun.sketch.style).toEqual(context.styles.read('polygon'))
    const clicks = (dx: number): PdfToolEvent[] =>
      [...corners, corners[0]].map((p) => ({ type: 'click', pointer: at({ x: p.x + dx, y: p.y }) }))
    const { commits, steps, state } = run('polygon', [...clicks(0), ...clicks(80)], context)
    expect(commits.map((draft) => draft.geometry)).toEqual([
      { points: corners },
      { points: corners.map((p) => ({ x: p.x + 80, y: p.y })) },
    ])
    expect(commits[0].style).toEqual(context.styles.read('polygon'))
    expect(steps.some((step) => step.done)).toBe(false)
    expect((state as PolygonSketchState).sketch.machine.session?.chains).toEqual([])
    // Enter closes an outline being drawn and saves it too.
    const entered = run('polygon', [...clicks(0).slice(0, 3), { type: 'enter' }], context)
    expect(entered.commits.map((draft) => draft.geometry)).toEqual([{ points: corners }])
    // The bar: the session's fields, then the style.
    const row = tool.statusRow!(begun, context, null)
    const fields = row.row!.fields.map((field) => ('field' in field ? field.field : field.kind))
    expect(fields[0]).toBe(SKETCH_MODE_FIELD)
    expect(fields).toContain('style.line')
    expect(row.title).toBe('Polygon')
  })
})

describe('step back and forward while drawing (pdf-drawing-step-back.md, B3 to B10)', () => {
  const back: PdfToolEvent = { type: 'step-back' }
  const forward: PdfToolEvent = { type: 'step-forward' }
  const corners = [
    { x: 10, y: 10 },
    { x: 60, y: 10 },
    { x: 60, y: 60 },
    { x: 10, y: 60 },
  ]
  const placed = (state: PdfShapeToolState) =>
    'sketch' in state && 'tool' in state.sketch && state.sketch.tool === 'chain'
      ? state.sketch.vertices.map((v) => ({ x: v.x, y: v.y }))
      : []

  it('takes no steps with nothing placed, nor in a box or freehand tool', () => {
    const { context, at } = setup()
    const idle = run(
      'polyline',
      [{ type: 'move', pointer: at(corners[0]) }, back, forward],
      context,
    )
    expect(idle.tool.steps?.(idle.state)).toEqual({ back: false, forward: false })
    expect(idle.state).toBe(idle.steps[0].state)
    for (const kind of ['rectangle', 'pen'] as const) {
      const other = run(kind, [], context)
      expect(other.tool.steps?.(other.state)).toEqual({ back: false, forward: false })
    }
  })

  it('removes the last point of a polyline and puts it back as it was', () => {
    const { context, at } = setup()
    const drawn = run(
      'polyline',
      [
        ...corners.slice(0, 3).map((p) => ({ type: 'click' as const, pointer: at(p) })),
        { type: 'move', pointer: at(corners[3]) },
      ],
      context,
    )
    const { tool } = drawn
    expect(tool.steps?.(drawn.state)).toEqual({ back: true, forward: false })
    expect(shapeStatusRow(drawn.state).prompt).toBe(
      'Click the next point. Enter or double-click finishes. Backspace removes the last point.',
    )
    const one = tool.reduce(drawn.state, back, context)
    expect(one.commit ?? one.done).toBeUndefined()
    expect(placed(one.state)).toEqual(corners.slice(0, 2))
    expect(tool.steps?.(one.state)).toEqual({ back: true, forward: true })
    // The rubber band runs from the new last point to the cursor.
    expect(tool.preview(one.state, context)?.drafts[0].geometry).toEqual({
      points: [corners[0], corners[1], corners[3]],
    })
    const again = tool.reduce(one.state, forward, context).state
    expect(placed(again)).toEqual(corners.slice(0, 3))
    expect(tool.steps?.(again)).toEqual({ back: true, forward: false })
    const finished = tool.reduce(again, { type: 'enter' }, context)
    if (finished.commit?.[0]?.kind !== 'polyline') throw new Error('no polyline')
    expect(finished.commit[0].geometry.points).toEqual(corners.slice(0, 3))
  })

  it('forgets the removed points at the next placed point and at the end of the drawing', () => {
    const { context, at } = setup()
    const three: PdfToolEvent[] = [
      ...corners.slice(0, 3).map((p) => ({ type: 'click' as const, pointer: at(p) })),
      back,
    ]
    const point = run(
      'cloud',
      [...three, { type: 'click', pointer: at(corners[3]) }, forward],
      context,
    )
    expect(placed(point.state)).toEqual([corners[0], corners[1], corners[3]])
    expect(point.tool.steps?.(point.state)).toEqual({ back: true, forward: false })
    const ended = run('polyline', [...three, { type: 'enter' }, forward], context)
    expect(ended.commits).toHaveLength(1)
    expect(ended.tool.steps?.(ended.state)).toEqual({ back: false, forward: false })
  })

  it('empties the drawing at the first point: the page is free and the tool stays armed (B6)', () => {
    const { context, at } = setup()
    const { state, steps, tool } = run(
      'cloud',
      [{ type: 'click', pointer: at(corners[0]) }, back],
      context,
    )
    expect(steps.at(-1)?.done).toBeUndefined()
    expect(tool.busy(state)).toBe(false)
    expect((state as { pageId: string | null }).pageId).toBeNull()
    expect(tool.steps?.(state)).toEqual({ back: false, forward: true })
    const other = tool.reduce(
      state,
      { type: 'click', pointer: at({ x: 20, y: 20 }, 'page-2') },
      context,
    ).state
    expect((other as { pageId: string | null }).pageId).toBe('page-2')
    expect(tool.steps?.(other)).toEqual({ back: true, forward: false })
    const restored = tool.reduce(state, forward, context).state
    expect((restored as { pageId: string | null }).pageId).toBe('page-1')
    expect(placed(restored)).toEqual([corners[0]])
  })

  it('clears a held typed value before any point; a line gives up its start point', () => {
    const { context, at } = setup()
    const typed = run(
      'polyline',
      [
        { type: 'click', pointer: at(corners[0]) },
        { type: 'click', pointer: at(corners[1]) },
        { type: 'move', pointer: at(corners[2]) },
        { type: 'typed', input: { field: 'length', value: 25 } },
        back,
      ],
      context,
    )
    expect(placed(typed.state)).toEqual(corners.slice(0, 2))
    expect(typed.tool.steps?.(typed.state).forward).toBe(false)
    const line = run('line', [{ type: 'click', pointer: at(corners[0]) }], context)
    expect(shapeStatusRow(line.state).prompt).toMatch(/Backspace removes the start point\.$/)
    const freed = line.tool.reduce(line.state, back, context).state
    expect(line.tool.busy(freed)).toBe(false)
    const drawn = line.tool.reduce(
      line.tool.reduce(freed, forward, context).state,
      { type: 'click', pointer: at(corners[1]) },
      context,
    )
    if (drawn.commit?.[0]?.kind !== 'line') throw new Error('no line')
    expect(drawn.commit[0].geometry).toMatchObject({ start: corners[0], end: corners[1] })
  })

  it('ignores the second press of a double-click on the last point; double-click finishes', () => {
    const { context, at } = setup()
    const { steps, commits } = run(
      'polyline',
      [
        { type: 'click', pointer: at(corners[0]) },
        { type: 'click', pointer: at(corners[1]) },
        { type: 'click', pointer: at(corners[1]), detail: 2 },
        { type: 'double-click' },
      ],
      context,
    )
    expect(steps[2].error).toBeUndefined()
    expect(placed(steps[2].state)).toHaveLength(2)
    if (commits[0]?.kind !== 'polyline') throw new Error('no polyline')
    expect(commits).toHaveLength(1)
    expect(commits[0].geometry.points).toEqual(corners.slice(0, 2))
  })

  it('places nothing on the second press of the host’s count, a hair off the first (B9)', () => {
    const { context, at } = setup()
    const near = { x: corners[1].x + 0.002, y: corners[1].y - 0.002 }
    const { steps, commits } = run(
      'polyline',
      [
        { type: 'click', pointer: at(corners[0]) },
        { type: 'click', pointer: at(corners[1]) },
        { type: 'click', pointer: at(near), detail: 2, presses: 2 },
        { type: 'double-click' },
      ],
      context,
    )
    expect(placed(steps[2].state)).toHaveLength(2)
    if (commits[0]?.kind !== 'polyline') throw new Error('no polyline')
    expect(commits[0].geometry.points).toEqual(corners.slice(0, 2))
  })
})

describe('rectangle and ellipse', () => {
  it('draws a box by two clicks and by a drag', () => {
    const { context, at } = setup()
    const clicks = run(
      'rectangle',
      [
        { type: 'click', pointer: at({ x: 10, y: 10 }) },
        { type: 'click', pointer: at({ x: 50, y: 30 }) },
      ],
      context,
    )
    if (clicks.commits[0]?.kind !== 'rectangle') throw new Error('no rectangle')
    expect(clicks.commits[0].geometry.box).toMatchObject({
      center: { x: 30, y: 20 },
      widthMm: 40,
      heightMm: 20,
      rotationDeg: 0,
    })
    const drag = run(
      'ellipse',
      [
        { type: 'drag-start', pointer: at({ x: 10, y: 10 }) },
        { type: 'drag', pointer: at({ x: 30, y: 30 }) },
        { type: 'drag-end', pointer: at({ x: 30, y: 30 }) },
      ],
      context,
    )
    if (drag.commits[0]?.kind !== 'ellipse') throw new Error('no ellipse')
    expect(drag.commits[0].geometry.box.widthMm).toBeCloseTo(20)
  })

  it('keeps the ellipse a circle with Shift held', () => {
    const { context, at } = setup()
    const shift = (p: Point2) => ({ ...at(p), shift: true })
    const clicks = run(
      'ellipse',
      [
        { type: 'click', pointer: at({ x: 50, y: 50 }) },
        { type: 'move', pointer: shift({ x: 80, y: 40 }) },
        { type: 'click', pointer: shift({ x: 80, y: 40 }) },
      ],
      context,
    )
    if (clicks.commits[0]?.kind !== 'ellipse') throw new Error('no ellipse')
    // The longer side, toward the cursor's quadrant.
    expect(clicks.commits[0].geometry.box).toMatchObject({
      center: { x: 65, y: 35 },
      widthMm: 30,
      heightMm: 30,
    })
    const drag = run(
      'ellipse',
      [
        { type: 'drag-start', pointer: shift({ x: 10, y: 10 }) },
        { type: 'drag', pointer: shift({ x: 14, y: 30 }) },
        { type: 'drag-end', pointer: shift({ x: 14, y: 30 }) },
      ],
      context,
    )
    if (drag.commits[0]?.kind !== 'ellipse') throw new Error('no ellipse')
    expect(drag.commits[0].geometry.box).toMatchObject({ widthMm: 20, heightMm: 20 })
    // One typed value is the circle's diameter.
    const typed = run(
      'ellipse',
      [
        { type: 'click', pointer: at({ x: 50, y: 50 }) },
        { type: 'typed', input: { field: 'width', value: '12' } },
        { type: 'click', pointer: shift({ x: 90, y: 55 }) },
      ],
      context,
    )
    if (typed.commits[0]?.kind !== 'ellipse') throw new Error('no ellipse')
    expect(typed.commits[0].geometry.box).toMatchObject({ widthMm: 12, heightMm: 12 })
    // A rectangle is not squared.
    const rectangle = run(
      'rectangle',
      [
        { type: 'click', pointer: at({ x: 50, y: 50 }) },
        { type: 'click', pointer: shift({ x: 80, y: 40 }) },
      ],
      context,
    )
    if (rectangle.commits[0]?.kind !== 'rectangle') throw new Error('no rectangle')
    expect(rectangle.commits[0].geometry.box).toMatchObject({ widthMm: 30, heightMm: 10 })
  })

  it('places the opposite corner past the page edge and keeps the bar style', () => {
    const { context, at } = setup()
    const { commits } = run(
      'rectangle',
      [
        { type: 'typed', input: { field: 'style.fillColor', value: '#00ff00' } },
        { type: 'click', pointer: at({ x: 200, y: 10 }) },
        { type: 'click', pointer: at({ x: 300, y: -40 }) },
      ],
      context,
    )
    if (commits[0]?.kind !== 'rectangle') throw new Error('no rectangle')
    expect(commits[0].geometry.box).toMatchObject({ widthMm: 100, heightMm: 50 })
    expect(commits[0].style.fillColor).toBe('#00ff00')
  })
})

/** The Smoothing slider at 0: strokes as before smoothing. */
const noSmoothing: PdfToolEvent = {
  type: 'typed',
  input: { field: FREEHAND_SMOOTHING_FIELD, value: 0 },
}

describe('pen and highlighter', () => {
  it('collects strokes of one page into one markup, committed by Enter', () => {
    const { context, at } = setup()
    const stroke = (y: number): PdfToolEvent[] => [
      { type: 'drag-start', pointer: at({ x: 10, y }) },
      { type: 'drag', pointer: at({ x: 20, y: y + 5 }) },
      { type: 'drag', pointer: at({ x: 30, y }) },
      { type: 'drag-end', pointer: at({ x: 40, y: y + 5 }) },
    ]
    const { commits } = run(
      'pen',
      [noSmoothing, ...stroke(10), ...stroke(50), { type: 'enter' }],
      context,
    )
    expect(commits).toHaveLength(1)
    if (commits[0].kind !== 'pen') throw new Error('no pen')
    expect(commits[0].geometry.strokes).toHaveLength(2)
    expect(commits[0].geometry.strokes[0]).toHaveLength(4)
  })

  it('skips samples closer than a pixel and simplifies straight runs', () => {
    const { context, at } = setup()
    const { commits } = run(
      'highlighter',
      [
        { type: 'drag-start', pointer: at({ x: 10, y: 10 }) },
        { type: 'drag', pointer: at({ x: 10.01, y: 10 }) },
        { type: 'drag', pointer: at({ x: 20, y: 10 }) },
        { type: 'drag', pointer: at({ x: 30, y: 10 }) },
        { type: 'drag-end', pointer: at({ x: 40, y: 10 }) },
        { type: 'finish' },
      ],
      context,
    )
    if (commits[0]?.kind !== 'highlighter') throw new Error('no highlighter')
    expect(commits[0].geometry.strokes[0]).toHaveLength(2)
    expect(commits[0].style.opacity).toBe(0.5)
  })

  it('commits the run when a stroke starts on another page; strokes may leave the run page', () => {
    const { context, at } = setup()
    const { commits } = run(
      'pen',
      [
        { type: 'drag-start', pointer: at({ x: 10, y: 10 }) },
        { type: 'drag', pointer: at({ x: 20, y: -30 }) },
        { type: 'drag-end', pointer: at({ x: 30, y: -30 }) },
        { type: 'drag-start', pointer: at({ x: 10, y: 10 }, 'page-2') },
        { type: 'drag-end', pointer: at({ x: 20, y: 20 }, 'page-2') },
        { type: 'enter' },
      ],
      context,
    )
    expect(commits.map((c) => c.pageId)).toEqual(['page-1', 'page-2'])
    if (commits[0].kind !== 'pen') throw new Error('no pen')
    expect(Math.min(...commits[0].geometry.strokes[0].map((p) => p.y))).toBe(-30)
  })
})

describe('preview', () => {
  it('shows the rubber band, placed points and a length badge', () => {
    const { context, at } = setup()
    const { state, tool } = run(
      'polyline',
      [
        { type: 'click', pointer: at({ x: 10, y: 10 }) },
        { type: 'move', pointer: at({ x: 40, y: 10 }) },
      ],
      context,
    )
    const preview = tool.preview(state, context)
    expect(preview?.pageId).toBe('page-1')
    const draft = preview?.drafts[0] as PdfMarkup | undefined
    expect(draft?.kind).toBe('polyline')
    expect(preview?.markers.map((m) => m.role)).toEqual(['vertex', 'cursor'])
    expect(preview?.measurements.find((m) => m.field === 'length')?.value).toBeCloseTo(30)
    expect(tool.statusRow?.(state, context, preview ?? null).title).toBe('Polyline')
  })
})

describe('Arc mode on polyline and polygon (pdf-arcs.md, A1 to A4)', () => {
  const toggle: PdfToolEvent = {
    type: 'typed',
    input: { field: PDF_ARC_TOGGLE_FIELD, value: true },
  }
  type Bent = { x: number; y: number; bulge?: number }

  it('closes a polygon with an arc ending on its first point', () => {
    const { context, at } = setup()
    const { commits, steps } = runChain(
      'polygon',
      [
        { type: 'click', pointer: at({ x: 10, y: 10 }) },
        { type: 'click', pointer: at({ x: 50, y: 10 }) },
        { type: 'click', pointer: at({ x: 50, y: 50 }) },
        toggle,
        { type: 'click', pointer: at({ x: 10, y: 10 }) },
        { type: 'click', pointer: at({ x: 40, y: 20 }) },
      ],
      context,
    )
    expect(steps[3].state).toMatchObject({ arc: { start: { x: 50, y: 50 } } })
    if (commits[0]?.kind !== 'polygon') throw new Error('no polygon')
    const points = commits[0].geometry.points as Bent[]
    expect(points).toHaveLength(3)
    // The closing segment is the arc: its bulge on the last point.
    expect(points[2].bulge).toBeDefined()
    expect(points.slice(0, 2).every((p) => !p.bulge)).toBe(true)
  })

  it('goes back to Line after one arc and keeps the bulge in a polyline', () => {
    const { context, at } = setup()
    const { commits, steps } = run(
      'polyline',
      [
        { type: 'click', pointer: at({ x: 10, y: 10 }) },
        toggle,
        { type: 'click', pointer: at({ x: 50, y: 10 }) },
        { type: 'click', pointer: at({ x: 30, y: 0 }) },
        { type: 'click', pointer: at({ x: 50, y: 40 }) },
        { type: 'enter' },
      ],
      context,
    )
    expect((steps[3].state as { arc: unknown }).arc).toBeNull()
    if (commits[0]?.kind !== 'polyline') throw new Error('no polyline')
    const points = commits[0].geometry.points as Bent[]
    expect(points).toHaveLength(3)
    // 10 mm below the chord (10, 10) → (50, 10): right of it, bulge 10 / 20.
    expect(points[0].bulge).toBeCloseTo(0.5, 9)
    expect(points[1].bulge).toBeUndefined()
  })

  it('steps back over an arc: the point and the bulge before it go, then come back', () => {
    const { context, at } = setup()
    const { state, tool } = run(
      'polyline',
      [
        { type: 'click', pointer: at({ x: 10, y: 10 }) },
        toggle,
        { type: 'click', pointer: at({ x: 50, y: 10 }) },
        { type: 'click', pointer: at({ x: 30, y: 0 }) },
      ],
      context,
    )
    const chain = state as { sketch: { vertices: { curve?: unknown }[] } }
    expect(chain.sketch.vertices).toHaveLength(2)
    const back = tool.reduce(state, { type: 'step-back' }, context).state as typeof chain
    expect(back.sketch.vertices).toHaveLength(1)
    expect(back.sketch.vertices[0].curve).toBeUndefined()
    const forward = tool.reduce(back as never, { type: 'step-forward' }, context)
      .state as typeof chain
    expect(forward.sketch.vertices).toHaveLength(2)
    expect(forward.sketch.vertices[0].curve).toMatchObject({ kind: 'arc' })
  })

  it('offers Draw Line and Arc (A) on polylines, not on clouds; A does nothing there', () => {
    const { context, at } = setup()
    const draw = (kind: PdfShapeKind) =>
      shapeStatusRow(PDF_SHAPE_TOOLS[kind].begin(context)).row?.fields.find(
        (field) => 'field' in field && field.field === SHAPE_DRAW_FIELD,
      )
    expect(draw('polyline')).toMatchObject({ value: 'line' })
    // Polygon's Draw is its sketch session's (S7), Line at the start.
    const polygon = PDF_SHAPE_TOOLS.polygon
    expect(
      polygon.statusRow!(polygon.begin(context), context, null).row?.fields.find(
        (field) => 'field' in field && field.field === SKETCH_MODE_FIELD,
      ),
    ).toMatchObject({ value: 'chain' })
    expect(draw('cloud')).toBeUndefined()
    const cloud = run('cloud', [{ type: 'click', pointer: at({ x: 10, y: 10 }) }, toggle], context)
    expect((cloud.state as { arc: unknown }).arc).toBeNull()
  })
})

describe('pen smoothing (pdf-pen-smoothing.md, PS1 to PS10)', () => {
  /** Runs events through the freehand reducer with a memory of its own. */
  function runPen(events: PdfToolEvent[], smoothing: number, context: PdfToolContext) {
    const memory = memoryFreehandMemory({ pen: smoothing })
    let state: FreehandState = beginFreehand('pen', context, memory)
    const steps: PdfToolStep<FreehandState>[] = []
    for (const event of events) {
      const step = reduceFreehand(state, event, context)
      steps.push(step)
      state = step.state
    }
    return { state, steps, memory, commits: steps.flatMap((s) => s.commit ?? []) }
  }

  it('reads the slider from the memory and writes it back when typed; bad values change nothing', () => {
    const { context } = setup()
    const typed = (value: string | number): PdfToolEvent => ({
      type: 'typed',
      input: { field: FREEHAND_SMOOTHING_FIELD, value },
    })
    const { state, memory, steps } = runPen([typed(80), typed(-5), typed('x')], 40, context)
    expect(steps[0].state.smoothing).toBe(80)
    expect(state.smoothing).toBe(80)
    expect(memory.read('pen')).toBe(80)
    expect(memory.read('highlighter')).toBe(PDF_FREEHAND.defaultSmoothing.highlighter)
  })

  it('shows the Smoothing slider in the pen and highlighter bars only', () => {
    const { context } = setup()
    for (const kind of ['pen', 'highlighter', 'line'] as const) {
      const state = PDF_SHAPE_TOOLS[kind].begin(context)
      const slider = shapeStatusRow(state).row?.fields.find(
        (field) => 'field' in field && field.field === FREEHAND_SMOOTHING_FIELD,
      )
      if (kind === 'line') expect(slider).toBeUndefined()
      else
        expect(slider).toMatchObject({
          kind: 'slider',
          min: 0,
          max: 100,
          value: PDF_FREEHAND.defaultSmoothing[kind],
        })
    }
    expect(PDF_SHAPE_TOOLS.pen.wantsTrail).toBe(true)
    expect(PDF_SHAPE_TOOLS.line.wantsTrail).toBeUndefined()
  })

  it('draws nothing for a tremor within the string and ends the stroke at the release point', () => {
    const { context, at } = setup()
    // 100: a 30 px string (PS20), 3 mm at 0.1 mm per px.
    const { steps, commits } = runPen(
      [
        { type: 'drag-start', pointer: at({ x: 10, y: 10 }) },
        { type: 'drag', pointer: at({ x: 10.5, y: 10 }) },
        { type: 'drag', pointer: at({ x: 10.3, y: 10.6 }) },
        { type: 'drag', pointer: at({ x: 20, y: 10 }) },
        { type: 'drag-end', pointer: at({ x: 20, y: 10 }) },
        { type: 'enter' },
      ],
      100,
      context,
    )
    expect(steps[0].state.stringMm).toBeCloseTo(3)
    expect(steps[2].state.current).toHaveLength(1)
    // The ink point trails the cursor by the string.
    expect(steps[3].state.ink!.x).toBeCloseTo(17)
    const preview = freehandPreview(steps[3].state)
    expect(preview?.guides).toHaveLength(1)
    near(preview!.guides[0].end, { x: 20, y: 10 })
    if (commits[0]?.kind !== 'pen') throw new Error('no pen')
    near(commits[0].geometry.strokes[0].at(-1)!, { x: 20, y: 10 })
  })

  it('halves the string for a stylus or finger and has none below stabilizerFrom', () => {
    const { context, at } = setup()
    const start = (pointerType?: string): PdfToolEvent => ({
      type: 'drag-start',
      pointer: { ...at({ x: 10, y: 10 }), ...(pointerType ? { pointerType } : {}) },
    })
    expect(runPen([start('pen')], 100, context).state.stringMm).toBeCloseTo(1.5)
    expect(runPen([start('touch')], 100, context).state.stringMm).toBeCloseTo(1.5)
    expect(runPen([start()], PDF_FREEHAND.stabilizerFrom, context).state.stringMm).toBe(0)
  })

  it("adds a drag's coalesced samples before its own point", () => {
    const { context, at } = setup()
    const { state } = runPen(
      [
        { type: 'drag-start', pointer: at({ x: 10, y: 10 }) },
        {
          type: 'drag',
          pointer: {
            ...at({ x: 40, y: 10 }),
            trail: [at({ x: 20, y: 12 }).stack, at({ x: 30, y: 8 }).stack],
          },
        },
      ],
      0,
      context,
    )
    expect(state.current?.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }))).toEqual([
      { x: 10, y: 10 },
      { x: 20, y: 12 },
      { x: 30, y: 8 },
      { x: 40, y: 10 },
    ])
  })
})

describe('strokes as drawn and Shift straight segments (pdf-pen-smoothing.md, PS13 to PS19)', () => {
  /** The user's angle snap: hard 15° steps (the PDF app's snap angle setting, PS17). */
  const STEP_15: SnapSettings = {
    ...DEFAULT_SNAP_SETTINGS,
    angle: { mode: 'increment', incrementDeg: 15, base: 'absolute', strength: 'hard' },
  }
  function runKind(kind: 'pen' | 'highlighter', events: PdfToolEvent[], context: PdfToolContext) {
    let state: FreehandState = beginFreehand(kind, context, memoryFreehandMemory({ [kind]: 0 }))
    const steps: PdfToolStep<FreehandState>[] = []
    for (const event of events) {
      const step = reduceFreehand(state, event, context)
      steps.push(step)
      state = step.state
    }
    return { state, steps, commits: steps.flatMap((s) => s.commit ?? []) }
  }
  const smoothing = (value: number): PdfToolEvent => ({
    type: 'typed',
    input: { field: FREEHAND_SMOOTHING_FIELD, value },
  })

  it('saves the points as drawn, the smoothing and the zoom of the run', () => {
    const { context, at } = setup()
    const wobble = Array.from({ length: 60 }, (_, i) => ({ x: 10 + i, y: 10 + (i % 2) * 0.3 }))
    const { commits } = runKind(
      'pen',
      [
        // Below the stabilizer's start, so every sample is drawn.
        smoothing(25),
        { type: 'drag-start', pointer: at(wobble[0], 'page-1', 0.25) },
        ...wobble
          .slice(1, -1)
          .map((p): PdfToolEvent => ({ type: 'drag', pointer: at(p, 'page-1', 0.25) })),
        { type: 'drag-end', pointer: at(wobble.at(-1)!, 'page-1', 0.25) },
        { type: 'enter' },
      ],
      context,
    )
    if (commits[0]?.kind !== 'pen') throw new Error('no pen')
    const { strokes, drawn } = commits[0].geometry
    expect(drawn).toMatchObject({ smoothing: 25, mmPerPixel: 0.25, straight: [[]] })
    // The drawn points keep the wobble; the shown stroke is their smoothing.
    expect(drawn!.strokes[0].length).toBeGreaterThan(strokes[0].length)
    expect(strokes[0]).toEqual(smoothInk(drawn!.strokes[0], 25, 0.25))
  })

  it('draws one straight segment at the angle step while Shift is held, then freehand again', () => {
    const { context, at } = setup()
    const shift = (p: Point2) => ({ ...at(p), shift: true, userSnap: STEP_15 })
    const { steps, commits } = runKind(
      'highlighter',
      [
        { type: 'drag-start', pointer: at({ x: 10, y: 10 }) },
        { type: 'drag', pointer: at({ x: 20, y: 12 }) },
        // Shift down: from (20, 12) towards the cursor, the nearest 15° ray.
        { type: 'drag', pointer: shift({ x: 40, y: 15 }) },
        { type: 'drag', pointer: shift({ x: 50, y: 22 }) },
        // Shift up: freehand from the segment's end.
        { type: 'drag', pointer: at({ x: 55, y: 30 }) },
        { type: 'drag-end', pointer: at({ x: 60, y: 31 }) },
        { type: 'enter' },
      ],
      context,
    )
    // One segment, its end following the cursor on the ray.
    expect(steps[2].state.current).toHaveLength(3)
    expect(steps[3].state.current).toHaveLength(3)
    const end = steps[3].state.current![2]
    const angle = (Math.atan2(end.y - 12, end.x - 20) * 180) / Math.PI
    expect(angle).toBeCloseTo(15, 9)
    expect(steps[3].state.straightFrom).toBe(1)
    expect(steps[4].state.straightFrom).toBeNull()
    if (commits[0]?.kind !== 'highlighter') throw new Error('no highlighter')
    const drawn = commits[0].geometry.drawn!
    expect(drawn.straight).toEqual([[1]])
    near(drawn.strokes[0][1], { x: 20, y: 12 })
    near(drawn.strokes[0][2], end)
    // Kept straight in the shown stroke: both ends of the segment are among its points.
    const shown = commits[0].geometry.strokes[0]
    expect(shown.some((p) => Math.hypot(p.x - end.x, p.y - end.y) < 1e-9)).toBe(true)
    expect(drawn.strokes[0].at(-1)).toEqual({ x: 60, y: 31 })
  })

  it('makes the stroke straight from its start with Shift at the press; any angle with the snap off', () => {
    const { context, at } = setup()
    const step = runKind(
      'pen',
      [
        {
          type: 'drag-start',
          pointer: { ...at({ x: 10, y: 10 }), shift: true, userSnap: STEP_15 },
        },
        { type: 'drag', pointer: { ...at({ x: 30, y: 21 }), shift: true, userSnap: STEP_15 } },
        { type: 'drag-end', pointer: { ...at({ x: 40, y: 18 }), shift: true, userSnap: STEP_15 } },
        { type: 'enter' },
      ],
      context,
    )
    if (step.commits[0]?.kind !== 'pen') throw new Error('no pen')
    const drawn = step.commits[0].geometry.drawn!
    expect(drawn.straight).toEqual([[0]])
    expect(drawn.strokes[0]).toHaveLength(2)
    const [a, b] = drawn.strokes[0]
    // The release's cursor, at 14.9°, gives the segment's last direction.
    expect((Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI).toBeCloseTo(15, 6)
    // `at` snaps nothing (master off): Shift is straight at the cursor's own angle.
    const free = runKind(
      'pen',
      [
        { type: 'drag-start', pointer: { ...at({ x: 10, y: 10 }), shift: true } },
        { type: 'drag-end', pointer: { ...at({ x: 33, y: 17 }), shift: true } },
        { type: 'enter' },
      ],
      context,
    )
    if (free.commits[0]?.kind !== 'pen') throw new Error('no pen')
    near(free.commits[0].geometry.strokes[0][1], { x: 33, y: 17 })
  })

  it('takes the step from the user setting: 45° by default, 90° for Orthogonal, none with Alt', () => {
    expect(freehandShiftStepDeg({})).toBe(45)
    expect(freehandShiftStepDeg({ userSnap: STEP_15 })).toBe(15)
    expect(
      freehandShiftStepDeg({
        userSnap: {
          ...DEFAULT_SNAP_SETTINGS,
          angle: { mode: 'orthogonal', incrementDeg: 90, base: 'absolute', strength: 'hard' },
        },
      }),
    ).toBe(90)
    expect(freehandShiftStepDeg({ userSnap: STEP_15, alt: true })).toBeNull()
    expect(straightSegmentEnd({ x: 0, y: 0 }, { x: 10, y: 1 }, 45)).toEqual({ x: 10, y: 0 })
  })

  it('re-smooths the run from its drawn points when the slider moves while drawing', () => {
    const { context, at } = setup()
    const wave = Array.from({ length: 80 }, (_, i) => ({ x: 10 + i * 0.5, y: 10 + Math.sin(i) }))
    const { state } = runKind(
      'pen',
      [
        { type: 'drag-start', pointer: at(wave[0]) },
        ...wave.slice(1).map((p): PdfToolEvent => ({ type: 'drag', pointer: at(p) })),
        { type: 'drag-end', pointer: at(wave.at(-1)!) },
        smoothing(100),
      ],
      context,
    )
    expect(state.strokes[0]).toEqual(smoothInk(state.drawn[0], 100, 0.1, state.straight[0]))
  })
})

describe('the freehand preference (auxx-pdf-freehand v1, PS2, PS3)', () => {
  it('falls back to the defaults: pen 50, highlighter 25', () => {
    expect(restoreFreehandPreference(null)).toEqual({ pen: 50, highlighter: 25 })
    expect(restoreFreehandPreference({ version: 2, smoothing: { pen: 10 } })).toEqual({
      pen: 50,
      highlighter: 25,
    })
  })

  it('keeps valid values and drops bad ones', () => {
    const version = PDF_FREEHAND_PREFERENCE_VERSION
    expect(
      restoreFreehandPreference({ version, smoothing: { pen: 70.4, highlighter: 101 } }),
    ).toEqual({ pen: 70, highlighter: 25 })
    expect(restoreFreehandPreference({ version, smoothing: { pen: 'x', highlighter: 0 } })).toEqual(
      { pen: 50, highlighter: 0 },
    )
  })
})

describe('the bar’s red and green buttons (tool-finish-button.md, TF-1)', () => {
  /** The bar's two buttons as text and command (and the green's refusal) after `events`. */
  function bar(kind: PdfShapeKind, events: PdfToolEvent[] = []) {
    const { context } = setup()
    const { state, steps } = run(kind, events, context)
    const row = PDF_SHAPE_TOOLS[kind].statusRow!(state, context, null)
    return {
      state,
      steps,
      context,
      red: { text: row.cancel?.text, command: row.cancel?.command },
      green: {
        text: row.accept?.text,
        command: row.accept?.command,
        refused: row.accept?.disabledReason,
      },
      labels: [row.cancel?.label, row.accept?.label],
    }
  }
  const click = (at: ReturnType<typeof setup>['at'], x: number, y = 20): PdfToolEvent => ({
    type: 'click',
    pointer: at({ x, y }),
  })
  const IDLE = {
    red: { text: 'Cancel', command: { run: 'end' } },
    green: { text: 'Done', command: { run: 'end' }, refused: undefined },
  }
  const stroke: (at: ReturnType<typeof setup>['at']) => PdfToolEvent[] = (at) => [
    { type: 'drag-start', pointer: at({ x: 10, y: 10 }) },
    { type: 'drag', pointer: at({ x: 20, y: 15 }) },
    { type: 'drag-end', pointer: at({ x: 30, y: 10 }) },
  ]

  it('reads Cancel and Done with nothing drawn, both leaving the tool, on every shape tool', () => {
    for (const kind of [
      'rectangle',
      'ellipse',
      'line',
      'arrow',
      'polyline',
      'cloud',
      'pen',
      'highlighter',
    ] as const) {
      const { red, green, labels } = bar(kind)
      expect({ red, green }).toEqual(IDLE)
      const name = kind === 'highlighter' ? 'highlighter pen' : kind
      expect(labels).toEqual([`Cancel: leave the ${name} tool`, `Done: leave the ${name} tool`])
    }
  })

  it('ends the tool on Enter with nothing drawn (TF5)', () => {
    const { context } = setup()
    for (const kind of ['rectangle', 'line', 'polyline', 'cloud', 'pen', 'highlighter'] as const) {
      const tool = PDF_SHAPE_TOOLS[kind]
      const step = tool.reduce(tool.begin(context), { type: 'enter' }, context)
      expect(step.done, kind).toBe(true)
      expect(step.commit).toBeUndefined()
    }
  })

  it('drops a rectangle’s or a line’s first corner and stays armed; Done stays green', () => {
    const { at } = setup()
    for (const kind of ['rectangle', 'ellipse', 'line', 'arrow'] as const) {
      const placed = bar(kind, [click(at, 10)])
      expect(placed.red).toEqual({ text: 'Discard corner', command: { run: 'drop-draft' } })
      expect(placed.green).toEqual(IDLE.green)
      const tool = PDF_SHAPE_TOOLS[kind]
      const dropped = tool.reduce(placed.state, { type: 'drop-draft' }, placed.context)
      expect(dropped.done).toBeUndefined()
      expect(dropped.commit).toBeUndefined()
      expect(tool.busy(dropped.state)).toBe(false)
      // Enter with the corner alone is Done: the tool ends, nothing saved.
      const entered = tool.reduce(placed.state, { type: 'enter' }, placed.context)
      expect(entered.done).toBe(true)
      expect(entered.commit).toBeUndefined()
    }
  })

  it('drops a typed width with the corner (TF6)', () => {
    const { at } = setup()
    const typed = bar('rectangle', [
      click(at, 10),
      { type: 'typed', input: { field: 'width', value: 30 } },
    ])
    const tool = PDF_SHAPE_TOOLS.rectangle
    if (!('sketch' in typed.state) || !('typed' in typed.state.sketch)) throw new Error('box')
    expect(typed.state.sketch.typed).toEqual({ widthMm: 30 })
    const dropped = tool.reduce(typed.state, { type: 'drop-draft' }, typed.context).state
    expect(tool.busy(dropped)).toBe(false)
    if (!('sketch' in dropped) || !('typed' in dropped.sketch)) throw new Error('box')
    expect(dropped.sketch.typed).toEqual({})
  })

  it('keeps a chained line’s Enter ending the chain, not the tool', () => {
    const { at } = setup()
    const chained = bar('line', [
      { type: 'typed', input: { field: CHAIN_FIELD, value: true } },
      click(at, 10),
      click(at, 40),
    ])
    expect(chained.red.text).toBe('Discard corner')
    // The green says what Enter does: the chain ends, the tool stays (not Done, which leaves).
    expect(chained.green.text).toBe('Finish line')
    expect(chained.green.command).toEqual({ run: 'enter', focus: true })
    const step = PDF_SHAPE_TOOLS.line.reduce(chained.state, { type: 'enter' }, chained.context)
    expect(step.done).toBeUndefined()
    expect(PDF_SHAPE_TOOLS.line.busy(step.state)).toBe(false)
  })

  it('refuses Finish polyline below two points and Finish cloud below three (TF9)', () => {
    const { at } = setup()
    const one = bar('polyline', [click(at, 10)])
    expect(one.green).toEqual({
      text: 'Finish polyline',
      command: { run: 'enter', focus: true },
      refused: 'Click at least two points.',
    })
    expect(one.red).toEqual({ text: 'Discard points', command: { run: 'drop-draft' } })
    expect(bar('polyline', [click(at, 10), click(at, 40)]).green).toEqual({
      text: 'Finish polyline',
      command: { run: 'enter', focus: true },
      refused: undefined,
    })
    const two = bar('cloud', [click(at, 10), click(at, 40)])
    expect(two.green.text).toBe('Finish cloud')
    expect(two.green.refused).toBe(CLOUD_MINIMUM_MESSAGE)
    expect(bar('cloud', [click(at, 10), click(at, 40), click(at, 40, 60)]).green.refused).toBe(
      undefined,
    )
  })

  it('drops a polyline’s points unsaved where Escape saves them, and stays armed', () => {
    const { at } = setup()
    const drawn = bar('polyline', [click(at, 10), click(at, 40)])
    const tool = PDF_SHAPE_TOOLS.polyline
    const dropped = tool.reduce(drawn.state, { type: 'drop-draft' }, drawn.context)
    expect(dropped.commit).toBeUndefined()
    expect(dropped.done).toBeUndefined()
    expect(tool.busy(dropped.state)).toBe(false)
    expect(tool.reduce(drawn.state, { type: 'escape' }, drawn.context).commit).toHaveLength(1)
  })

  it('names a stroke run Finish strokes; Discard points drops it unsaved and the pen stays', () => {
    const { at } = setup()
    for (const kind of ['pen', 'highlighter'] as const) {
      const drawn = bar(kind, stroke(at))
      expect(drawn.green).toEqual({
        text: 'Finish strokes',
        command: { run: 'enter', focus: true },
        refused: undefined,
      })
      expect(drawn.red).toEqual({ text: 'Discard points', command: { run: 'drop-draft' } })
      const tool = PDF_SHAPE_TOOLS[kind]
      const dropped = tool.reduce(drawn.state, { type: 'drop-draft' }, drawn.context)
      expect(dropped.commit).toBeUndefined()
      expect(dropped.done).toBeUndefined()
      expect(tool.busy(dropped.state)).toBe(false)
      const entered = tool.reduce(drawn.state, { type: 'enter' }, drawn.context)
      expect(entered.commit).toHaveLength(1)
      expect(entered.done).toBeUndefined()
    }
  })
})
