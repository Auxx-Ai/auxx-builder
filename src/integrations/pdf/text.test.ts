import { describe, expect, it } from 'vitest'
import { MM_PER_POINT } from '../../units/paper'
import {
  type PdfPageText,
  type PdfTextItemLike,
  pageRegexText,
  pageSearchText,
  pdfTextFontClass,
  searchRegex,
  searchText,
  textRunsFromItems,
} from './text'

const frame = { view: [0, 0, 612, 792], userUnit: 1 }
const item = (
  str: string,
  x: number,
  y: number,
  width: number,
  size = 10,
  hasEOL = false,
): PdfTextItemLike => ({
  str,
  transform: [size, 0, 0, size, x, y],
  width,
  hasEOL,
})

describe('text runs', () => {
  it('places runs in page millimetres with a box around the glyphs', () => {
    const [run] = textRunsFromItems([item('Hello', 72, 100, 50)], frame)
    expect(run.startMm.x).toBeCloseTo(72 * MM_PER_POINT)
    expect(run.endMm.x).toBeCloseTo(122 * MM_PER_POINT)
    expect(run.boxMm.minY).toBeCloseTo((100 - 2) * MM_PER_POINT)
    expect(run.boxMm.maxY).toBeCloseTo((100 + 8) * MM_PER_POINT)
  })

  it('gives every run its angle, and a turned run a box along its turn (IL-87)', () => {
    const upright = textRunsFromItems([item('B12', 72, 100, 18)], frame)[0]
    expect(upright.angleDeg).toBe(0)
    // Turned a quarter, its width reported far wider than its letters: the box is tall.
    const turned = textRunsFromItems(
      [{ str: 'B12', transform: [0, 10, -10, 0, 200, 100], width: 300, hasEOL: false }],
      frame,
    )[0]
    expect(turned.angleDeg).toBe(90)
    const box = turned.boxMm
    expect(box.maxY - box.minY).toBeGreaterThan(box.maxX - box.minX)
    // No width at all: the box still has the letters' length.
    const none = textRunsFromItems([item('B12', 72, 100, 0)], frame)[0]
    expect(none.boxMm.maxX - none.boxMm.minX).toBeGreaterThan(5)
  })

  it('makes control characters hyphens where one fits, else spaces, one for one', () => {
    for (const [raw, plain] of [
      ['1/8" = 1\'\x180"', '1/8" = 1\'-0"'],
      ['PLAN \x18 LEVEL 1', 'PLAN - LEVEL 1'],
      ['DOOR\x081', 'DOOR-1'],
      ['\x11NOTE \x15B\x11', ' NOTE  B '],
      ['A\tB', 'A\tB'],
    ]) {
      const [run] = textRunsFromItems([item(raw, 72, 100, 50)], frame)
      expect(run.text, JSON.stringify(raw)).toBe(plain)
    }
    // A run of control characters only is white space.
    expect(textRunsFromItems([item('\x18', 72, 100, 5)], frame)).toEqual([])
  })

  it('follows rotated text and skips marked content', () => {
    const runs = textRunsFromItems(
      [
        { type: 'beginMarkedContent' } as PdfTextItemLike,
        { str: 'Up', transform: [0, 10, -10, 0, 200, 100], width: 20 },
      ],
      frame,
    )
    expect(runs).toHaveLength(1)
    expect(runs[0].endMm.x).toBeCloseTo(200 * MM_PER_POINT)
    expect(runs[0].endMm.y).toBeCloseTo(120 * MM_PER_POINT)
    expect(runs[0].boxMm.minX).toBeCloseTo((200 - 8) * MM_PER_POINT)
  })

  it('marks line ends from empty items', () => {
    const runs = textRunsFromItems(
      [item('A', 0, 0, 10), item('', 10, 0, 0, 10, true), item('B', 0, -20, 10)],
      frame,
    )
    expect(runs.map((r) => r.endsLine)).toEqual([true, false])
  })
})

describe('run fonts', () => {
  it("carries each run's font family from the text styles", () => {
    const styles = {
      f1: { fontFamily: 'monospace' },
      f2: { fontFamily: ' Times New Roman ' },
      f3: { fontFamily: '' },
    }
    const runs = textRunsFromItems(
      [
        { ...item('A', 0, 700, 10), fontName: 'f1' },
        { ...item('B', 20, 700, 10), fontName: 'f2' },
        { ...item('C', 40, 700, 10), fontName: 'f3' },
        { ...item('D', 60, 700, 10), fontName: 'missing' },
        item('E', 80, 700, 10),
      ],
      frame,
      styles,
    )
    expect(runs.map((r) => r.fontFamily)).toEqual([
      'monospace',
      'Times New Roman',
      undefined,
      undefined,
      undefined,
    ])
    expect('fontFamily' in runs[4]).toBe(false)
  })

  it('leaves runs without a font when no styles are given', () => {
    const [run] = textRunsFromItems([{ ...item('A', 0, 700, 10), fontName: 'f1' }], frame)
    expect(run.fontFamily).toBeUndefined()
  })

  it('classes family names, sans before serif', () => {
    expect(pdfTextFontClass('sans-serif')).toBe('sans')
    expect(pdfTextFontClass('serif')).toBe('serif')
    expect(pdfTextFontClass('Courier New')).toBe('mono')
    expect(pdfTextFontClass('Helvetica')).toBe('sans')
    expect(pdfTextFontClass('g_d0_f3')).toBe('sans')
    expect(pdfTextFontClass(undefined)).toBe('sans')
  })
})

describe('search', () => {
  const page = (pageIndex: number, items: PdfTextItemLike[]): PdfPageText => ({
    pageIndex,
    runs: textRunsFromItems(items, frame),
  })

  it('joins kerned pieces without a space and words with one', () => {
    const p = page(0, [
      item('Hel', 0, 700, 15),
      item('lo', 15, 700, 10),
      item('World', 40, 700, 25),
    ])
    expect(pageSearchText(p)).toBe('Hello World')
    const lines = page(1, [item('Line one', 0, 700, 40, 10, true), item('two', 0, 680, 15)])
    expect(pageSearchText(lines)).toBe('Line one two')
  })

  it('finds hits across runs, ignoring case and white space, in page order', () => {
    const pages = [
      page(2, [item('door D-101', 0, 700, 50)]),
      page(0, [item('Hel', 0, 700, 15), item('lo', 15, 700, 10), item('world', 40, 700, 25)]),
    ]
    const hits = searchText(pages, '  HELLO   world ')
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ pageIndex: 0, start: 0, end: 11 })
    expect(hits[0].boxesMm).toHaveLength(3)
    expect(searchText(pages, 'd').map((h) => h.pageIndex)).toEqual([0, 2, 2])
    expect(searchText(pages, '')).toEqual([])
    expect(searchText(pages, 'absent')).toEqual([])
  })

  it('cuts a hit box to its characters', () => {
    const hits = searchText([page(0, [item('ABCD', 0, 700, 40)])], 'bc')
    expect(hits[0].boxesMm[0].minX).toBeCloseTo(10 * MM_PER_POINT)
    expect(hits[0].boxesMm[0].maxX).toBeCloseTo(30 * MM_PER_POINT)
    expect(hits[0].context).toBe('ABCD')
  })

  it('stops at the limit and gives context', () => {
    const long = page(0, [item('x '.repeat(100), 0, 700, 400)])
    expect(searchText([long], 'x', { limit: 5 })).toHaveLength(5)
    const hit = searchText(
      [page(0, [item(`${'a'.repeat(50)}needle${'b'.repeat(50)}`, 0, 700, 400)])],
      'needle',
      {
        contextChars: 3,
      },
    )[0]
    expect(hit.context).toBe('…aaaneedlebbb…')
  })

  it('matches case and whole words on request, the limit counting those kept', () => {
    const p = page(0, [item('Door door DOORS C1 C17 C1', 0, 700, 200)])
    expect(searchText([p], 'door')).toHaveLength(3)
    expect(searchText([p], 'Door', { matchCase: true }).map((h) => h.start)).toEqual([0])
    expect(searchText([p], 'door', { wholeWord: true }).map((h) => h.start)).toEqual([0, 5])
    expect(searchText([p], 'DOOR', { matchCase: true, wholeWord: true })).toEqual([])
    expect(searchText([p], 'c1', { wholeWord: true }).map((h) => h.start)).toEqual([16, 23])
    expect(searchText([p], 'c1', { wholeWord: true, limit: 1 }).map((h) => h.start)).toEqual([16])
  })

  it('matches a regular expression per run: ^ and $ at each run, offsets as the search text (RY19)', () => {
    const p = page(0, [
      item('Hel', 0, 700, 15),
      item('lo', 15, 700, 10),
      item('C1', 40, 700, 10),
      item('C17 ', 0, 680, 20),
      item('C1', 30, 680, 10, 10, true),
      item('NOTE C1', 0, 660, 40),
    ])
    const plain = pageSearchText(p)
    expect(plain).toBe('Hello C1 C17 C1 NOTE C1')
    // Of the same length, a line break where a run starts a new piece of text; none inside Hello.
    expect(pageRegexText(p)).toBe('Hello\nC1\nC17\nC1\nNOTE C1')
    const marks = searchRegex([p], /^C\d+$/i)
    expect(marks.map((hit) => plain.slice(hit.start, hit.end))).toEqual(['C1', 'C17', 'C1'])
    expect(marks.map((hit) => hit.start)).toEqual([6, 9, 13])
    expect(marks[0].boxesMm).toHaveLength(1)
    expect(marks[0].context).toBe('Hello C1 C17 C1 NOTE C1')
    // Without anchors a match still spans runs (white space matches the break).
    expect(searchRegex([p], /hello\s+c1/i).map((hit) => [hit.start, hit.end])).toEqual([[0, 8]])
    expect(searchRegex([p], /lo/i)[0].boxesMm).toHaveLength(1)
    expect(searchRegex([p], /c\d/i, { limit: 2 })).toHaveLength(2)
    expect(searchRegex([p], /\s+/)).toEqual([])
  })
})
