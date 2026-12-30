import { FRACTION_LABEL } from '../config/editor-policy'
import type { FractionFormat } from '../model/fraction-format'
import { faceLineMetrics, fontMetricsIfLoaded, type TextFamily } from './text-fonts'
import {
  layoutText,
  measureTextMm,
  textFrameGeometry,
  textUnderlineRule,
  type TextLayout,
  type TextLayoutInput,
  type TextLine,
  type TextRule,
  type TextFace,
} from './text-layout'

/**
 * The cap height over one em of `family`'s `face` (its digits stand that tall; what AutoCAD's text
 * height measures), from the family's metrics table. Inter, and a family whose table has not loaded
 * (the layout's own fallback), keep `FRACTION_LABEL.digitHeight`: Inter's 0.727, its table 0.7275
 * rounded, so Inter's output stays as it was.
 */
export function textCapHeightRatio(family: TextFamily | undefined, face: TextFace): number {
  const table = family && family !== 'inter' ? fontMetricsIfLoaded(family) : undefined
  return table ? faceLineMetrics(table, face).capHeight : FRACTION_LABEL.digitHeight
}

/** Where a label's stacked fraction stands: a line of its text and the `n/d` characters in it. */
export interface FractionSpan {
  /** Index of the line (`\n`-separated) holding the fraction. */
  line: number
  /** First character of the numerator in that line. */
  start: number
  /** Just past the denominator's last character. */
  end: number
}

/** Every `n/d` of `text` between `from` and `to`, as offsets in `text`. */
export function fractionSpansIn(
  text: string,
  from = 0,
  to = text.length,
): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = []
  for (const match of text.slice(from, to).matchAll(/\d+\/\d+/g)) {
    const start = from + match.index
    spans.push({ start, end: start + match[0].length })
  }
  return spans
}

/**
 * The layout of a dimension label: one centred line in the regular face around the insertion point,
 * in paper mm at `heightMm`. With a stacked `format` the label's first fraction (`1/2` in `7′-10
 * 1/2″` or `R 7 ft 10 1/2 in`) is drawn as AutoCAD does (`layoutStackedFraction`). A label without
 * a fraction, and every `inline` label, is the plain line of `layoutText`. Screen, hit testing and
 * sketch dimensions all lay labels out here.
 */
export function layoutDimensionLabel(
  text: string,
  heightMm: number,
  format: FractionFormat,
): TextLayout {
  const [first] = text.includes('\n') ? [] : fractionSpansIn(text)
  return layoutStackedFraction(
    {
      text,
      heightMm,
      weight: 'regular',
      italic: false,
      align: 'center',
      anchor: 'middle',
    },
    first ? [{ line: 0, ...first }] : [],
    format,
  )
}

/** A fraction of one line to stack: its characters and digits. */
interface LineFraction {
  start: number
  end: number
  numerator: string
  denominator: string
}

/**
 * `input` laid out by `layoutText`, with the fractions at `spans` drawn as AutoCAD does: their
 * digits at `FRACTION_LABEL.scale` of the text height, one above the other with a bar between
 * (`horizontal`) or raised and lowered on either side of a slash (`diagonal`). A stack is centred on
 * the digits of the main text, and its line is aligned again as the input asks. Every other line is
 * as `layoutText` lays it out. It is the plain layout with `inline`, with a wrap width (whose lines
 * are not the text's) or where no span holds an `n/d`.
 *
 * The runs come back as the layout's `lines` (each with its own `heightMm` where it is smaller) and
 * the bars as `rules`, so the text writers draw them like any text.
 */
export function layoutStackedFraction(
  input: TextLayoutInput,
  spans: readonly FractionSpan[],
  format: FractionFormat,
): TextLayout {
  // Underlines are added below, along each line as finally drawn.
  const { underline, ...rest } = input
  const plain = layoutText(rest)
  const underlined = (layout: TextLayout, segments: readonly [number, number, number][]) => {
    if (!underline || !segments.length) return layout
    const bars = segments.map(([x1, x2, y]) => textUnderlineRule(x1, x2, y, layout))
    return { ...layout, rules: [...(layout.rules ?? []), ...bars] }
  }
  const lineSegments = (lines: readonly TextLine[]) =>
    lines.flatMap((line): [number, number, number][] =>
      line.text.trim() ? [[line.x, line.x + line.widthMm, line.y]] : [],
    )
  if (format === 'inline' || !spans.length || input.widthMm !== undefined)
    return underlined(plain, lineSegments(plain.lines))
  const byLine = new Map<number, LineFraction[]>()
  for (const span of spans) {
    const line = plain.lines[span.line]
    const match = line && /^(\d+)\/(\d+)$/.exec(line.text.slice(span.start, span.end))
    if (!match) continue
    const list = byLine.get(span.line) ?? []
    list.push({ start: span.start, end: span.end, numerator: match[1], denominator: match[2] })
    byLine.set(span.line, list)
  }
  if (!byLine.size) return underlined(plain, lineSegments(plain.lines))

  const { heightMm } = input
  // A width factor scales every advance and horizontal spacing; heights stay.
  const wf = plain.widthFactor ?? 1
  const smallMm = heightMm * FRACTION_LABEL.scale
  const width = (run: string, runHeightMm = heightMm) =>
    measureTextMm(run, plain.face, runHeightMm, plain.family) * wf
  const capRatio = textCapHeightRatio(plain.family, plain.face)
  const digitMm = heightMm * capRatio
  const smallDigitMm = smallMm * capRatio
  const lines: TextLine[] = []
  const rules: TextRule[] = []
  const segments: [number, number, number][] = []
  let { minY, maxY } = plain.box
  let minX = Infinity
  let maxX = -Infinity

  plain.lines.forEach((line, index) => {
    const fractions = byLine.get(index)
    if (!fractions) {
      lines.push(line)
      segments.push(...lineSegments([line]))
      minX = Math.min(minX, line.x)
      maxX = Math.max(maxX, line.x + line.widthMm)
      return
    }
    const baseline = line.y
    const runs: TextLine[] = []
    const lineRules: TextRule[] = []
    let x = 0
    const run = (runText: string, runHeightMm: number, at: number, y: number) => {
      const widthMm = width(runText, runHeightMm)
      runs.push({
        text: runText,
        widthMm,
        x: at,
        y,
        ...(runHeightMm === heightMm ? {} : { heightMm: runHeightMm }),
      })
      return widthMm
    }
    /**
     * Text between fractions: after one it keeps its leading space (`1/2 in`; a mark follows the
     * fraction directly, `1/2″`), before one it ends a gap short of the stack.
     */
    const text = (segment: string, afterFraction: boolean, beforeFraction: boolean) => {
      let body = segment
      if (afterFraction) {
        const lead = body.length - body.trimStart().length
        x += width(body.slice(0, lead))
        body = body.slice(lead)
      }
      if (beforeFraction) body = body.trimEnd()
      if (!body) return
      x += run(body, heightMm, x, baseline)
      if (beforeFraction) x += heightMm * FRACTION_LABEL.gap * wf
    }
    const stack = ({ numerator, denominator }: LineFraction) => {
      const numeratorWidth = width(numerator, smallMm)
      const denominatorWidth = width(denominator, smallMm)
      if (format === 'horizontal') {
        const stackWidth =
          Math.max(numeratorWidth, denominatorWidth) +
          2 * heightMm * FRACTION_LABEL.ruleOverhang * wf
        const middle = baseline + digitMm / 2
        const thicknessMm = heightMm * FRACTION_LABEL.ruleThickness
        const offset = thicknessMm / 2 + heightMm * FRACTION_LABEL.ruleClearance
        run(numerator, smallMm, x + (stackWidth - numeratorWidth) / 2, middle + offset)
        run(
          denominator,
          smallMm,
          x + (stackWidth - denominatorWidth) / 2,
          middle - offset - smallDigitMm,
        )
        lineRules.push({ x1: x, x2: x + stackWidth, y: middle, thicknessMm })
        maxY = Math.max(maxY, middle + offset + smallDigitMm)
        minY = Math.min(minY, middle - offset - smallDigitMm)
        x += stackWidth
      } else {
        const tuck = heightMm * FRACTION_LABEL.diagonalTuck * wf
        // The numerator's top on the main digits' top, the denominator on the baseline.
        x += run(numerator, smallMm, x, baseline + digitMm - smallDigitMm) - tuck
        x += run('/', heightMm, x, baseline) - tuck
        x += run(denominator, smallMm, x, baseline)
      }
    }

    let cursor = 0
    for (const fraction of [...fractions].sort((p, q) => p.start - q.start)) {
      if (fraction.start < cursor) continue
      text(line.text.slice(cursor, fraction.start), cursor > 0, true)
      stack(fraction)
      cursor = fraction.end
    }
    text(line.text.slice(cursor).trimEnd(), true, false)

    // The line aligned again at its new width, as `layoutText` aligns every line.
    const shift = input.align === 'left' ? 0 : input.align === 'center' ? -x / 2 : -x
    for (const r of runs) r.x += shift
    for (const rule of lineRules) {
      rule.x1 += shift
      rule.x2 += shift
    }
    lines.push(...runs)
    rules.push(...lineRules)
    // The stacked line spans its whole advance (a bar's overhang too).
    minX = Math.min(minX, shift)
    maxX = Math.max(maxX, shift + x)
    if (x > 0) segments.push([shift, shift + x, baseline])
  })

  const box = { minX, minY, maxX, maxY }
  const { rules: _plainRules, ...base } = plain
  const layout: TextLayout = { ...base, lines, box, ...(rules.length ? { rules } : {}) }
  if (input.frame && input.frame !== 'none')
    layout.frame = textFrameGeometry(box, input.frame, input.frameMarginMm)
  return underlined(layout, segments)
}

/** Width and height of a dimension label's box in paper mm at `heightMm`. */
export function dimensionLabelSizeMm(
  text: string,
  heightMm: number,
  format: FractionFormat,
): { widthMm: number; heightMm: number } {
  const { box } = layoutDimensionLabel(text, heightMm, format)
  return { widthMm: box.maxX - box.minX, heightMm: box.maxY - box.minY }
}
