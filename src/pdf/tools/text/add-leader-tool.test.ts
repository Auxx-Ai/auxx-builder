import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../../geometry/vec2'
import { runPdfCommand } from '../../commands/history'
import { LOCKED_MARKUP_MESSAGE } from '../../commands/markups'
import { markupHistory, testTextBox } from '../../commands/test-fixtures'
import type { PdfMarkup, PdfTextFrameGeometry } from '../../model/markup'
import { pageToStack, stackPages } from '../../view/page-layout'
import { memoryMarkupStyleDefaults, type PdfToolContext } from '../common'
import {
  ADD_LEADER_TEXTS,
  addLeaderPreview,
  PDF_ADD_LEADER_TOOL_ID,
  pdfAddLeaderTool,
  reduceAddLeader,
} from './add-leader-tool'

/** A text box at (60, 200), 40 × 20 mm; with `right`, a right branch with its knee at (86, 200). */
function setup(options: { right?: boolean; locked?: boolean } = {}) {
  const markup = { ...testTextBox('box'), locked: !!options.locked } as PdfMarkup
  if (options.right)
    (markup.geometry as PdfTextFrameGeometry).leaders = [
      { side: 'right', knee: { x: 86, y: 200 }, tips: [{ x: 120, y: 220 }] },
    ]
  const history = markupHistory([markup])
  const stack = stackPages(history.document.pages, 0)
  const slot = stack.byId.get('page-1')!
  const context = (): PdfToolContext => ({
    document: history.document,
    stack,
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
  })
  const pointer = (page: Point2) => ({ stack: pageToStack(slot, page), mmPerPixel: 0.25 })
  return { history, context, pointer }
}

const frame = (history: ReturnType<typeof setup>['history']) =>
  history.document.records.markups[0].geometry as PdfTextFrameGeometry

describe('Add Leader tool (L6)', () => {
  it('previews from the nearest side and commits the tip on a click, one undo step', () => {
    const { history, context, pointer } = setup()
    const tool = pdfAddLeaderTool('box')
    expect(tool.id).toBe(PDF_ADD_LEADER_TOOL_ID)
    let state = tool.begin(context())
    state = tool.reduce(
      state,
      { type: 'move', pointer: pointer({ x: 60, y: 150 }) },
      context(),
    ).state
    const preview = addLeaderPreview(state, context(), 'box')!
    const drawn = preview.drafts[0].geometry as PdfTextFrameGeometry
    expect(drawn.leaders.map((branch) => branch.side)).toEqual(['bottom'])
    expect(preview.markers.some((marker) => marker.role === 'vertex')).toBe(true)
    const step = tool.reduce(
      state,
      { type: 'click', pointer: pointer({ x: 60, y: 150 }) },
      context(),
    )
    expect(step.done).toBe(true)
    expect(runPdfCommand(history, step.mutation!).status).toBe('committed')
    expect(frame(history).leaders).toHaveLength(1)
    expect(frame(history).leaders[0].tips[0].y).toBeCloseTo(150)
  })

  it('shows the shared knee of a branch already on that side and joins it', () => {
    const { history, context, pointer } = setup({ right: true })
    const tool = pdfAddLeaderTool('box')
    let state = tool.begin(context())
    state = tool.reduce(
      state,
      { type: 'move', pointer: pointer({ x: 130, y: 170 }) },
      context(),
    ).state
    const preview = addLeaderPreview(state, context(), 'box')!
    expect(preview.markers.find((marker) => marker.role === 'vertex')?.at).toEqual({
      x: 86,
      y: 200,
    })
    const step = tool.reduce(
      state,
      { type: 'click', pointer: pointer({ x: 130, y: 170 }) },
      context(),
    )
    runPdfCommand(history, step.mutation!)
    expect(frame(history).leaders).toHaveLength(1)
    expect(frame(history).leaders[0].tips).toHaveLength(2)
  })

  it('ends on Escape with nothing added; refuses a locked markup; ends when it is gone', () => {
    const { context, pointer } = setup()
    const tool = pdfAddLeaderTool('box')
    const escaped = tool.reduce(tool.begin(context()), { type: 'escape' }, context())
    expect(escaped.done).toBe(true)
    expect(escaped.mutation).toBeUndefined()

    const locked = setup({ locked: true })
    const step = reduceAddLeader(
      tool.begin(locked.context()),
      { type: 'click', pointer: locked.pointer({ x: 60, y: 150 }) },
      locked.context(),
      'box',
    )
    expect(step.error).toBe(LOCKED_MARKUP_MESSAGE)
    expect(step.mutation).toBeUndefined()
    expect(step.done).toBeFalsy()

    const gone = reduceAddLeader(
      tool.begin(context()),
      { type: 'move', pointer: pointer({ x: 0, y: 0 }) },
      context(),
      'missing',
    )
    expect(gone).toMatchObject({ done: true, error: ADD_LEADER_TEXTS.gone })
  })
})
