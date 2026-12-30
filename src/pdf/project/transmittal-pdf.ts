/**
 * The transmittal log as a PDF: the project's issues in date order with their sheets
 * (`transmittalRows`), on US Letter landscape pages with a title and a header row repeated per
 * page. Drawn with `pdf-lib` and its standard faces (text outside Windows-1252 made plain); loaded
 * on demand by the Drawing register dialog.
 */
import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from 'pdf-lib'
import { TRANSMITTAL_COLUMNS, type TransmittalRow } from './register'

const PAGE = { width: 792, height: 612, margin: 36 } as const
const SIZE = { title: 14, text: 8 } as const
const LINE = 12
const WIDTHS = [120, 64, 56, 70, 220, 50, 140] as const

/** Text Helvetica can draw (WinAnsi). */
const safe = (text: string) =>
  text
    .replace(/[–—]/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/…/g, '...')
    .replace(/[^\x20-\x7e\xa0-\xff]/g, '')

function fit(text: string, font: PDFFont, width: number): string {
  let out = safe(text)
  while (out && font.widthOfTextAtSize(out, SIZE.text) > width - 4) out = out.slice(0, -1)
  return out === safe(text) ? out : `${out.slice(0, -1)}.`
}

/** The transmittal log of project `name` as PDF bytes. */
export async function transmittalPdf(
  name: string,
  rows: readonly TransmittalRow[],
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  const regular = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)
  let page: PDFPage = pdf.addPage([PAGE.width, PAGE.height])
  let y = 0
  const header = () => {
    y = PAGE.height - PAGE.margin
    page.drawText(safe(`Transmittal log - ${name}`), {
      x: PAGE.margin,
      y: y - SIZE.title,
      size: SIZE.title,
      font: bold,
    })
    y -= SIZE.title + LINE
    row([...TRANSMITTAL_COLUMNS], bold)
    page.drawLine({
      start: { x: PAGE.margin, y: y + 3 },
      end: { x: PAGE.width - PAGE.margin, y: y + 3 },
      thickness: 0.5,
      color: rgb(0.6, 0.6, 0.65),
    })
  }
  const row = (cells: readonly string[], font: PDFFont) => {
    let x = PAGE.margin
    cells.forEach((cell, index) => {
      page.drawText(fit(cell, font, WIDTHS[index]), { x, y: y - SIZE.text, size: SIZE.text, font })
      x += WIDTHS[index]
    })
    y -= LINE
  }
  header()
  if (!rows.length) row(['No issue has been brought in.', '', '', '', '', '', ''], regular)
  let lastIssue = ''
  for (const entry of rows) {
    if (y < PAGE.margin + LINE) {
      page = pdf.addPage([PAGE.width, PAGE.height])
      header()
      lastIssue = ''
    }
    const first = `${entry.issue}|${entry.date}` !== lastIssue
    lastIssue = `${entry.issue}|${entry.date}`
    row(
      [
        first ? entry.issue : '',
        first ? entry.date : '',
        first ? entry.phase : '',
        entry.sheet,
        entry.title,
        entry.revision,
        entry.file,
      ],
      regular,
    )
  }
  return pdf.save()
}
