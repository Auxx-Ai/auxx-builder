/**
 * An issue's Compare result of a sheet file pair as it is stored (`SR-1` at intake, `SR-5` for What
 * changed's Compare and a Compare run again on the project tab): the regions inside the new
 * revision's title block dropped (`outsideTitleBlock`), and with none left the result is `reissued`
 * (no regions). Every writer of `IssueCompareResult` for sheet files goes through here or through
 * the revision job (`../revisions/job.ts`), so the issue reads the same whichever Compare wrote it.
 * Pure.
 */
import type { PdfBox } from '../../integrations/pdf'
import type { IssueCompareResult } from '../../persistence/project-register'
import { isSheetFileDocumentId } from '../../persistence/sheet-file-ref'
import { outsideTitleBlock } from '../revisions/title-block'

/** Whether `result` compares sheet files (the newer revision is one), not member PDF pages. */
export const isSheetFileCompare = (result: Pick<IssueCompareResult, 'newer'>): boolean =>
  isSheetFileDocumentId(result.newer.documentId)

/**
 * `result` with the regions inside `titleBlockMm` (the newer revision's) dropped, `reissued` when
 * none is left; every region kept when the title block is unknown.
 */
export function filteredIssueCompare(
  result: IssueCompareResult,
  titleBlockMm: PdfBox | null | undefined,
): IssueCompareResult {
  const { reissued: _reissued, ...rest } = result
  const regions = outsideTitleBlock(result.regions, titleBlockMm)
  return regions.length ? { ...rest, regions } : { ...rest, regions: [], reissued: true }
}
