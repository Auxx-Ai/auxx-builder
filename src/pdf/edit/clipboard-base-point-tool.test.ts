import { describe, expect, it } from 'vitest'
import { DEFAULT_SNAP_SETTINGS } from '../../editor/snap/settings'
import type { Point2 } from '../../geometry/vec2'
import { markupHistory } from '../commands/test-fixtures'
import { memoryMarkupStyleDefaults, OFF_PAGES_MESSAGE, type PdfToolContext } from '../tools/common'
import { pageToStack, stackPages } from '../view/page-layout'
import type { PdfClipboardBasePoint } from '../clipboard/clipboard'
import {
  CLIPBOARD_BASE_POINT_TEXTS,
  type ClipboardBasePointSetup,
  pdfClipboardBasePointTool,
} from './clipboard-base-point-tool'

function setup(setupOverrides: Partial<ClipboardBasePointSetup> = {}) {
  const { document } = markupHistory()
  const context: PdfToolContext = {
    document,
    stack: stackPages(document.pages, 0),
    hiddenLayerIds: new Set(),
    styles: memoryMarkupStyleDefaults(),
  }
  const at = (pageId: string, p: Point2) => ({
    stack: pageToStack(context.stack.byId.get(pageId)!, p),
    mmPerPixel: 0.1,
    snap: { ...DEFAULT_SNAP_SETTINGS, master: false },
  })
  const ended: (PdfClipboardBasePoint | null)[] = []
  const tool = pdfClipboardBasePointTool(
    {
      kind: 'copy',
      pageIds: ['page-1'],
      fallback: { pageId: 'page-1', point: { x: 30, y: 10 } },
      ...setupOverrides,
    },
    (basePoint) => ended.push(basePoint),
  )
  return { context, at, tool, ended, state: tool.begin(context) }
}

describe('Copy and Cut with Base Point (PCL-1)', () => {
  it('picks the clicked point on a page of the selection, in that page’s mm', () => {
    const { context, at, tool, ended, state } = setup()
    const step = tool.reduce(
      state,
      { type: 'click', pointer: at('page-1', { x: 50, y: 60 }) },
      context,
    )
    expect(step.done).toBe(true)
    expect(ended).toHaveLength(1)
    expect(ended[0]!.pageId).toBe('page-1')
    expect(ended[0]!.point.x).toBeCloseTo(50)
    expect(ended[0]!.point.y).toBeCloseTo(60)
  })

  it('refuses a point on a page without selected markups and keeps running', () => {
    const { context, at, tool, ended, state } = setup()
    const step = tool.reduce(
      state,
      { type: 'click', pointer: at('page-2', { x: 5, y: 5 }) },
      context,
    )
    expect(step.done).toBeFalsy()
    expect(step.error).toBe(CLIPBOARD_BASE_POINT_TEXTS.otherPage)
    expect(ended).toEqual([])
  })

  it('takes a page of a selection over several pages', () => {
    const { context, at, tool, ended, state } = setup({ pageIds: ['page-1', 'page-2'] })
    tool.reduce(state, { type: 'click', pointer: at('page-2', { x: 5, y: 5 }) }, context)
    expect(ended[0]!.pageId).toBe('page-2')
  })

  it('Enter takes the centre; Escape ends without a point (the earlier clipboard stays)', () => {
    const enter = setup()
    expect(enter.tool.reduce(enter.state, { type: 'enter' }, enter.context).done).toBe(true)
    expect(enter.ended).toEqual([{ pageId: 'page-1', point: { x: 30, y: 10 } }])
    const escape = setup()
    expect(escape.tool.reduce(escape.state, { type: 'escape' }, escape.context).done).toBe(true)
    expect(escape.ended).toEqual([null])
  })

  it('a click off every page is refused', () => {
    const { context, tool, state } = setup()
    const step = tool.reduce(
      state,
      { type: 'click', pointer: { stack: { x: -5000, y: -5000 }, mmPerPixel: 0.1 } },
      context,
    )
    expect(step.error).toBe(OFF_PAGES_MESSAGE)
  })
})
