/**
 * The rich text keys of a `/FreeText`: `/RC` (rich text XHTML, ISO 32000-1 §12.7.3.4, in the subset
 * Acrobat writes), `/DS` (the default style string), the standard face `/DA` names and `/Q`. Pure
 * strings: `annotations.ts` writes them with pdf-lib.
 *
 * Choices (documented in the plan's as-built notes):
 * - `/DS`, `/DA` and `/Q` come from the first run (the first paragraph's, else the first run of any
 *   paragraph, else the whole-markup font) and the first paragraph.
 * - `/Q` has only left (0), centred (1) and right (2) in ISO 32000-1 and -2 (table 174 / 12.7.3.3):
 *   justify writes 0, and `/RC` and `/DS` carry `text-align:justify`.
 * - Every `<span>` carries its run's resolved style (not only what differs), so a viewer that does
 *   not inherit from `<body>` or `<p>` keeps the look.
 * - Superscript and subscript spans write the drawn (scaled) size with `vertical-align:super|sub`,
 *   as Acrobat does; a re-import divides by `ANNOTATION_TEXT.scriptScale`.
 * - `line-height` is written in points (the paragraph's line spacing times its first run's size):
 *   XFA rich text takes a measurement, not a unitless multiple.
 * - A list item is a paragraph whose first span is its marker as text (`•`, `◦`, `▪`, `1.`, `a.`,
 *   `i.`) and a space, with `margin-left` at the layout's text indent and a negative `text-indent`
 *   of one indent step, so the marker hangs where the layout draws it. The list structure itself
 *   does not survive in `/RC` (no list element Acrobat keeps); the re-import restores it from the
 *   leading marker.
 * - An empty paragraph is `<p …><br/></p>`.
 * - The XHTML is ASCII (other characters as numeric references), so `/RC` is a plain PDF string:
 *   pdf.js (and Firefox) parse `/RC` without decoding a UTF-16 text string.
 */
import { ANNOTATION_TEXT } from '../../config/editor-policy'
import { TEXT_FAMILY_METRIC_MATCH, TEXT_FONT_FILES } from '../../geometry/text-fonts'
import { listMarkerRun, listMarkers, type RichRun } from '../../model/rich-text'
import type {
  PdfFontFamily,
  PdfMarkupFont,
  PdfParagraph,
  PdfRichText,
  PdfTextAlign,
} from '../model/markup'
import { roundDecimals } from '../../units/numbers'

/** A run's look with every property resolved against the whole-markup font. */
export interface ResolvedRunStyle {
  family: PdfFontFamily
  sizePt: number
  bold: boolean
  italic: boolean
  underline: boolean
  strike: boolean
  color: string
  highlight?: string
  script?: 'super' | 'sub'
}

export function resolveRunStyle(
  run: RichRun<PdfFontFamily> | null | undefined,
  font: PdfMarkupFont,
): ResolvedRunStyle {
  return {
    family: run?.family ?? font.family,
    sizePt: run?.sizePt ?? font.sizePt,
    bold: run?.bold ?? font.bold,
    italic: run?.italic ?? font.italic,
    underline: run?.underline ?? font.underline,
    strike: run?.strike ?? font.strike,
    color: run?.color ?? font.color,
    ...(run?.highlight ? { highlight: run.highlight } : {}),
    ...(run?.script ? { script: run.script } : {}),
  }
}

/** The first run `/DS` and `/DA` describe: the first paragraph's, else any paragraph's. */
export function firstRunStyle(content: PdfRichText, font: PdfMarkupFont): ResolvedRunStyle {
  const run =
    content.paragraphs[0]?.runs[0] ?? content.paragraphs.find((p) => p.runs.length)?.runs[0]
  return resolveRunStyle(run, font)
}

/** The first paragraph's alignment. */
export const firstParagraphAlign = (content: PdfRichText, font: PdfMarkupFont): PdfTextAlign =>
  content.paragraphs[0]?.align ?? font.align

/** `/Q`: ISO 32000 has no justify, so a justified text quads left. */
export const FREE_TEXT_QUADDING: Readonly<Record<PdfTextAlign, 0 | 1 | 2>> = Object.freeze({
  left: 0,
  center: 1,
  right: 2,
  justify: 0,
})

type DaFaces = Readonly<
  Record<'regular' | 'bold' | 'italic' | 'boldItalic', { name: string; baseFont: string }>
>

const HELVETICA: DaFaces = Object.freeze({
  regular: { name: 'Helv', baseFont: 'Helvetica' },
  bold: { name: 'HeBo', baseFont: 'Helvetica-Bold' },
  italic: { name: 'HeOb', baseFont: 'Helvetica-Oblique' },
  boldItalic: { name: 'HeBO', baseFont: 'Helvetica-BoldOblique' },
})
const TIMES: DaFaces = Object.freeze({
  regular: { name: 'TiRo', baseFont: 'Times-Roman' },
  bold: { name: 'TiBo', baseFont: 'Times-Bold' },
  italic: { name: 'TiIt', baseFont: 'Times-Italic' },
  boldItalic: { name: 'TiBI', baseFont: 'Times-BoldItalic' },
})
const COURIER: DaFaces = Object.freeze({
  regular: { name: 'Cour', baseFont: 'Courier' },
  bold: { name: 'CoBo', baseFont: 'Courier-Bold' },
  italic: { name: 'CoOb', baseFont: 'Courier-Oblique' },
  boldItalic: { name: 'CoBO', baseFont: 'Courier-BoldOblique' },
})

/**
 * The standard faces a `/DA` names by family, weight and slant, with the resource names Acrobat
 * gives them in the AcroForm `/DR`: Helvetica for the sans families (Inter, Arimo, its narrow face,
 * Carlito, osifont), Times for the serif ones (Source Serif 4, Tinos, Caladea, Gelasio), Courier
 * for the monospaced ones (JetBrains Mono, Cousine).
 */
export const DA_FONTS: Readonly<Record<PdfFontFamily, DaFaces>> = Object.freeze({
  inter: HELVETICA,
  arimo: HELVETICA,
  'arimo-narrow': HELVETICA,
  carlito: HELVETICA,
  osifont: HELVETICA,
  serif: TIMES,
  tinos: TIMES,
  caladea: TIMES,
  gelasio: TIMES,
  mono: COURIER,
  cousine: COURIER,
})

export const daFontOf = (family: PdfFontFamily, bold: boolean, italic: boolean) =>
  DA_FONTS[family][bold ? (italic ? 'boldItalic' : 'bold') : italic ? 'italic' : 'regular']

/** The standard face a viewer without the family falls back to in `/DS` (beside the generic). */
const standardFallback = (family: PdfFontFamily): string =>
  DA_FONTS[family].regular.baseFont.replace(/-Roman$/, '')

const cssName = (name: string) => (/^[A-Za-z-]+$/.test(name) ? name : `'${name}'`)

/**
 * The names a family is listed under, in order: the bundled font's own name (what the appearance
 * stream embeds), then the face that was asked for (`fontName`) when there is one and it differs,
 * else the face whose widths the family matches (Arimo → Arial), so a viewer that has that face may
 * use it. The bundled font is never named as the face it stands in for; the second name is only a
 * fallback. Duplicates (case-insensitive) are dropped.
 */
function familyNames(family: PdfFontFamily, fontName?: string, ...more: string[]): string[] {
  const names = [
    TEXT_FONT_FILES[family].name,
    fontName?.trim() || TEXT_FAMILY_METRIC_MATCH[family],
    ...more,
    TEXT_FONT_FILES[family].generic,
  ]
  const seen = new Set<string>()
  return names.filter((name): name is string => {
    const key = name?.toLowerCase()
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** `font-family` of `/RC`: the family's own name, the requested or matched face, the generic. */
export const rcFontFamily = (family: PdfFontFamily, fontName?: string): string =>
  familyNames(family, fontName).map(cssName).join(',')

/** The family list of `/DS`: as `/RC`, with the standard face of `/DA` before the generic. */
export const dsFontFamily = (family: PdfFontFamily, fontName?: string): string =>
  familyNames(family, fontName, standardFallback(family)).map(cssName).join(',')

/** A number in CSS: at most two decimals, no trailing zeros. */
const n = (value: number): string => String(roundDecimals(value, 2))

/** `/DS`: the first run's face, size, weight, slant and colour and the first paragraph's alignment. */
export function freeTextDefaultStyle(content: PdfRichText, font: PdfMarkupFont): string {
  const run = firstRunStyle(content, font)
  return `font: ${dsFontFamily(run.family)} ${n(run.sizePt)}pt; font-weight:${run.bold ? 'bold' : 'normal'}; font-style:${run.italic ? 'italic' : 'normal'}; text-align:${firstParagraphAlign(content, font)}; color:${run.color}`
}

const XML_ENTITIES: Readonly<Record<string, string>> = Object.freeze({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
})

/**
 * Text as XML character data or a double-quoted attribute value, in ASCII: every character past
 * `~` and tab, line feed and carriage return as numeric references; characters XML 1.0 forbids are
 * dropped. Apostrophes stay (the family names quote with them inside `style="…"`). ASCII keeps
 * `/RC` a plain PDF string: pdf.js parses `/RC` without decoding a UTF-16 text string.
 */
export function escapeXml(text: string): string {
  let out = ''
  for (const char of text) {
    const code = char.codePointAt(0) as number
    if (XML_ENTITIES[char]) out += XML_ENTITIES[char]
    else if (code >= 0x20 && code <= 0x7e) out += char
    else if (code === 0x09 || code === 0x0a || code === 0x0d) out += `&#${code};`
    else if (code < 0x20 || code === 0x7f || code === 0xfffe || code === 0xffff) continue
    else if (code >= 0xd800 && code <= 0xdfff)
      continue // a lone surrogate
    else out += `&#x${code.toString(16).toUpperCase()};`
  }
  return out
}

/** The CSS of a span in the run's resolved style. */
function spanStyle(style: ResolvedRunStyle, text: string, decorated = true): string {
  const size = style.script ? style.sizePt * ANNOTATION_TEXT.scriptScale : style.sizePt
  const parts = [
    `font-family:${rcFontFamily(style.family)}`,
    `font-size:${n(size)}pt`,
    `font-weight:${style.bold ? 'bold' : 'normal'}`,
    `font-style:${style.italic ? 'italic' : 'normal'}`,
  ]
  const decorations = decorated
    ? [style.underline ? 'underline' : '', style.strike ? 'line-through' : ''].filter(Boolean)
    : []
  if (decorations.length) parts.push(`text-decoration:${decorations.join(' ')}`)
  parts.push(`color:${style.color}`)
  if (style.script && decorated) parts.push(`vertical-align:${style.script}`)
  if (style.highlight && decorated) parts.push(`background-color:${style.highlight}`)
  // XHTML collapses white space; Acrobat keeps it in a span marked `xfa-spacerun`.
  if (/ {2}|\t/.test(text)) parts.push('xfa-spacerun:yes')
  return parts.join(';')
}

function paragraphStyle(
  paragraph: PdfParagraph,
  font: PdfMarkupFont,
  indentStepPt: number,
): string {
  const first = resolveRunStyle(paragraph.runs[0], font)
  const parts = [
    `text-align:${paragraph.align ?? font.align}`,
    `line-height:${n((paragraph.lineSpacing ?? font.lineSpacing) * first.sizePt)}pt`,
  ]
  if (paragraph.spaceBeforePt) parts.push(`margin-top:${n(paragraph.spaceBeforePt)}pt`)
  if (paragraph.spaceAfterPt) parts.push(`margin-bottom:${n(paragraph.spaceAfterPt)}pt`)
  if (paragraph.list) {
    parts.push(`margin-left:${n((paragraph.list.level + 1) * indentStepPt)}pt`)
    parts.push(`text-indent:${n(-indentStepPt)}pt`)
  }
  return parts.join(';')
}

const XHTML_BODY =
  '<body xmlns="http://www.w3.org/1999/xhtml" xmlns:xfa="http://www.xfa.org/schema/xfa-data/1.0/" xfa:APIVersion="Acrobat:11.0.0" xfa:spec="2.0.2"'

/** `/RC`: the content as rich text XHTML (see the module notes). */
export function richTextXhtml(content: PdfRichText, font: PdfMarkupFont): string {
  const markers = listMarkers(content)
  const indentStepPt = ANNOTATION_TEXT.listIndentEm * font.sizePt
  const body = resolveRunStyle(null, font)
  let out = `<?xml version="1.0"?>${XHTML_BODY} style="font-size:${n(font.sizePt)}pt;text-align:${font.align};color:${font.color};font-weight:${body.bold ? 'bold' : 'normal'};font-style:${body.italic ? 'italic' : 'normal'};font-family:${rcFontFamily(font.family)};font-stretch:normal">`
  content.paragraphs.forEach((paragraph, index) => {
    out += `<p dir="ltr" style="${escapeXml(paragraphStyle(paragraph, font, indentStepPt))}">`
    const marker = markers[index]
    if (marker !== null && paragraph.list) {
      const text = `${marker} `
      // The whole text's emphasis, never the first run's (as the layout sets markers).
      const style = resolveRunStyle(listMarkerRun(paragraph.runs[0]), font)
      out += `<span style="${escapeXml(spanStyle({ ...style, script: undefined }, text, false))}">${escapeXml(text)}</span>`
    }
    if (!paragraph.runs.length) out += '<br/>'
    for (const run of paragraph.runs) {
      const style = resolveRunStyle(run, font)
      out += `<span style="${escapeXml(spanStyle(style, run.text))}">${escapeXml(run.text)}</span>`
    }
    out += '</p>'
  })
  return `${out}</body>`
}
