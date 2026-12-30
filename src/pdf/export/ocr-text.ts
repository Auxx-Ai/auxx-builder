/**
 * Searchable PDF on Export: writes OCR text runs as an invisible render-mode-3 (`3 Tr`) content
 * stream appended to an exported PDF page without rewriting existing page content.
 */
import {
  type PDFDocument,
  type PDFFont,
  type PDFOperator,
  type PDFPage,
  StandardFonts,
  TextRenderingMode,
  beginText,
  endText,
  popGraphicsState,
  pushGraphicsState,
  setCharacterSqueeze,
  setFontAndSize,
  setTextMatrix,
  setTextRenderingMode,
  showText,
} from 'pdf-lib'
import type { PdfTextRun } from '../../integrations/pdf/text'
import { pageSpace, pdfLibPageFrame } from './page-space'

const MIN_FONT_SIZE_PT = 0.5
const MIN_HORIZONTAL_SCALE = 10
const MAX_HORIZONTAL_SCALE = 1000

const UNICODE_FALLBACKS: Readonly<Record<string, string>> = {
  '\t': ' ',
  '\n': ' ',
  '\r': ' ',
  '\u00a0': ' ',
  '\u2010': '-',
  '\u2011': '-',
  '\u2212': '-',
  '\u2032': "'",
  '\u2033': '"',
  '\u2205': '\u00d8', // ∅ -> Ø
  '\u2300': '\u00d8', // ⌀ -> Ø
  '\u03a6': '\u00d8', // Φ -> Ø
  '\u03c6': '\u00d8', // φ -> Ø
  '\u2264': '<=',
  '\u2265': '>=',
  '\u2260': '!=',
}

/**
 * Replaces characters outside `supported` (WinAnsi for StandardFonts) with ASCII/WinAnsi
 * equivalents or spaces so `font.encodeText` never throws on unusual OCR glyphs.
 */
export function sanitizeOcrTextForFont(text: string, supported: ReadonlySet<number>): string {
  let out = ''
  for (const ch of text) {
    const mapped = UNICODE_FALLBACKS[ch] ?? ch
    for (const part of mapped) {
      const code = part.codePointAt(0)
      if (code !== undefined && code >= 0x20 && supported.has(code)) out += part
      else out += ' '
    }
  }
  return out
}

/**
 * Appends an invisible (`3 Tr`) OCR text layer to `pdfPage` for all non-empty `runs`.
 *
 * Returns the number of runs written.
 */
export async function writeOcrTextLayer(
  pdfDoc: PDFDocument,
  pdfPage: PDFPage,
  runs: readonly PdfTextRun[],
  font?: PDFFont,
): Promise<number> {
  const nonEmpty = runs.filter((run) => run.text.trim().length > 0)
  if (nonEmpty.length === 0) return 0

  const activeFont = font ?? (await pdfDoc.embedFont(StandardFonts.Helvetica))
  const supported = new Set(activeFont.getCharacterSet())
  const space = pageSpace(pdfLibPageFrame(pdfPage))

  const prepared: {
    text: string
    fontSize: number
    tz: number
    matrix: [number, number, number, number, number, number]
  }[] = []

  for (const run of nonEmpty) {
    const sanitized = sanitizeOcrTextForFont(run.text, supported)
    if (sanitized.trim().length === 0) continue

    const startUser = space.toUser(run.startMm)
    const endUser = space.toUser(run.endMm)
    const dx = endUser.x - startUser.x
    const dy = endUser.y - startUser.y
    const targetWidth = Math.hypot(dx, dy)

    const upLenMm = Math.hypot(run.upMm.x, run.upMm.y)
    const fontSize = Math.max(upLenMm * space.unitsPerMm, MIN_FONT_SIZE_PT)

    let ux: number
    let uy: number
    if (targetWidth > 1e-6) {
      ux = dx / targetWidth
      uy = dy / targetWidth
    } else if (typeof run.angleDeg === 'number' && Number.isFinite(run.angleDeg)) {
      const rad = (run.angleDeg * Math.PI) / 180
      ux = Math.cos(rad)
      uy = Math.sin(rad)
    } else {
      ux = 1
      uy = 0
    }

    const vx = upLenMm > 1e-6 ? run.upMm.x / upLenMm : -uy
    const vy = upLenMm > 1e-6 ? run.upMm.y / upLenMm : ux

    const naturalWidth = activeFont.widthOfTextAtSize(sanitized, fontSize)
    const rawTz =
      naturalWidth > 1e-6 && targetWidth > 1e-6 ? (targetWidth / naturalWidth) * 100 : 100
    const tz = Math.min(MAX_HORIZONTAL_SCALE, Math.max(MIN_HORIZONTAL_SCALE, rawTz))

    prepared.push({
      text: sanitized,
      fontSize,
      tz,
      matrix: [ux, uy, vx, vy, startUser.x, startUser.y],
    })
  }

  if (prepared.length === 0) return 0

  // `newFontDictionary` normalizes the page (wrapping existing content streams in `q … Q`),
  // so the appended stream starts from a clean graphics state without rewriting existing content.
  const fontName = pdfPage.node.newFontDictionary('F_OCR', activeFont.ref)
  const ops: PDFOperator[] = [
    pushGraphicsState(),
    beginText(),
    setTextRenderingMode(TextRenderingMode.Invisible),
  ]

  for (const item of prepared) {
    const [a, b, c, d, e, f] = item.matrix
    ops.push(
      setFontAndSize(fontName, item.fontSize),
      setCharacterSqueeze(item.tz),
      setTextMatrix(a, b, c, d, e, f),
      showText(activeFont.encodeText(item.text)),
    )
  }

  ops.push(endText(), popGraphicsState())
  pdfPage.node.addContentStream(pdfDoc.context.register(pdfDoc.context.contentStream(ops)))
  return prepared.length
}
