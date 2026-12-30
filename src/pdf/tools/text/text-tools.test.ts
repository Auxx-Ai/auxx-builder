import { plainNoteGeometry } from '../../model/note'
import { boxSideMidpoint, nearestBoxSide } from '../../markups/geometry/leaders'
import { PDF_CALLOUT } from '../../markups/geometry/policy'
import { describe, expect, it } from 'vitest'
import type { PdfTextRun } from '../../../integrations/pdf'
import type { Point2 } from '../../../geometry/vec2'
import { plainText } from '../../../model/rich-text'
import { markupHistory } from '../../commands/test-fixtures'
import { boxCorners } from '../../markups/geometry/box'
import { MARKUP_GEOMETRY } from '../../markups/geometry/policy'
import { boxRichTextLayout } from '../../markups/geometry/text'
import { defaultMarkupStyle, leaderEndOf, plainTextFrame } from '../../model/markup'
import { stackPages, pageToStack } from '../../view/page-layout'
import {
  commitMarkupDrafts,
  fixedMarkupAuthor,
  END_SIZE_AUTO,
  LINE_END_FIELD,
  LINE_END_SIZE_FIELD,
  memoryMarkupStyleDefaults,
  type PdfHostedTool,
  type PdfMarkupDraft,
  type PdfToolContext,
  type PdfToolEvent,
  TEXT_REQUIRED_MESSAGE,
} from '../common'
import {
  caretAt,
  createPdfTextMarkupTool,
  fixedPageText,
  NO_PAGE_TEXT_MESSAGE,
  PAGE_TEXT_LOADING_MESSAGE,
  pageTextCache,
  pdfCalloutTool,
  pdfNoteTool,
  pdfTextBoxTool,
  pdfTextToolEditRequest,
  pdfTextEditInput,
  pdfTextTypedInput,
  PDF_TEXT_TOOL,
  selectTextBetween,
} from './index'
import { applyFontField, boxEditRequest, textStyleStatusField } from './shared'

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

describe('text selection', () => {
  it('selects part of one run', () => {
    const selection = selectTextBetween(LINES, { x: 16, y: 201 }, { x: 21, y: 201 })
    expect(selection.text).toBe('world')
    expect(selection.quads).toHaveLength(1)
    const [ll, lr, ur, ul] = selection.quads[0]
    expect(ll).toEqual({ x: 16, y: 199 })
    expect(lr).toEqual({ x: 21, y: 199 })
    expect(ur).toEqual({ x: 21, y: 204 })
    expect(ul).toEqual({ x: 16, y: 204 })
  })

  it('selects across lines in reading order, either drag direction', () => {
    const down = selectTextBetween(LINES, { x: 16, y: 201 }, { x: 16, y: 191 })
    const up = selectTextBetween(LINES, { x: 16, y: 191 }, { x: 16, y: 201 })
    expect(down.text).toBe('world second')
    expect(up).toEqual(down)
    expect(down.quads).toHaveLength(2)
    expect(down.quads[0][0].x).toBe(16)
    expect(down.quads[1][1].x).toBe(16)
  })

  it('leaves white space at span ends out and takes the nearest run off the text', () => {
    expect(selectTextBetween(LINES, { x: 15, y: 201 }, { x: 17, y: 201 }).text).toBe('w')
    expect(caretAt(LINES, { x: 0, y: 250 })).toEqual({ run: 0, char: 0 })
    expect(caretAt(LINES, { x: 0, y: 250 }, 10)).toBeNull()
    expect(selectTextBetween([], { x: 0, y: 0 }, { x: 1, y: 1 }).quads).toEqual([])
  })
})

const document = markupHistory().document
const stack = stackPages(document.pages, 0)
const slot = stack.byId.get('page-1')!
const context = (): PdfToolContext => ({
  document,
  stack,
  hiddenLayerIds: new Set(),
  styles: memoryMarkupStyleDefaults(),
})
const pointer = (page: Point2) => ({ stack: pageToStack(slot, page), mmPerPixel: 0.25 })

function run_<S>(tool: PdfHostedTool<S>, events: PdfToolEvent[]) {
  const ctx = context()
  let state = tool.begin(ctx)
  const commits: PdfMarkupDraft[] = []
  let done = false
  let error: string | undefined
  for (const event of events) {
    const step = tool.reduce(state, event, ctx)
    state = step.state
    if (step.commit) commits.push(...step.commit)
    if (step.done) done = true
    error = step.error ?? (state as { error?: string | null }).error ?? undefined
  }
  return { state, commits, done, error, ctx }
}

describe('text box tool', () => {
  it('places a click box with its top-left at the click and grows it to the text', () => {
    const { state } = run_(pdfTextBoxTool, [{ type: 'click', pointer: pointer({ x: 20, y: 250 }) }])
    const request = pdfTextToolEditRequest(pdfTextBoxTool.id, state)!
    expect(request.pageId).toBe('page-1')
    expect(request.widthMm).toBeCloseTo(
      PDF_TEXT_TOOL.clickBoxWidthMm - 2 * MARKUP_GEOMETRY.textPaddingMm,
    )
    const typed = pdfTextBoxTool.reduce(
      state,
      { type: 'typed', input: pdfTextTypedInput('one\ntwo\nthree', false) },
      context(),
    ).state
    const done = pdfTextBoxTool.reduce(
      typed,
      { type: 'typed', input: pdfTextTypedInput('one\ntwo\nthree', true) },
      context(),
    )
    expect(done.done).toBe(true)
    const draft = done.commit![0]
    if (draft.kind !== 'text-box') throw new Error('kind')
    const { box } = draft.geometry
    expect(box.center.x - box.widthMm / 2).toBeCloseTo(20)
    expect(box.center.y + box.heightMm / 2).toBeCloseTo(250)
    expect(box.heightMm).toBeGreaterThan(3 * 10 * 0.3)
    expect(plainText(draft.geometry.content)).toBe('one\ntwo\nthree')
  })

  it("commits the rich editor's content normalized against the tool's font", () => {
    const { state } = run_(pdfTextBoxTool, [{ type: 'click', pointer: pointer({ x: 20, y: 250 }) }])
    const request = pdfTextToolEditRequest(pdfTextBoxTool.id, state)!
    expect(request.rich?.content).toEqual({ paragraphs: [{ runs: [] }] })
    const font = request.rich!.font
    const content = {
      paragraphs: [{ runs: [{ text: 'Hi', bold: !font.bold, sizePt: font.sizePt }, { text: '' }] }],
    }
    const done = pdfTextBoxTool.reduce(
      state,
      { type: 'typed', input: pdfTextEditInput(content, true) },
      context(),
    )
    const draft = done.commit![0]
    if (draft.kind !== 'text-box') throw new Error('kind')
    expect(draft.geometry.content).toEqual({
      paragraphs: [{ runs: [{ text: 'Hi', bold: !font.bold }] }],
    })
    // An empty rich text commits nothing.
    const blank = pdfTextBoxTool.reduce(
      state,
      { type: 'typed', input: pdfTextEditInput({ paragraphs: [{ runs: [] }] }, true) },
      context(),
    )
    expect(blank.commit).toBeUndefined()
  })

  it('places a dragged box between its corners, past the page edge too', () => {
    const { state } = run_(pdfTextBoxTool, [
      { type: 'drag-start', pointer: pointer({ x: 150, y: 50 }) },
      { type: 'drag', pointer: pointer({ x: 260, y: 10 }) },
      { type: 'drag-end', pointer: pointer({ x: 260, y: 10 }) },
    ])
    expect(state.phase).toBe('edit')
    expect(state.box!.center.x + state.box!.widthMm / 2).toBeCloseTo(260)
    expect(state.box!.widthMm).toBeCloseTo(110)
    expect(state.box!.heightMm).toBeCloseTo(40)
  })

  it('commits nothing for blank text and discards on Escape', () => {
    const placed = run_(pdfTextBoxTool, [
      { type: 'click', pointer: pointer({ x: 20, y: 250 }) },
      { type: 'typed', input: pdfTextTypedInput('   ', true) },
    ])
    expect(placed.commits).toEqual([])
    expect(placed.state.phase).toBe('box')
    const escaped = run_(pdfTextBoxTool, [
      { type: 'click', pointer: pointer({ x: 20, y: 250 }) },
      { type: 'escape' },
    ])
    expect(escaped.state.phase).toBe('box')
    expect(escaped.done).toBe(false)
  })

  it('refuses a click off every page', () => {
    const { error } = run_(pdfTextBoxTool, [
      { type: 'click', pointer: { stack: { x: 9999, y: 9999 }, mmPerPixel: 1 } },
    ])
    expect(error).toBe('Click on a page.')
  })
})

describe('callout tool', () => {
  it('takes the tip first, then the box beside the click away from the tip', async () => {
    const { state } = run_(pdfCalloutTool, [
      { type: 'click', pointer: pointer({ x: 100, y: 100 }) },
      { type: 'click', pointer: pointer({ x: 60, y: 150 }) },
    ])
    expect(state.phase).toBe('edit')
    expect(state.box!.center.x + state.box!.widthMm / 2).toBeCloseTo(60)
    const step = pdfCalloutTool.reduce(
      state,
      { type: 'typed', input: pdfTextTypedInput('Check this', true) },
      context(),
    )
    const draft = step.commit![0]
    if (draft.kind !== 'callout') throw new Error('kind')
    expect(draft.geometry.leaders.map((branch) => branch.tips)).toEqual([[{ x: 100, y: 100 }]])
    // The knee lands straight out from the side facing the tip (L3).
    const [branch] = draft.geometry.leaders
    const mid = boxSideMidpoint(draft.geometry.box, branch.side)
    expect(Math.hypot(branch.knee.x - mid.x, branch.knee.y - mid.y)).toBeCloseTo(
      PDF_CALLOUT.kneeLandingMm,
    )
    expect(branch.side).toBe(nearestBoxSide(draft.geometry.box, { x: 100, y: 100 }))
    const history = markupHistory()
    const result = await commitMarkupDrafts(
      {
        history: () => history,
        author: fixedMarkupAuthor('Ann'),
        styles: memoryMarkupStyleDefaults(),
      },
      [draft],
    )
    expect(result.status).toBe('committed')
  })

  const fieldNames = (tool: typeof pdfCalloutTool, state: ReturnType<typeof tool.begin>) =>
    tool.statusRow!(state, context(), null).row!.fields.map((field) =>
      'field' in field ? field.field : field.kind,
    )
  const setEnd = (end: string): PdfToolEvent => ({
    type: 'typed',
    input: { field: LINE_END_FIELD, value: end },
  })
  const placeTipAndBox: PdfToolEvent[] = [
    { type: 'click', pointer: pointer({ x: 100, y: 100 }) },
    { type: 'click', pointer: pointer({ x: 60, y: 150 }) },
  ]

  it('takes End after the style, before the text style (pdf-tool-bar-parity.md, BP9)', () => {
    const { state } = run_(pdfCalloutTool, [])
    expect(state.leaderEnd).toBe('open')
    const names = fieldNames(pdfCalloutTool, state)
    expect(names.indexOf(LINE_END_FIELD)).toBe(names.indexOf('font') - 1)
  })

  it('writes End as the draft’s leader end, in the preview too; the default stays unsaved', () => {
    const { state, commits } = run_(pdfCalloutTool, [
      setEnd('closed'),
      ...placeTipAndBox,
      { type: 'typed', input: pdfTextTypedInput('Check', true) },
    ])
    expect(state.leaderEnd).toBe('closed')
    expect(commits[0].geometry).toMatchObject({ leaderEnd: 'closed' })
    const placing = run_(pdfCalloutTool, [
      setEnd('circle'),
      placeTipAndBox[0],
      { type: 'move', pointer: pointer({ x: 60, y: 150 }) },
    ])
    expect(pdfCalloutTool.preview!(placing.state, context())!.drafts[0].geometry).toMatchObject({
      leaderEnd: 'circle',
    })
    const plain = run_(pdfCalloutTool, [
      ...placeTipAndBox,
      { type: 'typed', input: pdfTextTypedInput('Check', true) },
    ])
    expect(plain.commits[0].geometry).not.toHaveProperty('leaderEnd')
    // Not a line end: the run keeps its End.
    expect(run_(pdfCalloutTool, [setEnd('spiral')]).state.leaderEnd).toBe('open')
  })

  it('starts on the remembered End and remembers the one committed (BP10)', async () => {
    const styles = memoryMarkupStyleDefaults()
    styles.writeLeaderEnd!('callout', 'diamond')
    const ctx = { ...context(), styles }
    let state = pdfCalloutTool.begin(ctx)
    expect(state.leaderEnd).toBe('diamond')
    for (const event of [...placeTipAndBox, setEnd('slash')])
      state = pdfCalloutTool.reduce(state, event, ctx).state
    const draft = pdfCalloutTool.reduce(
      state,
      { type: 'typed', input: pdfTextTypedInput('Check', true) },
      ctx,
    ).commit![0]
    const history = markupHistory()
    await commitMarkupDrafts({ history: () => history, author: fixedMarkupAuthor('Ann'), styles }, [
      draft,
    ])
    expect(styles.readLeaderEnd!('callout')).toBe('slash')
  })

  it('takes End’s size into the leader end size and remembers it (pdf-line-end-size.md, ES10)', async () => {
    const styles = memoryMarkupStyleDefaults()
    styles.writeLeaderEndSize!('callout', 2)
    const ctx = { ...context(), styles }
    let state = pdfCalloutTool.begin(ctx)
    expect(state.leaderEndSizeMm).toBe(2)
    const setSize = (value: string | number): PdfToolEvent => ({
      type: 'typed',
      input: { field: LINE_END_SIZE_FIELD, value },
    })
    for (const event of [...placeTipAndBox, setSize(5), setSize(0)])
      state = pdfCalloutTool.reduce(state, event, ctx).state
    const draft = pdfCalloutTool.reduce(
      state,
      { type: 'typed', input: pdfTextTypedInput('Check', true) },
      ctx,
    ).commit![0]
    expect(draft.geometry).toMatchObject({ leaderEndSizeMm: 5 })
    const history = markupHistory()
    await commitMarkupDrafts({ history: () => history, author: fixedMarkupAuthor('Ann'), styles }, [
      draft,
    ])
    expect(styles.readLeaderEndSize!('callout')).toBe(5)
    // Auto clears it, and an Auto callout saves no size.
    const auto = pdfCalloutTool.reduce(state, setSize(END_SIZE_AUTO), ctx).state
    expect(auto.leaderEndSizeMm).toBeNull()
  })

  it('leaves a text box without End, in its bar, draft and memory', async () => {
    const { state, commits } = run_(pdfTextBoxTool, [
      setEnd('closed'),
      { type: 'click', pointer: pointer({ x: 20, y: 250 }) },
      { type: 'typed', input: pdfTextTypedInput('Box', true) },
    ])
    expect(state).not.toHaveProperty('leaderEnd')
    expect(fieldNames(pdfTextBoxTool, state)).not.toContain(LINE_END_FIELD)
    expect(commits[0].geometry).not.toHaveProperty('leaderEnd')
    const styles = memoryMarkupStyleDefaults()
    styles.writeLeaderEnd!('callout', 'diamond')
    const history = markupHistory()
    await commitMarkupDrafts(
      { history: () => history, author: fixedMarkupAuthor('Ann'), styles },
      commits,
    )
    const [box] = history.document.records.markups
    expect(box.kind === 'text-box' && leaderEndOf(box.geometry)).toBe('open')
    expect(styles.readLeaderEnd!('callout')).toBe('diamond')
  })
})

describe('text box and callout on a turned page', () => {
  // The page's own /Rotate (a landscape sheet stored upright), and a turned view on top of it.
  const cases = [
    { name: 'a page rotation', pageRotation: 90, viewRotation: 0 },
    { name: 'a page and a view rotation', pageRotation: 270, viewRotation: 180 },
  ] as const
  for (const { name, pageRotation, viewRotation } of cases) {
    const turnedStack = stackPages(
      document.pages.map((page) => ({ ...page, rotation: pageRotation })),
      viewRotation,
    )
    const turnedSlot = turnedStack.byId.get('page-1')!
    const ctx = { ...context(), stack: turnedStack }
    const shown = { x: (turnedSlot.left + turnedSlot.right) / 2, y: turnedSlot.top - 60 }
    const at = (dx: number, dy: number) => ({
      stack: { x: shown.x + dx, y: shown.y + dy },
      mmPerPixel: 0.25,
    })
    /** The box's corners as shown (stack mm): lower-left, lower-right, upper-right, upper-left. */
    const shownCorners = (box: Parameters<typeof boxCorners>[0]) =>
      boxCorners(box).map((corner) => pageToStack(turnedSlot, corner))
    const reduce = <S>(tool: PdfHostedTool<S>, events: PdfToolEvent[]) =>
      events.reduce((state, event) => tool.reduce(state, event, ctx).state, tool.begin(ctx))

    it(`places a callout box level as shown, beside the click, with ${name}`, () => {
      const state = reduce(pdfCalloutTool, [
        { type: 'click', pointer: at(0, 0) },
        { type: 'click', pointer: at(30, 20) },
      ])
      const [ll, lr, ur, ul] = shownCorners(state.box!)
      // Its width runs along the screen's x, its left edge at the click (right of the tip).
      expect(lr.x - ll.x).toBeCloseTo(PDF_TEXT_TOOL.clickBoxWidthMm)
      expect(lr.y).toBeCloseTo(ll.y)
      expect(ll.x).toBeCloseTo(shown.x + 30)
      expect(ul.y).toBeGreaterThan(ll.y)
      expect((ul.y + ll.y) / 2).toBeCloseTo(shown.y + 20)
      expect(ur.x).toBeCloseTo(lr.x)
      const left = reduce(pdfCalloutTool, [
        { type: 'click', pointer: at(0, 0) },
        { type: 'click', pointer: at(-30, 20) },
      ])
      expect(shownCorners(left.box!)[1].x).toBeCloseTo(shown.x - 30)
    })

    it(`places a text box level as shown, click and drag, with ${name}`, () => {
      const clicked = reduce(pdfTextBoxTool, [{ type: 'click', pointer: at(0, 0) }])
      const [, lr, , ul] = shownCorners(clicked.box!)
      expect(ul.x).toBeCloseTo(shown.x)
      expect(ul.y).toBeCloseTo(shown.y)
      expect(lr.x - ul.x).toBeCloseTo(PDF_TEXT_TOOL.clickBoxWidthMm)
      const dragged = reduce(pdfTextBoxTool, [
        { type: 'drag-start', pointer: at(0, 0) },
        { type: 'drag', pointer: at(80, -20) },
        { type: 'drag-end', pointer: at(80, -20) },
      ])
      expect(dragged.box!.widthMm).toBeCloseTo(80)
      expect(dragged.box!.heightMm).toBeCloseTo(20)
      const corners = shownCorners(dragged.box!)
      expect(corners[3].x).toBeCloseTo(shown.x)
      expect(corners[3].y).toBeCloseTo(shown.y)
      expect(corners[1].x).toBeCloseTo(shown.x + 80)
      expect(corners[1].y).toBeCloseTo(shown.y - 20)
    })
  }
})

describe('note tool', () => {
  it('places the icon on the page and commits the typed text', async () => {
    const { state } = run_(pdfNoteTool, [{ type: 'click', pointer: pointer({ x: 209, y: 2 }) }])
    expect(state.anchor!.x).toBeCloseTo(210 - MARKUP_GEOMETRY.noteIconMm)
    expect(state.anchor!.y).toBeCloseTo(MARKUP_GEOMETRY.noteIconMm)
    // The rich editor runs in the popup, on the icon's left (no room on the right).
    const request = pdfTextToolEditRequest(pdfNoteTool.id, state)!
    expect(request.rich).not.toBeNull()
    expect(request.maxHeightMm).toBeGreaterThan(0)
    expect(request.at.x + request.widthMm).toBeLessThanOrEqual(state.anchor!.x)
    // The bar formats while typing.
    const bold = pdfNoteTool.reduce(
      state,
      { type: 'typed', input: { field: 'font.bold', value: true } },
      context(),
    ).state
    expect(pdfTextToolEditRequest(pdfNoteTool.id, bold)!.rich!.font.bold).toBe(true)
    const step = pdfNoteTool.reduce(
      bold,
      { type: 'typed', input: pdfTextTypedInput('Fix', true) },
      context(),
    )
    expect(step.done).toBe(true)
    const draft = step.commit![0]
    if (draft.kind !== 'note') throw new Error('kind')
    expect(plainText(draft.geometry.content)).toBe('Fix')
    // The popup stays open after placing (Q2).
    expect(draft.geometry.popup.open).toBe(true)
    const history = markupHistory()
    const result = await commitMarkupDrafts(
      {
        history: () => history,
        author: fixedMarkupAuthor('Ann'),
        styles: memoryMarkupStyleDefaults(),
      },
      step.commit!,
    )
    expect(result.status).toBe('committed')
  })

  it('Escape discards and blank text commits nothing', () => {
    const click = { type: 'click', pointer: pointer({ x: 50, y: 50 }) } as const
    const escaped = run_(pdfNoteTool, [
      click,
      { type: 'typed', input: pdfTextTypedInput('Draft', false) },
      { type: 'escape' },
    ])
    expect(escaped.commits).toHaveLength(0)
    expect(escaped.state.phase).toBe('place')
    const blank = run_(pdfNoteTool, [
      click,
      { type: 'typed', input: pdfTextTypedInput('  ', true) },
    ])
    expect(blank.commits).toHaveLength(0)
  })

  it('a blank note is never committed', async () => {
    const result = await commitMarkupDrafts(
      {
        history: () => markupHistory(),
        author: fixedMarkupAuthor('Ann'),
        styles: memoryMarkupStyleDefaults(),
      },
      [
        {
          kind: 'note',
          pageId: 'page-1',
          geometry: plainNoteGeometry({ x: 1, y: 10 }, ' '),
          style: memoryMarkupStyleDefaults().read('note'),
        },
      ],
    )
    expect(result).toEqual({ status: 'refused', message: TEXT_REQUIRED_MESSAGE })
  })
})

describe('text highlight tool', () => {
  const drag = (from: Point2, to: Point2): PdfToolEvent[] => [
    { type: 'drag-start', pointer: pointer(from) },
    { type: 'drag', pointer: pointer(to) },
    { type: 'drag-end', pointer: pointer(to) },
  ]

  it('commits a text markup with quads and the covered text, with the chosen variant', async () => {
    const tool = createPdfTextMarkupTool(fixedPageText({ 'page-1': LINES }))
    const { commits, done } = run_(tool, [
      { type: 'typed', input: { field: 'variant', value: 'strikeout' } },
      ...drag({ x: 10, y: 201 }, { x: 21, y: 191 }),
    ])
    expect(done).toBe(false)
    expect(commits).toHaveLength(1)
    const draft = commits[0]
    if (draft.kind !== 'text-markup') throw new Error('kind')
    expect(draft.geometry.variant).toBe('strikeout')
    expect(draft.geometry.text).toBe('Hello world second line')
    expect(draft.geometry.quads).toHaveLength(2)
    const history = markupHistory()
    const result = await commitMarkupDrafts(
      {
        history: () => history,
        author: fixedMarkupAuthor('Ann'),
        styles: memoryMarkupStyleDefaults(),
      },
      commits,
    )
    expect(result.status).toBe('committed')
    expect(history.document.records.markups[0].subject).toBe('Strikeout')
  })

  it('refuses a page without text and a page whose text is still loading', () => {
    const empty = createPdfTextMarkupTool(fixedPageText({}))
    expect(run_(empty, drag({ x: 10, y: 10 }, { x: 20, y: 10 })).error).toBe(NO_PAGE_TEXT_MESSAGE)
    const loading = createPdfTextMarkupTool({ runs: () => null })
    expect(run_(loading, drag({ x: 10, y: 10 }, { x: 20, y: 10 })).error).toBe(
      PAGE_TEXT_LOADING_MESSAGE,
    )
  })
})

describe('page text cache', () => {
  it('loads each file page once and answers null until loaded', async () => {
    let loads = 0
    const loaded: string[] = []
    const reader = {
      pageText: async (pageIndex: number) => {
        loads++
        return { pageIndex, runs: LINES }
      },
    }
    const cache = pageTextCache({
      contentOf: (id) => (id === 'page-1' ? { reader, sourceIndex: 0, fileKey: 'file' } : null),
      onLoad: (id) => loaded.push(id),
    })
    expect(cache.runs('page-1')).toBeNull()
    expect(cache.runs('page-1')).toBeNull()
    expect(cache.runs('nope')).toEqual([])
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(cache.runs('page-1')).toBe(LINES)
    expect(loads).toBe(1)
    expect(loaded).toEqual(['page-1'])
  })

  it('keys pages by file and page: two files, both page 0 (sheet files)', async () => {
    const read: string[] = []
    const readerOf = (file: string) => ({
      pageText: async (pageIndex: number) => {
        read.push(`${file}:${pageIndex}`)
        return { pageIndex, runs: file === 'a' ? LINES : [] }
      },
    })
    const a = readerOf('a')
    const b = readerOf('b')
    const cache = pageTextCache({
      contentOf: (id) =>
        id === 'sheet-a'
          ? { reader: a, sourceIndex: 0, fileKey: 'a' }
          : { reader: b, sourceIndex: 0, fileKey: 'b' },
    })
    expect(await cache.loaded?.('sheet-a')).toBe(LINES)
    expect(await cache.loaded?.('sheet-b')).toEqual([])
    expect(read).toEqual(['a:0', 'b:0'])
  })
})

describe('box editor placement', () => {
  const font = {
    family: 'inter' as const,
    sizePt: 10,
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    color: '#ff0000',
    align: 'left' as const,
    lineSpacing: 1.25,
  }
  const box = { center: { x: 50, y: 50 }, widthMm: 40, heightMm: 30, rotationDeg: 0 }
  it('puts the editing surface where the rich layout draws the text', () => {
    const frame = { ...plainTextFrame('One line'), box, fit: 'fixed' as const, paddingMm: 3 }
    const top = boxEditRequest('k', 'p', frame, font, 'Text')
    expect(top.at.x).toBeCloseTo(30 + 3)
    expect(top.at.y).toBeCloseTo(65 - 3)
    expect(top.widthMm).toBeCloseTo(34)
    const bottom = boxEditRequest('k', 'p', { ...frame, verticalAlign: 'bottom' }, font, 'Text')
    const layout = boxRichTextLayout({ ...frame, verticalAlign: 'bottom' }, font)
    expect(bottom.at.y).toBeCloseTo(65 + layout.lines[0].top)
    expect(bottom.at.y).toBeLessThan(top.at.y)
    const right = boxEditRequest('k', 'p', frame, { ...font, align: 'right' }, 'Text')
    expect(right.at.x).toBeCloseTo(70 - 3)
    expect(right.align).toBe('right')
  })
})

describe('the text style row of the bar', () => {
  const style = defaultMarkupStyle('text-box')

  it('shows the font as one field', () => {
    expect(textStyleStatusField(style.font!)).toMatchObject({
      kind: 'text-style',
      bold: { value: false, mixed: false },
      underline: { value: false, mixed: false },
      strike: { value: false, mixed: false },
      color: { value: style.font!.color, mixed: false },
    })
  })

  it('reads each part back', () => {
    expect(applyFontField(style, 'font.underline', true)?.font?.underline).toBe(true)
    expect(applyFontField(style, 'font.strike', true)?.font?.strike).toBe(true)
    expect(applyFontField(style, 'font.bold', true)?.font?.bold).toBe(true)
    expect(applyFontField(style, 'font.color', '#00ff00')?.font?.color).toBe('#00ff00')
    expect(applyFontField(style, 'font.sizePt', 14)?.font?.sizePt).toBe(14)
    expect(applyFontField(style, 'font.color', 'green')).toBeNull()
    expect(applyFontField(style, 'font.bold', 'yes')).toBeNull()
    expect(applyFontField(style, 'style.opacityPct', 50)).toBeNull()
  })
})

describe('the bar’s red and green buttons (tool-finish-button.md, TF-1)', () => {
  /** The bar's two buttons after `events`, as text and command. */
  function bar<S>(tool: PdfHostedTool<S>, events: PdfToolEvent[] = []) {
    const ran = run_(tool, events)
    const row = tool.statusRow!(ran.state, ran.ctx, null)
    return {
      ...ran,
      red: { text: row.cancel?.text, command: row.cancel?.command },
      green: { text: row.accept?.text, command: row.accept?.command },
      shortcut: row.accept?.shortcut,
      labels: [row.cancel?.label, row.accept?.label],
    }
  }
  const IDLE = {
    red: { text: 'Cancel', command: { run: 'end' } },
    green: { text: 'Done', command: { run: 'end' } },
  }
  const highlight = createPdfTextMarkupTool(fixedPageText({ 'page-1': LINES }))
  const tools: [PdfHostedTool<never>, string][] = [
    [pdfTextBoxTool as PdfHostedTool<never>, 'text box'],
    [pdfCalloutTool as PdfHostedTool<never>, 'callout'],
    [pdfNoteTool as PdfHostedTool<never>, 'note'],
    [highlight as PdfHostedTool<never>, 'text highlight'],
  ]

  it('reads Cancel and Done before anything is placed; Enter is Done (TF4, TF5)', () => {
    for (const [tool, name] of tools) {
      const { red, green, labels } = bar(tool)
      expect({ red, green }, name).toEqual(IDLE)
      expect(labels).toEqual([`Cancel: leave the ${name} tool`, `Done: leave the ${name} tool`])
      expect(run_(tool, [{ type: 'enter' }]).done, name).toBe(true)
    }
  })

  it('names the open editor’s step Finish ‹tool› (⌘/Ctrl Enter), which commits the text', () => {
    const at = { type: 'click', pointer: pointer({ x: 20, y: 250 }) } as const
    for (const [tool, name, events] of [
      [pdfTextBoxTool, 'text box', [at]],
      [pdfCalloutTool, 'callout', [{ type: 'click', pointer: pointer({ x: 100, y: 100 }) }, at]],
      [pdfNoteTool, 'note', [at]],
    ] as [PdfHostedTool<never>, string, PdfToolEvent[]][]) {
      const editing = bar(tool, events)
      expect(editing.green, name).toEqual({
        text: `Finish ${name}`,
        command: { run: 'enter', focus: true },
      })
      expect(editing.shortcut).toBe('⌘/Ctrl Enter')
      expect(editing.red).toEqual(IDLE.red)
      const typed = tool.reduce(
        editing.state,
        { type: 'typed', input: pdfTextTypedInput('Fix', false) },
        editing.ctx,
      ).state
      const step = tool.reduce(typed, { type: 'enter' }, editing.ctx)
      expect(step.commit, name).toHaveLength(1)
      expect(step.done).toBe(true)
    }
  })

  it('drops a callout’s tip as a first corner, and the tool stays', () => {
    const tipped = bar(pdfCalloutTool, [{ type: 'click', pointer: pointer({ x: 100, y: 100 }) }])
    expect(tipped.red).toEqual({ text: 'Discard corner', command: { run: 'drop-draft' } })
    expect(tipped.green).toEqual(IDLE.green)
    const dropped = pdfCalloutTool.reduce(tipped.state, { type: 'drop-draft' }, tipped.ctx)
    expect(dropped.done).toBeUndefined()
    expect(dropped.state.phase).toBe('tip')
    expect(dropped.state.tip).toBeNull()
  })
})
