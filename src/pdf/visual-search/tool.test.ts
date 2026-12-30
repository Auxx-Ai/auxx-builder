import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS } from '../../editor/snap/settings'
import type { Point2 } from '../../geometry/vec2'
import { markupHistory } from '../commands/test-fixtures'
import { memoryMarkupStyleDefaults, type PdfToolContext, type PdfToolEvent } from '../tools/common'
import type { PdfSnapshotRegion } from '../tools/snapshot'
import { pageToStack, stackPages } from '../view/page-layout'
import { PDF_VISUAL_SEARCH_TOOL_ID, pdfVisualSearchTool } from './tool'

function setup() {
  const document = markupHistory().document
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => 'v1',
  }
  const at = (p: Point2) => ({
    stack: pageToStack(context.stack.byId.get('page-1')!, p),
    mmPerPixel: 0.1,
    snap: { ...DEFAULT_SNAP_SETTINGS, master: false },
  })
  const boxes: PdfSnapshotRegion[] = []
  const busy: boolean[] = []
  const tool = pdfVisualSearchTool(
    (region) => boxes.push(region),
    (value) => busy.push(value),
  )
  const run = (events: PdfToolEvent[]) => {
    let state = tool.begin(context)
    return events.map((event) => {
      const step = tool.reduce(state, event, context)
      state = step.state
      return step
    })
  }
  return { tool, at, run, boxes, busy }
}

const drag = (at: (p: Point2) => unknown, a: Point2, b: Point2) =>
  [
    { type: 'drag-start', pointer: at(a) },
    { type: 'drag', pointer: at(b) },
    { type: 'drag-end', pointer: at(b) },
  ] as PdfToolEvent[]

describe('the Visual Search tool (VS)', () => {
  it('hands the box to the app and stays on (owner, October 22)', () => {
    const { tool, at, run, boxes } = setup()
    expect(tool.id).toBe(PDF_VISUAL_SEARCH_TOOL_ID)
    const steps = run(drag(at, { x: 10, y: 20 }, { x: 30, y: 40 }))
    expect(boxes).toEqual([{ pageId: 'page-1', x: 10, y: 20, widthMm: 20, heightMm: 20 }])
    expect(steps.some((step) => step.done)).toBe(false)
  })

  it('takes a second box after the first, still on', () => {
    const { at, run, boxes } = setup()
    const steps = run([
      ...drag(at, { x: 10, y: 20 }, { x: 30, y: 40 }),
      ...drag(at, { x: 50, y: 50 }, { x: 60, y: 70 }),
    ])
    expect(boxes.map((box) => [box.x, box.y])).toEqual([
      [10, 20],
      [50, 50],
    ])
    expect(steps.some((step) => step.done)).toBe(false)
  })

  it('tells whether a first corner is placed (Delete is its step back then)', () => {
    const { at, run, busy } = setup()
    run([{ type: 'click', pointer: at({ x: 10, y: 20 }) }])
    expect(busy).toEqual([false, true])
  })

  it('Escape before the first corner ends the tool', () => {
    const { run, boxes } = setup()
    expect(run([{ type: 'escape' }])).toEqual([expect.objectContaining({ done: true })])
    expect(boxes).toEqual([])
  })
})
