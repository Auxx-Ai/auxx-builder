import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../../../geometry/vec2'
import { markupHistory } from '../../../commands/test-fixtures'
import { beamSetOf, type BeamEdgeLine, type BeamObstacle } from '../../../drawing/beam-edges'
import { DrawnPage } from '../../../drawing/test-fixtures'
import { scaledBand } from '../../../measure/band'
import {
  createCalibration,
  createMeasurementMarkup,
  defaultMeasureFormat,
} from '../../../model/factory'
import type { PdfDocument } from '../../../model/document'
import { pageToStack, stackPages } from '../../../view/page-layout'
import {
  memoryMarkupStyleDefaults,
  PDF_MOD_KEY_FIELD,
  PDF_SPACE_FIELD,
  PDF_TAB_FIELD,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPreview,
} from '../../common'
import { DEFAULT_SNAP_SETTINGS } from '../../../../editor/snap/settings'
import {
  CHAIN_SWITCH_FIELD,
  type ChainMeasureState,
  CONTINUE_FLOOR_MESSAGE,
  JUSTIFICATION_FIELD,
  LINEAR_DETECT_FIELD,
  memoryJustifications,
  PDF_GHOST_DRAFT,
  PDF_LOOK_AHEAD_DRAFT,
  PDF_ROUTE_DRAFT,
} from './chain-measure'
import { SKETCH_COMMAND_FIELD } from '../../../measure/sketch/sketch-session'
import { chainMeasureStatusRow, createPdfChainMeasureTool } from './index'
import {
  beamHitIn,
  memoryLinearDetect,
  type PdfLinearDetect,
  type PdfLinearDetectMemory,
  type PdfLinearRequest,
} from './linear-detect'
import { DETECT_OPTION_FIELD } from '../../detect'
import { balconyPage, followOf } from './line-follow-fixtures'
import type { PdfLineFollow } from './line-follow'
import { memoryMeasureTypeMemory } from './measure-tool-common'
import {
  loopPreviewPath,
  PDF_LOOP_PREVIEW_CORNER_DRAFT,
  PDF_LOOP_PREVIEW_DRAFT,
  PDF_LOOP_PREVIEW_END_DRAFT,
} from './loop-preview'

const line = (a: Point2, b: Point2): BeamEdgeLine => ({ a, b, dashed: false })

/** A beam from x 20 to 120 between y 48 and y 52, 4 paper mm wide (200 real at 1:50). */
const beam = [line({ x: 20, y: 48 }, { x: 120, y: 48 }), line({ x: 20, y: 52 }, { x: 120, y: 52 })]
/** A beam crossing it from y 20 to y 120 at x 118 to 122. */
const crossing = [
  line({ x: 118, y: 20 }, { x: 118, y: 120 }),
  line({ x: 122, y: 20 }, { x: 122, y: 120 }),
]
/** A column cutting the beam at x 60 to 66. */
const column: BeamObstacle = {
  points: [
    { x: 60, y: 46 },
    { x: 66, y: 46 },
    { x: 66, y: 54 },
    { x: 60, y: 54 },
  ],
  box: { minX: 60, minY: 46, maxX: 66, maxY: 54 },
}

function documentWith() {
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
  const base = document.records.measurementTypes.find((t) => t.kind === 'measure-polylength')!
  for (const [id, thicknessMm] of [
    ['wall', 200],
    ['wide', 400],
  ] as const)
    document.records.measurementTypes.push({
      ...structuredClone(base),
      id,
      name: id,
      subject: id,
      drawAs: 'band',
      thicknessMm,
    })
  return document
}

function drawing(
  lines: readonly BeamEdgeLine[],
  options: {
    obstacles?: BeamObstacle[]
    typeId?: string
    detectOn?: boolean
    /** Detect's memory, shared between runs (DO7); absent: a fresh one with `detectOn`. */
    detectMemory?: PdfLinearDetectMemory
    /** The swept route shows and a click commits it (the first build); these tests' default. */
    sweep?: boolean
    follow?: PdfLineFollow
    kind?: 'measure-polylength' | 'measure-area' | 'measure-perimeter'
    /** The shared Chain switch's memory (`appChainSwitchMemory`), off when false. */
    chainOn?: boolean
    /** A saved Linear `p1` on these points, continued from its end. */
    continued?: { points: Point2[]; typeId?: string; justification?: 'left' | 'right' }
  } = {},
) {
  const document = documentWith()
  if (options.continued) {
    const saved = createMeasurementMarkup(
      document,
      {
        kind: 'measure-polylength',
        pageId: 'page-1',
        geometry: { points: options.continued.points },
        author: 'Ann',
      },
      () => 'p1',
    ) as PdfDocument['records']['markups'][number] & {
      typeId: string
      overrides: Record<string, unknown>
    }
    if (options.continued.typeId) saved.typeId = options.continued.typeId
    if (options.continued.justification)
      saved.overrides = { justification: options.continued.justification }
    document.records.markups.push(saved)
  }
  let n = 0
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `v${++n}`,
  }
  const set = beamSetOf(lines, options.obstacles ?? [])
  const detect: PdfLinearDetect = (query) => beamHitIn(set, query)
  const requests: PdfLinearRequest[] = []
  const tool = createPdfChainMeasureTool(options.kind ?? 'measure-polylength', {
    memory: memoryMeasureTypeMemory(),
    justificationMemory: memoryJustifications(),
    chainMemory:
      options.chainOn === undefined
        ? null
        : { get: () => options.chainOn ?? true, set: () => undefined },
    detectMemory: options.detectMemory ?? memoryLinearDetect(options.detectOn ?? true),
    sweep: options.sweep ?? true,
    detect,
    follow: options.follow ?? null,
    seed: { typeId: options.typeId ?? 'wall' },
    ...(options.continued ? { continueFrom: { markupId: 'p1', end: 'end' as const } } : {}),
  })
  let state = tool.begin(context)
  const pointer = (p: Point2, mod = false) => ({
    stack: pageToStack(context.stack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    snap: { ...DEFAULT_SNAP_SETTINGS, master: false },
    ...(mod ? { mod: true } : {}),
  })
  const commits: { points: Point2[]; overrides: unknown; geometry: unknown }[] = []
  const answers: { edits?: unknown[]; mutation?: unknown }[] = []
  const edits: unknown[] = []
  const send = (event: PdfToolEvent) => {
    const step = tool.reduce(state, event, context) as ReturnType<typeof tool.reduce> & {
      linearRequest?: PdfLinearRequest
    }
    state = step.state
    if (step.edits && !step.mutation) edits.push(...step.edits)
    if (step.linearRequest) requests.push(step.linearRequest)
    if (step.mutation) answers.push({ edits: step.edits, mutation: step.mutation })
    for (const draft of step.commit ?? [])
      commits.push({
        points: (draft.geometry as { points: Point2[] }).points,
        overrides: draft.measurement?.overrides,
        geometry: draft.geometry,
      })
  }
  return {
    tool,
    context,
    requests,
    commits,
    answers,
    edits,
    send,
    state: () => state,
    preview: () => tool.preview(state, context)!,
    move: (p: Point2, mod = false) => send({ type: 'move', pointer: pointer(p, mod) }),
    click: (p: Point2, presses = 1, mod = false) => {
      send({ type: 'move', pointer: pointer(p, mod) })
      send({ type: 'click', pointer: pointer(p, mod), detail: presses, presses })
    },
    dragAlong: (a: Point2, b: Point2) => {
      send({ type: 'move', pointer: pointer(a) })
      send({ type: 'drag-start', pointer: pointer(a) })
      send({ type: 'drag', pointer: pointer(b) })
      send({ type: 'drag-end', pointer: pointer(b) })
    },
    enter: () => send({ type: 'enter' }),
    space: () => send({ type: 'typed', input: { field: PDF_SPACE_FIELD, value: true } }),
    bandBox: (points: Point2[], typeId: string, overrides: never) => {
      const type = document.records.measurementTypes.find((t) => t.id === typeId)!
      const band = scaledBand(points, type, 50, overrides)!
      const ys = band.pieces.flat().map((p) => p.y)
      return { minY: Math.min(...ys), maxY: Math.max(...ys) }
    },
  }
}

describe('Detect on a Linear band (pdf-linear-detect.md)', () => {
  it('shows the run under the cursor before the first point, at the band’s width', () => {
    const run = drawing(beam)
    run.move({ x: 40, y: 49.5 })
    const ring = run.preview().fills![0].rings[0]
    expect(Math.min(...ring.map((p) => p.y))).toBeCloseTo(48)
    expect(Math.max(...ring.map((p) => p.y))).toBeCloseTo(52)
    expect(Math.min(...ring.map((p) => p.x))).toBeCloseTo(20)
    expect(Math.max(...ring.map((p) => p.x))).toBeCloseTo(120)
  })

  it('saves the highlighted run whole on one click, and stays for the next beam', () => {
    const run = drawing(beam)
    run.click({ x: 40, y: 49 })
    expect(run.commits).toHaveLength(1)
    const [from, to] = run.commits[0].points
    expect(from.x).toBeCloseTo(20)
    expect(to.x).toBeCloseTo(120)
    expect(from.y).toBeCloseTo(50)
    expect(to.y).toBeCloseTo(50)
    run.click({ x: 70, y: 51 })
    expect(run.commits).toHaveLength(2)
  })

  it('takes the run between the columns around the click', () => {
    const run = drawing(beam, { obstacles: [column] })
    run.click({ x: 40, y: 50 })
    const left = run.commits[0].points
    expect(left[0].x).toBeCloseTo(20)
    expect(left[1].x).toBeCloseTo(60)
    run.click({ x: 80, y: 50 })
    const right = run.commits[1].points
    expect(right[0].x).toBeCloseTo(66)
    expect(right[1].x).toBeCloseTo(120)
  })

  it('takes the run from a click near its end, where the point snaps to the end', () => {
    const run = drawing(beam, { obstacles: [column] })
    run.click({ x: 20.5, y: 50 })
    expect(run.commits).toHaveLength(1)
    expect(run.commits[0].points[1].x).toBeCloseTo(60)
    run.click({ x: 59.8, y: 50 })
    expect(run.commits[1].points[0].x).toBeCloseTo(20)
    run.click({ x: 66.2, y: 50 })
    expect(run.commits[2].points[0].x).toBeCloseTo(66)
  })

  it('takes the nearest run from a click on a column, never the column', () => {
    const run = drawing(beam, { obstacles: [column] })
    run.click({ x: 61, y: 50 })
    expect(run.commits[0].points.map((p) => Math.round(p.x))).toEqual([20, 60])
    run.click({ x: 65, y: 50 })
    expect(run.commits[1].points.map((p) => Math.round(p.x))).toEqual([66, 120])
  })

  it('places nothing on a double-click’s second press', () => {
    const run = drawing(beam)
    run.click({ x: 40, y: 50 })
    run.click({ x: 40, y: 50 }, 2)
    run.send({ type: 'double-click' })
    expect(run.commits).toHaveLength(1)
    expect(run.preview().markers.filter((m) => m.role === 'edit')).toEqual([])
  })

  it('draws part of a run by a drag along it, saved at the release', () => {
    const run = drawing(beam)
    run.dragAlong({ x: 40, y: 49 }, { x: 90, y: 54 })
    expect(run.commits).toHaveLength(1)
    const [from, to] = run.commits[0].points
    expect(from.x).toBeCloseTo(40)
    expect(to.x).toBeCloseTo(90)
    expect(from.y).toBeCloseTo(50)
    expect(to.y).toBeCloseTo(50)
  })

  it('stands the band on the beam for Left and Right, clicked or dragged either way', () => {
    for (const steps of [1, 2]) {
      const clicked = drawing(beam)
      for (let i = 0; i < steps; i++) clicked.space()
      clicked.click({ x: 40, y: 49 })
      const reversed = drawing(beam)
      for (let i = 0; i < steps; i++) reversed.space()
      reversed.dragAlong({ x: 90, y: 49 }, { x: 40, y: 49 })
      for (const run of [clicked, reversed]) {
        const { points, overrides } = run.commits[0]
        const box = run.bandBox(points, 'wall', overrides as never)
        expect(box.minY).toBeCloseTo(48)
        expect(box.maxY).toBeCloseTo(52)
      }
    }
  })

  it('takes a column’s face as the end of a drag within reach', () => {
    const run = drawing(beam, { obstacles: [column] })
    run.dragAlong({ x: 40, y: 50 }, { x: 59.5, y: 50 })
    expect(run.commits[0].points[1].x).toBeCloseTo(60)
  })

  it('turns a free line onto a crossing beam through the point the lines meet', () => {
    const run = drawing([...beam, ...crossing])
    run.click({ x: 40, y: 60 })
    run.click({ x: 116, y: 50 })
    run.click({ x: 120, y: 100 })
    run.enter()
    const points = run.commits[0].points
    expect(points).toHaveLength(3)
    expect(points[1].x).toBeCloseTo(120)
    expect(points[2].x).toBeCloseTo(120)
  })

  it('lets go off the beam and puts the last point back', () => {
    const run = drawing(beam)
    run.click({ x: 40, y: 80 })
    run.move({ x: 60, y: 90 })
    run.click({ x: 60, y: 90 })
    run.enter()
    expect(run.commits[0].points).toEqual([
      { x: 40, y: 80 },
      { x: 60, y: 90 },
    ])
  })

  it('does not move a far start point onto a beam the line ends on', () => {
    const run = drawing(beam)
    run.click({ x: 40, y: 90 })
    run.click({ x: 40, y: 50 })
    run.enter()
    expect(run.commits).toHaveLength(1)
    const [from, to] = run.commits[0].points
    expect(from).toEqual({ x: 40, y: 90 })
    expect(to.y).toBeCloseTo(50)
  })

  it('does nothing with the switch off, or for a Line condition', () => {
    const off = drawing(beam, { detectOn: false })
    off.click({ x: 40, y: 49 })
    expect(off.commits).toEqual([])
    off.click({ x: 90, y: 49 })
    off.enter()
    expect(off.commits[0].points[0].y).toBe(49)
    const plain = documentWith().records.measurementTypes.find(
      (t) => t.kind === 'measure-polylength' && t.drawAs !== 'band',
    )!
    const lineRun = drawing(beam, { typeId: plain.id })
    lineRun.click({ x: 40, y: 49 })
    lineRun.click({ x: 90, y: 49 })
    lineRun.enter()
    expect(lineRun.commits[0].points[0].y).toBe(49)
  })

  it('shows the switch only for a band', () => {
    const run = drawing(beam)
    const row = chainMeasureStatusRow(run.state(), run.context.document)
    expect(row.row?.fields.some((f) => 'field' in f && f.field === LINEAR_DETECT_FIELD)).toBe(true)
  })

  it('saves a beam of another width and prompts, naming the matching condition', () => {
    const run = drawing(beam, { typeId: 'wide', obstacles: [column] })
    run.click({ x: 40, y: 50 })
    expect(run.requests).toHaveLength(1)
    const request = run.requests[0]
    expect(request.kind).toBe('mismatch')
    if (request.kind !== 'mismatch') return
    expect(request.mismatch.matchTypeId).toBe('wall')
    expect(request.mismatch.widthMm).toBeCloseTo(200)
    expect(request.mismatch.actionLabel).toContain('Use wall')
    // The band keeps the condition's width, centered on the beam.
    expect(run.commits[0].points[0].y).toBeCloseTo(50)
  })

  it('leaves alone a pair of another width with no column, as any two parallel lines on a plan', () => {
    const run = drawing(beam, { typeId: 'wide' })
    run.click({ x: 40, y: 49 })
    run.click({ x: 90, y: 49 })
    run.enter()
    expect(run.requests).toEqual([])
    expect(run.commits[0].points[0].y).toBe(49)
  })

  it('offers Create condition without a match', () => {
    const run = drawing(
      [line({ x: 20, y: 40 }, { x: 120, y: 40 }), line({ x: 20, y: 46 }, { x: 120, y: 46 })],
      {
        obstacles: [
          {
            points: [
              { x: 60, y: 38 },
              { x: 66, y: 38 },
              { x: 66, y: 48 },
              { x: 60, y: 48 },
            ],
            box: { minX: 60, minY: 38, maxX: 66, maxY: 48 },
          },
        ],
      },
    )
    run.click({ x: 40, y: 43 })
    const request = run.requests[0]
    expect(request.kind === 'mismatch' && request.mismatch.matchTypeId).toBeNull()
  })

  it('moves the saved Linear when the prompt is answered, and the run with it', () => {
    const run = drawing(beam, { typeId: 'wide', obstacles: [column] })
    run.click({ x: 40, y: 50 })
    run.context.document.records.markups.push({
      ...createMeasurementMarkup(
        run.context.document,
        {
          kind: 'measure-polylength',
          pageId: 'page-1',
          geometry: { points: run.commits[0].points },
          typeId: 'wide',
          author: 'Ann',
        },
        () => 'saved',
      ),
    } as never)
    run.send({ type: 'typed', input: { field: 'measure.type', value: 'wall' } })
    expect(run.requests.at(-1)?.kind).toBe('mismatch-gone')
    expect(run.answers).toHaveLength(1)
    // Center: another thickness leaves the path where it is.
    expect(run.answers[0].edits).toBeUndefined()
    expect(run.state().setup.typeId).toBe('wall')
  })

  it('moves a Left Linear’s path to the new face when the prompt is answered', () => {
    const run = drawing(beam, { typeId: 'wide', obstacles: [column] })
    run.space()
    run.click({ x: 40, y: 50 })
    run.context.document.records.markups.push({
      ...createMeasurementMarkup(
        run.context.document,
        {
          kind: 'measure-polylength',
          pageId: 'page-1',
          geometry: { points: run.commits[0].points },
          typeId: 'wide',
          author: 'Ann',
        },
        () => 'saved',
      ),
    } as never)
    const saved = run.commits[0].points[0].y
    run.send({ type: 'typed', input: { field: 'measure.type', value: 'wall' } })
    const [edit] = run.answers[0].edits as { geometry: { points: Point2[] } }[]
    // 4 paper mm less wide: the face moves 2 mm toward the beam's center.
    expect(Math.abs(saved - 50)).toBeCloseTo(4)
    expect(Math.abs(edit.geometry.points[0].y - 50)).toBeCloseTo(2)
  })
})

describe('Detect on a plain Linear (pdf-detect-follow.md, DF-2)', () => {
  const drawn = new DrawnPage().segment(20, 100, 120, 100).linework()
  const follow: PdfLineFollow = () => followOf(drawn)
  const plain = (options: Parameters<typeof drawing>[1] = {}) =>
    drawing([], { follow, typeId: 'plain', ...options })
  const along = (run: ReturnType<typeof plain>, to: number) => {
    for (let x = 41; x <= to; x++) run.move({ x, y: 100 })
  }
  const routeOf = (run: ReturnType<typeof plain>) =>
    run
      .preview()
      .drafts.filter((draft) => draft.id === 'pdf-tool-route')
      .map((draft) => (draft.geometry as { points: Point2[] }).points)[0]

  it('shows nothing before the start click', () => {
    const run = plain()
    along(run, 60)
    expect(routeOf(run)).toBeUndefined()
  })

  it('shows one Detect switch on every Linear, Area and Perimeter, and on Continue (DF10)', () => {
    const fields = (run: ReturnType<typeof plain>) =>
      chainMeasureStatusRow(run.state(), run.context.document).row!.fields.filter(
        (field) => 'field' in field && field.field === LINEAR_DETECT_FIELD,
      )
    expect(fields(drawing([], { typeId: 'wall', follow }))).toHaveLength(1)
    expect(fields(plain())).toHaveLength(1)
    expect(fields(drawing([], { kind: 'measure-area', follow }))).toHaveLength(1)
    expect(fields(drawing([], { kind: 'measure-perimeter', follow }))).toHaveLength(1)
    const continued = plain({
      continued: {
        points: [
          { x: 20, y: 150 },
          { x: 40, y: 100 },
        ],
      },
    })
    expect(continued.state().continuing).not.toBeNull()
    expect(fields(continued)).toHaveLength(1)
  })

  it('draws the route in the preview, and a click commits it', () => {
    const run = plain()
    run.click({ x: 40, y: 100 })
    along(run, 60)
    const route = routeOf(run)
    expect(route[0]).toEqual({ x: 40, y: 100 })
    expect(route.at(-1)).toEqual({ x: 60, y: 100 })
    // The click commits the route to its end on the line; the route starts again there.
    run.click({ x: 60, y: 102 })
    expect(routeOf(run)).toBeUndefined()
    run.enter()
    expect(run.commits).toHaveLength(1)
    expect(run.commits[0].points).toEqual([
      { x: 40, y: 100 },
      { x: 60, y: 100 },
    ])
  })

  it('keeps the option picked in the bar for the next run, and walks with it (DO4, DO7)', () => {
    const memory = memoryLinearDetect()
    const options: unknown[] = []
    const spy: PdfLineFollow = (query) => {
      options.push(query.option)
      return follow(query)
    }
    const detectField = (run: ReturnType<typeof plain>) =>
      chainMeasureStatusRow(run.state(), run.context.document).row!.fields.find(
        (field) => 'field' in field && field.field === LINEAR_DETECT_FIELD,
      )
    const first = plain({ detectMemory: memory, follow: spy })
    expect(detectField(first)).toMatchObject({ kind: 'detect', on: true, option: 'line' })
    first.send({ type: 'typed', input: { field: DETECT_OPTION_FIELD, value: 'outline' } })
    expect(memory.option()).toBe('outline')
    expect(detectField(first)).toMatchObject({ on: true, option: 'outline' })
    first.click({ x: 40, y: 100 })
    along(first, 60)
    expect(routeOf(first)).toBeDefined()
    expect(options.length).toBeGreaterThan(0)
    expect(new Set(options)).toEqual(new Set(['outline']))
    // A new run (another Area, Perimeter, Edit sketch) starts as left.
    const next = plain({ detectMemory: memory, kind: 'measure-area' })
    expect(next.state().detection.option).toBe('outline')
    expect(detectField(next)).toMatchObject({ option: 'outline' })
  })

  it('drops the route with the switch off, and with the point it ran from', () => {
    const run = plain()
    run.click({ x: 40, y: 100 })
    along(run, 50)
    expect(routeOf(run)).toBeDefined()
    run.send({ type: 'typed', input: { field: LINEAR_DETECT_FIELD, value: false } })
    expect(routeOf(run)).toBeUndefined()
    along(run, 60)
    expect(routeOf(run)).toBeUndefined()
    const back = plain()
    back.click({ x: 30, y: 150 })
    back.click({ x: 40, y: 100 })
    along(back, 50)
    expect(routeOf(back)).toBeDefined()
    back.send({ type: 'step-back' })
    expect(routeOf(back)).toBeUndefined()
  })

  it('leaves a band on a beam pair to the beam (DF10)', () => {
    const band = drawing(beam, {
      follow: () => followOf(new DrawnPage().segment(20, 50, 120, 50).linework()),
    })
    band.click({ x: 40, y: 50 })
    band.move({ x: 45, y: 50 })
    expect(band.state().detection.beam?.strip).toBeTruthy()
    expect(routeOf(band)).toBeUndefined()
  })
})

describe('Detect commits on a plain Linear (pdf-detect-follow.md, DF-3, DF-4)', () => {
  /** An L: along y 100 from x 20 to 120, then up to y 40. */
  const ell = followOf(
    new DrawnPage().segment(20, 100, 120, 100).segment(120, 100, 120, 40).linework(),
  )
  const follow: PdfLineFollow = () => ell
  const plain = () => drawing([], { follow, typeId: 'plain' })
  const sweep = (run: ReturnType<typeof plain>, from: Point2, to: Point2, steps: number) => {
    for (let i = 1; i <= steps; i++)
      run.move({
        x: from.x + ((to.x - from.x) * i) / steps,
        y: from.y + ((to.y - from.y) * i) / steps,
      })
  }
  const vertices = (run: ReturnType<typeof plain>) => {
    const tool = run.state().sketch?.machine.toolState
    return tool?.tool === 'chain' ? tool.vertices.map(({ x, y }) => ({ x, y })) : []
  }
  const draft = (run: ReturnType<typeof plain>, id: string) =>
    run
      .preview()
      .drafts.filter((d) => d.id === id)
      .map((d) => (d.geometry as { points: Point2[] }).points)[0]
  /** Start at (40, 100) and sweep round the corner to (120, 60). */
  const roundTheCorner = () => {
    const run = plain()
    run.click({ x: 40, y: 100 })
    sweep(run, { x: 40, y: 100 }, { x: 120, y: 100 }, 40)
    sweep(run, { x: 120, y: 100 }, { x: 120, y: 60 }, 20)
    return run
  }

  it('commits the route’s real corners as several points from one click', () => {
    const run = roundTheCorner()
    run.click({ x: 120, y: 60 })
    expect(vertices(run)).toEqual([
      { x: 40, y: 100 },
      { x: 120, y: 100 },
      { x: 120, y: 60 },
    ])
    run.enter()
    expect(run.commits).toHaveLength(1)
    expect(run.commits[0].points).toEqual([
      { x: 40, y: 100 },
      { x: 120, y: 100 },
      { x: 120, y: 60 },
    ])
  })

  it('commits on a press that travels a little before the release, as a hand’s click does (DF26)', () => {
    // 4 px at 0.1 mm a px: past the host's 3 px drag threshold, so it comes as a drag. Before
    // DF26 the drag placed its own point at the release and the route's corner was lost.
    const run = roundTheCorner()
    run.dragAlong({ x: 120, y: 60 }, { x: 120, y: 60.4 })
    const taken = vertices(run)
    expect(taken.slice(0, 2)).toEqual([
      { x: 40, y: 100 },
      { x: 120, y: 100 },
    ])
    expect(taken).toHaveLength(3)
    expect(taken[2].y).toBeCloseTo(60.4, 6)
    // A press that goes on past `pressSlopPx` is the drag it is: the session's line drag.
    const dragged = roundTheCorner()
    dragged.dragAlong({ x: 120, y: 60 }, { x: 120, y: 50 })
    expect(vertices(dragged)).toEqual([
      { x: 40, y: 100 },
      { x: 120, y: 50 },
    ])
  })

  it('finishes on a double-click after a commit, with no extra point', () => {
    const run = roundTheCorner()
    run.click({ x: 120, y: 60 })
    run.click({ x: 120, y: 60 }, 2)
    run.send({ type: 'double-click' })
    expect(run.commits).toHaveLength(1)
    expect(run.commits[0].points).toHaveLength(3)
  })

  it('steps back a whole commit (DF8), and a plain click one point', () => {
    const run = plain()
    run.click({ x: 40, y: 150 })
    run.click({ x: 40, y: 100 })
    sweep(run, { x: 40, y: 100 }, { x: 120, y: 100 }, 40)
    sweep(run, { x: 120, y: 100 }, { x: 120, y: 60 }, 20)
    run.click({ x: 120, y: 60 })
    expect(vertices(run)).toHaveLength(4)
    run.send({ type: 'step-back' })
    expect(vertices(run)).toEqual([
      { x: 40, y: 150 },
      { x: 40, y: 100 },
    ])
    // The session's Undo takes it the same way.
    sweep(run, { x: 40, y: 100 }, { x: 120, y: 100 }, 40)
    sweep(run, { x: 120, y: 100 }, { x: 120, y: 60 }, 20)
    run.click({ x: 120, y: 60 })
    run.send({ type: 'typed', input: { field: SKETCH_COMMAND_FIELD, value: 'undo' } })
    expect(vertices(run)).toHaveLength(2)
    // The points placed without a route go one at a time.
    run.send({ type: 'step-back' })
    expect(vertices(run)).toEqual([{ x: 40, y: 150 }])
  })

  it('off the route’s line, a click places its own point after the route', () => {
    const run = plain()
    run.click({ x: 40, y: 100 })
    sweep(run, { x: 40, y: 100 }, { x: 80, y: 100 }, 20)
    run.move({ x: 80, y: 130 })
    // The rubber band runs from the route's end.
    const drafts = run.preview().drafts.map((d) => (d.geometry as { points?: Point2[] }).points)
    expect(drafts.some((points) => points?.some((p) => p.x === 80 && p.y === 100))).toBe(true)
    run.click({ x: 80, y: 130 })
    expect(vertices(run)).toEqual([
      { x: 40, y: 100 },
      { x: 80, y: 100 },
      { x: 80, y: 130 },
    ])
    run.send({ type: 'step-back' })
    expect(vertices(run)).toEqual([{ x: 40, y: 100 }])
  })

  it('ends the line at a commit with Chain off', () => {
    const run = plain()
    run.send({ type: 'typed', input: { field: CHAIN_SWITCH_FIELD, value: false } })
    run.click({ x: 40, y: 100 })
    sweep(run, { x: 40, y: 100 }, { x: 120, y: 100 }, 40)
    sweep(run, { x: 120, y: 100 }, { x: 120, y: 60 }, 20)
    run.click({ x: 120, y: 60 })
    expect(run.commits).toHaveLength(1)
    expect(run.commits[0].points).toHaveLength(3)
    expect(vertices(run)).toEqual([])
  })

  it('shows the look-ahead faint past the cursor, and ⌘-click takes it with the route', () => {
    const run = plain()
    expect(run.tool.modClick?.(run.state())).toBe(false)
    run.click({ x: 40, y: 100 })
    sweep(run, { x: 40, y: 100 }, { x: 60, y: 100 }, 10)
    expect(draft(run, PDF_ROUTE_DRAFT)).toEqual([
      { x: 40, y: 100 },
      { x: 60, y: 100 },
    ])
    expect(draft(run, PDF_LOOK_AHEAD_DRAFT)).toEqual([
      { x: 60, y: 100 },
      { x: 120, y: 100 },
      { x: 120, y: 40 },
    ])
    expect(run.tool.modClick?.(run.state())).toBe(true)
    const prompt = chainMeasureStatusRow(run.state(), run.context.document).prompt
    expect(prompt).toContain('⌘/Ctrl-click')
    run.click({ x: 60, y: 100 }, 1, true)
    expect(vertices(run)).toEqual([
      { x: 40, y: 100 },
      { x: 120, y: 100 },
      { x: 120, y: 40 },
    ])
    // At the dead end there is nothing ahead: ⌘-click is the view's again.
    expect(run.tool.modClick?.(run.state())).toBe(false)
    run.send({ type: 'step-back' })
    expect(vertices(run)).toEqual([{ x: 40, y: 100 }])
  })

  it('cuts the look-ahead round a closed outline where it comes back to the route', () => {
    // A rectangle 100 by 50: 300 round.
    const box = followOf(
      new DrawnPage()
        .line(
          [
            [20, 40],
            [120, 40],
            [120, 90],
            [20, 90],
          ],
          {},
          true,
        )
        .linework(),
    )
    const run = drawing([], { follow: () => box, typeId: 'plain' })
    run.click({ x: 50, y: 40 })
    sweep(run, { x: 50, y: 40 }, { x: 60, y: 40 }, 5)
    // The faint line ends on the route's first point, not over the swept part again.
    expect(draft(run, PDF_LOOK_AHEAD_DRAFT)).toEqual([
      { x: 60, y: 40 },
      { x: 120, y: 40 },
      { x: 120, y: 90 },
      { x: 20, y: 90 },
      { x: 20, y: 40 },
      { x: 50, y: 40 },
    ])
    run.click({ x: 60, y: 40 }, 1, true)
    const points = vertices(run)
    expect(points).toEqual([
      { x: 50, y: 40 },
      { x: 120, y: 40 },
      { x: 120, y: 90 },
      { x: 20, y: 90 },
      { x: 20, y: 40 },
      { x: 50, y: 40 },
    ])
    const length = points
      .slice(1)
      .reduce((sum, p, i) => sum + Math.hypot(p.x - points[i].x, p.y - points[i].y), 0)
    expect(length).toBeCloseTo(300)
  })

  it('holds the route while the pointer is out of the view, and sweeps on from where it comes back', () => {
    // A T: the stem at x 80 crosses the line the route is on.
    const tee = followOf(
      new DrawnPage()
        .segment(20, 100, 120, 100)
        .segment(80, 100, 80, 40)
        .segment(80, 100, 80, 160)
        .linework(),
    )
    const run = drawing([], { follow: () => tee, typeId: 'plain' })
    run.click({ x: 40, y: 100 })
    sweep(run, { x: 40, y: 100 }, { x: 60, y: 100 }, 20)
    run.send({
      type: 'move',
      pointer: {
        stack: pageToStack(run.context.stack.byId.get('page-1')!, { x: 60, y: 100 }),
        mmPerPixel: 0.1,
        snap: { ...DEFAULT_SNAP_SETTINGS, master: false },
        left: true,
      },
    })
    // Back in far off: the way the hand went is unknown, so no stem it never went near is taken.
    run.move({ x: 95, y: 97.5 })
    expect(draft(run, PDF_ROUTE_DRAFT)).toEqual([
      { x: 40, y: 100 },
      { x: 95, y: 100 },
    ])
  })

  it('shows no look-ahead off the route’s line, and ⌘ is the view’s there', () => {
    const run = plain()
    run.click({ x: 40, y: 100 })
    sweep(run, { x: 40, y: 100 }, { x: 60, y: 100 }, 10)
    run.move({ x: 60, y: 140 })
    expect(draft(run, PDF_LOOK_AHEAD_DRAFT)).toBeUndefined()
    expect(run.tool.modClick?.(run.state())).toBe(false)
  })
})

/** Points of a run's running Line: the session's, or a Continue run's chain. */
const runningLine = (state: ChainMeasureState) => {
  const tool = state.sketch?.machine.toolState
  const vertices = state.sketch
    ? tool?.tool === 'chain'
      ? tool.vertices
      : []
    : state.draw.line.vertices
  return vertices.map(({ x, y }) => ({ x, y }))
}
const sweepOf =
  (run: { move: (p: Point2, mod?: boolean) => void }) =>
  (from: Point2, to: Point2, steps: number, mod = false) => {
    for (let i = 1; i <= steps; i++)
      run.move(
        { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps },
        mod,
      )
  }
const draftOf = (run: { preview: () => PdfToolPreview }, id: string) =>
  run.preview().drafts.find((d) => d.id === id)

/** A drawn outline's corners: A (20, 100), B (120, 100), C (120, 40), D (20, 40). */
const A = { x: 20, y: 100 }
const B = { x: 120, y: 100 }
const C = { x: 120, y: 40 }
const D = { x: 20, y: 40 }

describe('Detect on an Area and a Perimeter (pdf-detect-follow.md, DF-5)', () => {
  const outline = followOf(
    new DrawnPage()
      .line(
        [A, B, C, D].map((p): [number, number] => [p.x, p.y]),
        { widthMm: 0.35 },
        true,
      )
      .linework(),
  )
  const follow: PdfLineFollow = () => outline
  const area = (kind: 'measure-area' | 'measure-perimeter' = 'measure-area') =>
    drawing([], { follow, kind })
  const closedRing = (run: ReturnType<typeof area>) => {
    const geometry = run.commits[0].geometry as {
      points?: Point2[]
      loops?: Point2[][]
    }
    return (geometry.loops?.[0] ?? geometry.points ?? []).map(({ x, y }) => ({ x, y }))
  }

  it('closes the outline when the route comes back to the first point, and a click saves it', () => {
    for (const kind of ['measure-area', 'measure-perimeter'] as const) {
      const run = area(kind)
      const sweep = sweepOf(run)
      run.click(A)
      sweep(A, B, 40)
      sweep(B, C, 20)
      sweep(C, D, 40)
      sweep(D, { x: 20, y: 99.7 }, 20)
      // The highlight is the closed outline, and the bar says a click closes it.
      const route = draftOf(run, PDF_ROUTE_DRAFT)
      expect(route?.kind).toBe('polygon')
      expect((route!.geometry as { points: Point2[] }).points).toEqual([A, B, C, D])
      expect(chainMeasureStatusRow(run.state(), run.context.document).prompt).toContain(
        'Click closes the outline',
      )
      run.click({ x: 20, y: 99.7 })
      expect(run.commits).toHaveLength(1)
      expect(closedRing(run)).toEqual([A, B, C, D])
      // Saved on close: a fresh session, nothing running.
      expect(runningLine(run.state())).toEqual([])
    }
  })

  it('closes it along the look-ahead on a ⌘/Ctrl-click, in the Mode as set (DF14)', () => {
    const run = area()
    run.click(A)
    sweepOf(run)(A, { x: 60, y: 100 }, 10)
    const ahead = draftOf(run, PDF_LOOK_AHEAD_DRAFT)
    expect(ahead?.kind).toBe('polygon')
    expect(run.tool.modClick?.(run.state())).toBe(true)
    expect(chainMeasureStatusRow(run.state(), run.context.document).prompt).toContain(
      '⌘/Ctrl-click closes the outline',
    )
    // ⌘ held over the look-ahead is its: the session's Mode is not flipped.
    run.move({ x: 60, y: 100 }, true)
    expect(run.state().sketch?.machine.regionHeld).toBeFalsy()
    run.click({ x: 60, y: 100 }, 1, true)
    // Separate, not flipped: the outline saves on close.
    expect(run.commits).toHaveLength(1)
    expect(closedRing(run)).toEqual([A, B, C, D])
  })

  it('a plain click with the look-ahead showing takes only the route', () => {
    const run = area()
    run.click(A)
    sweepOf(run)(A, { x: 60, y: 100 }, 10)
    run.click({ x: 60, y: 100 })
    expect(run.commits).toHaveLength(0)
    expect(runningLine(run.state())).toEqual([A, { x: 60, y: 100 }])
    // Enter still closes as ever (here refused: two points are no outline).
    run.enter()
    expect(run.commits).toHaveLength(0)
  })

  it('⌘/Ctrl flips the Mode as today with no look-ahead (DF14, SB-1)', () => {
    // Off the drawn lines: no route, no look-ahead.
    const run = area()
    const far = [
      { x: 200, y: 200 },
      { x: 250, y: 200 },
      { x: 250, y: 250 },
    ]
    for (const p of far) run.click(p)
    expect(run.tool.modClick?.(run.state())).toBe(true)
    run.move({ x: 200, y: 200 }, true)
    expect(run.state().sketch?.machine.regionHeld).toBe(true)
    run.click({ x: 200, y: 200 }, 1, true)
    // Separate flipped is Subtract, which finds nothing to cut here, as a ⌘-close does today.
    expect(run.commits).toHaveLength(0)
    expect(run.state().error).toMatch(/overlaps no filled area/)
    // At a dead end of a drawn line there is no look-ahead either: ⌘ is the Mode's.
    const ell = drawing([], {
      kind: 'measure-area',
      follow: () =>
        followOf(new DrawnPage().segment(20, 100, 120, 100).segment(120, 100, 120, 40).linework()),
    })
    const sweep = sweepOf(ell)
    ell.click(A)
    sweep(A, B, 40)
    sweep(B, C, 20)
    expect(draftOf(ell, PDF_ROUTE_DRAFT)).toBeDefined()
    expect(draftOf(ell, PDF_LOOK_AHEAD_DRAFT)).toBeUndefined()
    ell.move(C, true)
    expect(ell.state().sketch?.machine.regionHeld).toBe(true)
  })

  it('keeps the outline open at a route commit with the shared Chain memory off (A13 is a Linear’s)', () => {
    for (const kind of ['measure-area', 'measure-perimeter'] as const) {
      const run = drawing([], {
        kind,
        chainOn: false,
        follow: () =>
          followOf(
            new DrawnPage().segment(20, 100, 120, 100).segment(120, 100, 120, 40).linework(),
          ),
      })
      expect(run.state().chain).toBe(false)
      const sweep = sweepOf(run)
      run.click({ x: 40, y: 100 })
      sweep({ x: 40, y: 100 }, B, 40)
      sweep(B, { x: 120, y: 60 }, 20)
      run.click({ x: 120, y: 60 })
      expect(run.commits).toHaveLength(0)
      expect(runningLine(run.state())).toEqual([{ x: 40, y: 100 }, B, { x: 120, y: 60 }])
    }
  })

  it('steps back a route commit of an Area whole (DF8)', () => {
    const run = area()
    const sweep = sweepOf(run)
    run.click(A)
    sweep(A, B, 40)
    sweep(B, { x: 120, y: 60 }, 20)
    run.click({ x: 120, y: 60 })
    expect(runningLine(run.state())).toEqual([A, B, { x: 120, y: 60 }])
    run.send({ type: 'step-back' })
    expect(runningLine(run.state())).toEqual([A])
  })
})

describe('Detect on a Continue run (pdf-detect-follow.md, DF-6)', () => {
  /** An L: along y 100 from x 20 to 120, then up to y 40. */
  const ell = followOf(
    new DrawnPage().segment(20, 100, 120, 100).segment(120, 100, 120, 40).linework(),
  )
  const follow: PdfLineFollow = () => ell
  const saved = [
    { x: 20, y: 150 },
    { x: 40, y: 100 },
  ]

  it('commits the route as one step, steps it back whole, and saves it as the edit', () => {
    const run = drawing([], { follow, typeId: 'plain', continued: { points: saved } })
    expect(run.state().sketch).toBeNull()
    const sweep = sweepOf(run)
    sweep({ x: 40, y: 100 }, B, 40)
    sweep(B, { x: 120, y: 60 }, 20)
    expect(draftOf(run, PDF_ROUTE_DRAFT)).toBeDefined()
    run.click({ x: 120, y: 60 })
    expect(runningLine(run.state())).toEqual([...saved, B, { x: 120, y: 60 }])
    run.send({ type: 'step-back' })
    expect(runningLine(run.state())).toEqual(saved)
    // The saved points stay (B7).
    run.send({ type: 'step-back' })
    expect(run.state().error).toBe(CONTINUE_FLOOR_MESSAGE)
    sweep({ x: 120, y: 60 }, { x: 40, y: 100 }, 20)
    sweep({ x: 40, y: 100 }, B, 40)
    sweep(B, { x: 120, y: 60 }, 20)
    run.click({ x: 120, y: 60 }, 1, true)
    // ⌘-click: on to the line's end.
    expect(runningLine(run.state())).toEqual([...saved, B, C])
    run.enter()
    expect(run.edits).toEqual([{ id: 'p1', geometry: { points: [...saved, B, C] } }])
  })

  it('keeps each segment’s justification on a band (B16)', () => {
    const run = drawing([], {
      follow,
      typeId: 'wall',
      continued: { points: saved, typeId: 'wall', justification: 'right' },
    })
    expect(run.state().justification).toBe('right')
    run.space()
    expect(run.state().justification).toBe('left')
    const sweep = sweepOf(run)
    sweep({ x: 40, y: 100 }, B, 40)
    sweep(B, { x: 120, y: 60 }, 20)
    run.click({ x: 120, y: 60 })
    run.enter()
    // The saved segment keeps Right (the item's); the route's two are Left.
    expect(run.edits).toEqual([
      {
        id: 'p1',
        geometry: {
          points: [
            saved[0],
            { ...saved[1], justification: 'left' },
            { ...B, justification: 'left' },
            { x: 120, y: 60 },
          ],
        },
      },
    ])
  })
})

describe('Detect on a band with no beam pair (pdf-detect-follow.md, DF-7)', () => {
  const single = followOf(new DrawnPage().segment(20, 100, 120, 100).linework())
  const follow: PdfLineFollow = () => single

  it('follows a single line, the path on it so the band lies at the run’s justification', () => {
    const run = drawing(beam, { follow, typeId: 'wall' })
    run.send({ type: 'typed', input: { field: JUSTIFICATION_FIELD, value: 'left' } })
    run.click({ x: 40, y: 100 })
    sweepOf(run)({ x: 40, y: 100 }, { x: 80, y: 100 }, 20)
    expect(run.state().detection.beam?.strip ?? null).toBeNull()
    expect((draftOf(run, PDF_ROUTE_DRAFT)!.geometry as { points: Point2[] }).points).toEqual([
      { x: 40, y: 100 },
      { x: 80, y: 100 },
    ])
    run.click({ x: 80, y: 100 })
    run.enter()
    expect(run.commits).toHaveLength(1)
    const { points, overrides } = run.commits[0]
    expect(points).toEqual([
      { x: 40, y: 100 },
      { x: 80, y: 100 },
    ])
    expect(overrides).toEqual({ justification: 'left' })
    // Left puts the band beside the line, all on one side of it.
    const box = run.bandBox(points, 'wall', { justification: 'left' } as never)
    expect(box.minY >= 100 - 1e-9 || box.maxY <= 100 + 1e-9).toBe(true)
    const centre = run.bandBox(points, 'wall', {} as never)
    expect(centre.minY).toBeLessThan(100)
    expect(centre.maxY).toBeGreaterThan(100)
  })

  it('a beam pair still goes first, and its lock holds', () => {
    // The single line runs on between the beam's edges at y 50.
    const run = drawing(beam, {
      follow: () =>
        followOf(new DrawnPage().segment(20, 50, 120, 50).segment(20, 100, 120, 100).linework()),
      typeId: 'wall',
    })
    run.click({ x: 40, y: 50 })
    sweepOf(run)({ x: 40, y: 50 }, { x: 80, y: 50.5 }, 20)
    expect(run.state().detection.beam?.strip).toBeTruthy()
    expect(draftOf(run, PDF_ROUTE_DRAFT)).toBeUndefined()
  })
})

describe('Tab after a run taken in one click (pdf-linear-detect.md, LD9)', () => {
  /** A core 60 × 40 mm outside, its walls 4 mm (200 real), with a wall across the middle. */
  const ring = (x0: number, y0: number, x1: number, y1: number) => [
    line({ x: x0, y: y0 }, { x: x1, y: y0 }),
    line({ x: x1, y: y0 }, { x: x1, y: y1 }),
    line({ x: x1, y: y1 }, { x: x0, y: y1 }),
    line({ x: x0, y: y1 }, { x: x0, y: y0 }),
  ]
  const core = [...ring(20, 20, 80, 60), ...ring(24, 24, 48, 56), ...ring(52, 24, 76, 56)]
  const tab = { type: 'typed', input: { field: PDF_TAB_FIELD, value: 1 } } as const
  /** The run with every commit and edit put in its document, as the host does. */
  const hosted = (lines: readonly BeamEdgeLine[], options: Parameters<typeof drawing>[1] = {}) => {
    const run = drawing(lines, options)
    const { document } = run.context
    const linears = () =>
      document.records.markups.filter((m) => m.kind === 'measure-polylength') as unknown as {
        id: string
        geometry: { points: Point2[] }
      }[]
    // The document rounds what it saves to 0.001 mm.
    const kept = (points: readonly Point2[]) =>
      points.map((p) => ({ x: Math.round(p.x * 1e3) / 1e3, y: Math.round(p.y * 1e3) / 1e3 }))
    const settle = () => {
      const made = linears().filter((m) => m.id.startsWith('run-')).length
      run.commits.slice(made).forEach((commit, i) => {
        const markup = createMeasurementMarkup(
          document,
          {
            kind: 'measure-polylength',
            pageId: 'page-1',
            geometry: { points: kept(commit.points) },
            author: 'Ann',
          },
          () => `run-${made + i}`,
        )
        document.records.markups.push({ ...markup, typeId: 'wall' } as typeof markup)
      })
      for (const edit of run.edits.splice(0) as { id: string; geometry: { points: Point2[] } }[])
        linears().find((m) => m.id === edit.id)!.geometry = {
          points: kept(edit.geometry.points),
        }
    }
    return {
      ...run,
      click: (p: Point2) => {
        run.click(p)
        settle()
      },
      tab: () => {
        run.send(tab)
        settle()
      },
      takesTab: () => !!run.tool.tab?.(run.state()),
      saved: () => linears().filter((m) => m.id.startsWith('run-')),
    }
  }
  const rounded = (points: readonly Point2[]) =>
    points.map((p) => [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10])

  it('goes round a core one wall a Tab, closing into one Linear', () => {
    // Off the round tenths, so what is saved is not what was drawn.
    const off = 1 / 3e3
    const run = hosted(
      core.map((l) => line({ x: l.a.x, y: l.a.y + off }, { x: l.b.x, y: l.b.y + off })),
    )
    run.click({ x: 60, y: 22 })
    expect(run.takesTab()).toBe(true)
    // The click stops where the wall across breaks the inner line; the last Tab takes that rest.
    for (let i = 0; i < 4; i++) {
      expect(run.takesTab(), String(i)).toBe(true)
      run.tab()
    }
    expect(run.takesTab()).toBe(false)
    expect(run.saved()).toHaveLength(1)
    const points = rounded(run.saved()[0].geometry.points)
    // Closed halfway along the first wall, so every corner is mitred.
    expect(points).toHaveLength(6)
    expect(points[0]).toEqual(points[5])
    expect(points[0]).toEqual([50, 22])
    expect(points.slice(1, 5).sort()).toEqual([
      [22, 22],
      [22, 58],
      [78, 22],
      [78, 58],
    ])
    // The wall across the middle is one more click, and offers nothing already taken off.
    run.click({ x: 50, y: 40 })
    expect(run.saved()).toHaveLength(2)
    expect(run.takesTab()).toBe(false)
  })

  it('keeps the band on the walls for Left and Right', () => {
    for (const steps of [1, 2]) {
      const run = hosted(core)
      for (let i = 0; i < steps; i++) run.space()
      run.click({ x: 60, y: 22 })
      for (let i = 0; i < 4; i++) run.tab()
      const xs = run.saved()[0].geometry.points.map((p) => p.x)
      const box = [Math.min(...xs), Math.max(...xs)].map(Math.round)
      expect([
        [20, 80],
        [24, 76],
      ]).toContainEqual(box)
    }
  })

  it('takes the rest of a wall past the joint of a cross wall on the same Linear', () => {
    // Without its left wall, so the only way on is through the joint.
    const open = hosted(core.filter((l) => !(l.a.x < 25 && l.b.x < 25)))
    open.click({ x: 40, y: 22 })
    open.tab()
    expect(open.saved()).toHaveLength(1)
    expect(rounded(open.saved()[0].geometry.points)).toEqual([
      [24, 22],
      [76, 22],
    ])
  })

  it('goes straight on past a column as a run of its own, and stops at the last', () => {
    const run = hosted(beam, { obstacles: [column] })
    run.click({ x: 50, y: 50 })
    run.tab()
    expect(run.saved().map((m) => rounded(m.geometry.points))).toEqual([
      [
        [20, 50],
        [60, 50],
      ],
      [
        [66, 50],
        [120, 50],
      ],
    ])
    expect(run.takesTab()).toBe(false)
  })

  it('goes from bay to bay where each bay has edges of its own', () => {
    // Each bay's edges stop at the columns, as wide as the beam, and miss each other by rounding.
    const bays = [20, 60, 100].flatMap((x, i) =>
      [48, 52].map((y) => line({ x, y: y + i * 2e-4 }, { x: x + 36, y: y + i * 2e-4 })),
    )
    const run = hosted(bays, {
      obstacles: [56, 96].map((x) => ({
        points: [
          { x, y: 48 },
          { x: x + 4, y: 48 },
          { x: x + 4, y: 52 },
          { x, y: 52 },
        ],
        box: { minX: x, minY: 48, maxX: x + 4, maxY: 52 },
      })),
    })
    run.click({ x: 30, y: 50 })
    run.tab()
    run.tab()
    expect(run.takesTab()).toBe(false)
    expect(run.saved().map((m) => rounded(m.geometry.points).map(([x]) => x))).toEqual([
      [20, 56],
      [60, 96],
      [100, 136],
    ])
  })

  it('after an Undo goes on from the Linear as it is, and with none left ends', () => {
    const run = hosted(core)
    run.click({ x: 60, y: 22 })
    const before = structuredClone(run.saved()[0].geometry)
    run.tab()
    const once = structuredClone(run.saved()[0].geometry)
    run.saved()[0].geometry = before
    run.tab()
    expect(run.saved()[0].geometry).toEqual(once)
    run.context.document.records.markups.length = 0
    run.tab()
    expect(run.takesTab()).toBe(false)
  })

  it('leaves Tab to the snaps once something else is started', () => {
    const run = hosted(core)
    run.click({ x: 60, y: 22 })
    run.move({ x: 10, y: 80 })
    expect(run.takesTab()).toBe(true)
    run.click({ x: 10, y: 80 })
    expect(run.takesTab()).toBe(false)
  })
})

describe('an Area closed from a point mid-line (DF11)', () => {
  const outline = followOf(
    new DrawnPage()
      .line(
        [A, B, C, D].map((p): [number, number] => [p.x, p.y]),
        { widthMm: 0.35 },
        true,
      )
      .linework(),
  )

  it('closes on the first point when the route comes round past it', () => {
    const run = drawing([], { follow: () => outline, kind: 'measure-area' })
    const sweep = sweepOf(run)
    const P = { x: 60, y: 100 }
    run.click(P)
    sweep(P, B, 60)
    sweep(B, C, 60)
    sweep(C, D, 100)
    sweep(D, A, 60)
    sweep(A, { x: 60.4, y: 100 }, 40)
    expect(chainMeasureStatusRow(run.state(), run.context.document).prompt).toContain(
      'Click closes the outline',
    )
    run.click({ x: 60.4, y: 100 })
    expect(run.commits).toHaveLength(1)
    const geometry = run.commits[0].geometry as { points?: Point2[]; loops?: Point2[][] }
    const ring = (geometry.loops?.[0] ?? geometry.points ?? []).map(({ x, y }) => ({ x, y }))
    expect(ring).toEqual([P, B, C, D, A])
  })
})

describe('Detect’s helper line, Tab and ⌘/Ctrl-click (pdf-detect-follow.md, DF19 to DF29)', () => {
  /** Along y 100 from x 20 to 120 (0.35 mm), then up to y 40 in another weight (0.7 mm). */
  const styled = followOf(
    new DrawnPage()
      .segment(20, 100, 120, 100, { widthMm: 0.35 })
      .segment(120, 100, 120, 40, { widthMm: 0.7 })
      .linework(),
  )
  /** An L in one style. */
  const ell = followOf(
    new DrawnPage().segment(20, 100, 120, 100).segment(120, 100, 120, 40).linework(),
  )
  /** A rectangle whose sides alternate two weights: a style change at every corner. */
  const mixed = followOf(
    new DrawnPage()
      .segment(A.x, A.y, B.x, B.y, { widthMm: 0.35 })
      .segment(B.x, B.y, C.x, C.y, { widthMm: 0.7 })
      .segment(C.x, C.y, D.x, D.y, { widthMm: 0.35 })
      .segment(D.x, D.y, A.x, A.y, { widthMm: 0.7 })
      .linework(),
  )
  const helped = (page = styled, options: Parameters<typeof drawing>[1] = {}) =>
    drawing([], { follow: () => page, typeId: 'plain', sweep: false, ...options })
  const tab = (run: ReturnType<typeof helped>) => {
    const step = run.tool.reduce(
      run.state(),
      { type: 'typed', input: { field: PDF_TAB_FIELD, value: 1 } },
      run.context,
    ) as { reveal?: { pageId: string; point: Point2 } }
    run.send({ type: 'typed', input: { field: PDF_TAB_FIELD, value: 1 } })
    return step.reveal
  }
  const prompt = (run: ReturnType<typeof helped>) =>
    chainMeasureStatusRow(run.state(), run.context.document).prompt ?? ''
  const helper = (run: ReturnType<typeof helped>) =>
    (draftOf(run, PDF_LOOK_AHEAD_DRAFT)?.geometry as { points: Point2[] } | undefined)?.points

  it('shows the helper from the last point, faint, with no route, and a plain click places a point', () => {
    const run = helped()
    expect(run.state().detection.sweep).toBeUndefined()
    run.click({ x: 40, y: 100 })
    expect(run.tool.tab?.(run.state())).toBe(false)
    sweepOf(run)({ x: 40, y: 100 }, { x: 60, y: 100 }, 10)
    // From the point to the change of style, past the cursor; no strong route.
    expect(helper(run)).toEqual([
      { x: 40, y: 100 },
      { x: 120, y: 100 },
    ])
    expect(draftOf(run, PDF_ROUTE_DRAFT)).toBeUndefined()
    expect(run.tool.tab?.(run.state())).toBe(true)
    expect(run.tool.modClick?.(run.state())).toBe(true)
    expect(prompt(run)).toContain('Tab takes the faint line; ⌘/Ctrl-click takes it on to the end.')
    // A plain click is a plain point, as before Detect.
    run.click({ x: 60, y: 100 })
    expect(runningLine(run.state())).toEqual([
      { x: 40, y: 100 },
      { x: 60, y: 100 },
    ])
  })

  it('Tab takes the helper, the point at its end, asks the view to show it, and goes on past the change of style', () => {
    const run = helped()
    run.click({ x: 40, y: 100 })
    sweepOf(run)({ x: 40, y: 100 }, { x: 60, y: 100 }, 10)
    expect(tab(run)).toEqual({ pageId: 'page-1', point: { x: 120, y: 100 } })
    expect(runningLine(run.state())).toEqual([
      { x: 40, y: 100 },
      { x: 120, y: 100 },
    ])
    // The next helper, in the new weight, with the cursor where it was.
    expect(helper(run)).toEqual([
      { x: 120, y: 100 },
      { x: 120, y: 40 },
    ])
    // Moving the cursor away from the point keeps it.
    run.move({ x: 61, y: 100 })
    expect(helper(run)).toEqual([
      { x: 120, y: 100 },
      { x: 120, y: 40 },
    ])
    tab(run)
    expect(runningLine(run.state())).toEqual([
      { x: 40, y: 100 },
      { x: 120, y: 100 },
      { x: 120, y: 40 },
    ])
    // A dead end: no helper, Tab is the snaps' again.
    expect(run.tool.tab?.(run.state())).toBe(false)
    run.enter()
    expect(run.commits[0].points).toEqual([
      { x: 40, y: 100 },
      { x: 120, y: 100 },
      { x: 120, y: 40 },
    ])
  })

  it('steps back one Tab’s commit whole (DF25)', () => {
    const run = helped(ell)
    run.click({ x: 40, y: 100 })
    sweepOf(run)({ x: 40, y: 100 }, { x: 60, y: 100 }, 10)
    // One line a Tab (DF29): to the corner, then round it.
    tab(run)
    expect(runningLine(run.state())).toEqual([
      { x: 40, y: 100 },
      { x: 120, y: 100 },
    ])
    tab(run)
    expect(runningLine(run.state())).toEqual([
      { x: 40, y: 100 },
      { x: 120, y: 100 },
      { x: 120, y: 40 },
    ])
    run.send({ type: 'step-back' })
    expect(runningLine(run.state())).toEqual([
      { x: 40, y: 100 },
      { x: 120, y: 100 },
    ])
  })

  it('round a column, one side a Tab, never past the run’s first point (DF29)', () => {
    // A 10 mm column, a 0.5 mm stroke and a fill repeating it: the owner's case.
    const ring: [number, number][] = [
      [50, 50],
      [60, 50],
      [60, 60],
      [50, 60],
    ]
    const column = followOf(
      new DrawnPage().line(ring, { widthMm: 0.5 }, true).fill([ring]).linework(),
    )
    const [nw, ne, se, sw] = ring.map(([x, y]) => ({ x, y }))
    const mid = { x: 55, y: 60 }
    for (const kind of ['measure-polylength', 'measure-area'] as const)
      for (const [start, cursor, sides] of [
        // From a corner, the cursor at the middle of its side.
        [sw, mid, [se, ne, nw, sw]],
        // From a corner, the cursor at the column's center: its sweep goes along the bottom first,
        // so that side first, and round to the corner, not past it.
        [sw, { x: 55, y: 55 }, [se, ne, nw, sw]],
        // From the middle of a side, the cursor at the middle of the next.
        [mid, { x: 60, y: 55 }, [se, ne, nw, sw, mid]],
      ] as const) {
        const run = helped(column, { kind })
        run.click(start)
        sweepOf(run)(start, cursor, 10)
        expect(helper(run)).toEqual([start, sides[0]])
        const placed = [start]
        for (const [i, side] of sides.entries()) {
          const last = i === sides.length - 1
          if (!last) expect(helper(run)).toEqual([placed.at(-1), side])
          tab(run)
          placed.push(side)
          if (kind === 'measure-polylength' || !last)
            expect(runningLine(run.state())).toEqual(placed)
        }
        if (kind === 'measure-polylength') {
          // A Linear ends on its first point: nothing past it, Tab is the snaps' again.
          expect(run.tool.tab?.(run.state())).toBe(false)
          expect(run.commits).toHaveLength(0)
        } else {
          // The last Tab closed the outline on its first point, through the session's close.
          expect(run.commits).toHaveLength(1)
          const geometry = run.commits[0].geometry as { points?: Point2[]; loops?: Point2[][] }
          const saved = (geometry.loops?.[0] ?? geometry.points ?? []).map(({ x, y }) => ({ x, y }))
          expect(saved).toEqual(placed.slice(0, -1))
        }
      }
  })

  it('from a corner, a cursor that rested just off it still shows the line it then goes along', () => {
    const ring: [number, number][] = [
      [50, 50],
      [60, 50],
      [60, 60],
      [50, 60],
    ]
    const column = followOf(
      new DrawnPage().line(ring, { widthMm: 0.5 }, true).fill([ring]).linework(),
    )
    for (const kind of ['measure-polylength', 'measure-area'] as const) {
      const run = helped(column, { kind })
      run.click({ x: 50, y: 60 })
      // A rest a pixel off the corner, beside the other side: the route's first piece has no length.
      for (let i = 0; i < 8; i++) run.move({ x: 50, y: 59.9 })
      sweepOf(run)({ x: 50, y: 59.9 }, { x: 55, y: 60 }, 20)
      expect(helper(run)).toEqual([
        { x: 50, y: 60 },
        { x: 60, y: 60 },
      ])
    }
  })

  it('⌘/Ctrl-click round a column is the whole loop, ending exactly on the first point (DF22, DF29)', () => {
    const ring: [number, number][] = [
      [50, 50],
      [60, 50],
      [60, 60],
      [50, 60],
    ]
    const column = followOf(
      new DrawnPage().line(ring, { widthMm: 0.5 }, true).fill([ring]).linework(),
    )
    const [nw, ne, se, sw] = ring.map(([x, y]) => ({ x, y }))
    const mid = { x: 55, y: 60 }
    for (const start of [sw, mid]) {
      const linear = helped(column)
      linear.click(start)
      sweepOf(linear)(start, { x: 60, y: 55 }, 10)
      linear.click({ x: 60, y: 55 }, 1, true)
      expect(runningLine(linear.state())).toEqual(
        start === sw ? [sw, se, ne, nw, sw] : [mid, se, ne, nw, sw, mid],
      )
      for (const kind of ['measure-area', 'measure-perimeter'] as const) {
        const run = helped(column, { kind })
        run.click(start)
        sweepOf(run)(start, { x: 60, y: 55 }, 10)
        run.click({ x: 60, y: 55 }, 1, true)
        expect(run.commits).toHaveLength(1)
        const geometry = run.commits[0].geometry as { points?: Point2[]; loops?: Point2[][] }
        const saved = (geometry.loops?.[0] ?? geometry.points ?? []).map(({ x, y }) => ({ x, y }))
        expect(saved).toEqual(start === sw ? [sw, se, ne, nw] : [mid, se, ne, nw, sw])
      }
    }
  })

  it('⌘/Ctrl-click takes helpers on round an Area until it closes, in one commit (DF22)', () => {
    for (const kind of ['measure-area', 'measure-perimeter'] as const) {
      const run = helped(mixed, { kind })
      run.click(A)
      sweepOf(run)(A, { x: 60, y: 100 }, 10)
      expect(helper(run)).toEqual([A, B])
      run.click({ x: 60, y: 100 }, 1, true)
      expect(run.commits).toHaveLength(1)
      const geometry = run.commits[0].geometry as { points?: Point2[]; loops?: Point2[][] }
      const ring = (geometry.loops?.[0] ?? geometry.points ?? []).map(({ x, y }) => ({ x, y }))
      expect(ring).toEqual([A, B, C, D])
    }
  })

  it('⌘/Ctrl-click on a Linear stops at its first point, and a step back takes it whole', () => {
    const run = helped(mixed)
    run.click({ x: 60, y: 100 })
    sweepOf(run)({ x: 60, y: 100 }, { x: 80, y: 100 }, 10)
    run.click({ x: 80, y: 100 }, 1, true)
    expect(runningLine(run.state())).toEqual([{ x: 60, y: 100 }, B, C, D, A, { x: 60, y: 100 }])
    expect(run.commits).toHaveLength(0)
    run.send({ type: 'step-back' })
    expect(runningLine(run.state())).toEqual([{ x: 60, y: 100 }])
  })

  it('⌘/Ctrl-click stops at a fork', () => {
    // A T: the stem at x 120 goes both up and down from the line's end.
    const tee = followOf(
      new DrawnPage()
        .segment(20, 100, 120, 100, { widthMm: 0.35 })
        .segment(120, 40, 120, 160, { widthMm: 0.7 })
        .linework(),
    )
    const run = helped(tee)
    run.click({ x: 40, y: 100 })
    sweepOf(run)({ x: 40, y: 100 }, { x: 60, y: 100 }, 10)
    run.click({ x: 60, y: 100 }, 1, true)
    expect(runningLine(run.state())).toEqual([
      { x: 40, y: 100 },
      { x: 120, y: 100 },
    ])
    // DF27: a way of the fork shows for a Tab. The cursor, level behind the point, points to
    // neither: the straightest, here a tie, so the first found.
    expect(run.tool.tab?.(run.state())).toBe(true)
    expect(helper(run)).toEqual([
      { x: 120, y: 100 },
      { x: 120, y: 40 },
    ])
  })

  it('at a fork shows the way the cursor points to, switches live, and Tab takes it (DF27)', () => {
    const tee = followOf(
      new DrawnPage()
        .segment(20, 100, 120, 100, { widthMm: 0.35 })
        .segment(120, 40, 120, 160, { widthMm: 0.35 })
        .linework(),
    )
    const up = [
      { x: 120, y: 100 },
      { x: 120, y: 40 },
    ]
    const down = [
      { x: 120, y: 100 },
      { x: 120, y: 160 },
    ]
    const run = helped(tee)
    run.click({ x: 40, y: 100 })
    sweepOf(run)({ x: 40, y: 100 }, { x: 60, y: 100 }, 10)
    tab(run)
    expect(runningLine(run.state())).toEqual([
      { x: 40, y: 100 },
      { x: 120, y: 100 },
    ])
    // The cursor stayed behind the new point, level with it: it points to no way, so the
    // straightest (here the first found) shows, and Tab still takes a helper.
    expect(run.tool.tab?.(run.state())).toBe(true)
    // Far from the point, anywhere on screen: the side it is on chooses.
    run.move({ x: 60, y: 60 })
    expect(helper(run)).toEqual(up)
    run.move({ x: 60, y: 140 })
    expect(helper(run)).toEqual(down)
    run.move({ x: 125, y: 95 })
    expect(helper(run)).toEqual(up)
    // Right on the point: the way shown last stays.
    run.move({ x: 120.05, y: 100 })
    expect(helper(run)).toEqual(up)
    tab(run)
    expect(runningLine(run.state())).toEqual([{ x: 40, y: 100 }, ...up])
    // A dead end: no helper.
    expect(run.tool.tab?.(run.state())).toBe(false)
  })

  it('a point placed at a fork shows the way the cursor points to (DF27)', () => {
    const tee = followOf(
      new DrawnPage().segment(20, 100, 120, 100).segment(120, 40, 120, 160).linework(),
    )
    const run = helped(tee)
    run.click({ x: 40, y: 100 })
    run.click({ x: 120, y: 100 })
    run.move({ x: 100, y: 150 })
    expect(helper(run)).toEqual([
      { x: 120, y: 100 },
      { x: 120, y: 160 },
    ])
    expect(run.tool.tab?.(run.state())).toBe(true)
    // Along a line with no fork, a placed point shows nothing until the cursor goes along it.
    const plain = helped(tee)
    plain.click({ x: 40, y: 100 })
    plain.click({ x: 60, y: 100 })
    plain.move({ x: 100, y: 150 })
    expect(helper(plain)).toBeUndefined()
  })

  it('Tab after Tab goes round the balcony one line at a time, steered by small nudges of the ghost: to the column, under it, up the step, to the slab edge’s T (DF27, DF29, DF30)', () => {
    const close = (points: Point2[] | undefined, expected: Point2[]) => {
      expect(points?.length, JSON.stringify(points)).toBe(expected.length)
      points!.forEach((p, i) => {
        expect(p.x).toBeCloseTo(expected[i].x, 3)
        expect(p.y).toBeCloseTo(expected[i].y, 3)
      })
    }
    const run = helped(followOf(balconyPage(-150, -250).linework()))
    run.click({ x: 40, y: 140.5 })
    sweepOf(run)({ x: 40, y: 140.5 }, { x: 45, y: 140.5 }, 10)
    // The real pointer stays near (45, 140.5): each step below is a nudge of under 1 mm (10 px).
    let real = { x: 45, y: 140.5 }
    const nudge = (dx: number, dy: number) => {
      real = { x: real.x + dx, y: real.y + dy }
      run.move(real)
    }
    close(helper(run), [
      { x: 40, y: 140.5 },
      { x: 52.5, y: 140.5 },
    ])
    tab(run)
    // At the column's face, a fork: the ghost on the point shows a way; a nudge chooses.
    expect(run.tool.tab?.(run.state())).toBe(true)
    nudge(0, 0.8)
    close(helper(run), [
      { x: 52.5, y: 140.5 },
      { x: 52.5, y: 145.6 },
    ])
    // Nudged the other way (the owner's way, under the column): switched live.
    nudge(0, -1.6)
    close(helper(run), [
      { x: 52.5, y: 140.5 },
      { x: 52.5, y: 137.6 },
    ])
    tab(run)
    // Round the corner: the column's side, one line, the one way on.
    close(helper(run), [
      { x: 52.5, y: 137.6 },
      { x: 65.2, y: 137.6 },
    ])
    tab(run)
    // The corner where the step goes on: unnudged, the walk's own way round the column shows; a
    // nudge up the step takes that instead.
    close(helper(run), [
      { x: 65.2, y: 137.6 },
      { x: 65.2, y: 145.6 },
    ])
    nudge(0, -0.8)
    close(helper(run), [
      { x: 65.2, y: 137.6 },
      { x: 65.2, y: 132.3 },
    ])
    tab(run)
    // Along the step to its far corner: the tick touching it does not end the line.
    close(helper(run), [
      { x: 65.2, y: 132.3 },
      { x: 109.2, y: 132.3 },
    ])
    tab(run)
    close(helper(run), [
      { x: 109.2, y: 132.3 },
      { x: 109.2, y: 120.2 },
    ])
    tab(run)
    // The slab edge's T: nudged west.
    nudge(-0.8, 0)
    close(helper(run), [
      { x: 109.2, y: 120.2 },
      { x: 27.9, y: 120.2 },
    ])
    close(runningLine(run.state()), [
      { x: 40, y: 140.5 },
      { x: 52.5, y: 140.5 },
      { x: 52.5, y: 137.6 },
      { x: 65.2, y: 137.6 },
      { x: 65.2, y: 132.3 },
      { x: 109.2, y: 132.3 },
      { x: 109.2, y: 120.2 },
    ])
    // Backspace takes the last Tab whole: one line.
    run.send({ type: 'step-back' })
    close(runningLine(run.state()), [
      { x: 40, y: 140.5 },
      { x: 52.5, y: 140.5 },
      { x: 52.5, y: 137.6 },
      { x: 65.2, y: 137.6 },
      { x: 65.2, y: 132.3 },
      { x: 109.2, y: 132.3 },
    ])
  })

  describe('the ghost cursor after a Tab (DF30)', () => {
    const tee = followOf(
      new DrawnPage()
        .segment(20, 100, 120, 100, { widthMm: 0.35 })
        .segment(120, 40, 120, 160, { widthMm: 0.35 })
        .linework(),
    )
    const up = [
      { x: 120, y: 100 },
      { x: 120, y: 40 },
    ]
    const down = [
      { x: 120, y: 100 },
      { x: 120, y: 160 },
    ]
    const ghostAt = (run: ReturnType<typeof helped>) => {
      const drafts = run.preview().drafts
      const h = drafts.find((d) => d.id === `${PDF_GHOST_DRAFT}-h`)
      const v = drafts.find((d) => d.id === `${PDF_GHOST_DRAFT}-v`)
      if (!h || !v) return null
      const [a, b] = (h.geometry as { points: Point2[] }).points
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    }
    const live = (run: ReturnType<typeof helped>) => {
      const tool = run.state().sketch?.machine.toolState
      return tool?.tool === 'chain' ? tool.live : null
    }
    /** A run Tabbed to the T, the real pointer 60 mm (600 px) behind it at (60, 100). */
    const tabbed = () => {
      const run = helped(tee)
      run.click({ x: 40, y: 100 })
      sweepOf(run)({ x: 40, y: 100 }, { x: 60, y: 100 }, 10)
      tab(run)
      return run
    }

    it('starts on the new point, and a small nudge chooses the way, wherever the real pointer is', () => {
      const run = tabbed()
      expect(ghostAt(run)).toEqual({ x: 120, y: 100 })
      // 0.6 mm up (6 px) from the real pointer far behind the point: the way up.
      run.move({ x: 60, y: 99.4 })
      expect(helper(run)).toEqual(up)
      const at = ghostAt(run)!
      expect(at.x).toBeCloseTo(120, 6)
      expect(at.y).toBeCloseTo(99.4, 6)
      // The rubber band runs to the ghost, not to the real pointer.
      expect(live(run)?.x).toBeCloseTo(120, 6)
      expect(live(run)?.y).toBeCloseTo(99.4, 6)
      run.move({ x: 60, y: 100.6 })
      expect(helper(run)).toEqual(down)
      // Within the dead zone (2 px from where the pointer was at the Tab): the way shown last.
      run.move({ x: 60.2, y: 100 })
      expect(helper(run)).toEqual(down)
      tab(run)
      expect(runningLine(run.state())).toEqual([{ x: 40, y: 100 }, ...down])
    })

    it('is dropped by a click, which places its point at the real pointer', () => {
      const run = tabbed()
      run.move({ x: 60, y: 99.4 })
      expect(ghostAt(run)).not.toBeNull()
      run.click({ x: 60, y: 99.4 })
      expect(ghostAt(run)).toBeNull()
      expect(runningLine(run.state()).at(-1)).toEqual({ x: 60, y: 99.4 })
    })

    it('is dropped by a large move, and the real pointer chooses again (DF27)', () => {
      const run = tabbed()
      run.move({ x: 60, y: 99.4 })
      expect(helper(run)).toEqual(up)
      // 15 mm (150 px) from where the pointer was at the Tab: past `ghostReleasePx`.
      run.move({ x: 60, y: 115 })
      expect(ghostAt(run)).toBeNull()
      expect(helper(run)).toEqual(down)
      expect(live(run)).toEqual({ x: 60, y: 115 })
      // Gone for good: a move back near does not bring it back.
      run.move({ x: 60, y: 99.4 })
      expect(ghostAt(run)).toBeNull()
    })

    it('is dropped by Escape and by leaving the view', () => {
      const run = tabbed()
      expect(run.state().detection.ghost).toBeTruthy()
      run.send({ type: 'move', pointer: { ...run.state().detection.pointer!, left: true } })
      expect(run.state().detection.ghost ?? null).toBeNull()
      const again = tabbed()
      expect(again.state().detection.ghost).toBeTruthy()
      again.send({ type: 'escape' })
      expect(again.state().detection.ghost ?? null).toBeNull()
    })

    it('starts where ⌘/Ctrl-click stops at a fork', () => {
      const run = helped(tee)
      run.click({ x: 40, y: 100 })
      sweepOf(run)({ x: 40, y: 100 }, { x: 60, y: 100 }, 10)
      run.click({ x: 60, y: 100 }, 1, true)
      expect(runningLine(run.state()).at(-1)).toEqual({ x: 120, y: 100 })
      expect(ghostAt(run)).toEqual({ x: 120, y: 100 })
      run.move({ x: 60, y: 100.6 })
      expect(helper(run)).toEqual(down)
    })
  })

  it('drops the helper once the cursor leaves the line: Tab is the snaps’ and ⌘ the session’s again (DF14, DF21)', () => {
    for (const kind of ['measure-polylength', 'measure-area'] as const) {
      const run = helped(ell, { kind })
      run.click({ x: 40, y: 100 })
      sweepOf(run)({ x: 40, y: 100 }, { x: 60, y: 100 }, 10)
      expect(run.tool.tab?.(run.state())).toBe(true)
      // 60 mm off the line at 0.1 mm a pixel: far past `releasePx`.
      sweepOf(run)({ x: 60, y: 100 }, { x: 60, y: 160 }, 30)
      expect(helper(run)).toBeUndefined()
      expect(run.tool.tab?.(run.state())).toBe(false)
      expect(prompt(run)).not.toContain('Tab takes the faint line')
      // An Area's ⌘ flips the Mode there again, as with no helper; a Linear's is the view's.
      expect(run.tool.modClick?.(run.state())).toBe(kind === 'measure-area')
      // Back along the line, it shows again.
      sweepOf(run)({ x: 60, y: 160 }, { x: 62, y: 100 }, 30)
      expect(run.tool.tab?.(run.state())).toBe(true)
      expect(helper(run)?.[0]).toEqual({ x: 40, y: 100 })
    }
  })

  it('with Detect off shows no helper and leaves Tab to the snaps', () => {
    const run = helped(styled, { detectOn: false })
    run.click({ x: 40, y: 100 })
    sweepOf(run)({ x: 40, y: 100 }, { x: 60, y: 100 }, 10)
    expect(helper(run)).toBeUndefined()
    expect(run.tool.tab?.(run.state())).toBe(false)
  })
})

describe('the preview of what ⌘/Ctrl-click takes, while the key is held (pdf-detect-follow.md, DF31, DF39)', () => {
  const ring: [number, number][] = [
    [50, 50],
    [60, 50],
    [60, 60],
    [50, 60],
  ]
  const column = followOf(
    new DrawnPage().line(ring, { widthMm: 0.5 }, true).fill([ring]).linework(),
  )
  const [nw, ne, se, sw] = ring.map(([x, y]) => ({ x, y }))
  /** An L whose top meets a crossing line: a T, where ⌘/Ctrl-click stops (a fork). */
  const ellTee = followOf(
    new DrawnPage()
      .segment(20, 100, 120, 100)
      .segment(120, 100, 120, 40)
      .segment(60, 40, 180, 40)
      .linework(),
  )
  const helped = (page: ReturnType<typeof followOf>, kind?: 'measure-area' | 'measure-perimeter') =>
    drawing([], { follow: () => page, typeId: 'plain', sweep: false, ...(kind ? { kind } : {}) })
  type Run = ReturnType<typeof helped>
  const prompt = (run: Run) => chainMeasureStatusRow(run.state(), run.context.document).prompt ?? ''
  const points = (run: Run, id: string) =>
    (draftOf(run, id)?.geometry as { points: Point2[] } | undefined)?.points
  const corners = (run: Run) =>
    run
      .preview()
      .drafts.filter((d) => d.id.startsWith(`${PDF_LOOP_PREVIEW_CORNER_DRAFT}-`))
      .map((d) => {
        const ps = (d.geometry as { points: Point2[] }).points
        const x = ps.reduce((sum, p) => sum + p.x, 0) / ps.length
        const y = ps.reduce((sum, p) => sum + p.y, 0) / ps.length
        return { x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 }
      })
  const centre = (ps: Point2[]) => ({
    x: Math.round((ps.reduce((sum, p) => sum + p.x, 0) / ps.length) * 1000) / 1000,
    y: Math.round((ps.reduce((sum, p) => sum + p.y, 0) / ps.length) * 1000) / 1000,
  })
  const savedRing = (run: Run) => {
    const geometry = run.commits[0].geometry as { points?: Point2[]; loops?: Point2[][] }
    return (geometry.loops?.[0] ?? geometry.points ?? []).map(({ x, y }) => ({ x, y }))
  }
  /** The run with its helper showing round the column from its south-west corner. */
  const atColumn = (kind?: 'measure-area' | 'measure-perimeter') => {
    const run = helped(column, kind)
    run.click(sw)
    sweepOf(run)(sw, { x: 60, y: 55 }, 10)
    return run
  }

  const key = (run: Run, on: boolean) =>
    run.send({ type: 'typed', input: { field: PDF_MOD_KEY_FIELD, value: on } })

  it('shows at once with the key, the pointer still, and goes with it; nothing at rest without it', () => {
    const run = helped(column, 'measure-area')
    expect(run.tool.modKey?.(run.state())).toBe(true)
    run.click(sw)
    sweepOf(run)(sw, { x: 60, y: 55 }, 10)
    for (let i = 0; i < 3; i++) run.move({ x: 60, y: 55 })
    expect(draftOf(run, PDF_LOOP_PREVIEW_DRAFT)).toBeUndefined()
    expect(prompt(run)).not.toContain('⌘/Ctrl-click:')
    key(run, true)
    expect(draftOf(run, PDF_LOOP_PREVIEW_DRAFT)).toBeDefined()
    expect(prompt(run)).toContain('⌘/Ctrl-click:')
    key(run, false)
    expect(draftOf(run, PDF_LOOP_PREVIEW_DRAFT)).toBeUndefined()
    expect(prompt(run)).not.toContain('⌘/Ctrl-click:')
  })

  it('shows whichever comes first: the key, then the helper as the cursor goes', () => {
    const run = helped(column, 'measure-area')
    run.click(sw)
    key(run, true)
    expect(draftOf(run, PDF_LOOP_PREVIEW_DRAFT)).toBeUndefined()
    for (let i = 1; i <= 10; i++) run.move({ x: 50 + i, y: 60 }, true)
    expect(points(run, PDF_LOOP_PREVIEW_DRAFT)).toEqual([se, ne, nw, sw])
  })

  it('a pointer sample without the key clears a release that was lost; one with it sets it', () => {
    const run = atColumn('measure-area')
    key(run, true)
    expect(draftOf(run, PDF_LOOP_PREVIEW_DRAFT)).toBeDefined()
    run.move({ x: 60, y: 55 })
    expect(run.state().detection.modHeld).toBe(false)
    expect(draftOf(run, PDF_LOOP_PREVIEW_DRAFT)).toBeUndefined()
    run.move({ x: 60, y: 55 }, true)
    expect(draftOf(run, PDF_LOOP_PREVIEW_DRAFT)).toBeDefined()
  })

  it('round a closing loop: dashed from the next Tab’s end, a dot at each corner, a ring on the first point, the length and area, and ⌘/Ctrl-click commits exactly it', () => {
    for (const kind of ['measure-area', 'measure-perimeter'] as const) {
      const run = atColumn(kind)
      key(run, true)
      const preview = run.state().detection.loopPreview!
      expect(preview.stop).toBe('closes')
      // The helper (the next Tab) to the south-east corner, then dashed on round to the start.
      expect(preview.lines[0]).toEqual([sw, se])
      expect(points(run, PDF_LOOP_PREVIEW_DRAFT)).toEqual([se, ne, nw, sw])
      expect(draftOf(run, PDF_LOOP_PREVIEW_DRAFT)!.style.linePattern).toBe('dashed')
      expect(draftOf(run, PDF_LOOP_PREVIEW_DRAFT)!.style.strokeColor).toBe('#ff6a00')
      expect(corners(run)).toEqual([se, ne, nw])
      expect(centre(points(run, PDF_LOOP_PREVIEW_END_DRAFT)!)).toEqual(sw)
      expect(draftOf(run, PDF_LOOP_PREVIEW_END_DRAFT)!.kind).toBe('polygon')
      // 40 paper mm at 1:50, metric: 2000 mm; 100 mm² at 1:50: 0.25 m².
      expect(prompt(run)).toContain('⌘/Ctrl-click: 2000 mm, closes, 0.25 m².')
      run.click({ x: 60, y: 55 }, 1, true)
      expect(run.commits).toHaveLength(1)
      expect(savedRing(run)).toEqual(loopPreviewPath(preview.lines).slice(0, -1))
      expect(run.state().detection.loopPreview ?? null).toBe(null)
    }
  })

  it('on a Linear round the column, it closes on its first point as ⌘/Ctrl-click does', () => {
    const run = atColumn()
    key(run, true)
    const preview = run.state().detection.loopPreview!
    expect(preview.stop).toBe('closes')
    expect(prompt(run)).toContain('⌘/Ctrl-click: 2000 mm, closes.')
    run.click({ x: 60, y: 55 }, 1, true)
    expect(runningLine(run.state())).toEqual(loopPreviewPath(preview.lines))
    expect(runningLine(run.state())).toEqual([sw, se, ne, nw, sw])
  })

  it('stopping at a fork: dashed to it, a bar across the line there, the length to the fork, and ⌘/Ctrl-click takes exactly that', () => {
    const run = helped(ellTee)
    const start = { x: 40, y: 100 }
    run.click(start)
    sweepOf(run)(start, { x: 60, y: 100 }, 10)
    key(run, true)
    const preview = run.state().detection.loopPreview!
    expect(preview.stop).toBe('fork')
    expect(preview.lines).toEqual([
      [start, { x: 120, y: 100 }],
      [
        { x: 120, y: 100 },
        { x: 120, y: 40 },
      ],
    ])
    expect(points(run, PDF_LOOP_PREVIEW_DRAFT)).toEqual([
      { x: 120, y: 100 },
      { x: 120, y: 40 },
    ])
    expect(corners(run)).toEqual([{ x: 120, y: 100 }])
    // Across the line (it runs along y): level, centred on the fork.
    const bar = points(run, PDF_LOOP_PREVIEW_END_DRAFT)!
    expect(draftOf(run, PDF_LOOP_PREVIEW_END_DRAFT)!.kind).toBe('polyline')
    expect(bar[0].y).toBeCloseTo(40)
    expect(bar[1].y).toBeCloseTo(40)
    expect(centre(bar)).toEqual({ x: 120, y: 40 })
    // 140 paper mm at 1:50.
    expect(prompt(run)).toContain('⌘/Ctrl-click: 7000 mm to a fork.')
    run.click({ x: 60, y: 100 }, 1, true)
    expect(runningLine(run.state())).toEqual(loopPreviewPath(preview.lines))
  })

  it('follows the helper with the key held, through a Tab, and shows none with no helper', () => {
    const run = atColumn('measure-area')
    key(run, true)
    run.move({ x: 60, y: 55 }, true)
    expect(points(run, PDF_LOOP_PREVIEW_DRAFT)).toEqual([se, ne, nw, sw])
    run.send({ type: 'typed', input: { field: PDF_TAB_FIELD, value: 1 } })
    expect(points(run, PDF_LOOP_PREVIEW_DRAFT)).toEqual([ne, nw, sw])
    expect(prompt(run)).toContain('⌘/Ctrl-click: 1500 mm, closes, 0.25 m².')
    // A helper gone (Detect off): none, with the key still held.
    run.send({ type: 'typed', input: { field: LINEAR_DETECT_FIELD, value: false } })
    expect(draftOf(run, PDF_LOOP_PREVIEW_DRAFT)).toBeUndefined()
    expect(run.state().detection.modHeld).toBe(true)
  })

  it('works the walk out once per place: moves and a new press on the same point, way and line take the last one', () => {
    const run = atColumn('measure-area')
    key(run, true)
    const first = run.state().detection.loopPreview
    expect(first).toBeTruthy()
    for (const y of [56, 57, 58]) {
      run.move({ x: 60, y }, true)
      expect(run.state().detection.loopPreview).toBe(first)
    }
    key(run, false)
    expect(run.state().detection.loopPreview ?? null).toBe(null)
    key(run, true)
    expect(run.state().detection.loopPreview).toBe(first)
    // Another drawing point works it out again.
    run.send({ type: 'typed', input: { field: PDF_TAB_FIELD, value: 1 } })
    expect(run.state().detection.loopPreview).not.toBe(first)
  })
})
