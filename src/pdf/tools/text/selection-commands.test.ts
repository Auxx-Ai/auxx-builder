import { describe, expect, it } from 'vitest'
import type { PdfTextRun } from '../../../integrations/pdf'
import type { Point2 } from '../../../geometry/vec2'
import { plainText } from '../../../model/rich-text'
import {
  markupClipboard,
  parseMarkupClipboard,
  pastedMarkups,
  readMarkupClipboard,
  resetMarkupClipboardMemory,
  textSelectionClipboard,
  clipboardWithAuthor,
  writeMarkupClipboard,
} from '../../clipboard/clipboard'
import { pasteSpecialPlan } from '../../clipboard/paste-special'
import { pasteLevelsProject } from '../../clipboard/test-fixtures'
import { setScaleMutation } from '../../commands/calibrations'
import { runPdfCommand } from '../../commands/history'
import { markupHistory } from '../../commands/test-fixtures'
import { defaultMeasureFormat } from '../../model/factory'
import { DEFAULT_TEXT_PADDING_MM, type PdfMarkup } from '../../model/markup'
import { seedFind, takeFindText } from './selection-commands'
import { boxFittedToText } from '../../markups/geometry/text'
import { pageToStack, stackPages } from '../../view/page-layout'
import {
  fixedMarkupAuthor,
  markupFromDraft,
  memoryMarkupStyleDefaults,
  type PdfHostedTool,
  type PdfMarkupDraft,
  type PdfToolContext,
  type PdfToolEvent,
} from '../common'
import {
  pdfCalloutTool,
  pdfCalloutToolFrom,
  pdfTextToolEditRequest,
  pdfTextTypedInput,
  type PdfTextSelection,
  resolveTextSelection,
  searchTextOf,
  SEEDED_CALLOUT_PROMPT,
  TEXT_SELECTION_SEARCH_MAX_CHARS,
  textSelectionCalloutSeed,
  textSelectionEnd,
  commitTextSelectionNote,
  textSelectionQuote,
  textSelectionSearchText,
  textSelectionShown,
  textSelectionStart,
  textSelectionTextBoxDraft,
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

const PAGES: Record<string, readonly PdfTextRun[]> = {
  'page-1': [
    run('Fire-rated wall, see', 10, 200, true),
    run('detail 5/A-501 for the assem­', 10, 190, true),
    run('bly.', 10, 180, true),
  ],
  'page-2': [run('Door  schedule', 10, 80, true), run('D1', 10, 70), run('900', 40, 70, true)],
}
const runsOf = (pageId: string) => PAGES[pageId] ?? null
const ORDER = ['page-1', 'page-2']
const resolve = (selection: PdfTextSelection) => resolveTextSelection(selection, runsOf, ORDER)
const range = (a: [string, number, number], f: [string, number, number]): PdfTextSelection => ({
  kind: 'range',
  anchor: { pageId: a[0], run: a[1], char: a[2] },
  focus: { pageId: f[0], run: f[1], char: f[2] },
})
const PARAGRAPH = resolve(range(['page-1', 0, 0], ['page-1', 2, 4]))
const WALL = resolve(range(['page-1', 0, 0], ['page-1', 0, 15]))
const ACROSS = resolve(range(['page-1', 2, 0], ['page-2', 0, 4]))
const TABLE = resolve({
  kind: 'rect',
  pageId: 'page-2',
  box: { minX: 5, minY: 65, maxX: 60, maxY: 90 },
})

const document = markupHistory().document
const stack = stackPages(document.pages, 0)
const context = (): PdfToolContext => ({
  document,
  stack,
  hiddenLayerIds: new Set(),
  styles: memoryMarkupStyleDefaults(),
})
const pointer = (page: Point2, pageId = 'page-1') => ({
  stack: pageToStack(stack.byId.get(pageId)!, page),
  mmPerPixel: 0.25,
})

function play<S>(tool: PdfHostedTool<S>, events: PdfToolEvent[]) {
  const ctx = context()
  let state = tool.begin(ctx)
  const commits: PdfMarkupDraft[] = []
  let done = false
  for (const event of events) {
    const step = tool.reduce(state, event, ctx)
    state = step.state
    if (step.commit) commits.push(...step.commit)
    done ||= !!step.done
  }
  return { state, commits, done, ctx }
}

describe('Search on a text selection', () => {
  it('collapses the text to one line', () => {
    expect(searchTextOf('  Fire-rated\n wall,\t see \r\n detail  ')).toBe(
      'Fire-rated wall, see detail',
    )
    expect(searchTextOf('assem­\nbly')).toBe('assem bly')
    expect(searchTextOf(' \n\t ')).toBe('')
    expect(textSelectionSearchText(WALL)).toBe('Fire-rated wall')
    // Lines and pages are joined by a space; the soft hyphen is not part of the search text.
    expect(textSelectionSearchText(PARAGRAPH)).toBe(
      'Fire-rated wall, see detail 5/A-501 for the assem bly.',
    )
    expect(textSelectionSearchText(ACROSS)).toBe('bly. Door')
    expect(textSelectionSearchText(TABLE)).toBe('Door schedule D1 900')
    expect(textSelectionSearchText([])).toBe('')
  })

  it('cuts a long text after the last whole word that fits', () => {
    expect(TEXT_SELECTION_SEARCH_MAX_CHARS).toBe(100)
    const words = Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ')
    const cut = searchTextOf(words)
    expect(cut.length).toBeLessThanOrEqual(100)
    expect(words.startsWith(`${cut} `)).toBe(true)
    expect(cut.endsWith(' ')).toBe(false)
    expect(searchTextOf('one two three', 7)).toBe('one two')
    expect(searchTextOf('one two three', 9)).toBe('one two')
    expect(searchTextOf('one two three', 13)).toBe('one two three')
    // A first word longer than the limit is cut inside.
    expect(searchTextOf('abcdefghij', 4)).toBe('abcd')
    expect(textSelectionSearchText(PARAGRAPH, 20)).toBe('Fire-rated wall, see')
  })
})

describe('the text a note or a callout quotes (T12)', () => {
  it('gives a range as running text, a word broken with a soft hyphen whole', () => {
    expect(textSelectionQuote(WALL, runsOf)).toBe('Fire-rated wall')
    expect(textSelectionQuote(PARAGRAPH, runsOf)).toBe(
      'Fire-rated wall, see detail 5/A-501 for the assembly.',
    )
    expect(textSelectionQuote(ACROSS, runsOf)).toBe('bly. Door')
    expect(textSelectionQuote([], runsOf)).toBe('')
  })

  it('gives a rectangle one line per row', () => {
    expect(textSelectionQuote(TABLE, runsOf)).toBe('Door schedule\nD1 900')
  })
})

describe('Note on a text selection (pdf-notes.md N10, N17)', () => {
  const env = (history = markupHistory()) => {
    let n = 0
    return {
      history,
      env: {
        history: () => history,
        author: fixedMarkupAuthor('Ann'),
        styles: memoryMarkupStyleDefaults(),
        newId: () => `m-${++n}`,
      },
    }
  }
  const style = memoryMarkupStyleDefaults().read('text-markup')

  it('highlights the selection and gives it an open, empty note in one undo step', async () => {
    expect(textSelectionEnd(WALL)).toEqual({ pageId: 'page-1', point: { x: 25, y: 204 } })
    const { history, env: commitEnv } = env()
    const result = await commitTextSelectionNote(commitEnv, WALL, style)
    expect(result).toEqual({ status: 'committed', ids: ['m-1'], notedId: 'm-1' })
    const [markup] = history.document.records.markups
    if (markup?.kind !== 'text-markup') throw new Error('kind')
    expect(markup.geometry.variant).toBe('highlight')
    expect(markup.geometry.note?.popup.open).toBe(true)
    expect(plainText(markup.geometry.note!.content)).toBe('')
    expect(markup.style.popupColor).toBeTruthy()
    // No note markup is made any more.
    expect(history.document.records.markups.some((item) => item.kind === 'note')).toBe(false)
    history.undo()
    expect(history.document.records.markups).toHaveLength(0)
  })

  it('puts the note on the last page’s highlight of a selection across pages', async () => {
    const { history, env: commitEnv } = env()
    const result = await commitTextSelectionNote(commitEnv, ACROSS, style)
    expect(result).toMatchObject({ status: 'committed', ids: ['m-1', 'm-2'], notedId: 'm-2' })
    const notes = history.document.records.markups.map((item) =>
      item.kind === 'text-markup' ? [item.pageId, !!item.geometry.note] : null,
    )
    expect(notes).toEqual([
      [document.pages[0].id, false],
      [document.pages[1].id, true],
    ])
  })

  it('makes nothing of an empty selection', async () => {
    const { history, env: commitEnv } = env()
    expect((await commitTextSelectionNote(commitEnv, [], style)).status).toBe('refused')
    expect(history.document.records.markups).toHaveLength(0)
  })
})

describe('Callout on a text selection (T12)', () => {
  it('seeds the callout tool with the selection’s beginning and its text', () => {
    expect(textSelectionStart(WALL)).toEqual({ pageId: 'page-1', point: { x: 10, y: 201.5 } })
    expect(textSelectionCalloutSeed(WALL, runsOf)).toEqual({
      pageId: 'page-1',
      tip: { x: 10, y: 201.5 },
      text: 'Fire-rated wall',
    })
    expect(textSelectionCalloutSeed(ACROSS, runsOf)).toMatchObject({
      pageId: 'page-1',
      tip: { x: 10, y: 181.5 },
      text: 'bly. Door',
    })
    expect(textSelectionCalloutSeed([], runsOf)).toBeNull()
  })

  it('starts the callout tool at its box step and commits with the second click', () => {
    const seed = textSelectionCalloutSeed(WALL, runsOf)!
    const tool = pdfCalloutToolFrom(seed)
    expect(tool.id).toBe(pdfCalloutTool.id)
    const begun = play(tool, [])
    expect(begun.state).toMatchObject({ phase: 'box', tip: seed.tip, page: { pageId: 'page-1' } })
    expect(tool.busy(begun.state)).toBe(true)
    expect(tool.statusRow?.(begun.state, begun.ctx, null).prompt).toBe(SEEDED_CALLOUT_PROMPT)
    // The leader shows from the first move on, the box following the cursor.
    const moved = play(tool, [{ type: 'move', pointer: pointer({ x: 60, y: 150 }) }])
    const preview = tool.preview(moved.state, moved.ctx)
    expect(preview?.drafts).toHaveLength(1)
    expect(preview?.drafts[0]).toMatchObject({ kind: 'callout', pageId: 'page-1' })

    const placed = play(tool, [{ type: 'click', pointer: pointer({ x: 60, y: 150 }) }])
    expect(placed.done).toBe(true)
    expect(placed.commits).toHaveLength(1)
    // No editor opened: the text was given.
    expect(pdfTextToolEditRequest(tool.id, placed.state)).toBeNull()
    const draft = placed.commits[0]
    if (draft.kind !== 'callout') throw new Error('kind')
    expect(draft.geometry.leaders.map((branch) => branch.tips)).toEqual([[seed.tip]])
    expect(plainText(draft.geometry.content)).toBe('Fire-rated wall')
  })

  it('equals the callout drawn by hand with the same clicks and text', () => {
    const seed = textSelectionCalloutSeed(WALL, runsOf)!
    const seeded = play(pdfCalloutToolFrom(seed), [
      { type: 'click', pointer: pointer({ x: 60, y: 150 }) },
    ])
    const drawn = play(pdfCalloutTool, [
      { type: 'click', pointer: pointer(seed.tip) },
      { type: 'click', pointer: pointer({ x: 60, y: 150 }) },
      { type: 'typed', input: pdfTextTypedInput(seed.text, true) },
    ])
    expect(seeded.commits).toEqual(drawn.commits)
    // A dragged box as well.
    const drag: PdfToolEvent[] = [
      { type: 'drag-start', pointer: pointer({ x: 100, y: 160 }) },
      { type: 'drag', pointer: pointer({ x: 160, y: 120 }) },
      { type: 'drag-end', pointer: pointer({ x: 160, y: 120 }) },
    ]
    const dragged = play(pdfCalloutToolFrom(seed), drag)
    expect(dragged.done).toBe(true)
    expect(dragged.commits).toEqual(
      play(pdfCalloutTool, [
        { type: 'click', pointer: pointer(seed.tip) },
        ...drag,
        { type: 'typed', input: pdfTextTypedInput(seed.text, true) },
      ]).commits,
    )
  })

  it('keeps a rectangle’s rows as paragraphs and places the box on the tip’s page only', () => {
    const seed = textSelectionCalloutSeed(TABLE, runsOf)!
    expect(seed).toMatchObject({ pageId: 'page-2', text: 'Door schedule\nD1 900' })
    const tool = pdfCalloutToolFrom(seed)
    // A click over page 1 still places the box on page 2, where the tip is.
    const placed = play(tool, [{ type: 'click', pointer: pointer({ x: 60, y: 150 }) }])
    const draft = placed.commits[0]
    if (draft.kind !== 'callout') throw new Error('kind')
    expect(draft.pageId).toBe('page-2')
    expect(draft.geometry.content.paragraphs).toHaveLength(2)
  })

  it('ends on Escape without a callout, and starts unseeded when its page is not shown', () => {
    const seed = textSelectionCalloutSeed(WALL, runsOf)!
    const escaped = play(pdfCalloutToolFrom(seed), [{ type: 'escape' }])
    expect(escaped.done).toBe(true)
    expect(escaped.commits).toEqual([])
    // Escape during a drag of the box drops the drag; the tip and the text stay.
    const dropped = play(pdfCalloutToolFrom(seed), [
      { type: 'drag-start', pointer: pointer({ x: 100, y: 160 }) },
      { type: 'drag', pointer: pointer({ x: 160, y: 120 }) },
      { type: 'escape' },
    ])
    expect(dropped.done).toBe(false)
    expect(dropped.state).toMatchObject({ phase: 'box', tip: seed.tip, dragFrom: null })
    expect(dropped.state.seed).toBeTruthy()
    const gone = play(pdfCalloutToolFrom({ ...seed, pageId: 'not-shown' }), [])
    expect(gone.state).toMatchObject({ phase: 'tip', tip: null })
    expect(gone.state.seed ?? null).toBeNull()
    expect(play(pdfCalloutToolFrom({ ...seed, text: '  ' }), []).state.phase).toBe('tip')
  })
})

describe('a selection and the pages shown (Single Page, Side by Side)', () => {
  const shown =
    (...ids: string[]) =>
    (pageId: string) =>
      ids.includes(pageId)
  const box = { minX: 0, minY: 0, maxX: 10, maxY: 10 }

  it('is shown while every page it lies on is', () => {
    const onOne = range(['page-1', 0, 0], ['page-1', 2, 4])
    expect(textSelectionShown(onOne, shown('page-1'))).toBe(true)
    expect(textSelectionShown(onOne, shown('page-1', 'page-2'))).toBe(true)
    expect(textSelectionShown({ kind: 'rect', pageId: 'page-2', box }, shown('page-2'))).toBe(true)
  })

  it('is not shown once its page is turned away', () => {
    expect(textSelectionShown(range(['page-1', 0, 0], ['page-1', 2, 4]), shown('page-2'))).toBe(
      false,
    )
    expect(textSelectionShown({ kind: 'rect', pageId: 'page-2', box }, shown('page-1'))).toBe(false)
  })

  it('is not shown when one page of a range across pages is hidden, whichever end', () => {
    const across = range(['page-1', 2, 0], ['page-2', 0, 4])
    expect(textSelectionShown(across, shown('page-1', 'page-2'))).toBe(true)
    expect(textSelectionShown(across, shown('page-1'))).toBe(false)
    expect(textSelectionShown(across, shown('page-2'))).toBe(false)
  })
})

describe('Copy’s text box (PTR-1)', () => {
  const style = memoryMarkupStyleDefaults().read('text-box')
  const pad = DEFAULT_TEXT_PADDING_MM
  const draftOf = (pages = PARAGRAPH) => {
    const draft = textSelectionTextBoxDraft(pages, runsOf, style)
    if (draft?.kind !== 'text-box') throw new Error('kind')
    return draft
  }

  it('holds the selection’s paragraph, its broken word rejoined, in the body’s size', () => {
    const draft = draftOf()
    expect(plainText(draft.geometry.content)).toBe(
      'Fire-rated wall, see detail 5/A-501 for the assembly.',
    )
    expect(draft.style.font).toMatchObject({ sizePt: 14, family: 'arimo', align: 'left' })
    // The runs say nothing the font already says.
    expect(draft.geometry.content.paragraphs[0].runs[0]).toEqual({
      text: 'Fire-rated wall, see detail 5/A-501 for the assembly.',
    })
    // The tool's look otherwise (line, fill, color), and a copy of it.
    expect(draft.style.strokeColor).toBe(style.strokeColor)
    expect(draft.style.font?.color).toBe(style.font?.color)
    expect(draft.style).not.toBe(style)
  })

  it('puts the body’s size and family on the box’s font; only a heading’s run its size and bold', () => {
    const serif = (text: string, y: number, h: number): PdfTextRun => ({
      ...run(text, 10, y, true),
      upMm: { x: 0, y: h },
      fontFamily: 'Times New Roman',
    })
    const notes = [
      serif('GENERAL NOTES', 220, 7),
      serif('Body one.', 200, 5),
      serif('Body two.', 193, 5),
    ]
    const pages = resolveTextSelection(range(['n', 0, 0], ['n', 2, 9]), () => notes, ['n'])
    const draft = textSelectionTextBoxDraft(pages, () => notes, style)
    if (draft?.kind !== 'text-box') throw new Error('kind')
    expect(draft.style.font).toMatchObject({ sizePt: 14, family: 'tinos', align: 'left' })
    const runs = draft.geometry.content.paragraphs.flatMap((paragraph) => paragraph.runs)
    expect(runs[0]).toEqual({ text: 'GENERAL NOTES', sizePt: 20, bold: true })
    expect(runs.length).toBeGreaterThan(1)
    expect(runs.slice(1).every((r) => r.family === undefined && r.sizePt === undefined)).toBe(true)
  })

  it('lies over the text on its first page, a padding out, its height fitted', () => {
    const { box } = draftOf().geometry
    // The text: x 10 to 39 (the widest line), top 204 (the first line's ascent).
    expect(box.rotationDeg).toBe(0)
    expect(box.widthMm).toBeCloseTo(29 + 2 * pad, 9)
    expect(box.center.x - box.widthMm / 2).toBeCloseTo(10 - pad, 9)
    expect(box.center.y + box.heightMm / 2).toBeCloseTo(204 + pad, 9)
    expect(box.heightMm).toBeGreaterThan(2 * pad)
  })

  it('is turned with rotated text', () => {
    const up = resolveTextSelection(
      range(['v', 0, 0], ['v', 0, 5]),
      () => [
        {
          text: 'LEVEL',
          startMm: { x: 50, y: 10 },
          endMm: { x: 50, y: 15 },
          upMm: { x: -5, y: 0 },
          boxMm: { minX: 46, minY: 10, maxX: 51, maxY: 15 },
          endsLine: true,
        },
      ],
      ['v'],
    )
    const draft = textSelectionTextBoxDraft(up, () => null, style)
    if (draft?.kind !== 'text-box') throw new Error('kind')
    expect(draft.geometry.box.rotationDeg).toBeCloseTo(90, 9)
    expect(draft.geometry.box.widthMm).toBeCloseTo(5 + 2 * pad, 9)
  })

  it('gives a rectangle one paragraph per row with its tabs', () => {
    expect(plainText(draftOf(TABLE).geometry.content)).toBe('Door  schedule\nD1\t900')
  })

  it('sets a rectangle’s columns at tab stops from the content’s left edge (PTR-2)', () => {
    const { geometry, style: drafted } = draftOf(TABLE)
    // `900` starts 30 mm right of the text's left edge (x 10), which is the content's.
    expect(geometry.content.paragraphs.map((paragraph) => paragraph.tabStopsMm)).toEqual([
      [30],
      [30],
    ])
    expect(geometry.box.center.x - geometry.box.widthMm / 2 + geometry.paddingMm).toBeCloseTo(10, 9)
    // Wider than the text where the box's font sets the last column past its edge: no row wraps.
    const font = drafted.font!
    expect(geometry.box.widthMm).toBeGreaterThanOrEqual(33 + 2 * pad - 1e-9)
    const fitted = boxFittedToText(geometry, font)
    expect(geometry.box.widthMm).toBeGreaterThanOrEqual(fitted.widthMm - 1e-9)
    expect(geometry.box.heightMm).toBeCloseTo(fitted.heightMm, 6)
  })

  it('makes nothing of an empty selection', () => {
    expect(textSelectionTextBoxDraft([], runsOf, style)).toBeNull()
  })

  describe('on the markup clipboard', () => {
    const textBox = () =>
      markupFromDraft(draftOf(), { id: 'copied', author: 'Ann', now: '2026-10-28T00:00:00Z' })

    it('is the text box under the copy’s id, marked paper-sized, read back as written', () => {
      resetMarkupClipboardMemory()
      const clipboard = textSelectionClipboard(document, textBox(), 'copy-1')
      expect(clipboard).toMatchObject({
        documentId: document.documentId,
        pageId: 'page-1',
        copyId: 'copy-1',
        paperSized: true,
        markups: [{ kind: 'text-box', id: 'copied' }],
      })
      writeMarkupClipboard(clipboard, null)
      expect(readMarkupClipboard(null)).toEqual(clipboard)
      expect(parseMarkupClipboard({ ...clipboard, paperSized: 'yes' })).toBeNull()
    })

    it('waits for an author only when asked, and the author goes on every markup', () => {
      const waiting = textSelectionClipboard(document, textBox(), 'copy-3', { authorAtPaste: true })
      expect(waiting.authorAtPaste).toBe(true)
      expect(textSelectionClipboard(document, textBox(), 'copy-4')).not.toHaveProperty(
        'authorAtPaste',
      )
      // Read back from storage it still waits.
      expect(parseMarkupClipboard(JSON.parse(JSON.stringify(waiting)))?.authorAtPaste).toBe(true)
      const given = clipboardWithAuthor(waiting, 'Reviewer')
      expect(given).not.toHaveProperty('authorAtPaste')
      expect(given.copyId).toBe('copy-3')
      expect(given.markups.map((markup) => markup.author)).toEqual(['Reviewer'])
    })

    it('pastes in place over the source text', () => {
      const markup = textBox()
      const clipboard = textSelectionClipboard(document, markup, 'copy-2')
      const [copy] = pastedMarkups(
        document,
        clipboard,
        { mode: 'in-place', pageId: 'page-1' },
        { newId: () => 'pasted' },
      )!
      if (copy.kind !== 'text-box' || markup.kind !== 'text-box') throw new Error('kind')
      expect(copy.geometry.box).toEqual(markup.geometry.box)
      expect(copy.geometry.content).toEqual(markup.geometry.content)
    })

    it('pastes at paper size between pages of different scales', () => {
      const { history, area } = pasteLevelsProject()
      runPdfCommand(
        history,
        setScaleMutation({ kind: 'page' }, ['s5'], {
          ratio: 48,
          source: { kind: 'preset', presetId: 'custom' },
          format: defaultMeasureFormat('imperial'),
        }),
      )
      const choice = { mode: 'cursor', pageId: 's5', point: { x: 200, y: 200 } } as const
      // A copy of markups is scaled to keep real size; the same marked paper-sized is not.
      const markups = markupClipboard(history.document, [area] as PdfMarkup[])!
      const scaled = pasteSpecialPlan(history.document, markups, choice)
      if (!scaled.ok) throw new Error(scaled.error)
      expect(scaled.plan.placements[0].transform.a).toBeCloseTo(2, 6)
      const text = pasteSpecialPlan(history.document, { ...markups, paperSized: true }, choice)
      if (!text.ok) throw new Error(text.error)
      expect(text.plan.placements[0].transform.a).toBe(1)
      expect(text.plan.notes).toEqual([])
    })
  })
})

it('opens Find once with the text the command search handed over', () => {
  seedFind(' beam ')
  expect(takeFindText([], false)).toBe('beam')
  expect(takeFindText([], false)).toBe('')
})
