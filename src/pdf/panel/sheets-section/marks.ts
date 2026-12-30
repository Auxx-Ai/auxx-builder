/**
 * The Sheets section's bulletin marks ("Bulletin review" 2), read once per project document: each
 * sheet's latest change (`latestSheetChanges`) for its badge and New dot, the narrative's line and
 * cross-check note, and per issue the sheets it changed (the "<issue> · changed" filter) and how
 * far its Compares are ("Comparing k/n"). Pure; passive: nothing here asks anything of the user
 * (SR4).
 *
 * A revised sheet the user hid stays hidden: the issue picker says how many of an issue's changed
 * sheets are (`hiddenChangedCount`, "· 1 hidden"), and the section draws no New mark on them
 * (`useSheetsSection`).
 */
import type { ProjectDocument } from '../../../persistence/project-document'
import {
  type IssueNarrative,
  issueNarrative,
  narrativeNoteText,
} from '../../project/issue-narrative'
import {
  type IssueSheetCounts,
  issueSheetCounts,
  issueSheetStatuses,
} from '../../project/issue-sheet-status'
import {
  latestSheetChanges,
  type SheetChange,
  marksAsChanged,
  sheetChangeBadge,
} from '../../project/sheet-changes'

type Project = Pick<ProjectDocument, 'sheets' | 'issues'>

/** What a sheet's row shows of its latest change. */
export interface SheetRowMarks {
  /** "Bulletin 3 · 4 changes"; null: not shown as changed. */
  badge: string | null
  /** The narrative's first line naming the sheet; null: none. */
  narrative: string | null
  /** The cross-check's note ("Not in the narrative"); null: none. */
  note: string | null
}

/** What the issue filter shows of one issue. */
export interface IssueMarks {
  /** The issue's changed sheets: new, revised, comparing, and reissued ones the narrative names. */
  changedSheetIds: readonly string[]
  counts: IssueSheetCounts
  /** "Comparing 120/309" while some of its sheets are not compared yet; else null. */
  comparing: string | null
}

export interface SectionMarks {
  /** Each sheet's latest change, by sheet id (sheets without one are absent). */
  changes: ReadonlyMap<string, SheetChange>
  /** The sheet whose latest change brought page `pageId` (the New mark's revision). */
  sheetOfPage(pageId: string): string | null
  /** The row's marks for sheet `sheetId` numbered `number`. */
  row(sheetId: string, number: string): SheetRowMarks
  /** Issue `issueId`'s marks (read on first ask, then kept). */
  issue(issueId: string): IssueMarks
}

const NO_MARKS: SheetRowMarks = Object.freeze({ badge: null, narrative: null, note: null })

/** "Comparing k/n": k of the n sheets received again compared so far; null when none is left. */
export function comparingText(counts: IssueSheetCounts): string | null {
  if (!counts.comparing) return null
  const again = counts.received - counts.new
  return `Comparing ${again - counts.comparing}/${again}`
}

/** The sheets issue `issueId` changed (see `IssueMarks.changedSheetIds`), in register order. */
export function issueChangedSheetIds(project: Project, issueId: string): string[] {
  const named = issueNarrative(project, issueId).named
  const out: string[] = []
  for (const [sheetId, status] of issueSheetStatuses(project, issueId))
    if (marksAsChanged(project, issueId, status, named.has(sheetId))) out.push(sheetId)
  return out
}

/** How many of the sheets issue `marks` changed the user hid (HS4: "· n hidden"). */
export function hiddenChangedCount(
  marks: Pick<IssueMarks, 'changedSheetIds'>,
  hidden: ReadonlySet<string>,
): number {
  if (!hidden.size) return 0
  return marks.changedSheetIds.reduce((sum, sheetId) => sum + (hidden.has(sheetId) ? 1 : 0), 0)
}

/** The section's marks for `project` (see the file comment). */
export function sectionMarks(project: Project | null): SectionMarks {
  const changes = project ? latestSheetChanges(project) : new Map<string, SheetChange>()
  const byPage = new Map<string, string>()
  for (const [sheetId, change] of changes) byPage.set(change.pageId, sheetId)
  const narratives = new Map<string, IssueNarrative>()
  const narrativeOf = (issueId: string) => {
    let narrative = narratives.get(issueId)
    if (!narrative) {
      narrative = project ? issueNarrative(project, issueId) : issueNarrative({}, issueId)
      narratives.set(issueId, narrative)
    }
    return narrative
  }
  const issues = new Map<string, IssueMarks>()
  // One object per row, so a memoized row holds (`PageListItem`).
  const rows = new Map<string, SheetRowMarks>()
  return {
    changes,
    sheetOfPage: (pageId) => byPage.get(pageId) ?? null,
    row(sheetId, number) {
      const change = changes.get(sheetId)
      if (!change) return NO_MARKS
      const key = `${sheetId}\n${number}`
      const kept = rows.get(key)
      if (kept) return kept
      const narrative = narrativeOf(change.issue.id)
      const note = narrative.notes.get(sheetId)
      const line = narrative.lines.get(sheetId)?.[0] ?? null
      const badge = sheetChangeBadge(change)
      const marks =
        badge || line || note
          ? { badge, narrative: line, note: note ? narrativeNoteText(note, number) : null }
          : NO_MARKS
      rows.set(key, marks)
      return marks
    },
    issue(issueId) {
      let marks = issues.get(issueId)
      if (!marks) {
        const counts = project
          ? issueSheetCounts(project, issueId)
          : { received: 0, new: 0, revised: 0, reissued: 0, comparing: 0 }
        marks = {
          changedSheetIds: project ? issueChangedSheetIds(project, issueId) : [],
          counts,
          comparing: comparingText(counts),
        }
        issues.set(issueId, marks)
      }
      return marks
    },
  }
}
