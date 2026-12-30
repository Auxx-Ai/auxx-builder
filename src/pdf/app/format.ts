/**
 * Pure text and page arithmetic of the PDF app frame: page sizes in the chosen units, the zoom
 * percentage, the page position ("3 / 24") and the page a typed number or label names.
 */
import { shownSizeMm } from '../../integrations/pdf/page-geometry'
import { MM_PER_INCH } from '../../units/length'
import type { PdfPage } from '../model/document'
import type { PdfPageMode } from '../workspace/contracts'

export { formatByteLength } from '../../units/bytes'

/** The units the frame shows lengths in (a local preference; the PDF itself has none). */
export type PdfDisplayUnits = 'mm' | 'in'

const trimmed = (value: number, digits: number) =>
  Number.parseFloat(value.toFixed(digits)).toString()

/** A length in mm as text in `units`: whole mm to 0.1, inches to 0.01. */
export function formatPdfLength(mm: number, units: PdfDisplayUnits): string {
  return units === 'mm' ? `${trimmed(mm, 1)} mm` : `${trimmed(mm / MM_PER_INCH, 2)} in`
}

/** A page's size as shown (after its saved rotation): "841 × 594 mm". */
export function formatPageSize(
  page: Pick<PdfPage, 'widthMm' | 'heightMm' | 'rotation'>,
  units: PdfDisplayUnits,
): string {
  const { widthMm: width, heightMm: height } = shownSizeMm(page, page.rotation)
  const value = (mm: number) => (units === 'mm' ? trimmed(mm, 1) : trimmed(mm / MM_PER_INCH, 2))
  return `${value(width)} × ${value(height)} ${units}`
}

/** "Portrait", "Landscape" or "Square", after the page's saved rotation. */
export function pageOrientation(page: Pick<PdfPage, 'widthMm' | 'heightMm' | 'rotation'>): string {
  const { widthMm: width, heightMm: height } = shownSizeMm(page, page.rotation)
  return Math.abs(width - height) < 0.5 ? 'Square' : width > height ? 'Landscape' : 'Portrait'
}

/** The zoom as a whole percentage ("125 %"; below 10 % one decimal). */
export function formatZoom(zoom: number): string {
  const percent = zoom * 100
  return `${percent < 10 ? trimmed(percent, 1) : Math.round(percent)} %`
}

/** The index of the page `pageId` names, or null. */
export function pageIndexOf(
  pages: readonly Pick<PdfPage, 'id'>[],
  pageId: string | null,
): number | null {
  if (pageId === null) return null
  const index = pages.findIndex((page) => page.id === pageId)
  return index < 0 ? null : index
}

/** "3 / 24" (the label too when it differs from the number: "iii (3) / 24"). */
export function formatPagePosition(
  pages: readonly Pick<PdfPage, 'id' | 'label'>[],
  pageId: string | null,
): string {
  const index = pageIndexOf(pages, pageId)
  if (index === null) return `– / ${pages.length}`
  const number = String(index + 1)
  const label = pages[index].label
  return `${label && label !== number ? `${label} (${number})` : number} / ${pages.length}`
}

/** The page a step leads to from `pageId`, or null when there is none. */
export function steppedPage<P extends Pick<PdfPage, 'id'>>(
  pages: readonly P[],
  pageId: string | null,
  step: 'first' | 'previous' | 'next' | 'last',
): P | null {
  if (!pages.length) return null
  if (step === 'first') return pages[0]
  if (step === 'last') return pages[pages.length - 1]
  const index = pageIndexOf(pages, pageId)
  if (index === null) return pages[0]
  const next = index + (step === 'next' ? 1 : -1)
  return pages[next] ?? null
}

/**
 * The page typed text names: a page label first (labels can be numbers that differ from the
 * position, as Bluebeam and Acrobat read them), then a page number from 1.
 */
export function pageFromInput<P extends Pick<PdfPage, 'id' | 'label'>>(
  pages: readonly P[],
  input: string,
): P | null {
  const text = input.trim()
  if (!text) return null
  const labeled = pages.find((page) => page.label === text)
  if (labeled) return labeled
  const lower = text.toLowerCase()
  const caseless = pages.find((page) => page.label.toLowerCase() === lower)
  if (caseless) return caseless
  if (!/^\d+$/.test(text)) return null
  return pages[Number(text) - 1] ?? null
}

/** Names of the page display modes (decision 21), Bluebeam's, in its order. */
export const PDF_PAGE_MODE_LABELS: Readonly<Record<PdfPageMode, string>> = {
  single: 'Single page',
  continuous: 'Continuous',
  'side-by-side': 'Side by side',
  'continuous-side-by-side': 'Continuous side by side',
}
