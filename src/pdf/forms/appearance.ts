/**
 * The appearance builder of owned form fields (`FA-b`): one function per widget,
 * `formWidgetAppearance`, gives the draw list of the widget with a value (`appearance-paint.ts`),
 * which Auxx paints into its page images and which export writes as the widget's `/AP` stream
 * (`appearance-pdf.ts`), so the app and other viewers see one picture.
 *
 * - **Kinds:** text (one line, multiline, comb, password), checkbox and radio button (on: the mark
 *   of the widget's check style), dropdown (the chosen option's label), list box (its options,
 *   the chosen ones highlighted), signature (the empty box), push button (its label, centred).
 * - **Style:** fill, border (solid, dashed, beveled, inset, underline; only with a border color
 *   and a width), font (Helvetica, Times, Courier, Inter), auto or fixed size, text color and the
 *   field's alignment. A radio button's frame is round, as Acrobat draws new ones.
 * - **Auto size** fits one line in the box's height (at most `AUTO_FONT_MAX_PT`, B2's editor rule)
 *   and shrinks a one-line text to the box's width; multiline and list boxes take the height rule.
 * - **Rotation** (`/MK /R`) is not drawn here: the list is in the widget's own form space, and
 *   `formAppearanceMatrix` (the stream's `/Matrix`) and `formWidgetToPage` turn it onto the page.
 * - **Formatted values:** `formatValue` (FA27, filled by `FA-f`) turns a text field's or a
 *   dropdown's value into what is shown; values are saved unformatted.
 *
 * Widths are the standard fonts' AFM widths (Helvetica, Times-Roman, Courier) and the bundled
 * Inter's metrics, so alignment, comb cells and wrapping match what the PDF draws.
 */
import { measureTextMm } from '../../geometry/text-layout'
import { MM_PER_POINT } from '../../units/paper'
import type { PdfFormValue } from '../model/form'
import type {
  PdfFormBox,
  PdfFormCheckStyle,
  PdfFormFieldRecord,
  PdfFormFont,
  PdfFormTextAlign,
  PdfFormWidgetRecord,
  PdfFormWidgetRotation,
  PdfFormWidgetStyle,
} from '../model/owned-form'
import {
  type FormAffine,
  type FormDrawItem,
  type FormDrawList,
  type FormPathStep,
  fittedImageRect,
} from './appearance-paint'
import {
  AUTO_FONT_MAX_PT,
  FIELD_LINE_HEIGHT,
  FIELD_PADDING_PT,
  formValueChecked,
  formValueChoices,
  formValueRadio,
  formValueText,
} from './field-values'

/** Presentation constants of drawn fields; none changes saved data. */
export const FORM_APPEARANCE = Object.freeze({
  /** The smallest auto font size, pt. */
  autoFontMinPt: 4,
  /** A list box's chosen rows (Acrobat's). */
  listHighlight: '#99c1da',
  /** Dash of a dashed border, pt (`/BS /D [3]`). */
  dashPt: 3,
  /** A beveled border's light side, and its dark side's share of the fill. */
  bevelLight: '#ffffff',
  bevelDarkShare: 0.5,
  /** An inset border's two sides (Acrobat's grays). */
  insetDark: '#808080',
  insetLight: '#bfbfbf',
  /** The ascent and the cap middle of a line, in font sizes (vertical placement). */
  ascent: 0.9,
  capMiddle: 0.35,
  /** A mark's side in the inner box's smaller side. */
  markShare: 0.8,
  /** The password character. */
  passwordChar: '*',
})

/** Turns a value's text into what a field shows (FA27); `FA-f` gives the formats. */
export type FormValueFormatter = (field: PdfFormFieldRecord, text: string) => string

export interface FormAppearanceOptions {
  /** FA27: a text field's or dropdown's shown text. */
  formatValue?: FormValueFormatter
  /** Checkboxes and radio buttons: draw this state whatever the value (export's `/On`, `/Off`). */
  state?: 'on' | 'off'
  /** Leave the value out (the field being typed in, B2's rule: its editor covers it). */
  hideValue?: boolean
}

// ---------------------------------------------------------------------------------------------
// Widths

/** Helvetica AFM widths of ASCII 32 to 126, per 1000 em. */
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667,
  611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500,
  222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
]
/** Times-Roman AFM widths of ASCII 32 to 126, per 1000 em. */
const TIMES = [
  250, 333, 408, 500, 500, 833, 778, 180, 333, 333, 500, 564, 250, 333, 250, 278, 500, 500, 500,
  500, 500, 500, 500, 500, 500, 500, 278, 278, 564, 564, 564, 444, 921, 722, 667, 667, 722, 611,
  556, 722, 722, 333, 389, 722, 611, 889, 722, 722, 556, 722, 667, 556, 611, 722, 722, 944, 722,
  722, 611, 333, 278, 333, 469, 500, 333, 444, 500, 444, 500, 444, 333, 500, 500, 278, 278, 500,
  278, 778, 500, 500, 500, 500, 333, 389, 278, 500, 500, 722, 500, 500, 444, 480, 200, 480, 541,
]
const AVERAGE: Readonly<Record<'helvetica' | 'times', number>> = { helvetica: 556, times: 500 }

/** The width of `text` in `font` at `sizePt`, pt. */
export function formTextWidthPt(font: PdfFormFont, text: string, sizePt: number): number {
  if (!text) return 0
  if (font === 'inter') return measureTextMm(text, 'regular', 1) * sizePt
  if (font === 'courier') return [...text].length * 0.6 * sizePt
  const table = font === 'times' ? TIMES : HELVETICA
  let units = 0
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    units += code >= 32 && code <= 126 ? table[code - 32] : AVERAGE[font]
  }
  return (units / 1000) * sizePt
}

// ---------------------------------------------------------------------------------------------
// Geometry

const PT_PER_MM = 1 / MM_PER_POINT

/** The widget's form space size, pt: along its text and across it (`/MK /R` turns a quarter). */
export function formWidgetSizePt(widget: Pick<PdfFormWidgetRecord, 'box' | 'rotation'>): {
  width: number
  height: number
} {
  const w = (widget.box.maxX - widget.box.minX) * PT_PER_MM
  const h = (widget.box.maxY - widget.box.minY) * PT_PER_MM
  return widget.rotation === 90 || widget.rotation === 270
    ? { width: h, height: w }
    : { width: w, height: h }
}

/**
 * The appearance stream's `/Matrix` for a widget turned by `rotation` whose form space is
 * `width` × `height` pt: it maps the `/BBox` `[0 0 width height]` onto the widget's `/Rect`
 * (from its lower-left corner), its text running along the turn (counter-clockwise).
 */
export function formAppearanceMatrix(
  rotation: PdfFormWidgetRotation,
  width: number,
  height: number,
): FormAffine {
  switch (rotation) {
    case 90:
      return [0, 1, -1, 0, height, 0]
    case 180:
      return [-1, 0, 0, -1, width, height]
    case 270:
      return [0, -1, 1, 0, 0, width]
    default:
      return [1, 0, 0, 1, 0, 0]
  }
}

/** Form space (pt) → page mm of `widget`. */
export function formWidgetToPage(
  widget: Pick<PdfFormWidgetRecord, 'box' | 'rotation'>,
  list: Pick<FormDrawList, 'width' | 'height'>,
): FormAffine {
  const m = formAppearanceMatrix(widget.rotation, list.width, list.height)
  const s = MM_PER_POINT
  return [
    m[0] * s,
    m[1] * s,
    m[2] * s,
    m[3] * s,
    widget.box.minX + m[4] * s,
    widget.box.minY + m[5] * s,
  ]
}

const rectPath = (x: number, y: number, w: number, h: number): FormPathStep[] => [
  { op: 'M', x, y },
  { op: 'L', x: x + w, y },
  { op: 'L', x: x + w, y: y + h },
  { op: 'L', x, y: y + h },
  { op: 'Z' },
]

/** A circle as four cubic Béziers. */
function circlePath(cx: number, cy: number, r: number): FormPathStep[] {
  const k = 0.5522847498 * r
  return [
    { op: 'M', x: cx + r, y: cy },
    { op: 'C', x1: cx + r, y1: cy + k, x2: cx + k, y2: cy + r, x: cx, y: cy + r },
    { op: 'C', x1: cx - k, y1: cy + r, x2: cx - r, y2: cy + k, x: cx - r, y: cy },
    { op: 'C', x1: cx - r, y1: cy - k, x2: cx - k, y2: cy - r, x: cx, y: cy - r },
    { op: 'C', x1: cx + k, y1: cy - r, x2: cx + r, y2: cy - k, x: cx + r, y: cy },
    { op: 'Z' },
  ]
}

const polygon = (points: readonly (readonly [number, number])[]): FormPathStep[] => [
  ...points.map(([x, y], i) => ({ op: i ? ('L' as const) : ('M' as const), x, y })),
  { op: 'Z' },
]

/** `#rrggbb` times `share` (a darker shade). */
function darker(color: string, share: number): string {
  const n = Number.parseInt(color.slice(1), 16)
  const part = (shift: number) =>
    Math.round(((n >> shift) & 255) * share)
      .toString(16)
      .padStart(2, '0')
  return `#${part(16)}${part(8)}${part(0)}`
}

// ---------------------------------------------------------------------------------------------
// The frame

/** The border width drawn (0 without a border color). */
const borderWidthOf = (style: PdfFormWidgetStyle): number =>
  style.borderColor && style.borderWidth > 0 ? style.borderWidth : 0

/** The inset of the content from the edge, pt (twice the border for beveled and inset). */
function contentInset(style: PdfFormWidgetStyle): number {
  const border = borderWidthOf(style)
  return style.borderStyle === 'beveled' || style.borderStyle === 'inset' ? 2 * border : border
}

/** Background and border of a box (a circle for radio buttons). */
function frameItems(
  style: PdfFormWidgetStyle,
  width: number,
  height: number,
  round: boolean,
): FormDrawItem[] {
  const items: FormDrawItem[] = []
  const border = borderWidthOf(style)
  if (round) {
    const r = Math.min(width, height) / 2
    const cx = width / 2
    const cy = height / 2
    if (style.fillColor)
      items.push({ kind: 'path', path: circlePath(cx, cy, r), fill: style.fillColor })
    if (border && style.borderColor) {
      const stroke = {
        kind: 'path' as const,
        path: circlePath(cx, cy, Math.max(0, r - border / 2)),
        stroke: style.borderColor,
        lineWidth: border,
      }
      items.push(
        style.borderStyle === 'dashed' ? { ...stroke, dash: [FORM_APPEARANCE.dashPt] } : stroke,
      )
    }
    return items
  }
  if (style.fillColor)
    items.push({ kind: 'path', path: rectPath(0, 0, width, height), fill: style.fillColor })
  if (!border || !style.borderColor) return items
  const half = border / 2
  if (style.borderStyle === 'underline') {
    items.push({
      kind: 'path',
      path: [
        { op: 'M', x: 0, y: half },
        { op: 'L', x: width, y: half },
      ],
      stroke: style.borderColor,
      lineWidth: border,
    })
    return items
  }
  items.push({
    kind: 'path',
    path: rectPath(half, half, width - border, height - border),
    stroke: style.borderColor,
    lineWidth: border,
    ...(style.borderStyle === 'dashed' ? { dash: [FORM_APPEARANCE.dashPt] } : {}),
  })
  if (style.borderStyle === 'beveled' || style.borderStyle === 'inset') {
    const b = border
    const light =
      style.borderStyle === 'beveled' ? FORM_APPEARANCE.bevelLight : FORM_APPEARANCE.insetDark
    const dark =
      style.borderStyle === 'beveled'
        ? darker(style.fillColor ?? '#c0c0c0', FORM_APPEARANCE.bevelDarkShare)
        : FORM_APPEARANCE.insetLight
    // Upper-left band, then lower-right band, inside the border.
    items.push({
      kind: 'path',
      path: polygon([
        [b, b],
        [b, height - b],
        [width - b, height - b],
        [width - 2 * b, height - 2 * b],
        [2 * b, height - 2 * b],
        [2 * b, 2 * b],
      ]),
      fill: light,
    })
    items.push({
      kind: 'path',
      path: polygon([
        [width - b, height - b],
        [width - b, b],
        [b, b],
        [2 * b, 2 * b],
        [width - 2 * b, 2 * b],
        [width - 2 * b, height - 2 * b],
      ]),
      fill: dark,
    })
  }
  return items
}

// ---------------------------------------------------------------------------------------------
// Marks

/** The mark of a checkbox or radio button in a `side` square at `x`, `y`. */
export function formMarkItems(
  style: PdfFormCheckStyle,
  x: number,
  y: number,
  side: number,
  color: string,
): FormDrawItem[] {
  const at = (u: number, v: number) => [x + u * side, y + v * side] as const
  const width = side * 0.14
  switch (style) {
    case 'check':
      return [
        {
          kind: 'path',
          path: polygon([at(0.12, 0.52), at(0.38, 0.22), at(0.9, 0.82)]).slice(0, 3),
          stroke: color,
          lineWidth: width,
        },
      ]
    case 'cross':
      return [
        {
          kind: 'path',
          path: [
            { op: 'M', x: at(0.18, 0.18)[0], y: at(0.18, 0.18)[1] },
            { op: 'L', x: at(0.82, 0.82)[0], y: at(0.82, 0.82)[1] },
            { op: 'M', x: at(0.18, 0.82)[0], y: at(0.18, 0.82)[1] },
            { op: 'L', x: at(0.82, 0.18)[0], y: at(0.82, 0.18)[1] },
          ],
          stroke: color,
          lineWidth: width,
        },
      ]
    case 'circle':
      return [
        { kind: 'path', path: circlePath(x + side / 2, y + side / 2, side * 0.3), fill: color },
      ]
    case 'square':
      return [
        { kind: 'path', path: rectPath(...at(0.22, 0.22), side * 0.56, side * 0.56), fill: color },
      ]
    case 'diamond':
      return [
        {
          kind: 'path',
          path: polygon([at(0.5, 0.1), at(0.9, 0.5), at(0.5, 0.9), at(0.1, 0.5)]),
          fill: color,
        },
      ]
    case 'star': {
      const points: (readonly [number, number])[] = []
      for (let i = 0; i < 10; i++) {
        const r = i % 2 ? 0.19 : 0.45
        const a = Math.PI / 2 + (i * Math.PI) / 5
        points.push(at(0.5 + r * Math.cos(a), 0.47 + r * Math.sin(a)))
      }
      return [{ kind: 'path', path: polygon(points), fill: color }]
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Text

const lineHeight = (size: number) => size * FIELD_LINE_HEIGHT

/** The font size drawn: the style's, or for auto the size that fits one line (and the width). */
function fontSizeFor(
  style: PdfFormWidgetStyle,
  innerHeight: number,
  fitWidth?: { text: string; width: number },
): number {
  if (style.fontSize !== 'auto') return style.fontSize
  let size = Math.min(AUTO_FONT_MAX_PT, innerHeight / FIELD_LINE_HEIGHT)
  if (fitWidth?.text) {
    const wide = formTextWidthPt(style.font, fitWidth.text, size)
    if (wide > fitWidth.width && wide > 0) size *= fitWidth.width / wide
  }
  return Math.max(FORM_APPEARANCE.autoFontMinPt, size)
}

/** `text` wrapped at spaces to `width` (a word wider than the width breaks at it). */
export function wrapFormText(
  text: string,
  font: PdfFormFont,
  size: number,
  width: number,
): string[] {
  const lines: string[] = []
  for (const paragraph of text.split(/\r\n|\r|\n/)) {
    let line = ''
    for (const word of paragraph.split(' ')) {
      const next = line ? `${line} ${word}` : word
      if (!line || formTextWidthPt(font, next, size) <= width) {
        line = next
        // A single word wider than the line breaks at the width.
        while (formTextWidthPt(font, line, size) > width && [...line].length > 1) {
          let head = ''
          for (const char of line) {
            if (head && formTextWidthPt(font, head + char, size) > width) break
            head += char
          }
          lines.push(head)
          line = line.slice(head.length)
        }
        continue
      }
      lines.push(line)
      line = word
    }
    lines.push(line)
  }
  return lines
}

const alignedX = (
  align: PdfFormTextAlign,
  textWidth: number,
  left: number,
  right: number,
): number =>
  align === 'center' ? (left + right - textWidth) / 2 : align === 'right' ? right - textWidth : left

/** The text items of a one-line or multiline text in the inner box, clipped to it. */
function textItems(
  style: PdfFormWidgetStyle,
  text: string,
  width: number,
  height: number,
  inset: number,
  options: { align: PdfFormTextAlign; multiline?: boolean; comb?: number; vertical?: 'center' },
): FormDrawItem[] {
  const inner = { x: inset, y: inset, width: width - 2 * inset, height: height - 2 * inset }
  if (!(inner.width > 0 && inner.height > 0)) return []
  const pad = FIELD_PADDING_PT
  const items: FormDrawItem[] = []
  const color = style.textColor
  const font = style.font
  if (options.comb && options.comb > 0) {
    const cell = width / options.comb
    const size = fontSizeFor(style, inner.height)
    const baseline = height / 2 - size * FORM_APPEARANCE.capMiddle
    if (style.borderColor && style.borderWidth > 0 && style.borderStyle !== 'underline')
      for (let i = 1; i < options.comb; i++)
        items.push({
          kind: 'path',
          path: [
            { op: 'M', x: i * cell, y: inset },
            { op: 'L', x: i * cell, y: height - inset },
          ],
          stroke: style.borderColor,
          lineWidth: style.borderWidth,
        })
    ;[...text].slice(0, options.comb).forEach((char, i) => {
      const w = formTextWidthPt(font, char, size)
      items.push({
        kind: 'text',
        text: char,
        x: i * cell + (cell - w) / 2,
        y: baseline,
        font,
        size,
        color,
      })
    })
    return [
      ...items.filter((item) => item.kind === 'path'),
      clip(
        inner,
        items.filter((i) => i.kind === 'text'),
      ),
    ]
  }
  const left = inset + pad
  const right = width - inset - pad
  if (options.multiline) {
    const size = fontSizeFor(style, Math.max(0, inner.height - 2 * pad))
    const lines = wrapFormText(text, font, size, Math.max(1, right - left))
    let baseline = height - inset - pad - size * FORM_APPEARANCE.ascent
    for (const line of lines) {
      if (line)
        items.push({
          kind: 'text',
          text: line,
          x: alignedX(options.align, formTextWidthPt(font, line, size), left, right),
          y: baseline,
          font,
          size,
          color,
        })
      baseline -= lineHeight(size)
    }
    return [clip(inner, items)]
  }
  const size = fontSizeFor(
    style,
    inner.height - 2 * pad > 0 ? inner.height - 2 * pad : inner.height,
    {
      text,
      width: right - left,
    },
  )
  if (!text) return []
  const textWidth = formTextWidthPt(font, text, size)
  items.push({
    kind: 'text',
    text,
    x: alignedX(options.align, textWidth, left, right),
    y: height / 2 - size * FORM_APPEARANCE.capMiddle,
    font,
    size,
    color,
  })
  return [clip(inner, items)]
}

const clip = (
  rect: { x: number; y: number; width: number; height: number },
  items: FormDrawItem[],
): FormDrawItem => ({ kind: 'clip', ...rect, items })

/** The label a dropdown shows for its value (the option's label, else the typed text). */
function choiceLabel(field: PdfFormFieldRecord, value: string): string {
  return field.choice?.options.find((option) => option.value === value)?.label || value
}

/** A list box's rows from the top, the chosen ones highlighted. */
function listItems(
  field: PdfFormFieldRecord,
  style: PdfFormWidgetStyle,
  chosen: readonly string[],
  width: number,
  height: number,
  inset: number,
): FormDrawItem[] {
  const inner = { x: inset, y: inset, width: width - 2 * inset, height: height - 2 * inset }
  if (!(inner.width > 0 && inner.height > 0)) return []
  const pad = FIELD_PADDING_PT
  const size =
    style.fontSize === 'auto'
      ? Math.max(
          FORM_APPEARANCE.autoFontMinPt,
          Math.min(AUTO_FONT_MAX_PT, (inner.height - 2 * pad) / FIELD_LINE_HEIGHT),
        )
      : style.fontSize
  const row = lineHeight(size)
  const items: FormDrawItem[] = []
  let top = height - inset - pad
  for (const option of field.choice?.options ?? []) {
    if (top < inset) break
    if (chosen.includes(option.value))
      items.push({
        kind: 'path',
        path: rectPath(inset, top - row, inner.width, row),
        fill: FORM_APPEARANCE.listHighlight,
      })
    const label = option.label || option.value
    items.push({
      kind: 'text',
      text: label,
      x: alignedX(
        field.text?.align ?? 'left',
        formTextWidthPt(style.font, label, size),
        inset + pad,
        width - inset - pad,
      ),
      y: top - (row - size) / 2 - size * 0.8,
      font: style.font,
      size,
      color: style.textColor,
    })
    top -= row
  }
  return [clip(inner, items)]
}

// ---------------------------------------------------------------------------------------------
// The builder

/** The mark of a ZapfDingbats character in `/MK /CA` (Acrobat's check box styles). */
export const ZAPF_CHECK_STYLES: Readonly<Record<string, PdfFormCheckStyle>> = Object.freeze({
  '4': 'check',
  l: 'circle',
  '8': 'cross',
  u: 'diamond',
  n: 'square',
  H: 'star',
})

/** The ZapfDingbats character of a mark (`/MK /CA`, written by export). */
export const zapfCharacterOf = (style: PdfFormCheckStyle): string =>
  Object.keys(ZAPF_CHECK_STYLES).find((char) => ZAPF_CHECK_STYLES[char] === style) ?? '4'

/** The default mark of a kind (Acrobat: check for checkboxes, circle for radio buttons). */
export const defaultCheckStyle = (kind: PdfFormFieldRecord['kind']): PdfFormCheckStyle =>
  kind === 'radio' ? 'circle' : 'check'

/** Whether `widget` of `field` is on for `value` (a ticked checkbox, the chosen radio button). */
export function formWidgetOn(
  field: Pick<PdfFormFieldRecord, 'kind'>,
  widget: Pick<PdfFormWidgetRecord, 'onValue'>,
  value: PdfFormValue | null,
): boolean {
  if (field.kind === 'checkbox') return formValueChecked(value)
  if (field.kind === 'radio') {
    const chosen = formValueRadio(value)
    return chosen !== null && chosen === widget.onValue
  }
  return false
}

/**
 * The appearance of `widget` of `field` showing `value` (null: the field's empty look), in the
 * widget's form space (module notes).
 */
export function formWidgetAppearance(
  field: PdfFormFieldRecord,
  widget: PdfFormWidgetRecord,
  value: PdfFormValue | null,
  options: FormAppearanceOptions = {},
): FormDrawList {
  const { width, height } = formWidgetSizePt(widget)
  const style = widget.style
  const round = field.kind === 'radio'
  const items = frameItems(style, width, height, round)
  const inset = contentInset(style)
  const list: FormDrawList = { width, height, items }
  if (!(width > 0 && height > 0)) return { width, height, items: [] }
  switch (field.kind) {
    case 'checkbox':
    case 'radio': {
      const on = options.state ? options.state === 'on' : formWidgetOn(field, widget, value)
      if (!on || options.hideValue) break
      const inner = Math.min(width, height) - 2 * inset
      const side = Math.max(0, inner * FORM_APPEARANCE.markShare)
      items.push(
        ...formMarkItems(
          style.checkStyle ?? defaultCheckStyle(field.kind),
          (width - side) / 2,
          (height - side) / 2,
          side,
          style.textColor,
        ),
      )
      break
    }
    case 'text': {
      if (options.hideValue) break
      let text = formValueText(value)
      if (text && options.formatValue) text = options.formatValue(field, text)
      const t = field.text
      if (t?.password) text = FORM_APPEARANCE.passwordChar.repeat([...text].length)
      const comb = t?.comb && t.maxLength && !t.multiline && !t.password ? t.maxLength : undefined
      items.push(
        ...textItems(style, text, width, height, inset, {
          align: t?.align ?? 'left',
          multiline: !!t?.multiline,
          ...(comb ? { comb } : {}),
        }),
      )
      break
    }
    case 'dropdown': {
      if (options.hideValue) break
      let text = choiceLabel(field, formValueText(value))
      if (text && options.formatValue) text = options.formatValue(field, text)
      items.push(
        ...textItems(style, text, width, height, inset, { align: field.text?.align ?? 'left' }),
      )
      break
    }
    case 'listbox':
      items.push(
        ...listItems(
          field,
          style,
          options.hideValue ? [] : formValueChoices(value),
          width,
          height,
          inset,
        ),
      )
      break
    case 'button': {
      // FA28: the image under the label ("label over icon"), fitted inside the border.
      const assetId = field.button?.imageAssetId
      if (assetId)
        items.push({
          kind: 'image',
          assetId,
          x: inset,
          y: inset,
          width: Math.max(0, width - 2 * inset),
          height: Math.max(0, height - 2 * inset),
        })
      const label = field.button?.label ?? ''
      if (label) items.push(...textItems(style, label, width, height, inset, { align: 'center' }))
      break
    }
    default:
      break
  }
  return list
}

/** The resource names of the fonts in `/DR` and the appearances' `/Resources` (Acrobat's). */
export const FORM_FONT_RESOURCES: Readonly<Record<PdfFormFont, string>> = Object.freeze({
  helvetica: 'Helv',
  times: 'TiRo',
  courier: 'Cour',
  inter: 'Inter',
})

const num = (n: number) => {
  const r = Math.round(n * 1000) / 1000
  return Object.is(r, -0) ? '0' : String(r)
}

/** `#rrggbb` as PDF RGB components. */
export function formColorComponents(color: string): [number, number, number] {
  const n = Number.parseInt(color.slice(1), 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

/** The widget's `/DA` (`/Helv 0 Tf 0 0 0 rg`; size 0 is auto). */
export function formWidgetDa(
  style: Pick<PdfFormWidgetStyle, 'font' | 'fontSize' | 'textColor'>,
): string {
  const size = style.fontSize === 'auto' ? 0 : style.fontSize
  const [r, g, b] = formColorComponents(style.textColor)
  return `/${FORM_FONT_RESOURCES[style.font]} ${num(size)} Tf ${num(r)} ${num(g)} ${num(b)} rg`
}

/**
 * A text item's encoding in the stream: the resource name of the font that draws it and the shown
 * bytes as a hex string body (`<…>` without the brackets).
 */
export type FormTextEncoder = (font: PdfFormFont, text: string) => { resource: string; hex: string }

/**
 * The content stream of `list` (its operators, form space), with every text item encoded by
 * `encode`; `resources` lists the font resource names used. Text fields' and choices' content is
 * wrapped in `/Tx BMC … EMC`, as Acrobat writes it (`marked`).
 */
export function formAppearanceContent(
  list: FormDrawList,
  encode: FormTextEncoder,
  marked = false,
  /** A button image's XObject resource name (FA28), or null to leave it out. */
  image?: (assetId: string) => { resource: string; width: number; height: number } | null,
): { content: string; resources: Set<string> } {
  const out: string[] = []
  const resources = new Set<string>()
  const color = (c: string, op: 'rg' | 'RG') => {
    const [r, g, b] = formColorComponents(c)
    return `${num(r)} ${num(g)} ${num(b)} ${op}`
  }
  const path = (steps: readonly FormPathStep[]) => {
    for (const s of steps)
      if (s.op === 'M') out.push(`${num(s.x)} ${num(s.y)} m`)
      else if (s.op === 'L') out.push(`${num(s.x)} ${num(s.y)} l`)
      else if (s.op === 'C')
        out.push(`${num(s.x1)} ${num(s.y1)} ${num(s.x2)} ${num(s.y2)} ${num(s.x)} ${num(s.y)} c`)
      else out.push('h')
  }
  const write = (items: readonly FormDrawItem[]) => {
    for (const item of items) {
      if (item.kind === 'path') {
        const stroke = !!item.stroke && (item.lineWidth ?? 1) > 0
        if (!item.fill && !stroke) continue
        out.push('q')
        if (item.fill) out.push(color(item.fill, 'rg'))
        if (stroke && item.stroke) {
          out.push(color(item.stroke, 'RG'), `${num(item.lineWidth ?? 1)} w`)
          if (item.dash?.length) out.push(`[${item.dash.map(num).join(' ')}] 0 d`)
        }
        path(item.path)
        out.push(item.fill && stroke ? 'B' : item.fill ? 'f' : 'S', 'Q')
      } else if (item.kind === 'text') {
        if (!item.text) continue
        const { resource, hex } = encode(item.font, item.text)
        resources.add(resource)
        out.push(
          'BT',
          `/${resource} ${num(item.size)} Tf`,
          color(item.color, 'rg'),
          `${num(item.x)} ${num(item.y)} Td`,
          `<${hex}> Tj`,
          'ET',
        )
      } else if (item.kind === 'image') {
        const xobject = image?.(item.assetId)
        if (!xobject) continue
        const at = fittedImageRect(item, xobject.width, xobject.height)
        if (!(at.width > 0 && at.height > 0)) continue
        out.push(
          'q',
          `${num(at.width)} 0 0 ${num(at.height)} ${num(at.x)} ${num(at.y)} cm`,
          `/${xobject.resource} Do`,
          'Q',
        )
      } else {
        out.push('q', `${num(item.x)} ${num(item.y)} ${num(item.width)} ${num(item.height)} re W n`)
        write(item.items)
        out.push('Q')
      }
    }
  }
  if (marked) out.push('/Tx BMC')
  write(list.items)
  if (marked) out.push('EMC')
  return { content: out.join('\n'), resources }
}

/** The page box (mm) of a draw list placed by `toPage` (its four corners' bounds). */
export function placedFormBox(list: FormDrawList, toPage: FormAffine): PdfFormBox {
  const xs: number[] = []
  const ys: number[] = []
  for (const [u, v] of [
    [0, 0],
    [list.width, 0],
    [0, list.height],
    [list.width, list.height],
  ]) {
    xs.push(toPage[0] * u + toPage[2] * v + toPage[4])
    ys.push(toPage[1] * u + toPage[3] * v + toPage[5])
  }
  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  }
}
