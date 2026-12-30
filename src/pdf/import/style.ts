/**
 * An imported annotation's look in our terms (our export table in reverse): colors, opacity, border
 * width and dash, line ends, the font of text boxes and callouts (`/DS`, `/DA`, `/Q`) and the plain
 * text of `/RC`.
 */
import { notePopupTint } from '../model/note'
import type { PdfRawAnnotation } from '../../integrations/pdf/annotations'
import type { PdfLinePattern } from '../../model/sketch'
import { familyOfCss } from '../../ui/rich-text-html'
import { familyForFontName } from '../../geometry/text-font-choice'
import { DEFAULT_TEXT_FAMILY } from '../../geometry/text-fonts'
import { MM_PER_POINT } from '../../units/paper'
import {
  DEFAULT_TEXT_LINE_SPACING,
  defaultMarkupStyle,
  type PdfFontFamily,
  type PdfLineEnd,
  type PdfMarkupFont,
  type PdfMarkupKind,
  type PdfMarkupStyle,
  type PdfTextAlign,
  takesFillPattern,
} from '../model/markup'
import type { PdfMeasureEndMark } from '../model/measurement'
import { bluebeamHatchOf } from './hatch'

/** `/LE` names as our line ends (the reversed arrows and `/Butt` as their nearest). */
const LINE_END_OF_NAME: Readonly<Record<string, PdfLineEnd>> = Object.freeze({
  None: 'none',
  OpenArrow: 'open',
  ROpenArrow: 'open',
  ClosedArrow: 'closed',
  RClosedArrow: 'closed',
  Circle: 'circle',
  Square: 'square',
  Diamond: 'diamond',
  Slash: 'slash',
  Butt: 'slash',
})

export const lineEndOf = (name: string | undefined): PdfLineEnd =>
  (name !== undefined && LINE_END_OF_NAME[name]) || 'none'

/** `/LE` names as a dimension's end marks (our export writes the reverse). */
const END_MARK_OF_NAME: Readonly<Record<string, PdfMeasureEndMark>> = Object.freeze({
  None: 'none',
  OpenArrow: 'arrow',
  ClosedArrow: 'arrow',
  ROpenArrow: 'arrow',
  RClosedArrow: 'arrow',
  Slash: 'tick',
  Butt: 'tick',
  Circle: 'dot',
  Square: 'dot',
  Diamond: 'dot',
})

/** The end mark of a dimension's `/LE`, or null when the annotation names none. */
export function endMarkOf(raw: PdfRawAnnotation): PdfMeasureEndMark | null {
  const name = raw.lineEnds?.at(-1)
  return name === undefined ? null : (END_MARK_OF_NAME[name] ?? null)
}

/**
 * The line pattern closest to a `/BS /D` dash in mm: none is solid; four or more values dash-dot;
 * otherwise by the dash's length against the line width and the gap (as `markupDashMm` draws them).
 */
export function linePatternOf(dashMm: readonly number[] | null, widthMm: number): PdfLinePattern {
  const dash = (dashMm ?? []).filter((v) => Number.isFinite(v) && v >= 0)
  if (!dash.length || dash.every((v) => v === 0)) return 'solid'
  if (dash.length >= 4) return 'dash-dot'
  const on = dash[0]
  const off = dash[1] ?? dash[0]
  const unit = Math.max(widthMm, MM_PER_POINT)
  if (on <= 1.5 * unit) return 'dotted'
  return on / Math.max(off, 1e-9) >= 1.6 ? 'dashed' : 'hidden'
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 1))

/** The markup style of `kind` from the annotation (the kind's default for what it does not say). */
export function styleOf(raw: PdfRawAnnotation, kind: PdfMarkupKind, userUnit = 1): PdfMarkupStyle {
  const style = defaultMarkupStyle(kind)
  style.strokeColor = raw.strokeColor
  style.fillColor = raw.interiorColor
  // A Bluebeam hatch with a drafting equivalent; others keep their appearance (`extra.ts`).
  const hatch = takesFillPattern(kind) ? bluebeamHatchOf(raw, userUnit) : null
  if (hatch) style.fillPattern = hatch
  // `/CA` is the line's, `/FillOpacity` the fill's; absent, the fill is `/CA`.
  style.opacity = clamp01(raw.opacity)
  style.fillOpacity = clamp01(raw.fillOpacity ?? raw.opacity)
  if (raw.border) {
    style.lineWidthMm = Math.max(0, raw.border.widthMm)
    style.linePattern =
      raw.border.style === 'D' ? linePatternOf(raw.border.dashMm, style.lineWidthMm) : 'solid'
  } else if (kind === 'text-box' || kind === 'callout') style.lineWidthMm = MM_PER_POINT
  if (kind === 'text-markup' || kind === 'highlighter') style.fillColor = null
  // The highlighter is always solid; the pen keeps its dash.
  if (kind === 'highlighter') style.linePattern = 'solid'
  // A note's text is black unless `/DS` or `/DA` says otherwise: its color is the icon's (N4).
  if (style.font) style.font = fontOf(raw, kind === 'note' ? null : style.strokeColor, userUnit)
  if (kind === 'note') style.popupColor = notePopupTint(style.strokeColor)
  return style
}

/** CSS-like `prop: value` pairs of `/DS`, lower-case names. */
function cssDeclarations(text: string | null): Map<string, string> {
  const map = new Map<string, string>()
  for (const part of (text ?? '').split(';')) {
    const at = part.indexOf(':')
    if (at < 0) continue
    map.set(part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim())
  }
  return map
}

/** A CSS color (`#rgb`, `#rrggbb`, `rgb(r, g, b)`) as `#rrggbb`, or null. */
function cssColor(value: string | undefined): string | null {
  if (!value) return null
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})\b/i.exec(value.trim())
  if (hex) {
    const digits = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join('') : hex[1]
    return `#${digits.toLowerCase()}`
  }
  const rgb = /rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/i.exec(value)
  if (!rgb) return null
  return `#${rgb
    .slice(1, 4)
    .map((v) => Math.min(255, Number(v)).toString(16).padStart(2, '0'))
    .join('')}`
}

/** The fill color an operator string sets (`r g b rg`, `g g`, `c m y k k`), as `#rrggbb`. */
function daColor(da: string | null): string | null {
  if (!da) return null
  const toHex = (rgb: number[]) =>
    `#${rgb
      .map((v) =>
        Math.round(Math.min(1, Math.max(0, v)) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')}`
  const rg = /([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+rg\b/.exec(da)
  if (rg) return toHex(rg.slice(1, 4).map(Number))
  const k = /([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+k\b/.exec(da)
  if (k) {
    const [c, m, y, black] = k.slice(1, 5).map(Number)
    return toHex([(1 - c) * (1 - black), (1 - m) * (1 - black), (1 - y) * (1 - black)])
  }
  const g = /([\d.]+)\s+g\b/.exec(da)
  return g ? toHex([Number(g[1]), Number(g[1]), Number(g[1])]) : null
}

const ALIGN_OF_QUADDING: readonly PdfTextAlign[] = ['left', 'center', 'right']

/**
 * `/DA` names of the standard fonts' resources as Acrobat writes them (`/Helv`, `/TiRo`, `/Cour`
 * and their bold and italic faces) and the family with the same widths, so imported text breaks
 * lines where the viewer that wrote it did.
 */
const STANDARD_RESOURCE_FAMILIES: ReadonlyMap<string, PdfFontFamily> = new Map([
  ...['helv', 'hebo', 'heob', 'hebi'].map((name) => [name, 'arimo'] as const),
  ...['tiro', 'tibo', 'tiit', 'tibi'].map((name) => [name, 'tinos'] as const),
  ...['cour', 'cobo', 'coob', 'cobi', 'coit'].map((name) => [name, 'cousine'] as const),
])

/** `/DA` standard font names (`/Cour`, `/TiRo`, `/Helv`) and other names as a bundled family. */
function familyOfFontName(name: string): PdfFontFamily {
  return STANDARD_RESOURCE_FAMILIES.get(name.toLowerCase()) ?? familyForFontName(name)
}

/** The family of `/DS`: `font-family`, else the names of the `font` shorthand, else `/DA`'s font. */
function familyOf(css: Map<string, string>, shorthand: string, fontName: string): PdfFontFamily {
  const family = css.get('font-family')
  if (family) return familyOfCss(family)
  const names = shorthand
    .split(/\s+/)
    .filter(
      (word) => word && !/^([\d.]+(pt|px|in|mm|%)?|bold|italic|oblique|normal|\d00)$/i.test(word),
    )
    .join(' ')
  if (names) return familyOfCss(names)
  return fontName ? familyOfFontName(fontName) : DEFAULT_TEXT_FAMILY
}

/**
 * The font of a text box or callout: size, weight and slant from `/DS` (Bluebeam's
 * `font: Arial 12pt; font-weight:bold; color:#FF0000; text-align:left`), else from `/DA`'s `Tf`
 * and its font name; color from `/DS`, `/DA`, the border color, else black; alignment from `/Q`,
 * else `/DS`; family (the bundled family the name draws as, FNT3) and underline or strikethrough from `/DS`, else
 * `/DA`'s font name; the shared layout's line spacing.
 */
export function fontOf(
  raw: PdfRawAnnotation,
  strokeColor: string | null,
  userUnit = 1,
): PdfMarkupFont {
  const css = cssDeclarations(raw.defaultStyle)
  const shorthand = css.get('font') ?? ''
  const sizeText =
    /([\d.]+)\s*pt\b/i.exec(css.get('font-size') ?? '') ?? /([\d.]+)\s*pt\b/i.exec(shorthand)
  const tf = /\/(\S+)\s+([\d.]+)\s+Tf\b/.exec(raw.defaultAppearance ?? '')
  let sizePt = sizeText ? Number(sizeText[1]) : tf ? Number(tf[2]) * userUnit : 10
  if (!(sizePt > 0) || !Number.isFinite(sizePt)) sizePt = 10
  const weight = css.get('font-weight') ?? ''
  const fontName = tf?.[1] ?? ''
  const bold =
    /bold/i.test(weight) ||
    Number(weight) >= 600 ||
    /\bbold\b/i.test(shorthand) ||
    /bold|bd\b|HeBo|HeBO/i.test(fontName)
  const italic =
    /italic|oblique/i.test(css.get('font-style') ?? '') ||
    /\b(italic|oblique)\b/i.test(shorthand) ||
    /italic|oblique|HeOb|HeBO/i.test(fontName)
  const quadding = raw.quadding
  const cssAlign = css.get('text-align')?.toLowerCase()
  const align: PdfTextAlign =
    quadding !== null && ALIGN_OF_QUADDING[quadding]
      ? ALIGN_OF_QUADDING[quadding]
      : cssAlign === 'center' || cssAlign === 'right'
        ? cssAlign
        : 'left'
  const decoration = (css.get('text-decoration') ?? '').toLowerCase()
  return {
    family: familyOf(css, shorthand, fontName),
    sizePt: Math.round(sizePt * 100) / 100,
    bold,
    italic,
    underline: decoration.includes('underline'),
    strike: decoration.includes('line-through'),
    color: cssColor(css.get('color')) ?? daColor(raw.defaultAppearance) ?? strokeColor ?? '#000000',
    align,
    lineSpacing: DEFAULT_TEXT_LINE_SPACING,
  }
}

const ENTITIES: Readonly<Record<string, string>> = Object.freeze({
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
})

/**
 * The plain text of `/RC` (XHTML): paragraphs and line breaks as new lines, tags dropped, entities
 * decoded. For an annotation whose `/Contents` is empty.
 */
export function richTextPlain(rc: string): string {
  return rc
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
      if (entity[0] === '#')
        return String.fromCodePoint(
          entity[1] === 'x' || entity[1] === 'X'
            ? Number.parseInt(entity.slice(2), 16)
            : Number(entity.slice(1)),
        )
      return ENTITIES[entity.toLowerCase()] ?? whole
    })
    .replace(/\n+$/, '')
}

/** The text an annotation shows: `/Contents`, else the plain text of `/RC`, else ''. */
export function annotationText(raw: PdfRawAnnotation): string {
  if (raw.contents?.trim()) return raw.contents
  return raw.richText ? richTextPlain(raw.richText) : ''
}
