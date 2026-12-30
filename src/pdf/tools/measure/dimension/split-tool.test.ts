/** Split…: one pick, its refusals, the preview, one undo step. */
import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../../../geometry/vec2'
import { DIMENSION_STRING_MESSAGES as M } from '../../../commands/dimension-strings'
import { runPdfCommand } from '../../../commands/history'
import { markupHistory } from '../../../commands/test-fixtures'
import { createMeasurementMarkup } from '../../../model/factory'
import { pageToStack, stackPages } from '../../../view/page-layout'
import { memoryMarkupStyleDefaults, type PdfToolContext, type PdfToolEvent } from '../../common'
import { createDimensionSplitTool, type DimensionSplitState } from './split-tool'

const TYPES = markupHistory([]).document

function setup() {
  const history = markupHistory([
    createMeasurementMarkup(
      TYPES,
      {
        kind: 'measure-length',
        pageId: 'page-1',
        author: 'Ann',
        geometry: { a: { x: 10, y: 100 }, b: { x: 110, y: 100 }, offsetMm: 8 },
      },
      () => 'seg',
    ),
  ])
  const context = (): PdfToolContext => ({
    document: history.document,
    stack: stackPages(history.document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
    newId: () => 'piece',
  })
  const pointer = (p: Point2) => ({
    stack: pageToStack(context().stack.byId.get('page-1')!, p),
    mmPerPixel: 0.01,
  })
  let split: readonly string[] = []
  const tool = createDimensionSplitTool('seg', { onSplit: (ids) => (split = ids) })
  let state: DimensionSplitState = tool.begin(context())
  const send = (event: PdfToolEvent) => {
    const step = tool.reduce(state, event, context())
    state = step.state
    if (step.mutation) runPdfCommand(history, step.mutation)
    return step
  }
  return {
    history,
    context,
    pointer,
    tool,
    send,
    state: () => state,
    pieces: () => split,
  }
}

describe('the Split dimension tool', () => {
  it('cuts at the pick, with the witness starting there, and ends', () => {
    const t = setup()
    const step = t.send({ type: 'click', pointer: t.pointer({ x: 40, y: 70 }) })
    expect(step.done).toBe(true)
    expect(t.pieces()).toEqual(['seg', 'piece'])
    const [first, second] = t.history.document.records.markups
    expect(first.id).toBe('seg')
    expect(first.geometry).toMatchObject({ b: { x: 40, y: 100 }, witnessBMm: -30 })
    expect(second.geometry).toMatchObject({ a: { x: 40, y: 100 }, witnessAMm: -30 })
    t.history.undo()
    expect(t.history.document.records.markups.map((m) => m.id)).toEqual(['seg'])
  })

  it('stays with the reason on a pick outside the span, and clears it on the next move', () => {
    const t = setup()
    const step = t.send({ type: 'click', pointer: t.pointer({ x: 150, y: 70 }) })
    expect(step.done).toBeUndefined()
    expect(step.mutation).toBeUndefined()
    expect(step.error).toBe(M.outside)
    expect(t.tool.statusRow?.(t.state(), t.context(), null)).toMatchObject({ error: M.outside })
    t.send({ type: 'move', pointer: t.pointer({ x: 40, y: 70 }) })
    expect(t.tool.statusRow?.(t.state(), t.context(), null)).toMatchObject({ error: null })
  })

  it('previews both pieces at the cursor, and an invalid marker outside the span', () => {
    const t = setup()
    t.send({ type: 'move', pointer: t.pointer({ x: 40, y: 70 }) })
    const preview = t.tool.preview(t.state(), t.context())
    expect(preview?.drafts).toHaveLength(2)
    expect(preview?.markers[0].role).toBe('cursor')
    t.send({ type: 'move', pointer: t.pointer({ x: 150, y: 70 }) })
    const outside = t.tool.preview(t.state(), t.context())
    expect(outside?.drafts).toEqual([])
    expect(outside?.markers[0].role).toBe('invalid')
    expect(t.history.document.records.markups).toHaveLength(1)
  })

  it('ends on Escape without writing', () => {
    const t = setup()
    expect(t.send({ type: 'escape' }).done).toBe(true)
    expect(t.history.document.records.markups).toHaveLength(1)
  })
})
