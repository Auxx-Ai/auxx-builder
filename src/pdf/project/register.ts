/**
 * The drawing register and issues of a project: pure edits of a `ProjectDocument`. The saved shape
 * and its validation are `src/persistence/project-register.ts`.
 *
 * - **Filling from the drawing index** (`fillRegister`): each member PDF's pages, an earlier
 *   version of a sheet (a slip sheet inside one PDF, `pageVersions`) before the page that replaced
 *   it, are matched to the register's sheets by sheet number (the index's reading, else the page's
 *   own label; trimmed, case-insensitive, as slip sheets match labels). A page already in the
 *   register only refreshes its sheet's title (unless the sheet was corrected by hand, `edited`); a
 *   page with a known number becomes a new revision of that sheet; the rest become new sheets.
 *   Pages without a sheet number are left out. The new revisions are one new issue's ("Issue N",
 *   `defaultIssueName`; every revision has an issue, issue order IO4).
 * - **Bringing in an issue** (`planIssue`, `applyIssue`): the new PDFs' pages are matched to the
 *   register's sheets as the slip sheet review matches them (by own label, not taken yet), shown in
 *   the same review table; a revision page adds a revision to its sheet with the issue, a new page
 *   a new sheet; a page the register holds already keeps its issue. The issue goes at its place in
 *   the project's history (issue order; absent: the end). The pairs (replaced revision → new
 *   revision) are returned for carrying markups forward and for Compare.
 * - **Transmittal log** (`transmittalRows`, `transmittalCsv`): the issues in date order with their
 *   sheets.
 */
import type { DrawingPhase } from '../../guides/phase'
import {
  isHiddenMember,
  reviseProjectDocument,
  type ProjectDocument,
  projectMemberKind,
} from '../../persistence/project-document'
import {
  createRegisterIndex,
  currentRevision,
  defaultIssueName,
  isSupersededInRegister,
  type ProjectIssue,
  registerIndex,
  type ProjectSheet,
  type ProjectSheetRevision,
  sheetOfPage,
} from '../../persistence/project-register'
import { sheetNumberDiscipline } from '../../persistence/set-disciplines'
import { CSV_LINE_END } from '../../ui/grid/csv'
import { csvLine } from '../list/csv'
import { insertionIndex, type IssuePlace, placeRank } from './issue-place'
import {
  type NeighbourChange,
  neighbourChanges,
  type RevisionRef,
  revisionOrder,
} from './neighbour-changes'
import { ownLabel } from './slip-sheet-plan'

/** A member PDF as the register reads it: its pages and earlier versions, and the index's sheets. */
export interface RegisterDocument {
  documentId: string
  pages: readonly { id: string; label: string; previousVersionId?: string }[]
  pageVersions?: readonly { id: string; label: string; previousVersionId?: string }[]
  /** The drawing index's sheet reading by page id (`IndexedSheet`); absent: not indexed. */
  indexed?: ReadonlyMap<string, { sheetNumber: string | null; title: string | null }>
}

const newSheetId = () => `sheet-${crypto.randomUUID()}`

/** The pages of `document` in register order: each sheet's earlier versions first. */
function registerPages(document: RegisterDocument) {
  const versions = new Map((document.pageVersions ?? []).map((page) => [page.id, page]))
  const out: { id: string; label: string; index: number }[] = []
  document.pages.forEach((page, index) => {
    const chain: { id: string; label: string }[] = []
    let previous = page.previousVersionId
    while (previous && chain.length < versions.size) {
      const version = versions.get(previous)
      if (!version) break
      chain.unshift(version)
      previous = version.previousVersionId
    }
    for (const version of chain) out.push({ id: version.id, label: version.label, index })
    out.push({ id: page.id, label: page.label, index })
  })
  return out
}

/**
 * The project with its register filled from `documents` (member PDFs, in project order); the same
 * object when nothing changes. References are read as members are: a referenced PDF's sheets are
 * this project's sheets too. Hidden members (a split volume's source, an issue PDF whose pages were
 * slipped in, VS6, VS16) are not drawings of the register: their pages are left out.
 */
export function fillRegister(
  project: ProjectDocument,
  documents: readonly RegisterDocument[],
  newId: () => string = newSheetId,
  issue: { id: string; date: string } = {
    id: `issue-${crypto.randomUUID()}`,
    date: new Date().toISOString().slice(0, 10),
  },
): ProjectDocument {
  const members = new Set(
    project.members
      .filter((member) => projectMemberKind(member) === 'pdf' && !isHiddenMember(member))
      .map((member) => member.documentId),
  )
  let changed = false
  const sheets: ProjectSheet[] = structuredClone(project.sheets ?? [])
  // Looked up per page, and grown as pages are added: the index's own `addSheet`/`addRevision`.
  const register = createRegisterIndex(sheets)
  // The PDFs that added revisions: the new issue's.
  const documentIds: string[] = []
  for (const document of documents) {
    if (!members.has(document.documentId)) continue
    for (const page of registerPages(document)) {
      const read = document.indexed?.get(page.id)
      const number = read?.sheetNumber?.trim() || ownLabel(page.label, page.index)
      const title = read?.title?.trim() || undefined
      const found = register.ofPage(document.documentId, page.id)
      if (found) {
        if (title && !found.sheet.edited && found.current && found.sheet.title !== title) {
          found.sheet.title = title
          changed = true
        }
        continue
      }
      if (!number) continue
      const revision: ProjectSheetRevision = {
        documentId: document.documentId,
        pageId: page.id,
        issueId: issue.id,
      }
      if (!documentIds.includes(document.documentId)) documentIds.push(document.documentId)
      const sheet = register.byNumberOrAlias(number)
      if (sheet) {
        register.addRevision(sheet, revision)
        if (title && !sheet.edited) sheet.title = title
      } else {
        const discipline = sheetNumberDiscipline(number)
        register.addSheet({
          id: newId(),
          number,
          ...(title && { title }),
          ...(discipline && { discipline }),
          revisions: [revision],
        })
      }
      changed = true
    }
  }
  if (!changed) return project
  return reviseProjectDocument(project, (draft) => {
    draft.sheets = sheets
    if (documentIds.length)
      draft.issues = [
        ...(draft.issues ?? []),
        { id: issue.id, name: defaultIssueName(project), date: issue.date, documentIds },
      ]
  })
}

/** A hand correction of a sheet's number or title (wins over the index from now on). */
export function editRegisterSheet(
  project: ProjectDocument,
  sheetId: string,
  change: { number?: string; title?: string | null },
): ProjectDocument {
  const sheet = project.sheets?.find((candidate) => candidate.id === sheetId)
  if (!sheet) return project
  const number = change.number?.trim()
  const title = change.title === null ? '' : change.title?.trim()
  if (
    (number === undefined || number === sheet.number) &&
    (title === undefined || title === (sheet.title ?? ''))
  )
    return project
  return reviseProjectDocument(project, (draft) => {
    const target = draft.sheets!.find((candidate) => candidate.id === sheetId)!
    if (number) target.number = number
    if (title !== undefined) {
      if (title) target.title = title
      else delete target.title
    }
    target.edited = true
  })
}

/** A revision's label as the title block names it, by hand. */
export function setRevisionLabel(
  project: ProjectDocument,
  ref: { documentId: string; pageId: string },
  revision: string | null,
): ProjectDocument {
  const found = sheetOfPage(project.sheets, ref.documentId, ref.pageId)
  if (
    !found ||
    (found.sheet.revisions[found.index].revision ?? null) === (revision?.trim() || null)
  )
    return project
  return reviseProjectDocument(project, (draft) => {
    const target = sheetOfPage(draft.sheets, ref.documentId, ref.pageId)!
    const entry = target.sheet.revisions[target.index]
    if (revision?.trim()) entry.revision = revision.trim()
    else delete entry.revision
  })
}

// ── Bringing in an issue ─────────────────────────────────────────────────────────────────────

/** A new PDF of an issue: its pages' labels from the file (null: none). */
export interface IssueFile {
  fileId: string
  fileName: string
  pages: readonly { label: string | null }[]
}

export type IssueRowAction =
  | { kind: 'revise'; sheetId: string }
  | { kind: 'new' }
  | { kind: 'skip' }

export interface IssueRow {
  fileId: string
  pageIndex: number
  /** The page's label as shown (its own, else its number). */
  label: string
  /** How the sheet was found; null: no sheet of that number (a new sheet). */
  by: 'number' | null
  action: IssueRowAction
}

/**
 * The review of an issue: each new page matched to the register's sheet of its own label (not
 * taken by an earlier page); unmatched pages become new sheets (C5).
 */
export function planIssue(project: ProjectDocument, files: readonly IssueFile[]): IssueRow[] {
  const register = registerIndex(project.sheets)
  const taken = new Set<string>()
  const rows: IssueRow[] = []
  for (const file of files)
    file.pages.forEach((page, pageIndex) => {
      const own = ownLabel(page.label, pageIndex)
      const label = own ?? String(pageIndex + 1)
      const sheet = own ? register.byNumberOrAlias(own) : undefined
      if (sheet && !taken.has(sheet.id)) {
        taken.add(sheet.id)
        rows.push({
          fileId: file.fileId,
          pageIndex,
          label,
          by: 'number',
          action: { kind: 'revise', sheetId: sheet.id },
        })
      } else rows.push({ fileId: file.fileId, pageIndex, label, by: null, action: { kind: 'new' } })
    })
  return rows
}

/** `rows` with row `index` set to `action`; a sheet chosen elsewhere is freed there (new sheet). */
export function withIssueRowAction(
  rows: readonly IssueRow[],
  index: number,
  action: IssueRowAction,
): IssueRow[] {
  return rows.map((row, at) => {
    if (at === index) return { ...row, action, by: action.kind === 'revise' ? row.by : null }
    if (
      action.kind === 'revise' &&
      row.action.kind === 'revise' &&
      row.action.sheetId === action.sheetId
    )
      return { ...row, action: { kind: 'new' }, by: null }
    return row
  })
}

/** Why the review cannot be applied, or none. */
export function issuePlanErrors(rows: readonly IssueRow[], name: string, date: string): string[] {
  const errors: string[] = []
  if (!name.trim()) errors.push('Name the issue.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date.trim())) errors.push('Give the issue a date (YYYY-MM-DD).')
  if (!rows.some((row) => row.action.kind !== 'skip')) errors.push('Every page is skipped.')
  return errors
}

/** A replaced revision and the new revision of the same sheet: carried forward and compared. */
export interface IssuePair {
  sheetId: string
  older: { documentId: string; pageId: string }
  newer: { documentId: string; pageId: string }
}

/**
 * The project with the issue recorded: the issue (with the documents brought in), a revision per
 * revising row, a new sheet per new row. `pagesOf(fileId)` gives the library document the file
 * became and its page ids in file order. `place` (issue order): where the issue goes in the
 * project's history; absent, the end, as before issue order. Each revision goes where its issue
 * ranks in its sheet (`insertionIndex`). The pairs are the revising rows' that became current
 * (older: the sheet's current revision before the issue); a revision placed before the current one
 * is history (IO13) and no pair. `neighbours`: the revised sheets' neighbour changes (D4).
 */
export function applyIssue(
  project: ProjectDocument,
  input: {
    issue: { id: string; name: string; date: string; phase?: DrawingPhase }
    place?: IssuePlace
    rows: readonly IssueRow[]
    pagesOf: (fileId: string) => { documentId: string; pageIds: readonly string[] } | null
    newId?: () => string
  },
): { project: ProjectDocument; pairs: IssuePair[]; neighbours: NeighbourChange[] } {
  const newId = input.newId ?? newSheetId
  const pairs: IssuePair[] = []
  const documentIds: string[] = []
  // The issue at its place in the project's issues (D2); its revisions after its own.
  const issues = project.issues ?? []
  const issueAt = input.place ? placeRank(input.place, issues) + 1 : issues.length
  const order = [...issues.slice(0, issueAt), { id: input.issue.id }, ...issues.slice(issueAt)]
  const ownPlace: IssuePlace = { kind: 'after', issueId: input.issue.id }
  const before = new Map<string, RevisionRef[]>()
  const next = reviseProjectDocument(project, (draft) => {
    const sheets = draft.sheets ?? []
    const register = createRegisterIndex(sheets)
    for (const row of input.rows) {
      if (row.action.kind === 'skip') continue
      const file = input.pagesOf(row.fileId)
      const pageId = file?.pageIds[row.pageIndex]
      if (!file || !pageId) continue
      if (!documentIds.includes(file.documentId)) documentIds.push(file.documentId)
      const revision: ProjectSheetRevision = {
        documentId: file.documentId,
        pageId,
        issueId: input.issue.id,
        date: input.issue.date,
      }
      // A page the register holds already (the PDF was a member before): it keeps its issue.
      if (register.ofPage(file.documentId, pageId)) continue
      const sheetId = row.action.kind === 'revise' ? row.action.sheetId : null
      const sheet = sheetId ? register.byId(sheetId) : undefined
      if (sheet) {
        if (!before.has(sheet.id)) before.set(sheet.id, revisionOrder(sheet))
        const index = insertionIndex(sheet, order, ownPlace)
        if (index === sheet.revisions.length) {
          const older = currentRevision(sheet)
          pairs.push({
            sheetId: sheet.id,
            older: { documentId: older.documentId, pageId: older.pageId },
            newer: { documentId: file.documentId, pageId },
          })
        }
        register.insertRevision(sheet, revision, index)
      } else {
        const number = register.byNumber(row.label)
          ? `${row.label} (${input.issue.name})`
          : row.label
        const discipline = sheetNumberDiscipline(number)
        register.addSheet({
          id: newId(),
          number,
          ...(discipline && { discipline }),
          revisions: [revision],
        })
      }
    }
    draft.sheets = sheets
    const issue: ProjectIssue = {
      id: input.issue.id,
      name: input.issue.name.trim(),
      date: input.issue.date.trim(),
      ...(input.issue.phase && { phase: input.issue.phase }),
      documentIds,
    }
    const held = draft.issues ?? []
    draft.issues = [...held.slice(0, issueAt), issue, ...held.slice(issueAt)]
  })
  return { project: next, pairs, neighbours: neighbourChanges(before, next.sheets ?? []) }
}

/** The pairs an issue brought in (its revisions and the ones before them), from the register. */
export function issuePairs(project: ProjectDocument, issueId: string): IssuePair[] {
  const pairs: IssuePair[] = []
  for (const sheet of project.sheets ?? [])
    sheet.revisions.forEach((revision, index) => {
      if (revision.issueId !== issueId || index === 0) return
      const older = sheet.revisions[index - 1]
      pairs.push({
        sheetId: sheet.id,
        older: { documentId: older.documentId, pageId: older.pageId },
        newer: { documentId: revision.documentId, pageId: revision.pageId },
      })
    })
  return pairs
}

// ── Transmittal log ──────────────────────────────────────────────────────────────────────────

export interface TransmittalRow {
  issue: string
  date: string
  phase: string
  sheet: string
  title: string
  revision: string
  file: string
}

/** The issues in date order (then as saved), each with the sheets that came in with it. */
export function transmittalRows(
  project: ProjectDocument,
  nameOf: (documentId: string) => string,
): TransmittalRow[] {
  const issues = [...(project.issues ?? [])]
    .map((issue, order) => ({ issue, order }))
    .sort((a, b) =>
      a.issue.date < b.issue.date ? -1 : a.issue.date > b.issue.date ? 1 : a.order - b.order,
    )
  const rows: TransmittalRow[] = []
  for (const { issue } of issues)
    for (const sheet of project.sheets ?? [])
      for (const revision of sheet.revisions)
        if (revision.issueId === issue.id)
          rows.push({
            issue: issue.name,
            date: issue.date,
            phase: issue.phase ?? '',
            sheet: sheet.number,
            title: sheet.title ?? '',
            revision: revision.revision ?? '',
            file: nameOf(revision.documentId),
          })
  return rows
}

export const TRANSMITTAL_COLUMNS = [
  'Issue',
  'Date',
  'Phase',
  'Sheet',
  'Title',
  'Revision',
  'File',
] as const

/** The transmittal log as CSV (RFC 4180, a header row). */
export function transmittalCsv(rows: readonly TransmittalRow[]): string {
  return (
    [
      [...TRANSMITTAL_COLUMNS],
      ...rows.map((row) => [
        row.issue,
        row.date,
        row.phase,
        row.sheet,
        row.title,
        row.revision,
        row.file,
      ]),
    ]
      .map(csvLine)
      .join(CSV_LINE_END) + CSV_LINE_END
  )
}

/**
 * `document` with only the pages that are current revisions in the register (a page the register
 * holds as an earlier revision of a sheet left out): what links, Batch Link, the project search and
 * Export project read. The same object when nothing is left out.
 */
export function currentRevisionDocument<
  D extends { documentId: string; pages: readonly { id: string }[] },
>(document: D, sheets: readonly ProjectSheet[] | undefined): D {
  if (!sheets?.length) return document
  const pages = document.pages.filter(
    (page) => !isSupersededInRegister(sheets, document.documentId, page.id),
  )
  return pages.length === document.pages.length ? document : { ...document, pages }
}
