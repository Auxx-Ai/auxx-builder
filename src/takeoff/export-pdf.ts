/**
 * The takeoff's export as a PDF, with pdf-lib directly, on landscape Letter: the title block, then
 * each `ExportSheet` as a table whose header repeats on each page. A sheet too wide for the page
 * runs on in further panels, its frozen columns repeated, and a long cell wraps: a number is never
 * cut, so a reviewer reads what the workbook shows. The standard fonts write WinAnsi text only;
 * other characters are replaced. Loaded only when asked, so pdf-lib stays out of the tile.
 */
import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from 'pdf-lib'
import type { ExportRow, ExportSheet, TakeoffExportBook } from './export-model'

const PAGE = { width: 792, height: 612 }
const MARGIN = 36
const FOOTER = 18
const WIDTH = PAGE.width - 2 * MARGIN
const SIZE = 7.5
const LINE = SIZE * 1.25
const PAD = 3
const MIN_COLUMN = 34
const MAX_COLUMN = 220
const TEXT = rgb(0.1, 0.1, 0.12)
const MUTED = rgb(0.42, 0.42, 0.46)
const RULE = rgb(0.78, 0.78, 0.8)
const BAND = rgb(0.94, 0.94, 0.95)

const REPLACE: Readonly<Record<string, string>> = {
  '−': '-',
  '→': '->',
  '×': 'x',
  '≤': '<=',
  '≥': '>=',
  '′': "'",
  '″': '"',
  '›': '>',
  '\t': ' ',
  '\n': ' ',
}
/** What WinAnsi holds beyond printable ASCII and Latin-1. */
const WIN_ANSI_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'

/** `text` as the standard fonts write it. */
export function pdfSafeText(text: string): string {
  let out = ''
  for (const char of text.normalize('NFC')) {
    const code = char.codePointAt(0)!
    if (REPLACE[char] !== undefined) out += REPLACE[char]
    else if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) out += char
    else if (WIN_ANSI_EXTRA.includes(char)) out += char
    else out += '?'
  }
  return out
}

/** `text` broken to `width`; a word too long is cut across lines, so nothing is lost. */
function wrap(text: string, font: PDFFont, width: number): string[] {
  const lines: string[] = []
  let line = ''
  const fits = (candidate: string) => font.widthOfTextAtSize(candidate, SIZE) <= width
  for (const word of pdfSafeText(text).split(' ')) {
    const tried = line ? `${line} ${word}` : word
    if (fits(tried)) {
      line = tried
      continue
    }
    if (line) lines.push(line)
    let rest = word
    while (!fits(rest) && rest.length > 1) {
      let cut = rest.length - 1
      while (cut > 1 && !fits(rest.slice(0, cut))) cut--
      lines.push(rest.slice(0, cut))
      rest = rest.slice(cut)
    }
    line = rest
  }
  lines.push(line)
  return lines
}

/** Each column's width: its longest cell, between the limits. */
function columnWidths(sheet: ExportSheet, font: PDFFont, bold: PDFFont): number[] {
  return sheet.headers.map((header, at) => {
    let most = Math.max(
      ...header.split(' ').map((word) => bold.widthOfTextAtSize(pdfSafeText(word), SIZE)),
    )
    for (const row of sheet.rows)
      most = Math.max(most, font.widthOfTextAtSize(pdfSafeText(row.cells[at]?.text ?? ''), SIZE))
    return Math.min(MAX_COLUMN, Math.max(MIN_COLUMN, most + 2 * PAD))
  })
}

/** Which columns print together: the frozen ones, then as many as fit, panel after panel. */
function panelsOf(widths: readonly number[], frozen: number): number[][] {
  const held = Math.min(frozen, widths.length)
  const base = widths.slice(0, held).reduce((sum, width) => sum + width, 0)
  const lead = Array.from({ length: held }, (_, at) => at)
  const panels: number[][] = []
  let panel = [...lead]
  let used = base
  for (let at = held; at < widths.length; at++) {
    if (panel.length > lead.length && used + widths[at] > WIDTH) {
      panels.push(panel)
      panel = [...lead]
      used = base
    }
    panel.push(at)
    used += widths[at]
  }
  panels.push(panel)
  return panels
}

class Pages {
  readonly pages: PDFPage[] = []
  private page!: PDFPage
  y = 0

  constructor(
    private readonly pdf: PDFDocument,
    private readonly font: PDFFont,
    private readonly bold: PDFFont,
  ) {
    this.next()
  }

  next() {
    this.page = this.pdf.addPage([PAGE.width, PAGE.height])
    this.pages.push(this.page)
    this.y = PAGE.height - MARGIN
  }

  /** Room for `height`, else a new page; whether a new page was begun. */
  room(height: number): boolean {
    if (this.y - height >= MARGIN + FOOTER) return false
    this.next()
    return true
  }

  line(text: string, options: { size?: number; bold?: boolean; muted?: boolean } = {}) {
    const size = options.size ?? 9
    this.room(size * 1.4)
    this.y -= size * 1.4
    this.page.drawText(pdfSafeText(text), {
      x: MARGIN,
      y: this.y + size * 0.3,
      size,
      font: options.bold ? this.bold : this.font,
      color: options.muted ? MUTED : TEXT,
    })
  }

  gap(points: number) {
    this.y -= points
  }

  /** One table row. */
  private row(
    cells: readonly string[][],
    columns: readonly number[],
    widths: readonly number[],
    options: { bold?: boolean; band?: boolean; numeric?: readonly boolean[] },
  ) {
    const height = Math.max(...cells.map((lines) => lines.length)) * LINE + PAD
    const font = options.bold ? this.bold : this.font
    const total = columns.reduce((sum, at) => sum + widths[at], 0)
    if (options.band)
      this.page.drawRectangle({
        x: MARGIN,
        y: this.y - height,
        width: total,
        height,
        color: BAND,
      })
    let x = MARGIN
    columns.forEach((column, at) => {
      cells[at].forEach((line, down) => {
        const inset = options.numeric?.[at]
          ? widths[column] - PAD - font.widthOfTextAtSize(line, SIZE)
          : PAD
        this.page.drawText(line, {
          x: x + inset,
          y: this.y - (down + 1) * LINE + 2,
          size: SIZE,
          font,
          color: TEXT,
        })
      })
      x += widths[column]
    })
    this.y -= height
    this.page.drawLine({
      start: { x: MARGIN, y: this.y },
      end: { x: MARGIN + total, y: this.y },
      thickness: 0.3,
      color: RULE,
    })
  }

  /** One panel of a sheet, its header repeated on each page. */
  table(sheet: ExportSheet, columns: readonly number[], widths: readonly number[]) {
    const wrapRow = (texts: readonly string[], font: PDFFont) =>
      columns.map((column, at) => wrap(texts[at], font, widths[column] - 2 * PAD))
    const headerTexts = columns.map((column) => sheet.headers[column])
    const header = wrapRow(headerTexts, this.bold)
    const headerHeight = Math.max(...header.map((lines) => lines.length)) * LINE + PAD
    const drawHeader = () => this.row(header, columns, widths, { bold: true, band: true })
    this.room(headerHeight + LINE)
    drawHeader()
    const numeric = columns.map((column) =>
      sheet.rows.some((row) => typeof row.cells[column]?.value === 'number'),
    )
    for (const row of sheet.rows) {
      const cells = wrapRow(textsOf(row, columns), row.kind === 'line' ? this.font : this.bold)
      const height = Math.max(...cells.map((lines) => lines.length)) * LINE + PAD
      if (this.room(height + 0.5)) drawHeader()
      this.row(cells, columns, widths, {
        bold: row.kind !== 'line',
        numeric,
      })
    }
  }
}

const textsOf = (row: ExportRow, columns: readonly number[]) =>
  columns.map((column) => row.cells[column]?.text ?? '')

/** `book` as PDF bytes. */
export async function takeoffExportPdf(book: TakeoffExportBook): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  pdf.setTitle(pdfSafeText(book.title))
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  const pages = new Pages(pdf, font, bold)
  pages.line(book.title, { size: 14, bold: true })
  for (const line of book.lines) pages.line(line, { muted: true })
  pages.gap(8)
  book.sheets.forEach((sheet, at) => {
    if (at > 0) pages.next()
    pages.line(sheet.name, { size: 11, bold: true })
    for (const note of sheet.notes) pages.line(note, { muted: true })
    pages.gap(3)
    if (!sheet.rows.length) {
      pages.line('Nothing here.', { muted: true })
      return
    }
    const widths = columnWidths(sheet, font, bold)
    const panels = panelsOf(widths, sheet.frozen)
    panels.forEach((columns, panel) => {
      if (panel > 0) {
        pages.gap(6)
        pages.line(`${sheet.name}, continued (${panel + 1} of ${panels.length})`, { bold: true })
      }
      pages.table(sheet, columns, widths)
    })
  })
  pages.pages.forEach((page, at) => {
    const footer = `${pdfSafeText(book.title)}   Page ${at + 1} of ${pages.pages.length}`
    page.drawText(footer, { x: MARGIN, y: MARGIN - 8, size: 7.5, font, color: MUTED })
  })
  return pdf.save()
}
