import { describe, expect, it } from 'vitest'
import { normalizeRichText } from '../../model/rich-text'
import { richTextXhtml } from '../export/rich-text'
import { DEFAULT_MARKUP_STYLE, type PdfMarkupFont, type PdfRichText } from '../model/markup'
import { mapAnnotation } from './markups'
import { importedRichText, restoreLists } from './rich-text'
import { rawAnnotation } from './test-fixtures'

const font = (): PdfMarkupFont => structuredClone(DEFAULT_MARKUP_STYLE['text-box'].font!)

describe('imported rich text', () => {
  it('reads our own /RC back: formatting, alignment, families and lists', () => {
    const content: PdfRichText = normalizeRichText(
      {
        paragraphs: [
          {
            align: 'center',
            runs: [
              { text: 'Title ', bold: true },
              { text: 'mono', family: 'mono' },
            ],
          },
          { list: { kind: 'bullet', level: 0 }, runs: [{ text: 'One', underline: true }] },
          { list: { kind: 'bullet', level: 1 }, runs: [{ text: 'Two', italic: true }] },
          { list: { kind: 'number', level: 0 }, runs: [{ text: 'Three', strike: true }] },
          { list: { kind: 'number', level: 0 }, runs: [{ text: 'Four', color: '#0000ff' }] },
        ],
      },
      font(),
    )
    const back = importedRichText(richTextXhtml(content, font()), 'ignored', font())
    expect(back.paragraphs.map((p) => p.list ?? null)).toEqual(
      content.paragraphs.map((p) => p.list ?? null),
    )
    expect(back.paragraphs[0]).toMatchObject({
      align: 'center',
      runs: [
        { text: 'Title ', bold: true },
        { text: 'mono', family: 'mono' },
      ],
    })
    expect(back.paragraphs[1].runs).toEqual([{ text: 'One', underline: true }])
    expect(back.paragraphs[2].runs).toEqual([{ text: 'Two', italic: true }])
    expect(back.paragraphs[3].runs).toEqual([{ text: 'Three', strike: true }])
    expect(back.paragraphs[4].runs).toEqual([{ text: 'Four', color: '#0000ff' }])
  })

  it('falls back to the plain text, restoring lists and a numbered start', () => {
    const back = importedRichText(null, '• a\n\t◦ b\n3. c\n4. d\n\ta. e\nplain', font())
    expect(back.paragraphs.map((p) => p.list ?? null)).toEqual([
      { kind: 'bullet', level: 0 },
      { kind: 'bullet', level: 1 },
      { kind: 'number', level: 0, start: 3 },
      { kind: 'number', level: 0 },
      { kind: 'number', level: 1 },
      null,
    ])
    expect(back.paragraphs.map((p) => p.runs.map((r) => r.text).join(''))).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
      'plain',
    ])
    expect(restoreLists({ paragraphs: [{ runs: [{ text: 'e.g. not a list' }] }] })).toEqual({
      paragraphs: [{ runs: [{ text: 'e.g. not a list' }] }],
    })
  })

  it('takes the family, underline and strikethrough of /DS, and the family of /DA', () => {
    const fromDs = mapAnnotation(
      rawAnnotation({
        subtype: 'FreeText',
        contents: 'x',
        defaultStyle: 'font: Courier New 10pt; text-decoration:underline line-through',
      }),
    )
    if (!('mapped' in fromDs)) throw new Error('kept')
    expect(fromDs.mapped.style.font).toMatchObject({
      family: 'cousine',
      sizePt: 10,
      underline: true,
      strike: true,
    })
    const fromDa = mapAnnotation(
      rawAnnotation({ subtype: 'FreeText', contents: 'x', defaultAppearance: '0 g /TiRo 9 Tf' }),
    )
    if (!('mapped' in fromDa)) throw new Error('kept')
    expect(fromDa.mapped.style.font).toMatchObject({ family: 'tinos', underline: false })
  })

  it('reads /DA standard and named fonts as the family with their widths (FNT3)', () => {
    const familyOfDa = (da: string) => {
      const out = mapAnnotation(
        rawAnnotation({ subtype: 'FreeText', contents: 'x', defaultAppearance: da }),
      )
      if (!('mapped' in out)) throw new Error('kept')
      return out.mapped.style.font?.family
    }
    expect(familyOfDa('0 g /Helv 12 Tf')).toBe('arimo')
    expect(familyOfDa('0 g /HeBo 12 Tf')).toBe('arimo')
    expect(familyOfDa('0 g /Cour 12 Tf')).toBe('cousine')
    expect(familyOfDa('0 g /TiBo 12 Tf')).toBe('tinos')
    expect(familyOfDa('0 g /Calibri,Bold 12 Tf')).toBe('carlito')
    expect(familyOfDa('0 g /ArialNarrow-Bold 12 Tf')).toBe('arimo-narrow')
  })
})
