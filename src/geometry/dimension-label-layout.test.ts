import { describe, expect, it } from 'vitest'
import { FRACTION_LABEL } from '../config/editor-policy'
import {
  dimensionLabelSizeMm,
  layoutDimensionLabel,
  layoutStackedFraction,
} from './dimension-label-layout'
import { faceLineMetrics, loadFontMetrics, type TextFamily } from './text-fonts'
import { layoutText, measureTextMm } from './text-layout'

const H = 2.5
const plain = (text: string) =>
  layoutText({
    text,
    heightMm: H,
    weight: 'regular',
    italic: false,
    align: 'center',
    anchor: 'middle',
  })

describe('dimension label layout (FD02, FD03, FD07)', () => {
  it('inline labels, whole values and metric labels are the plain centred line', () => {
    expect(layoutDimensionLabel('7′-10 1/2″', H, 'inline')).toEqual(plain('7′-10 1/2″'))
    for (const format of ['diagonal', 'horizontal'] as const) {
      expect(layoutDimensionLabel('7′-10″', H, format)).toEqual(plain('7′-10″'))
      expect(layoutDimensionLabel('3708 mm', H, format)).toEqual(plain('3708 mm'))
      expect(layoutDimensionLabel('45.5°', H, format)).toEqual(plain('45.5°'))
    }
  })

  it('horizontal: small digits above and below a bar centred on the main digits', () => {
    const layout = layoutDimensionLabel('7′-10 1/2″', H, 'horizontal')
    const [head, numerator, denominator, tail] = layout.lines
    expect(layout.lines.map((line) => line.text)).toEqual(['7′-10', '1', '2', '″'])
    const small = H * FRACTION_LABEL.scale
    expect(head.heightMm).toBeUndefined()
    expect(tail.heightMm).toBeUndefined()
    expect(numerator.heightMm).toBeCloseTo(small, 9)
    expect(denominator.heightMm).toBeCloseTo(small, 9)
    // Main text on the plain line's baseline.
    expect(head.y).toBeCloseTo(plain('7').lines[0].y, 9)
    expect(tail.y).toBeCloseTo(head.y, 9)

    const [rule] = layout.rules!
    expect(rule.y).toBeCloseTo(head.y + (H * FRACTION_LABEL.digitHeight) / 2, 9)
    expect(rule.thicknessMm).toBeCloseTo(H * FRACTION_LABEL.ruleThickness, 9)
    // Numerator sits above the bar, the denominator's digits end below it.
    expect(numerator.y).toBeGreaterThan(rule.y + rule.thicknessMm / 2)
    expect(denominator.y + small * FRACTION_LABEL.digitHeight).toBeLessThan(
      rule.y - rule.thicknessMm / 2,
    )
    // Both centred on the bar, which starts a gap after the whole number.
    const centre = (rule.x1 + rule.x2) / 2
    expect(numerator.x + numerator.widthMm / 2).toBeCloseTo(centre, 9)
    expect(denominator.x + denominator.widthMm / 2).toBeCloseTo(centre, 9)
    expect(rule.x1).toBeCloseTo(head.x + head.widthMm + H * FRACTION_LABEL.gap, 9)
    expect(tail.x).toBeCloseTo(rule.x2, 9)
    // The whole label is centred on the insertion point and the box holds every run.
    expect(layout.box.minX).toBeCloseTo(-layout.box.maxX, 9)
    expect(head.x).toBeCloseTo(layout.box.minX, 9)
    expect(tail.x + tail.widthMm).toBeCloseTo(layout.box.maxX, 9)
    expect(layout.box.maxY).toBeGreaterThanOrEqual(numerator.y + small * FRACTION_LABEL.digitHeight)
    expect(layout.box.minY).toBeLessThanOrEqual(denominator.y)
  })

  it('horizontal: the bar spans the wider of numerator and denominator', () => {
    const layout = layoutDimensionLabel('0′-0 15/16″', H, 'horizontal')
    const [, numerator, denominator] = layout.lines
    const [rule] = layout.rules!
    const small = H * FRACTION_LABEL.scale
    expect(numerator.text).toBe('15')
    expect(denominator.text).toBe('16')
    const widest = Math.max(
      measureTextMm('15', 'regular', small),
      measureTextMm('16', 'regular', small),
    )
    expect(rule.x2 - rule.x1).toBeCloseTo(widest + 2 * H * FRACTION_LABEL.ruleOverhang, 9)
  })

  it('diagonal: raised numerator, full-height slash, denominator on the baseline, no bar', () => {
    const layout = layoutDimensionLabel('7′-10 1/2″', H, 'diagonal')
    const [head, numerator, slash, denominator, tail] = layout.lines
    expect(layout.lines.map((line) => line.text)).toEqual(['7′-10', '1', '/', '2', '″'])
    expect(layout.rules).toBeUndefined()
    const small = H * FRACTION_LABEL.scale
    expect(slash.heightMm).toBeUndefined()
    expect(slash.y).toBeCloseTo(head.y, 9)
    expect(denominator.y).toBeCloseTo(head.y, 9)
    // The numerator's top is the main digits' top.
    expect(numerator.y + small * FRACTION_LABEL.digitHeight).toBeCloseTo(
      head.y + H * FRACTION_LABEL.digitHeight,
      9,
    )
    expect(numerator.x).toBeLessThan(slash.x)
    expect(slash.x).toBeLessThan(denominator.x)
    expect(denominator.x + denominator.widthMm).toBeCloseTo(tail.x, 9)
    // One line of text: the box is as tall as the plain label's.
    expect(layout.box.maxY - layout.box.minY).toBeCloseTo(plain('7').lineHeightMm, 9)
  })

  it('keeps a prefix and a unit word around the fraction', () => {
    const radius = layoutDimensionLabel('R 1 ft 6 1/2 in', H, 'horizontal')
    expect(radius.lines.map((line) => line.text)).toEqual(['R 1 ft 6', '1', '2', 'in'])
    const [, , , tail] = radius.lines
    // The word keeps its space after the stack.
    expect(tail.x).toBeCloseTo(radius.rules![0].x2 + measureTextMm(' ', 'regular', H), 9)
  })

  it('reports the box size, which scales with the text height', () => {
    const size = dimensionLabelSizeMm('7′-10 1/2″', H, 'horizontal')
    const double = dimensionLabelSizeMm('7′-10 1/2″', 2 * H, 'horizontal')
    expect(double.widthMm).toBeCloseTo(2 * size.widthMm, 9)
    expect(double.heightMm).toBeCloseTo(2 * size.heightMm, 9)
    // A stacked label is narrower than the inline one: the digits are smaller.
    expect(size.widthMm).toBeLessThan(dimensionLabelSizeMm('7′-10 1/2″', H, 'inline').widthMm)
  })
})

describe('stacked fraction in a label of several lines', () => {
  const input = (text: string, align: 'left' | 'center' = 'center') =>
    ({
      text,
      heightMm: H,
      weight: 'bold',
      italic: false,
      align,
      anchor: 'bottom',
    }) as const

  it('stacks only the spanned line, in the label’s face, and aligns it again', () => {
    const text = '1/2 Gyp\nTYP 10 1/2″\nU.N.O.'
    const plainLayout = layoutText(input(text))
    const layout = layoutStackedFraction(
      input(text),
      [{ line: 1, start: 7, end: 10 }],
      'horizontal',
    )
    expect(layout.lines.map((line) => line.text)).toEqual([
      '1/2 Gyp',
      'TYP 10',
      '1',
      '2',
      '″',
      'U.N.O.',
    ])
    // The other lines are untouched; the stacked line keeps its baseline and is centred again.
    expect(layout.lines[0]).toEqual(plainLayout.lines[0])
    expect(layout.lines[5]).toEqual(plainLayout.lines[2])
    expect(layout.lines[1].y).toBeCloseTo(plainLayout.lines[1].y, 9)
    const [head, , , tail] = [layout.lines[1], layout.lines[2], layout.lines[3], layout.lines[4]]
    expect(head.x).toBeCloseTo(-(tail.x + tail.widthMm), 9)
    expect(head.widthMm).toBeCloseTo(measureTextMm('TYP 10', 'bold', H), 9)
    expect(layout.rules).toHaveLength(1)
    expect(layout.face).toBe('bold')
  })

  it('left-aligned: the stacked line starts at the insertion point', () => {
    const layout = layoutStackedFraction(
      input('10 1/2″', 'left'),
      [{ line: 0, start: 3, end: 6 }],
      'diagonal',
    )
    expect(layout.lines[0].x).toBe(0)
    expect(layout.box.minX).toBe(0)
  })

  it('is the plain layout inline, without spans, or where no span holds an n/d', () => {
    const text = 'TYP 10 1/2″'
    const plainLayout = layoutText(input(text))
    expect(layoutStackedFraction(input(text), [{ line: 0, start: 7, end: 10 }], 'inline')).toEqual(
      plainLayout,
    )
    expect(layoutStackedFraction(input(text), [], 'horizontal')).toEqual(plainLayout)
    expect(
      layoutStackedFraction(input(text), [{ line: 0, start: 0, end: 3 }], 'horizontal'),
    ).toEqual(plainLayout)
    expect(
      layoutStackedFraction(input(text), [{ line: 3, start: 7, end: 10 }], 'horizontal'),
    ).toEqual(plainLayout)
  })

  it('stacks several fractions of one line, each word keeping its space', () => {
    const text = '10 1/2 in / 3 3/4 in'
    const layout = layoutStackedFraction(
      input(text),
      [
        { line: 0, start: 14, end: 17 },
        { line: 0, start: 3, end: 6 },
      ],
      'horizontal',
    )
    expect(layout.lines.map((line) => line.text)).toEqual([
      '10',
      '1',
      '2',
      'in / 3',
      '3',
      '4',
      'in',
    ])
    const [first, second] = layout.rules!
    expect(layout.lines[3].x).toBeCloseTo(first.x2 + measureTextMm(' ', 'bold', H), 9)
    expect(second.x1).toBeCloseTo(
      layout.lines[3].x + layout.lines[3].widthMm + H * FRACTION_LABEL.gap,
      9,
    )
    // Centred as one line.
    expect(layout.box.minX).toBeCloseTo(-layout.box.maxX, 9)
  })

  it('stacks the digits at the drawn family’s cap height (FNT5)', async () => {
    const serif = await loadFontMetrics('serif')
    const riseOf = (family: TextFamily) => {
      const layout = layoutStackedFraction(
        { ...input('10 1/2″'), family },
        [{ line: 0, start: 3, end: 6 }],
        'horizontal',
      )
      return layout.rules![0].y - layout.lines[0].y
    }
    const serifCap = faceLineMetrics(serif, 'bold').capHeight
    expect(serifCap).not.toBeCloseTo(FRACTION_LABEL.digitHeight, 2)
    expect(riseOf('serif')).toBeCloseTo((H * serifCap) / 2, 9)
    expect(riseOf('inter')).toBeCloseTo((H * FRACTION_LABEL.digitHeight) / 2, 9)
  })
})
