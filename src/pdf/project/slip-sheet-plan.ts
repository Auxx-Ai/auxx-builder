/**
 * The slip sheet review: which sheet of the set each page of the new revision PDF(s) replaces, as
 * rows the dialog shows and the user may change (another sheet, skip, add as a new sheet). Pure;
 * applying is `commands/slip-sheet.ts` per member, through `PdfSession.slipSheet`.
 *
 * Matching:
 * 1. Each new file gets a **home member**: the member most of its labeled pages match by label;
 *    with no label match, the first member with as many sheets as the file has pages, else the
 *    first member (the only one in the "this document" scope).
 * 2. A page with a label of its own matches the first sheet with that label (trimmed,
 *    case-insensitive; set order, then page order) not taken yet; unmatched, it is added as a new
 *    sheet to its file's home member (C5).
 * 3. A page without a label of its own (none, blank, or its own page number, as a file without
 *    page labels reads) matches **by order within the home member**: the home member's sheets not
 *    taken yet, in order; past the last one it is added as a new sheet.
 *
 * An added page goes after the sheet the file's previous replacing page in that member replaces
 * (so a new sheet lands beside its neighbors), else at the member's end.
 *
 * **Into split files**: with `groupOf` (a sheet number's group, the volume split's key), the
 * members carry their `group` and a labeled page matching no sheet goes to the member of its own
 * group, not to its file's home member; a group no member has is a row "Add as new file"
 * (`new-file`), written as a split file of its own when applied (`slipSheetNewFiles`). Members none
 * of whose sheets the plan touches are "Not in the re-issue" (`slipSheetUntouchedMembers`); nothing
 * is removed from them.
 *
 * **An issue**: with `isDrawing`, a page whose label is no drawing's sheet number (none, a
 * narrative, a sketch SK-) is skipped by default with the note "Kept in the issue" instead of
 * matched by order; with `newFiles: false` (an issue of members that are not split), a group no
 * member has goes to the home member, not a new file.
 */

/** A member PDF of the set (or the one open PDF): its current pages in order. */
export interface SlipSheetMember {
  documentId: string
  name: string
  pages: readonly { id: string; label: string }[]
  /** Its group in a volume split: where a page of that group matching no sheet goes. */
  group?: string | null
}

/** A new revision PDF: its pages' labels from the file (null: the file gives none). */
export interface SlipSheetFile {
  fileId: string
  fileName: string
  pages: readonly { label: string | null }[]
}

export type SlipSheetAction =
  | { kind: 'replace'; documentId: string; pageId: string }
  | { kind: 'add'; documentId: string; afterPageId: string | null }
  /** A new split file of `group` (with `groupOf` only): no member has the group yet. */
  | { kind: 'new-file'; group: string }
  | { kind: 'skip' }

export interface SlipSheetRow {
  fileId: string
  /** The page of the new file, from 0. */
  pageIndex: number
  /** The page's label as shown (its own, else its number). */
  label: string
  /** How the suggested sheet was found; null: not matched (added as a new sheet). */
  by: 'label' | 'order' | null
  action: SlipSheetAction
  /** Why the suggestion is what it is, shown instead of the match ("Kept in the issue", VS17). */
  note?: string
}

/** The note on an issue's page that is no drawing, skipped by default (VS17). */
export const KEPT_IN_ISSUE_NOTE = 'Kept in the issue'

/** One member's part of the plan, as `PdfSession.slipSheet` takes it. */
export interface SlipSheetMemberPlan {
  documentId: string
  replacements: { fileId: string; pageIndex: number; oldPageId: string }[]
  additions: {
    fileId: string
    pageIndex: number
    afterPageId: string | null
    label: string | null
  }[]
}

const key = (label: string) => label.trim().toLowerCase()

/** Today as an issue's date (VS18): the local ISO date, "2026-10-21". */
export function issueDateToday(now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

/** The page's own label, or null when it has none (blank, or just its page number). */
export function ownLabel(label: string | null, pageIndex: number): string | null {
  const trimmed = label?.trim() ?? ''
  return trimmed && trimmed !== String(pageIndex + 1) ? trimmed : null
}

export interface SlipSheetPlanOptions {
  /**
   * Into split files: a sheet number's group (`volumeKeyOf`), or null. A labeled page matching no
   * sheet goes to the member of its group, else to a new file of the group.
   */
  groupOf?: (label: string) => string | null
  /**
   * An issue (VS17): whether a page's own label is a drawing's sheet number. A page without one is
   * skipped with the note "Kept in the issue", not matched by order.
   */
  isDrawing?: (label: string) => boolean
  /** With `groupOf`: whether a group no member has is a new file (default) or the home member's. */
  newFiles?: boolean
}

export function planSlipSheet(
  members: readonly SlipSheetMember[],
  files: readonly SlipSheetFile[],
  options: SlipSheetPlanOptions = {},
): SlipSheetRow[] {
  if (!members.length) return []
  const taken = new Set<string>()
  const byLabel = new Map<string, { documentId: string; pageId: string }[]>()
  for (const member of members)
    for (const page of member.pages) {
      const k = key(page.label)
      if (!k) continue
      const list = byLabel.get(k)
      const sheet = { documentId: member.documentId, pageId: page.id }
      if (list) list.push(sheet)
      else byLabel.set(k, [sheet])
    }
  const rows: SlipSheetRow[] = []
  for (const file of files) {
    const labels = file.pages.map((page, index) => ownLabel(page.label, index))
    const home = homeMember(members, file, labels, byLabel)
    const fileRows: SlipSheetRow[] = file.pages.map((page, pageIndex) => {
      const label = labels[pageIndex]
      const shown = label ?? (page.label?.trim() || String(pageIndex + 1))
      const base = { fileId: file.fileId, pageIndex, label: shown }
      if (options.isDrawing && (label === null || !options.isDrawing(label)))
        return { ...base, by: null, action: { kind: 'skip' }, note: KEPT_IN_ISSUE_NOTE }
      if (label === null) return { ...base, by: null, action: { kind: 'skip' } }
      const sheet = byLabel.get(key(label))?.find((item) => !taken.has(item.pageId))
      if (!sheet) return { ...base, by: null, action: { kind: 'skip' } }
      taken.add(sheet.pageId)
      return { ...base, by: 'label', action: { kind: 'replace', ...sheet } }
    })
    // Pages without a label of their own, by order within the home member.
    const left = home.pages.filter((page) => !taken.has(page.id))
    let next = 0
    fileRows.forEach((row, index) => {
      if (labels[index] !== null || row.note || next >= left.length) return
      const page = left[next++]
      taken.add(page.id)
      row.by = 'order'
      row.action = { kind: 'replace', documentId: home.documentId, pageId: page.id }
    })
    // The rest: new sheets of their group's member (split files) or of the home member, beside
    // their neighbors; a group without a member is a new file.
    fileRows.forEach((row, index) => {
      if (row.action.kind !== 'skip' || row.note) return
      const label = labels[index]
      const group = label !== null && options.groupOf ? options.groupOf(label) : null
      const target = group ? members.find((member) => member.group === group) : undefined
      if (group && !target && options.newFiles !== false) {
        row.action = { kind: 'new-file', group }
        return
      }
      const documentId = (target ?? home).documentId
      row.action = {
        kind: 'add',
        documentId,
        afterPageId: defaultAfterPageId(fileRows.slice(0, index), documentId),
      }
    })
    rows.push(...fileRows)
  }
  return rows
}

function homeMember(
  members: readonly SlipSheetMember[],
  file: SlipSheetFile,
  labels: readonly (string | null)[],
  byLabel: ReadonlyMap<string, { documentId: string }[]>,
): SlipSheetMember {
  const votes = new Map<string, number>()
  for (const label of labels) {
    const documentId = label === null ? undefined : byLabel.get(key(label))?.[0]?.documentId
    if (documentId) votes.set(documentId, (votes.get(documentId) ?? 0) + 1)
  }
  let best: SlipSheetMember | undefined
  for (const member of members)
    if ((votes.get(member.documentId) ?? 0) > (best ? (votes.get(best.documentId) ?? 0) : 0))
      best = member
  return (
    best ??
    members.find((member) => member.pages.length === file.pages.length) ??
    (members[0] as SlipSheetMember)
  )
}

/**
 * Where an added page goes by default: after the sheet the nearest earlier row of `before` (the
 * same file's rows above it) replaces in `documentId`, else at the end (null).
 */
export function defaultAfterPageId(
  before: readonly SlipSheetRow[],
  documentId: string,
): string | null {
  for (let i = before.length - 1; i >= 0; i--) {
    const action = before[i].action
    if (action.kind === 'replace' && action.documentId === documentId) return action.pageId
  }
  return null
}

/** The rows with row `index` given `action` (an add without a place gets the default one). */
export function withRowAction(
  rows: readonly SlipSheetRow[],
  index: number,
  action: SlipSheetAction,
): SlipSheetRow[] {
  const row = rows[index]
  if (!row) return [...rows]
  const placed =
    action.kind === 'add' && action.afterPageId === null
      ? {
          ...action,
          afterPageId: defaultAfterPageId(
            rows.slice(0, index).filter((item) => item.fileId === row.fileId),
            action.documentId,
          ),
        }
      : action
  return rows.map((item, i) => (i === index ? { ...item, action: placed } : item))
}

/** Why the plan cannot be applied (a sheet replaced twice, a sheet or member gone); empty: it can. */
export function slipSheetPlanErrors(
  rows: readonly SlipSheetRow[],
  members: readonly SlipSheetMember[],
): string[] {
  const errors: string[] = []
  const sheets = new Map<string, { member: SlipSheetMember; label: string }>()
  for (const member of members)
    for (const page of member.pages) sheets.set(page.id, { member, label: page.label })
  const memberIds = new Set(members.map((member) => member.documentId))
  const replaced = new Set<string>()
  for (const row of rows) {
    const action = row.action
    if (action.kind === 'skip' || action.kind === 'new-file') continue
    if (!memberIds.has(action.documentId)) {
      errors.push(`Page ${row.label} goes to a PDF that is not in the list.`)
      continue
    }
    if (action.kind === 'add') continue
    const sheet = sheets.get(action.pageId)
    if (!sheet || sheet.member.documentId !== action.documentId)
      errors.push(`Page ${row.label} replaces a sheet that is no longer there.`)
    else if (replaced.has(action.pageId))
      errors.push(`Sheet ${sheet.label} is replaced by more than one page.`)
    else replaced.add(action.pageId)
  }
  if (!rows.some((row) => row.action.kind !== 'skip')) errors.push('Every page is skipped.')
  return errors
}

/** The plan per member, in set order (members with nothing to do left out). */
export function slipSheetMemberPlans(
  rows: readonly SlipSheetRow[],
  members: readonly SlipSheetMember[],
  files: readonly SlipSheetFile[],
): SlipSheetMemberPlan[] {
  const labels = new Map(files.map((file) => [file.fileId, file.pages]))
  return members.flatMap((member) => {
    const plan: SlipSheetMemberPlan = {
      documentId: member.documentId,
      replacements: [],
      additions: [],
    }
    for (const row of rows) {
      const action = row.action
      if (
        action.kind === 'skip' ||
        action.kind === 'new-file' ||
        action.documentId !== member.documentId
      )
        continue
      if (action.kind === 'replace')
        plan.replacements.push({
          fileId: row.fileId,
          pageIndex: row.pageIndex,
          oldPageId: action.pageId,
        })
      else
        plan.additions.push({
          fileId: row.fileId,
          pageIndex: row.pageIndex,
          afterPageId: action.afterPageId,
          label: ownLabel(labels.get(row.fileId)?.[row.pageIndex]?.label ?? null, row.pageIndex),
        })
    }
    return plan.replacements.length || plan.additions.length ? [plan] : []
  })
}

/** A new split file of a plan: its group and the new pages it holds, in plan order. */
export interface SlipSheetNewFile {
  group: string
  pages: { fileId: string; pageIndex: number; label: string | null }[]
}

/** The plan's new files (rows "Add as new file"), one per group, in the order rows name them. */
export function slipSheetNewFiles(
  rows: readonly SlipSheetRow[],
  files: readonly SlipSheetFile[],
): SlipSheetNewFile[] {
  const labels = new Map(files.map((file) => [file.fileId, file.pages]))
  const out = new Map<string, SlipSheetNewFile>()
  for (const row of rows) {
    if (row.action.kind !== 'new-file') continue
    const group = row.action.group
    let entry = out.get(group)
    if (!entry) out.set(group, (entry = { group, pages: [] }))
    entry.pages.push({
      fileId: row.fileId,
      pageIndex: row.pageIndex,
      label: ownLabel(labels.get(row.fileId)?.[row.pageIndex]?.label ?? null, row.pageIndex),
    })
  }
  return [...out.values()]
}

/**
 * The members the plan neither replaces a sheet of nor adds a page to, in member order; nothing is
 * removed from them.
 */
export function slipSheetUntouchedMembers(
  rows: readonly SlipSheetRow[],
  members: readonly SlipSheetMember[],
): SlipSheetMember[] {
  const touched = new Set<string>()
  for (const row of rows)
    if (row.action.kind === 'replace' || row.action.kind === 'add')
      touched.add(row.action.documentId)
  return members.filter((member) => !touched.has(member.documentId))
}
