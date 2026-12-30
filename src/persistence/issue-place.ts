/**
 * Where an issue goes in a project's history: pure helpers. The project's issues are its history in
 * the order of `project.issues`; dates never order anything.
 *
 * - A revision's **rank** is the index of its issue in `project.issues` (`revisionRank`).
 * - A **place** (`IssuePlace`) is the drop dialog's and Move's "Issue after" choice: at the start,
 *   or after an issue of the project.
 * - **Insert** (`insertionIndex`): a new revision goes before the first revision of its sheet whose
 *   rank is greater than the place's, else at the end. After the latest issue (the default) that is
 *   always the end, as before issue order. A second revision of an issue the sheet already has goes
 *   after it: pass the place after that issue itself.
 * - **Re-sort** (`reorderSheet`): a sheet's revisions by rank, stable, so two revisions of one sheet
 *   in one issue keep the order they came in.
 */
import type { ProjectDocument } from './project-document'
import type { ProjectIssue, ProjectSheet, ProjectSheetRevision } from './project-register'

/** The "Issue after" choice: at the start of the history, or after an issue of the project. */
export type IssuePlace = { kind: 'start' } | { kind: 'after'; issueId: string }

/** One entry of the "Issue after" dropdown. */
export interface IssuePlaceOption {
  /** The select's value: `start`, or the issue's id. */
  value: string
  place: IssuePlace
  /** "At the start", the issue's name, the last one's with " (latest)". */
  label: string
}

const START_VALUE = 'start'
const LATEST = ' (latest)'

/** The index of `revision`'s issue in `issues`; -1 when it names none of them. */
export const revisionRank = (
  revision: Pick<ProjectSheetRevision, 'issueId'>,
  issues: readonly Pick<ProjectIssue, 'id'>[],
): number => issues.findIndex((issue) => issue.id === revision.issueId)

/**
 * The rank a place comes after: -1 at the start, else its issue's index. An issue `issues` does not
 * hold is taken as the latest (the end, as before issue order).
 */
export function placeRank(place: IssuePlace, issues: readonly Pick<ProjectIssue, 'id'>[]): number {
  if (place.kind === 'start') return -1
  const at = issues.findIndex((issue) => issue.id === place.issueId)
  return at < 0 ? issues.length - 1 : at
}

/**
 * Where a new revision placed at `place` goes in `sheet.revisions`: before the first revision whose
 * rank is greater than the place's, else at the end (see the file comment).
 */
export function insertionIndex(
  sheet: Pick<ProjectSheet, 'revisions'>,
  issues: readonly Pick<ProjectIssue, 'id'>[],
  place: IssuePlace,
): number {
  const rank = placeRank(place, issues)
  const at = sheet.revisions.findIndex((revision) => revisionRank(revision, issues) > rank)
  return at < 0 ? sheet.revisions.length : at
}

/** The place issue `issueId` holds: after the issue before it, or at the start; null: no such issue. */
export function issuePlaceOf(
  issues: readonly Pick<ProjectIssue, 'id'>[],
  issueId: string,
): IssuePlace | null {
  const at = issues.findIndex((issue) => issue.id === issueId)
  if (at < 0) return null
  return at === 0 ? { kind: 'start' } : { kind: 'after', issueId: issues[at - 1]!.id }
}

/** The select value of `place` (`IssuePlaceOption.value`). */
export const issuePlaceValue = (place: IssuePlace): string =>
  place.kind === 'start' ? START_VALUE : place.issueId

/**
 * The "Issue after" dropdown (D9, D5): "At the start", then each issue of the project in order, the
 * last marked "(latest)". `except`: the issue being moved, left out (the latest is then the last
 * of the others).
 */
export function issuePlaceOptions(
  project: Pick<ProjectDocument, 'issues'>,
  except?: string,
): IssuePlaceOption[] {
  const issues = (project.issues ?? []).filter((issue) => issue.id !== except)
  return [
    { value: START_VALUE, place: { kind: 'start' }, label: 'At the start' },
    ...issues.map((issue, index) => ({
      value: issue.id,
      place: { kind: 'after', issueId: issue.id } as const,
      label: index === issues.length - 1 ? `${issue.name}${LATEST}` : issue.name,
    })),
  ]
}

/**
 * `sheet` with its revisions sorted by rank in `issues`, stable (two revisions of one issue keep
 * their order; a revision naming none of `issues` sorts first, as rank -1). The same object when
 * the order does not change.
 */
export function reorderSheet<S extends Pick<ProjectSheet, 'revisions'>>(
  sheet: S,
  issues: readonly Pick<ProjectIssue, 'id'>[],
): S {
  const ranks = new Map(issues.map((issue, index) => [issue.id, index]))
  const rankOf = (revision: ProjectSheetRevision) => ranks.get(revision.issueId) ?? -1
  const sorted = sheet.revisions
    .map((revision, index) => ({ revision, index, rank: rankOf(revision) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
  if (sorted.every((entry, index) => entry.index === index)) return sheet
  return { ...sheet, revisions: sorted.map((entry) => entry.revision) }
}

/**
 * The issue of `issues` named `name`, compared trimmed and case-insensitive (a later drop finds an
 * issue by its name, IO9, IO15); null when `name` is blank or no issue has it.
 */
export function issueNamed<I extends Pick<ProjectIssue, 'id' | 'name'>>(
  issues: readonly I[],
  name: string,
): I | null {
  const key = name.trim().toLowerCase()
  if (!key) return null
  return issues.find((issue) => issue.name.trim().toLowerCase() === key) ?? null
}

/** The "Issue after" default (IO1): after the latest issue; null when the project has none. */
export function defaultIssuePlace(project: Pick<ProjectDocument, 'issues'>): IssuePlace | null {
  const latest = project.issues?.at(-1)
  return latest ? { kind: 'after', issueId: latest.id } : null
}

/**
 * The "Issue after" select for an issue typed as `name` (D9): an issue the project has is shown
 * at its own place and locked (IO15); else the person's `chosen` place, or the default (after the
 * latest). `place` null: the project has no issues (the select is hidden).
 */
export function issuePlaceChoice(
  project: Pick<ProjectDocument, 'issues'>,
  name: string,
  chosen: IssuePlace | null,
): { place: IssuePlace | null; locked: boolean } {
  const issues = project.issues ?? []
  const named = issueNamed(issues, name)
  const own = named ? issuePlaceOf(issues, named.id) : null
  if (own) return { place: own, locked: true }
  return { place: chosen ?? defaultIssuePlace(project), locked: false }
}
