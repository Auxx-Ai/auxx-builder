/**
 * The arrow-key nudge in a PDF sketch session: the selected vertices move by the delta the app
 * sends, and a run of presses is one session undo step.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { markupHistory } from '../../commands/test-fixtures'
import { createMeasurementMarkup } from '../../model/factory'
import type { PdfMarkup } from '../../model/markup'
import {
  memoryMarkupStyleDefaults,
  PDF_FINISH_FIELD,
  type PdfToolContext,
  type PdfToolEvent,
} from '../../tools/common'
import { pageToStack, stackPages } from '../../view/page-layout'
import { createPdfEditSketchTool, type EditSketchState } from './edit-sketch-tool'
import {
  pdfSketchNudgeKeys,
  pdfSketchNudgeValue,
  pdfSketchTakesNudge,
  SKETCH_COMMAND_FIELD,
  SKETCH_NUDGE_FIELD,
} from './sketch-session'

const room = [
  { x: 10, y: 10 },
  { x: 110, y: 10 },
  { x: 110, y: 110 },
  { x: 10, y: 110 },
]

function setup() {
  const markup = createMeasurementMarkup(
    markupHistory().document,
    { kind: 'measure-area', pageId: 'page-1', geometry: { loops: [room] }, author: 'Ann' },
    () => 'm1',
  ) as PdfMarkup
  const document = markupHistory([markup]).document
  const tool = createPdfEditSketchTool(markup.id)
  let n = 0
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => `t${++n}`,
  }
  let state: EditSketchState = tool.begin(context)
  const send = (event: PdfToolEvent) => {
    const step = tool.reduce(state, event, context)
    state = step.state
    return step
  }
  const click = (p: Point2) =>
    send({
      type: 'click',
      pointer: {
        stack: pageToStack(context.stack.byId.get('page-1')!, p),
        mmPerPixel: 0.1,
        snap: { ...DEFAULT_SNAP_SETTINGS, master: false },
      },
    })
  const nudge = (delta: Point2, tag: string) =>
    send({
      type: 'typed',
      input: { field: SKETCH_NUDGE_FIELD, value: pdfSketchNudgeValue(delta, tag) },
    })
  const command = (value: string) =>
    send({ type: 'typed', input: { field: SKETCH_COMMAND_FIELD, value } })
  const vertices = () =>
    state.sketch!.machine.session!.chains[0].vertices.map((v) => ({ x: v.x, y: v.y }))
  return { send, click, nudge, command, vertices, state: () => state }
}

describe('the arrow-key nudge in a sketch session (PCL-4, Q14)', () => {
  it('takes the arrows only with selected points at rest', () => {
    const s = setup()
    expect(pdfSketchTakesNudge(s.state().sketch!)).toBe(false)
    s.click({ x: 10, y: 10 })
    expect(pdfSketchTakesNudge(s.state().sketch!)).toBe(true)
    expect(pdfSketchNudgeKeys(s.state().sketch!)).toHaveLength(1)
  })

  it('moves the selected vertex and undoes a run of presses as one step', () => {
    const s = setup()
    s.click({ x: 10, y: 10 })
    s.nudge({ x: 1, y: 0 }, 'run-1')
    s.nudge({ x: 1, y: 0 }, 'run-1')
    s.nudge({ x: 0, y: 10 }, 'run-1')
    expect(s.vertices()[0]).toEqual({ x: 12, y: 20 })
    expect(s.vertices()[1]).toEqual({ x: 110, y: 10 })
    s.command('undo')
    expect(s.vertices()[0]).toEqual({ x: 10, y: 10 })
  })

  it('starts a new undo step for a new run, and after an Undo', () => {
    const s = setup()
    s.click({ x: 10, y: 10 })
    s.nudge({ x: 1, y: 0 }, 'run-1')
    s.nudge({ x: 1, y: 0 }, 'run-2')
    s.command('undo')
    expect(s.vertices()[0]).toEqual({ x: 11, y: 10 })
    // After an Undo the same tag does not join the undone step.
    s.click({ x: 11, y: 10 })
    s.nudge({ x: 5, y: 0 }, 'run-2')
    s.command('undo')
    expect(s.vertices()[0]).toEqual({ x: 11, y: 10 })
  })

  it('finishes with the nudged geometry', () => {
    const s = setup()
    s.click({ x: 110, y: 110 })
    s.nudge({ x: 2, y: 2 }, 'run-1')
    const step = s.send({ type: 'typed', input: { field: PDF_FINISH_FIELD, value: true } })
    expect(step.edits).toHaveLength(1)
    const loops = (step.edits![0].geometry as { loops: Point2[][] }).loops
    expect(loops[0]).toContainEqual({ x: 112, y: 112 })
  })

  it('ignores a malformed value and a nudge with nothing selected', () => {
    const s = setup()
    s.nudge({ x: 1, y: 0 }, 'run-1')
    s.send({ type: 'typed', input: { field: SKETCH_NUDGE_FIELD, value: 'nonsense' } })
    expect(s.vertices()).toEqual(room)
  })
})
