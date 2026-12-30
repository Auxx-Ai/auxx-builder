/**
 * File › New PDF: blank pages of a standard or custom size, written with pdf-lib and opened like a
 * picked file. The standard sizes are listed portrait (width ≤ height) in inches or millimetres as
 * their standard names them.
 */
import { PDFDocument, PDFHexString } from 'pdf-lib'

export {
  PAGE_SIZES,
  type PageOrientation,
  type PageSize,
  type PageSizeUnit,
} from './page-sizes'
import type { PageOrientation, PageSize, PageSizeUnit } from './page-sizes'

export const DEFAULT_PAGE_SIZE_ID = 'letter'
export const MAX_BLANK_PAGES = 500
/** PDF's own page limits (ISO 32000, user space units): 3 to 14,400 points (200 in). */
const MIN_POINTS = 3
const MAX_POINTS = 14_400

const POINTS_PER_UNIT: Record<PageSizeUnit, number> = { in: 72, mm: 72 / 25.4 }

export const toPoints = (value: number, unit: PageSizeUnit) => value * POINTS_PER_UNIT[unit]

/** "8.5 × 11 in", "210 × 297 mm": a size as it is named, oriented. */
export function formatPageSize(width: number, height: number, unit: PageSizeUnit): string {
  return `${width} × ${height} ${unit}`
}

export interface BlankPdfOptions {
  /** Width and height in `unit`, already oriented. */
  width: number
  height: number
  unit: PageSizeUnit
  pageCount: number
  title: string
}

/** Width and height of a size for an orientation. */
export function orientedSize(
  size: Pick<PageSize, 'width' | 'height'>,
  orientation: PageOrientation,
): { width: number; height: number } {
  const short = Math.min(size.width, size.height)
  const long = Math.max(size.width, size.height)
  return orientation === 'portrait'
    ? { width: short, height: long }
    : { width: long, height: short }
}

/** Why the options cannot make a PDF, or null. */
export function blankPdfError(options: Omit<BlankPdfOptions, 'title'>): string | null {
  const { width, height, unit, pageCount } = options
  if (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > MAX_BLANK_PAGES)
    return `Pages must be a whole number from 1 to ${MAX_BLANK_PAGES}.`
  for (const value of [width, height]) {
    const points = toPoints(value, unit)
    if (!Number.isFinite(points) || points < MIN_POINTS || points > MAX_POINTS)
      return unit === 'in'
        ? 'Width and height must be between 0.05 and 200 in.'
        : 'Width and height must be between 1.1 and 5080 mm.'
  }
  return null
}

const randomHex = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()

/**
 * The bytes of a PDF of `pageCount` blank pages. Each carries a new file identifier, so two blank
 * PDFs of one size are two documents (the session finds an open document by the file's hash).
 */
export async function createBlankPdf(options: BlankPdfOptions): Promise<Uint8Array> {
  const error = blankPdfError(options)
  if (error) throw new Error(error)
  const pdf = await PDFDocument.create()
  const size: [number, number] = [
    toPoints(options.width, options.unit),
    toPoints(options.height, options.unit),
  ]
  for (let i = 0; i < options.pageCount; i++) pdf.addPage(size)
  pdf.setTitle(options.title)
  pdf.setCreator('Auxx PDF')
  const id = PDFHexString.of(randomHex())
  pdf.context.trailerInfo.ID = pdf.context.obj([id, id])
  return pdf.save()
}
