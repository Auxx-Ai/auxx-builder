/**
 * The Offset tool's distance in the PDF sketch: it starts blank and the last one is remembered
 * until the app closes, in real mm on a calibrated page.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_OFFSET_OPTIONS } from '../../../editor/actions/tools/offset-options'
import { OFFSET_ZERO_REASON } from '../../../editor/actions/modify-reasons'
import {
  initialModifyTool,
  sketchModifyPrompt,
  sketchModifyReducer,
  type SketchModifyEvent,
  type SketchModifyState,
} from '../../../editor/sketch/modify-tools/tools'
import type { SnapSketchPointer } from '../../../editor/sketch/chain-tool'
import { DEFAULT_SNAP_SETTINGS } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import type { SketchChain } from '../../../geometry/sketch'
import {
  lengthFieldEntered,
  lengthFieldValid,
  type StatusField,
} from '../../../shell/ui/tool-status-bar'
import { markupHistory } from '../../commands/test-fixtures'
import type { PdfDocument } from '../../model/document'
import { createMeasurementMarkup } from '../../model/factory'
import type { PdfMarkup } from '../../model/markup'
import {
  memoryMarkupStyleDefaults,
  type PdfHostedTool,
  type PdfToolContext,
  type PdfToolEvent,
} from '../../tools/common'
import { createPdfChainMeasureTool } from '../../tools/measure/chain'
import { createPolygonSketchTool } from '../../tools/shapes/polygon-sketch'
import { createDrawZoneTool } from '../../tools/zone/draw-zone-tool'
import { pageToStack, stackPages } from '../../view/page-layout'
import { createPdfEditSketchTool, type EditSketchState } from './edit-sketch-tool'
import {
  appSketchOffsetMemory,
  memorySketchOffset,
  type PdfSketchOffsetMemory,
} from './offset-memory'
import { beginRegionSketch, reduceRegionSketch } from './region-sketch'
import {
  pdfSketchPrompt,
  pdfSketchStatusFields,
  type PdfSketchState,
  SKETCH_COMMAND_FIELD,
  SKETCH_MODIFY_FIELD,
  SKETCH_OFFSET_TOOL_COPY_FIELD,
  SKETCH_OFFSET_TOOL_DISTANCE_FIELD,
  SKETCH_OFFSET_TOOL_MODE_FIELD,
} from './sketch-session'

const FREE = { ...DEFAULT_SNAP_SETTINGS, master: false }

const room = [
  { x: 10, y: 10 },
  { x: 110, y: 10 },
  { x: 110, y: 110 },
  { x: 10, y: 110 },
]
const ON_THE_LINE = { x: 60, y: 10.3 }
const EMPTY_SPACE = { x: 300, y: 300 }

const markup = createMeasurementMarkup(
  markupHistory().document,
  { kind: 'measure-area', pageId: 'page-1', geometry: { loops: [room] }, author: 'Ann' },
  () => 'm1',
) as PdfMarkup

/** A document with the room; `ratio`: calibrated at it (real mm per paper mm). */
function documentAt(ratio?: number): PdfDocument {
  const { document } = markupHistory([markup])
  if (ratio)
    document.records.calibrations.push({
      id: 'c1',
      pageId: 'page-1',
      region: null,
      ratio,
      source: { kind: 'preset', presetId: 'arch-1-4' },
      format: {
        length: { units: 'imperial' as const, imperialDenominator: 16 },
        areaUnit: 'ft2' as const,
        areaDecimals: 2,
        volumeUnit: 'ft3' as const,
        volumeDecimals: 2,
        angleDecimals: 1,
        slopeFormat: 'rise-12' as const,
      },
    })
  return document
}

function contextOf(document: PdfDocument): PdfToolContext {
  let n = 0
  return {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `t${++n}`,
  }
}

const typed = (field: string, value: number | string | boolean, commit = false): PdfToolEvent => ({
  type: 'typed',
  input: { field, value, ...(commit ? { commit: true } : {}) },
})
const offsetTool = typed(SKETCH_MODIFY_FIELD, 'offset')
const moveTool = typed(SKETCH_MODIFY_FIELD, 'move')
const numerical = typed(SKETCH_OFFSET_TOOL_MODE_FIELD, 'numerical')
const distance = (mm: number) => typed(SKETCH_OFFSET_TOOL_DISTANCE_FIELD, mm)

const distanceField = (sketch: PdfSketchState, document: PdfDocument) =>
  pdfSketchStatusFields(sketch, document).find(
    (field) => 'field' in field && field.field === SKETCH_OFFSET_TOOL_DISTANCE_FIELD,
  ) as unknown as { valueMm: number; blank?: true; focusWhenBlank?: true }

const modifyOf = (sketch: PdfSketchState) => sketch.machine.toolState as SketchModifyState
const chainsOf = (sketch: PdfSketchState) => sketch.machine.session!.chains

/** One Edit sketch session on the room, step by step. */
function session(document: PdfDocument, offsetMemory: PdfSketchOffsetMemory | null) {
  const tool = createPdfEditSketchTool(markup.id, { offsetMemory, detectMemory: null })
  const context = contextOf(document)
  let state: EditSketchState = tool.begin(context)
  const pointer = (p: Point2) => ({
    stack: pageToStack(context.stack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    snap: FREE,
  })
  const send = (...events: PdfToolEvent[]) => {
    let error: string | undefined
    for (const event of events) {
      const step = tool.reduce(state, event, context)
      state = step.state
      error = step.error
    }
    return { sketch: state.sketch!, error, state }
  }
  return {
    send,
    move: (p: Point2): PdfToolEvent => ({ type: 'move', pointer: pointer(p) }),
    click: (p: Point2): PdfToolEvent => ({ type: 'click', pointer: pointer(p) }),
    field: () => distanceField(state.sketch!, document),
  }
}

afterEach(() => appSketchOffsetMemory.set(null))

describe('blank to placed (SOF5)', () => {
  it('starts blank with nothing remembered, the field asking for the cursor', () => {
    const run = session(documentAt(), memorySketchOffset())
    const { sketch } = run.send(offsetTool, numerical)
    expect(modifyOf(sketch).offset.distanceMm).toBe(0)
    expect(run.field().blank).toBe(true)
    expect(run.field().focusWhenBlank).toBe(true)
  })

  it('Numerical with no distance: no preview, the prompt, and a click places nothing unreported', () => {
    const run = session(documentAt(), memorySketchOffset())
    const before = chainsOf(run.send(offsetTool, numerical).sketch)
    const hovered = run.send(run.move(ON_THE_LINE)).sketch
    expect(modifyOf(hovered).preview).toBeNull()
    expect(modifyOf(hovered).error).toBe('')
    expect(pdfSketchPrompt(hovered)).toContain('Type a distance')
    for (const event of [run.click(ON_THE_LINE), run.click(EMPTY_SPACE)]) {
      const step = run.send(event)
      expect(step.error).toBeUndefined()
      expect(modifyOf(step.sketch).error).toBe('')
      expect(modifyOf(step.sketch).placed).toBe(0)
      expect(chainsOf(step.sketch)).toEqual(before)
    }
  })

  it('a distance in the bar takes it from blank to the preview and a placement', () => {
    const memory = memorySketchOffset()
    const run = session(documentAt(), memory)
    run.send(offsetTool, numerical, run.move(ON_THE_LINE), distance(5))
    expect(run.field().blank).toBeUndefined()
    const hovered = run.send(run.move(ON_THE_LINE)).sketch
    expect(modifyOf(hovered).preview).not.toBeNull()
    expect(pdfSketchPrompt(hovered)).not.toContain('Type a distance')
    expect(memory.get()).toEqual({ mm: 5, calibrated: false })
    const placed = run.send(run.click(ON_THE_LINE))
    expect(placed.error).toBeUndefined()
    const xs = chainsOf(placed.sketch)[0].vertices.map((vertex) => vertex.x)
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(90, 6)
  })

  it('Graphical does not need a distance: two points set it, and write it', () => {
    const memory = memorySketchOffset()
    const run = session(documentAt(), memory)
    const picked = run.send(offsetTool, run.click(ON_THE_LINE))
    expect(picked.error).toBeUndefined()
    const placed = run.send(run.move({ x: 60, y: 30 }), run.click({ x: 60, y: 30 }))
    expect(placed.error).toBeUndefined()
    expect(modifyOf(placed.sketch).placed).toBe(1)
    expect(memory.get()).toEqual({ mm: 20, calibrated: false })
  })

  it('a distance typed on the canvas places and is written', () => {
    const memory = memorySketchOffset()
    const run = session(documentAt(), memory)
    const placed = run.send(
      offsetTool,
      run.click(ON_THE_LINE),
      run.move({ x: 60, y: 30 }),
      typed('sketch:length', 7, true),
    )
    expect(modifyOf(placed.sketch).placed).toBe(1)
    expect(memory.get()).toEqual({ mm: 7, calibrated: false })
  })

  it('a refused bar value leaves it blank and writes nothing', () => {
    const memory = memorySketchOffset()
    const run = session(documentAt(), memory)
    run.send(offsetTool, numerical, distance(0))
    expect(run.field().blank).toBe(true)
    expect(memory.get()).toBeNull()
  })
})

describe('remembering (SOF6)', () => {
  it('restart in a session: a two-point placement comes back, without any store', () => {
    const run = session(documentAt(), null)
    run.send(
      offsetTool,
      run.click(ON_THE_LINE),
      run.move({ x: 60, y: 30 }),
      run.click({ x: 60, y: 30 }),
      moveTool,
      offsetTool,
      numerical,
    )
    expect(run.field().valueMm).toBeCloseTo(20, 6)
  })

  it('restart in a session keeps the mode and Copy as well', () => {
    const run = session(documentAt(), memorySketchOffset())
    const { sketch } = run.send(
      offsetTool,
      numerical,
      typed(SKETCH_OFFSET_TOOL_COPY_FIELD, true),
      distance(5),
      moveTool,
      offsetTool,
    )
    expect(modifyOf(sketch).offset).toMatchObject({ mode: 'numerical', copy: true, distanceMm: 5 })
  })

  it('Undo with the tool running goes on with the distance, or blank, not the shared default', () => {
    const blank = session(documentAt(), memorySketchOffset())
    const undone = blank.send(offsetTool, typed(SKETCH_COMMAND_FIELD, 'undo')).sketch
    expect(modifyOf(undone).offset).toMatchObject({ mode: 'graphical', distanceMm: 0, copy: false })
    const memory = memorySketchOffset()
    const set = session(documentAt(), memory)
    const placed = set.send(
      offsetTool,
      numerical,
      distance(5),
      set.move(ON_THE_LINE),
      set.click(ON_THE_LINE),
      typed(SKETCH_COMMAND_FIELD, 'undo'),
    )
    expect(modifyOf(placed.sketch).offset).toMatchObject({ mode: 'numerical', distanceMm: 5 })
    expect(memory.get()).toEqual({ mm: 5, calibrated: false })
  })

  it('a new session starts on the distance, with its own mode and Copy', () => {
    const memory = memorySketchOffset()
    session(documentAt(), memory).send(offsetTool, numerical, distance(5))
    const next = session(documentAt(), memory)
    const { sketch } = next.send(offsetTool)
    expect(modifyOf(sketch).offset).toMatchObject({ mode: 'graphical', distanceMm: 5, copy: false })
    // Remembered, not typed: Graphical still takes its distance from the two points.
    expect(modifyOf(sketch).offset.typed).toBeFalsy()
  })

  it('a page at another scale: 2 ft stays 2 ft', () => {
    const memory = memorySketchOffset()
    const twoFeet = 609.6
    const quarter = session(documentAt(48), memory)
    quarter.send(offsetTool, numerical, distance(twoFeet))
    expect(memory.get()!.mm).toBeCloseTo(twoFeet, 6)
    expect(memory.get()!.calibrated).toBe(true)
    const eighth = session(documentAt(96), memory)
    const { sketch } = eighth.send(offsetTool, numerical)
    expect(eighth.field().valueMm).toBeCloseTo(twoFeet, 6)
    expect(modifyOf(sketch).offset.distanceMm).toBeCloseTo(twoFeet / 96, 6)
  })

  it('a placement on a calibrated page writes real mm', () => {
    const memory = memorySketchOffset()
    const run = session(documentAt(48), memory)
    // 20 mm of paper at 48: 960 mm real.
    run.send(
      offsetTool,
      run.click(ON_THE_LINE),
      run.move({ x: 60, y: 30 }),
      run.click({ x: 60, y: 30 }),
    )
    expect(memory.get()!.mm).toBeCloseTo(960, 6)
    expect(memory.get()!.calibrated).toBe(true)
  })

  it('calibrated to uncalibrated starts blank, and the other way round', () => {
    const memory = memorySketchOffset()
    session(documentAt(48), memory).send(offsetTool, numerical, distance(609.6))
    const paper = session(documentAt(), memory)
    paper.send(offsetTool, numerical)
    expect(paper.field().blank).toBe(true)
    // Its own distance replaces the other sort's, which then blanks the calibrated page.
    paper.send(distance(5))
    expect(memory.get()).toEqual({ mm: 5, calibrated: false })
    const calibrated = session(documentAt(48), memory)
    calibrated.send(offsetTool, numerical)
    expect(calibrated.field().blank).toBe(true)
  })

  it('never touches the document', () => {
    const document = documentAt()
    const before = JSON.stringify(document)
    session(document, memorySketchOffset()).send(offsetTool, numerical, distance(5))
    expect(JSON.stringify(document)).toBe(before)
  })

  it('a session reads the store at the tool start, so another tile counts', () => {
    const memory = memorySketchOffset()
    const run = session(documentAt(), memory)
    run.send(moveTool)
    memory.set({ mm: 12, calibrated: false })
    run.send(offsetTool, numerical)
    expect(run.field().valueMm).toBeCloseTo(12, 6)
  })
})

describe('every host that begins a PDF sketch', () => {
  /** A bar edit in a first run of `tool`, then what a second run starts with. */
  const carries = <S>(tool: PdfHostedTool<S>, sketchOf: (state: S) => PdfSketchState | null) => {
    const document = documentAt()
    const context = contextOf(document)
    const steps = (...events: PdfToolEvent[]) => {
      let state = tool.begin(context)
      for (const event of events) state = tool.reduce(state, event, context).state
      return sketchOf(state)!
    }
    steps(offsetTool, numerical, distance(5))
    expect(appSketchOffsetMemory.get()).toEqual({ mm: 5, calibrated: false })
    const again = steps(offsetTool, numerical)
    expect(modifyOf(again).offset.distanceMm).toBeCloseTo(5, 6)
    appSketchOffsetMemory.set(null)
    expect(modifyOf(steps(offsetTool, numerical)).offset.distanceMm).toBe(0)
  }

  it('Edit sketch', () =>
    carries(createPdfEditSketchTool(markup.id, { detectMemory: null }), (state) => state.sketch))

  it('Polygon', () => carries(createPolygonSketchTool(), (state) => state.sketch))

  it('a chain measure', () =>
    carries(
      createPdfChainMeasureTool('measure-area', { memory: null, detectMemory: null }),
      (state) => state.sketch,
    ))

  it('Draw zone', () => carries(createDrawZoneTool(), (state) => state.inner.sketch))

  it('a clip sketch', () => {
    const memory = memorySketchOffset()
    const context = contextOf(documentAt())
    const begin = () =>
      beginRegionSketch({ pageId: 'page-1', outline: { loops: [room], masks: [] } })
    let state = begin()
    for (const event of [offsetTool, numerical, distance(5)])
      state = reduceRegionSketch(state, event, context, memory).state
    expect(memory.get()).toEqual({ mm: 5, calibrated: false })
    let next = begin()
    for (const event of [offsetTool, numerical])
      next = reduceRegionSketch(next, event, context, memory).state
    expect(modifyOf(next.sketch).offset.distanceMm).toBeCloseTo(5, 6)
  })
})

describe('the shared parts stay as they were outside the PDF', () => {
  const chain: SketchChain = {
    id: 'c',
    vertices: room.map((point, index) => ({ id: `c${index}`, ...point })),
    closed: true,
  }
  const context = {
    chains: [chain],
    selection: [],
    newVertexId: () => 'nv',
    newChainId: () => 'nc',
  }
  const sample = (p: Point2): SnapSketchPointer => ({
    input: p,
    mmPerPixel: 0.1,
    targets: { points: [], segments: [] },
  })

  it("a builder session's Offset still starts at its default, ready to place", () => {
    const state = initialModifyTool('offset')
    expect(state.offset).toEqual(DEFAULT_OFFSET_OPTIONS)
    expect(state.offset.distanceMm).toBe(1000)
    expect(state.offset.blankAllowed).toBeUndefined()
    expect(sketchModifyPrompt(state)).not.toContain('Type a distance')
  })

  it('without `blankAllowed`, a distance of 0 is still refused with its reason', () => {
    const zero: SketchModifyEvent = {
      type: 'offset-options',
      options: { mode: 'numerical', distanceMm: 0, copy: false },
    }
    const set = sketchModifyReducer(initialModifyTool('offset'), zero, context).state
    expect(sketchModifyPrompt(set)).not.toContain('Type a distance')
    const step = sketchModifyReducer(set, { type: 'click', pointer: sample(ON_THE_LINE) }, context)
    expect(step.chains).toBeUndefined()
    expect(step.state.error).toBe(OFFSET_ZERO_REASON)
  })
})

describe('the shared tool with `blankAllowed`', () => {
  const chain: SketchChain = {
    id: 'c',
    vertices: room.map((point, index) => ({ id: `c${index}`, ...point })),
    closed: true,
  }
  const context = {
    chains: [chain],
    selection: [],
    newVertexId: () => 'nv',
    newChainId: () => 'nc',
  }
  const pointer: SnapSketchPointer = {
    input: ON_THE_LINE,
    mmPerPixel: 0.1,
    targets: { points: [], segments: [] },
  }

  it.each(['numerical', 'graphical'] as const)(
    '%s: Enter on a hovered line waits instead of refusing the zero',
    (mode) => {
      const options: SketchModifyEvent = {
        type: 'offset-options',
        options: { mode, distanceMm: 0, copy: false, blankAllowed: true },
      }
      let state = sketchModifyReducer(initialModifyTool('offset'), options, context).state
      state = sketchModifyReducer(state, { type: 'move', pointer }, context).state
      expect(state.hover).not.toBeNull()
      const step = sketchModifyReducer(state, { type: 'enter' }, context)
      expect(step.chains).toBeUndefined()
      expect(step.state.error).toBe('')
    },
  )
})

describe('the blank length field', () => {
  const field: Extract<StatusField, { kind: 'length' }> = {
    kind: 'length',
    field: 'distance',
    label: 'Distance',
    name: 'Distance',
    valueMm: 0,
    units: 'metric',
    blank: true,
  }

  it('Enter with nothing typed applies nothing and is not invalid', () => {
    expect(lengthFieldEntered(field, null)).toBeNull()
    expect(lengthFieldEntered(field, '  ')).toBeNull()
    expect(lengthFieldValid(field, null)).toBe(true)
    expect(lengthFieldValid(field, '')).toBe(true)
  })

  it('takes a typed value; 0 stays invalid and applies nothing', () => {
    expect(lengthFieldEntered(field, '25')).toBe(25)
    expect(lengthFieldValid(field, '25')).toBe(true)
    expect(lengthFieldEntered(field, '0')).toBeNull()
    expect(lengthFieldValid(field, '0')).toBe(false)
  })

  it('a field with a value behaves as ever', () => {
    const plain = { ...field, valueMm: 300, blank: undefined }
    expect(lengthFieldEntered(plain, null)).toBe(300)
    expect(lengthFieldEntered(plain, '')).toBeNull()
    expect(lengthFieldValid(plain, '')).toBe(false)
  })
})
