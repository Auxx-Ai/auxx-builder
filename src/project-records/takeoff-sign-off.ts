/**
 * The takeoff's sign-off, saved on the project document as `takeoffSignOff`: per sheet of the
 * workbook (a tab, `TakeoffElement.id`) who took it off, who reviewed it and the date of the plans
 * it read, and the issues made of the takeoff.
 *
 * - **No number here.** Nothing reads this to price or to measure: it is a statement about rows,
 *   kept apart from `takeoffRows`, so a sign-off cannot move a quantity, and neither moves a bid.
 * - **An issue** keeps what later comparing needs: each sheet's name, signatures and shown totals.
 *   Only the latest keeps its rows' fingerprints (`rows`), since "changes since the last issue"
 *   reads no other, and a project of 24,000 rows should not hold that list once per issue.
 *
 * Pure: the shapes, their validation and the edits. `src/project-records` is what both the library
 * and the Estimator's core may read, so nothing here names either.
 */
import {
  isFiniteNumber,
  isNonBlankText,
  isPlainObject,
  isSafeId,
  keysOf,
  unsupportedKeys,
} from '../model/validation'

/** One person's mark on a sheet. */
export interface TakeoffSignature {
  name: string
  /** ISO 8601. */
  at: string
  /** The project's team row of that name (`ProjectTeamMember.id`), when there is one. */
  teamMemberId?: string
  /** Written by the agent in that person's name, so a reader can tell. */
  viaAgent?: true
}

/** One sheet's sign-off. At least one of the three is present. */
export interface ProjectTakeoffSheetSignOff {
  /** `TakeoffElement.id`: the template group's id, a family's key, or Unsorted. */
  elementId: string
  /** The sheet's name when last signed, for a tab that has gone since. */
  label: string
  takeoffBy?: TakeoffSignature
  reviewedBy?: TakeoffSignature
  /** The date of the plans the sheet read: `2026-10-30`. */
  plansDated?: string
}

/** A sheet total as the workbook shows it: its column's header, with the unit. */
export interface TakeoffIssueTotal {
  header: string
  value: number
}

/** A row as it stood at an issue. */
export interface TakeoffIssueRow {
  /** `takeoffRowId`: compared, never parsed. */
  id: string
  label: string
  /** Of the row's values (`takeoffRowDigest`). */
  digest: string
}

/** A sheet as it stood at an issue. */
export interface TakeoffIssueSheet {
  elementId: string
  label: string
  rowCount: number
  takeoffBy?: string
  reviewedBy?: string
  plansDated?: string
  totals: TakeoffIssueTotal[]
  /** The latest issue only. */
  rows?: TakeoffIssueRow[]
}

/** One issue of the takeoff. */
export interface ProjectTakeoffIssue {
  id: string
  /** 1, 2…: never reused while an issue holds it. */
  number: number
  /** ISO 8601. */
  at: string
  by: string
  viaAgent?: true
  note?: string
  sheets: TakeoffIssueSheet[]
}

/** The takeoff's sign-off. Each list is present only with at least one entry. */
export interface ProjectTakeoffSignOff {
  sheets?: ProjectTakeoffSheetSignOff[]
  /** Oldest first. */
  issues?: ProjectTakeoffIssue[]
}

const ROOT_KEYS = keysOf<ProjectTakeoffSignOff>()(['sheets', 'issues'])
const SIGNATURE_KEYS = keysOf<TakeoffSignature>()(['name', 'at', 'teamMemberId', 'viaAgent'])
const SHEET_KEYS = keysOf<ProjectTakeoffSheetSignOff>()([
  'elementId',
  'label',
  'takeoffBy',
  'reviewedBy',
  'plansDated',
])
const ISSUE_KEYS = keysOf<ProjectTakeoffIssue>()([
  'id',
  'number',
  'at',
  'by',
  'viaAgent',
  'note',
  'sheets',
])
const ISSUE_SHEET_KEYS = keysOf<TakeoffIssueSheet>()([
  'elementId',
  'label',
  'rowCount',
  'takeoffBy',
  'reviewedBy',
  'plansDated',
  'totals',
  'rows',
])

/** Whether `value` is a real date written `YYYY-MM-DD`. */
export function isPlansDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
}

/** `text` as a plans date, from `2026-10-30` or `10/30/2026`; null when it is neither. */
export function plansDateOf(text: string): string | null {
  const typed = text.trim()
  if (isPlansDate(typed)) return typed
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(typed)
  if (!us) return null
  const date = `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`
  return isPlansDate(date) ? date : null
}

function signatureErrors(value: unknown, where: string): string[] {
  if (value === undefined) return []
  if (
    !isPlainObject(value) ||
    unsupportedKeys(value, SIGNATURE_KEYS).length ||
    !isNonBlankText(value.name) ||
    !isNonBlankText(value.at) ||
    (value.teamMemberId !== undefined && !isNonBlankText(value.teamMemberId)) ||
    (value.viaAgent !== undefined && value.viaAgent !== true)
  )
    return [`${where} needs a name and when it was signed.`]
  return []
}

function sheetErrors(value: unknown, where: string): string[] {
  if (!isPlainObject(value)) return [`${where} must be an object.`]
  const errors: string[] = []
  if (unsupportedKeys(value, SHEET_KEYS).length) errors.push(`${where} has unsupported fields.`)
  if (!isNonBlankText(value.elementId)) errors.push(`${where} needs its sheet.`)
  if (!isNonBlankText(value.label)) errors.push(`${where} needs its sheet’s name.`)
  errors.push(...signatureErrors(value.takeoffBy, `${where}’s Takeoff by`))
  errors.push(...signatureErrors(value.reviewedBy, `${where}’s Reviewed by`))
  if (value.plansDated !== undefined && !isPlansDate(value.plansDated))
    errors.push(`${where}’s plans date must be a date such as 2026-10-30.`)
  if (!value.takeoffBy && !value.reviewedBy && value.plansDated === undefined)
    errors.push(`${where} holds nothing.`)
  return errors
}

function issueSheetErrors(value: unknown, where: string): string[] {
  if (!isPlainObject(value)) return [`${where} must be an object.`]
  const errors: string[] = []
  if (unsupportedKeys(value, ISSUE_SHEET_KEYS).length)
    errors.push(`${where} has unsupported fields.`)
  if (!isNonBlankText(value.elementId) || !isNonBlankText(value.label))
    errors.push(`${where} needs its sheet and name.`)
  if (!Number.isSafeInteger(value.rowCount) || (value.rowCount as number) < 0)
    errors.push(`${where} needs its row count.`)
  for (const name of [value.takeoffBy, value.reviewedBy])
    if (name !== undefined && !isNonBlankText(name)) errors.push(`${where} has a blank name.`)
  if (value.plansDated !== undefined && !isPlansDate(value.plansDated))
    errors.push(`${where}’s plans date must be a date such as 2026-10-30.`)
  if (
    !Array.isArray(value.totals) ||
    !value.totals.every(
      (total) =>
        isPlainObject(total) &&
        !unsupportedKeys(total, ['header', 'value']).length &&
        isNonBlankText(total.header) &&
        isFiniteNumber(total.value),
    )
  )
    errors.push(`${where} needs its totals.`)
  if (
    value.rows !== undefined &&
    (!Array.isArray(value.rows) ||
      !value.rows.every(
        (row) =>
          isPlainObject(row) &&
          !unsupportedKeys(row, ['id', 'label', 'digest']).length &&
          isNonBlankText(row.id) &&
          typeof row.label === 'string' &&
          isNonBlankText(row.digest),
      ))
  )
    errors.push(`${where} needs rows of an id, a label and a digest, or none.`)
  return errors
}

function issueErrors(value: unknown, where: string): string[] {
  if (!isPlainObject(value)) return [`${where} must be an object.`]
  const errors: string[] = []
  if (unsupportedKeys(value, ISSUE_KEYS).length) errors.push(`${where} has unsupported fields.`)
  if (!isSafeId(value.id)) errors.push(`${where} needs a valid id.`)
  if (!Number.isSafeInteger(value.number) || (value.number as number) < 1)
    errors.push(`${where} needs a whole number above 0.`)
  if (!isNonBlankText(value.at) || !isNonBlankText(value.by))
    errors.push(`${where} needs when and by whom.`)
  if (value.viaAgent !== undefined && value.viaAgent !== true)
    errors.push(`${where} has an agent mark that is not true.`)
  if (value.note !== undefined && !isNonBlankText(value.note))
    errors.push(`${where} has a blank note.`)
  if (!Array.isArray(value.sheets)) errors.push(`${where} needs its sheets.`)
  else
    value.sheets.forEach((sheet: unknown, at) =>
      errors.push(...issueSheetErrors(sheet, `${where}, sheet ${at + 1}`)),
    )
  return errors
}

/** The errors of `ProjectDocument.takeoffSignOff`: exact keys, a sheet and a number once each. */
export function projectTakeoffSignOffErrors(value: unknown): string[] {
  if (value === undefined) return []
  const where = 'A project’s takeoff sign-off'
  if (!isPlainObject(value)) return [`${where} must be an object, or absent.`]
  const errors: string[] = []
  if (unsupportedKeys(value, ROOT_KEYS).length) errors.push(`${where} has unsupported fields.`)
  if (!value.sheets && !value.issues) errors.push(`${where} holds nothing.`)
  if (value.sheets !== undefined) {
    if (!Array.isArray(value.sheets) || !value.sheets.length)
      errors.push(`${where} needs a list of sheets, or none.`)
    else {
      const seen = new Set<unknown>()
      value.sheets.forEach((sheet: unknown, at) => {
        errors.push(...sheetErrors(sheet, `Sign-off ${at + 1}`))
        const id = isPlainObject(sheet) ? sheet.elementId : undefined
        if (seen.has(id)) errors.push(`Sign-off ${at + 1} repeats a sheet.`)
        seen.add(id)
      })
    }
  }
  if (value.issues !== undefined) {
    if (!Array.isArray(value.issues) || !value.issues.length)
      errors.push(`${where} needs a list of issues, or none.`)
    else {
      const seen = new Set<unknown>()
      value.issues.forEach((issue: unknown, at) => {
        errors.push(...issueErrors(issue, `Issue ${at + 1}`))
        const number = isPlainObject(issue) ? issue.number : undefined
        if (seen.has(number)) errors.push(`Issue ${at + 1} repeats a number.`)
        seen.add(number)
      })
    }
  }
  return errors
}

/** What one sheet's edit changes: a name or a date sets, null clears, absent leaves it. */
export interface TakeoffSheetPatch {
  elementId: string
  label: string
  takeoffBy?: string | null
  reviewedBy?: string | null
  plansDated?: string | null
}

/** Who and when, for `applySheetPatch` and `withTakeoffIssue`. */
export interface TakeoffSignStamp {
  at: string
  viaAgent?: boolean
  /** The team row named `name`, if any. */
  teamMemberId?(name: string): string | undefined
}

const signature = (name: string, stamp: TakeoffSignStamp): TakeoffSignature => {
  const teamMemberId = stamp.teamMemberId?.(name)
  return {
    name,
    at: stamp.at,
    ...(teamMemberId ? { teamMemberId } : {}),
    ...(stamp.viaAgent ? { viaAgent: true as const } : {}),
  }
}

const compacted = (signOff: ProjectTakeoffSignOff): ProjectTakeoffSignOff | undefined => {
  const { sheets, issues } = signOff
  if (!sheets?.length && !issues?.length) return undefined
  return { ...(sheets?.length ? { sheets } : {}), ...(issues?.length ? { issues } : {}) }
}

/**
 * `signOff` after `patches`, undefined when that leaves nothing, the same object when nothing
 * changed: signing a name already there keeps its first date.
 */
export function withSheetPatches(
  signOff: ProjectTakeoffSignOff | undefined,
  patches: readonly TakeoffSheetPatch[],
  stamp: TakeoffSignStamp,
): ProjectTakeoffSignOff | undefined {
  const sheets = new Map((signOff?.sheets ?? []).map((sheet) => [sheet.elementId, sheet]))
  let changed = false
  for (const patch of patches) {
    const held = sheets.get(patch.elementId)
    const next: ProjectTakeoffSheetSignOff = {
      ...held,
      elementId: patch.elementId,
      label: patch.label,
    }
    for (const key of ['takeoffBy', 'reviewedBy'] as const) {
      const name = patch[key]
      if (name === undefined) continue
      const typed = name?.trim()
      if (!typed) delete next[key]
      else if (next[key]?.name !== typed) next[key] = signature(typed, stamp)
    }
    if (patch.plansDated === null) delete next.plansDated
    else if (patch.plansDated !== undefined) next.plansDated = patch.plansDated
    const same =
      held &&
      held.takeoffBy === next.takeoffBy &&
      held.reviewedBy === next.reviewedBy &&
      held.plansDated === next.plansDated
    if (same) continue
    if (!held && !next.takeoffBy && !next.reviewedBy && next.plansDated === undefined) continue
    changed = true
    if (next.takeoffBy || next.reviewedBy || next.plansDated !== undefined)
      sheets.set(patch.elementId, next)
    else sheets.delete(patch.elementId)
  }
  if (!changed) return signOff
  return compacted({ ...signOff, sheets: [...sheets.values()] })
}

/** The latest issue, or null. */
export const lastTakeoffIssue = (
  signOff: ProjectTakeoffSignOff | undefined,
): ProjectTakeoffIssue | null => signOff?.issues?.at(-1) ?? null

/** `signOff` with a new issue, the one before it losing its rows. */
export function withTakeoffIssue(
  signOff: ProjectTakeoffSignOff | undefined,
  issue: { id: string; by: string; note?: string; sheets: readonly TakeoffIssueSheet[] },
  stamp: Pick<TakeoffSignStamp, 'at' | 'viaAgent'>,
): ProjectTakeoffSignOff {
  const older = (signOff?.issues ?? []).map((entry) => ({
    ...entry,
    sheets: entry.sheets.map(({ rows: _rows, ...sheet }) => sheet),
  }))
  const number = Math.max(0, ...older.map((entry) => entry.number)) + 1
  const note = issue.note?.trim()
  const added: ProjectTakeoffIssue = {
    id: issue.id,
    number,
    at: stamp.at,
    by: issue.by.trim(),
    ...(stamp.viaAgent ? { viaAgent: true as const } : {}),
    ...(note ? { note } : {}),
    sheets: issue.sheets.map((sheet) => structuredClone(sheet)),
  }
  return { ...signOff, issues: [...older, added] }
}
