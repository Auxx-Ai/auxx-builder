/**
 * What an issue did to each of its sheets: the one reading of the register and the issue's stored
 * Compare results that every reader shares (the Sheets section's badges and "changed" filter, What
 * changed, the bar). Pure.
 *
 * A sheet is the issue's when one of its revisions names the issue (`issueId`); the latest such
 * revision is read:
 *
 * - **new**: it is the sheet's first revision (the sheet came with the issue);
 * - **reissued**: the issue's Compare result for the pair is `reissued` (nothing changed outside the
 *   title block; the revision job, `src/pdf/revisions/job.ts`, wrote it);
 * - **revised**: a Compare result with regions; or the revision is aligned but has no Compare result
 *   (the alignment failed, so nothing was compared: conservative, SR12); or it cannot be compared at
 *   all: a spec section (spec sections are not compared, so one received again is revised: intake
 *   took a byte-identical one as already current, with no new revision), or a pair whose earlier
 *   revision is not a sheet file (a member PDF's page);
 * - **comparing**: a later revision of a drawing sheet whose alignment has not run yet. Readers show
 *   it as changed until it settles (the plan: "a sheet not compared yet shows as revised").
 *
 * A result cut to no regions by the issue's region limit (`PROJECT_REGISTER_LIMITS.regions`) is
 * revised: only `reissued` says reissued, never an empty list.
 */
import type { ProjectDocument } from '../../persistence/project-document'

export type IssueSheetStatus = 'new' | 'revised' | 'reissued' | 'comparing'

/** What issue `issueId` did to each of its sheets, by register sheet id (see the file comment). */
export function issueSheetStatuses(
  project: Pick<ProjectDocument, 'sheets' | 'issues'>,
  issueId: string,
): Map<string, IssueSheetStatus> {
  const statuses = new Map<string, IssueSheetStatus>()
  const issue = project.issues?.find((each) => each.id === issueId)
  if (!issue) return statuses
  for (const sheet of project.sheets ?? []) {
    let at = -1
    sheet.revisions.forEach((revision, index) => {
      if (revision.issueId === issueId) at = index
    })
    if (at < 0) continue
    if (at === 0) {
      statuses.set(sheet.id, 'new')
      continue
    }
    const newer = sheet.revisions[at]
    const older = sheet.revisions[at - 1]
    const result = issue.compare?.find(
      (each) =>
        each.sheetId === sheet.id &&
        each.newer.pageId === newer.pageId &&
        each.older.pageId === older.pageId,
    )
    statuses.set(
      sheet.id,
      result
        ? result.reissued
          ? 'reissued'
          : 'revised'
        : sheet.kind === 'spec' || newer.alignment || !older.sha256 || !newer.sha256
          ? 'revised'
          : 'comparing',
    )
  }
  return statuses
}

export interface IssueSheetCounts {
  /** Sheets the issue brought a revision of (the sum of the others). */
  received: number
  new: number
  revised: number
  reissued: number
  comparing: number
}

/** How many of issue `issueId`'s sheets are new, revised, reissued and not compared yet. */
export function issueSheetCounts(
  project: Pick<ProjectDocument, 'sheets' | 'issues'>,
  issueId: string,
): IssueSheetCounts {
  const counts: IssueSheetCounts = { received: 0, new: 0, revised: 0, reissued: 0, comparing: 0 }
  for (const status of issueSheetStatuses(project, issueId).values()) {
    counts.received++
    counts[status]++
  }
  return counts
}
