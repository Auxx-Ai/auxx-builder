/**
 * A calibrations list by page, read once per frozen list (a committed document's): `scaleAt` and
 * the region scales ask per measurement, which on a project's document of every sheet would scan
 * every sheet's calibrations each time.
 */
import type { PdfCalibration } from '../model/calibration'

const byPage = new WeakMap<readonly PdfCalibration[], Map<string, PdfCalibration[]>>()
const NONE: readonly PdfCalibration[] = Object.freeze([])

/** The calibrations of `pageId` in `calibrations`, in record order. */
export function calibrationsOnPage(
  calibrations: readonly PdfCalibration[],
  pageId: string,
): readonly PdfCalibration[] {
  // Only a list that can no longer change (a committed document's, a query's) is kept.
  if (!Object.isFrozen(calibrations))
    return calibrations.filter((calibration) => calibration.pageId === pageId)
  let pages = byPage.get(calibrations)
  if (!pages) {
    pages = new Map()
    for (const calibration of calibrations) {
      const list = pages.get(calibration.pageId)
      if (list) list.push(calibration)
      else pages.set(calibration.pageId, [calibration])
    }
    byPage.set(calibrations, pages)
  }
  return pages.get(pageId) ?? NONE
}
