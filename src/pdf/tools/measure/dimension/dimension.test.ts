import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../../../editor/snap/settings'
import type { Point2 } from '../../../../geometry/vec2'
import { markupHistory } from '../../../commands/test-fixtures'
import { measureValue } from '../../../measure/scale'
import type { PdfDocument } from '../../../model/document'
import { createMeasurementMarkup } from '../../../model/factory'
import type { PdfMarkup, PdfMarkupOfKind } from '../../../model/markup'
import { pdfDocumentErrors } from '../../../model/validation'
import type { PdfSnapContent } from '../../../snap/content'
import {
  createLineworkIndex,
  LINEWORK_CURVE,
  LINEWORK_END_VERTEX,
  LINEWORK_START_VERTEX,
  type LineworkArc,
  type LineworkState,
  noJoinedLines,
} from '../../../view/linework-cache'
import { pageToStack, stackPages } from '../../../view/page-layout'
import {
  commitMarkupDrafts,
  fixedMarkupAuthor,
  memoryMarkupStyleDefaults,
  type PdfMarkupDraft,
  type PdfToolContext,
  type PdfToolEvent,
} from '../../common'
import { pdfBadgeValue } from '../../host/badge-values'
import { DEFAULT_PDF_LINEWORK_SNAP_OPTIONS } from '../../../snap/settings'
import { SNAP_CLASS } from '../../../snap/snap-class'
import { galleryPicture } from '../../../../ui/gallery-pictures'
import { pdfDimensionSnapDistanceMm } from '../../../model/dimension-snap-distance'
import { DIMENSION_ALIGNED_LABEL, DIMENSION_ROW_SNAP_LABEL } from './align'
import { lengthWitnessStarts } from '../../../measure/length-witness'
import { arcThroughPoints, lengthContinueEnds, measureLengthString } from './geometry'
import { measureDimensionGripEdit, measureDimensionGrips } from './grips'
import {
  continueMeasureLengthTool,
  createMeasureDimensionTool,
  MEASURE_DIMENSION_MESSAGES,
  MEASURE_KIND_FIELD,
  MEASURE_TYPE_FIELD,
  type MeasureDimensionState,
  measureDimensionFields,
  measureToolTypeId,
  memoryMeasureTypeMemory,
  PDF_MEASURE_DIMENSION_TOOL_DESCRIPTORS,
  type PdfDimensionMeasureKind,
} from './index'

/** No snapping and no angle increment: points land where the cursor is. */
const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }
/** Nearest only: a click on a line picks that line. */
const NEAREST: SnapSettings = {
  ...DEFAULT_SNAP_SETTINGS,
  kinds: Object.fromEntries(
    Object.keys(DEFAULT_SNAP_SETTINGS.kinds).map((k) => [k, k === 'nearest']),
  ) as SnapSettings['kinds'],
}
/** Endpoint only: a click near a line's end picks that corner. */
const ENDPOINT: SnapSettings = {
  ...DEFAULT_SNAP_SETTINGS,
  kinds: Object.fromEntries(
    Object.keys(DEFAULT_SNAP_SETTINGS.kinds).map((k) => [k, k === 'endpoint']),
  ) as SnapSettings['kinds'],
}

// ── Linework fixture (page index 0 = page-1) ────────────────────────────────────────────────

interface Seg {
  a: Point2
  b: Point2
  flags?: number
  arc?: number
}
const BOTH = LINEWORK_START_VERTEX | LINEWORK_END_VERTEX

function content(segments: Seg[], arcs: LineworkArc[] = []): PdfSnapContent {
  const n = segments.length
  const coords = new Float64Array(4 * n)
  const segmentGroups = new Int32Array(n).fill(-1)
  const segmentArcs = new Int32Array(n)
  const segmentFlags = new Uint8Array(n)
  segments.forEach((s, i) => {
    coords.set([s.a.x, s.a.y, s.b.x, s.b.y], 4 * i)
    segmentArcs[i] = s.arc ?? -1
    segmentFlags[i] = s.flags ?? BOTH
  })
  const index = createLineworkIndex(
    {
      pageIndex: 0,
      segmentCount: n,
      coords,
      segmentGroups,
      segmentArcs,
      segmentFlags,
      arcs,
      groups: [],
      ...noJoinedLines(n),
      tooDense: false,
    },
    () => undefined,
  )
  return { linework: (): LineworkState => ({ status: 'ready', index }) }
}

/** A circle flattened into 32 segments from `first`, recognized as arc 0. */
function circle(center: Point2, radiusMm: number, first: number) {
  const pieces = 32
  const at = (k: number) => {
    const t = (k / pieces) * 2 * Math.PI
    return { x: center.x + radiusMm * Math.cos(t), y: center.y + radiusMm * Math.sin(t) }
  }
  const segments: Seg[] = Array.from({ length: pieces }, (_, k) => ({
    a: at(k),
    b: at(k + 1),
    arc: 0,
    flags:
      LINEWORK_CURVE |
      (k === 0 ? LINEWORK_START_VERTEX : 0) |
      (k === pieces - 1 ? LINEWORK_END_VERTEX : 0),
  }))
  const arc: LineworkArc = {
    center,
    radiusMm,
    startAngle: 0,
    sweep: 2 * Math.PI,
    group: -1,
    firstSegment: first,
    segmentCount: pieces,
  }
  return { segments, arc }
}

/** Two horizontal lines 40 mm apart, a 45° line from (30, 0), a circle at (100, 100) r 20. */
function drawing(): PdfSnapContent {
  const ring = circle({ x: 100, y: 100 }, 20, 3)
  return content(
    [
      { a: { x: 0, y: 10 }, b: { x: 50, y: 10 } },
      { a: { x: 0, y: 50 }, b: { x: 50, y: 50 } },
      { a: { x: 30, y: 10 }, b: { x: 70, y: 50 } },
      ...ring.segments,
    ],
    [ring.arc],
  )
}

function setup(document: PdfDocument = markupHistory().document, snapContent?: PdfSnapContent) {
  let n = 0
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `s${++n}`,
    ...(snapContent ? { snapContent } : {}),
  }
  const at = (p: Point2, snap: SnapSettings = FREE) => ({
    stack: pageToStack(context.stack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    snap,
  })
  return { context, at }
}

function run(
  kind: PdfDimensionMeasureKind,
  events: PdfToolEvent[],
  context: PdfToolContext,
  memory = memoryMeasureTypeMemory(),
) {
  const tool = createMeasureDimensionTool({ kind, memory })
  let state: MeasureDimensionState = tool.begin(context)
  const commits: PdfMarkupDraft[] = []
  const errors: string[] = []
  for (const event of events) {
    const step = tool.reduce(state, event, context)
    commits.push(...(step.commit ?? []))
    if (step.error) errors.push(step.error)
    state = step.state
  }
  return { state, commits, errors, tool, memory }
}

const click = (pointer: ReturnType<ReturnType<typeof setup>['at']>): PdfToolEvent => ({
  type: 'click',
  pointer,
})
const move = (pointer: ReturnType<ReturnType<typeof setup>['at']>): PdfToolEvent => ({
  type: 'move',
  pointer,
})

const near = (a: Point2, b: Point2, digits = 6) => {
  expect(a.x).toBeCloseTo(b.x, digits)
  expect(a.y).toBeCloseTo(b.y, digits)
}

/** Endpoints to snap to: a short line from each point, 40 mm up. */
const corners = (...points: Point2[]) =>
  content(points.map((a) => ({ a, b: { x: a.x, y: a.y + 40 } })))

const lengthGeometry = (draft: PdfMarkupDraft) => {
  expect(draft.kind).toBe('measure-length')
  return (draft as Extract<PdfMarkupDraft, { kind: 'measure-length' }>).geometry
}

/** Commits drafts into a fresh history and returns the document. */
async function committed(
  drafts: PdfMarkupDraft[],
  document = markupHistory().document,
  prefix = 'm',
) {
  const history = markupHistory(document.records.markups)
  let n = 0
  const result = await commitMarkupDrafts(
    {
      history: () => history,
      author: fixedMarkupAuthor('Ann'),
      styles: memoryMarkupStyleDefaults(),
      newId: () => `${prefix}${++n}`,
      now: () => '2026-10-12T00:00:00.000Z',
    },
    drafts,
  )
  expect(result.status).toBe('committed')
  return history.document
}

// ── Length ───────────────────────────────────────────────────────────────────────────────────

describe('Measure Length (DI): pick order and placement', () => {
  it('takes a first point, a second point, then places the line where it is clicked', async () => {
    const { context, at } = setup()
    const { commits, state } = run(
      'measure-length',
      [click(at({ x: 10, y: 20 })), click(at({ x: 60, y: 20 })), click(at({ x: 30, y: 35 }))],
      context,
    )
    expect(state.phase).toBe('first')
    expect(commits).toHaveLength(1)
    const g = lengthGeometry(commits[0])
    near(g.a, { x: 10, y: 20 })
    near(g.b, { x: 60, y: 20 })
    expect(g.offsetMm).toBeCloseTo(15, 6)
    expect(g.stringId).toBeUndefined()
    // Committed with the kind's Default type, valid in the document.
    const document = await committed(commits)
    const markup = document.records.markups[0] as PdfMarkupOfKind<'measure-length'>
    expect(markup.typeId).toBe('default-measure-length')
    expect(markup.overrides).toEqual({})
    expect(pdfDocumentErrors(document)).toEqual([])
    expect(measureValue(document, markup).text.main).toBe('Not calibrated')
  })

  it('keeps a second pick and the line past the page edge, unclamped (decision 22)', async () => {
    const { context, at } = setup()
    // Page 1 is 210 mm wide: the second pick and the line lie beyond its right edge.
    const { commits } = run(
      'measure-length',
      [click(at({ x: 150, y: 20 })), click(at({ x: 260, y: 20 })), click(at({ x: 240, y: 330 }))],
      context,
    )
    const g = lengthGeometry(commits[0])
    near(g.b, { x: 260, y: 20 })
    expect(g.offsetMm).toBeCloseTo(310, 6)
    const document = await committed(commits)
    expect(pdfDocumentErrors(document)).toEqual([])
  })

  it('refuses a second pick on the first point and steps back with Escape', () => {
    const { context, at } = setup()
    const { state, errors } = run(
      'measure-length',
      [click(at({ x: 10, y: 20 })), click(at({ x: 10, y: 20 }))],
      context,
    )
    expect(errors).toEqual([MEASURE_DIMENSION_MESSAGES.samePoint])
    expect(state.phase).toBe('second')
    const tool = createMeasureDimensionTool({ kind: 'measure-length' })
    const back = tool.reduce(state, { type: 'escape' }, context)
    expect(back.state.phase).toBe('first')
    expect(tool.reduce(back.state, { type: 'escape' }, context).done).toBe(true)
  })

  it('fixes the second pick along the cursor with a typed length', () => {
    const { context, at } = setup()
    const { commits } = run(
      'measure-length',
      [
        click(at({ x: 10, y: 20 })),
        move(at({ x: 50, y: 20 })),
        { type: 'typed', input: { field: 'length', value: 30, commit: true } },
        { type: 'enter' },
      ],
      context,
    )
    expect(commits).toHaveLength(1)
    near(lengthGeometry(commits[0]).b, { x: 40, y: 20 })
  })

  it('reads a typed length as a real length on a calibrated page', () => {
    const document = markupHistory().document
    document.records.calibrations.push({
      id: 'c1',
      pageId: 'page-1',
      region: null,
      ratio: 48,
      source: { kind: 'preset', presetId: 'arch-1-4' },
      format: { ...measureFormat() },
    })
    const { context, at } = setup(document)
    const placing = run(
      'measure-length',
      [click(at({ x: 10, y: 20 })), move(at({ x: 10, y: 80 }))],
      context,
    )
    // The badge shows 60 mm of paper as 2880 mm real (9′-5 3/8″) and reads 25′-0″ back as 25 mm.
    const badge = placing.tool.preview(placing.state, context)!.measurements[0]
    expect(badge.scalePoint).toEqual({ x: 10, y: 20 })
    const value = pdfBadgeValue(badge, document, 'page-1')
    expect(value.shown.value).toBeCloseTo(60 * 48, 6)
    expect(value.shown.displayText).toBe('9′-5 3/8″')
    const typed = value.toTool(48 * 25)
    expect(typed).toBeCloseTo(25, 9)
    const { commits } = run(
      'measure-length',
      [
        click(at({ x: 10, y: 20 })),
        move(at({ x: 10, y: 80 })),
        { type: 'typed', input: { field: 'length', value: typed, commit: true } },
        { type: 'enter' },
      ],
      context,
    )
    near(lengthGeometry(commits[0]).b, { x: 10, y: 45 })
  })
})

describe('Measure (DI): step back and double-click (DSB-3)', () => {
  const back: PdfToolEvent = { type: 'step-back' }
  const escape: PdfToolEvent = { type: 'escape' }

  it('takes no step at the first pick, and a step back there does not end the tool', () => {
    const { context } = setup()
    const { state, tool } = run('measure-length', [], context)
    expect(tool.steps!(state)).toEqual({ back: false, forward: false })
    const step = tool.reduce(state, back, context)
    expect(step.done).toBeUndefined()
    expect(step.state).toBe(state)
  })

  it('Backspace removes a pick exactly as Escape does, in every phase', () => {
    const { context, at } = setup(markupHistory().document, corners({ x: 70, y: 20 }))
    // Length: a string of three positions; Angle and Radius: three points, then the placing step.
    const picks: Record<string, Point2[]> = {
      'measure-length': [
        { x: 10, y: 20 },
        { x: 40, y: 20 },
        { x: 70, y: 20 },
      ],
      'measure-angle': [
        { x: 40, y: 20 },
        { x: 10, y: 20 },
        { x: 10, y: 60 },
      ],
      'measure-radius': [
        { x: 10, y: 20 },
        { x: 40, y: 50 },
        { x: 70, y: 20 },
      ],
    }
    const phases: string[] = []
    for (const kind of ['measure-length', 'measure-angle', 'measure-radius'] as const)
      for (let n = 1; n <= 3; n++) {
        const events = picks[kind]
          .slice(0, n)
          .map((p, k) => click(at(p, k === 2 ? ENDPOINT : FREE)))
        const { state, tool, errors } = run(kind, events, context)
        expect(errors).toEqual([])
        phases.push(state.phase)
        expect(tool.steps!(state)).toEqual({ back: true, forward: false })
        expect(tool.statusRow!(state, context, null).prompt).toMatch(
          /Backspace removes the last pick\./,
        )
        expect(tool.reduce(state, back, context)).toEqual(tool.reduce(state, escape, context))
      }
    expect(new Set(phases)).toEqual(new Set(['second', 'third', 'extend', 'place']))
  })

  it('stops at a continued string with a message where Escape ends the tool', async () => {
    const { context, at } = setup()
    const first = run(
      'measure-length',
      [click(at({ x: 10, y: 20 })), click(at({ x: 40, y: 20 })), click(at({ x: 30, y: 30 }))],
      context,
    )
    const document = await committed(first.commits)
    const tool = continueMeasureLengthTool(document, 'm1', 'end')!
    const continued = setup(document, corners({ x: 70, y: 20 }))
    const state = tool.begin(continued.context)
    expect(tool.steps!(state)).toEqual({ back: true, forward: false })
    const step = tool.reduce(state, back, continued.context)
    expect(step.done).toBeUndefined()
    expect(step.error).toBe(MEASURE_DIMENSION_MESSAGES.continuedFloor)
    expect(step.state.string?.positions).toEqual(state.string?.positions)
    expect(tool.statusRow!(state, continued.context, null).prompt).not.toMatch(/Backspace/)
    // A pick of this run goes as with Escape.
    const picked = tool.reduce(
      state,
      click(continued.at({ x: 70, y: 20 }, ENDPOINT)),
      continued.context,
    )
    expect(picked.state.string?.positions).toHaveLength(2)
    expect(tool.reduce(picked.state, back, continued.context)).toEqual(
      tool.reduce(picked.state, escape, continued.context),
    )
  })

  it('ignores the second press of a double-click without an error', () => {
    const { context, at } = setup()
    const second = (p: Point2): PdfToolEvent => ({
      type: 'click',
      pointer: at(p),
      detail: 2,
      presses: 2,
    })
    const samePoint = run(
      'measure-length',
      [click(at({ x: 10, y: 20 })), second({ x: 10, y: 20 }), { type: 'double-click' }],
      context,
    )
    expect(samePoint.errors).toEqual([])
    expect(samePoint.state.error).toBe('')
    expect(samePoint.state.phase).toBe('second')
    const inString = run(
      'measure-length',
      [
        click(at({ x: 10, y: 20 })),
        click(at({ x: 40, y: 20 })),
        second({ x: 40, y: 20 }),
        { type: 'double-click' },
      ],
      context,
    )
    expect(inString.errors).toEqual([])
    expect(inString.state.string?.positions).toHaveLength(2)
    // The placing click still ends it.
    const placed = inString.tool.reduce(inString.state, click(at({ x: 30, y: 35 })), context)
    expect(placed.commit).toHaveLength(1)
  })
})

function measureFormat() {
  return {
    length: { units: 'imperial' as const, imperialDenominator: 16 },
    areaUnit: 'ft2' as const,
    areaDecimals: 2,
    volumeUnit: 'ft3' as const,
    volumeDecimals: 2,
    angleDecimals: 1,
    slopeFormat: 'rise-12' as const,
  }
}

describe('Measure Length (DI): strings', () => {
  it('continues the string on a snapped point and places every segment on one line', async () => {
    const { context, at } = setup(
      markupHistory().document,
      corners({ x: 70, y: 20 }, { x: 0, y: 20 }),
    )
    const { commits } = run(
      'measure-length',
      [
        click(at({ x: 10, y: 20 })),
        click(at({ x: 40, y: 20 })),
        // A corner on the line: continues.
        click(at({ x: 70, y: 20.05 }, ENDPOINT)),
        // Before the first pick, also on the line.
        click(at({ x: 0, y: 20 }, ENDPOINT)),
        // Elsewhere: places the string 12 mm below.
        click(at({ x: 50, y: 8 })),
      ],
      context,
    )
    expect(commits).toHaveLength(3)
    const segments = commits.map(lengthGeometry)
    expect(segments.map((g) => g.stringId)).toEqual([undefined, undefined, undefined])
    expect(segments.map((g) => g.offsetMm)).toEqual(
      [-12, -12, -12].map(() => expect.closeTo(-12, 6)),
    )
    expect(segments.map((g) => [g.a.x, g.b.x])).toEqual([
      [expect.closeTo(0, 6), expect.closeTo(10, 6)],
      [expect.closeTo(10, 6), expect.closeTo(40, 6)],
      [expect.closeTo(40, 6), expect.closeTo(70, 6)],
    ])
    const document = await committed(commits)
    expect(pdfDocumentErrors(document)).toEqual([])
    const string = measureLengthString(document, 'm2')
    expect(string?.ids).toEqual(['m1', 'm2', 'm3'])
    expect(string?.points.map((p) => p.x)).toEqual([0, 10, 40, 70].map((x) => expect.closeTo(x, 6)))
  })

  it('offers both ends of a lone Length and only the outer end of a longer string', async () => {
    const { context, at } = setup(markupHistory().document, corners({ x: 70, y: 20 }))
    const string = await committed(
      run(
        'measure-length',
        [
          click(at({ x: 10, y: 20 })),
          click(at({ x: 40, y: 20 })),
          click(at({ x: 70, y: 20 }, ENDPOINT)),
          click(at({ x: 50, y: 30 })),
        ],
        context,
      ).commits,
    )
    expect(lengthContinueEnds(string, 'm1')).toEqual(['start'])
    expect(lengthContinueEnds(string, 'm2')).toEqual(['end'])
    expect(lengthContinueEnds(string, 'missing')).toEqual([])
    const lone = setup()
    const single = await committed(
      run(
        'measure-length',
        [
          click(lone.at({ x: 10, y: 20 })),
          click(lone.at({ x: 40, y: 20 })),
          click(lone.at({ x: 20, y: 30 })),
        ],
        lone.context,
      ).commits,
    )
    expect(lengthContinueEnds(single, 'm1')).toEqual(['start', 'end'])
  })

  it('continues a placed string from its end, writing only the new segment', async () => {
    const { context, at } = setup()
    const first = run(
      'measure-length',
      [click(at({ x: 10, y: 20 })), click(at({ x: 40, y: 20 })), click(at({ x: 20, y: 30 }))],
      context,
    )
    const document = await committed(first.commits)
    const placed = setup(document, corners({ x: 65, y: 20 }, { x: 5, y: 20 }))
    const tool = continueMeasureLengthTool(document, 'm1', 'end', memoryMeasureTypeMemory())!
    expect(tool).not.toBeNull()
    expect(continueMeasureLengthTool(document, 'missing', 'end')).toBeNull()
    let state = tool.begin(placed.context)
    expect(state.phase).toBe('extend')
    const commits: PdfMarkupDraft[] = []
    let done = false
    for (const event of [
      click(placed.at({ x: 5, y: 20 }, ENDPOINT)), // behind the end: finishes (nothing new)
    ]) {
      const step = tool.reduce(state, event, placed.context)
      commits.push(...(step.commit ?? []))
      done ||= !!step.done
      state = step.state
    }
    expect(commits).toHaveLength(0)
    expect(done).toBe(true)
    // A click with no snap finishes too.
    state = tool.begin(placed.context)
    const free = tool.reduce(state, click(placed.at({ x: 65, y: 21 })), placed.context)
    expect(free.done).toBe(true)
    expect(free.commit).toBeUndefined()
    state = tool.begin(placed.context)
    for (const event of [
      click(placed.at({ x: 65, y: 20 }, ENDPOINT)),
      { type: 'enter' } as PdfToolEvent,
    ]) {
      const step = tool.reduce(state, event, placed.context)
      commits.push(...(step.commit ?? []))
      state = step.state
    }
    expect(commits).toHaveLength(1)
    const g = lengthGeometry(commits[0])
    near(g.a, { x: 40, y: 20 })
    near(g.b, { x: 65, y: 20 })
    expect(g.offsetMm).toBeCloseTo(10, 6)
    expect(g.stringId).toBeUndefined()
    const both = await committed(commits, document, 'n')
    expect(measureLengthString(both, 'm1')?.ids).toHaveLength(2)
  })

  it('carries the end witness start into a continued segment, also from a reversed segment', async () => {
    const { context, at } = setup()
    const [draft] = run(
      'measure-length',
      [click(at({ x: 10, y: 20 })), click(at({ x: 40, y: 20 })), click(at({ x: 20, y: 30 }))],
      context,
    ).commits
    // Runs against the string's +x direction: its start 5 mm on its left is below the line.
    const reversed = {
      ...draft,
      geometry: { a: { x: 40, y: 20 }, b: { x: 10, y: 20 }, offsetMm: -10, witnessAMm: 5 },
    } as PdfMarkupDraft
    const document = await committed([reversed])
    const placed = setup(document, corners({ x: 65, y: 20 }))
    const tool = continueMeasureLengthTool(document, 'm1', 'end', memoryMeasureTypeMemory())!
    const added = tool.reduce(
      tool.begin(placed.context),
      click(placed.at({ x: 65, y: 20 }, ENDPOINT)),
      placed.context,
    ).state
    const step = tool.reduce(added, { type: 'enter' }, placed.context)
    expect(step.commit).toHaveLength(1)
    const g = lengthGeometry(step.commit![0])
    near(lengthWitnessStarts(g).a, { x: 40, y: 15 })
    expect(g.witnessBMm).toBeUndefined()
  })
})

describe('Measure Length (DI): adding while extending (DS-A1)', () => {
  const string = [
    { x: 10, y: 20 },
    { x: 40, y: 20 },
  ]

  it('adds an Endpoint snap off the line, its witness starting at the corner', () => {
    const { context, at } = setup(markupHistory().document, corners({ x: 70, y: 35 }))
    const { state, commits } = run(
      'measure-length',
      [
        ...string.map((p) => click(at(p))),
        click(at({ x: 70, y: 35 }, ENDPOINT)),
        click(at({ x: 30, y: 8 })),
      ],
      context,
    )
    expect(state.phase).toBe('first')
    expect(commits).toHaveLength(2)
    const [first, second] = commits.map(lengthGeometry)
    expect(first.witnessAMm).toBeUndefined()
    expect(first.witnessBMm).toBeUndefined()
    near(second.b, { x: 70, y: 20 })
    expect(second.witnessBMm).toBeCloseTo(15, 6)
    near(lengthWitnessStarts(second).b, { x: 70, y: 35 })
  })

  it('sorts witness starts with their positions', () => {
    const { context, at } = setup(markupHistory().document, corners({ x: 0, y: 35 }))
    const { commits } = run(
      'measure-length',
      [
        ...string.map((p) => click(at(p))),
        click(at({ x: 0, y: 35 }, ENDPOINT)),
        click(at({ x: 30, y: 8 })),
      ],
      context,
    )
    const [first, second] = commits.map(lengthGeometry)
    near(first.a, { x: 0, y: 20 })
    expect(first.witnessAMm).toBeCloseTo(15, 6)
    expect(first.witnessBMm).toBeUndefined()
    expect(second.witnessAMm).toBeUndefined()
  })

  it('adds on a click with no snap on the line, as a scanned page needs, with no witness start', () => {
    const { context, at } = setup()
    const { state, commits } = run(
      'measure-length',
      [...string.map((p) => click(at(p))), click(at({ x: 70, y: 20.05 }))],
      context,
    )
    expect(state.phase).toBe('extend')
    expect(commits).toHaveLength(0)
    expect(state.string?.positions).toHaveLength(3)
    expect(state.string?.witnessesMm.at(-1)).toBe(0)
  })

  it('places on a click with no snap away from the line', () => {
    const { context, at } = setup()
    const { state, commits } = run(
      'measure-length',
      [...string.map((p) => click(at(p))), click(at({ x: 70, y: 40 }))],
      context,
    )
    expect(state.phase).toBe('first')
    expect(commits).toHaveLength(1)
    expect(lengthGeometry(commits[0]).offsetMm).toBeCloseTo(20, 6)
  })

  it('places on an Alt-click over a corner', () => {
    const { context, at } = setup(markupHistory().document, corners({ x: 70, y: 35 }))
    const { commits } = run(
      'measure-length',
      [
        ...string.map((p) => click(at(p))),
        { type: 'click', pointer: { ...at({ x: 70, y: 35 }, ENDPOINT), alt: true } },
      ],
      context,
    )
    expect(commits).toHaveLength(1)
    expect(lengthGeometry(commits[0]).offsetMm).toBeCloseTo(15, 6)
  })

  it('places with Enter at the current offset, a hover on a snap leaving the offset alone', () => {
    const { context, at } = setup(markupHistory().document, corners({ x: 70, y: 35 }))
    const { commits, state } = run(
      'measure-length',
      [
        ...string.map((p) => click(at(p))),
        move(at({ x: 30, y: 8 })),
        move(at({ x: 70, y: 35 }, ENDPOINT)),
        { type: 'enter' },
      ],
      context,
    )
    expect(state.phase).toBe('first')
    expect(commits).toHaveLength(1)
    expect(lengthGeometry(commits[0]).offsetMm).toBeCloseTo(-12, 6)
  })

  it('takes a Nearest on a square line where it crosses, and places on any other line', () => {
    const square = setup(
      markupHistory().document,
      content([{ a: { x: 80, y: 0 }, b: { x: 80, y: 40 } }]),
    )
    const added = run(
      'measure-length',
      [
        ...string.map((p) => click(square.at(p))),
        click(square.at({ x: 80.1, y: 30 }, NEAREST)),
        { type: 'enter' },
      ],
      square.context,
    ).commits
    expect(added).toHaveLength(2)
    near(lengthGeometry(added[1]).b, { x: 80, y: 20 })
    expect(lengthGeometry(added[1]).witnessBMm).toBeCloseTo(10, 6)
    // Parallel and at 45°: no reference of this string.
    for (const line of [
      { a: { x: 60, y: 30 }, b: { x: 100, y: 30 } },
      { a: { x: 60, y: 10 }, b: { x: 100, y: 50 } },
    ]) {
      const other = setup(markupHistory().document, content([line]))
      const { commits, state } = run(
        'measure-length',
        [...string.map((p) => click(other.at(p))), click(other.at({ x: 80, y: 30 }, NEAREST))],
        other.context,
      )
      expect(state.phase).toBe('first')
      expect(commits).toHaveLength(1)
    }
  })

  it('does not count the crossing of two tracking lines as a snapped point', () => {
    const { context, at } = setup()
    const pointer = {
      ...at({ x: 100, y: 50 }, DEFAULT_SNAP_SETTINGS),
      acquired: [
        { key: 'one', point: { x: 100, y: 100 }, order: 1 },
        { key: 'two', point: { x: 150, y: 50 }, order: 2 },
      ],
    }
    const hovered = run(
      'measure-length',
      [...string.map((p) => click(at(p))), { type: 'move', pointer }],
      context,
    ).state.hover
    expect(hovered?.glyph).toBe('intersection')
    expect(hovered?.targetKey).toMatch(/^acquired-x:/)
    const { state, commits } = run(
      'measure-length',
      [...string.map((p) => click(at(p))), { type: 'click', pointer }],
      context,
    )
    expect(state.phase).toBe('first')
    expect(commits).toHaveLength(1)
  })

  it('takes only points beyond the end on a continued string', async () => {
    const { context, at } = setup()
    const document = await committed(
      run(
        'measure-length',
        [...string.map((p) => click(at(p))), click(at({ x: 20, y: 30 }))],
        context,
      ).commits,
    )
    const placed = setup(document, corners({ x: 70, y: 35 }, { x: 0, y: 35 }))
    const tool = continueMeasureLengthTool(document, 'm1', 'end', memoryMeasureTypeMemory())!
    const begun = tool.begin(placed.context)
    const behind = tool.reduce(begun, click(placed.at({ x: 0, y: 35 }, ENDPOINT)), placed.context)
    expect(behind.done).toBe(true)
    const beyond = tool.reduce(begun, click(placed.at({ x: 70, y: 35 }, ENDPOINT)), placed.context)
    expect(beyond.state.string?.positions).toEqual([0, expect.closeTo(30, 6)])
    expect(beyond.state.string?.witnessesMm).toEqual([0, expect.closeTo(15, 6)])
  })

  it('names the extend step’s clicks in its prompt', () => {
    const { context, at } = setup()
    const { state, tool } = run(
      'measure-length',
      string.map((p) => click(at(p))),
      context,
    )
    const prompt = tool.statusRow!(state, context, null).prompt
    expect(prompt).toMatch(/Click a point to continue/)
    expect(prompt).toMatch(/Click empty space or Alt-click/)
    expect(prompt).toMatch(/Enter/)
  })
})

describe('Measure Length (DI): square to a line, witness starts (DS-A2)', () => {
  it('measures a line then a corner square to the line', () => {
    const { context, at } = setup(markupHistory().document, drawing())
    const { commits } = run(
      'measure-length',
      [
        click(at({ x: 10, y: 10.2 }, NEAREST)),
        click(at({ x: 50, y: 50 }, ENDPOINT)),
        click(at({ x: 0, y: 30 })),
      ],
      context,
    )
    const g = lengthGeometry(commits[0])
    near(g.a, { x: 10, y: 10 })
    near(g.b, { x: 10, y: 50 })
    expect(g.witnessAMm).toBeUndefined()
    near(lengthWitnessStarts(g).b, { x: 50, y: 50 })
  })

  it('measures a corner then a line square to the line', () => {
    const { context, at } = setup(markupHistory().document, drawing())
    const { commits } = run(
      'measure-length',
      [
        click(at({ x: 0, y: 10 }, ENDPOINT)),
        click(at({ x: 35, y: 49.8 }, NEAREST)),
        click(at({ x: -10, y: 30 })),
      ],
      context,
    )
    const g = lengthGeometry(commits[0])
    near(g.a, { x: 0, y: 10 })
    near(g.b, { x: 0, y: 50 })
    near(lengthWitnessStarts(g).b, { x: 35, y: 50 })
  })

  it('saves where the second of two parallel lines was clicked', () => {
    const { context, at } = setup(markupHistory().document, drawing())
    const { commits } = run(
      'measure-length',
      [
        click(at({ x: 10, y: 10.2 }, NEAREST)),
        click(at({ x: 35, y: 49.8 }, NEAREST)),
        click(at({ x: 0, y: 30 })),
      ],
      context,
    )
    const g = lengthGeometry(commits[0])
    near(g.b, { x: 10, y: 50 })
    near(lengthWitnessStarts(g).b, { x: 35, y: 50 })
  })

  it('keeps two plain points point to point, with no witness start', () => {
    const { context, at } = setup(markupHistory().document, drawing())
    const { commits } = run(
      'measure-length',
      [
        click(at({ x: 0, y: 10 }, ENDPOINT)),
        click(at({ x: 50, y: 50 }, ENDPOINT)),
        click(at({ x: 0, y: 40 })),
      ],
      context,
    )
    const g = lengthGeometry(commits[0])
    near(g.a, { x: 0, y: 10 })
    near(g.b, { x: 50, y: 50 })
    expect(g).not.toHaveProperty('witnessAMm')
    expect(g).not.toHaveProperty('witnessBMm')
  })

  it('previews and badges the square measure, and a typed length stays that length', () => {
    const { context, at } = setup(markupHistory().document, drawing())
    const tool = createMeasureDimensionTool({
      kind: 'measure-length',
      memory: memoryMeasureTypeMemory(),
    })
    let state = tool.begin(context)
    for (const event of [
      click(at({ x: 10, y: 10.2 }, NEAREST)),
      move(at({ x: 50, y: 50 }, ENDPOINT)),
    ])
      state = tool.reduce(state, event, context).state
    const preview = tool.preview(state, context)!
    near(lengthWitnessStarts(lengthGeometry(preview.drafts[0])).b, { x: 50, y: 50 })
    expect(preview.measurements[0].value).toBeCloseTo(40, 6)
    state = tool.reduce(
      state,
      { type: 'typed', input: { field: 'length', value: 25, commit: true } },
      context,
    ).state
    const dx = state.string!.line.direction
    expect(state.string?.positions[1]).toBeCloseTo(25, 6)
    expect(dx.x).toBeCloseTo(Math.SQRT1_2, 6)
    expect(state.string?.witnessesMm[1]).toBeCloseTo(0, 6)
  })
})

describe('Measure Length (DI): removing a pick (DS-A3)', () => {
  const stringOfThree = (at: ReturnType<typeof setup>['at']) => [
    click(at({ x: 10, y: 20 }, ENDPOINT)),
    click(at({ x: 40, y: 20 }, ENDPOINT)),
    click(at({ x: 70, y: 35 }, ENDPOINT)),
  ]
  const threeCorners = () =>
    setup(markupHistory().document, corners({ x: 10, y: 20 }, { x: 40, y: 20 }, { x: 70, y: 35 }))

  it('removes a picked position, the neighbors closing up with their witness starts', () => {
    const { context, at } = threeCorners()
    const { state, errors, tool } = run(
      'measure-length',
      [...stringOfThree(at), click(at({ x: 40, y: 20 }, ENDPOINT))],
      context,
    )
    expect(errors).toEqual([])
    expect(state.phase).toBe('extend')
    expect(state.string?.positions).toEqual([0, expect.closeTo(60, 6)])
    expect(state.string?.witnessesMm).toEqual([0, expect.closeTo(15, 6)])
    expect(state.picks.map((p) => p.point.x)).toEqual([10, 70])
    const placed = tool.reduce(state, { type: 'enter' }, context).commit!
    expect(placed).toHaveLength(1)
    near(lengthGeometry(placed[0]).a, { x: 10, y: 20 })
    near(lengthGeometry(placed[0]).b, { x: 70, y: 20 })
  })

  it('keeps a step back in step after a removal', () => {
    const { context, at } = threeCorners()
    const { state, tool } = run(
      'measure-length',
      [...stringOfThree(at), click(at({ x: 10, y: 20 }, ENDPOINT))],
      context,
    )
    expect(state.picks.map((p) => p.point.x)).toEqual([40, 70])
    const back = tool.reduce(state, { type: 'step-back' }, context).state
    expect(back.phase).toBe('second')
    expect(back.string).toBeNull()
    expect(back.picks.map((p) => p.point.x)).toEqual([40])
  })

  it('shows the string without the position while the cursor rests on it', () => {
    const { context, at } = threeCorners()
    const { state, tool } = run(
      'measure-length',
      [...stringOfThree(at), move(at({ x: 40, y: 20 }, ENDPOINT))],
      context,
    )
    expect(tool.preview(state, context)!.drafts).toHaveLength(1)
    expect(state.string?.positions).toHaveLength(3)
  })

  it('returns to the second pick with two left, the other pick and its line staying', () => {
    const { context, at } = setup(markupHistory().document, drawing())
    const line = click(at({ x: 10, y: 10.2 }, NEAREST))
    const corner = click(at({ x: 50, y: 50 }, ENDPOINT))
    // The corner goes: the line stays the first pick.
    const a = run('measure-length', [line, corner, corner], context).state
    expect(a.phase).toBe('second')
    expect(a.string).toBeNull()
    expect(a.pageId).toBe('page-1')
    expect(a.picks).toHaveLength(1)
    near(a.picks[0].point, { x: 10, y: 10 })
    expect(a.picks[0].line).toEqual({ start: { x: 0, y: 10 }, end: { x: 50, y: 10 } })
    // The line goes: the corner is the first pick.
    const b = run('measure-length', [line, corner, line], context).state
    expect(b.phase).toBe('second')
    expect(b.picks).toHaveLength(1)
    near(b.picks[0].point, { x: 50, y: 50 })
    expect(b.picks[0].line).toBeNull()
  })

  it('refuses a continued string’s own witness, and removes this run’s picks', async () => {
    const { context, at } = setup()
    const document = await committed(
      run(
        'measure-length',
        [click(at({ x: 10, y: 20 })), click(at({ x: 40, y: 20 })), click(at({ x: 20, y: 30 }))],
        context,
      ).commits,
    )
    const placed = setup(document, corners({ x: 40, y: 20 }, { x: 70, y: 20 }))
    const tool = continueMeasureLengthTool(document, 'm1', 'end', memoryMeasureTypeMemory())!
    const begun = tool.begin(placed.context)
    const refused = tool.reduce(begun, click(placed.at({ x: 40, y: 20 }, ENDPOINT)), placed.context)
    expect(refused.error).toBe(MEASURE_DIMENSION_MESSAGES.continuedFloor)
    expect(refused.done).toBeUndefined()
    expect(refused.commit).toBeUndefined()
    expect(refused.state.string?.positions).toEqual([0])
    const added = tool.reduce(begun, click(placed.at({ x: 70, y: 20 }, ENDPOINT)), placed.context)
    expect(added.state.string?.positions).toHaveLength(2)
    const removed = tool.reduce(
      added.state,
      click(placed.at({ x: 70, y: 20 }, ENDPOINT)),
      placed.context,
    )
    expect(removed.state.phase).toBe('extend')
    expect(removed.state.string?.positions).toEqual([0])
    expect(removed.state.picks).toEqual([])
    expect(removed.done).toBeUndefined()
  })
})

describe('Measure Length (DI): aligning the dimension line', () => {
  /** A placed string from (10, 20) to (60, 20) with its line 15 mm above (y 35). */
  async function placedString() {
    const { context, at } = setup()
    const { commits } = run(
      'measure-length',
      [click(at({ x: 10, y: 20 })), click(at({ x: 60, y: 20 })), click(at({ x: 30, y: 35 }))],
      context,
    )
    return committed(commits)
  }

  it('snaps the line onto a parallel dimension of the page near the cursor, wherever it is', async () => {
    const { context, at } = setup(await placedString())
    let n = 0
    context.newId = () => `t${++n}`
    const { commits, state } = run(
      'measure-length',
      [click(at({ x: 120, y: 25 })), click(at({ x: 160, y: 25 })), move(at({ x: 140, y: 35.5 }))],
      context,
    )
    expect(state.string?.offsetMm).toBeCloseTo(10, 6)
    expect(state.hover?.snapLabel).toBe(DIMENSION_ALIGNED_LABEL)
    // The guide runs on the shared line from the placed dimension to the new string.
    const guide = state.hover?.guides.at(-1)
    expect(guide?.kind).toBe('alignment')
    near(guide!.start, { x: 10, y: 35 })
    near(guide!.end, { x: 160, y: 35 })
    const placed = run(
      'measure-length',
      [click(at({ x: 120, y: 25 })), click(at({ x: 160, y: 25 })), click(at({ x: 140, y: 35.5 }))],
      context,
    ).commits
    expect(lengthGeometry(placed[0]).offsetMm).toBeCloseTo(10, 6)
    expect(commits).toHaveLength(0)
  })

  it('keeps the cursor’s offset with Alt, past the radius and for a line that is not parallel', async () => {
    const { context, at } = setup(await placedString())
    let n = 0
    context.newId = () => `t${++n}`
    const offsetOf = (events: PdfToolEvent[]) =>
      lengthGeometry(run('measure-length', events, context).commits[0]).offsetMm
    const first = click(at({ x: 120, y: 25 }))
    expect(
      offsetOf([
        first,
        click(at({ x: 160, y: 25 })),
        { type: 'click', pointer: { ...at({ x: 140, y: 35.5 }), alt: true } },
      ]),
    ).toBeCloseTo(10.5, 6)
    expect(
      offsetOf([first, click(at({ x: 160, y: 25 })), click(at({ x: 140, y: 37 }))]),
    ).toBeCloseTo(12, 6)
    // A vertical string: the placed dimension's start (10, 35) lies 110 mm to its side, but its
    // line is not parallel, so a cursor 109.7 mm off keeps its offset.
    expect(
      offsetOf([first, click(at({ x: 120, y: 5 })), click(at({ x: 10.3, y: 15 }))]),
    ).toBeCloseTo(-109.7, 6)
  })

  it('aligns to the PDF’s printed dimension lines at any zoom, but not to short ticks', () => {
    const segments = [
      // A printed dimension line at y 40 and a 1 mm tick at y 30.
      { a: { x: 200, y: 40 }, b: { x: 260, y: 40 } },
      { a: { x: 230, y: 30 }, b: { x: 231, y: 30 } },
    ]
    const printed: PdfSnapContent = {
      ...content(segments),
      snapClasses: () => Uint8Array.from([SNAP_CLASS.dimension, SNAP_CLASS.dimension]),
      lineworkOptions: () => ({ ...DEFAULT_PDF_LINEWORK_SNAP_OPTIONS, snapToAnnotation: 'never' }),
    }
    const { context, at } = setup(markupHistory().document, printed)
    const offsetAt = (y: number) =>
      lengthGeometry(
        run(
          'measure-length',
          [click(at({ x: 10, y: 20 })), click(at({ x: 60, y: 20 })), click(at({ x: 30, y }))],
          context,
        ).commits[0],
      ).offsetMm
    expect(offsetAt(40.5)).toBeCloseTo(20, 6)
    expect(offsetAt(30.3)).toBeCloseTo(10.3, 6)
  })

  it('stacks the line one Snap distance beside a dimension whose span overlaps (DLS8)', async () => {
    const { context, at } = setup(await placedString())
    let n = 0
    context.newId = () => `t${++n}`
    const { typeId } = run('measure-length', [click(at({ x: 20, y: 25 }))], context).state
    const row = 35 + pdfDimensionSnapDistanceMm(context.document, typeId)
    const { state } = run(
      'measure-length',
      [click(at({ x: 20, y: 25 })), click(at({ x: 50, y: 25 })), move(at({ x: 30, y: row + 0.3 }))],
      context,
    )
    expect(state.string?.offsetMm).toBeCloseTo(row - 25, 6)
    expect(state.hover?.snapLabel).toBe(DIMENSION_ROW_SNAP_LABEL)
    // The guide on the row covers both spans; the tie before it runs across from the line at y 35.
    const guides = state.hover!.guides
    near(guides.at(-1)!.start, { x: 10, y: row })
    near(guides.at(-1)!.end, { x: 60, y: row })
    expect(guides.at(-2)!.start.y).toBeCloseTo(35, 6)
    expect(guides.at(-2)!.end.y).toBeCloseTo(row, 6)
    // A string beside but not overlapping gets no row there.
    const apart = run(
      'measure-length',
      [
        click(at({ x: 120, y: 25 })),
        click(at({ x: 160, y: 25 })),
        click(at({ x: 140, y: row + 0.3 })),
      ],
      context,
    ).commits
    expect(lengthGeometry(apart[0]).offsetMm).toBeCloseTo(row + 0.3 - 25, 6)
  })
})

describe('Measure Length (DI): parallel references', () => {
  it('measures square between two parallel lines of the linework', () => {
    const { context, at } = setup(markupHistory().document, drawing())
    const { commits } = run(
      'measure-length',
      [
        click(at({ x: 10, y: 10.2 }, NEAREST)),
        click(at({ x: 35, y: 49.8 }, NEAREST)),
        click(at({ x: 0, y: 30 }, FREE)),
      ],
      context,
    )
    expect(commits).toHaveLength(1)
    const g = lengthGeometry(commits[0])
    near(g.a, { x: 10, y: 10 })
    near(g.b, { x: 10, y: 50 })
  })

  it('measures point to point when the second line is not parallel', () => {
    const { context, at } = setup(markupHistory().document, drawing())
    const { commits } = run(
      'measure-length',
      [
        click(at({ x: 10, y: 10.2 }, NEAREST)),
        // On the 45° line through (30, 10) and (70, 50).
        click(at({ x: 50.1, y: 30 }, NEAREST)),
        click(at({ x: 0, y: 40 }, FREE)),
      ],
      context,
    )
    const g = lengthGeometry(commits[0])
    near(g.a, { x: 10, y: 10 })
    near(g.b, { x: 50.05, y: 30.05 }, 3)
  })
})

// ── Angle ────────────────────────────────────────────────────────────────────────────────────

describe('Measure Angle (DI)', () => {
  it('measures the angle between two lines on the side the cursor is on', async () => {
    const { context, at } = setup(markupHistory().document, drawing())
    const { commits } = run(
      'measure-angle',
      [
        click(at({ x: 45, y: 10.2 }, NEAREST)),
        click(at({ x: 50.1, y: 30 }, NEAREST)),
        click(at({ x: 50, y: 15 }, FREE)),
      ],
      context,
    )
    expect(commits).toHaveLength(1)
    const document = await committed(commits)
    const markup = document.records.markups[0] as PdfMarkupOfKind<'measure-angle'>
    near(markup.geometry.vertex, { x: 30, y: 10 })
    expect(markup.geometry.radiusMm).toBeCloseTo(Math.hypot(20, 5), 6)
    expect(measureValue(document, markup).text.main).toBe('45.0°')
    // The other side of the first line: the supplementary angle.
    const other = run(
      'measure-angle',
      [
        click(at({ x: 45, y: 10.2 }, NEAREST)),
        click(at({ x: 50.1, y: 30 }, NEAREST)),
        click(at({ x: 10, y: 15 }, FREE)),
      ],
      context,
    )
    const otherDocument = await committed(other.commits)
    expect(
      measureValue(
        otherDocument,
        otherDocument.records.markups[0] as PdfMarkupOfKind<'measure-angle'>,
      ).text.main,
    ).toBe('135.0°')
  })

  it('refuses a parallel second line and measures three points', async () => {
    const { context, at } = setup(markupHistory().document, drawing())
    const refused = run(
      'measure-angle',
      [click(at({ x: 10, y: 10.2 }, NEAREST)), click(at({ x: 10, y: 49.8 }, NEAREST))],
      context,
    )
    expect(refused.errors).toEqual([MEASURE_DIMENSION_MESSAGES.parallel])
    const free = setup()
    const { commits } = run(
      'measure-angle',
      [
        click(free.at({ x: 60, y: 100 })),
        click(free.at({ x: 100, y: 100 })),
        click(free.at({ x: 100, y: 140 })),
        click(free.at({ x: 110, y: 110 })),
      ],
      free.context,
    )
    const document = await committed(commits)
    const markup = document.records.markups[0] as PdfMarkupOfKind<'measure-angle'>
    expect(measureValue(document, markup).text.main).toBe('90.0°')
  })
})

// ── Radius, Diameter, Arc length ─────────────────────────────────────────────────────────────

describe('Measure Radius, Diameter and Arc length (DI)', () => {
  it('takes the radius from an arc of the linework and the leader from the cursor', async () => {
    const { context, at } = setup(markupHistory().document, drawing())
    const { commits } = run(
      'measure-radius',
      [click(at({ x: 120.3, y: 100 }, FREE)), click(at({ x: 130, y: 130 }, FREE))],
      context,
    )
    expect(commits).toHaveLength(1)
    const document = await committed(commits)
    const markup = document.records.markups[0] as PdfMarkupOfKind<'measure-radius'>
    near(markup.geometry.center, { x: 100, y: 100 })
    expect(markup.geometry.radiusMm).toBeCloseTo(20, 6)
    expect(markup.geometry.angleDeg).toBeCloseTo(45, 6)
  })

  it('measures a diameter and an arc length from three points on the arc', async () => {
    const { context, at } = setup()
    const diameter = run(
      'measure-diameter',
      [
        click(at({ x: 100, y: 120 })),
        click(at({ x: 120, y: 100 })),
        click(at({ x: 100, y: 80 })),
        click(at({ x: 80, y: 100 })),
      ],
      context,
    )
    const g = (diameter.commits[0] as Extract<PdfMarkupDraft, { kind: 'measure-diameter' }>)
      .geometry
    near(g.center, { x: 100, y: 100 })
    expect(g.radiusMm).toBeCloseTo(20, 6)
    expect(g.angleDeg).toBeCloseTo(180, 6)
    const arc = run(
      'measure-arc-length',
      [
        click(at({ x: 100, y: 120 })),
        click(at({ x: 120, y: 100 })),
        click(at({ x: 100, y: 80 })),
        click(at({ x: 130, y: 100 })),
      ],
      context,
    )
    const document = await committed(arc.commits)
    const markup = document.records.markups[0] as PdfMarkupOfKind<'measure-arc-length'>
    expect(markup.geometry.sweepDeg).toBeCloseTo(180, 6)
    expect(markup.geometry.offsetMm).toBeCloseTo(10, 6)
    expect(measureValue(document, markup).paper.lengthMm).toBeCloseTo(20 * Math.PI, 6)
    const onLine = run(
      'measure-radius',
      [click(at({ x: 10, y: 10 })), click(at({ x: 20, y: 10 })), click(at({ x: 30, y: 10 }))],
      context,
    )
    expect(onLine.errors).toEqual([MEASURE_DIMENSION_MESSAGES.onLine])
  })

  it('finds the circle through three points', () => {
    const arc = arcThroughPoints({ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 })!
    near(arc.center, { x: 0, y: 0 })
    expect(arc.radiusMm).toBeCloseTo(1, 9)
    expect(arc.sweep).toBeCloseTo(Math.PI, 9)
    expect(arcThroughPoints({ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 })).toBeNull()
  })
})

// ── Kind and Type fields, remembered types ───────────────────────────────────────────────────

describe('Measure tool: Kind, Type and remembered types', () => {
  it('clears the picks on a change of Kind and starts with the kind’s remembered type', () => {
    const document = markupHistory().document
    document.records.measurementTypes.push({
      ...structuredClone(
        document.records.measurementTypes.find((t) => t.id === 'default-measure-angle')!,
      ),
      id: 'roof-pitch',
      name: 'Roof pitch',
    })
    const memory = memoryMeasureTypeMemory({
      documents: { 'doc-1': { 'measure-angle': 'roof-pitch', 'measure-radius': 'gone' } },
    })
    expect(measureToolTypeId(document, 'measure-angle', memory)).toBe('roof-pitch')
    expect(measureToolTypeId(document, 'measure-radius', memory)).toBe('default-measure-radius')
    const { context, at } = setup(document)
    const { state } = run(
      'measure-length',
      [
        click(at({ x: 10, y: 20 })),
        { type: 'typed', input: { field: MEASURE_KIND_FIELD, value: 'measure-angle' } },
      ],
      context,
      memory,
    )
    expect(state.kind).toBe('measure-angle')
    expect(state.phase).toBe('first')
    expect(state.typeId).toBe('roof-pitch')
    expect(memory.lastDimensionKind()).toBe('measure-angle')
    // Another kind's type is refused; the kind's own is taken.
    const tool = createMeasureDimensionTool({ memory })
    expect(
      tool.reduce(
        state,
        { type: 'typed', input: { field: MEASURE_TYPE_FIELD, value: 'default-measure-length' } },
        context,
      ).state.typeId,
    ).toBe('roof-pitch')
    // `DI` starts in the Kind it last measured.
    expect(tool.begin(context).kind).toBe('measure-angle')
  })

  it('remembers the type of a commit per document, except in a Create Similar run', () => {
    const { context, at } = setup()
    const memory = memoryMeasureTypeMemory()
    run(
      'measure-length',
      [click(at({ x: 10, y: 20 })), click(at({ x: 60, y: 20 })), click(at({ x: 30, y: 35 }))],
      context,
      memory,
    )
    expect(memory.read('doc-1', 'measure-length')).toBe('default-measure-length')
    const similar = memoryMeasureTypeMemory()
    const tool = createMeasureDimensionTool({
      kind: 'measure-length',
      typeId: 'default-measure-length',
      overrides: { subject: 'Wall' },
      remember: false,
      memory: similar,
    })
    let state = tool.begin(context)
    expect(state.overrides).toEqual({ subject: 'Wall' })
    for (const event of [
      click(at({ x: 10, y: 20 })),
      click(at({ x: 60, y: 20 })),
      click(at({ x: 30, y: 35 })),
    ]) {
      const step = tool.reduce(state, event, context)
      if (step.commit) expect(step.commit[0].subject).toBe('Wall')
      state = step.state
    }
    expect(similar.read('doc-1', 'measure-length')).toBeNull()
  })

  it('lists `DI` and one tool per kind for the app', () => {
    expect(PDF_MEASURE_DIMENSION_TOOL_DESCRIPTORS.map((d) => [d.id, d.chord])).toEqual([
      ['pdf-measure', 'DI'],
      ['pdf-measure-length', null],
      ['pdf-measure-angle', null],
      ['pdf-measure-radius', null],
      ['pdf-measure-diameter', null],
      ['pdf-measure-arc-length', null],
    ])
  })

  it('previews the measurement and a length badge while drawing', () => {
    const { context, at } = setup()
    const tool = createMeasureDimensionTool({
      kind: 'measure-length',
      memory: memoryMeasureTypeMemory(),
    })
    let state = tool.begin(context)
    for (const event of [click(at({ x: 10, y: 20 })), move(at({ x: 40, y: 20 }))])
      state = tool.reduce(state, event, context).state
    const preview = tool.preview(state, context)!
    expect(preview.drafts.map((d) => d.kind)).toEqual(['measure-length'])
    expect(preview.measurements[0]).toMatchObject({ field: 'length', value: 30 })
    expect(tool.statusRow!(state, context, preview).prompt).toContain('not calibrated')
  })
})

// ── Grips ────────────────────────────────────────────────────────────────────────────────────

describe('Measure grips', () => {
  async function stringDocument() {
    const { context, at } = setup(markupHistory().document, corners({ x: 70, y: 20 }))
    const { commits } = run(
      'measure-length',
      [
        click(at({ x: 10, y: 20 })),
        click(at({ x: 40, y: 20 })),
        click(at({ x: 70, y: 20 }, ENDPOINT)),
        click(at({ x: 50, y: 30 })),
      ],
      context,
    )
    return committed(commits)
  }

  it('moves a shared witness of a string along its line, in both segments', async () => {
    const document = await stringDocument()
    const m1 = document.records.markups[0]
    const grips = measureDimensionGrips(document, m1)
    expect(grips.map((g) => g.key)).toEqual(['witness-0', 'witness-1', 'witness-2', 'line'])
    const edited = measureDimensionGripEdit(document, m1, 'witness-1', { x: 30, y: 25 })!
    expect(edited).toHaveLength(2)
    const [a, b] = edited as PdfMarkupOfKind<'measure-length'>[]
    near(a.geometry.b, { x: 30, y: 20 })
    near(b.geometry.a, { x: 30, y: 20 })
    // Past the neighbour: refused.
    expect(measureDimensionGripEdit(document, m1, 'witness-1', { x: 80, y: 20 })).toBeNull()
  })

  it('drags the dimension line of the whole string', async () => {
    const document = await stringDocument()
    const m2 = document.records.markups[1]
    const edited = measureDimensionGripEdit(document, m2, 'line', { x: 0, y: 5 })!
    expect(edited.map((m) => (m as PdfMarkupOfKind<'measure-length'>).geometry.offsetMm)).toEqual([
      expect.closeTo(-15, 6),
      expect.closeTo(-15, 6),
    ])
  })

  it('changes a radius by its radius grip and moves it by its center', () => {
    const document = markupHistory().document
    const radius = createMeasurementMarkup(
      document,
      {
        kind: 'measure-radius',
        pageId: 'page-1',
        geometry: { center: { x: 100, y: 100 }, radiusMm: 20, angleDeg: 0 },
        author: 'Ann',
      },
      () => 'r1',
    ) as PdfMarkup
    document.records.markups.push(radius)
    const grips = measureDimensionGrips(document, radius)
    expect(grips.map((g) => g.key)).toEqual(['center', 'radius'])
    near(grips[1].point, { x: 120, y: 100 })
    const [edited] = measureDimensionGripEdit(document, radius, 'radius', { x: 100, y: 130 })!
    expect((edited as PdfMarkupOfKind<'measure-radius'>).geometry).toMatchObject({
      radiusMm: expect.closeTo(30, 6),
      angleDeg: expect.closeTo(90, 6),
    })
    const [moved] = measureDimensionGripEdit(document, radius, 'center', { x: 90, y: 90 })!
    near((moved as PdfMarkupOfKind<'measure-radius'>).geometry.center, { x: 90, y: 90 })
    expect(measureDimensionGrips(document, { ...radius, locked: true })).toEqual([])
  })
})

describe('Measure (DI): the red and green buttons (tool-finish-button.md, TF-2)', () => {
  const buttons = (
    tool: ReturnType<typeof createMeasureDimensionTool>,
    state: MeasureDimensionState,
    context: PdfToolContext,
  ) => {
    const row = tool.statusRow!(state, context, null)
    return {
      red: { text: row.cancel?.text, command: row.cancel?.command },
      green: {
        text: row.accept?.text,
        command: row.accept?.command,
        refused: row.accept?.disabledReason,
      },
    }
  }
  const DONE = { text: 'Done', command: { run: 'end' }, refused: undefined }

  it('reads Cancel and Done at the first pick; Enter ends the tool', () => {
    const { context } = setup()
    const { state, tool } = run('measure-length', [], context)
    expect(buttons(tool, state, context)).toEqual({
      red: { text: 'Cancel', command: { run: 'end' } },
      green: DONE,
    })
    expect(tool.statusRow!(state, context, null).accept?.label).toBe(
      'Done: leave the linear dimension tool',
    )
    const step = tool.reduce(state, { type: 'enter' }, context)
    expect(step.done).toBe(true)
    expect(step.commit).toBeUndefined()
  })

  it('keeps Done with a pick that cannot be placed yet; the red drops it and the tool stays', () => {
    const { context, at } = setup()
    const one = run('measure-length', [click(at({ x: 10, y: 20 }))], context)
    expect(buttons(one.tool, one.state, context)).toEqual({
      red: { text: 'Discard corner', command: { run: 'drop-draft' } },
      green: DONE,
    })
    const dropped = one.tool.reduce(one.state, { type: 'drop-draft' }, context)
    expect(dropped.done).toBeUndefined()
    expect(dropped.state.phase).toBe('first')
    const entered = one.tool.reduce(one.state, { type: 'enter' }, context)
    expect(entered.done).toBe(true)
    expect(entered.commit).toBeUndefined()
    // Two of an Angle's three points: Discard points.
    const two = run(
      'measure-angle',
      [click(at({ x: 40, y: 20 })), click(at({ x: 10, y: 20 }))],
      context,
    )
    expect(two.state.phase).toBe('third')
    expect(buttons(two.tool, two.state, context).red.text).toBe('Discard points')
    expect(buttons(two.tool, two.state, context).green).toEqual(DONE)
  })

  it('reads Finish dimension once Enter places it; Discard points drops the string unsaved', () => {
    const { context, at } = setup()
    const placing = run(
      'measure-length',
      [click(at({ x: 10, y: 20 })), click(at({ x: 60, y: 20 }))],
      context,
    )
    expect(placing.state.phase).toBe('extend')
    expect(buttons(placing.tool, placing.state, context)).toEqual({
      red: { text: 'Discard points', command: { run: 'drop-draft' } },
      green: {
        text: 'Finish dimension',
        command: { run: 'enter', focus: true },
        refused: undefined,
      },
    })
    const saved = placing.tool.reduce(placing.state, { type: 'enter' }, context)
    expect(saved.commit).toHaveLength(1)
    expect(saved.done).toBeUndefined()
    const dropped = placing.tool.reduce(placing.state, { type: 'drop-draft' }, context)
    expect(dropped.commit).toBeUndefined()
    expect(dropped.done).toBeUndefined()
    expect(placing.tool.busy(dropped.state)).toBe(false)
  })

  it('drops a continued string’s own picks back to its witness, the tool still continuing', async () => {
    const { context, at } = setup()
    const first = run(
      'measure-length',
      [click(at({ x: 10, y: 20 })), click(at({ x: 40, y: 20 })), click(at({ x: 30, y: 30 }))],
      context,
    )
    const document = await committed(first.commits)
    const tool = continueMeasureLengthTool(document, 'm1', 'end')!
    const continued = setup(document, corners({ x: 70, y: 20 }))
    const state = tool.begin(continued.context)
    expect(buttons(tool, state, continued.context).green.text).toBe('Done')
    const picked = tool.reduce(
      state,
      click(continued.at({ x: 70, y: 20 }, ENDPOINT)),
      continued.context,
    ).state
    expect(buttons(tool, picked, continued.context).green.text).toBe('Finish dimension')
    const dropped = tool.reduce(picked, { type: 'drop-draft' }, continued.context)
    expect(dropped.done).toBeUndefined()
    expect(dropped.state.string?.positions).toEqual(state.string?.positions)
    expect(dropped.state.string?.locked).toBe(true)
  })
})

describe('the bar’s Kind gallery (gallery-picker.md, Tier 2)', () => {
  it('draws each kind with a picture of the builder Dimension tool', () => {
    const document = markupHistory().document
    const state = { kind: 'measure-length', typeId: null } as unknown as MeasureDimensionState
    const [kind] = measureDimensionFields(state, document)
    if (kind?.kind !== 'choice') throw new Error('Kind is a choice field')
    expect(kind.as).toBe('gallery')
    for (const option of kind.options)
      expect(galleryPicture(option.picture), option.value).toBeDefined()
  })
})
