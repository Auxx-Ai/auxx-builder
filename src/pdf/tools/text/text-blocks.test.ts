import { describe, expect, it } from 'vitest'
import type { PdfTextRun } from '../../../integrations/pdf'
import {
  listMarkerOf,
  type PdfTextSelection,
  rectColumns,
  resolveTextSelection,
  textBlocksContent,
  textSelectionBlocks,
  textSelectionHull,
  textSizePt,
} from './index'

/** A horizontal run: `text` from `x` on baseline `y`, 1 mm per character, `h` mm high. */
const run = (
  text: string,
  x: number,
  y: number,
  options: { h?: number; endsLine?: boolean; family?: string } = {},
): PdfTextRun => {
  const h = options.h ?? 5
  return {
    text,
    startMm: { x, y },
    endMm: { x: x + text.length, y },
    upMm: { x: 0, y: h },
    boxMm: {
      minX: x,
      minY: y - h * 0.2,
      maxX: x + text.length,
      maxY: y + h * 0.8,
    },
    endsLine: options.endsLine ?? true,
    ...(options.family ? { fontFamily: options.family } : {}),
  }
}

/** Lines `[text, x, baseline, height?]`, each a run that ends its line. */
type Line = [string, number, number, number?]
const lines = (rows: readonly Line[], family?: string) =>
  rows.map(([text, x, y, h]) => run(text, x, y, { h, family }))

/** Every character of the pages, as a range from the first page's start to the last's end. */
function blocksOf(pages: Record<string, readonly PdfTextRun[]>) {
  const order = Object.keys(pages)
  const first = order[0]
  const last = order.at(-1)!
  const runs = pages[last]
  const selection: PdfTextSelection = {
    kind: 'range',
    anchor: { pageId: first, run: 0, char: 0 },
    focus: {
      pageId: last,
      run: runs.length - 1,
      char: runs.at(-1)!.text.length,
    },
  }
  const runsOf = (pageId: string) => pages[pageId] ?? null
  return textSelectionBlocks(resolveTextSelection(selection, runsOf, order), runsOf)
}
const paragraphsOf = (rows: readonly Line[]) =>
  blocksOf({ p: lines(rows) }).paragraphs.map((paragraph) => paragraph.text)

/** A long first line, so the rule on a short last line has a width to compare with. */
const WIDE = 'General notes apply to every sheet of this set of drawings'

describe('paragraph breaks', () => {
  const cases: { name: string; rows: Line[]; expected: string[] }[] = [
    {
      name: 'a wrapped paragraph joins its lines with spaces',
      rows: [
        ['Verify all dimensions', 10, 200],
        ['on site before any', 10, 193],
        ['work starts', 10, 186],
      ],
      expected: ['Verify all dimensions on site before any work starts'],
    },
    {
      name: 'a gap over 1.5 line pitches breaks',
      rows: [
        ['First note line one', 10, 200],
        ['first note line two', 10, 193],
        ['first note line three', 10, 186],
        ['Second note line one', 10, 169],
        ['second note line two', 10, 162],
      ],
      expected: [
        'First note line one first note line two first note line three',
        'Second note line one second note line two',
      ],
    },
    {
      name: 'an indent or an outdent breaks',
      rows: [
        ['Body text here', 10, 200],
        ['Indented quote', 14, 193],
        ['Back at the margin', 10, 186],
      ],
      expected: ['Body text here', 'Indented quote', 'Back at the margin'],
    },
    {
      name: 'a short line ending a sentence breaks',
      rows: [
        [WIDE, 10, 200],
        ['and details.', 10, 193],
        ['Contractor to verify', 10, 186],
      ],
      expected: [`${WIDE} and details.`, 'Contractor to verify'],
    },
    {
      name: 'a long line ending a sentence goes on',
      rows: [
        [WIDE, 10, 200],
        ['General notes apply to every sheet of the set; they', 10, 193],
        ['continue here', 10, 186],
      ],
      expected: [`${WIDE} General notes apply to every sheet of the set; they continue here`],
    },
    {
      name: 'a change in height over 15 % breaks',
      rows: [
        ['TITLE', 10, 200, 7],
        ['Body line one', 10, 192],
        ['body line two', 10, 185],
      ],
      expected: ['TITLE', 'Body line one body line two'],
    },
    {
      name: 'a word broken with a soft hyphen is rejoined',
      rows: [
        ['the assem­', 10, 200],
        ['bly is rated', 10, 193],
      ],
      expected: ['the assembly is rated'],
    },
    {
      name: 'a typed hyphen at a line end stays, with no space',
      rows: [
        ['a fire-', 10, 200],
        ['rated wall', 10, 193],
      ],
      expected: ['a fire-rated wall'],
    },
    {
      name: 'a line above the one before (another column) breaks',
      rows: [
        ['Left column', 10, 200],
        ['Right column', 10, 210],
      ],
      expected: ['Left column', 'Right column'],
    },
  ]
  it('groups lines into paragraphs across layout cases', () => {
    for (const { name, rows, expected } of cases) {
      expect(paragraphsOf(rows), name).toEqual(expected)
    }
  })
})

describe('list markers', () => {
  const cases: {
    text: string
    romanBefore?: boolean
    expected: ReturnType<typeof listMarkerOf>
  }[] = [
    { text: '• Item', expected: { kind: 'bullet', length: 2 } },
    { text: '- Dash item', expected: { kind: 'bullet', length: 2 } },
    { text: '–\tEn dash', expected: { kind: 'bullet', length: 2 } },
    { text: '* Star', expected: { kind: 'bullet', length: 2 } },
    {
      text: '1. One',
      expected: { kind: 'number', number: 1, style: 'digit', length: 3 },
    },
    {
      text: '12) Twelve',
      expected: { kind: 'number', number: 12, style: 'digit', length: 4 },
    },
    {
      text: '(3) Three',
      expected: { kind: 'number', number: 3, style: 'digit', length: 4 },
    },
    {
      text: 'a. Letter',
      expected: { kind: 'number', number: 1, style: 'letter', length: 3 },
    },
    {
      text: 'C) Letter',
      expected: { kind: 'number', number: 3, style: 'letter', length: 3 },
    },
    {
      text: 'i. Roman',
      expected: { kind: 'number', number: 1, style: 'roman', length: 3 },
    },
    {
      text: 'iv. Roman',
      expected: { kind: 'number', number: 4, style: 'roman', length: 4 },
    },
    {
      text: 'v. After roman',
      romanBefore: true,
      expected: { kind: 'number', number: 5, style: 'roman', length: 3 },
    },
    {
      text: 'v. A letter',
      expected: { kind: 'number', number: 22, style: 'letter', length: 3 },
    },
    { text: '-5 mm below', expected: null },
    { text: 'i.e. that', expected: null },
    { text: '1.5 m wide', expected: null },
    { text: 'NOTE: verify', expected: null },
    { text: '•', expected: null },
  ]
  it('reads bullet, numeric, letter and roman list markers and rejects non-markers', () => {
    for (const { text, romanBefore, expected } of cases) {
      expect(listMarkerOf(text, romanBefore), text).toEqual(expected)
    }
  })

  it('makes list items of bulleted lines, the marker dropped, a hanging indent kept', () => {
    const blocks = blocksOf({
      p: lines([
        ['Notes:', 10, 200],
        ['• First item that', 10, 193],
        ['wraps under its text', 12, 186],
        ['• Second item', 10, 179],
      ]),
    })
    expect(blocks.paragraphs.map(({ text, list }) => ({ text, list }))).toEqual([
      { text: 'Notes:', list: undefined },
      {
        text: 'First item that wraps under its text',
        list: { kind: 'bullet', level: 0 },
      },
      { text: 'Second item', list: { kind: 'bullet', level: 0 } },
    ])
  })

  it('keeps a numbered list’s start, and levels from the indent', () => {
    const blocks = blocksOf({
      p: lines([
        ['3. Third', 10, 200],
        ['a. Sub one', 14, 193],
        ['b. Sub two', 14, 186],
        ['i. Deeper', 18, 179],
        ['4. Fourth', 10, 172],
        ['7. Seventh', 10, 165],
      ]),
    })
    expect(blocks.paragraphs.map(({ text, list }) => ({ text, list }))).toEqual([
      { text: 'Third', list: { kind: 'number', level: 0, start: 3 } },
      { text: 'Sub one', list: { kind: 'number', level: 1 } },
      { text: 'Sub two', list: { kind: 'number', level: 1 } },
      { text: 'Deeper', list: { kind: 'number', level: 2 } },
      { text: 'Fourth', list: { kind: 'number', level: 0 } },
      { text: 'Seventh', list: { kind: 'number', level: 0, start: 7 } },
    ])
  })

  it('gives the text box list items without markers in their text', () => {
    const content = textBlocksContent(
      blocksOf({
        p: lines([
          ['1. One', 10, 200],
          ['2. Two', 10, 193],
        ]),
      }),
    )
    expect(content.paragraphs.map((p) => [p.list, p.runs.map((r) => r.text).join('')])).toEqual([
      [{ kind: 'number', level: 0 }, 'One'],
      [{ kind: 'number', level: 0 }, 'Two'],
    ])
  })
})

describe('sizes and family', () => {
  it('converts line height in mm to points', () => {
    for (const [mm, pt] of [
      [5, 14],
      [7, 20],
      [2.5, 7],
      [3.2, 9],
      [0.1, 1],
    ] as const) {
      expect(textSizePt(mm), `${mm}mm`).toBe(pt)
    }
  })

  it('takes the body size from the median line and makes a larger paragraph bold', () => {
    const blocks = blocksOf({
      p: lines([
        ['GENERAL NOTES', 10, 210, 7],
        ['Body one', 10, 200],
        ['Body two', 10, 193],
        ['Body three', 10, 186],
        ['Small print', 10, 170, 5.5],
      ]),
    })
    expect(blocks.bodySizePt).toBe(14)
    expect(
      blocks.paragraphs.map(({ text, sizePt, bold }) => ({
        text,
        sizePt,
        bold,
      })),
    ).toEqual([
      { text: 'GENERAL NOTES', sizePt: 20, bold: true },
      { text: 'Body one Body two Body three', sizePt: 14, bold: false },
      // 10 % larger: not bold.
      { text: 'Small print', sizePt: 15.5, bold: false },
    ])
  })

  it('reads the family from the runs by name (FNT3), Arimo when they say nothing', () => {
    expect(blocksOf({ p: lines([['Serif text', 10, 200]], 'Times New Roman') }).family).toBe(
      'tinos',
    )
    expect(blocksOf({ p: lines([['Mono text', 10, 200]], 'Courier') }).family).toBe('cousine')
    expect(blocksOf({ p: lines([['Plain text', 10, 200]]) }).family).toBe('arimo')
    expect(blocksOf({ p: lines([['Office', 10, 200]], 'Calibri') }).family).toBe('carlito')
    expect(blocksOf({ p: lines([['Generic', 10, 200]], 'serif') }).family).toBe('tinos')
    // The family is the box's font, not the run's.
    const content = textBlocksContent(blocksOf({ p: lines([['Mono', 10, 200]], 'Courier') }))
    expect(content.paragraphs[0].runs[0]).toEqual({ text: 'Mono' })
  })

  it('gives only a heading its size and weight in its run; no run a family', () => {
    const blocks = blocksOf({
      p: lines(
        [
          ['GENERAL NOTES', 10, 210, 7],
          ['Body one', 10, 200],
          ['Body two', 10, 193],
          ['Body three', 10, 186],
        ],
        'Times New Roman',
      ),
    })
    const runs = textBlocksContent(blocks).paragraphs.flatMap((p) => p.runs)
    expect(runs).toEqual([
      { text: 'GENERAL NOTES', sizePt: 20, bold: true },
      { text: 'Body one Body two Body three' },
    ])
  })
})

describe('pages', () => {
  it('joins a sentence going on across a page break', () => {
    const blocks = blocksOf({
      a: lines([['The wall continues on the', 10, 20]]),
      b: lines([['next sheet.', 10, 280]]),
    })
    expect(blocks.paragraphs.map((p) => p.text)).toEqual(['The wall continues on the next sheet.'])
  })

  it('leaves a blank paragraph after a page ending a sentence', () => {
    const blocks = blocksOf({
      a: lines([['End of the first page.', 10, 20]]),
      b: lines([['Start of the second', 10, 280]]),
    })
    expect(blocks.paragraphs.map((p) => p.text)).toEqual([
      'End of the first page.',
      '',
      'Start of the second',
    ])
    expect(textBlocksContent(blocks).paragraphs[1]).toEqual({ runs: [] })
  })

  it('does not join a list item across the break', () => {
    const blocks = blocksOf({
      a: lines([['1. First item and', 10, 20]]),
      b: lines([['2. Second item', 10, 280]]),
    })
    expect(blocks.paragraphs.map((p) => [p.text, p.list?.kind])).toEqual([
      ['First item and', 'number'],
      ['', undefined],
      ['Second item', 'number'],
    ])
    // The blank paragraph restarts the count: the second item keeps its number.
    expect(blocks.paragraphs[2].list?.start).toBe(2)
  })
})

describe('a rectangle', () => {
  // A schedule written column by column.
  const runs = [
    run('MARK', 10, 100, { endsLine: false }),
    run('D1', 10, 92, { endsLine: false }),
    run('D2', 10, 84, { endsLine: false }),
    run('WIDTH', 30, 100, { endsLine: false }),
    run('900', 30, 92, { endsLine: false }),
    run('1 200', 30, 84),
  ]
  const pages = resolveTextSelection(
    {
      kind: 'rect',
      pageId: 'p',
      box: { minX: 5, minY: 80, maxX: 60, maxY: 106 },
    },
    () => runs,
    ['p'],
  )

  it('gives a paragraph per row, the columns joined by tabs, no lists', () => {
    const blocks = textSelectionBlocks(pages, () => runs)
    expect(blocks.paragraphs.map((p) => p.text)).toEqual(['MARK\tWIDTH', 'D1\t900', 'D2\t1 200'])
    expect(blocks.paragraphs.every((p) => !p.list && p.sizePt === 14)).toBe(true)
  })

  it('sets the columns at tab stops from the hull’s left edge (PTR-2)', () => {
    const blocks = textSelectionBlocks(pages, () => runs)
    expect(blocks.paragraphs.map((p) => [p.cells, p.tabStopsMm])).toEqual([
      [['MARK', 'WIDTH'], [20]],
      [['D1', '900'], [20]],
      [['D2', '1 200'], [20]],
    ])
    const content = textBlocksContent(blocks)
    expect(content.paragraphs[1]).toEqual({
      tabStopsMm: [20],
      runs: [{ text: 'D1\t900' }],
    })
  })

  it('leaves a column a row skips empty, so its next cell keeps its column', () => {
    const schedule = [
      run('MARK', 10, 100, { endsLine: false }),
      run('WIDTH', 30, 100, { endsLine: false }),
      run('NOTE', 50, 100),
      run('D1', 10, 92, { endsLine: false }),
      run('see detail', 50, 92),
      run('900', 31, 84),
    ]
    const rect = resolveTextSelection(
      { kind: 'rect', pageId: 'p', box: { minX: 5, minY: 80, maxX: 70, maxY: 106 } },
      () => schedule,
      ['p'],
    )
    const blocks = textSelectionBlocks(rect, () => schedule)
    expect(blocks.paragraphs.map((p) => p.cells)).toEqual([
      ['MARK', 'WIDTH', 'NOTE'],
      ['D1', '', 'see detail'],
      ['', '900'],
    ])
    expect(blocks.paragraphs.map((p) => p.text)).toEqual([
      'MARK\tWIDTH\tNOTE',
      'D1\t\tsee detail',
      '\t900',
    ])
    // A column at its leftmost cell: `900` a millimetre in still starts at `WIDTH`'s stop.
    expect(blocks.paragraphs[0].tabStopsMm).toEqual([20, 40])
  })

  it('has its hull over the rows', () => {
    expect(textSelectionHull(pages)).toEqual({
      pageId: 'p',
      topLeft: { x: 10, y: 104 },
      widthMm: 25,
      heightMm: 21,
      rotationDeg: 0,
    })
  })
})

describe('without the page’s runs', () => {
  it('gives the covered text as one paragraph', () => {
    const runs = lines([
      ['One line', 10, 200],
      ['two line', 10, 193],
    ])
    const pages = resolveTextSelection(
      {
        kind: 'range',
        anchor: { pageId: 'p', run: 0, char: 0 },
        focus: { pageId: 'p', run: 1, char: 8 },
      },
      () => runs,
      ['p'],
    )
    expect(textSelectionBlocks(pages, () => null).paragraphs.map((p) => p.text)).toEqual([
      'One line two line',
    ])
  })
})

describe('a rectangle’s columns', () => {
  const line = (...cells: [string, number][]) => ({
    cells: cells.map(([text, start]) => ({ text, start })),
  })

  it('gathers starts within a text height into one column at the leftmost', () => {
    expect(rectColumns([line(['A', 10], ['1', 30]), line(['B', 10], ['22', 34])], 8, 5)).toEqual({
      rows: [
        ['A', '1'],
        ['B', '22'],
      ],
      stopsMm: [22],
    })
  })

  it('puts a second cell of one column in the next, past the last joins it with a space', () => {
    // Columns at 10 and 30; the row's cells at 30 and 33 both start in the second.
    expect(rectColumns([line(['A', 10], ['B', 30]), line(['C', 30], ['D', 33])], 10, 5)).toEqual({
      rows: [
        ['A', 'B'],
        ['', 'C D'],
      ],
      stopsMm: [20],
    })
  })

  it('drops soft hyphens from the cells', () => {
    expect(rectColumns([line(['as\u00adsembly', 0])], 0, 5).rows).toEqual([['assembly']])
  })
})
