/**
 * Delete of an issue: the register edit, the records it moves or deletes, the dry-run counts of the
 * confirmation, and the register step committing both as one undo step (`commitRegisterStep`).
 *
 * - The issue's revisions go. A sheet left with none (only in this issue) is removed with its
 *   records (IO11); another issue's narrative naming it no longer does.
 * - Elsewhere the records on a removed revision are deleted or moved (IO10): onto the revision
 *   before through the inverse of the removed revision's alignment (IO18), composed across
 *   consecutive removed revisions; where a link is `failed`, missing or from another revision,
 *   unchanged. A removed revision with none before it (the issue was the sheet's first) sends its
 *   records forward onto the revision after through that one's alignment instead (what the view
 *   showed). Records moved unchanged are flagged (`unaligned`) by the store for the session: the
 *   flag is not saved (no format change), so a reload drops it. A moved calibration that would collide on its new page (a second page scale, a region
 *   name or outline taken) is deleted: the page's own wins.
 * - Deleting the last issue (or every sheet's) is allowed: the project is left without sheets or
 *   issues, as a new one is (`projectWithRegister` leaves the empty lists out).
 * - The sheet's title is kept. Sheet files are not deleted (IO19): the release scan takes them
 *   once no register names them and the asset store's grace period is over, so an undo finds them.
 * - The revision after a removed one gets a new revision before: its alignment is dropped when it
 *   names no earlier revision, and the neighbour work (on the store's `onRegisterStep`) aligns it
 *   again and recomputes its Compare.
 */
import type {
  ProjectIssue,
  ProjectSheet,
  ProjectSheetRevision,
} from '../../persistence/project-register'
import { composeSimilarity, DEFAULT_PAGE_ALIGNMENT, invertSimilarity } from '../compare/alignment'
import type { PdfCalibration } from '../model/calibration'
import type { PdfSimilarityTransform } from '../model/page-alignment'
import { polygonsOverlap } from '../model/polygon'
import { mappedCalibration, mappedGroup, mappedMarkup } from '../revisions/map-records'
import type { ProjectRegisterState } from '../store/project-history'
import type { ProjectSheetStore, RegisterStepResult } from '../store/project-store'
import type { ProjectSheetContent } from '../store/project-types'
import {
  currentChangedSheets,
  ISSUE_EDIT_REFUSALS,
  ISSUE_STEP_LABELS,
  type IssueRegister,
  registerStateOf,
  withValidAlignments,
} from './issue-edit'

// ── The edit ───────────────────────────────────────────────────────────────────────────────

/** What happens to markups drawn on the deleted issue's revisions (IO10). */
export type IssueMarkupChoice = 'move' | 'delete'

/** Where the records on one removed revision go (Move markups). */
export interface RevisionRecordMove {
  /** The removed revision's page. */
  from: string
  /** The revision the records go onto. */
  to: string
  /**
   * From `from`'s page mm to `to`'s; null: no alignment links them (`failed`, missing, or from
   * another revision), the records go unchanged (IO18).
   */
  transform: PdfSimilarityTransform | null
}

/** A delete worked out on a register (`planIssueDelete`), before any record is read. */
export interface IssueDeletePlan {
  issueId: string
  /** The register after the delete. */
  register: ProjectRegisterState
  /** The sheets only in the issue: removed with their records (IO11). */
  removedSheets: readonly ProjectSheet[]
  /** The sheets left whose current revision is another one (IO7's count, for Delete). */
  currentChanged: readonly string[]
  /** By sheet left with an earlier revision: where each removed revision's records go. */
  moves: ReadonlyMap<string, readonly RevisionRecordMove[]>
  /** Every sheet whose records the delete may change (removed sheets, then the others). */
  sheetIds: readonly string[]
}

const linkOf = (
  revisions: readonly ProjectSheetRevision[],
  at: number,
): PdfSimilarityTransform | null => {
  const alignment = revisions[at]?.alignment
  if (!alignment || alignment.confidence === 'failed') return null
  if (alignment.fromRevision !== revisions[at - 1]?.pageId) return null
  return alignment.transform
}

/** Where the records of each revision of `removed` (indexes of `revisions`) go. */
function recordMoves(
  revisions: readonly ProjectSheetRevision[],
  removed: ReadonlySet<number>,
): RevisionRecordMove[] {
  const moves: RevisionRecordMove[] = []
  for (const at of removed) {
    let to = at - 1
    while (to >= 0 && removed.has(to)) to--
    let transform: PdfSimilarityTransform | null = DEFAULT_PAGE_ALIGNMENT
    if (to >= 0) {
      // Back through the inverse of each removed revision's alignment, down to the one kept.
      for (let k = at; k > to && transform; k--) {
        const link = linkOf(revisions, k)
        transform = link ? composeSimilarity(transform, invertSimilarity(link)) : null
      }
    } else {
      // First of the sheet: forward through the alignments up to the first revision kept.
      to = at + 1
      while (removed.has(to)) to++
      for (let k = at + 1; k <= to && transform; k++) {
        const link = linkOf(revisions, k)
        transform = link ? composeSimilarity(transform, link) : null
      }
    }
    moves.push({ from: revisions[at]!.pageId, to: revisions[to]!.pageId, transform })
  }
  return moves
}

/**
 * Narratives of the issues left that name a removed sheet: the sheet left out of each line, a line
 * naming no sheet left goes, a narrative with neither page nor line goes.
 */
function withoutNarratedSheets(
  issues: readonly ProjectIssue[],
  removed: ReadonlySet<string>,
): ProjectIssue[] {
  return issues.map((issue) => {
    const narrative = issue.narrative
    if (!narrative?.lines.some((line) => line.sheetIds.some((id) => removed.has(id)))) return issue
    const lines = narrative.lines
      .map((line) => ({ ...line, sheetIds: line.sheetIds.filter((id) => !removed.has(id)) }))
      .filter((line) => line.sheetIds.length)
    const { narrative: _old, ...rest } = issue
    return lines.length || narrative.page ? { ...rest, narrative: { ...narrative, lines } } : rest
  })
}

/** The delete of issue `issueId` worked out on `register` (see the file comment), or a refusal. */
export function planIssueDelete(
  register: IssueRegister,
  issueId: string,
): IssueDeletePlan | string {
  const state = registerStateOf(register)
  if (!state.issues.some((issue) => issue.id === issueId)) return ISSUE_EDIT_REFUSALS.noIssue
  const removedSheets: ProjectSheet[] = []
  const moves = new Map<string, RevisionRecordMove[]>()
  const sheets: ProjectSheet[] = []
  for (const sheet of state.sheets) {
    const removed = new Set<number>()
    sheet.revisions.forEach((revision, at) => {
      if (revision.issueId === issueId) removed.add(at)
    })
    if (!removed.size) sheets.push(sheet)
    else if (removed.size === sheet.revisions.length) removedSheets.push(sheet)
    else {
      moves.set(sheet.id, recordMoves(sheet.revisions, removed))
      sheets.push(
        withValidAlignments({
          ...sheet,
          revisions: sheet.revisions.filter((_revision, at) => !removed.has(at)),
        }),
      )
    }
  }
  const gone = new Set(removedSheets.map((sheet) => sheet.id))
  const next: ProjectRegisterState = {
    sheets,
    issues: withoutNarratedSheets(
      state.issues.filter((issue) => issue.id !== issueId),
      gone,
    ),
  }
  return {
    issueId,
    register: next,
    removedSheets,
    currentChanged: currentChangedSheets(state, next),
    moves,
    sheetIds: [...gone, ...moves.keys()],
  }
}

/** Whether a calibration moved onto a page collides with the ones it holds (the page's own win). */
function collides(
  calibration: PdfCalibration,
  held: readonly PdfCalibration[],
  pageId: string,
): boolean {
  const others = held.filter((each) => each.pageId === pageId)
  if (!calibration.region) return others.some((each) => !each.region)
  const name = calibration.region.name.trim().toLowerCase()
  return others.some(
    (each) =>
      !!each.region &&
      (each.region.name.trim().toLowerCase() === name ||
        polygonsOverlap(each.region.outline, calibration.region!.outline)),
  )
}

/**
 * The records of sheet `sheetId` after the delete of `plan` (`content` its records now, stored
 * shape): none for a removed sheet; the records on each removed revision deleted or moved
 * (`markups`; groups and calibrations with them, a calibration that would collide on the revision
 * before deleted); null when nothing changes.
 */
export function deleteIssueRecords(
  plan: IssueDeletePlan,
  sheetId: string,
  content: ProjectSheetContent,
  markups: IssueMarkupChoice,
): ProjectSheetContent | null {
  if (plan.removedSheets.some((sheet) => sheet.id === sheetId)) {
    if (!content.markups.length && !content.groups.length && !content.calibrations.length)
      return null
    return { setupRevision: content.setupRevision, markups: [], groups: [], calibrations: [] }
  }
  const moves = plan.moves.get(sheetId)
  if (!moves?.length) return null
  const byPage = new Map(moves.map((move) => [move.from, move]))
  const on = (record: { pageId: string }) => byPage.has(record.pageId)
  if (!content.markups.some(on) && !content.groups.some(on) && !content.calibrations.some(on))
    return null
  if (markups === 'delete')
    return {
      ...content,
      markups: content.markups.filter((record) => !on(record)),
      groups: content.groups.filter((record) => !on(record)),
      calibrations: content.calibrations.filter((record) => !on(record)),
    }
  const transformOf = (pageId: string) => byPage.get(pageId)!.transform ?? DEFAULT_PAGE_ALIGNMENT
  const target = (pageId: string) => byPage.get(pageId)!.to
  // Calibrations: the kept ones first, then each moved one unless it collides.
  const held = content.calibrations.filter((record) => !on(record))
  const calibrations: PdfCalibration[] = []
  for (const calibration of content.calibrations) {
    if (!on(calibration)) {
      calibrations.push(calibration)
      continue
    }
    const moved = mappedCalibration(
      calibration,
      transformOf(calibration.pageId),
      target(calibration.pageId),
    )
    if (collides(moved, held, moved.pageId)) continue
    held.push(moved)
    calibrations.push(moved)
  }
  return {
    ...content,
    markups: content.markups.map((markup) =>
      on(markup) ? mappedMarkup(markup, transformOf(markup.pageId), target(markup.pageId)) : markup,
    ),
    groups: content.groups.map((group) =>
      on(group) ? mappedGroup(group, transformOf(group.pageId), target(group.pageId)) : group,
    ),
    calibrations,
  }
}

/**
 * Of sheet `sheetId`, the records Move markups puts onto the revision before unchanged, for want of
 * an alignment (IO18), by id → the page they go onto; empty for Delete markups. A calibration that
 * would collide is deleted, not moved, and left out.
 */
export function unalignedIssueRecords(
  plan: IssueDeletePlan,
  sheetId: string,
  content: ProjectSheetContent,
  markups: IssueMarkupChoice,
): Map<string, string> {
  const out = new Map<string, string>()
  if (markups !== 'move') return out
  const unaligned = new Map(
    (plan.moves.get(sheetId) ?? [])
      .filter((move) => move.transform === null)
      .map((move) => [move.from, move.to]),
  )
  if (!unaligned.size) return out
  const after = deleteIssueRecords(plan, sheetId, content, markups)
  const kept = new Set(after?.calibrations.map((calibration) => calibration.id))
  for (const list of [content.markups, content.groups, content.calibrations])
    for (const record of list) {
      const to = unaligned.get(record.pageId)
      if (!to) continue
      if (list === content.calibrations && !kept.has(record.id)) continue
      out.set(record.id, to)
    }
  return out
}

/**
 * Delete of issue `issueId` (D7): the register after it and its records (`records`, for
 * `commitRegisterStep`), or a refusal.
 */
export function deleteIssue(
  register: IssueRegister,
  issueId: string,
  markups: IssueMarkupChoice,
):
  | (IssueDeletePlan & {
      records(sheetId: string, content: ProjectSheetContent): ProjectSheetContent | null
      unaligned(sheetId: string, content: ProjectSheetContent): ReadonlyMap<string, string>
    })
  | string {
  const plan = planIssueDelete(register, issueId)
  if (typeof plan === 'string') return plan
  return {
    ...plan,
    records: (sheetId, content) => deleteIssueRecords(plan, sheetId, content, markups),
    unaligned: (sheetId, content) => unalignedIssueRecords(plan, sheetId, content, markups),
  }
}

/** What the Delete confirmation says (D7: from a dry run of the same function). */
export interface IssueDeleteCounts {
  /** Sheets that get another current revision. */
  currentChanged: number
  /** Sheets only in the issue, removed. */
  removedSheets: number
  /** Their markups. */
  removedSheetMarkups: number
  /** Markups on the issue's revisions of the sheets left (the Move / Delete choice). */
  markups: number
  /** Sheets left whose markups would go onto the revision before unchanged (no alignment). */
  unaligned: number
}

/**
 * The counts of `plan`, the markups read by page (`markupsOn`: how many markups the project holds
 * on these pages, e.g. the store's `query.recordRefs({ pageIds }).length`).
 */
export function issueDeleteCounts(
  plan: IssueDeletePlan,
  markupsOn: (pageIds: readonly string[]) => number,
): IssueDeleteCounts {
  const removedPages = plan.removedSheets.flatMap((sheet) =>
    sheet.revisions.map((revision) => revision.pageId),
  )
  const movedPages = [...plan.moves.values()].flat().map((move) => move.from)
  return {
    currentChanged: plan.currentChanged.length,
    removedSheets: plan.removedSheets.length,
    removedSheetMarkups: removedPages.length ? markupsOn(removedPages) : 0,
    markups: movedPages.length ? markupsOn(movedPages) : 0,
    unaligned: [...plan.moves.values()].filter((moves) =>
      moves.some((move) => move.transform === null),
    ).length,
  }
}

const refused = (message: string): RegisterStepResult => ({ status: 'refused', message })

/** Delete… as one undo step of `store`: the register and the records it moves or deletes. */
export function commitIssueDelete(
  store: Pick<ProjectSheetStore, 'registerState' | 'commitRegisterStep'>,
  issueId: string,
  markups: IssueMarkupChoice,
): Promise<RegisterStepResult> {
  const base = store.registerState()
  const done = deleteIssue(base, issueId, markups)
  if (typeof done === 'string') return Promise.resolve(refused(done))
  return store.commitRegisterStep({
    label: ISSUE_STEP_LABELS.delete,
    register: done.register,
    base,
    sheets: done.sheetIds,
    records: done.records,
    unaligned: done.unaligned,
  })
}
