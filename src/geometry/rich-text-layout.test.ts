import { describe, expect, it } from 'vitest'
import { ANNOTATION_TEXT } from '../config/editor-policy'
import {
  type RichParagraph,
  type RichRun,
  type RichText,
  type RichTextDefaults,
  richTextFromPlain,
} from '../model/rich-text'
import { MM_PER_POINT } from '../units/paper'
import {
  ensureRichTextMetrics,
  layoutRichText,
  type RichGlyphRun,
  type RichListBullet,
  type RichTextLayoutInput,
  type RichTextRule,
} from './rich-text-layout'
import {
  faceLineMetrics,
  fontMetricsIfLoaded,
  loadFontMetrics,
  SYMBOL_METRICS,
  type TextFamily,
} from './text-fonts'
import { layoutText, measureTextMm } from './text-layout'

const DEFAULTS: RichTextDefaults<TextFamily> = {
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
const em = 10 * MM_PER_POINT

const text = (paragraphs: (RichParagraph<TextFamily> | string)[]): RichText<TextFamily> => ({
  paragraphs: paragraphs.map((p) => (typeof p === 'string' ? { runs: p ? [{ text: p }] : [] } : p)),
})
const runs = (...items: (RichRun<TextFamily> | string)[]): RichRun<TextFamily>[] =>
  items.map((item) => (typeof item === 'string' ? { text: item } : item))

const layout = (overrides: Partial<RichTextLayoutInput> & Pick<RichTextLayoutInput, 'content'>) =>
  layoutRichText({ defaults: DEFAULTS, mmPerPoint: MM_PER_POINT, widthMm: 100, ...overrides })

const lineText = (runsOfLine: RichGlyphRun[]) =>
  runsOfLine
    .filter((run) => !run.marker)
    .map((run) => run.text)
    .join('')

describe('layoutRichText against layoutText (one face, plain text)', () => {
  const TEXTS = [
    'Text',
    'One long line of text\nSecond',
    'Verify on site.',
    'A rather long sentence that has to wrap at least once inside a narrow box, maybe twice.',
    'Blank line below\n\nand text after it',
    ' Leading and trailing spaces ',
    'Größe ±5 mm, 45°',
    'aa  bb   cc',
    'MMMMMMMMMM i',
    'abc d',
    'Garage door opener',
  ]
  const WIDTHS = [0.01, 4, 11, 20, 37, 64, 200]
  const FACES = [
    { bold: false, italic: false },
    { bold: true, italic: false },
    { bold: false, italic: true },
    { bold: true, italic: true },
  ]

  it('breaks, places and measures every line as layoutText does', () => {
    let compared = 0
    for (const [t, source] of TEXTS.entries())
      for (const widthMm of WIDTHS)
        for (const align of ['left', 'center', 'right'] as const) {
          const face = FACES[t % FACES.length]
          const sizePt = [6, 10, 14, 24][((t + widthMm) % 4) | 0] ?? 10
          const heightMm = sizePt * MM_PER_POINT
          const want = layoutText({
            text: source,
            heightMm,
            weight: face.bold ? 'bold' : 'regular',
            italic: face.italic,
            align,
            anchor: 'top',
            widthMm,
          })
          const got = layoutRichText({
            content: richTextFromPlain(source),
            defaults: { ...DEFAULTS, ...face, sizePt, align },
            mmPerPoint: MM_PER_POINT,
            widthMm,
            paddingMm: 0,
          })
          const origin = align === 'left' ? 0 : align === 'center' ? widthMm / 2 : widthMm
          expect(got.lines.length).toBe(want.lines.length)
          want.lines.forEach((line, i) => {
            const mine = got.lines[i]
            const drawn = got.glyphRuns.filter((run) => run.line === i)
            expect(lineText(drawn)).toBe(line.text.trim() ? line.text : '')
            expect(mine.x).toBeCloseTo(origin + line.x, 6)
            expect(mine.baselineY).toBeCloseTo(line.y, 6)
            expect(mine.widthMm).toBeCloseTo(line.widthMm, 6)
            if (drawn.length) {
              expect(drawn[0].x).toBeCloseTo(origin + line.x, 6)
              expect(drawn[0].baselineY).toBeCloseTo(line.y, 6)
              expect(drawn[0].faceKey).toBe(`inter:${want.face}`)
              expect(drawn[0].sizeMm).toBeCloseTo(heightMm, 9)
            }
            compared++
          })
          expect(got.contentHeightMm).toBeCloseTo(want.box.maxY - want.box.minY, 6)
        }
    expect(compared).toBeGreaterThan(500)
  })
})

describe('layoutRichText', () => {
  it('lays out a family whose metrics have not loaded in Inter and names it pending', async () => {
    expect(fontMetricsIfLoaded('mono')).toBeUndefined()
    const content = text([{ runs: runs({ text: 'Code', family: 'mono' }) }])
    const before = layout({ content })
    expect(before.pendingFamilies).toEqual(['mono'])
    expect(before.glyphRuns[0].faceKey).toBe('inter:regular')
    await ensureRichTextMetrics(content, DEFAULTS)
    const after = layout({ content })
    expect(after.pendingFamilies).toEqual([])
    expect(after.glyphRuns[0].faceKey).toBe('mono:regular')
    // JetBrains Mono: 600 units per character on 1000.
    expect(after.glyphRuns[0].widthMm).toBeCloseTo(4 * 0.6 * em, 9)
  })

  it('draws characters the family lacks in Inter, and ones no face has as the missing glyph', async () => {
    await loadFontMetrics('mono')
    const content = text([{ runs: runs({ text: 'aʻb\u{1F600}', family: 'mono' }) }])
    const result = layout({ content })
    expect(result.glyphRuns.map((run) => [run.faceKey, run.text])).toEqual([
      ['mono:regular', 'a'],
      ['inter:regular', 'ʻ'],
      ['mono:regular', 'b'],
      ['mono:regular', ANNOTATION_TEXT.missingGlyph],
    ])
    // The missing glyph stands alone at its `.notdef` place; UTF-16: the emoji is two units.
    const [, , b, missing] = result.glyphRuns
    expect(missing.x).toBeCloseTo(b.x + b.widthMm, 9)
    expect([missing.start, missing.end]).toEqual([3, 5])
  })

  it('breaks lines across runs of different faces and sizes, keeping split words together', async () => {
    await loadFontMetrics('serif')
    const content = text([
      {
        runs: runs('alpha ', { text: 'be', bold: true }, { text: 'ta', family: 'serif' }, ' gamma'),
      },
    ])
    const wordWidth = measureTextMm('gamma', 'regular', em)
    const result = layout({ content, widthMm: wordWidth + 1, paddingMm: 0 })
    expect(result.lines).toHaveLength(3)
    expect(result.glyphRuns.map((run) => [run.line, run.faceKey, run.text])).toEqual([
      [0, 'inter:regular', 'alpha'],
      [1, 'inter:bold', 'be'],
      [1, 'serif:regular', 'ta'],
      [2, 'inter:regular', 'gamma'],
    ])
    const [, be, ta] = result.glyphRuns
    expect(ta.x).toBeCloseTo(be.x + be.widthMm, 9)
  })

  it('takes a line height from its tallest run times the line spacing (+13 cases)', () => {
    // takes a line height from its tallest run times the line spacing
    {
      const inter = faceLineMetrics(fontMetricsIfLoaded('inter')!, 'regular')
      const content = text([
        { runs: runs('small ', { text: 'BIG', sizePt: 20 }) },
        { lineSpacing: 2, runs: runs('double') },
      ])
      const result = layout({ content, paddingMm: 0 })
      const [first, second] = result.lines
      expect(first.top - first.bottom).toBeCloseTo(1.25 * 2 * em, 9)
      expect(second.top - second.bottom).toBeCloseTo(2 * em, 9)
      // The big run's half leading above its ascent sets the baseline.
      const big = 2 * em
      const half = (1.25 * big - (inter.ascent - inter.descent) * big) / 2
      expect(first.baselineY).toBeCloseTo(-(half + inter.ascent * big), 9)
      expect(result.glyphRuns[0].baselineY).toBe(result.glyphRuns[1].baselineY)
    }
    // collapses paragraph space between paragraphs and counts the outer spaces
    {
      const content = text([
        { spaceBeforePt: 4, spaceAfterPt: 6, runs: runs('one') },
        { spaceBeforePt: 3, spaceAfterPt: 2, runs: runs('two') },
      ])
      const result = layout({ content, paddingMm: 0 })
      const line = 1.25 * em
      expect(result.lines[0].top).toBeCloseTo(-4 * MM_PER_POINT, 9)
      expect(result.lines[1].top).toBeCloseTo(-(4 + 6) * MM_PER_POINT - line, 9)
      expect(result.contentHeightMm).toBeCloseTo((4 + 6 + 2) * MM_PER_POINT + 2 * line, 9)
    }
    // numbers list items by level, restarting after other paragraphs or from start
    {
      const item = (kind: 'bullet' | 'number', level: 0 | 1 | 2, start?: number) => ({
        list: { kind, level, ...(start === undefined ? {} : { start }) },
        runs: runs('item'),
      })
      const content = text([
        item('number', 0),
        item('number', 1),
        item('number', 1),
        item('number', 2),
        item('number', 0),
        'plain',
        item('number', 0),
        item('number', 0, 7),
        item('number', 0),
      ])
      const markers = layout({ content }).glyphRuns.filter((run) => run.marker)
      expect(markers.map((run) => run.text)).toEqual([
        '1.',
        'a.',
        'b.',
        'i.',
        '2.',
        '1.',
        '7.',
        '8.',
      ])
    }
    // indents list items by level and hangs their markers before the text
    {
      const content = text([
        { list: { kind: 'bullet', level: 0 }, runs: runs('one') },
        { list: { kind: 'bullet', level: 1 }, runs: runs('two') },
        { list: { kind: 'bullet', level: 2 }, runs: runs('three') },
        { list: { kind: 'number', level: 0 }, runs: runs('four') },
      ])
      const pad = 2
      const result = layout({ content, paddingMm: pad })
      const step = ANNOTATION_TEXT.listIndentEm * em
      const gap = ANNOTATION_TEXT.listMarkerGapEm * em
      const texts = result.glyphRuns.filter((run) => !run.marker)
      expect(texts.map((run) => run.x)).toEqual([
        pad + step,
        pad + 2 * step,
        pad + 3 * step,
        pad + step,
      ])
      const bullets = result.decorations.filter((d): d is RichListBullet => d.kind === 'bullet')
      expect(bullets.map((b) => b.shape)).toEqual(['disc', 'circle', 'square'])
      bullets.forEach((bullet, i) => {
        expect(bullet.center.x + bullet.sizeMm / 2).toBeCloseTo(pad + (i + 1) * step - gap, 9)
        expect(bullet.center.y).toBeGreaterThan(result.lines[i].baselineY)
      })
      const number = result.glyphRuns.find((run) => run.marker)!
      expect(number.x + number.widthMm).toBeCloseTo(pad + step - gap, 9)
      expect(number.baselineY).toBe(result.lines[3].baselineY)
    }
    // sets a list marker in the whole text face, not the first run emphasis
    {
      const item = {
        list: { kind: 'number' as const, level: 0 as const },
        runs: runs({ text: 'Slanted', italic: true }),
      }
      const upright = layout({ content: text([item]) }).glyphRuns.find((run) => run.marker)!
      expect(upright.face).toBe('regular')
      expect(upright.text).toBe('1.')
      // A bold italic note still sets its markers bold italic.
      const noteFace = layout({
        content: text([{ ...item, runs: runs({ text: 'Upright', italic: false }) }]),
        defaults: { ...DEFAULTS, bold: true, italic: true },
      }).glyphRuns.find((run) => run.marker)!
      expect(noteFace.face).toBe('boldItalic')
    }
    // justifies every line of a paragraph but its last across the wrap width
    {
      const source = 'one two three four five six seven eight nine ten eleven twelve'
      const content = text([{ align: 'justify', runs: runs(source) }])
      const pad = 3
      const width = 40
      const result = layout({ content, widthMm: width, paddingMm: pad })
      expect(result.lines.length).toBeGreaterThan(2)
      const last = result.lines.length - 1
      for (let i = 0; i < result.lines.length; i++) {
        const words = result.glyphRuns.filter((run) => run.line === i)
        const end = words[words.length - 1].x + words[words.length - 1].widthMm
        if (i < last) {
          expect(words.length).toBeGreaterThan(1)
          expect(words.every((word) => !word.text.includes(' '))).toBe(true)
          expect(end).toBeCloseTo(width - pad, 6)
        } else {
          expect(words).toHaveLength(1)
          expect(end).toBeLessThan(width - pad)
        }
      }
    }
    // draws superscript and subscript smaller, raised and lowered
    {
      const content = text([
        {
          runs: runs('m', { text: '2', script: 'super' }, ' H', { text: '2', script: 'sub' }, 'O'),
        },
      ])
      const result = layout({ content })
      const [m, sup, , sub] = result.glyphRuns
      expect(sup.sizeMm).toBeCloseTo(ANNOTATION_TEXT.scriptScale * em, 9)
      expect(sup.script).toBe('super')
      expect(sup.baselineY - m.baselineY).toBeCloseTo(ANNOTATION_TEXT.superscriptRiseEm * em, 9)
      expect(m.baselineY - sub.baselineY).toBeCloseTo(ANNOTATION_TEXT.subscriptDropEm * em, 9)
      expect(result.lines[0].baselineY).toBe(m.baselineY)
    }
    // places underline, strikethrough and highlight from the face metrics
    {
      const inter = faceLineMetrics(fontMetricsIfLoaded('inter')!, 'regular')
      const content = text([
        {
          runs: runs({ text: 'under', underline: true, strike: true, highlight: '#ffff00' }, ' x'),
        },
      ])
      const result = layout({ content })
      const run = result.glyphRuns[0]
      const rules = result.decorations.filter((d): d is RichTextRule => d.kind !== 'highlight')
      expect(result.decorations[0].kind).toBe('highlight')
      const underline = rules.find((rule) => rule.kind === 'underline')!
      const strike = rules.find((rule) => rule.kind === 'strike')!
      expect(underline.thicknessMm).toBeCloseTo(inter.underlineThickness * em, 9)
      expect(underline.y).toBeLessThan(run.baselineY)
      expect(strike.y).toBeGreaterThan(run.baselineY)
      expect(underline.x1).toBeCloseTo(run.x, 9)
      expect(underline.x2).toBeCloseTo(run.x + measureTextMm('under', 'regular', em), 9)
      const highlight = result.decorations[0]
      if (highlight.kind !== 'highlight') throw new Error('highlight first')
      expect(highlight.color).toBe('#ffff00')
      expect(highlight.box.maxY).toBeCloseTo(run.baselineY + inter.ascent * em, 9)
    }
    // aligns text vertically in the box and clips a Fixed box, reporting overflow
    {
      const content = text(['one', 'two', 'three', 'four'])
      const line = 1.25 * em
      const pad = 1
      const tall = layout({ content, heightMm: 4 * line + 2 * pad + 10, paddingMm: pad })
      expect(tall.lines[0].top).toBeCloseTo(-pad, 9)
      const middle = layout({
        content,
        heightMm: 4 * line + 2 * pad + 10,
        paddingMm: pad,
        verticalAlign: 'middle',
      })
      expect(middle.lines[0].top).toBeCloseTo(-pad - 5, 9)
      const bottom = layout({
        content,
        heightMm: 4 * line + 2 * pad + 10,
        paddingMm: pad,
        verticalAlign: 'bottom',
        fit: 'fixed',
      })
      expect(bottom.lines[3].bottom).toBeCloseTo(-(4 * line + 2 * pad + 10) + pad, 9)
      expect(bottom.overflow).toBe(false)

      const short = 2.5 * line + 2 * pad
      const fixed = layout({
        content,
        heightMm: short,
        paddingMm: pad,
        fit: 'fixed',
        verticalAlign: 'bottom',
      })
      expect(fixed.lines[0].top).toBeCloseTo(-pad, 9) // too tall: starts at the top
      expect(fixed.lines.map((l) => l.clipped)).toEqual([false, false, true, true])
      expect(fixed.overflow).toBe(true)
      expect(fixed.clip).toEqual({ minX: 0, minY: -(short - pad), maxX: 100, maxY: -pad })
      expect(fixed.textBox.minY).toBeCloseTo(-(short - pad), 9)

      const grow = layout({ content, heightMm: short, paddingMm: pad })
      expect(grow.clip).toBeNull()
      expect(grow.overflow).toBe(false)
      expect(grow.fitHeightMm).toBeCloseTo(4 * line + 2 * pad, 9)
      expect(grow.textBox.minY).toBeCloseTo(-pad - 4 * line, 9)
    }
    // gives an empty paragraph the whole-text font line
    {
      const result = layout({ content: text(['', 'x']), defaults: { ...DEFAULTS, sizePt: 20 } })
      expect(result.lines[0].top - result.lines[0].bottom).toBeCloseTo(1.25 * 2 * em, 9)
      expect(result.glyphRuns).toHaveLength(1)
    }
    // advances a tab to the next stop of the whole-text font, drawing nothing
    {
      const inter = fontMetricsIfLoaded('inter')
      if (!inter) throw new Error('Inter metrics')
      const space = (inter.faces.regular.advances[' '] / inter.unitsPerEm) * em
      const stop = ANNOTATION_TEXT.tabSizeSpaces * space
      const word = (s: string) => measureTextMm(s, 'regular', em)
      const result = layout({ content: text(['a\tb\t\tc']), paddingMm: 2 })
      const [a, b, c] = result.glyphRuns
      expect(result.glyphRuns.map((run) => run.text)).toEqual(['a', 'b', 'c'])
      expect(a.x).toBeCloseTo(2, 9)
      expect(b.x).toBeCloseTo(2 + stop, 9)
      expect(c.x).toBeCloseTo(2 + 3 * stop, 9)
      expect(result.lines[0].widthMm).toBeCloseTo(3 * stop + word('c'), 9)
      // A stop less than half a space away is skipped.
      const tight = 'x'.repeat(Math.ceil(stop / word('x')))
      const after = layout({ content: text([`${tight}\tz`]) }).glyphRuns[1]
      const end = word(tight)
      let want = Math.ceil(end / stop - 1e-9) * stop
      if (want - end < space / 2) want += stop
      expect(after.x).toBeCloseTo(want, 9)
      // Underline and highlight run across the tab.
      const ruled = layout({
        content: text([{ runs: runs({ text: 'a\tb', underline: true, highlight: '#ffff00' }) }]),
      })
      const rule = ruled.decorations.find((d) => d.kind === 'underline') as RichTextRule
      expect(rule.x2 - rule.x1).toBeCloseTo(stop + word('b'), 9)
    }
    // advances a tab to the paragraph's own stops, then to the default ones
    {
      const inter = fontMetricsIfLoaded('inter')
      if (!inter) throw new Error('Inter metrics')
      const space = (inter.faces.regular.advances[' '] / inter.unitsPerEm) * em
      const stop = ANNOTATION_TEXT.tabSizeSpaces * space
      const word = (s: string) => measureTextMm(s, 'regular', em)
      const stops = { tabStopsMm: [30, 55] }
      const tabbed = (line: string) => layout({ content: text([{ ...stops, runs: runs(line) }]) })
      // From the content's left edge (past the padding); past the last stop, the default ones.
      const result = layout({
        content: text([{ ...stops, runs: runs('a\tb\tc\td') }]),
        paddingMm: 2,
      })
      const [a, b, c, d] = result.glyphRuns
      expect(a.x).toBeCloseTo(2, 9)
      expect(b.x).toBeCloseTo(2 + 30, 9)
      expect(c.x).toBeCloseTo(2 + 55, 9)
      expect(d.x).toBeCloseTo(2 + (Math.floor((55 + word('c')) / stop) + 1) * stop, 9)
      // The line's width runs to the last column, so fitting a box sees the columns.
      expect(result.lines[0].widthMm).toBeCloseTo(d.x - 2 + word('d'), 9)
      // Text reaching past a stop goes on to the next one, as does text less than half a space short.
      const wide = 'x'.repeat(Math.ceil(31 / word('x')))
      expect(tabbed(`${wide}\ty`).glyphRuns[1].x).toBeCloseTo(55, 9)
      const close = 'x'.repeat(Math.floor(30 / word('x')))
      expect(tabbed(`${close}\ty`).glyphRuns[1].x).toBeCloseTo(
        30 - word(close) >= space / 2 ? 30 : 55,
        9,
      )
      // A list item's indent counts: its stops stay where the paragraph's are, one inside is dropped.
      const indent = ANNOTATION_TEXT.listIndentEm * em
      const listed = layout({
        content: text([
          { list: { kind: 'bullet', level: 0 }, tabStopsMm: [indent / 2, 40], runs: runs('a\tb') },
        ]),
      })
      expect(listed.glyphRuns[1].x).toBeCloseTo(40, 9)
      // On a wrapped line the stops count from that line's start.
      const at = word('bbbb') + 1
      const wrapped = layout({
        content: text([{ tabStopsMm: [at], runs: runs('aaaa bbbb\tc') }]),
        widthMm: at + word('c') + 0.5,
      })
      expect(wrapped.lines).toHaveLength(2)
      expect(wrapped.glyphRuns.find((run) => run.text === 'c')?.x).toBeCloseTo(at, 9)
    }
    // puts the default stops every `tabMm` from the line start (RTS-T), unscaled by size
    {
      const word = (s: string) => measureTextMm(s, 'regular', em)
      const tabMm = 19.05 // Revit's 0.75" Tab Size
      // "FF\tFAR FACE": the definition starts one interval from the line's start.
      const abbr = layout({ content: text(['FF\tFAR FACE']), paddingMm: 2, tabMm })
      expect(abbr.glyphRuns[1].x).toBeCloseTo(2 + tabMm, 9)
      // Not scaled by the text's size or width factor.
      const large = layout({
        content: text(['FF\tFAR']),
        defaults: { ...DEFAULTS, sizePt: 30 },
        widthFactor: 0.8,
        tabMm,
      })
      expect(large.glyphRuns[1].x).toBeCloseTo(tabMm, 9)
      // Text past the first stop goes to the second.
      const wide = 'x'.repeat(Math.ceil((tabMm + 1) / word('x')))
      expect(layout({ content: text([`${wide}\ty`]), tabMm }).glyphRuns[1].x).toBeCloseTo(
        2 * tabMm,
        9,
      )
      // A tab that starts a soft-wrapped line goes to that line's first stop.
      const head = 'AMERICAN INSTITUTE OF STEEL'
      const wrapped = layout({
        content: text([`${head} \tCONSTRUCTION`]),
        widthMm: word(head) + 1,
        tabMm: 6.35,
      })
      expect(wrapped.lines).toHaveLength(2)
      const second = wrapped.glyphRuns.find((run) => run.text === 'CONSTRUCTION')
      expect(second?.line).toBe(1)
      expect(second?.x).toBeCloseTo(6.35, 9)
    }
    // keeps the four-space stops without `tabMm`, or with one not positive
    {
      const inter = fontMetricsIfLoaded('inter')
      if (!inter) throw new Error('Inter metrics')
      const space = (inter.faces.regular.advances[' '] / inter.unitsPerEm) * em
      const stop = ANNOTATION_TEXT.tabSizeSpaces * space
      for (const tabMm of [undefined, 0, -3, Number.NaN])
        expect(layout({ content: text(['a\tb']), tabMm }).glyphRuns[1].x).toBeCloseTo(stop, 9)
    }
  })
})

describe('layoutRichText symbol fallback (design-rich-text.md DRT4)', () => {
  const symbolEm = (char: string) =>
    (SYMBOL_METRICS.faces.regular.advances[char] / SYMBOL_METRICS.unitsPerEm) * em

  it('draws ⌀ of an Inter run as its own glyph run in the symbol face', () => {
    const result = layout({ content: text(['⌀ 100']) })
    expect(result.glyphRuns.map((run) => [run.faceKey, run.family, run.text])).toEqual([
      ['symbol:regular', 'symbol', '⌀'],
      ['inter:regular', 'inter', ' 100'],
    ])
    const [symbol, digits] = result.glyphRuns
    expect(symbol.widthMm).toBeCloseTo(symbolEm('⌀'), 9)
    expect(symbol.widthMm).toBeGreaterThan(0)
    expect(digits.x).toBeCloseTo(symbol.x + symbol.widthMm, 9)
    expect(digits.widthMm).toBeCloseTo(measureTextMm(' 100', 'regular', em), 9)
    expect(result.lines[0].widthMm).toBeCloseTo(symbol.widthMm + digits.widthMm, 9)
    expect([symbol.start, symbol.end, digits.start, digits.end]).toEqual([0, 1, 1, 5])
    expect(symbol.color).toBe(DEFAULTS.color)
    expect(symbol.sizeMm).toBeCloseTo(em, 9)
    expect(symbol.baselineY).toBeCloseTo(digits.baselineY, 9)
  })

  it('draws every symbol Inter lacks and keeps the line box of the run’s face', () => {
    const symbols = '⌀≤≥∠℄✓◦▪'
    const result = layout({ content: text([`A${symbols}`]) })
    expect(result.glyphRuns.map((run) => [run.faceKey, run.text])).toEqual([
      ['inter:regular', 'A'],
      ['symbol:regular', symbols],
    ])
    expect(result.glyphRuns[1].text).not.toContain(ANNOTATION_TEXT.missingGlyph)
    const plain = layout({ content: text(['A']) })
    expect(result.lines[0].top).toBeCloseTo(plain.lines[0].top, 9)
    expect(result.lines[0].bottom).toBeCloseTo(plain.lines[0].bottom, 9)
    expect(result.lines[0].baselineY).toBeCloseTo(plain.lines[0].baselineY, 9)
  })

  it('keeps size, colour, script and decorations, in the one regular symbol face', async () => {
    await loadFontMetrics('serif')
    const content = text([
      {
        runs: runs({
          text: 'x≤y',
          family: 'serif',
          bold: true,
          italic: true,
          sizePt: 20,
          color: '#0000ff',
          underline: true,
          script: 'super',
        }),
      },
    ])
    const result = layout({ content })
    expect(result.glyphRuns.map((run) => [run.faceKey, run.text])).toEqual([
      ['serif:boldItalic', 'x'],
      ['symbol:regular', '≤'],
      ['serif:boldItalic', 'y'],
    ])
    const [x, symbol, y] = result.glyphRuns
    const size = 20 * MM_PER_POINT * ANNOTATION_TEXT.scriptScale
    expect(symbol.sizeMm).toBeCloseTo(size, 9)
    expect(symbol.color).toBe('#0000ff')
    expect(symbol.script).toBe('super')
    expect(symbol.baselineY).toBeCloseTo(x.baselineY, 9)
    expect(symbol.widthMm).toBeCloseTo(
      (SYMBOL_METRICS.faces.regular.advances['≤'] / SYMBOL_METRICS.unitsPerEm) * size,
      9,
    )
    expect(y.x).toBeCloseTo(symbol.x + symbol.widthMm, 9)
    // The underline runs under the symbol at the serif face's position and thickness.
    const serif = faceLineMetrics(fontMetricsIfLoaded('serif')!, 'boldItalic')
    const rules = result.decorations.filter((d): d is RichTextRule => d.kind === 'underline')
    expect(rules).toHaveLength(3)
    expect(rules[1].x1).toBeCloseTo(symbol.x, 9)
    expect(rules[1].x2).toBeCloseTo(y.x, 9)
    expect(rules[1].thicknessMm).toBeCloseTo(serif.underlineThickness * size, 9)
    expect(rules[1].y).toBeCloseTo(rules[0].y, 9)
  })

  it('still draws a character no face has as the missing glyph', () => {
    const result = layout({ content: text(['\u{1F600}']) })
    expect(result.glyphRuns.map((run) => [run.faceKey, run.text])).toEqual([
      ['inter:regular', ANNOTATION_TEXT.missingGlyph],
    ])
  })
})

describe('layoutRichText caps and lettered lists (design-rich-text.md)', () => {
  it('draws and measures all caps as capitals, offsets still those of the typed text', () => {
    const typed = layout({ content: text([{ runs: runs({ text: 'Straße a', caps: true }) }]) })
    const capitals = layout({ content: text(['STRAßE A']) })
    expect(lineText(typed.glyphRuns)).toBe('STRAßE A')
    expect(typed.glyphRuns[0].widthMm).toBeCloseTo(capitals.glyphRuns[0].widthMm, 9)
    expect(typed.glyphRuns[0].start).toBe(0)
    expect(typed.glyphRuns[0].end).toBe('Straße a'.length)
    // Only the caps run changes.
    const mixed = layout({ content: text([{ runs: runs('ab', { text: 'cd', caps: true }) }]) })
    expect(lineText(mixed.glyphRuns)).toBe('abCD')
  })

  it('marks lettered items a. or A. at every level, counted like numbers', () => {
    const item = (kind: 'letter' | 'letter-upper' | 'number', level: 0 | 1, start?: number) => ({
      list: { kind, level, ...(start === undefined ? {} : { start }) },
      runs: runs('item'),
    })
    const content = text([
      item('letter', 0),
      item('letter', 0),
      item('letter-upper', 1),
      item('letter-upper', 1),
      item('letter', 0),
      'plain',
      item('letter-upper', 0, 26),
      item('letter-upper', 0),
      item('number', 1),
    ])
    const markers = layout({ content }).glyphRuns.filter((run) => run.marker)
    expect(markers.map((run) => run.text)).toEqual([
      'a.',
      'b.',
      'A.',
      'B.',
      'c.',
      'Z.',
      'AA.',
      'a.',
    ])
  })
})
