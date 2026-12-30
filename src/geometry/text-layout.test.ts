import { describe, expect, it } from 'vitest'
import { ANNOTATION_TEXT } from '../config/editor-policy'
import {
  drawableText,
  hasGlyph,
  layoutText,
  measureTextMm,
  textExtent,
  textInkExtent,
  textFace,
  textFrameDistance,
  textFrameEdgeX,
  textFrameGeometry,
  textFrameRing,
  textMask,
  type TextLayoutInput,
} from './text-layout'
import { fontMetricsIfLoaded, loadFontMetrics } from './text-fonts'
import interMetrics from './text-metrics/inter.json'

const input = (overrides: Partial<TextLayoutInput>): TextLayoutInput => ({
  text: 'Text',
  heightMm: 2.5,
  weight: 'regular',
  italic: false,
  align: 'left',
  anchor: 'top',
  ...overrides,
})
const em = interMetrics.unitsPerEm
const advance = (char: string) =>
  (interMetrics.faces.regular.advances as Record<string, number>)[char]

describe('metrics table', () => {
  it('loads the four Inter faces with shared vertical metrics', () => {
    expect(interMetrics.family).toBe('Inter')
    expect(em).toBe(2048)
    expect(interMetrics.ascent).toBeGreaterThan(0)
    expect(interMetrics.descent).toBeLessThan(0)
    for (const face of ['regular', 'italic', 'bold', 'boldItalic'] as const) {
      const table = interMetrics.faces[face]
      expect(table.notdefAdvance).toBeGreaterThan(0)
      expect(Object.keys(table.advances).length).toBeGreaterThan(200)
    }
  })

  it('covers Latin-1 and the punctuation the units display types', () => {
    for (const char of 'AZaz09 éÆß½°±×′″–—…‘’“”€')
      expect(hasGlyph(char), `glyph for ${char}`).toBe(true)
    expect(hasGlyph('漢')).toBe(false)
  })

  it('measures with advances and kerning; unknown characters use .notdef', () => {
    const h = 2048 / 10 // 1 font unit = 0.1 mm
    expect(measureTextMm('A', 'regular', h)).toBeCloseTo(advance('A') / 10, 9)
    // Inter kerns "AV" tighter than the two advances.
    expect(measureTextMm('AV', 'regular', h)).toBeLessThan((advance('A') + advance('V')) / 10)
    expect(measureTextMm('漢', 'regular', h)).toBeCloseTo(
      interMetrics.faces.regular.notdefAdvance / 10,
      9,
    )
    expect(measureTextMm('Wall', 'bold', h)).toBeGreaterThan(measureTextMm('Wall', 'regular', h))
  })

  it('picks the face from weight and italic', () => {
    expect(textFace('regular', false)).toBe('regular')
    expect(textFace('regular', true)).toBe('italic')
    expect(textFace('bold', false)).toBe('bold')
    expect(textFace('bold', true)).toBe('boldItalic')
  })

  it('replaces characters the subset lacks for drawing', () => {
    expect(drawableText('Ok 漢 é')).toBe(`Ok ${ANNOTATION_TEXT.missingGlyph} é`)
    expect(drawableText('⌀≤', 'symbol', 'bold')).toBe('⌀≤')
    expect(drawableText('⌀ 5')).toBe(`${ANNOTATION_TEXT.missingGlyph} 5`)
  })
})

describe('layoutText', () => {
  it('keeps typed lines without a wrap width (+13 cases)', () => {
    // keeps typed lines without a wrap width
    {
      const layout = layoutText(input({ text: 'One long line of text\nSecond' }))
      expect(layout.lines.map((line) => line.text)).toEqual(['One long line of text', 'Second'])
      expect(layout.lineHeightMm).toBeCloseTo(2.5 * ANNOTATION_TEXT.lineSpacing, 9)
      expect(layout.lines[0].y - layout.lines[1].y).toBeCloseTo(layout.lineHeightMm, 9)
      expect(layout.face).toBe('regular')
      expect(layout.heightMm).toBe(2.5)
    }
    // treats CR LF as one line break and keeps empty lines
    {
      const layout = layoutText(input({ text: 'a\r\n\r\nb' }))
      expect(layout.lines.map((line) => line.text)).toEqual(['a', '', 'b'])
      expect(layout.lines[1].widthMm).toBe(0)
    }
    // wraps at spaces to the width (TX03)
    {
      const text = 'Garage door opening'
      const word = measureTextMm('Garage door', 'regular', 2.5)
      const layout = layoutText(input({ text, widthMm: word + 0.01 }))
      expect(layout.lines.map((line) => line.text)).toEqual(['Garage door', 'opening'])
      for (const line of layout.lines) expect(line.widthMm).toBeLessThanOrEqual(word + 0.01)
      // A width exactly as wide as the line still fits it.
      expect(layoutText(input({ text, widthMm: word })).lines[0].text).toBe('Garage door')
      // The same input always breaks the same way (screen and PDF share this function).
      expect(layoutText(input({ text, widthMm: word + 0.01 }))).toEqual(layout)
    }
    // drops spaces at a soft break and keeps them inside a line
    {
      const width = measureTextMm('aa  bb', 'regular', 2.5)
      const layout = layoutText(input({ text: 'aa  bb   cc', widthMm: width }))
      expect(layout.lines.map((line) => line.text)).toEqual(['aa  bb', 'cc'])
    }
    // breaks a word longer than the width at the width
    {
      const width = measureTextMm('MMMM', 'regular', 2.5)
      const layout = layoutText(input({ text: 'MMMMMMMMMM i', widthMm: width }))
      expect(layout.lines.map((line) => line.text)).toEqual(['MMMM', 'MMMM', 'MM i'])
      for (const line of layout.lines) expect(line.widthMm).toBeLessThanOrEqual(width + 1e-9)
    }
    // keeps a word longer than the width whole with keepWords, centred past both sides
    {
      const width = measureTextMm('MMMM', 'regular', 2.5)
      const layout = layoutText(
        input({ text: 'ab MMMMMMMMMM i', widthMm: width, keepWords: true, align: 'center' }),
      )
      expect(layout.lines.map((line) => line.text)).toEqual(['ab', 'MMMMMMMMMM', 'i'])
      const long = layout.lines[1]
      expect(long.widthMm).toBeGreaterThan(width)
      expect(long.x).toBeCloseTo(-long.widthMm / 2, 9)
      expect(layout.box.minX).toBeCloseTo(long.x, 9)
      expect(layout.box.maxX).toBeCloseTo(long.x + long.widthMm, 9)
    }
    // puts at least one character on a line narrower than a glyph
    {
      const layout = layoutText(input({ text: 'abc d', widthMm: 0.01 }))
      expect(layout.lines.map((line) => line.text)).toEqual(['a', 'b', 'c', 'd'])
    }
    // wraps each typed line on its own
    {
      const width = measureTextMm('one two', 'regular', 2.5)
      const layout = layoutText(input({ text: 'one two three\nfour', widthMm: width }))
      expect(layout.lines.map((line) => line.text)).toEqual(['one two', 'three', 'four'])
    }
    // aligns lines on the insertion point
    {
      const text = 'Wide line\nShort'
      const left = layoutText(input({ text, align: 'left' }))
      const center = layoutText(input({ text, align: 'center' }))
      const right = layoutText(input({ text, align: 'right' }))
      for (const [i, line] of left.lines.entries()) {
        expect(line.x).toBe(0)
        expect(center.lines[i].x).toBeCloseTo(-line.widthMm / 2, 9)
        expect(right.lines[i].x).toBeCloseTo(-line.widthMm, 9)
      }
      expect(left.box.minX).toBe(0)
      expect(left.box.maxX).toBeCloseTo(left.lines[0].widthMm, 9)
      expect(center.box.minX).toBeCloseTo(-center.box.maxX, 9)
      expect(right.box.maxX).toBeCloseTo(0, 9)
    }
    // spans the wrap width in the box
    {
      expect(layoutText(input({ text: 'a', widthMm: 40 })).box).toMatchObject({ minX: 0, maxX: 40 })
      expect(layoutText(input({ text: 'a', widthMm: 40, align: 'center' })).box).toMatchObject({
        minX: -20,
        maxX: 20,
      })
      expect(layoutText(input({ text: 'a', widthMm: 40, align: 'right' })).box).toMatchObject({
        minX: -40,
        maxX: 0,
      })
    }
    // anchors the box edge on the insertion point
    {
      const text = 'One\nTwo\nThree'
      const top = layoutText(input({ text, anchor: 'top' }))
      const middle = layoutText(input({ text, anchor: 'middle' }))
      const bottom = layoutText(input({ text, anchor: 'bottom' }))
      const total = 3 * top.lineHeightMm
      expect(top.box.maxY).toBe(0)
      expect(top.box.minY).toBeCloseTo(-total, 9)
      expect(middle.box.maxY).toBeCloseTo(total / 2, 9)
      expect(middle.box.minY).toBeCloseTo(-total / 2, 9)
      expect(bottom.box.maxY).toBeCloseTo(total, 9)
      expect(bottom.box.minY).toBeCloseTo(0, 9)
      for (const [i, line] of top.lines.entries()) {
        expect(middle.lines[i].y - line.y).toBeCloseTo(total / 2, 9)
        expect(bottom.lines[i].y - line.y).toBeCloseTo(total, 9)
      }
    }
    // places the first baseline below the ascent with half the leading above it
    {
      const h = 10
      const layout = layoutText(input({ heightMm: h }))
      const ascent = (interMetrics.ascent / em) * h
      const content = ((interMetrics.ascent - interMetrics.descent) / em) * h
      expect(layout.lines[0].y).toBeCloseTo(-(layout.lineHeightMm - content) / 2 - ascent, 9)
      // Glyphs stay inside the line box.
      expect(layout.lines[0].y + ascent).toBeLessThanOrEqual(0)
      expect(layout.lines[0].y + (interMetrics.descent / em) * h).toBeGreaterThanOrEqual(
        -layout.lineHeightMm,
      )
    }
    // scales linearly with the height
    {
      const small = layoutText(input({ text: 'Scale 1/4"', heightMm: 2 }))
      const large = layoutText(input({ text: 'Scale 1/4"', heightMm: 4 }))
      expect(large.lines[0].widthMm).toBeCloseTo(2 * small.lines[0].widthMm, 9)
      expect(large.box.minY).toBeCloseTo(2 * small.box.minY, 9)
    }
    // ignores a non-positive wrap width
    {
      expect(layoutText(input({ text: 'a b c', widthMm: 0 })).lines).toHaveLength(1)
    }
  })
})

describe('textInkExtent', () => {
  it('narrows a wrapped box to its lines, centred or left', () => {
    for (const align of ['left', 'center', 'right'] as const) {
      const layout = layoutText(input({ text: '?', align, widthMm: 80 }))
      const ink = textInkExtent(layout)
      expect(layout.box.maxX - layout.box.minX).toBeCloseTo(80, 9)
      expect(ink.maxX - ink.minX).toBeCloseTo(layout.lines[0].widthMm, 9)
      expect(ink.minX).toBeCloseTo(layout.lines[0].x, 9)
      expect([ink.minY, ink.maxY]).toEqual([layout.box.minY, layout.box.maxY])
    }
  })

  it('keeps the box of an unwrapped text and of one with no shown line', () => {
    const plain = layoutText(input({ text: 'Text' }))
    expect(textInkExtent(plain)).toEqual(plain.box)
    const blank = layoutText(input({ text: ' ', widthMm: 20 }))
    expect(textInkExtent(blank)).toBe(blank.box)
  })
})

describe('text frame', () => {
  /** A text box 20 × 4 paper mm. */
  const box = { minX: 10, minY: -4, maxX: 30, maxY: 0 }
  const corners = [
    { x: box.minX, y: box.minY },
    { x: box.maxX, y: box.minY },
    { x: box.maxX, y: box.maxY },
    { x: box.minX, y: box.maxY },
  ]

  it('lays out no frame unless asked', () => {
    expect(layoutText(input({}))).not.toHaveProperty('frame')
    expect(layoutText(input({ frame: 'none' }))).not.toHaveProperty('frame')
    const layout = layoutText(input({}))
    expect(textExtent(layout)).toBe(layout.box)
  })

  it('a box is the text box plus the frame margin', () => {
    const layout = layoutText(input({ frame: 'box' }))
    const m = ANNOTATION_TEXT.frameMarginMm
    expect(layout.frame).toEqual({
      shape: 'box',
      box: {
        minX: layout.box.minX - m,
        minY: layout.box.minY - m,
        maxX: layout.box.maxX + m,
        maxY: layout.box.maxY + m,
      },
      radius: 0,
    })
    expect(textExtent(layout)).toBe(layout.frame?.box)
    expect(layoutText(input({ frame: 'box', frameMarginMm: 3 })).frame?.box.minX).toBeCloseTo(
      layout.box.minX - 3,
      9,
    )
    expect(textFrameRing(textFrameGeometry(box, 'box', 1))).toEqual([
      { x: 9, y: -5 },
      { x: 31, y: -5 },
      { x: 31, y: 1 },
      { x: 9, y: 1 },
    ])
  })

  it('a circle is centred on the box and holds its corners with the margin', () => {
    const frame = textFrameGeometry(box, 'circle', 1)
    expect(frame.radius).toBeCloseTo(Math.hypot(10, 2) + 1, 9)
    expect(frame.box.maxX - frame.box.minX).toBeCloseTo(2 * frame.radius, 9)
    expect(frame.box.maxY - frame.box.minY).toBeCloseTo(2 * frame.radius, 9)
    expect((frame.box.minX + frame.box.maxX) / 2).toBeCloseTo(20, 9)
    expect((frame.box.minY + frame.box.maxY) / 2).toBeCloseTo(-2, 9)
    const ring = textFrameRing(frame, 8)
    expect(ring).toHaveLength(32)
    for (const p of ring) expect(Math.hypot(p.x - 20, p.y + 2)).toBeCloseTo(frame.radius, 9)
    for (const c of corners) expect(Math.hypot(c.x - 20, c.y + 2)).toBeCloseTo(frame.radius - 1, 9)
  })

  it('a pill is as tall as the box frame, with round ends through the box corners', () => {
    const frame = textFrameGeometry(box, 'pill', 1)
    expect(frame.box.minY).toBe(-5)
    expect(frame.box.maxY).toBe(1)
    expect(frame.radius).toBe(3)
    // Each end's centre lies on the pill's axis, one radius inside its end.
    const right = { x: frame.box.maxX - 3, y: -2 }
    expect(Math.hypot(box.maxX - right.x, box.maxY - right.y)).toBeCloseTo(3, 9)
    expect(frame.box.maxX).toBeGreaterThan(box.maxX)
    expect(frame.box.minX + frame.box.maxX).toBeCloseTo(40, 9)
    // A text narrower than its height gets a circle of the pill's radius.
    const narrow = textFrameGeometry({ minX: 0, minY: -4, maxX: 1, maxY: 0 }, 'pill', 1)
    expect(narrow.box.maxX - narrow.box.minX).toBeCloseTo(6, 9)
  })

  it('finds where a horizontal leaves the frame', () => {
    const boxFrame = textFrameGeometry(box, 'box', 1)
    expect(textFrameEdgeX(boxFrame, 'left', -1)).toBe(9)
    expect(textFrameEdgeX(boxFrame, 'right', -1)).toBe(31)
    const circle = textFrameGeometry(box, 'circle', 1)
    expect(textFrameEdgeX(circle, 'right', -2)).toBeCloseTo(20 + circle.radius, 9)
    expect(textFrameEdgeX(circle, 'left', -2)).toBeCloseTo(20 - circle.radius, 9)
    // Off the middle the point stays on the circle.
    const x = textFrameEdgeX(circle, 'right', 0)
    expect(Math.hypot(x - 20, 2)).toBeCloseTo(circle.radius, 9)
    const pill = textFrameGeometry(box, 'pill', 1)
    expect(textFrameEdgeX(pill, 'right', -2)).toBeCloseTo(pill.box.maxX, 9)
    const px = textFrameEdgeX(pill, 'left', 0)
    expect(Math.hypot(px - (pill.box.minX + 3), 2)).toBeCloseTo(3, 9)
  })

  it('measures the distance from the outline: the corners around a circle or a pill lie outside', () => {
    const boxFrame = textFrameGeometry(box, 'box', 1)
    expect(textFrameDistance(boxFrame, { x: 20, y: -2 })).toBe(-3)
    expect(textFrameDistance(boxFrame, { x: 31, y: -2 })).toBe(0)
    expect(textFrameDistance(boxFrame, { x: 34, y: 5 })).toBeCloseTo(5, 9)
    const circle = textFrameGeometry(box, 'circle', 1)
    const r = circle.radius
    expect(textFrameDistance(circle, { x: 20, y: -2 })).toBeCloseTo(-r, 9)
    expect(textFrameDistance(circle, { x: 20 + r, y: -2 })).toBeCloseTo(0, 9)
    // A corner of the square around it.
    expect(textFrameDistance(circle, { x: circle.box.maxX, y: circle.box.maxY })).toBeCloseTo(
      r * (Math.SQRT2 - 1),
      9,
    )
    const pill = textFrameGeometry(box, 'pill', 1)
    expect(pill.radius).toBe(3)
    // On the straight top, at the tip of an end, and in the corner beside that end.
    expect(textFrameDistance(pill, { x: 20, y: pill.box.maxY })).toBeCloseTo(0, 9)
    expect(textFrameDistance(pill, { x: pill.box.minX, y: -2 })).toBeCloseTo(0, 9)
    expect(textFrameDistance(pill, { x: pill.box.minX, y: pill.box.minY })).toBeCloseTo(
      3 * (Math.SQRT2 - 1),
      9,
    )
    expect(textFrameDistance(pill, { x: 20, y: -2 })).toBe(-3)
    // The drawn ring lies on the outline it measures from.
    for (const frame of [boxFrame, circle, pill])
      for (const point of textFrameRing(frame))
        expect(textFrameDistance(frame, point)).toBeCloseTo(0, 9)
  })

  it('masks the frame, or the box plus the background margin without one', () => {
    const plain = layoutText(input({}))
    const m = ANNOTATION_TEXT.backgroundMarginMm
    expect(textMask(plain)).toEqual({
      box: {
        minX: plain.box.minX - m,
        minY: plain.box.minY - m,
        maxX: plain.box.maxX + m,
        maxY: plain.box.maxY + m,
      },
      radius: 0,
    })
    const framed = layoutText(input({ frame: 'circle' }))
    expect(textMask(framed)).toBe(framed.frame)
  })
})

describe('a family other than Inter (pdf-markup-type-fonts.md, TF-2)', () => {
  it('lays out Inter unchanged with the family absent or Inter', () => {
    const plain = layoutText(input({ text: 'Wall\nTYP', align: 'center' }))
    expect(layoutText(input({ text: 'Wall\nTYP', align: 'center', family: 'inter' }))).toEqual(
      plain,
    )
    expect(plain).not.toHaveProperty('family')
    expect(plain).not.toHaveProperty('pendingFamily')
  })

  it('lays out in Inter while the family loads, then in its own metrics', async () => {
    const inter = layoutText(input({ text: 'Wall' }))
    // Test files share the loaded tables: another may have loaded mono already.
    if (!fontMetricsIfLoaded('mono')) {
      const waiting = layoutText(input({ text: 'Wall', family: 'mono' }))
      expect(waiting.pendingFamily).toBe('mono')
      expect(waiting.lines).toEqual(inter.lines)
    }
    await loadFontMetrics('mono')
    const mono = layoutText(input({ text: 'Wall', family: 'mono' }))
    expect(mono.family).toBe('mono')
    expect(mono).not.toHaveProperty('pendingFamily')
    expect(mono.lines[0].widthMm).not.toBeCloseTo(inter.lines[0].widthMm, 3)
    // A monospaced face: every character as wide.
    expect(layoutText(input({ text: 'iiii', family: 'mono' })).lines[0].widthMm).toBeCloseTo(
      layoutText(input({ text: 'WWWW', family: 'mono' })).lines[0].widthMm,
      9,
    )
  })
})
