/**
 * Rich text as PDF drawing operators, shared by the PDF app's appearance streams and the sheet PDF
 * (first written for the PDF app). Glyph runs are drawn as `TJ` arrays kerned as the layout
 * measured them, superscript and subscript are raised by `Ts`, and highlights, underline,
 * strikethrough and list bullets are filled rectangles and circles. Each app wraps the operators in
 * its own container: the PDF app in an annotation's appearance stream (adding `/RC`, `/DA` and
 * `/DS`), the builder in a sheet page's content.
 *
 * Fonts come from the caller (`RichTextPdfFontOf`, one face key at a time); `embedded-fonts.ts`
 * embeds each face once per document as a subset.
 */
import {
  PDFName,
  PDFNumber,
  PDFOperator,
  type PDFContext,
  type PDFFont,
  type PDFObject,
} from 'pdf-lib'
import type { RichGlyphRun, RichTextLayout } from '../../geometry/rich-text-layout'
import { fontMetricsIfLoaded, type TextFaceKey } from '../../geometry/text-fonts'
import { decodeKerning } from '../../geometry/text-layout'
import { pdfEncodableText } from './embedded-fonts'
import type { Point2 } from '../../geometry/vec2'

/** The embedded font of one face (a subset embedded once per document by the caller). */
export type RichTextPdfFontOf = (faceKey: TextFaceKey) => Promise<PDFFont>

/** Where a layout's box-local millimetres land in the PDF's user space. */
export interface RichTextPdfPlacement {
  /** The layout's origin (its box corner) in user space units. */
  origin: Point2
  /** The box's turn, counterclockwise. */
  rotationRad: number
  /** User space units per layout millimetre. */
  unitsPerMm: number
}

/** The operators of a rich text layout and the font resources they name (`F0…Fn`). */
export interface RichTextPdfOps {
  ops: PDFOperator[]
  fonts: Record<string, PDFObject>
}

/** `#rrggbb` → 0–1 channels. */
export function pdfRgbOf(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.slice(1, 7), 16)
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255]
}

/** A number as written in operators: four decimals. */
export const pdfRound = (value: number) => Math.round(value * 1e4) / 1e4

type OperatorArg = Parameters<typeof PDFOperator.of>[1] extends (infer A)[] | undefined ? A : never

/** A PDF operator whose number operands are written with four decimals (`pdfRound`). */
export const pdfOp = (name: string, ...args: (number | OperatorArg)[]) =>
  PDFOperator.of(
    name as never,
    args.map((a) => (typeof a === 'number' ? PDFNumber.of(pdfRound(a)) : a)),
  )

/** Kerning pairs of one face, font units, decoded once per metrics table. */
const kerningCache = new Map<TextFaceKey, { table: object; pairs: Map<string, number> }>()

function kerningOf(run: RichGlyphRun): { pairs: Map<string, number>; unitsPerEm: number } | null {
  const table = fontMetricsIfLoaded(run.family)
  if (!table) return null
  let cached = kerningCache.get(run.faceKey)
  if (!cached || cached.table !== table) {
    cached = { table, pairs: decodeKerning(table.faces[run.face].kerning) }
    kerningCache.set(run.faceKey, cached)
  }
  return { pairs: cached.pairs, unitsPerEm: table.unitsPerEm }
}

/**
 * A glyph run's `TJ` array: its characters encoded in `font`, split where the metrics table kerns
 * a pair, with the pair's adjustment between them, so the drawn advances are the layout's.
 */
function kernedText(run: RichGlyphRun, font: PDFFont): PDFObject[] {
  const kerning = kerningOf(run)
  const items: PDFObject[] = []
  let segment = ''
  let previous: string | undefined
  for (const char of run.text) {
    const kern = previous !== undefined ? (kerning?.pairs.get(previous + char) ?? 0) : 0
    if (kern !== 0 && kerning) {
      items.push(font.encodeText(pdfEncodableText(segment)))
      items.push(PDFNumber.of(pdfRound((-kern * 1000) / kerning.unitsPerEm)))
      segment = ''
    }
    segment += char
    previous = char
  }
  if (segment) items.push(font.encodeText(pdfEncodableText(segment)))
  return items
}

/** The four cubic quarter arcs of a circle, as path operators. */
function circleOps(cx: number, cy: number, r: number): PDFOperator[] {
  const k = (4 / 3) * Math.tan(Math.PI / 8) * r
  return [
    pdfOp('m', cx + r, cy),
    pdfOp('c', cx + r, cy + k, cx + k, cy + r, cx, cy + r),
    pdfOp('c', cx - k, cy + r, cx - r, cy + k, cx - r, cy),
    pdfOp('c', cx - r, cy - k, cx - k, cy - r, cx, cy - r),
    pdfOp('c', cx + k, cy - r, cx + r, cy - k, cx + r, cy),
    pdfOp('h'),
  ]
}

/**
 * The operators that draw a rich text layout, and its font resources (`F0…Fn`, one per face used,
 * asked of `fontOf` in order of first use). The layout's box-local millimetres are mapped to user
 * space by one `cm` (`placement`: the box's corner, turn and scale); a Fixed box clips to its inner
 * rectangle (`re W n`); highlights are filled before the text; each line is one `BT … ET` switching
 * face, size and colour per glyph run, with superscript and subscript raised by `Ts` from the
 * line's baseline; underline, strikethrough and list bullets are filled (a circle bullet stroked)
 * after the text. The whole is wrapped in `q … Q`. Null when nothing is drawn.
 */
export async function richTextPdfOps(
  context: PDFContext,
  layout: RichTextLayout,
  placement: RichTextPdfPlacement,
  fontOf: RichTextPdfFontOf,
): Promise<RichTextPdfOps | null> {
  if (!layout.glyphRuns.length && !layout.decorations.length) return null
  const op = pdfOp
  const round = pdfRound
  const ops: PDFOperator[] = []
  const fonts: Record<string, PDFObject> = {}
  const names = new Map<TextFaceKey, { name: string; font: PDFFont }>()
  for (const run of layout.glyphRuns) {
    if (names.has(run.faceKey)) continue
    const font = await fontOf(run.faceKey)
    const name = `F${names.size}`
    names.set(run.faceKey, { name, font })
    fonts[name] = font.ref
  }
  const o = placement.origin
  const u = placement.unitsPerMm
  const c = Math.cos(placement.rotationRad)
  const s = Math.sin(placement.rotationRad)
  const fine = (v: number) => PDFNumber.of(Math.round(v * 1e6) / 1e6)
  ops.push(
    op('q'),
    PDFOperator.of('cm' as never, [c * u, s * u, -s * u, c * u, o.x, o.y].map(fine)),
  )
  const { clip } = layout
  if (clip) {
    ops.push(
      op('re', clip.minX, clip.minY, clip.maxX - clip.minX, clip.maxY - clip.minY),
      op('W'),
      op('n'),
    )
  }
  let fill = ''
  const setFill = (color: string) => {
    if (color === fill) return
    fill = color
    ops.push(op('rg', ...pdfRgbOf(color)))
  }
  for (const deco of layout.decorations) {
    if (deco.kind !== 'highlight') continue
    const { box } = deco
    setFill(deco.color)
    ops.push(op('re', box.minX, box.minY, box.maxX - box.minX, box.maxY - box.minY), op('f'))
  }
  const byLine = new Map<number, RichGlyphRun[]>()
  for (const run of layout.glyphRuns) {
    const list = byLine.get(run.line)
    if (list) list.push(run)
    else byLine.set(run.line, [run])
  }
  let rise = Number.NaN
  for (const [lineIndex, runs] of byLine) {
    const baseline = layout.lines[lineIndex]?.baselineY ?? runs[0].baselineY
    ops.push(op('BT'))
    let current = ''
    let size = -1
    for (const run of runs) {
      const { name, font } = names.get(run.faceKey) as {
        name: string
        font: PDFFont
      }
      if (name !== current || run.sizeMm !== size) {
        ops.push(op('Tf', PDFName.of(name), run.sizeMm))
        current = name
        size = run.sizeMm
      }
      setFill(run.color)
      const runRise = round(run.baselineY - baseline)
      if (runRise !== rise) {
        ops.push(op('Ts', runRise))
        rise = runRise
      }
      // A width factor squeezes or stretches the glyphs along the line (the layout's advances are
      // already scaled, so the run ends where `widthMm` says).
      ops.push(op('Tm', run.scaleX ?? 1, 0, 0, 1, run.x, baseline))
      ops.push(PDFOperator.of('TJ' as never, [context.obj(kernedText(run, font))]))
    }
    ops.push(op('ET'))
  }
  for (const deco of layout.decorations) {
    if (deco.kind === 'highlight') continue
    setFill(deco.color)
    if (deco.kind === 'bullet') {
      const { center, sizeMm, penMm, shape } = deco
      if (shape === 'square')
        ops.push(op('re', center.x - sizeMm / 2, center.y - sizeMm / 2, sizeMm, sizeMm), op('f'))
      else if (shape === 'disc') ops.push(...circleOps(center.x, center.y, sizeMm / 2), op('f'))
      else
        ops.push(
          op('w', penMm),
          op('RG', ...pdfRgbOf(deco.color)),
          ...circleOps(center.x, center.y, sizeMm / 2),
          op('S'),
        )
    } else
      ops.push(
        op('re', deco.x1, deco.y - deco.thicknessMm / 2, deco.x2 - deco.x1, deco.thicknessMm),
        op('f'),
      )
  }
  ops.push(op('Q'))
  return { ops, fonts }
}
