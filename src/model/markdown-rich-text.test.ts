import { describe, expect, it } from 'vitest'
import { markdownRuns, markdownToRichText, richTextToMarkdown } from './markdown-rich-text'

describe('markdown and rich text', () => {
  it('reads inline bold, italic and strike, and leaves snake_case alone', () => {
    expect(markdownRuns('Carry **all** _embeds_ and ~~not~~ edge_forms')).toEqual([
      { text: 'Carry ' },
      { text: 'all', bold: true },
      { text: ' ' },
      { text: 'embeds', italic: true },
      { text: ' and ' },
      { text: 'not', strike: true },
      { text: ' edge_forms' },
    ])
    expect(markdownRuns('perimeter × step depth; *')).toEqual([
      { text: 'perimeter × step depth; *' },
    ])
  })

  it('reads paragraphs, lists and headings', () => {
    const rich = markdownToRichText(
      '# Order\n\nFirst line\nsame paragraph\n\n- one\n  - two\n1. three',
    )
    expect(rich.paragraphs).toEqual([
      { runs: [{ text: 'Order', bold: true }] },
      { runs: [{ text: 'First line same paragraph' }] },
      { list: { kind: 'bullet', level: 0 }, runs: [{ text: 'one' }] },
      { list: { kind: 'bullet', level: 1 }, runs: [{ text: 'two' }] },
      { list: { kind: 'number', level: 0 }, runs: [{ text: 'three' }] },
    ])
    expect(markdownToRichText('').paragraphs).toEqual([{ runs: [] }])
  })

  it('writes the subset back and round-trips it', () => {
    const text = '**Bold** and *italic*\n\n- one\n  - two\n- three\n\n1. a\n2. b\n\nEnd'
    expect(richTextToMarkdown(markdownToRichText(text))).toBe(text)
    expect(
      richTextToMarkdown({
        paragraphs: [{ runs: [{ text: 'word ', bold: true }, { text: 'x' }] }],
      }),
    ).toBe('**word** x')
  })

  it('restarts a nested number list after a lettered one at its level', () => {
    const item = (kind: 'number' | 'letter', level: 0 | 1, text: string) => ({
      list: { kind, level },
      runs: [{ text }],
    })
    expect(
      richTextToMarkdown({
        paragraphs: [
          item('number', 0, 'top'),
          item('number', 1, 'n1'),
          item('number', 1, 'n2'),
          item('letter', 1, 'l'),
          item('number', 1, 'again'),
        ],
      }),
    ).toBe('1. top\n  1. n1\n  2. n2\n  - l\n  1. again')
  })
})
