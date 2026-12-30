/**
 * The red and green buttons of a new drawing's sketch session: Polygon, Area, Perimeter, Linear and
 * Draw zone name the step they take (Save ‹item›, Close outline, Done; Discard points, Discard
 * outlines, Cancel), the red Drop drops without saving, Enter with nothing in progress ends the
 * tool (TF5) and Escape saves closed outlines (TF8).
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { markupHistory } from '../../commands/test-fixtures'
import {
  memoryMarkupStyleDefaults,
  type PdfHostedTool,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolStatusRow,
  type PdfToolStep,
} from '../../tools/common'
import { createPdfChainMeasureTool } from '../../tools/measure/chain'
import type { PdfChainMeasureKind } from '../../tools/measure/chain/chain-geometry'
import { createPolygonSketchTool } from '../../tools/shapes/polygon-sketch'
import { createDrawZoneTool } from '../../tools/zone/draw-zone-tool'
import { pageToStack, stackPages } from '../../view/page-layout'
import type { PdfSketchState } from './sketch-session'

const FREE = { ...DEFAULT_SNAP_SETTINGS, master: false }

const square: Point2[] = [
  { x: 10, y: 10 },
  { x: 60, y: 10 },
  { x: 60, y: 60 },
  { x: 10, y: 60 },
]
const second: Point2[] = [
  { x: 100, y: 100 },
  { x: 140, y: 100 },
  { x: 140, y: 140 },
]

/** A tool driven event by event, with its bar's two buttons at each step. */
function drive<S>(tool: PdfHostedTool<S>, sketchOf: (state: S) => PdfSketchState) {
  const document = structuredClone(markupHistory().document)
  let n = 0
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `b${++n}`,
  }
  let state = tool.begin(context)
  const pointer = (p: Point2, shift = false) => ({
    stack: pageToStack(context.stack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    snap: FREE,
    ...(shift ? { shift } : {}),
  })
  const send = (event: PdfToolEvent): PdfToolStep<S> => {
    const step = tool.reduce(state, event, context)
    state = step.state
    return step
  }
  const click = (p: Point2, shift = false) =>
    send({ type: 'click', pointer: pointer(p, shift), detail: 1, presses: 1 })
  const row = (): PdfToolStatusRow =>
    tool.statusRow!(state, context, null) as unknown as PdfToolStatusRow
  const buttons = () => {
    const { cancel, accept } = row()
    return {
      red: { text: cancel?.text, label: cancel?.label, command: cancel?.command },
      green: {
        text: accept?.text,
        label: accept?.label,
        command: accept?.command,
        disabledReason: accept?.disabledReason,
      },
    }
  }
  return {
    send,
    click,
    buttons,
    row,
    sketch: () => sketchOf(state),
    chains: () => sketchOf(state).machine.session?.chains ?? [],
  }
}

const chainTool = (kind: PdfChainMeasureKind) =>
  drive(
    createPdfChainMeasureTool(kind, {
      memory: null,
      chainMemory: null,
      justificationMemory: null,
      detectMemory: null,
      offsetMemory: null,
      detect: null,
      follow: null,
    }),
    (state) => state.sketch!,
  )

const DROP_DRAFT = { run: 'drop-draft' }
const END = { run: 'end' }

describe('the session bar names its step (TF-3)', () => {
  it('Area: Cancel and Done with nothing drawn, both leaving the tool', () => {
    const area = chainTool('measure-area')
    expect(area.buttons()).toEqual({
      red: { text: 'Cancel', label: 'Cancel: leave the area tool', command: END },
      green: {
        text: 'Done',
        label: 'Done: leave the area tool',
        command: END,
        disabledReason: undefined,
      },
    })
  })

  it('Area: an open outline reads Discard points and Save area, refused below three points', () => {
    const area = chainTool('measure-area')
    for (const p of square.slice(0, 2)) area.click(p)
    expect(area.buttons().red).toMatchObject({ text: 'Discard points', command: DROP_DRAFT })
    // Esc takes only the last point: the red names no key.
    expect(area.row().cancel?.shortcut).toBeNull()
    expect(area.buttons().green).toMatchObject({
      text: 'Save area',
      disabledReason: 'A closed line needs at least three points.',
    })
    area.click(square[2])
    expect(area.buttons().green).toEqual({
      text: 'Save area',
      label: 'Save area',
      command: { run: 'enter', focus: true },
      disabledReason: undefined,
    })
    // The green's Enter closes the outline, which saves the area (S6); the tool stays armed.
    const saved = area.send({ type: 'enter' })
    expect(saved.commit).toHaveLength(1)
    expect(saved.done).toBeFalsy()
    expect(area.buttons().green.text).toBe('Done')
  })

  it('Area: closed outlines read Discard outlines and Save area (the Finish); a further outline Close outline', () => {
    const area = chainTool('measure-area')
    for (const p of square) area.click(p)
    area.click(square[0], true)
    expect(area.chains()).toHaveLength(1)
    expect(area.buttons()).toMatchObject({
      red: { text: 'Discard outlines', command: DROP_DRAFT },
      green: { text: 'Save area', command: { run: 'finish' }, disabledReason: undefined },
    })
    for (const p of second) area.click(p)
    expect(area.buttons()).toMatchObject({
      red: { text: 'Discard points', command: DROP_DRAFT },
      green: { text: 'Close outline', command: { run: 'enter', focus: true } },
    })
  })

  it('Perimeter, Linear: Save perimeter, Save linear (a Linear refused below two points)', () => {
    const perimeter = chainTool('measure-perimeter')
    for (const p of square.slice(0, 3)) perimeter.click(p)
    expect(perimeter.buttons().green.text).toBe('Save perimeter')
    const linear = chainTool('measure-polylength')
    linear.click(square[0])
    expect(linear.buttons().green).toMatchObject({
      text: 'Save linear',
      disabledReason: 'Click at least two points.',
    })
    expect(linear.buttons().red.text).toBe('Discard points')
    linear.click(square[1])
    expect(linear.buttons().green).toMatchObject({ text: 'Save linear', disabledReason: undefined })
  })

  it('Polygon: Cancel and Done, then Save polygon', () => {
    const polygon = drive(createPolygonSketchTool(null), (state) => state.sketch)
    expect(polygon.buttons().red.label).toBe('Cancel: leave the polygon tool')
    expect(polygon.buttons().green.label).toBe('Done: leave the polygon tool')
    for (const p of square.slice(0, 3)) polygon.click(p)
    expect(polygon.buttons().green.text).toBe('Save polygon')
  })

  it('Draw zone: Done, then Save zone refused until its Rectangle ends', () => {
    const zone = drive(createDrawZoneTool(null), (state) => state.inner.sketch!)
    expect(zone.buttons().red.label).toBe('Cancel: leave the draw zone tool')
    expect(zone.buttons().green.label).toBe('Done: leave the draw zone tool')
    zone.click(square[0])
    expect(zone.buttons().red.text).toBe('Discard points')
    expect(zone.buttons().green).toMatchObject({
      text: 'Save zone',
      disabledReason: 'Finish the shape on the page first.',
    })
  })
})

describe('Drop, Enter and Escape in a new drawing session (TF-3)', () => {
  it('Discard points drops the open outline; the closed ones and the Line stay', () => {
    const area = chainTool('measure-area')
    for (const p of square) area.click(p)
    area.click(square[0], true)
    for (const p of second.slice(0, 2)) area.click(p)
    const dropped = area.send({ type: 'drop-draft' })
    expect(dropped.done).toBeFalsy()
    expect(dropped.commit ?? []).toHaveLength(0)
    expect(area.chains()).toHaveLength(1)
    expect(area.sketch().machine.tool).toBe('chain')
    expect(area.buttons().red.text).toBe('Discard outlines')
  })

  it('Discard outlines drops the closed outlines unsaved; the tool stays armed', () => {
    const area = chainTool('measure-area')
    for (const p of square) area.click(p)
    area.click(square[0], true)
    const dropped = area.send({ type: 'drop-draft' })
    expect(dropped.done).toBeFalsy()
    expect(dropped.commit ?? []).toHaveLength(0)
    expect(area.chains()).toHaveLength(0)
    expect(area.sketch().machine.tool).toBe('chain')
    expect(area.buttons().red.text).toBe('Cancel')
  })

  it('Enter with nothing in progress ends the tool without a word (TF5)', () => {
    for (const run of [
      chainTool('measure-area'),
      drive(createPolygonSketchTool(null), (state) => state.sketch),
    ]) {
      const step = run.send({ type: 'enter' })
      expect(step.done).toBe(true)
      expect(step.error).toBeFalsy()
      expect(step.commit ?? []).toHaveLength(0)
    }
  })

  it('Escape saves the closed outlines as one item and stays (TF8); the next ends the tool', () => {
    const area = chainTool('measure-area')
    for (const p of square) area.click(p)
    area.click(square[0], true)
    for (const p of second) area.click(p)
    area.click(second[0], true)
    expect(area.chains()).toHaveLength(2)
    const saved = area.send({ type: 'escape' })
    expect(saved.done).toBeFalsy()
    expect(saved.commit).toHaveLength(1)
    expect(area.chains()).toHaveLength(0)
    expect(area.send({ type: 'escape' }).done).toBe(true)
  })

  it('Escape whose save is refused keeps the session with the reason (TF8, TF9)', () => {
    const polygon = drive(createPolygonSketchTool(null), (state) => state.sketch)
    for (const p of square) polygon.click(p)
    polygon.click(square[0], true)
    for (const p of second) polygon.click(p)
    polygon.click(second[0], true)
    const reason = 'A polygon or cloud is one outline.'
    expect(polygon.buttons().green).toMatchObject({ text: 'Save polygon', disabledReason: reason })
    const refused = polygon.send({ type: 'escape' })
    expect(refused.done).toBeFalsy()
    expect(refused.commit ?? []).toHaveLength(0)
    expect(refused.error).toBe(reason)
    expect(polygon.chains()).toHaveLength(2)
  })

  it('Escape with open points steps back first, never saving them', () => {
    const area = chainTool('measure-area')
    for (const p of square) area.click(p)
    area.click(square[0], true)
    for (const p of second.slice(0, 2)) area.click(p)
    const back = area.send({ type: 'escape' })
    expect(back.commit ?? []).toHaveLength(0)
    expect(back.done).toBeFalsy()
  })
})
