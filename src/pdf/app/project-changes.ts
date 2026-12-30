/**
 * The rows of the Changes tile: a project's drawing changes and the markups to check, every sheet
 * in register order (C2), off the canvas (C5). Pure; the tile is `./project-changes-panel.tsx`.
 *
 * - **Drawing changes:** the stored steps the dropdown chooses (`projectChangeSteps`, C3: *Latest
 *   issue* by default, an issue by name, *All issues*), per sheet a step each, newest first: its
 *   regions (Added, Removed, Changed, `IssueCompareRegion.change`), "Reissued without change" for a
 *   `reissued` result, and the issue narrative's lines naming the sheet and its cross-check note
 *   (`issueNarrative`). A step whose newer page is not the sheet's current revision (an older
 *   issue's) is `current: false`: its rows are list only on the tab, and a click opens that
 *   revision (C8).
 * - **Markups to check:** the revision flags (`revisionFlagRows`), a `changed` flag only for the
 *   issue chosen when one is, and per step into a current revision the takeoff hint ("Gyp board
 *   Type A on changed areas", `stepTakeoffHint`).
 *
 * **On page** narrows both groups to one sheet (`sheetId`); **search** keeps the rows whose text,
 * sheet number, title or issue name holds every word typed. `]` and `[` step through
 * `changeRegionOrder`, the region rows in the tile's order.
 */
import type { ProjectDocument } from '../../persistence/project-document'
import {
  type IssueCompareChange,
  type IssueCompareBox,
  revisionLabel,
} from '../../persistence/project-register'
import { type ProjectChangesChoice, projectChangeSteps } from '../compare/project-compare'
import type { PdfDocument } from '../model/document'
import { issueNarrative, narrativeNoteText } from '../project/issue-narrative'
import { projectRegister } from '../store/project-pages'
import { type RevisionFlagRow, revisionFlagRows, revisionFlagText } from './project-revision-flags'
import { stepTakeoffHint, type TakeoffHint } from './project-sheet-change'

/** One region of a step: a click frames `boxMm` on `pageId`. */
export interface ChangeRegionRow {
  key: string
  change: IssueCompareChange
  /** "Added", "Removed", "Changed". */
  text: string
  /** The region's `newerMm`, page mm of the step's newer page. */
  boxMm: IssueCompareBox
}

/** One stored step of a sheet, as the Drawing changes group lists it. */
export interface ChangeStepRows {
  key: string
  issueId: string
  issueName: string
  /** "Rev 3 (Bulletin 3)". */
  label: string
  /** "Rev 3" (the table's Revision column). */
  revision: string
  /** The step's newer page (a revision's page id). */
  pageId: string
  /** The newer page is the sheet's current revision (else list only on the tab, C8). */
  current: boolean
  regions: ChangeRegionRow[]
  /** Reissued without change. */
  reissued: boolean
  /** The narrative's lines naming the sheet. */
  narrative: string[]
  /** The narrative's cross-check note, or null. */
  note: string | null
}

/** One row of Markups to check. */
export type CheckRow =
  | { kind: 'flag'; key: string; text: string; flag: RevisionFlagRow }
  | {
      kind: 'takeoff'
      key: string
      text: string
      issueId: string
      issueName: string
      hint: TakeoffHint
    }

/** Where a Drawing changes row goes: a box on a step's newer page (`current`: the tab's page). */
export interface ProjectChangesTarget {
  pageId: string
  /** Absent: the page itself (a reissued step). */
  boxMm?: IssueCompareBox
  /** The page is the sheet's current revision (else its revision opens, C8). */
  current: boolean
}

/** A sheet's rows in one group. */
export interface ChangesSheetGroup<R> {
  sheetId: string
  /** "S-201", else the sheet's id. */
  number: string
  title: string | null
  rows: R[]
}

export interface ProjectChangesRows {
  drawing: ChangesSheetGroup<ChangeStepRows>[]
  check: ChangesSheetGroup<CheckRow>[]
  /** Rows shown: regions, reissued steps, narrative lines and notes, and Markups to check rows. */
  count: number
  /** Any step or flag before On page and search narrowed them (the empty state's reason). */
  any: boolean
}

export interface ProjectChangesInput {
  project: Pick<ProjectDocument, 'sheets' | 'issues'> | null
  /** The tab's view (its flags and takeoff markups); null: no Markups to check. */
  view: PdfDocument | null
  choice: ProjectChangesChoice
  /** On page: the sheet in view's id; null: every sheet. */
  sheetId: string | null
  search: string
}

const CHANGE_TEXT: Readonly<Record<IssueCompareChange, string>> = {
  added: 'Added',
  removed: 'Removed',
  changed: 'Changed',
}

const NO_PROJECT_CHANGES: ProjectChangesRows = Object.freeze({
  drawing: [],
  check: [],
  count: 0,
  any: false,
}) as ProjectChangesRows

/** The sheet whose revision `pageId` is (On page), or null. */
export function changesSheetOf(
  project: Pick<ProjectDocument, 'sheets'> | null,
  pageId: string | null,
): string | null {
  if (!project || !pageId) return null
  return (
    project.sheets?.find((sheet) => sheet.revisions.some((each) => each.pageId === pageId))?.id ??
    null
  )
}

/** The Changes tile's rows (see the file comment). */
export function projectChangesRows(input: ProjectChangesInput): ProjectChangesRows {
  const { project, view, choice } = input
  if (!project) return NO_PROJECT_CHANGES
  const full = project as ProjectDocument
  const register = projectRegister(full)
  const words = input.search.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const sheetOf = (sheetId: string) => register.sheet(sheetId)
  const numberOf = (sheetId: string) => sheetOf(sheetId)?.number || sheetId
  const titleOf = (sheetId: string) => sheetOf(sheetId)?.title || null
  const matches = (sheetId: string, ...texts: (string | null | undefined)[]) =>
    !words.length ||
    words.every((word) =>
      [numberOf(sheetId), titleOf(sheetId), ...texts].some((text) =>
        text?.toLowerCase().includes(word),
      ),
    )
  const onPage = (sheetId: string) => !input.sheetId || sheetId === input.sheetId
  let any = false
  let count = 0
  const groups = <R>(list: ChangesSheetGroup<R>[], sheetId: string): ChangesSheetGroup<R> => {
    const last = list.at(-1)
    if (last?.sheetId === sheetId) return last
    const group = { sheetId, number: numberOf(sheetId), title: titleOf(sheetId), rows: [] as R[] }
    list.push(group)
    return group
  }

  const drawing: ChangesSheetGroup<ChangeStepRows>[] = []
  const takeoff: { sheetId: string; row: CheckRow }[] = []
  for (const { issue, result, current } of projectChangeSteps(full, choice)) {
    any = true
    const sheetId = result.sheetId
    if (!onPage(sheetId)) continue
    const sheet = sheetOf(sheetId)
    const index = sheet?.revisions.findIndex((each) => each.pageId === result.newer.pageId) ?? -1
    const revision = sheet && index >= 0 ? revisionLabel(sheet, index) : 'Revision'
    const label = `${revision} (${issue.name})`
    const narrative = issueNarrative(full, issue.id)
    const note = narrative.notes.get(sheetId)
    const noteText = note ? narrativeNoteText(note, numberOf(sheetId)) : null
    const step: ChangeStepRows = {
      key: `${issue.id}|${sheetId}|${result.newer.pageId}`,
      issueId: issue.id,
      issueName: issue.name,
      label,
      revision,
      pageId: result.newer.pageId,
      current,
      regions: result.regions
        .map((region, at) => ({
          key: `${issue.id}|${sheetId}|${at}`,
          change: region.change,
          text: CHANGE_TEXT[region.change],
          boxMm: region.newerMm,
        }))
        .filter((row) => matches(sheetId, row.text, label)),
      reissued: !!result.reissued && matches(sheetId, 'Reissued without change', label),
      narrative: [...(narrative.lines.get(sheetId) ?? [])].filter((line) =>
        matches(sheetId, line, label),
      ),
      note: noteText && matches(sheetId, noteText, label) ? noteText : null,
    }
    const rows =
      step.regions.length + (step.reissued ? 1 : 0) + step.narrative.length + (step.note ? 1 : 0)
    if (rows) {
      count += rows
      groups(drawing, sheetId).rows.push(step)
    }
    if (view && current && result.regions.length) {
      const hint = stepTakeoffHint(view, {
        sheetId,
        issueId: issue.id,
        pageId: result.newer.pageId,
        regions: result.regions,
      })
      if (hint && matches(sheetId, hint.text, issue.name))
        takeoff.push({
          sheetId,
          row: {
            kind: 'takeoff',
            key: `takeoff|${issue.id}|${sheetId}`,
            text: `${hint.text} (${issue.name})`,
            issueId: issue.id,
            issueName: issue.name,
            hint,
          },
        })
    }
  }

  // Markups to check: the flags, then each sheet's takeoff hints, grouped by sheet in register order.
  const checks: { sheetId: string; row: CheckRow }[] = [...takeoff]
  if (view)
    for (const flag of revisionFlagRows(view, full)) {
      if (flag.kind === 'changed' && choice.kind === 'issue' && flag.issueId !== choice.issueId)
        continue
      any = true
      const text = revisionFlagText(flag)
      if (!onPage(flag.sheetId) || !matches(flag.sheetId, text, flag.issue)) continue
      checks.push({
        sheetId: flag.sheetId,
        row: {
          kind: 'flag',
          key: `${flag.kind}|${flag.sheetId}|${flag.pageId ?? flag.issueId ?? flag.reason ?? ''}`,
          text,
          flag,
        },
      })
    }
  if (takeoff.length) any = true
  const rank = (sheetId: string) => {
    const at = register.rank(sheetId)
    return at < 0 ? Number.MAX_SAFE_INTEGER : at
  }
  const check: ChangesSheetGroup<CheckRow>[] = []
  checks
    .map((entry, order) => ({ ...entry, order }))
    .sort((a, b) => rank(a.sheetId) - rank(b.sheetId) || a.order - b.order)
    .forEach(({ sheetId, row }) => {
      count++
      groups(check, sheetId).rows.push(row)
    })
  return { drawing, check, count, any }
}

/** A region row's place for `]` / `[`: its step's page and box. */
export interface ChangeRegionPlace {
  key: string
  pageId: string
  current: boolean
  boxMm: IssueCompareBox
}

/** The region rows of Drawing changes in the tile's order (what `]` and `[` step through). */
export function changeRegionOrder(rows: ProjectChangesRows): ChangeRegionPlace[] {
  return rows.drawing.flatMap((group) =>
    group.rows.flatMap((step) =>
      step.regions.map((region) => ({
        key: region.key,
        pageId: step.pageId,
        current: step.current,
        boxMm: region.boxMm,
      })),
    ),
  )
}

/**
 * The row after (`direction` 1) or before (-1) the one last stepped to (`lastKey`), around the
 * ends; without a last row (or one no longer listed) the first (or last). Null: no rows.
 */
export function stepChangeRow(
  order: readonly ChangeRegionPlace[],
  lastKey: string | null,
  direction: 1 | -1,
): ChangeRegionPlace | null {
  if (!order.length) return null
  const at = lastKey === null ? -1 : order.findIndex((row) => row.key === lastKey)
  if (at < 0) return direction === 1 ? order[0] : order[order.length - 1]
  return order[(at + direction + order.length) % order.length]
}

/** The dropdown's entries: Latest issue, each issue by name (newest first), All issues. */
export function changesChoiceOptions(
  project: Pick<ProjectDocument, 'issues'> | null,
): { choice: ProjectChangesChoice; label: string }[] {
  return [
    { choice: { kind: 'latest' }, label: 'Latest issue' },
    ...[...(project?.issues ?? [])].reverse().map((issue) => ({
      choice: { kind: 'issue', issueId: issue.id } as const,
      label: issue.name,
    })),
    { choice: { kind: 'all' }, label: 'All issues' },
  ]
}

/** The empty state's line, or null with rows. */
export function projectChangesEmptyText(
  rows: ProjectChangesRows,
  state: { aligning: number; onPage: boolean; search: string; projectTab: boolean },
): string | null {
  if (!state.projectTab) return 'Changes are listed on a project’s Sheets tab.'
  if (rows.count) return null
  if (state.aligning)
    return `Aligning ${state.aligning} ${state.aligning === 1 ? 'revision' : 'revisions'}…`
  if (state.search.trim()) return `Nothing matches “${state.search.trim()}”.`
  if (rows.any && state.onPage) return 'No issue changed this sheet.'
  return 'No issue changed these sheets.'
}
