/**
 * Repeat on a drawing tool's bar: the defaults, the memory per tool for the session, the switch,
 * and what `repeatStep` makes of a tool's steps.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS, type SnapSettings } from '../../editor/snap/settings'
import type { Point2 } from '../../geometry/vec2'
import { DRAWING_REPEAT_TOOLTIP } from '../../shell/ui/editor-action-status'
import { markupHistory } from '../commands/test-fixtures'
import { pageToStack, stackPages } from '../view/page-layout'
import { PDF_CALIBRATE_TOOL, PDF_SCALE_REGION_TOOL } from './calibrate'
import { PDF_COMBINE_TOOL_ID } from './combine/combine-tool'
import {
  memoryMarkupStyleDefaults,
  type PdfHostedTool,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolStep,
} from './common'
import { PDF_FILL_AREA_TOOL_ID } from './fill/fill-area-tool'
import { PDF_LINK_TOOL } from './link'
import { PDF_CHAIN_MEASURE_TOOLS } from './measure/chain'
import { PDF_COUNT_TOOL } from './measure/count'
import { PDF_MEASURE_DIMENSION_TOOL_DESCRIPTORS, PDF_MEASURE_TEXT_TOOL } from './measure/dimension'
import { PDF_PAINT_BUCKET_TOOL_ID } from './paint-bucket/paint-bucket-tool'
import {
  PDF_REPEAT_FIELD,
  PDF_TOOL_REPEAT_DEFAULTS,
  pdfToolRepeat,
  repeatStep,
  resetPdfToolRepeats,
  setPdfToolRepeat,
  stepSavedItem,
  withRepeatSwitch,
} from './repeat'
import { PDF_SHAPE_TOOLS } from './shapes'
import { PDF_SNAPSHOT_TOOL } from './snapshot'
import {
  createPdfTextMarkupTool,
  fixedPageText,
  pdfCalloutTool,
  pdfNoteTool,
  pdfTextBoxTool,
} from './text'
import { pdfTextTypedInput } from './text/text-tool-editor'
import { PDF_DRAW_ZONE_TOOL } from './zone/draw-zone-tool'

afterEach(() => resetPdfToolRepeats())

const FREE: SnapSettings = { ...DEFAULT_SNAP_SETTINGS, master: false }

function setup() {
  const document = markupHistory().document
  let n = 0
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `v${++n}`,
  }
  const click = (p: Point2): PdfToolEvent => ({
    type: 'click',
    pointer: {
      stack: pageToStack(context.stack.byId.get('page-1')!, p),
      mmPerPixel: 0.1,
      snap: FREE,
    },
  })
  return { context, click }
}

/** A run as the host drives it: each step through `repeatStep` with the tool's Repeat now. */
function run<S>(tool: PdfHostedTool<S>, context: PdfToolContext) {
  let state = tool.begin(context)
  const send = (event: PdfToolEvent) => {
    const step = repeatStep(
      tool,
      tool.reduce(state, event, context),
      event,
      context,
      pdfToolRepeat(tool.id),
    )
    state = step.state
    return step
  }
  return { send, state: () => state }
}

describe('the Repeat defaults (TF11)', () => {
  it('are off for the tools that ended after one item, on for the rest', () => {
    const off = Object.entries(PDF_TOOL_REPEAT_DEFAULTS)
      .filter(([, on]) => !on)
      .map(([id]) => id)
      .sort()
    expect(off).toEqual(
      [
        'pdf-text-box',
        'pdf-callout',
        'pdf-note',
        'pdf-snapshot',
        'pdf-scale-region',
        'pdf-fill-area',
      ].sort(),
    )
  })

  it('name real tools: every drawing, markup and measure tool of the plan has the switch', () => {
    const highlight = createPdfTextMarkupTool(fixedPageText({}))
    const ids = [
      ...Object.values(PDF_SHAPE_TOOLS).map((tool) => tool.id),
      ...Object.values(PDF_CHAIN_MEASURE_TOOLS).map((tool) => tool.id),
      ...PDF_MEASURE_DIMENSION_TOOL_DESCRIPTORS.map((row) => row.id),
      PDF_COUNT_TOOL.id,
      highlight.id,
      pdfTextBoxTool.id,
      pdfCalloutTool.id,
      pdfNoteTool.id,
      PDF_LINK_TOOL.id,
      PDF_DRAW_ZONE_TOOL.id,
      PDF_SNAPSHOT_TOOL.id,
      PDF_SCALE_REGION_TOOL.id,
      PDF_FILL_AREA_TOOL_ID,
      PDF_COMBINE_TOOL_ID,
      PDF_PAINT_BUCKET_TOOL_ID,
    ]
    expect([...ids].sort()).toEqual(Object.keys(PDF_TOOL_REPEAT_DEFAULTS).sort())
  })

  it('leaves out the tools whose one item is the whole run: Calibrate and ⇧ L', () => {
    expect(pdfToolRepeat(PDF_CALIBRATE_TOOL.id)).toBeNull()
    expect(pdfToolRepeat(PDF_MEASURE_TEXT_TOOL.id)).toBeNull()
  })
})

describe('the Repeat memory (Q3: per tool, for the session)', () => {
  it('keeps each tool’s value apart and starts from the default', () => {
    expect(pdfToolRepeat('pdf-rectangle')).toBe(true)
    expect(pdfToolRepeat('pdf-text-box')).toBe(false)
    setPdfToolRepeat('pdf-rectangle', false)
    setPdfToolRepeat('pdf-text-box', true)
    expect(pdfToolRepeat('pdf-rectangle')).toBe(false)
    expect(pdfToolRepeat('pdf-ellipse')).toBe(true)
    expect(pdfToolRepeat('pdf-text-box')).toBe(true)
    resetPdfToolRepeats()
    expect(pdfToolRepeat('pdf-rectangle')).toBe(true)
  })

  it('ignores a tool without the switch', () => {
    setPdfToolRepeat(PDF_CALIBRATE_TOOL.id, true)
    expect(pdfToolRepeat(PDF_CALIBRATE_TOOL.id)).toBeNull()
  })
})

describe('the Repeat switch on the bar', () => {
  const row = {
    label: 'Active markup tool',
    className: 'x',
    slot: 'after' as const,
    title: 'Rectangle',
    prompt: 'Click',
    row: { fields: [{ kind: 'switch' as const, field: 'a', label: 'A', tooltip: 'A', on: true }] },
  }

  it('comes after the tool’s fields, with the drawing tools’ words', () => {
    const fields = withRepeatSwitch(row, false).row?.fields ?? []
    expect(fields.map((field) => ('field' in field ? field.field : null))).toEqual([
      'a',
      PDF_REPEAT_FIELD,
    ])
    expect(fields[1]).toMatchObject({
      kind: 'switch',
      label: 'Repeat',
      tooltip: DRAWING_REPEAT_TOOLTIP,
      on: false,
    })
  })

  it('is not there for a tool without it', () => {
    expect(withRepeatSwitch(row, null)).toBe(row)
  })
})

describe('repeatStep', () => {
  const tool = { begin: () => ({ fresh: true }) }
  const { context } = setup()
  const state = { fresh: false }
  const saved: PdfToolStep<{ fresh: boolean }> = { state, commit: [] as never, edits: [] }
  const committed = { state, mutation: () => {} } satisfies PdfToolStep<{ fresh: boolean }>
  const enter: PdfToolEvent = { type: 'enter' }

  it('counts a commit, an edit or a mutation as an item, unless the step says', () => {
    expect(stepSavedItem(saved)).toBe(false)
    expect(stepSavedItem(committed)).toBe(true)
    expect(stepSavedItem({ ...committed, saved: false })).toBe(false)
    expect(stepSavedItem({ state, saved: true })).toBe(true)
  })

  it('off: an item ends the tool; a step without one stands', () => {
    expect(repeatStep(tool, committed, enter, context, false).done).toBe(true)
    expect(repeatStep(tool, { state }, enter, context, false)).toEqual({ state })
  })

  it('on: a run ended by its item starts again, unless Escape or Cancel ended it', () => {
    const ended = { ...committed, done: true }
    const again = repeatStep(tool, ended, enter, context, true)
    expect(again.done).toBe(false)
    expect(again.state).toEqual({ fresh: true })
    expect(again.mutation).toBe(committed.mutation)
    expect(repeatStep(tool, ended, { type: 'escape' }, context, true)).toBe(ended)
    expect(repeatStep(tool, ended, { type: 'cancel' }, context, true)).toBe(ended)
    expect(repeatStep(tool, committed, enter, context, true)).toBe(committed)
  })

  it('leaves a tool without the switch as it is', () => {
    expect(repeatStep(tool, committed, enter, context, null)).toBe(committed)
  })
})

/** The request a step hands the app (Snapshot's region), past `repeatStep`'s plain step type. */
const requestOf = (step: PdfToolStep<unknown>) => (step as { request?: unknown }).request

describe('Repeat on real tools', () => {
  it('Rectangle off: the second corner saves it and the tool ends; on, it stays', () => {
    const { context, click } = setup()
    const on = run(PDF_SHAPE_TOOLS.rectangle, context)
    on.send(click({ x: 10, y: 10 }))
    const kept = on.send(click({ x: 50, y: 40 }))
    expect(kept.commit).toHaveLength(1)
    expect(kept.done).toBeFalsy()
    setPdfToolRepeat('pdf-rectangle', false)
    const off = run(PDF_SHAPE_TOOLS.rectangle, context)
    off.send(click({ x: 10, y: 10 }))
    const ended = off.send(click({ x: 50, y: 40 }))
    expect(ended.commit).toHaveLength(1)
    expect(ended.done).toBe(true)
  })

  it('Text box on: the text is saved and the tool is armed for the next box', () => {
    const { context, click } = setup()
    const off = run(pdfTextBoxTool, context)
    off.send(click({ x: 20, y: 250 }))
    off.send({ type: 'typed', input: pdfTextTypedInput('One', false) })
    expect(off.send({ type: 'enter' }).done).toBe(true)
    setPdfToolRepeat('pdf-text-box', true)
    const on = run(pdfTextBoxTool, context)
    on.send(click({ x: 20, y: 250 }))
    on.send({ type: 'typed', input: pdfTextTypedInput('Two', false) })
    const step = on.send({ type: 'enter' })
    expect(step.commit).toHaveLength(1)
    expect(step.done).toBe(false)
    expect(on.state()).toEqual(pdfTextBoxTool.begin(context))
  })

  it('Snapshot on: the region goes to the app and the tool stays; off, it ends', () => {
    const { context, click } = setup()
    const off = run(PDF_SNAPSHOT_TOOL, context)
    off.send(click({ x: 10, y: 10 }))
    const ended = off.send(click({ x: 60, y: 60 }))
    expect(requestOf(ended)).toBeDefined()
    expect(ended.done).toBe(true)
    setPdfToolRepeat('pdf-snapshot', true)
    const on = run(PDF_SNAPSHOT_TOOL, context)
    on.send(click({ x: 10, y: 10 }))
    const kept = on.send(click({ x: 60, y: 60 }))
    expect(requestOf(kept)).toBeDefined()
    expect(kept.done).toBe(false)
  })
})
