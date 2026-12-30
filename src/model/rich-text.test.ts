import { describe, expect, it } from 'vitest'
import {
  hasRichTextContent,
  listMarkers,
  normalizeRichText,
  normalizeTabStops,
  plainText,
  type RichText,
  type RichTextDefaults,
  richTextErrors,
  richTextFromPlain,
  richTextWithTabStops,
} from './rich-text'

const DEFAULTS: RichTextDefaults<'inter' | 'serif'> = {
  family: 'inter',
  sizePt: 10,
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  color: '#ff0000',
  align: 'left',
  lineSpacing: 1.25,
}
const FAMILIES = ['inter', 'serif']

describe('plain text', () => {
  it('joins paragraphs with line breaks and keeps blank lines and tabs', () => {
    const content = richTextFromPlain('One\n\nTwo\tthree')
    expect(content).toEqual({
      paragraphs: [{ runs: [{ text: 'One' }] }, { runs: [] }, { runs: [{ text: 'Two\tthree' }] }],
    })
    expect(plainText(content)).toBe('One\n\nTwo\tthree')
  })

  it('leads list items with their marker by level and numbers them', () => {
    const p = (text: string, list?: RichText['paragraphs'][number]['list']) => ({
      runs: [{ text }],
      ...(list ? { list } : {}),
    })
    const content: RichText = {
      paragraphs: [
        p('a', { kind: 'number', level: 0 }),
        p('b', { kind: 'number', level: 0 }),
        p('b1', { kind: 'number', level: 1 }),
        p('b2', { kind: 'number', level: 1 }),
        p('b2x', { kind: 'bullet', level: 2 }),
        p('c', { kind: 'number', level: 0 }),
        p('c1', { kind: 'number', level: 1 }),
        p('c1i', { kind: 'number', level: 2 }),
        p('c1ii', { kind: 'number', level: 2 }),
        p('plain'),
        p('again', { kind: 'number', level: 0 }),
        p('from 7', { kind: 'number', level: 0, start: 7 }),
        p('eight', { kind: 'number', level: 0 }),
        p('dot', { kind: 'bullet', level: 1 }),
        p('square', { kind: 'bullet', level: 2 }),
      ],
    }
    expect(listMarkers(content)).toEqual([
      '1.',
      '2.',
      'a.',
      'b.',
      '▪',
      '3.',
      'a.',
      'i.',
      'ii.',
      null,
      '1.',
      '7.',
      '8.',
      '◦',
      '▪',
    ])
    expect(plainText(content).split('\n').slice(0, 5)).toEqual([
      '1. a',
      '2. b',
      '\ta. b1',
      '\tb. b2',
      '\t\t▪ b2x',
    ])
  })

  it('counts text, not markers or whitespace, as content', () => {
    expect(hasRichTextContent(richTextFromPlain(' \n\t'))).toBe(false)
    expect(
      hasRichTextContent({ paragraphs: [{ list: { kind: 'bullet', level: 0 }, runs: [] }] }),
    ).toBe(false)
    expect(hasRichTextContent(richTextFromPlain('\nx'))).toBe(true)
  })
})

describe('normalization', () => {
  it('merges equal neighbours, drops empty runs and default values, clamps and lowercases', () => {
    const content: RichText<'inter' | 'serif'> = {
      paragraphs: [
        {
          align: 'left',
          lineSpacing: 1.25,
          spaceBeforePt: 0,
          spaceAfterPt: 6,
          list: { kind: 'bullet', level: 0, start: 3 },
          runs: [
            { text: 'Hel', bold: false, family: 'inter', color: '#FF0000' },
            { text: '' },
            { text: 'lo ', sizePt: 10 },
            { text: 'big', sizePt: 999, color: '#00FF00', highlight: '#FFFF00' },
            { text: '!', sizePt: 400, color: '#00ff00', highlight: '#ffff00' },
            { text: 'x', sizePt: 0.2, family: 'serif', script: 'super' },
          ],
        },
        { runs: [{ text: '' }] },
      ],
    }
    expect(normalizeRichText(content, DEFAULTS)).toEqual({
      paragraphs: [
        {
          list: { kind: 'bullet', level: 0 },
          spaceAfterPt: 6,
          runs: [
            { text: 'Hello ' },
            { text: 'big!', sizePt: 400, color: '#00ff00', highlight: '#ffff00' },
            { text: 'x', family: 'serif', sizePt: 1, script: 'super' },
          ],
        },
        { runs: [] },
      ],
    })
  })

  it('keeps overrides that differ, numbered starts and is idempotent', () => {
    const content: RichText<'inter' | 'serif'> = {
      paragraphs: [
        {
          align: 'justify',
          lineSpacing: 2,
          list: { kind: 'number', level: 1, start: 4 },
          runs: [{ text: 'a', bold: true, underline: true, strike: true, italic: true }],
        },
      ],
    }
    const once = normalizeRichText(content, DEFAULTS)
    expect(once).toEqual(content)
    expect(normalizeRichText(once, DEFAULTS)).toEqual(once)
    expect(normalizeRichText({ paragraphs: [] }, DEFAULTS)).toEqual({ paragraphs: [{ runs: [] }] })
    // Bold as the default removes run-level bold.
    expect(normalizeRichText(content, { ...DEFAULTS, bold: true }).paragraphs[0].runs[0]).toEqual({
      text: 'a',
      italic: true,
      underline: true,
      strike: true,
    })
  })
})

describe('tab stops', () => {
  it('keeps finite stops above 0, rounded to 0.01 mm, ascending and each once', () => {
    expect(normalizeTabStops([40, 12.3456, 0, -5, Number.NaN, 40.001, Infinity, 0.004])).toEqual([
      12.35, 40,
    ])
    expect(normalizeTabStops([])).toEqual([])
    const content: RichText<'inter' | 'serif'> = {
      paragraphs: [
        { tabStopsMm: [30, 10, 30], runs: [{ text: 'a\tb' }] },
        { tabStopsMm: [0, -1], runs: [] },
      ],
    }
    const normal = normalizeRichText(content, DEFAULTS)
    expect(normal.paragraphs).toEqual([
      { tabStopsMm: [10, 30], runs: [{ text: 'a\tb' }] },
      { runs: [] },
    ])
    expect(normalizeRichText(normal, DEFAULTS)).toEqual(normal)
    expect(richTextErrors(normal, FAMILIES, 'A text box')).toEqual([])
    // A new array: the saved one is not shared.
    expect(normal.paragraphs[0].tabStopsMm).not.toBe(content.paragraphs[0].tabStopsMm)
  })

  it('builds rows of columns as paragraphs at the stops', () => {
    const content = richTextWithTabStops<'inter' | 'serif'>(
      [['Door', 'Width', 'Height'], ['D1', '', '2100'], ['D2\tleft', 'line\nbreak', '', ''], []],
      [45, 22.5, 22.5],
      { bold: true },
    )
    expect(content.paragraphs).toEqual([
      { tabStopsMm: [22.5, 45], runs: [{ bold: true, text: 'Door\tWidth\tHeight' }] },
      { tabStopsMm: [22.5, 45], runs: [{ bold: true, text: 'D1\t\t2100' }] },
      { tabStopsMm: [22.5, 45], runs: [{ bold: true, text: 'D2 left\tline break' }] },
      { tabStopsMm: [22.5, 45], runs: [] },
    ])
    expect(richTextErrors(content, FAMILIES, 'A text box')).toEqual([])
    expect(plainText(content).split('\n')[1]).toBe('D1\t\t2100')
    expect(richTextWithTabStops([['a', 'b']], [])).toEqual({
      paragraphs: [{ runs: [{ text: 'a\tb' }] }],
    })
    expect(richTextWithTabStops([], [10])).toEqual({ paragraphs: [{ runs: [] }] })
  })
})

describe('validation', () => {
  it('accepts valid content and lists every error of invalid content', () => {
    expect(
      richTextErrors(
        {
          paragraphs: [
            { runs: [] },
            {
              align: 'justify',
              list: { kind: 'number', level: 2, start: 0 },
              lineSpacing: 1.5,
              spaceBeforePt: 3,
              tabStopsMm: [0.5, 20, 41.25],
              runs: [{ text: 'x', family: 'serif', sizePt: 1, highlight: '#000000' }],
            },
          ],
        },
        FAMILIES,
        'A text box',
      ),
    ).toEqual([])
    const invalid: [string, unknown][] = [
      ['not an object', 'text'],
      ['no paragraphs', { paragraphs: [] }],
      ['extra field', { paragraphs: [{ runs: [] }], text: 'x' }],
      ['paragraph field', { paragraphs: [{ runs: [], indent: 1 }] }],
      ['alignment', { paragraphs: [{ runs: [], align: 'top' }] }],
      ['list kind', { paragraphs: [{ runs: [], list: { kind: 'dash', level: 0 } }] }],
      ['list level', { paragraphs: [{ runs: [], list: { kind: 'bullet', level: 3 } }] }],
      [
        'bullet start',
        { paragraphs: [{ runs: [], list: { kind: 'bullet', level: 0, start: 2 } }] },
      ],
      ['start', { paragraphs: [{ runs: [], list: { kind: 'number', level: 0, start: 1.5 } }] }],
      ['line spacing', { paragraphs: [{ runs: [], lineSpacing: 0 }] }],
      ['space', { paragraphs: [{ runs: [], spaceAfterPt: -1 }] }],
      ['no tab stops', { paragraphs: [{ runs: [], tabStopsMm: [] }] }],
      ['tab stops', { paragraphs: [{ runs: [], tabStopsMm: 20 }] }],
      ['tab stop at 0', { paragraphs: [{ runs: [], tabStopsMm: [0, 20] }] }],
      ['tab stop order', { paragraphs: [{ runs: [], tabStopsMm: [20, 10] }] }],
      ['tab stop twice', { paragraphs: [{ runs: [], tabStopsMm: [20, 20] }] }],
      ['tab stop number', { paragraphs: [{ runs: [], tabStopsMm: ['20'] }] }],
      ['runs', { paragraphs: [{}] }],
      ['run text', { paragraphs: [{ runs: [{}] }] }],
      ['line break', { paragraphs: [{ runs: [{ text: 'a\nb' }] }] }],
      ['family', { paragraphs: [{ runs: [{ text: 'a', family: 'mono' }] }] }],
      ['size', { paragraphs: [{ runs: [{ text: 'a', sizePt: 401 }] }] }],
      ['bold', { paragraphs: [{ runs: [{ text: 'a', bold: 1 }] }] }],
      ['colour', { paragraphs: [{ runs: [{ text: 'a', color: '#FF0000' }] }] }],
      ['highlight', { paragraphs: [{ runs: [{ text: 'a', highlight: 'yellow' }] }] }],
      ['script', { paragraphs: [{ runs: [{ text: 'a', script: 'up' }] }] }],
      ['run field', { paragraphs: [{ runs: [{ text: 'a', kerning: 1 }] }] }],
    ]
    for (const [name, value] of invalid)
      expect(richTextErrors(value, FAMILIES, 'A text box'), name).not.toEqual([])
  })
})

describe('caps, lettered lists and reference runs (design-rich-text.md)', () => {
  const one = (paragraph: Record<string, unknown>) => ({ paragraphs: [paragraph] })

  it("are refused by the PDF's check (no features)", () => {
    expect(richTextErrors(one({ runs: [{ text: 'a', caps: true }] }), FAMILIES, 'A box')).toEqual([
      'Run 1 of paragraph 1 of a box has an unsupported field "caps".',
    ])
    for (const kind of ['letter', 'letter-upper'])
      expect(
        richTextErrors(one({ list: { kind, level: 0 }, runs: [] }), FAMILIES, 'A box'),
      ).toEqual(['Paragraph 1 of A box has an unknown list kind.'])
    const reference = { kind: 'reference', source: 'project', parameterId: 'project.name' }
    expect(richTextErrors(one({ runs: [reference] }), FAMILIES, 'A box')).toEqual([
      'Run 1 of paragraph 1 of a box has an unsupported field "kind".',
    ])
  })

  it('are accepted with the features an owner allows', () => {
    const features = { caps: true, letterLists: true, extraRunErrors: () => [] }
    const content = one({
      list: { kind: 'letter-upper', level: 1, start: 2 },
      runs: [{ text: 'a', caps: true }, { kind: 'reference' }],
    })
    expect(richTextErrors(content, FAMILIES, 'A note', features)).toEqual([])
    expect(
      richTextErrors(one({ runs: [{ text: 'a', caps: false }] }), FAMILIES, 'A note', features),
    ).toEqual(['Run 1 of paragraph 1 of a note needs caps as true when present.'])
    expect(
      richTextErrors(
        one({ list: { kind: 'bullet', level: 0, start: 2 }, runs: [] }),
        FAMILIES,
        'N',
        features,
      ),
    ).toEqual(['Paragraph 1 of N saves a first number only in a numbered list.'])
  })

  it('normalize with caps kept and a lettered list keeping its first number', () => {
    const content: RichText<'inter' | 'serif'> = {
      paragraphs: [
        {
          list: { kind: 'letter', level: 0, start: 4 },
          runs: [{ text: 'a', caps: true }, { text: 'b', caps: true }, { text: 'c' }],
        },
      ],
    }
    expect(normalizeRichText(content, DEFAULTS)).toEqual({
      paragraphs: [
        {
          list: { kind: 'letter', level: 0, start: 4 },
          runs: [{ text: 'ab', caps: true }, { text: 'c' }],
        },
      ],
    })
    expect(listMarkers(content)).toEqual(['d.'])
    expect(plainText(content)).toBe('d. abc')
  })
})

describe('list counting across kinds', () => {
  const item = (kind: 'number' | 'letter' | 'letter-upper', text: string, start?: number) => ({
    list: { kind, level: 0 as const, ...(start !== undefined ? { start } : {}) },
    runs: [{ text }],
  })

  it('restarts the count when the counted kind changes, directly or after an empty paragraph', () => {
    const direct = {
      paragraphs: [
        item('number', 'one'),
        item('number', 'two'),
        item('letter', 'a'),
        item('letter', 'b'),
        item('letter-upper', 'A'),
        item('number', 'again'),
      ],
    }
    expect(listMarkers(direct)).toEqual(['1.', '2.', 'a.', 'b.', 'A.', '1.'])
    const apart = {
      paragraphs: [item('number', 'one'), item('number', 'two'), { runs: [] }, item('letter', 'a')],
    }
    expect(listMarkers(apart)).toEqual(['1.', '2.', null, 'a.'])
    expect(plainText(direct).split('\n')[2]).toBe('a. a')
  })

  it('keeps an explicit start across a change of kind, and continues the same kind', () => {
    const content = {
      paragraphs: [item('number', 'one'), item('letter', 'c', 3), item('letter', 'd')],
    }
    expect(listMarkers(content)).toEqual(['1.', 'c.', 'd.'])
  })
})
