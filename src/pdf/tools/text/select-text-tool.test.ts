import { describe, expect, it } from 'vitest'
import type { PdfTextRun } from '../../../integrations/pdf'
import type { Point2 } from '../../../geometry/vec2'
import { markupHistory } from '../../commands/test-fixtures'
import { pageToStack, stackPages } from '../../view/page-layout'
import {
  memoryMarkupStyleDefaults,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPointer,
} from '../common'
import {
  createPdfSelectTextTool,
  fixedPageText,
  NO_SELECTABLE_TEXT_MESSAGE,
  PAGE_TEXT_LOADING_MESSAGE,
  type PdfPageTextPort,
  type PdfSelectTextToolState,
  resolveTextSelection,
  SELECT_TEXT_FIELDS,
  textSelectionCopyText,
} from './index'

/** A horizontal run: `text` from `x` on baseline `y`, 1 mm per character, 5 mm high. */
const run = (text: string, x: number, y: number, endsLine = false): PdfTextRun => ({
  text,
  startMm: { x, y },
  endMm: { x: x + text.length, y },
  upMm: { x: 0, y: 5 },
  boxMm: { minX: x, minY: y - 1, maxX: x + text.length, maxY: y + 4 },
  endsLine,
})

const LINES = [run('Hello world', 10, 200, true), run('second line', 10, 190, true)]
const TEXT = fixedPageText({ 'page-1': LINES })

const document = markupHistory().document
const stack = stackPages(document.pages, 0)
const slot = stack.byId.get('page-1')!
const context: PdfToolContext = {
  document,
  stack,
  hiddenLayerIds: new Set(),
  styles: memoryMarkupStyleDefaults(),
}
/** 0.25 mm per pixel: text is within reach up to 1 mm away. */
const at = (page: Point2, keys: { shift?: boolean; alt?: boolean } = {}): PdfToolPointer => ({
  stack: pageToStack(slot, page),
  mmPerPixel: 0.25,
  ...keys,
})
const click = (page: Point2, presses = 1, keys = {}): PdfToolEvent => ({
  type: 'click',
  pointer: at(page, keys),
  presses,
})
const drag = (
  from: Point2,
  to: Point2,
  options: { shift?: boolean; alt?: boolean; presses?: number; release?: boolean } = {},
): PdfToolEvent[] => {
  const { presses, release = true, ...keys } = options
  return [
    { type: 'drag-start', pointer: at(from, keys), ...(presses ? { presses } : {}) },
    { type: 'drag', pointer: at(to, keys) },
    ...(release ? [{ type: 'drag-end' as const, pointer: at(to, keys) }] : []),
  ]
}

function play(events: PdfToolEvent[], text: PdfPageTextPort = TEXT) {
  const tool = createPdfSelectTextTool(text)
  let state = tool.begin(context)
  let done = false
  let commits = 0
  for (const event of events) {
    const step = tool.reduce(state, event, context)
    state = step.state
    commits += step.commit?.length ?? 0
    done ||= !!step.done
  }
  return { tool, state, done, commits }
}

/** The text Copy gives for the state's selection. */
function selected(state: PdfSelectTextToolState, text: PdfPageTextPort = TEXT): string {
  if (!state.selection) return ''
  const runsOf = (pageId: string) => text.runs(pageId)
  return textSelectionCopyText(resolveTextSelection(state.selection, runsOf, ['page-1']), runsOf)
}

describe('Select text tool', () => {
  it('draws no markup and starts with nothing selected', () => {
    const { tool, state } = play([])
    expect(tool.id).toBe('pdf-select-text')
    expect(tool.kind).toBeUndefined()
    expect(tool.statusRow).toBeUndefined()
    expect(state.selection).toBeNull()
    expect(tool.preview(state, context)).toBeNull()
  })

  it('selects the characters of a drag in reading order and keeps them', () => {
    const one = play(drag({ x: 16, y: 201 }, { x: 21, y: 201 }))
    expect(selected(one.state)).toBe('world')
    expect(one.commits).toBe(0)
    expect(one.done).toBe(false)
    expect(one.tool.busy(one.state)).toBe(false)
    const lines = play(drag({ x: 16, y: 191 }, { x: 16, y: 201 }))
    expect(selected(lines.state)).toBe('world\nsecond')
    expect(lines.state.selection).toMatchObject({ kind: 'range', anchor: { pageId: 'page-1' } })
  })

  it('shows the selection while dragging and keeps its object while it is the same', () => {
    const live = play(drag({ x: 16, y: 201 }, { x: 21, y: 201 }, { release: false }))
    expect(live.tool.busy(live.state)).toBe(true)
    expect(selected(live.state)).toBe('world')
    const again = live.tool.reduce(
      live.state,
      { type: 'drag', pointer: at({ x: 21.1, y: 201 }) },
      context,
    )
    expect(again.state.selection).toBe(live.state.selection)
  })

  it('selects the word on a double-click and the line on a triple-click', () => {
    expect(selected(play([click({ x: 12, y: 201 }, 2)]).state)).toBe('Hello')
    expect(selected(play([click({ x: 12, y: 201 }, 3)]).state)).toBe('Hello world')
  })

  it('extends by words in a drag from a double-click and by lines from a triple-click', () => {
    const words = play([
      click({ x: 18, y: 201 }),
      ...drag({ x: 18, y: 201 }, { x: 12, y: 191 }, { presses: 2 }),
    ])
    expect(selected(words.state)).toBe('world\nsecond')
    const back = play(drag({ x: 12, y: 191 }, { x: 12, y: 201 }, { presses: 2 }))
    expect(selected(back.state)).toBe('Hello world\nsecond')
    const lines = play(drag({ x: 12, y: 201 }, { x: 12, y: 191 }, { presses: 3 }))
    expect(selected(lines.state)).toBe('Hello world\nsecond line')
  })

  it('extends from the anchor with Shift, by a click and by a drag', () => {
    const clicked = play([click({ x: 16, y: 201 }), click({ x: 21, y: 201 }, 1, { shift: true })])
    expect(selected(clicked.state)).toBe('world')
    const again = play([
      click({ x: 16, y: 201 }),
      click({ x: 21, y: 201 }, 1, { shift: true }),
      click({ x: 16, y: 191 }, 1, { shift: true }),
    ])
    expect(selected(again.state)).toBe('world\nsecond')
    const dragged = play([
      click({ x: 16, y: 201 }),
      ...drag({ x: 12, y: 191 }, { x: 16, y: 191 }, { shift: true }),
    ])
    expect(selected(dragged.state)).toBe('world\nsecond')
    // Without an anchor Shift selects as a plain drag does.
    const fresh = play(drag({ x: 16, y: 201 }, { x: 21, y: 201 }, { shift: true }))
    expect(selected(fresh.state)).toBe('world')
  })

  it('selects a rectangle with Alt, whatever the reading order, and outlines it while dragging', () => {
    const live = play(drag({ x: 9, y: 188 }, { x: 15.2, y: 206 }, { alt: true, release: false }))
    const rect = live.state.selection
    if (rect?.kind !== 'rect') throw new Error('kind')
    expect(rect.pageId).toBe('page-1')
    expect([rect.box.minX, rect.box.minY, rect.box.maxY]).toEqual([9, 188, 206])
    expect(rect.box.maxX).toBeCloseTo(15.2)
    expect(live.state.cursor).toBe('crosshair')
    const outline = live.tool.preview(live.state, context)
    expect(outline?.pageId).toBe('page-1')
    expect(outline?.guides).toHaveLength(4)
    expect(outline?.drafts).toEqual([])
    const done = play(drag({ x: 9, y: 188 }, { x: 15.2, y: 206 }, { alt: true }))
    expect(selected(done.state)).toBe('Hello\nsecon')
    expect(done.tool.preview(done.state, context)).toBeNull()
    // A plain drag between the same points reads on from the press to the release (T10).
    const plain = play(drag({ x: 9, y: 188 }, { x: 15.2, y: 206 }))
    expect(selected(plain.state)).toBe('world')
  })

  it('selects nothing where a rectangle or a drag covers no character', () => {
    expect(play(drag({ x: 100, y: 100 }, { x: 120, y: 120 }, { alt: true })).state.selection).toBe(
      null,
    )
    expect(play(drag({ x: 15, y: 201 }, { x: 16, y: 201 })).state.selection).toBeNull()
  })

  it('clears on a click beside text and on a plain click on text', () => {
    const select = drag({ x: 16, y: 201 }, { x: 21, y: 201 })
    expect(play([...select, click({ x: 100, y: 100 })]).state.selection).toBeNull()
    const onText = play([...select, click({ x: 12, y: 201 })])
    expect(onText.state.selection).toBeNull()
    expect(onText.state.anchor).toEqual({ pageId: 'page-1', run: 0, char: 2 })
    // A double-click beside text selects no word.
    expect(play([click({ x: 100, y: 100 }, 2)]).state.selection).toBeNull()
  })

  it('clears the selection on Escape and ends on the second', () => {
    const select = drag({ x: 16, y: 201 }, { x: 21, y: 201 })
    const once = play([...select, { type: 'escape' }])
    expect(once.state.selection).toBeNull()
    expect(once.done).toBe(false)
    expect(play([...select, { type: 'escape' }, { type: 'escape' }]).done).toBe(true)
    expect(play([{ type: 'escape' }]).done).toBe(true)
    // Escape during a drag drops the drag.
    const during = play([
      ...drag({ x: 16, y: 201 }, { x: 21, y: 201 }, { release: false }),
      { type: 'escape' },
    ])
    expect(during.done).toBe(false)
    expect(during.tool.busy(during.state)).toBe(false)
    expect(during.state.selection).toBeNull()
    expect(play([...select, { type: 'finish' }]).done).toBe(true)
  })

  it('says when a page is still loading or has no text', () => {
    const loading: PdfPageTextPort = { runs: () => null }
    const empty = fixedPageText({})
    const gesture = drag({ x: 10, y: 10 }, { x: 20, y: 10 })
    expect(play(gesture, loading).state.message).toBe(PAGE_TEXT_LOADING_MESSAGE)
    expect(play(gesture, empty).state.message).toBe(NO_SELECTABLE_TEXT_MESSAGE)
    expect(NO_SELECTABLE_TEXT_MESSAGE).toBe('This page has no text to select.')
    expect(play([click({ x: 10, y: 10 })], empty).state.message).toBe(NO_SELECTABLE_TEXT_MESSAGE)
    expect(
      play(drag({ x: 10, y: 10 }, { x: 20, y: 10 }, { alt: true }), loading).state,
    ).toMatchObject({ selection: null, drag: null, message: PAGE_TEXT_LOADING_MESSAGE })
    // The next gesture on a page with text takes the message away.
    const tool = createPdfSelectTextTool(TEXT)
    const said = { ...tool.begin(context), message: NO_SELECTABLE_TEXT_MESSAGE }
    expect(tool.reduce(said, click({ x: 12, y: 201 }), context).state.message).toBeNull()
  })

  it('selects all text of a page and clears when the app asks', () => {
    const all: PdfToolEvent = {
      type: 'typed',
      input: { field: SELECT_TEXT_FIELDS.selectAll, value: 'page-1' },
    }
    expect(selected(play([all]).state)).toBe('Hello world\nsecond line')
    expect(play([all], fixedPageText({})).state.message).toBe(NO_SELECTABLE_TEXT_MESSAGE)
    expect(play([all], { runs: () => null }).state.message).toBe(PAGE_TEXT_LOADING_MESSAGE)
    const cleared = play([
      all,
      { type: 'typed', input: { field: SELECT_TEXT_FIELDS.clear, value: true } },
    ])
    expect(cleared.state.selection).toBeNull()
    expect(cleared.done).toBe(false)
    // Another tool's fields (a style change of the highlight tool's bar) are not its own.
    const other = play([all, { type: 'typed', input: { field: 'style.opacityPct', value: 50 } }])
    expect(selected(other.state)).toBe('Hello world\nsecond line')
  })

  it('shows an I-beam within reach of text, a crosshair with Alt and the arrow elsewhere', () => {
    const cursor = (page: Point2, keys = {}) =>
      play([{ type: 'move', pointer: at(page, keys) }]).state.cursor
    expect(cursor({ x: 12, y: 201 })).toBe('text')
    expect(cursor({ x: 12, y: 204.9 })).toBe('text')
    expect(cursor({ x: 12, y: 210 })).toBe('default')
    expect(cursor({ x: 12, y: 210 }, { alt: true })).toBe('crosshair')
    expect(cursor({ x: 12, y: 201 }, { alt: true })).toBe('crosshair')
    // Off every page.
    const off = play([{ type: 'move', pointer: { stack: { x: 1e6, y: 1e6 }, mmPerPixel: 0.25 } }])
    expect(off.state.cursor).toBe('default')
  })

  describe('across pages (PTS-2)', () => {
    // Page 2 is 100 × 100 mm, under page 1.
    const SECOND = [run('third page', 10, 80, true), run('last words', 10, 70, true)]
    const BOTH = fixedPageText({ 'page-1': LINES, 'page-2': SECOND })
    const slot2 = stack.byId.get('page-2')!
    const at2 = (page: Point2, keys: { shift?: boolean; alt?: boolean } = {}): PdfToolPointer => ({
      stack: pageToStack(slot2, page),
      mmPerPixel: 0.25,
      ...keys,
    })
    const copied = (state: PdfSelectTextToolState): string => {
      if (!state.selection) return ''
      const runsOf = (pageId: string) => BOTH.runs(pageId)
      return textSelectionCopyText(
        resolveTextSelection(state.selection, runsOf, ['page-1', 'page-2']),
        runsOf,
      )
    }

    it('ends a drag on another page, in either direction', () => {
      const down = play(
        [
          { type: 'drag-start', pointer: at({ x: 16, y: 201 }) },
          { type: 'drag', pointer: at2({ x: 15, y: 81 }) },
          { type: 'drag-end', pointer: at2({ x: 15, y: 81 }) },
        ],
        BOTH,
      )
      expect(down.state.selection).toEqual({
        kind: 'range',
        anchor: { pageId: 'page-1', run: 0, char: 6 },
        focus: { pageId: 'page-2', run: 0, char: 5 },
      })
      expect(copied(down.state)).toBe('world\nsecond line\n\nthird')
      expect(down.state.anchor).toEqual({ pageId: 'page-1', run: 0, char: 6 })
      const up = play(
        [
          { type: 'drag-start', pointer: at2({ x: 15, y: 81 }) },
          { type: 'drag', pointer: at({ x: 16, y: 201 }) },
          { type: 'drag-end', pointer: at({ x: 16, y: 201 }) },
        ],
        BOTH,
      )
      expect(up.state.selection).toMatchObject({
        anchor: { pageId: 'page-2' },
        focus: { pageId: 'page-1' },
      })
      expect(copied(up.state)).toBe(copied(down.state))
    })

    it('comes back to one page when the drag returns to the page it began on', () => {
      const back = play(
        [
          { type: 'drag-start', pointer: at({ x: 16, y: 201 }) },
          { type: 'drag', pointer: at2({ x: 15, y: 81 }) },
          { type: 'drag', pointer: at({ x: 21, y: 201 }) },
          { type: 'drag-end', pointer: at({ x: 21, y: 201 }) },
        ],
        BOTH,
      )
      expect(copied(back.state)).toBe('world')
    })

    it('keeps the focus on the page it was on between and beside the pages', () => {
      const gap: PdfToolPointer = {
        stack: { x: pageToStack(slot, { x: 15, y: 0 }).x, y: (slot.bottom + slot2.top) / 2 },
        mmPerPixel: 0.25,
      }
      expect(slot.bottom).toBeGreaterThan(slot2.top)
      // From page 1 into the gap under it: still page 1, at its last line.
      const from1 = play(
        [
          { type: 'drag-start', pointer: at({ x: 16, y: 201 }) },
          { type: 'drag', pointer: gap },
          { type: 'drag-end', pointer: gap },
        ],
        BOTH,
      )
      expect(from1.state.selection).toMatchObject({ focus: { pageId: 'page-1', run: 1 } })
      // From page 2 back up into the gap: the focus stays on page 2, at its first line.
      const from2 = play(
        [
          { type: 'drag-start', pointer: at({ x: 16, y: 201 }) },
          { type: 'drag', pointer: at2({ x: 15, y: 71 }) },
          { type: 'drag', pointer: gap },
        ],
        BOTH,
      )
      expect(from2.state.selection).toMatchObject({ focus: { pageId: 'page-2', run: 0 } })
    })

    it('leaves the selection as it is over a page that is loading or has no text', () => {
      const partial: PdfPageTextPort = {
        runs: (pageId) => (pageId === 'page-1' ? LINES : null),
      }
      const events: PdfToolEvent[] = [
        { type: 'drag-start', pointer: at({ x: 16, y: 201 }) },
        { type: 'drag', pointer: at({ x: 21, y: 201 }) },
        { type: 'drag', pointer: at2({ x: 15, y: 81 }) },
        { type: 'drag-end', pointer: at2({ x: 15, y: 81 }) },
      ]
      expect(selected(play(events, partial).state)).toBe('world')
      expect(selected(play(events, fixedPageText({ 'page-1': LINES })).state)).toBe('world')
    })

    it('extends with Shift to another page, by a click and by a drag', () => {
      const clicked = play(
        [
          click({ x: 16, y: 201 }),
          { type: 'click', pointer: at2({ x: 15, y: 81 }, { shift: true }), presses: 1 },
        ],
        BOTH,
      )
      expect(copied(clicked.state)).toBe('world\nsecond line\n\nthird')
      expect(clicked.state.anchor).toEqual({ pageId: 'page-1', run: 0, char: 6 })
      const dragged = play(
        [
          click({ x: 16, y: 201 }),
          { type: 'drag-start', pointer: at2({ x: 12, y: 81 }, { shift: true }) },
          { type: 'drag', pointer: at2({ x: 14, y: 71 }, { shift: true }) },
          { type: 'drag-end', pointer: at2({ x: 14, y: 71 }, { shift: true }) },
        ],
        BOTH,
      )
      expect(copied(dragged.state)).toBe('world\nsecond line\n\nthird page\nlast')
    })

    it('extends by words and by lines onto another page', () => {
      const words = (from: PdfToolPointer, to: PdfToolPointer, presses: number) =>
        play(
          [
            { type: 'drag-start', pointer: from, presses },
            { type: 'drag', pointer: to },
            { type: 'drag-end', pointer: to },
          ],
          BOTH,
        ).state
      expect(copied(words(at({ x: 18, y: 201 }), at2({ x: 12, y: 81 }), 2))).toBe(
        'world\nsecond line\n\nthird',
      )
      expect(copied(words(at2({ x: 12, y: 81 }), at({ x: 18, y: 201 }), 2))).toBe(
        'world\nsecond line\n\nthird',
      )
      expect(copied(words(at({ x: 18, y: 191 }), at2({ x: 12, y: 81 }), 3))).toBe(
        'second line\n\nthird page',
      )
    })

    it('keeps the rectangle on the page it began on', () => {
      // Over page 2 (the narrower page is centered under page 1), at page 1's x of 15.2 mm.
      const over2: PdfToolPointer = {
        stack: { x: pageToStack(slot, { x: 15.2, y: 0 }).x, y: at2({ x: 0, y: 60 }).stack.y },
        mmPerPixel: 0.25,
        alt: true,
      }
      const rect = play(
        [
          { type: 'drag-start', pointer: at({ x: 9, y: 206 }, { alt: true }) },
          { type: 'drag', pointer: over2 },
          { type: 'drag-end', pointer: over2 },
        ],
        BOTH,
      )
      const selection = rect.state.selection
      if (selection?.kind !== 'rect') throw new Error('kind')
      expect(selection.pageId).toBe('page-1')
      expect(selection.box.minY).toBeLessThan(0)
      expect(copied(rect.state)).toBe('Hello\nsecon')
    })
  })
})
