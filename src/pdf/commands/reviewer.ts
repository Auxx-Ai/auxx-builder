/**
 * The Reviewer's edits: a cloud project's Reviewer opens everything and changes a PDF's (and the
 * project sheets') **markups, comments and statuses** only; no takeoff (measurements, areas,
 * counts, Linears, zones, conditions), pages, scales, links, images or forms. One rule for every
 * way an edit starts: the history's edit gate (`DocumentHistory.setEditGate`) compares the
 * committed document with the edit's candidate and refuses anything else with `REVIEWER_REFUSAL`.
 * The server lets a reviewer push revisions of PDFs and projects only, and on a project's sheets
 * checks the part of this it can read (`reviewerMayChangeSheetRecords`), so for the rest this is
 * the gate that keeps a reviewer to the exception list. Pure.
 */
import {
  reviewerMayChangeMarkups,
  sameReviewValue as same,
} from '../../cloud/contract/reviewer-markups'
import type { PdfDocument } from '../model/document'
import type { ProjectHistoryDocument } from '../store/project-history'
import type { ProjectSheetContent } from '../store/project-types'

/** The refusal of every other edit. */
export const REVIEWER_REFUSAL =
  'You are a reviewer of this project: you can add markups and comments'

/** Document fields every edit may change (its identity's revision and the save time). */
const REVISION_FIELDS = new Set(['revisionId', 'parentRevisionId', 'modifiedAt'])

/** The keys of two records whose values differ, `skip` apart. */
function changedKeys(
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
  skip: ReadonlySet<string>,
): string[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  return [...keys].filter((key) => !skip.has(key) && !same(before[key], after[key]))
}

/**
 * Why a reviewer may not go from PDF document `before` to `after`, or null when they may: only
 * the markups (`reviewerMayChangeMarkups`), the markup groups and the statuses change.
 */
export function pdfReviewerRefusal(
  before: PdfDocument,
  after: PdfDocument,
  reason: string = REVIEWER_REFUSAL,
): string | null {
  const top = changedKeys(
    before as unknown as Record<string, unknown>,
    after as unknown as Record<string, unknown>,
    new Set([...REVISION_FIELDS, 'records', 'markupStatuses']),
  )
  if (top.length) return reason
  if (before.records !== after.records) {
    const records = changedKeys(
      before.records as unknown as Record<string, unknown>,
      after.records as unknown as Record<string, unknown>,
      new Set(['markups', 'groups']),
    )
    if (records.length) return reason
    if (!reviewerMayChangeMarkups(before.records.markups, after.records.markups)) return reason
  }
  return null
}

/**
 * The same for the project sheets' history (`ProjectHistory`): the setup, the register and the
 * sheets written outside it stay, and on every sheet only its markups (as
 * `reviewerMayChangeMarkups`) and groups change. A sheet not yet held by the history reads as it
 * was loaded (`loaded`; absent there: no records).
 */
export function projectSheetsReviewerRefusal(
  before: ProjectHistoryDocument,
  after: ProjectHistoryDocument,
  loaded: (sheetId: string) => ProjectSheetContent | undefined,
  reason: string = REVIEWER_REFUSAL,
): string | null {
  if (!same(before.setup, after.setup) || !same(before.register, after.register)) return reason
  if (!same(before.external, after.external)) return reason
  if (before.sheets === after.sheets) return null
  for (const id of new Set([...Object.keys(before.sheets), ...Object.keys(after.sheets)])) {
    const a = before.sheets[id] ?? loaded(id)
    const b = after.sheets[id] ?? loaded(id)
    if (a === b) continue
    if (!b) return reason
    if (a && (a.setupRevision !== b.setupRevision || !same(a.calibrations, b.calibrations)))
      return reason
    if (!a && b.calibrations.length) return reason
    if (!reviewerMayChangeMarkups(a?.markups ?? [], b.markups)) return reason
  }
  return null
}

/** The tools beside the markup tools a reviewer may start: selecting, panning, stamps. */
const REVIEWER_TOOLS = new Set(['select', 'pan', 'pdf-select-text', 'pdf-stamp', 'pdf-signature'])

/**
 * Whether a reviewer may start PDF tool `id` (the UI's half; the history's gate refuses the
 * edits anyway): selecting, panning, stamps and the markup tools of `markupTools`
 * (`PDF_MARKUP_TOOLS`); not the measurement, zone, link or image tools.
 */
export function reviewerAllowsTool(id: string, markupTools: readonly { tool: string }[]): boolean {
  return REVIEWER_TOOLS.has(id) || markupTools.some((row) => row.tool === id)
}
