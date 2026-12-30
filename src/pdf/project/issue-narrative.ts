/**
 * A bulletin's narrative, as the places changes are shown read it ("Bulletin review" 4).
 * **Contract:** `SR-11` fills in where the lines come from (narrative pages found in a received
 * volume, stored on the issue); readers (the Sheets section's second line, the bar, What changed)
 * call only `issueNarrative` and `narrativeNoteText`. An issue without a narrative answers
 * `NO_NARRATIVE`: nothing is shown.
 *
 * Read from the issue's stored `narrative` (project schema 27, `ProjectIssueNarrative`, written at
 * intake by `src/pdf/intake/narrative.ts`) and the issue's sheet statuses (`issueSheetStatuses`):
 *
 * - `named-unchanged`: a sheet the narrative names whose status is `reissued` (Compare found no
 *   change outside the title block);
 * - `not-in-narrative`: a `revised` sheet the narrative does not name. New sheets get no note (a
 *   bulletin's added sheets are changes by themselves, and its pages that are not sheets, the
 *   narrative's own among them, are new sheets too); sheets still `comparing` get none until their
 *   Compare settles.
 *
 * Memoized per issues array and register array (the Sheets section asks per render): a project
 * edit gives new arrays, so a new answer.
 */
import type { ProjectDocument } from '../../persistence/project-document'
import { issueSheetStatuses } from './issue-sheet-status'

/** The cross-check of the narrative with Compare (SR14): one note per sheet, never a block. */
export type NarrativeNote =
  /** Named by the narrative, but reissued without change. */
  | 'named-unchanged'
  /** Revised, not named by the narrative (new sheets get no note: see the file comment). */
  | 'not-in-narrative'

export interface IssueNarrative {
  /** The narrative's page (a received volume's page), for Open narrative; null: none. */
  page: { documentId: string; pageId: string } | null
  /** The narrative's lines naming each sheet, by register sheet id, in narrative order. */
  lines: ReadonlyMap<string, readonly string[]>
  /** The sheets the narrative names (the keys of `lines`). */
  named: ReadonlySet<string>
  /** The cross-check's note per sheet id (absent: nothing to say). */
  notes: ReadonlyMap<string, NarrativeNote>
}

export const NO_NARRATIVE: IssueNarrative = Object.freeze({
  page: null,
  lines: new Map<string, readonly string[]>(),
  named: new Set<string>(),
  notes: new Map<string, NarrativeNote>(),
})

type Project = Pick<ProjectDocument, 'sheets' | 'issues'>
const memo = new WeakMap<
  NonNullable<ProjectDocument['issues']>,
  { sheets: ProjectDocument['sheets']; byIssue: Map<string, IssueNarrative> }
>()

/** Issue `issueId`'s narrative (see the file comment). */
export function issueNarrative(project: Project, issueId: string): IssueNarrative {
  const issues = project.issues
  if (!issues) return NO_NARRATIVE
  let held = memo.get(issues)
  if (!held || held.sheets !== project.sheets) {
    held = { sheets: project.sheets, byIssue: new Map() }
    memo.set(issues, held)
  }
  let answer = held.byIssue.get(issueId)
  if (!answer) {
    answer = readIssueNarrative(project, issueId)
    held.byIssue.set(issueId, answer)
  }
  return answer
}

function readIssueNarrative(project: Project, issueId: string): IssueNarrative {
  const narrative = project.issues?.find((issue) => issue.id === issueId)?.narrative
  if (!narrative) return NO_NARRATIVE
  const lines = new Map<string, string[]>()
  for (const line of narrative.lines)
    for (const sheetId of line.sheetIds) {
      const held = lines.get(sheetId)
      if (!held) lines.set(sheetId, [line.text])
      else if (!held.includes(line.text)) held.push(line.text)
    }
  const named = new Set(lines.keys())
  const notes = new Map<string, NarrativeNote>()
  for (const [sheetId, status] of issueSheetStatuses(project, issueId)) {
    if (status === 'reissued' && named.has(sheetId)) notes.set(sheetId, 'named-unchanged')
    else if (status === 'revised' && !named.has(sheetId)) notes.set(sheetId, 'not-in-narrative')
  }
  return {
    page: narrative.page ? { ...narrative.page } : null,
    lines,
    named,
    notes,
  }
}

/** A note's text: "The narrative names A-301; no change found outside the title block". */
export function narrativeNoteText(note: NarrativeNote, sheetNumber: string): string {
  return note === 'named-unchanged'
    ? `The narrative names ${sheetNumber}; no change found outside the title block`
    : 'Not in the narrative'
}
