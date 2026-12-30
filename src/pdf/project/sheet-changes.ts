/**
 * What the latest issue did to a sheet, for the places changes are shown ("Bulletin review" 2): the
 * Sheets section's badge and "changed" filter, the bar's line, What changed. One reading over
 * `issueSheetStatuses` and the narrative (`issue-narrative.ts`), pure, so every place says the
 * same.
 *
 * A sheet is **shown as changed** by its latest issue when that issue brought it new, revised or
 * still comparing, or reissued it while its narrative names it (SR14: "named in narrative"). A
 * reissued sheet without a narrative line is not shown as changed (SR11): no badge, no New mark.
 *
 * A sheet shown as changed is **marked** in the Sheets section (badge, New mark, "· changed")
 * unless the project's first issue brought it new: that issue is the base set (issue order, IO5:
 * the unnamed initial set became "Issue 1"), unmarked as it was before every revision had an issue.
 * The Rev button's line and the bar still read it (`shown`).
 */
import type { ProjectDocument } from '../../persistence/project-document'
import type { ProjectIssue, ProjectSheet } from '../../persistence/project-register'
import { issueNarrative } from './issue-narrative'
import { type IssueSheetStatus, issueSheetStatuses } from './issue-sheet-status'

export interface SheetChange {
  issue: ProjectIssue
  status: IssueSheetStatus
  /** The revision the issue brought (index into `sheet.revisions`). */
  revisionIndex: number
  /** That revision's page id (the New mark is per sheet and this page). */
  pageId: string
  /** The issue's stored Compare regions for the pair (0 for new, reissued and comparing). */
  changes: number
  /** Shown with the changed sheets (see the file comment). */
  shown: boolean
  /** Marked in the Sheets section: shown, and not new in the base set (see the file comment). */
  marked: boolean
  /** The narrative names the sheet. */
  named: boolean
}

type Project = Pick<ProjectDocument, 'sheets' | 'issues'>

/** Whether issue `issueId` bringing a sheet with `status` marks it (see the file comment). */
export function marksAsChanged(
  project: Project,
  issueId: string,
  status: IssueSheetStatus,
  named: boolean,
): boolean {
  if (status === 'reissued') return named
  return !(status === 'new' && project.issues?.[0]?.id === issueId)
}

/** The latest revision of `sheet` that came with an issue, and what that issue did to it. */
export function latestSheetChange(project: Project, sheet: ProjectSheet): SheetChange | null {
  for (let index = sheet.revisions.length - 1; index >= 0; index--) {
    const revision = sheet.revisions[index]
    if (!revision.issueId) continue
    // Only the sheet's current revision counts: a later revision without an issue supersedes it.
    if (index !== sheet.revisions.length - 1) return null
    const issue = project.issues?.find((each) => each.id === revision.issueId)
    if (!issue) return null
    return changeOf(project, issue, sheet, index)
  }
  return null
}

function changeOf(
  project: Project,
  issue: ProjectIssue,
  sheet: ProjectSheet,
  index: number,
  statuses = issueSheetStatuses(project, issue.id),
  named = issueNarrative(project, issue.id).named,
): SheetChange | null {
  const status = statuses.get(sheet.id)
  if (!status) return null
  const revision = sheet.revisions[index]
  const older = sheet.revisions[index - 1]
  const result = older
    ? issue.compare?.find(
        (each) =>
          each.sheetId === sheet.id &&
          each.newer.pageId === revision.pageId &&
          each.older.pageId === older.pageId,
      )
    : undefined
  const isNamed = named.has(sheet.id)
  return {
    issue,
    status,
    revisionIndex: index,
    pageId: revision.pageId,
    changes: status === 'revised' ? (result?.regions.length ?? 0) : 0,
    shown: status !== 'reissued' || isNamed,
    marked: marksAsChanged(project, issue.id, status, isNamed),
    named: isNamed,
  }
}

/** Every sheet's latest change by sheet id, read once (for a list of thousands of rows). */
export function latestSheetChanges(project: Project): Map<string, SheetChange> {
  const out = new Map<string, SheetChange>()
  const statuses = new Map<string, Map<string, IssueSheetStatus>>()
  const named = new Map<string, ReadonlySet<string>>()
  for (const sheet of project.sheets ?? []) {
    const index = sheet.revisions.length - 1
    const issueId = sheet.revisions[index]?.issueId
    if (!issueId) continue
    const issue = project.issues?.find((each) => each.id === issueId)
    if (!issue) continue
    if (!statuses.has(issueId)) {
      statuses.set(issueId, issueSheetStatuses(project, issueId))
      named.set(issueId, issueNarrative(project, issueId).named)
    }
    const change = changeOf(project, issue, sheet, index, statuses.get(issueId), named.get(issueId))
    if (change) out.set(sheet.id, change)
  }
  return out
}

/**
 * The badge's text: "Bulletin 3 · 4 changes", "Bulletin 3 · new", "Bulletin 3 · comparing",
 * "Bulletin 3 · named in narrative" (reissued but named, SR14), "Bulletin 3 · changed" (revised with
 * no stored region count, e.g. a spec section). Null when the sheet is not shown as changed.
 */
export function sheetChangeBadge(change: SheetChange | null | undefined): string | null {
  if (!change?.marked) return null
  const name = change.issue.name
  switch (change.status) {
    case 'new':
      return `${name} · new`
    case 'comparing':
      return `${name} · comparing`
    case 'reissued':
      return `${name} · named in narrative`
    case 'revised':
      return change.changes > 0
        ? `${name} · ${change.changes} ${change.changes === 1 ? 'change' : 'changes'}`
        : `${name} · changed`
  }
}
