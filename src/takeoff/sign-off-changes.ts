/**
 * What changed since the last issue: pure. A sheet is fingerprinted as the workbook reads it at an
 * issue, and read again to compare: rows added, removed and changed, by id, and each shown total
 * that moved. No bid is read, so a change here is the takeoff's own; a Frozen bid takes it by
 * Source changes as it always did.
 */
import type {
  ProjectTakeoffIssue,
  TakeoffIssueRow,
  TakeoffIssueSheet,
  TakeoffIssueTotal,
  TakeoffSignature,
  ProjectTakeoffSheetSignOff,
} from '../project-records/takeoff-sign-off'
import type { TakeoffRow, TakeoffValue } from './contract/row'
import type { WorkbookSheetRead } from './workbook-read'

/** cyrb53: enough to tell a row's values apart, short enough to keep one per row. */
function hash(text: string): string {
  let a = 0xdeadbeef
  let b = 0x41c6ce57
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at)
    a = Math.imul(a ^ code, 2654435761)
    b = Math.imul(b ^ code, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
}

const sorted = <T>(map: Readonly<Record<string, TakeoffValue<T>>>) =>
  Object.keys(map)
    .sort()
    .map((key) => [key, map[key].value])

/** A row's values: its condition, measures, inputs and categories; not its label or origins. */
export const takeoffRowDigest = (
  row: Pick<TakeoffRow, 'condition' | 'measures' | 'inputs' | 'categories'>,
): string =>
  hash(
    JSON.stringify([
      row.condition.id,
      sorted(row.measures),
      sorted(row.inputs),
      sorted(row.categories),
    ]),
  )

/** What a grid's grand total shows, by header: the sheet's totals as a person reads them. */
function shownTotals({ grid }: Pick<WorkbookSheetRead, 'grid'>): TakeoffIssueTotal[] {
  const total = grid.rows.find((row) => row.kind === 'grand-total')
  if (!total) return []
  return grid.columns.flatMap(({ id, header, field }) => {
    const value = total.values[id]
    // A column's count of lines is no quantity: a row added says so itself.
    return field.aggregate !== 'count' && typeof value === 'number' && Number.isFinite(value)
      ? [{ header, value }]
      : []
  })
}

const nameOf = (signature: TakeoffSignature | undefined) => signature?.name

/** `read` as an issue holds it. Read it with no bid: an issue is the takeoff's. */
export function issueSheetOf(
  read: Pick<WorkbookSheetRead, 'element' | 'rows' | 'grid'>,
  signOff: ProjectTakeoffSheetSignOff | undefined,
): TakeoffIssueSheet {
  const takeoffBy = nameOf(signOff?.takeoffBy)
  const reviewedBy = nameOf(signOff?.reviewedBy)
  return {
    elementId: read.element.id,
    label: read.element.label,
    rowCount: read.rows.length,
    ...(takeoffBy ? { takeoffBy } : {}),
    ...(reviewedBy ? { reviewedBy } : {}),
    ...(signOff?.plansDated ? { plansDated: signOff.plansDated } : {}),
    totals: shownTotals(read),
    rows: read.rows.map((row) => ({
      id: row.id,
      label: row.label,
      digest: takeoffRowDigest(row),
    })),
  }
}

/** A total that moved. A column that came or went has null on that side. */
export interface TakeoffTotalChange {
  header: string
  before: number | null
  after: number | null
}

/** One sheet's changes; only a sheet with some is listed. */
export interface TakeoffSheetChanges {
  elementId: string
  label: string
  added: readonly { id: string; label: string }[]
  removed: readonly { id: string; label: string }[]
  changed: readonly { id: string; label: string }[]
  totals: readonly TakeoffTotalChange[]
}

export interface TakeoffChanges {
  issue: Pick<ProjectTakeoffIssue, 'id' | 'number' | 'at' | 'by'>
  sheets: readonly TakeoffSheetChanges[]
}

function sheetChanges(
  before: TakeoffIssueSheet | undefined,
  after: TakeoffIssueSheet | undefined,
): TakeoffSheetChanges | null {
  const was = new Map<string, TakeoffIssueRow>((before?.rows ?? []).map((row) => [row.id, row]))
  const now = after?.rows ?? []
  const present = new Set(now.map((row) => row.id))
  const pick = ({ id, label }: TakeoffIssueRow) => ({ id, label })
  const added = now.filter((row) => !was.has(row.id)).map(pick)
  const changed = now
    .filter((row) => was.has(row.id) && was.get(row.id)?.digest !== row.digest)
    .map(pick)
  const removed = (before?.rows ?? []).filter((row) => !present.has(row.id)).map(pick)
  const headers = new Set(
    [...(before?.totals ?? []), ...(after?.totals ?? [])].map((t) => t.header),
  )
  const valueIn = (sheet: TakeoffIssueSheet | undefined, header: string) =>
    sheet?.totals.find((total) => total.header === header)?.value ?? null
  const totals = [...headers].flatMap((header) => {
    const from = valueIn(before, header)
    const to = valueIn(after, header)
    return from === to ? [] : [{ header, before: from, after: to }]
  })
  if (!added.length && !removed.length && !changed.length && !totals.length) return null
  const held = after ?? before
  if (!held) return null
  return { elementId: held.elementId, label: held.label, added, removed, changed, totals }
}

/** What differs between `issue` and the sheets as they read now. */
export function takeoffChanges(
  issue: ProjectTakeoffIssue,
  current: readonly TakeoffIssueSheet[],
): TakeoffChanges {
  const was = new Map(issue.sheets.map((sheet) => [sheet.elementId, sheet]))
  const now = new Map(current.map((sheet) => [sheet.elementId, sheet]))
  const ids = [...new Set([...now.keys(), ...was.keys()])]
  const { id, number, at, by } = issue
  return {
    issue: { id, number, at, by },
    sheets: ids.flatMap((elementId) => sheetChanges(was.get(elementId), now.get(elementId)) ?? []),
  }
}
