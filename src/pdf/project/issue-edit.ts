/**
 * Move and Edit of an issue: pure edits of the register (the project's `sheets` and `issues`), the
 * dry-run counts the dialogs show, and the register steps that commit them through the project
 * store as one undo step each (`commitRegisterStep`).
 *
 * - **Move** (`moveIssue`): the issue spliced to its new place in `project.issues`; each sheet with
 *   a revision of it re-sorted by rank (`reorderSheet`). Markups follow by themselves (they stay on
 *   their revisions and are mapped at read time), so the step changes no records. IO7's warning
 *   counts the sheets whose current (last) revision differs (`currentChangedSheets`).
 * - **Edit** (`editIssue`): name, date and phase. A name another issue has (trimmed,
 *   case-insensitive) is refused: a later drop finds an issue by its name (IO9).
 * - **Delete** lives in `issue-delete.ts` on the helpers here.
 *
 * After a move (or a delete) a revision's alignment that names no earlier revision of its sheet is
 * dropped (the register would not validate); one from an earlier revision that is no longer the one
 * right before it stays, and reads as `pending` until the neighbour work (wired to the store's
 * `onRegisterStep`) aligns it again and recomputes its Compare.
 */
import type { DrawingPhase } from '../../guides/phase'
import type {
  ProjectIssue,
  ProjectSheet,
  ProjectSheetRevision,
} from '../../persistence/project-register'
import type { ProjectRegisterState } from '../store/project-history'
import type { ProjectSheetStore, RegisterStepResult } from '../store/project-store'
import { type IssuePlace, issueNamed, reorderSheet } from './issue-place'

/** A register as the edits read it: a project document or the store's `registerState()`. */
export interface IssueRegister {
  readonly sheets?: readonly ProjectSheet[]
  readonly issues?: readonly ProjectIssue[]
}

/** The refusals of Move, Edit and Delete. */
export const ISSUE_EDIT_REFUSALS = Object.freeze({
  noIssue: 'This issue is no longer in the project.',
  noPlace: 'The issue to put it after is no longer in the project.',
  noName: 'Name the issue.',
  longName: 'An issue name is at most 500 characters.',
  nameTaken: (name: string) => `Another issue is named “${name}”: give this one another name.`,
  badDate: 'Give the issue a date (YYYY-MM-DD).',
  noStore: 'Open the project’s sheets to move, edit or delete an issue.',
})

/** The undo step names. */
export const ISSUE_STEP_LABELS = Object.freeze({
  move: 'Move issue',
  edit: 'Edit issue',
  delete: 'Delete issue',
})

const NAME_LIMIT = 500
const DATE = /^\d{4}-\d{2}-\d{2}$/

export const registerStateOf = (register: IssueRegister): ProjectRegisterState => ({
  sheets: register.sheets ?? [],
  issues: register.issues ?? [],
})

const sameRef = (
  a: Pick<ProjectSheetRevision, 'documentId' | 'pageId'> | undefined,
  b: Pick<ProjectSheetRevision, 'documentId' | 'pageId'> | undefined,
) => a?.documentId === b?.documentId && a?.pageId === b?.pageId

/**
 * `sheet` with every alignment that names no earlier revision of it dropped (the first revision's
 * included); the same object when none is.
 */
export function withValidAlignments<S extends Pick<ProjectSheet, 'revisions'>>(sheet: S): S {
  const earlier = new Set<string>()
  let changed = false
  const revisions = sheet.revisions.map((revision) => {
    const valid = !revision.alignment || earlier.has(revision.alignment.fromRevision)
    earlier.add(revision.pageId)
    if (valid) return revision
    changed = true
    const { alignment: _dropped, ...rest } = revision
    return rest
  })
  return changed ? { ...sheet, revisions } : sheet
}

/**
 * The sheets of `after` whose current (last) revision is another one than in `before` (IO7's count;
 * sheets only in one of them are not counted), in `after`'s order.
 */
export function currentChangedSheets(before: IssueRegister, after: IssueRegister): string[] {
  const was = new Map((before.sheets ?? []).map((sheet) => [sheet.id, sheet.revisions.at(-1)]))
  return (after.sheets ?? [])
    .filter((sheet) => was.has(sheet.id) && !sameRef(was.get(sheet.id), sheet.revisions.at(-1)))
    .map((sheet) => sheet.id)
}

// ── Move (D5) ─────────────────────────────────────────────────────────────────────────────────

/**
 * The register with issue `issueId` moved to `place` (see the file comment), or a refusal. The same
 * register (as `registerStateOf`) when the issue is at that place already.
 */
export function moveIssue(
  register: IssueRegister,
  issueId: string,
  place: IssuePlace,
): ProjectRegisterState | string {
  const state = registerStateOf(register)
  const at = state.issues.findIndex((issue) => issue.id === issueId)
  if (at < 0) return ISSUE_EDIT_REFUSALS.noIssue
  const issue = state.issues[at]!
  const rest = state.issues.filter((each) => each.id !== issueId)
  let to = 0
  if (place.kind === 'after') {
    if (place.issueId === issueId) return state
    const after = rest.findIndex((each) => each.id === place.issueId)
    if (after < 0) return ISSUE_EDIT_REFUSALS.noPlace
    to = after + 1
  }
  if (to === at) return state
  const issues = [...rest.slice(0, to), issue, ...rest.slice(to)]
  const sheets = state.sheets.map((sheet) =>
    sheet.revisions.some((revision) => revision.issueId === issueId)
      ? withValidAlignments(reorderSheet(sheet, issues))
      : sheet,
  )
  return { sheets, issues }
}

// ── Edit (D6) ─────────────────────────────────────────────────────────────────────────────────

/** What Edit… changes: the name and date, and the phase (null or absent: none). */
export interface IssueEdit {
  name: string
  date: string
  phase?: DrawingPhase | null
}

/** Why `edit` cannot be saved on issue `issueId` (the dialog's line), or null. */
export function issueEditRefusal(
  register: IssueRegister,
  issueId: string,
  edit: IssueEdit,
): string | null {
  const issues = register.issues ?? []
  if (!issues.some((issue) => issue.id === issueId)) return ISSUE_EDIT_REFUSALS.noIssue
  const name = edit.name.trim()
  if (!name) return ISSUE_EDIT_REFUSALS.noName
  if (name.length > NAME_LIMIT) return ISSUE_EDIT_REFUSALS.longName
  const other = issueNamed(
    issues.filter((issue) => issue.id !== issueId),
    name,
  )
  if (other) return ISSUE_EDIT_REFUSALS.nameTaken(other.name)
  if (!DATE.test(edit.date.trim())) return ISSUE_EDIT_REFUSALS.badDate
  return null
}

/**
 * The register with issue `issueId`'s name, date and phase from `edit` (trimmed), or a refusal
 * (`issueEditRefusal`). The same register when nothing changes. No revision moves (no neighbour
 * change).
 */
export function editIssue(
  register: IssueRegister,
  issueId: string,
  edit: IssueEdit,
): ProjectRegisterState | string {
  const refusal = issueEditRefusal(register, issueId, edit)
  if (refusal) return refusal
  const state = registerStateOf(register)
  const name = edit.name.trim()
  const date = edit.date.trim()
  const phase = edit.phase ?? undefined
  let changed = false
  const issues = state.issues.map((issue) => {
    if (issue.id !== issueId) return issue
    if (issue.name === name && issue.date === date && issue.phase === phase) return issue
    changed = true
    const { phase: _old, ...rest } = issue
    return { ...rest, name, date, ...(phase ? { phase } : {}) }
  })
  return changed ? { sheets: state.sheets, issues } : state
}

// ── The register steps (IO12) ─────────────────────────────────────────────────────────────────

const refused = (message: string): RegisterStepResult => ({ status: 'refused', message })

/** Move… as one undo step of `store` (no records change: markups follow at read time). */
export function commitIssueMove(
  store: Pick<ProjectSheetStore, 'registerState' | 'commitRegisterStep'>,
  issueId: string,
  place: IssuePlace,
): Promise<RegisterStepResult> {
  const base = store.registerState()
  const register = moveIssue(base, issueId, place)
  if (typeof register === 'string') return Promise.resolve(refused(register))
  return store.commitRegisterStep({ label: ISSUE_STEP_LABELS.move, register, base })
}

/** Edit… as one undo step of `store`. */
export function commitIssueEdit(
  store: Pick<ProjectSheetStore, 'registerState' | 'commitRegisterStep'>,
  issueId: string,
  edit: IssueEdit,
): Promise<RegisterStepResult> {
  const base = store.registerState()
  const register = editIssue(base, issueId, edit)
  if (typeof register === 'string') return Promise.resolve(refused(register))
  return store.commitRegisterStep({ label: ISSUE_STEP_LABELS.edit, register, base })
}
