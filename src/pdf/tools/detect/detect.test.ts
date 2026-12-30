/**
 * The shared layer on hosts that are not the chain measure tools: a bare sketch session as Edit
 * sketch and Polygon will be, and the chain shapes' reducer as polyline and cloud will be. Linear,
 * Area, Perimeter and Continue are `linear-detect.test.ts`.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { markupHistory } from '../../commands/test-fixtures'
import { beamSetOf } from '../../drawing/beam-edges'
import { DrawnPage } from '../../drawing/test-fixtures'
import {
  beginPdfSketch,
  type PdfSketchState,
  reducePdfSketch,
} from '../../measure/sketch/sketch-session'
import { createCalibration, defaultMeasureFormat } from '../../model/factory'
import type { PdfDocument } from '../../model/document'
import { pageToStack, stackPages } from '../../view/page-layout'
import {
  memoryMarkupStyleDefaults,
  PDF_MOD_KEY_FIELD,
  PDF_TAB_FIELD,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolStep,
} from '../common'
import type { DetectFollowOption } from '../measure/chain/detect-follow-option'
import {
  beamHitIn,
  memoryLinearDetect,
  type PdfLinearDetectMemory,
} from '../measure/chain/linear-detect'
import type { PdfLineFollow } from '../measure/chain/line-follow'
import { followOf } from '../measure/chain/line-follow-fixtures'
import {
  beginChainShape,
  chainShapeBusy,
  type ChainShapeKind,
  type ChainShapeState,
  reduceChainShape,
} from '../shapes/chain-shapes'
import {
  beginDetection,
  clickRunDetectHost,
  DETECT_OPTION_FIELD,
  type DetectHost,
  detectOptionOf,
  detectSwitchField,
  detectPrompt,
  detectTakesModClick,
  detectTakesTab,
  type DetectState,
  LINEAR_DETECT_FIELD,
  placedOnChainTool,
  reduceWithDetect,
  rememberedDetection,
  sessionDetectHost,
} from './index'

const STYLE = memoryMarkupStyleDefaults().read('polygon')

function contextOf(): PdfToolContext {
  const document: PdfDocument = structuredClone(markupHistory().document)
  document.records.calibrations.push(
    createCalibration(
      {
        pageId: 'page-1',
        ratio: 50,
        source: { kind: 'preset', presetId: 'fifty' },
        format: defaultMeasureFormat('metric'),
      },
      () => 'scale-1',
    ),
  )
  let n = 0
  return {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `v${++n}`,
  }
}

const RING: [number, number][] = [
  [50, 50],
  [60, 50],
  [60, 60],
  [50, 60],
]
const [NW, NE, SE, SW] = RING.map(([x, y]) => ({ x, y }))
const column = followOf(new DrawnPage().line(RING, { widthMm: 0.5 }, true).fill([RING]).linework())

/** A host's run driven by pointer events, as `linear-detect.test.ts`'s `drawing`. */
function driven<S extends { detection: DetectState }>(
  host: DetectHost<S>,
  start: S,
  context: PdfToolContext,
) {
  let state = start
  const steps: PdfToolStep<S>[] = []
  const pointer = (p: Point2, mod = false) => ({
    stack: pageToStack(context.stack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    snap: { ...DEFAULT_SNAP_SETTINGS, master: false },
    ...(mod ? { mod: true } : {}),
  })
  const send = (event: PdfToolEvent) => {
    const step = reduceWithDetect(host, state, event, context)
    state = step.state
    steps.push(step)
    return step
  }
  const move = (p: Point2) => send({ type: 'move', pointer: pointer(p) })
  return {
    send,
    steps,
    state: () => state,
    line: () => (host.line(state)?.vertices ?? []).map(({ x, y }) => ({ x, y })),
    helper: () => state.detection.route?.ahead?.points ?? null,
    move,
    click: (p: Point2, mod = false) => {
      send({ type: 'move', pointer: pointer(p, mod) })
      return send({ type: 'click', pointer: pointer(p, mod), detail: 1, presses: 1 })
    },
    /** The cursor along a straight line, in `count` steps. */
    sweep: (a: Point2, b: Point2, count = 10) => {
      for (let i = 1; i <= count; i++)
        move({ x: a.x + ((b.x - a.x) * i) / count, y: a.y + ((b.y - a.y) * i) / count })
    },
    tab: () => send({ type: 'typed', input: { field: PDF_TAB_FIELD, value: true } }),
    stepBack: () => send({ type: 'step-back' }),
  }
}

/** A host with nothing but a sketch session, as Edit sketch: a close saves nothing (S6). */
interface SessionState {
  sketch: PdfSketchState
  detection: DetectState
  error: string
  band?: boolean
}

function sessionRun(
  options: {
    kind?: 'polygon' | 'measure-polylength'
    stops?: Point2[]
    beam?: DetectHost<SessionState>['beam']
    page?: ReturnType<typeof followOf>
    follow?: PdfLineFollow
    memory?: PdfLinearDetectMemory
  } = {},
) {
  const context = contextOf()
  const kind = options.kind ?? 'polygon'
  const page = options.page ?? column
  const host = sessionDetectHost<SessionState>({
    detection: (state) => state.detection,
    withDetection: (state, detection) => ({ ...state, detection }),
    outline: () => kind === 'polygon',
    style: () => STYLE,
    follow: options.follow ?? (() => page),
    ...(options.memory ? { memory: options.memory } : {}),
    ...(options.stops ? { stopPoints: () => options.stops ?? [] } : {}),
    ...(options.beam ? { beam: options.beam } : {}),
    session: (state) => state.sketch,
    withSession: (state, sketch, error) => ({
      ...state,
      sketch,
      ...(error === undefined ? {} : { error }),
    }),
    reduce: (state, event, stepContext) => {
      const step = reducePdfSketch(state.sketch, event, stepContext)
      return {
        state: { ...state, sketch: step.state, error: step.error ?? '' },
        ...(step.error ? { error: step.error } : {}),
      }
    },
  })
  const start: SessionState = {
    sketch: beginPdfSketch({
      kind,
      markupId: null,
      pageId: null,
      original: null,
      style: STYLE,
      chains: [],
      tool: 'chain',
    }),
    detection: options.memory ? rememberedDetection(options.memory) : beginDetection({ on: true }),
    error: '',
  }
  return { host, run: driven(host, start, context), context }
}

/** A host on the chain shapes' own reducer, as polyline and cloud: nothing of theirs changed. */
type ShapeState = ChainShapeState & { detection: DetectState }

function shapeRun(kind: ChainShapeKind, stops?: Point2[]) {
  const context = contextOf()
  const host = clickRunDetectHost<ShapeState>({
    detection: (state) => state.detection,
    withDetection: (state, detection) => ({ ...state, detection }),
    outline: (state) => state.kind === 'cloud' || state.kind === 'polygon',
    style: (state) => state.style,
    follow: () => column,
    ...(stops ? { stopPoints: () => stops } : {}),
    chain: (state) => state.sketch,
    pageId: (state) => state.pageId,
    drawsLine: (state) => !state.arc,
    closesByClick: kind === 'cloud' || kind === 'polygon',
    place: (state, points, stepContext) => ({
      ...state,
      sketch: placedOnChainTool(state.sketch, points, stepContext.newId!),
      removed: [],
      error: '',
    }),
    reduce: (state, event, stepContext) =>
      reduceChainShape(state, event, stepContext) as PdfToolStep<ShapeState>,
    stepBack: (state, stepContext) =>
      reduceChainShape(state, { type: 'step-back' }, stepContext) as PdfToolStep<ShapeState>,
  })
  const start: ShapeState = {
    ...beginChainShape(kind, context),
    detection: beginDetection({ on: true }),
  }
  return { host, run: driven(host, start, context) }
}

describe('Detect in a bare sketch session (DF32, DF33)', () => {
  it('shows the helper in the Line, takes one line a Tab and steps back a whole commit', () => {
    const { host, run } = sessionRun()
    run.click(SW)
    run.sweep(SW, { x: 55, y: 60 })
    expect(run.helper()).toEqual([SW, SE])
    expect(detectTakesTab(host, run.state())).toBe(true)
    expect(detectPrompt(host, run.state())).toMatch(/Tab takes the faint line/)
    const tab = run.tab()
    expect(tab.reveal).toEqual({ pageId: 'page-1', point: SE })
    expect(run.line()).toEqual([SW, SE])
    expect(run.helper()).toEqual([SE, NE])
    expect(run.state().detection.ghost).toBeTruthy()
    run.tab()
    expect(run.line()).toEqual([SW, SE, NE])
    // ⌘/Ctrl-click: the rest, one commit, and it closes through the host's own step.
    run.click(NE, true)
    expect(run.state().sketch.machine.session?.chains).toHaveLength(1)
    expect(run.state().sketch.machine.session?.chains[0].closed).toBe(true)
    expect(run.state().sketch.machine.session?.chains[0].vertices).toHaveLength(4)
  })

  it('a step back takes a ⌘/Ctrl-click’s commit whole (DF25)', () => {
    const { run } = sessionRun({ kind: 'measure-polylength' })
    run.click(SW)
    run.sweep(SW, { x: 55, y: 60 })
    run.tab()
    expect(run.line()).toEqual([SW, SE])
    run.click({ x: 60, y: 55 }, true)
    expect(run.line()).toEqual([SW, SE, NE, NW, SW])
    run.stepBack()
    expect(run.line()).toEqual([SW, SE])
  })

  it('previews with the key held and the click takes what showed', () => {
    const { host, run } = sessionRun()
    run.click(SW)
    run.sweep(SW, { x: 55, y: 60 })
    run.send({ type: 'typed', input: { field: PDF_MOD_KEY_FIELD, value: true } })
    const preview = run.state().detection.loopPreview
    expect(preview?.stop).toBe('closes')
    expect(detectPrompt(host, run.state())).toContain(preview?.text ?? 'none')
    run.click({ x: 55, y: 60 }, true)
    expect(run.state().sketch.machine.session?.chains[0].closed).toBe(true)
  })

  it('the switch turns it off', () => {
    const { host, run } = sessionRun()
    run.click(SW)
    run.send({ type: 'typed', input: { field: LINEAR_DETECT_FIELD, value: false } })
    run.sweep(SW, { x: 55, y: 60 })
    expect(run.helper()).toBeNull()
    expect(detectTakesModClick(host, run.state())).toBe(false)
    expect(detectSwitchField({ on: false })).toMatchObject({
      field: LINEAR_DETECT_FIELD,
      on: false,
    })
  })
})

describe("Detect's options (pdf-detect-options.md, DO3, DO4, DO7, DO8)", () => {
  /** A `follow` that records the option of every query. */
  const capturing = () => {
    const options: (DetectFollowOption | undefined)[] = []
    const follow: PdfLineFollow = ({ option }) => {
      options.push(option)
      return column
    }
    return { follow, options }
  }
  const pick = (option: unknown) =>
    ({ type: 'typed', input: { field: DETECT_OPTION_FIELD, value: option } }) as PdfToolEvent

  it('remembers Follow line by default, and the option alongside the switch (DO7, DO8)', () => {
    const memory = memoryLinearDetect()
    expect(memory.option()).toBe('line')
    memory.setOption('shapes')
    expect(memory.option()).toBe('shapes')
    expect(memoryLinearDetect(false, 'outline').option()).toBe('outline')
    expect(rememberedDetection(memory)).toEqual({ on: true, option: 'shapes' })
    expect(rememberedDetection(memoryLinearDetect(false))).toEqual({ on: false })
    expect(rememberedDetection(null, { sweep: true })).toEqual({ on: true, sweep: true })
    expect(detectOptionOf({})).toBe('line')
  })

  it('draws as a split field: the switch, the chosen option and the four options (DO4)', () => {
    const field = detectSwitchField({ on: true, option: 'outline' }, true)
    expect(field).toMatchObject({
      kind: 'detect',
      field: LINEAR_DETECT_FIELD,
      optionField: DETECT_OPTION_FIELD,
      label: 'Detect',
      on: true,
      option: 'outline',
    })
    if (field.kind !== 'detect') throw new Error('not the detect field')
    expect(field.tooltip).toMatch(/pair of drawn lines/)
    expect(field.choices.map((choice) => choice.label)).toEqual([
      'Follow line',
      'Outline',
      'Between shapes',
      'Every junction',
    ])
    expect(field.choices[1]?.description).toBe('Around the edge of a filled or hatched shape')
    expect(detectSwitchField({ on: false })).toMatchObject({ on: false, option: 'line' })
  })

  it('a pick sets the option, remembers it and turns Detect on; anything else is ignored', () => {
    const memory = memoryLinearDetect(false)
    const { run } = sessionRun({ memory })
    expect(run.state().detection.on).toBe(false)
    run.send(pick('junction'))
    expect(run.state().detection).toMatchObject({ on: true, option: 'junction' })
    expect(memory.get()).toBe(true)
    expect(memory.option()).toBe('junction')
    run.send(pick('sideways'))
    expect(run.state().detection.option).toBe('junction')
    expect(memory.option()).toBe('junction')
    // The switch keeps its meaning: off leaves the option as it is.
    run.send({ type: 'typed', input: { field: LINEAR_DETECT_FIELD, value: false } })
    expect(run.state().detection).toMatchObject({ on: false, option: 'junction' })
    expect(memory.option()).toBe('junction')
  })

  it('passes the option to every walk and works the helper out again at once on a pick', () => {
    const { follow, options } = capturing()
    const { run } = sessionRun({ follow })
    run.click(SW)
    run.sweep(SW, { x: 55, y: 60 })
    expect(run.helper()).toEqual([SW, SE])
    expect(options.length).toBeGreaterThan(0)
    expect(new Set(options)).toEqual(new Set(['line']))
    options.length = 0
    // No move after the pick: the helper comes back from the last pointer, on the new option.
    run.send(pick('outline'))
    expect(options.length).toBeGreaterThan(0)
    expect(run.helper()).toEqual([SW, SE])
    // Tab's walk on from the end asks with it too.
    run.tab()
    expect(run.line()).toEqual([SW, SE])
    expect(new Set(options)).toEqual(new Set(['outline']))
  })

  it('a pick drops the ⌘/Ctrl preview worked out for the old option', () => {
    const { run } = sessionRun()
    run.click(SW)
    run.sweep(SW, { x: 55, y: 60 })
    run.send({ type: 'typed', input: { field: PDF_MOD_KEY_FIELD, value: true } })
    const before = run.state().detection.loopPreview
    expect(before).toBeTruthy()
    run.send(pick('shapes'))
    expect(run.state().detection.loopCache).not.toBe(before)
  })
})

describe('stop points in the session (DF34)', () => {
  const stop = { x: 60, y: 55 }

  it('ends the helper on the point and reports it as an open end', () => {
    const { host, run } = sessionRun({ stops: [stop] })
    run.click(SW)
    run.sweep(SW, { x: 55, y: 60 })
    expect(run.helper()).toEqual([SW, SE])
    expect(run.state().detection.route?.closes ?? null).toBeNull()
    run.tab()
    expect(run.helper()).toEqual([SE, stop])
    expect(run.state().detection.route?.closes).toBe('open-end')
    expect(run.state().detection.route?.ahead?.last).toBeNull()
    expect(detectPrompt(host, run.state())).toMatch(/joins the open end/)
    run.tab()
    expect(run.line()).toEqual([SW, SE, stop])
    // None goes on past it, and nothing closed.
    expect(detectTakesTab(host, run.state())).toBe(false)
    expect(run.state().sketch.machine.session?.chains ?? []).toHaveLength(0)
  })

  it('stops ⌘/Ctrl-click’s walk on it, one commit, with its own stop kind in the preview', () => {
    const { run } = sessionRun({ stops: [stop] })
    run.click(SW)
    run.sweep(SW, { x: 55, y: 60 })
    run.send({ type: 'typed', input: { field: PDF_MOD_KEY_FIELD, value: true } })
    const preview = run.state().detection.loopPreview
    expect(preview?.stop).toBe('open-end')
    expect(preview?.text).toMatch(/to an open end\.$/)
    run.click({ x: 55, y: 60 }, true)
    expect(run.line()).toEqual([SW, SE, stop])
    expect(run.state().sketch.machine.session?.chains ?? []).toHaveLength(0)
    run.stepBack()
    expect(run.line()).toEqual([SW])
  })

  it('leaves the walk as it was with a stop point off it', () => {
    const { run } = sessionRun({ stops: [{ x: 500, y: 500 }] })
    run.click(SW)
    run.sweep(SW, { x: 55, y: 60 })
    run.click({ x: 55, y: 60 }, true)
    expect(run.state().sketch.machine.session?.chains[0].closed).toBe(true)
  })

  it('leaves the walk as it was with an empty list', () => {
    const { run } = sessionRun({ stops: [] })
    run.click(SW)
    run.sweep(SW, { x: 55, y: 60 })
    run.click({ x: 55, y: 60 }, true)
    expect(run.state().sketch.machine.session?.chains[0].closed).toBe(true)
  })
})

describe('the beam filter on its own (DF36)', () => {
  const lines = [
    { a: { x: 20, y: 48 }, b: { x: 120, y: 48 }, dashed: false },
    { a: { x: 20, y: 52 }, b: { x: 120, y: 52 }, dashed: false },
  ]

  it('puts the running line on the pair, with no one-click run and no prompt', () => {
    const set = beamSetOf(lines, [])
    const { run } = sessionRun({
      kind: 'measure-polylength',
      page: followOf(new DrawnPage().linework()),
      beam: {
        detect: (query) => beamHitIn(set, query),
        band: () => ({ thicknessMm: 200, justification: 'center' }),
      },
    })
    const first = run.click({ x: 40, y: 49 })
    // A click places a point, on the pair's middle, and saves nothing.
    expect(first.commit).toBeUndefined()
    expect(run.line()).toHaveLength(1)
    expect(run.line()[0].y).toBeCloseTo(50)
    run.click({ x: 80, y: 51 })
    expect(run.line()).toHaveLength(2)
    expect(run.line()[1].y).toBeCloseTo(50)
    expect(run.state().detection.beam?.strip).toBeTruthy()
  })
})

describe('Detect on a run drawn click by click (DF33)', () => {
  it('a polyline takes one line a Tab, ends on its first point and steps back whole', () => {
    const { host, run } = shapeRun('polyline')
    run.click(SW)
    run.sweep(SW, { x: 55, y: 60 })
    expect(run.helper()).toEqual([SW, SE])
    run.tab()
    expect(run.line()).toEqual([SW, SE])
    expect(run.helper()).toEqual([SE, NE])
    run.click({ x: 60, y: 55 }, true)
    expect(run.line()).toEqual([SW, SE, NE, NW, SW])
    expect(detectTakesTab(host, run.state())).toBe(false)
    run.stepBack()
    expect(run.line()).toEqual([SW, SE])
    expect(chainShapeBusy(run.state())).toBe(true)
  })

  it('a cloud closes through its own click on the first point and saves', () => {
    const { run } = shapeRun('cloud')
    run.click(SW)
    run.sweep(SW, { x: 55, y: 60 })
    const step = run.click({ x: 55, y: 60 }, true)
    const [draft] = step.commit ?? []
    expect(step.commit).toHaveLength(1)
    expect(draft.kind).toBe('cloud')
    expect((draft.geometry as { points: Point2[] }).points).toEqual([SW, SE, NE, NW])
    expect(run.line()).toEqual([])
  })

  it('stops a polyline’s walk on a stop point', () => {
    const stop = { x: 60, y: 55 }
    const { run } = shapeRun('polyline', [stop])
    run.click(SW)
    run.sweep(SW, { x: 55, y: 60 })
    run.click({ x: 55, y: 60 }, true)
    expect(run.line()).toEqual([SW, SE, stop])
  })
})
