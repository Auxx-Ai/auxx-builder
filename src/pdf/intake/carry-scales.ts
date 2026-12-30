/**
 * Page scales carried over at intake: a drawing sheet received again (a new current revision,
 * `revised`) takes its earlier revision's page scale at once, in intake's records step (`runIntake`
 * step 7, right after the register), without waiting for the index's views or the alignment.
 *
 * - **When:** the sheet entry (`sheet` pass, written by intake's cheap pass before the register) of
 *   both revisions names the same scale (`scale.text`, compared without whitespace; none read on
 *   either side: no carry), and the paper is the same once rotated (`samePaper`: width and height
 *   equal or swapped within `CARRY_SCALES.paperToleranceMm`).
 * - **What:** the page scale stored on the earlier revision's own page (by hand or by Auto-setup:
 *   it is the same sheet), copied onto the new revision's page with a new id; an Auto-setup mark is
 *   keyed to the new page. Its ratio is not divided by any transform: the paper is the same, and a
 *   page scale is a ratio that does not turn with the page. Picked points stay as they were (shown
 *   in the Scales dialog only).
 * - **Never overwrites:** a page that already holds a page scale (imported with the volume's
 *   annotations, or written before a resume) is left alone.
 * - **Not here:** scale regions (polygons in page mm, which turn with a rotated page) follow the
 *   alignment as before: the earlier revision's are mapped through its transform at read time
 *   (`project-alignment.ts`), and the new views' clear ones are written by `scalesAfterIntake`, which
 *   skips only the page scale of a carried page. A different reading (OQ2) is not carried: the new
 *   revision goes through `scalesAfterIntake` as today.
 *
 * The earlier page scale then stays on its own revision: the read-time mapping does not flag it as
 * colliding while the new page holds the same ratio (`mapSheetRecords`).
 */
import type { ProjectDocument } from '../../persistence/project-document'
import { sheetFileOfPage } from '../../persistence/sheet-file-ref'
import { indexKeyAt, readIndexEntry } from '../drawing-index/cache'
import { type SheetEntry, sheetContext } from '../drawing-index/passes'
import { withAutoSetupMarkOnPage } from '../model/auto-setup-mark'
import type { PdfCalibration } from '../model/calibration'
import { newPdfId } from '../model/document'
import type { IntakeSheetResult } from '../project/intake-register'

/** Adjustable policy of the carry-over. */
export const CARRY_SCALES = Object.freeze({
  /** Two papers are the same when width and height (or swapped) differ by at most this. */
  paperToleranceMm: 1,
})

/** A paper's unrotated size, page mm. */
export interface CarryPaper {
  widthMm: number
  heightMm: number
}

/** One revision's page as the carry-over reads it. */
export interface CarrySide {
  /** The revision's sheet file. */
  sha256: string
  /** Its page in the file. */
  sourceIndex: number
  /** The register's page id of the revision. */
  pageId: string
  /** The file's sheet entry (`sheet` pass), or null when none is stored. */
  entry: Pick<SheetEntry, 'context' | 'sheet' | 'layout'> | null
  /** The page's size when the caller knows it (intake read the volume); else from the entry. */
  paper?: CarryPaper | null
}

/** A revised drawing sheet: its new revision and the revision before it. */
export interface CarryPair {
  sheetId: string
  newer: Omit<CarrySide, 'entry' | 'paper'>
  older: Omit<CarrySide, 'entry' | 'paper'>
}

/** The scale a sheet entry reads, without whitespace; null when it reads none. */
export function scaleReading(entry: Pick<SheetEntry, 'sheet'> | null): string | null {
  const text = entry?.sheet.scale?.text?.replace(/\s+/g, '') ?? ''
  return text || null
}

const near = (a: number, b: number) => Math.abs(a - b) <= CARRY_SCALES.paperToleranceMm
const sameSize = (a: CarryPaper, b: CarryPaper) =>
  (near(a.widthMm, b.widthMm) && near(a.heightMm, b.heightMm)) ||
  (near(a.widthMm, b.heightMm) && near(a.heightMm, b.widthMm))

/** A side's paper: the caller's, else its title block layout's (the page size it was read on). */
const paperOf = (side: CarrySide): CarryPaper | null =>
  side.paper ??
  (side.entry?.layout
    ? { widthMm: side.entry.layout.widthMm, heightMm: side.entry.layout.heightMm }
    : null)

/** Whether `side`'s entry was written for a page of `paper` (either way round), by its context. */
const contextFits = (side: CarrySide, paper: CarryPaper) =>
  !!side.entry &&
  [
    { widthMm: paper.widthMm, heightMm: paper.heightMm },
    { widthMm: paper.heightMm, heightMm: paper.widthMm },
  ].some(
    (size) =>
      sheetContext(side.sha256, [{ sourceIndex: side.sourceIndex, ...size }]) ===
      side.entry!.context,
  )

/**
 * Whether two revisions' pages are the same paper once rotated (see the file comment): both sizes
 * known, within the tolerance; one known, the other's entry written for that size (its context, at
 * 0.1 mm); neither: no.
 */
export function samePaper(newer: CarrySide, older: CarrySide): boolean {
  const a = paperOf(newer)
  const b = paperOf(older)
  if (a && b) return sameSize(a, b)
  if (a) return contextFits(older, a)
  if (b) return contextFits(newer, b)
  return false
}

const pageScaleOn = (calibrations: readonly PdfCalibration[], pageId: string) =>
  calibrations.find((calibration) => calibration.pageId === pageId && !calibration.region) ?? null

/**
 * The page scale to write on `newer`'s page, or null (see the file comment): the earlier page's
 * own, when both read the same scale on the same paper and `calibrations` (the sheet's, as stored
 * and as intake adds them) hold none on the new page.
 */
export function carriedPageScale(input: {
  newer: CarrySide
  older: CarrySide
  calibrations: readonly PdfCalibration[]
  newId?: () => string
}): PdfCalibration | null {
  const { newer, older, calibrations } = input
  if (pageScaleOn(calibrations, newer.pageId)) return null
  const earlier = pageScaleOn(calibrations, older.pageId)
  if (!earlier) return null
  const reading = scaleReading(newer.entry)
  if (!reading || reading !== scaleReading(older.entry)) return null
  if (!samePaper(newer, older)) return null
  const carried: PdfCalibration = {
    ...structuredClone(earlier),
    id: (input.newId ?? newPdfId)(),
    pageId: newer.pageId,
  }
  return withAutoSetupMarkOnPage(carried, older.pageId, newer.pageId)
}

/**
 * The revised drawing sheets of `results` with the revision before each, from `project` (the
 * register as intake's step left it); only revisions that are sheet files of their own.
 */
export function carryPairs(
  project: ProjectDocument,
  results: readonly (IntakeSheetResult | null)[],
): CarryPair[] {
  const pairs: CarryPair[] = []
  for (const result of results) {
    if (result?.action !== 'revised') continue
    const sheet = project.sheets?.find((each) => each.id === result.sheetId)
    if (!sheet || sheet.kind === 'spec') continue
    const at = sheet.revisions.findIndex((revision) => revision.pageId === result.pageId)
    const before = at > 0 ? sheet.revisions[at - 1] : null
    if (!before?.sha256) continue
    const newerFile = sheetFileOfPage(result.documentId, result.pageId)
    const olderFile = sheetFileOfPage(before.documentId, before.pageId)
    pairs.push({
      sheetId: sheet.id,
      newer: {
        sha256: result.sha256,
        sourceIndex: newerFile?.sourceIndex ?? 0,
        pageId: result.pageId,
      },
      older: {
        sha256: before.sha256,
        sourceIndex: olderFile?.sourceIndex ?? 0,
        pageId: before.pageId,
      },
    })
  }
  return pairs
}

/** The sheet entry of page `sourceIndex` of sheet file `sha256`, or null (none, no store). */
export async function readSheetEntry(
  sha256: string,
  sourceIndex: number,
): Promise<SheetEntry | null> {
  const key = indexKeyAt({ documentId: '', fileKey: sha256, sourceIndex }, 'sheet')
  const found = await readIndexEntry<SheetEntry>(key)
  return found?.meta.complete === false ? null : (found?.value ?? null)
}
