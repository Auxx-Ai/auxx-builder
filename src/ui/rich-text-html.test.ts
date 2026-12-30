import { describe, expect, it } from 'vitest'
import { normalizeRichText, type RichTextDefaults } from '../model/rich-text'
import type { TextFamily } from '../geometry/text-fonts'
import { cssColor, decodeEntities, familyOfCss, htmlToRichText } from './rich-text-html'

const DEFAULTS: RichTextDefaults<TextFamily> = {
  family: 'inter',
  sizePt: 12,
  bold: false,
  italic: false,
  underline: false,
  strike: false,
  color: '#ff0000',
  align: 'left',
  lineSpacing: 1.25,
}
const clean = (html: string) => normalizeRichText(htmlToRichText(html), DEFAULTS)

/** Shortened from Word for Mac 16 (a heading-less memo with a bullet list and a numbered list). */
const WORD = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">
<head><meta http-equiv=Content-Type content="text/html; charset=utf-8"><meta name=Generator content="Microsoft Word 15">
<style><!-- /* Font Definitions */ @font-face {font-family:"Cambria Math";} p.MsoNormal {margin:0cm; font-size:12.0pt;} --></style>
<!--[if gte mso 9]><xml><o:shapedefaults v:ext="edit" spidmax="1026" /></xml><![endif]--></head>
<body lang=EN-US style='tab-interval:36.0pt;word-wrap:break-word'>
<!--StartFragment-->
<p class=MsoNormal><b>Note:</b> verify the <i>slab</i> on site.<o:p></o:p></p>
<p class=MsoNormal><o:p>&nbsp;</o:p></p>
<p class=MsoListParagraphCxSpFirst style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span
style='font-family:Symbol;mso-fareast-font-family:Symbol'><span style='mso-list:Ignore'>·<span
style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>First
point<o:p></o:p></p>
<p class=MsoListParagraphCxSpLast style='margin-left:72.0pt;mso-add-space:auto;text-indent:-18.0pt;mso-list:l0 level2 lfo1'><![if !supportLists]><span
style='font-family:"Courier New"'><span style='mso-list:Ignore'>o<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span></span><![endif]>Nested
point<o:p></o:p></p>
<p class=MsoListParagraph style='text-indent:-18.0pt;mso-list:l1 level1 lfo2'><![if !supportLists]><span
style='mso-list:Ignore'>1.<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp; </span></span><![endif]><span
style='color:#C00000;background:yellow;mso-highlight:yellow'>Red</span> step<o:p></o:p></p>
<p class=MsoNormal align=center style='text-align:center'><span style='font-size:14.0pt;font-family:"Times New Roman",serif;color:black'>Centered
serif</span><o:p></o:p></p>
<table class=MsoTableGrid border=1><tr><td width=100><p class=MsoNormal>A1<o:p></o:p></p></td><td width=100><p class=MsoNormal>B1<o:p></o:p></p></td></tr>
<tr><td><p class=MsoNormal>A2</p></td><td><p class=MsoNormal><img width=10 height=10 src="file:///image001.png">B2</p></td></tr></table>
<!--EndFragment--></body></html>`

/** Shortened from Google Docs in Chrome (the `docs-internal-guid` wrapper, lists with aria-level). */
const GOOGLE_DOCS = `<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1a2b3c"><p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;"><span style="font-size:11pt;font-family:Arial,sans-serif;color:#000000;background-color:transparent;font-weight:700;font-style:normal;font-variant:normal;text-decoration:none;vertical-align:baseline;white-space:pre;white-space:pre-wrap;">Bold</span><span style="font-size:11pt;font-family:Arial,sans-serif;color:#000000;background-color:transparent;font-weight:400;font-style:normal;font-variant:normal;text-decoration:none;vertical-align:baseline;white-space:pre;white-space:pre-wrap;"> and </span><span style="font-size:11pt;font-family:Arial,sans-serif;color:#000000;background-color:transparent;font-weight:400;font-style:normal;font-variant:normal;text-decoration:underline;-webkit-text-decoration-skip:none;text-decoration-skip-ink:none;vertical-align:baseline;white-space:pre;white-space:pre-wrap;">underlined</span><span style="font-size:6.6pt;font-family:Arial,sans-serif;color:#000000;font-weight:400;vertical-align:super;white-space:pre-wrap;">2</span></p><br><ul style="margin-top:0;margin-bottom:0;padding-inline-start:48px;"><li dir="ltr" style="list-style-type:disc;font-size:11pt;font-family:Arial,sans-serif;color:#000000;" aria-level="1"><p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;" role="presentation"><span style="font-size:11pt;font-family:Arial,sans-serif;color:#000000;font-weight:400;white-space:pre-wrap;">Item one</span></p></li><li dir="ltr" style="list-style-type:circle;font-size:11pt;" aria-level="2"><p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;" role="presentation"><span style="font-size:11pt;font-family:'Courier New',monospace;color:#1155cc;font-weight:400;text-decoration:line-through;white-space:pre-wrap;">Sub item</span></p></li></ul><ol style="margin-top:0;margin-bottom:0;" start="3"><li dir="ltr" style="list-style-type:decimal;" aria-level="1"><p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;" role="presentation"><span style="font-size:11pt;font-weight:400;white-space:pre-wrap;">Third</span></p></li></ol></b>`

/** A web page fragment (Chrome's copy of an article). */
const WEB = `<meta charset='utf-8'><h2 style="color: rgb(32, 33, 36); font-family: Roboto, Arial, sans-serif;">Installing a lift</h2><p style="color: rgb(32, 33, 36); font-family: Georgia, serif; font-size: 16px;">Leave <strong>300&nbsp;mm</strong> clear &amp; use <code>M12</code> anchors.<br>See the <a href="https://example.com">manual</a>.<img src="x.png" alt="photo"></p><script>alert(1)</script><style>p{color:red}</style><div><span style="background-color: rgb(255, 255, 255);">plain</span>   <em>text</em></div>`

describe('pasted HTML to rich text', () => {
  it('cleans Word HTML: emphasis, blank lines, mso lists, highlight, families, tables', () => {
    expect(clean(WORD).paragraphs).toEqual([
      {
        runs: [
          { text: 'Note:', bold: true },
          { text: ' verify the ' },
          { text: 'slab', italic: true },
          { text: ' on site.' },
        ],
      },
      { runs: [] },
      { list: { kind: 'bullet', level: 0 }, runs: [{ text: 'First point' }] },
      { list: { kind: 'bullet', level: 1 }, runs: [{ text: 'Nested point' }] },
      {
        list: { kind: 'number', level: 0 },
        runs: [{ text: 'Red', color: '#c00000', highlight: '#ffff00' }, { text: ' step' }],
      },
      // Size and black dropped; Times New Roman → Tinos (its widths).
      { align: 'center', runs: [{ text: 'Centered serif', family: 'tinos' }] },
      { runs: [{ text: 'A1\tB1' }] },
      { runs: [{ text: 'A2\tB2' }] },
    ])
  })

  it('cleans Google Docs HTML: the normal-weight wrapper, scripts, lists by aria-level', () => {
    expect(clean(GOOGLE_DOCS).paragraphs).toEqual([
      {
        runs: [
          { text: 'Bold', bold: true, family: 'arimo' },
          { text: ' and ', family: 'arimo' },
          { text: 'underlined', underline: true, family: 'arimo' },
          { text: '2', script: 'super', family: 'arimo' },
        ],
      },
      { runs: [] },
      { list: { kind: 'bullet', level: 0 }, runs: [{ text: 'Item one', family: 'arimo' }] },
      {
        list: { kind: 'bullet', level: 1 },
        runs: [{ text: 'Sub item', family: 'cousine', strike: true, color: '#1155cc' }],
      },
      { list: { kind: 'number', level: 0, start: 3 }, runs: [{ text: 'Third' }] },
    ])
  })

  it('cleans a web page: headings bold, code mono, links as text, scripts and images dropped', () => {
    expect(clean(WEB).paragraphs).toEqual([
      { runs: [{ text: 'Installing a lift', bold: true, color: '#202124', family: 'arimo' }] },
      {
        runs: [
          { text: 'Leave ', family: 'gelasio', color: '#202124' },
          { text: '300 mm', family: 'gelasio', color: '#202124', bold: true },
          { text: ' clear & use ', family: 'gelasio', color: '#202124' },
          { text: 'M12', family: 'mono', color: '#202124' },
          { text: ' anchors.', family: 'gelasio', color: '#202124' },
        ],
      },
      { runs: [{ text: 'See the manual.', family: 'gelasio', color: '#202124' }] },
      { runs: [{ text: 'plain ' }, { text: 'text', italic: true }] },
    ])
  })

  it('reads the editor’s own copies exactly', () => {
    const html =
      '<p data-pm-slice="1 1 []" data-rich-paragraph="{&quot;align&quot;:&quot;right&quot;,&quot;list&quot;:{&quot;kind&quot;:&quot;number&quot;,&quot;level&quot;:2,&quot;start&quot;:5},&quot;lineSpacing&quot;:2}"><span data-rich-mark="sizePt" data-value="18"><span data-rich-mark="color" data-value="#000000">Big</span></span><span data-rich-mark="bold" data-value="false">thin</span></p>'
    expect(normalizeRichText(htmlToRichText(html), { ...DEFAULTS, bold: true }).paragraphs).toEqual(
      [
        {
          align: 'right',
          list: { kind: 'number', level: 2, start: 5 },
          lineSpacing: 2,
          runs: [
            { text: 'Big', sizePt: 18, color: '#000000' },
            { text: 'thin', bold: false },
          ],
        },
      ],
    )
  })

  it('reads the tab stops of the editor’s own copies, cleaned', () => {
    // The editor copies paragraphs as pre-wrap, so their tabs survive.
    const html = `<p data-rich-paragraph="${JSON.stringify({ tabStopsMm: [40, 20.004, -1, 'x'] }).replaceAll('"', '&quot;')}" style="white-space: pre-wrap">a\tb</p><p data-rich-paragraph="{&quot;tabStopsMm&quot;:[0]}">c</p>`
    expect(clean(html).paragraphs).toEqual([
      { tabStopsMm: [20, 40], runs: [{ text: 'a\tb' }] },
      { runs: [{ text: 'c' }] },
    ])
  })

  it('gives one empty paragraph for empty or image-only HTML', () => {
    expect(htmlToRichText('')).toEqual({ paragraphs: [{ runs: [] }] })
    expect(htmlToRichText('<img src="a.png">')).toEqual({ paragraphs: [{ runs: [] }] })
  })

  it('parses colours, entities and font names', () => {
    expect(cssColor('#ABC')).toBe('#aabbcc')
    expect(cssColor('rgba(0, 0, 0, 0)')).toBeNull()
    expect(cssColor('rgb(255 128 0 / 50%)')).toBe('#ff8000')
    expect(cssColor('transparent')).toBeNull()
    expect(decodeEntities('&lt;&#176;&#xB1;&nbsp;&unknown;')).toBe('<°± &unknown;')
    expect(familyOfCss('"Calibri", sans-serif')).toBe('carlito')
    expect(familyOfCss('"Segoe UI", Calibri, sans-serif')).toBe('carlito')
    expect(familyOfCss('Wingdings')).toBe('arimo')
    expect(familyOfCss("'Fira Code', monospace")).toBe('mono')
    expect(familyOfCss('Inter, sans-serif')).toBe('inter')
    expect(familyOfCss('  ,  ')).toBe('inter')
  })
})

describe('caps and lettered lists (design-rich-text.md)', () => {
  const FEATURES = { caps: true, letterLists: true }
  const rich = (html: string) => normalizeRichText(htmlToRichText(html, FEATURES), DEFAULTS)

  it('reads text-transform uppercase as caps, and none as no caps inside it', () => {
    expect(
      rich(
        '<p><span style="text-transform: uppercase">Ab <span style="text-transform:none">c</span></span></p>',
      ),
    ).toEqual({ paragraphs: [{ runs: [{ text: 'Ab ', caps: true }, { text: 'c' }] }] })
    expect(rich('<p><span data-rich-mark="caps" data-value="true">x</span></p>')).toEqual({
      paragraphs: [{ runs: [{ text: 'x', caps: true }] }],
    })
  })

  it('reads lettered HTML lists', () => {
    const kinds = (html: string) => rich(html).paragraphs.map((p) => p.list)
    expect(kinds('<ol type="a"><li>x</li></ol><ol type="A" start="3"><li>y</li></ol>')).toEqual([
      { kind: 'letter', level: 0 },
      { kind: 'letter-upper', level: 0, start: 3 },
    ])
    expect(kinds('<ol style="list-style-type: upper-alpha"><li>x</li></ol>')).toEqual([
      { kind: 'letter-upper', level: 0 },
    ])
    expect(kinds('<ol style="list-style-type: lower-roman"><li>x</li></ol>')).toEqual([
      { kind: 'number', level: 0 },
    ])
  })

  it('drops caps and numbers lettered lists without the features (the PDF)', () => {
    const html = '<ol type="a"><li><span style="text-transform:uppercase">x</span></li></ol>'
    expect(clean(html)).toEqual({
      paragraphs: [{ list: { kind: 'number', level: 0 }, runs: [{ text: 'x' }] }],
    })
  })
})

describe('paste into a design note (design-rich-text.md, "Paste")', () => {
  const NOTE_PASTE = { caps: true, letterLists: true, references: true } as const

  it('keeps an editor-copied reference with the emphasis around it', () => {
    const reference = { kind: 'reference', source: 'project', parameterId: 'project.name' }
    const html = `<p><b>Job <span data-rich-reference='${JSON.stringify(reference)}' contenteditable="false">Project name</span></b> end</p>`
    expect(htmlToRichText(html, NOTE_PASTE).paragraphs).toEqual([
      {
        runs: [{ text: 'Job ', bold: true }, { ...reference, bold: true }, { text: ' end' }],
      },
    ])
    // Without the feature (the PDF's paste) the chip's label stays as text.
    expect(
      htmlToRichText(html)
        .paragraphs[0].runs.map((run) => run.text)
        .join(''),
    ).toBe('Job Project name end')
  })

  it('a paragraph of one reference is not a blank line', () => {
    const html = `<p><span data-rich-reference='{"kind":"reference","source":"system","parameterId":"system.date"}'>Date</span></p>`
    expect(htmlToRichText(html, NOTE_PASTE).paragraphs[0].runs).toHaveLength(1)
  })

  it('keeps caps and lettered lists with the note features, drops sizes, colours and fonts in the saved form', () => {
    const html =
      '<ol type="a"><li><span style="text-transform: uppercase; font-size: 30px; color: #00ff00; font-family: Georgia">x</span></li></ol>'
    const [paragraph] = htmlToRichText(html, NOTE_PASTE).paragraphs
    expect(paragraph.list?.kind).toBe('letter')
    expect(paragraph.runs[0]).toMatchObject({ text: 'x', caps: true })
  })
})
