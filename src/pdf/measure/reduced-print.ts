/**
 * The reduced-print check of the scale list (PDF-3 plan): a scale printed on a drawing holds at the
 * sheet's own size only. A page whose sides are a larger standard sheet's (the sizes of File › New
 * PDF), both reduced by about the same factor, looks reduced: an ARCH D or ANSI D sheet printed on
 * Tabloid reads 1/4″ = 1′-0″ but measures at half the values. The check only warns; nothing is
 * changed.
 */
import { PDF_REDUCED_PRINT } from '../../config/pdf-policy'
import { PAGE_SIZES, type PageSize } from '../session/page-sizes'

const MM_PER_UNIT = { in: 25.4, mm: 1 } as const

/** A page that looks like a reduced print of `sheet`, at `factor` of its size. */
export interface PdfReducedPrint {
  sheet: PageSize
  /** The reduction, 0 to 1 (0.5: half size). */
  factor: number
  /** The factor as the warning writes it, a whole percent (50). */
  percent: number
}

/**
 * The warning of a reduced print (S4); `pageLabel` names another page than the one calibrated
 * from the bar (an Apply to of several pages).
 */
export const reducedPrintMessage = (reduced: PdfReducedPrint, pageLabel?: string): string =>
  `${pageLabel === undefined ? 'This page' : `Page ${pageLabel}`} looks reduced to ${reduced.percent} %. Values may be off.`

/**
 * The larger standard sheet the page looks reduced from, or null: the sheet whose sides, scaled
 * by the factor that fits it on the page (as Fit to page prints), match the page's sides within
 * `PDF_REDUCED_PRINT.sideTolerance`, for a factor between `minFactor` and `maxFactor`. Of several,
 * the closest match wins, then the larger factor. Orientation does not matter.
 */
export function reducedPrintOf(
  page: { widthMm: number; heightMm: number },
  sheets: readonly PageSize[] = PAGE_SIZES,
): PdfReducedPrint | null {
  const short = Math.min(page.widthMm, page.heightMm)
  const long = Math.max(page.widthMm, page.heightMm)
  if (!(short > 0)) return null
  if (isOfficeSheet(short, long, sheets)) return null
  let best: (PdfReducedPrint & { misfit: number }) | null = null
  for (const sheet of sheets) {
    const unit = MM_PER_UNIT[sheet.unit]
    const sheetShort = Math.min(sheet.width, sheet.height) * unit
    const sheetLong = Math.max(sheet.width, sheet.height) * unit
    const factor = Math.min(short / sheetShort, long / sheetLong)
    if (factor > PDF_REDUCED_PRINT.maxFactor || factor < PDF_REDUCED_PRINT.minFactor) continue
    // How far the reduced sheet falls short of the page on its other side, as a share.
    const misfit = Math.max(
      Math.abs(short - sheetShort * factor) / short,
      Math.abs(long - sheetLong * factor) / long,
    )
    if (misfit > PDF_REDUCED_PRINT.sideTolerance) continue
    const closer =
      !best ||
      misfit < best.misfit - 1e-9 ||
      (Math.abs(misfit - best.misfit) <= 1e-9 && factor > best.factor)
    if (closer) best = { sheet, factor, percent: Math.round(factor * 100), misfit }
  }
  if (!best) return null
  const { misfit: _misfit, ...reduced } = best
  return reduced
}

/** Whether the page is one of `PDF_REDUCED_PRINT.officeSheetIds` at its own size. */
function isOfficeSheet(short: number, long: number, sheets: readonly PageSize[]): boolean {
  return sheets.some((sheet) => {
    if (!PDF_REDUCED_PRINT.officeSheetIds.includes(sheet.id)) return false
    const unit = MM_PER_UNIT[sheet.unit]
    const sheetShort = Math.min(sheet.width, sheet.height) * unit
    const sheetLong = Math.max(sheet.width, sheet.height) * unit
    return (
      Math.abs(short - sheetShort) / sheetShort <= PDF_REDUCED_PRINT.sideTolerance &&
      Math.abs(long - sheetLong) / sheetLong <= PDF_REDUCED_PRINT.sideTolerance
    )
  })
}
