import { describe, expect, it } from 'vitest'
import type { PdfTextRun } from '../../../integrations/pdf'
import {
  caretAt,
  createCanvasTextMeasurer,
  createRunOffsets,
  extendRangeByLines,
  extendRangeByWords,
  isRectSelection,
  lineRangeAt,
  measureFont,
  measureRunOffsets,
  offsetFractions,
  pageCopyText,
  pageTextRange,
  type PdfTextSelection,
  resolveTextSelection,
  runQuad,
  selectAllText,
  selectionBetween,
  selectTextBetween,
  selectTextInBox,
  type TextMeasurer,
  type TextRange,
  textSelectionCharCount,
  textSelectionCopyText,
  wordRangeAt,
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

/** A run reading up the page: `text` from `y` on the vertical baseline `x`, 5 mm high. */
const upRun = (text: string, x: number, y: number): PdfTextRun => ({
  text,
  startMm: { x, y },
  endMm: { x, y: y + text.length },
  upMm: { x: -5, y: 0 },
  boxMm: { minX: x - 4, minY: y, maxX: x + 1, maxY: y + text.length },
  endsLine: true,
})

const textOf = (runs: readonly PdfTextRun[], range: TextRange) =>
  selectionBetween(runs, range.start, range.end).text

/** Widths per character: `i` and `l` 1, `W` 5, everything else 2 (so "Will" is 5 + 1 + 1 + 1). */
const widthOf = (ch: string) => (ch === 'i' || ch === 'l' ? 1 : ch === 'W' ? 5 : 2)
const measurer: TextMeasurer = (text) => {
  const out = [0]
  for (const ch of text) out.push(out[out.length - 1] + widthOf(ch))
  return out
}

describe('character offsets', () => {
  it('scales cumulative widths to fractions of the run', () => {
    expect(offsetFractions([0, 1, 3, 4], 3)).toEqual([0, 0.25, 0.75, 1])
    expect(offsetFractions([10, 12, 14], 2)).toEqual([0, 0.5, 1])
  })

  it('refuses widths that do not fit the text', () => {
    expect(offsetFractions(null, 3)).toBeNull()
    expect(offsetFractions([0, 1, 2], 3)).toBeNull()
    expect(offsetFractions([0, 0, 0], 2)).toBeNull()
    expect(offsetFractions([0, 2, 1, 3], 3)).toBeNull()
    expect(offsetFractions([0, Number.NaN, 2], 2)).toBeNull()
    expect(offsetFractions([0], 0)).toBeNull()
  })

  it('measures a run once and keeps the result', () => {
    let calls = 0
    const offsets = createRunOffsets((text, family) => {
      calls++
      expect(family).toBe('serif')
      return measurer(text, family)
    })
    const r = { ...run('Wil', 0, 0), fontFamily: 'serif' }
    expect(offsets(r)).toEqual([0, 5 / 7, 6 / 7, 1])
    expect(offsets(r)).toBe(offsets(r))
    expect(calls).toBe(1)
    expect(measureRunOffsets(r, () => null)).toBeNull()
  })

  it('keeps the even split without a measurer or when the measure fails', () => {
    const r = run('Will', 10, 100)
    expect(createRunOffsets(null)(r)).toBeNull()
    const failing = createRunOffsets(() => null)
    expect(runQuad(r, 1, 2, failing)).toEqual(runQuad(r, 1, 2))
    expect(runQuad(r, 1, 2)[0]).toEqual({ x: 11, y: 99 })
    expect(runQuad(r, 1, 2)[1]).toEqual({ x: 12, y: 99 })
  })

  it('places quads and carets by measured offsets against the even split', () => {
    // "Will" is 4 mm long; measured, W takes 5 of 8 parts: W ends at 2.5 mm, not at 1 mm.
    const r = run('Will', 10, 100)
    const offsets = createRunOffsets(measurer)
    const [ll, lr, ur, ul] = runQuad(r, 1, 4, offsets)
    expect(ll).toEqual({ x: 12.5, y: 99 })
    expect(lr).toEqual({ x: 14, y: 99 })
    expect(ur).toEqual({ x: 14, y: 104 })
    expect(ul).toEqual({ x: 12.5, y: 104 })
    // A point at 10.8 mm is inside the W: the even split puts the caret after it, measured before.
    expect(caretAt([r], { x: 10.8, y: 101 })).toEqual({ run: 0, char: 1 })
    expect(caretAt([r], { x: 10.8, y: 101 }, undefined, offsets)).toEqual({ run: 0, char: 0 })
    expect(caretAt([r], { x: 11.4, y: 101 }, undefined, offsets)).toEqual({ run: 0, char: 1 })
    expect(caretAt([r], { x: 13.9, y: 101 }, undefined, offsets)).toEqual({ run: 0, char: 4 })
    const selection = selectTextBetween([r], { x: 11.4, y: 101 }, { x: 13.9, y: 101 }, offsets)
    expect(selection.text).toBe('ill')
    expect(selection.quads[0][0].x).toBe(12.5)
  })
})

describe('the canvas measurer', () => {
  it('answers null without a canvas and measures each character once per font', () => {
    expect(createCanvasTextMeasurer(() => null)('abc', 'serif')).toBeNull()
    const measured: string[] = []
    let created = 0
    const measure = createCanvasTextMeasurer(() => {
      created++
      return {
        font: '',
        measureText(text: string) {
          measured.push(`${this.font}|${text}`)
          return { width: widthOf(text) }
        },
      }
    })
    expect(created).toBe(0)
    expect(measure('Will', 'monospace')).toEqual([0, 5, 6, 7, 8])
    expect(measure('ill', 'monospace')).toEqual([0, 1, 2, 3])
    expect(created).toBe(1)
    expect(measured).toEqual(['100px monospace|W', '100px monospace|i', '100px monospace|l'])
    // A character outside the basic plane takes two places of the string.
    expect(measure('a😀', undefined)).toEqual([0, 2, 3, 4])
  })

  it('names the family with a fallback of its class', () => {
    expect(measureFont(undefined)).toBe('100px sans-serif')
    expect(measureFont('serif')).toBe('100px serif')
    expect(measureFont('Times "New" Roman')).toBe('100px "Times New Roman", serif')
    expect(measureFont('Courier')).toBe('100px "Courier", monospace')
  })
})

describe('words', () => {
  const word = (text: string, x: number) => {
    const runs = [run(text, 0, 100, true)]
    return textOf(runs, wordRangeAt(runs, caretAt(runs, { x, y: 101 })!))
  }

  it('takes the word at a caret, from either of its ends', () => {
    expect(word('Hello world', 2.4)).toBe('Hello')
    expect(word('Hello world', 0)).toBe('Hello')
    expect(word('Hello world', 4.9)).toBe('Hello')
    expect(word('Hello world', 5.6)).toBe('world')
    expect(word('Hello world', 11)).toBe('world')
  })

  it('keeps sheet numbers and dimensions whole', () => {
    expect(word('SEE A-201 FOR', 6)).toBe('A-201')
    expect(word('USE 3/4" PLY', 5)).toBe('3/4"')
    expect(word(`WIDTH 2'-6" MIN`, 8)).toBe(`2'-6"`)
    expect(word('ROOM #12.5 (N)', 7)).toBe('#12.5')
  })

  it('gives one mark that is no word character, and nothing between white space', () => {
    const runs = [run('a (b)  c', 0, 100, true)]
    expect(wordRangeAt(runs, { run: 0, char: 2 })).toEqual({
      start: { run: 0, char: 2 },
      end: { run: 0, char: 3 },
    })
    expect(wordRangeAt(runs, { run: 0, char: 6 })).toEqual({
      start: { run: 0, char: 6 },
      end: { run: 0, char: 6 },
    })
  })

  it('joins runs that touch without a space into one word', () => {
    const runs = [run('SEE A-', 0, 100), run('201', 6, 100), run('NOW', 12, 100, true)]
    const range = wordRangeAt(runs, { run: 1, char: 1 })
    expect(range).toEqual({ start: { run: 0, char: 4 }, end: { run: 1, char: 3 } })
    expect(textOf(runs, range)).toBe('A-201')
    expect(wordRangeAt(runs, { run: 0, char: 5 })).toEqual(range)
    // A word gap and a line end both end the word.
    expect(textOf(runs, wordRangeAt(runs, { run: 2, char: 1 }))).toBe('NOW')
    const lines = [run('over', 0, 100, true), run('flow', 0, 90, true)]
    expect(textOf(lines, wordRangeAt(lines, { run: 0, char: 4 }))).toBe('over')
  })

  it('extends by whole words in both directions', () => {
    const runs = [run('one two three four', 0, 100, true)]
    const anchor = wordRangeAt(runs, { run: 0, char: 9 })
    expect(textOf(runs, anchor)).toBe('three')
    const forward = extendRangeByWords(runs, anchor, { run: 0, char: 16 })
    expect(forward).toEqual({ anchor: { run: 0, char: 8 }, focus: { run: 0, char: 18 } })
    const back = extendRangeByWords(runs, anchor, { run: 0, char: 1 })
    expect(back).toEqual({ anchor: { run: 0, char: 13 }, focus: { run: 0, char: 0 } })
    expect(selectionBetween(runs, back.anchor, back.focus).text).toBe('one two three')
    const inside = extendRangeByWords(runs, anchor, { run: 0, char: 10 })
    expect(selectionBetween(runs, inside.anchor, inside.focus).text).toBe('three')
  })
})

describe('lines and the page', () => {
  const runs = [
    run('First ', 0, 100),
    run('line', 6, 100, true),
    run('second', 0, 90),
    run('line', 8, 90, true),
    run('last', 0, 80),
  ]

  it('takes the runs up to the one that ends the line', () => {
    expect(lineRangeAt(runs, { run: 0, char: 2 })).toEqual({
      start: { run: 0, char: 0 },
      end: { run: 1, char: 4 },
    })
    expect(textOf(runs, lineRangeAt(runs, { run: 3, char: 0 }))).toBe('second line')
    expect(textOf(runs, lineRangeAt(runs, { run: 4, char: 4 }))).toBe('last')
    expect(lineRangeAt([], { run: 0, char: 0 })).toEqual({
      start: { run: 0, char: 0 },
      end: { run: 0, char: 0 },
    })
  })

  it('extends by whole lines', () => {
    const anchor = lineRangeAt(runs, { run: 2, char: 1 })
    const up = extendRangeByLines(runs, anchor, { run: 1, char: 1 })
    expect(selectionBetween(runs, up.anchor, up.focus).text).toBe('First line second line')
    const down = extendRangeByLines(runs, anchor, { run: 4, char: 1 })
    expect(selectionBetween(runs, down.anchor, down.focus).text).toBe('second line last')
  })

  it('selects all text of a page', () => {
    expect(selectAllText(runs).text).toBe('First line second line last')
    expect(selectAllText(runs).quads).toHaveLength(5)
    expect(pageTextRange([run('  ', 0, 0), ...runs, run(' ', 0, 0)])).toEqual({
      start: { run: 1, char: 0 },
      end: { run: 5, char: 4 },
    })
    expect(pageTextRange([])).toBeNull()
    expect(selectAllText([]).parts).toEqual([])
  })

  it('keeps the space a run ends with between it and the next run', () => {
    expect(selectionBetween(runs, { run: 0, char: 0 }, { run: 1, char: 4 }).text).toBe('First line')
  })
})

describe('rectangle selection', () => {
  // A schedule written column by column (the reading order of much CAD output).
  const schedule = [
    run('MARK', 10, 100, true),
    run('D1', 10, 90, true),
    run('D2', 10, 80, true),
    run('WIDTH', 40, 100, true),
    run(`3'-0"`, 40, 90.4, true),
    run(`2'-8"`, 40, 80, true),
  ]

  it('sorts the parts into rows whatever the reading order', () => {
    const selection = selectTextInBox(schedule, { minX: 0, minY: 75, maxX: 60, maxY: 106 })
    expect(isRectSelection(selection)).toBe(true)
    expect(selection.rows.map((row) => row.parts.map((part) => part.text))).toEqual([
      ['MARK', 'WIDTH'],
      ['D1', `3'-0"`],
      ['D2', `2'-8"`],
    ])
    expect(selection.rows[1].joins).toEqual(['', '\t'])
    expect(selection.parts.map((part) => part.run)).toEqual([0, 3, 1, 4, 2, 5])
    expect(selection.quads).toHaveLength(6)
    expect(selection.text).toBe(`MARK WIDTH D1 3'-0" D2 2'-8"`)
    expect(pageCopyText(selection, schedule)).toBe(`MARK\tWIDTH\nD1\t3'-0"\nD2\t2'-8"`)
  })

  it('takes the characters whose centers lie inside, a box drawn either way', () => {
    // Centers of "WIDTH" are at x 40.5 to 44.5, y 101.5: a box from 41 to 43.4 holds those of I and D.
    const selection = selectTextInBox(schedule, { minX: 43.4, minY: 104, maxX: 41, maxY: 99 })
    expect(selection.parts).toHaveLength(1)
    expect(selection.parts[0]).toMatchObject({ run: 3, from: 1, to: 3, text: 'ID' })
    expect(selection.quads[0][0]).toEqual({ x: 41, y: 99 })
    expect(selectTextInBox(schedule, { minX: 0, minY: 0, maxX: 5, maxY: 5 })).toEqual({
      parts: [],
      quads: [],
      text: '',
      rows: [],
    })
    // The band's middle decides: a box over the descenders only takes nothing.
    expect(selectTextInBox(schedule, { minX: 0, minY: 98.8, maxX: 60, maxY: 100 }).parts).toEqual(
      [],
    )
  })

  it('joins small gaps with a space and touching parts with nothing', () => {
    const row = [run('201', 16.2, 50), run('NO', 0, 50), run('A-', 14.2, 50), run('X ', 3, 50)]
    const selection = selectTextInBox(row, { minX: -1, minY: 45, maxX: 30, maxY: 56 })
    expect(selection.rows).toHaveLength(1)
    expect(selection.rows[0].parts.map((part) => part.text)).toEqual(['NO', 'X', 'A-', '201'])
    // 1 mm (under a quarter height, no space), then over one height, then touching.
    expect(selection.rows[0].joins).toEqual(['', '', '\t', ''])
    expect(pageCopyText(selection, row)).toBe('NOX\tA-201')
    const spaced = [run('NO', 0, 50), run('X', 4, 50), run('Y ', 10, 50), run('Z', 12.5, 50)]
    const gaps = selectTextInBox(spaced, { minX: -1, minY: 45, maxX: 30, maxY: 56 })
    // 2 mm is a word gap; 5 mm is exactly one height, still a space; a trimmed space is a space.
    expect(gaps.rows[0].joins).toEqual(['', ' ', ' ', ' '])
    expect(gaps.text).toBe('NO X Y Z')
  })

  it('reads rows of rotated text across its own direction', () => {
    // Text reading up the page: its rows run from left to right (up is toward -x).
    const rotated = [upRun('B2', 30, 40), upRun('A1', 20, 10), upRun('B1', 30, 10)]
    rotated.push(upRun('A2', 20, 40))
    const selection = selectTextInBox(rotated, { minX: 10, minY: 0, maxX: 40, maxY: 60 })
    expect(selection.rows.map((row) => row.parts.map((part) => part.text))).toEqual([
      ['A1', 'A2'],
      ['B1', 'B2'],
    ])
    expect(pageCopyText(selection, rotated)).toBe('A1\tA2\nB1\tB2')
  })

  it('follows the dominant direction when a stray run crosses it', () => {
    const mixed = [...schedule, upRun('N', 55, 85)]
    const selection = selectTextInBox(mixed, { minX: 0, minY: 75, maxX: 60, maxY: 106 })
    const rows = selection.rows.map((row) => row.parts.map((part) => part.text))
    expect(rows.filter((row) => !row.includes('N'))).toEqual([
      ['MARK', 'WIDTH'],
      ['D1', `3'-0"`],
      ['D2', `2'-8"`],
    ])
    expect(rows.flat()).toContain('N')
  })

  it('uses measured offsets for the centers', () => {
    const r = [run('Will', 10, 100)]
    const box = { minX: 11.3, minY: 95, maxX: 14, maxY: 105 }
    expect(selectTextInBox(r, box).text).toBe('ill')
    // Measured, the W's center is at 11.25 mm (evenly split at 10.5 mm).
    expect(selectTextInBox(r, box, createRunOffsets(measurer)).text).toBe('ill')
    const wide = { minX: 10.9, minY: 95, maxX: 14, maxY: 105 }
    expect(selectTextInBox(r, wide).text).toBe('ill')
    expect(selectTextInBox(r, wide, createRunOffsets(measurer)).text).toBe('Will')
  })
})

describe('resolving the selection of a pane', () => {
  const pages: Record<string, readonly PdfTextRun[] | null> = {
    p1: [run('one two', 0, 100, true), run('three', 0, 90, true)],
    p2: [run('middle page', 0, 100, true)],
    p3: [run('four five', 0, 100, true), run('six', 0, 90, true)],
    loading: null,
    blank: [],
  }
  const runsOf = (pageId: string) => pages[pageId] ?? null
  const order = ['p1', 'blank', 'p2', 'loading', 'p3']
  const range = (a: [string, number, number], f: [string, number, number]): PdfTextSelection => ({
    kind: 'range',
    anchor: { pageId: a[0], run: a[1], char: a[2] },
    focus: { pageId: f[0], run: f[1], char: f[2] },
  })

  it('resolves a range on one page, either direction', () => {
    const forward = resolveTextSelection(range(['p1', 0, 4], ['p1', 1, 3]), runsOf, order)
    expect(forward).toHaveLength(1)
    expect(forward[0].pageId).toBe('p1')
    expect(forward[0].selection.text).toBe('two thr')
    expect(resolveTextSelection(range(['p1', 1, 3], ['p1', 0, 4]), runsOf, order)).toEqual(forward)
  })

  it('selects the pages between whole and skips loading and empty pages', () => {
    const resolved = resolveTextSelection(range(['p3', 0, 4], ['p1', 0, 4]), runsOf, order)
    expect(resolved.map((page) => [page.pageId, page.selection.text])).toEqual([
      ['p1', 'two three'],
      ['p2', 'middle page'],
      ['p3', 'four'],
    ])
    expect(textSelectionCharCount(resolved)).toBe(9 + 11 + 4)
    expect(textSelectionCopyText(resolved, runsOf)).toBe('two\nthree\n\nmiddle page\n\nfour')
  })

  it('contributes nothing for a page that is loading or not in the page order', () => {
    expect(
      resolveTextSelection(range(['loading', 0, 0], ['loading', 0, 5]), runsOf, order),
    ).toEqual([])
    expect(resolveTextSelection(range(['p1', 0, 0], ['gone', 0, 5]), runsOf, order)).toEqual([])
    const partly = resolveTextSelection(range(['p2', 0, 7], ['loading', 0, 3]), runsOf, order)
    expect(partly.map((page) => [page.pageId, page.selection.text])).toEqual([['p2', 'page']])
  })

  it('resolves a rectangle with its rows and uses the offsets given', () => {
    const rect: PdfTextSelection = {
      kind: 'rect',
      pageId: 'p3',
      box: { minX: -1, minY: 85, maxX: 4.2, maxY: 105 },
    }
    const [page] = resolveTextSelection(rect, runsOf, order)
    expect(isRectSelection(page.selection)).toBe(true)
    expect(page.selection.text).toBe('four six')
    expect(textSelectionCopyText([page], runsOf)).toBe('four\nsix')
    expect(resolveTextSelection({ ...rect, pageId: 'loading' }, runsOf, order)).toEqual([])
    const will: PdfTextRun = run('Will', 10, 100)
    const measured = resolveTextSelection(
      {
        kind: 'range',
        anchor: { pageId: 'w', run: 0, char: 1 },
        focus: { pageId: 'w', run: 0, char: 4 },
      },
      () => [will],
      ['w'],
      createRunOffsets(measurer),
    )
    expect(measured[0].selection.quads[0][0].x).toBe(12.5)
  })

  it('counts characters', () => {
    expect(textSelectionCharCount([])).toBe(0)
    const emoji = [run('a😀b', 0, 0)]
    expect(textSelectionCharCount([{ pageId: 'p', selection: selectAllText(emoji) }])).toBe(3)
  })
})

describe('copy text', () => {
  const copy = (runs: PdfTextRun[]) => pageCopyText(selectAllText(runs), runs)

  it('keeps line ends and the spaces between runs', () => {
    const runs = [
      run('Door ', 0, 100),
      run('D-', 5, 100),
      run('101', 7, 100),
      run('swings', 12, 100, true),
      run('out', 0, 90, true),
    ]
    expect(copy(runs)).toBe('Door D-101 swings\nout')
    expect(selectAllText(runs).text).toBe('Door D-101 swings out')
  })

  it('rejoins a word broken at a line end only at a soft hyphen', () => {
    expect(copy([run('over­', 0, 100, true), run('flow', 0, 90, true)])).toBe('overflow')
    expect(copy([run('well-', 0, 100, true), run('known', 0, 90, true)])).toBe('well-\nknown')
    // A soft hyphen inside a line is left as the page has it.
    expect(copy([run('co­op', 0, 100), run('now', 8, 100)])).toBe('co­op now')
  })

  it('finds a line end on a run the selection skips', () => {
    const runs = [run('one', 0, 100), run('  ', 3, 100, true), run('two', 0, 90, true)]
    expect(copy(runs)).toBe('one\ntwo')
  })

  it('copies only the selected part of each line', () => {
    const runs = [run('Hello world', 0, 100, true), run('second line', 0, 90, true)]
    const selection = selectionBetween(runs, { run: 0, char: 6 }, { run: 1, char: 6 })
    expect(pageCopyText(selection, runs)).toBe('world\nsecond')
    expect(pageCopyText(selection, null)).toBe('world second')
  })

  it('joins pages with a blank line and leaves empty ones out', () => {
    const a = [run('page one', 0, 100, true)]
    const b = [run('page two', 0, 100, true)]
    const pages = [
      { pageId: 'a', selection: selectAllText(a) },
      { pageId: 'none', selection: selectAllText([]) },
      { pageId: 'b', selection: selectAllText(b) },
    ]
    const runsOf = (id: string) => (id === 'a' ? a : id === 'b' ? b : [])
    expect(textSelectionCopyText(pages, runsOf)).toBe('page one\n\npage two')
    expect(textSelectionCopyText([], runsOf)).toBe('')
  })
})

describe('the caret takes the line first (PTS-2)', () => {
  // A short line over a longer one: bands 199 to 204 and 189 to 194 mm.
  const lines = [run('Short', 10, 200, true), run('A much longer line', 10, 190, true)]

  it('stays on a short line in the margin beside it', () => {
    // Right of "Short", at its height: the longer line below is nearer, the short line is the line.
    expect(caretAt(lines, { x: 25, y: 201 })).toEqual({ run: 0, char: 5 })
    expect(caretAt(lines, { x: 500, y: 203.9 })).toEqual({ run: 0, char: 5 })
    // On the longer line's own height it is that line.
    expect(caretAt(lines, { x: 25, y: 191 })).toEqual({ run: 1, char: 15 })
    expect(selectTextBetween(lines, { x: 12, y: 201 }, { x: 25, y: 201 }).text).toBe('ort')
  })

  it('takes the line nearest in height between two lines', () => {
    expect(caretAt(lines, { x: 25, y: 197.5 })).toEqual({ run: 0, char: 5 })
    expect(caretAt(lines, { x: 25, y: 195 })).toEqual({ run: 1, char: 15 })
  })

  it('stays on an indented line in the left margin', () => {
    const indented = [run('Indented', 20, 200, true), run('Flush line here', 10, 190, true)]
    expect(caretAt(indented, { x: 8, y: 201 })).toEqual({ run: 0, char: 0 })
    expect(caretAt(indented, { x: 8, y: 191 })).toEqual({ run: 1, char: 0 })
  })

  it('takes a line of several runs by its nearest run', () => {
    const words = [
      run('one', 10, 200),
      run('two', 14, 200, true),
      run('a longer line', 10, 190, true),
    ]
    expect(caretAt(words, { x: 30, y: 201 })).toEqual({ run: 1, char: 3 })
    expect(caretAt(words, { x: 2, y: 201 })).toEqual({ run: 0, char: 0 })
  })

  it('stays on a short line of rotated text beyond its end and before its start', () => {
    // Reading up the page, lines following to the right: bands x 46 to 51 and 56 to 61 mm.
    const turned = [upRun('Short', 50, 10), upRun('A much longer line', 60, 10)]
    expect(caretAt(turned, { x: 49, y: 22 })).toEqual({ run: 0, char: 5 })
    expect(caretAt(turned, { x: 49, y: 2 })).toEqual({ run: 0, char: 0 })
    expect(caretAt(turned, { x: 58, y: 22 })).toEqual({ run: 1, char: 12 })
    expect(selectTextBetween(turned, { x: 49, y: 12 }, { x: 49, y: 26 }).text).toBe('ort')
  })

  it('does not jump to another column whose line is at the point’s height', () => {
    const columns = [
      ...[200, 190, 180, 170].map((y) => run('left column', 10, y, true)),
      ...[195, 185, 175, 165].map((y) => run('right column', 60, y, true)),
    ]
    // Between the left column's second and third lines, at the height of a right column line.
    expect(caretAt(columns, { x: 14, y: 186 })).toEqual({ run: 2, char: 4 })
    // Beside the right column the line there is the point's line.
    expect(caretAt(columns, { x: 58, y: 186 })).toEqual({ run: 5, char: 0 })
  })

  it('does not jump to a label elsewhere on a drawing at the point’s height', () => {
    const labels = [run('LABEL', 10, 100, true), run('TITLE BLOCK', 150, 97.5, true)]
    expect(caretAt(labels, { x: 12, y: 98.5 })).toEqual({ run: 0, char: 2 })
    // Nor to text of another direction that happens to hold the point.
    const crossed = [
      run('Short', 10, 200, true),
      run('A longer line', 10, 190, true),
      upRun('side', 30, 150),
    ]
    expect(caretAt(crossed, { x: 29, y: 196 })).toEqual({ run: 1, char: 13 })
    expect(caretAt(crossed, { x: 29, y: 201 })).toEqual({ run: 0, char: 5 })
  })

  it('keeps to the runs within reach', () => {
    // The short line holds the point's height but is out of reach; the line below is within it.
    expect(caretAt(lines, { x: 25, y: 195 }, 2)).toEqual({ run: 1, char: 15 })
    expect(caretAt(lines, { x: 16.5, y: 198 }, 2)).toEqual({ run: 0, char: 5 })
    expect(caretAt(lines, { x: 25, y: 201 }, 2)).toBeNull()
  })
})
