/**
 * The pure part of the Revision links dialog: the issue pair it opens on (RL4), the rows it shows,
 * the fixes pending on a row, the crossings Align by grids suggests and the placement of the older
 * page in the overlay.
 */
import type { Affine2 } from '../../../geometry/affine2'
import { invertAffine, multiplyAffine } from '../../../geometry/affine2'
import type { PdfRotation } from '../../../integrations/pdf'
import {
  issueOrder,
  type ProjectIssue,
  type ProjectSheet,
} from '../../../persistence/project-register'
import type { DrawingIndexReadBack } from '../../../persistence/project-sheet-storage'
import { similarityAffine } from '../../compare/alignment'
import { pageToCanvasAffine } from '../../markups/render/canvas-markups'
import type { PdfSimilarityTransform } from '../../model/page-alignment'
import { type RevisionPageGeometry, sharedGridCrossings } from '../align'
import { levelMappingOf } from '../../../persistence/level-shifts'
import type { ProjectDocument } from '../../../persistence/project-document'
import type { SheetStore } from '../../store/types'
import type { RevisionLinkFix } from './link-fixes'
import {
  isRevisionLinkProblem,
  readRevisionLinkIndex,
  type RevisionLinkRow,
  type RevisionLinkSide,
  type RevisionLinkStatus,
  revisionLinkProblems,
  revisionLinkRows,
} from './rows'

type IssueProject = {
  sheets?: readonly ProjectSheet[]
  issues?: readonly (Pick<ProjectIssue, 'id' | 'name'> & { date?: string })[]
}

/** The project's issues, newest first (the header's pickers). */
export function issuesNewestFirst(project: IssueProject) {
  const order = issueOrder(project)
  return [...(project.issues ?? [])].sort(
    (a, b) => (order.get(b.id) ?? -1) - (order.get(a.id) ?? -1),
  )
}

/**
 * The pair the dialog opens on (RL4): `issueId` (the latest when absent or unknown) against the
 * issue before it; with `issueId` the oldest, the issue after it against it. Null: fewer than two.
 */
export function defaultIssuePair(
  project: IssueProject,
  issueId?: string | null,
): { newer: string; older: string } | null {
  const issues = issuesNewestFirst(project)
  if (issues.length < 2) return null
  const at = Math.max(
    issues.findIndex((issue) => issue.id === issueId),
    0,
  )
  return at === issues.length - 1
    ? { newer: issues[at - 1]!.id, older: issues[at]!.id }
    : { newer: issues[at]!.id, older: issues[at + 1]!.id }
}

/**
 * The problems the dialog would show on `issueId`'s default pair: the 3 of the intake panel's "Check
 * 3 sheets…" (RL7). A pair not read from the index (`store` null) counts what the register says.
 */
export async function revisionLinkProblemsOfIssue(
  project: ProjectDocument,
  issueId: string,
  sheets: Pick<SheetStore, 'indexDocumentOf'>,
  store: Parameters<typeof readRevisionLinkIndex>[1],
  signal?: AbortSignal,
): Promise<number> {
  const pair = defaultIssuePair(project, issueId)
  if (!pair) return 0
  const index = await readRevisionLinkIndex(sheets, store, project, pair.newer, pair.older, signal)
  return revisionLinkProblems(
    revisionLinkRows(project, pair.newer, pair.older, index, {
      all: true,
      levelMapping: levelMappingOf(project),
    }),
  )
}

/** The issue of `pageId`'s revision on the register; null: not a revision of it. */
export function issueOfRevision(project: IssueProject, pageId: string | null): string | null {
  if (!pageId) return null
  for (const sheet of project.sheets ?? [])
    for (const revision of sheet.revisions) if (revision.pageId === pageId) return revision.issueId
  return null
}

/** Whether `fix` belongs on `row`: it changes the row's newer revision or one of its sheets. */
export function fixIsOnRow(fix: RevisionLinkFix, row: RevisionLinkRow): boolean {
  if (fix.kind === 'rename')
    return fix.sheetId === row.newer?.sheetId || (!row.newer && fix.sheetId === row.older?.sheetId)
  return fix.revision.pageId === row.newer?.pageId
}

/** The fixes waiting on each row, by `row.id`, in their order; a row with none is absent. */
export function pendingFixesByRow(
  rows: readonly RevisionLinkRow[],
  fixes: readonly RevisionLinkFix[],
): ReadonlyMap<string, readonly RevisionLinkFix[]> {
  const byRow = new Map<string, RevisionLinkFix[]>()
  if (!fixes.length) return byRow
  for (const row of rows) {
    const pending = fixes.filter((fix) => fixIsOnRow(fix, row))
    if (pending.length) byRow.set(row.id, pending)
  }
  return byRow
}

/**
 * Whether a side's number is also another sheet's (RL8), counted once over the register: asking is
 * then constant time, for any number of rows. Compared trimmed and in any case.
 */
export function revisionLinkSharedNumbers(
  sheets: readonly Pick<ProjectSheet, 'id' | 'number'>[] | undefined,
): (side: Pick<RevisionLinkSide, 'sheetId' | 'number'>) => boolean {
  const keyOf = (number: string) => number.trim().toLowerCase()
  const counts = new Map<string, number>()
  const ownKey = new Map<string, string>()
  for (const sheet of sheets ?? []) {
    const key = keyOf(sheet.number)
    counts.set(key, (counts.get(key) ?? 0) + 1)
    ownKey.set(sheet.id, key)
  }
  return (side) => {
    const key = keyOf(side.number)
    return (counts.get(key) ?? 0) - (ownKey.get(side.sheetId) === key ? 1 : 0) > 0
  }
}

/** Of ascending `starts`, the index of the one nearest `offset` (the earlier on a tie); -1: none. */
export function nearestStartIndex(starts: readonly number[], offset: number): number {
  if (!starts.length) return -1
  let low = 0
  let high = starts.length - 1
  while (low < high) {
    const middle = (low + high) >> 1
    if (starts[middle]! < offset) low = middle + 1
    else high = middle
  }
  return low > 0 && offset - starts[low - 1]! <= starts[low]! - offset ? low - 1 : low
}

/** Words for a pending fix, on its row. */
export function fixLabel(
  fix: RevisionLinkFix,
  numberOf: (sheetId: string) => string | null,
): string {
  switch (fix.kind) {
    case 'link':
      return `Revision of ${numberOf(fix.toSheetId) ?? 'another sheet'}`
    case 'new-sheet':
      return 'New sheet'
    case 'rename':
      return 'Renamed'
    case 'align-frame':
      return 'Aligned by frame'
    case 'align-grids':
      return `Aligned by ${fix.crossings.map((grids) => grids.join('/')).join(' and ')}`
    case 'markups':
      return fix.choice === 'stay' ? 'Markups stay' : 'Markups follow'
  }
}

/**
 * The fixes after `fix` is added: a fix of the same kind on the same revision or sheet replaces the
 * one before it, so a row holds one Rename, one alignment and one Markups choice.
 */
export function withFix(
  fixes: readonly RevisionLinkFix[],
  fix: RevisionLinkFix,
): RevisionLinkFix[] {
  const group = (each: RevisionLinkFix) => {
    if (each.kind === 'rename') return `rename|${each.sheetId}`
    const family =
      each.kind === 'align-frame' || each.kind === 'align-grids'
        ? 'align'
        : each.kind === 'markups'
          ? 'markups'
          : 'link'
    return `${family}|${each.revision.pageId}`
  }
  return [...fixes.filter((each) => group(each) !== group(fix)), fix]
}

/** The rows the filter and the search leave (a row with a pending fix or the opened sheet stays). */
export function shownRevisionLinkRows(
  rows: readonly RevisionLinkRow[],
  options: {
    filter: 'problems' | 'all'
    search: string
    fixes: readonly RevisionLinkFix[]
    keepSheetId?: string | null
  },
): RevisionLinkRow[] {
  const words = options.search.toLowerCase().split(/\s+/).filter(Boolean)
  return rows.filter((row) => {
    if (options.filter === 'problems' && !isRevisionLinkProblem(row)) {
      const kept =
        (options.keepSheetId &&
          (row.newer?.sheetId === options.keepSheetId ||
            row.older?.sheetId === options.keepSheetId)) ||
        options.fixes.some((fix) => fixIsOnRow(fix, row))
      if (!kept) return false
    }
    if (!words.length) return true
    const text = [row.newer, row.older]
      .flatMap((side) => (side ? [side.number, side.title ?? ''] : []))
      .join('\n')
      .toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

/** The status word of a row: its reason, else what its status says. */
export function revisionLinkStatusWords(row: RevisionLinkRow): string {
  if (row.reason) return row.reason
  const words: Record<RevisionLinkStatus, string> = {
    linked: row.alignment === 'pending' ? 'Linked, not aligned yet' : 'Linked',
    'different-area': 'Different area?',
    'not-aligned': 'Not aligned',
    poor: 'Poor alignment',
    suggested: 'Suggested',
    added: 'Added',
    'not-in-newer': 'Not in this issue',
  }
  return words[row.status]
}

/** What a row's status rests on, beside its words; null: nothing to add. */
export function revisionLinkDetailWords(row: RevisionLinkRow): string | null {
  if (row.status !== 'different-area' && row.status !== 'suggested') return null
  return row.sharedGrids === null ? null : `${row.sharedGrids} of ${row.gridsCompared} grids shared`
}

/**
 * A row's key for what follows it through a fix: its id holds pages a fix can change. A suggestion
 * has a key of its own, as it can stand beside the `different-area` row of the same newer page.
 */
export const revisionLinkRowKey = (row: RevisionLinkRow): string => {
  const page = row.newer?.pageId ?? row.older?.pageId ?? row.id
  return row.status === 'suggested' ? `suggested:${page}` : page
}

/**
 * The next row still to look at after `fromKey` (RL24): a problem with no fix waiting, going on from
 * the row, round to the top. `fromAt` is where the row was, should the fix have taken it away. Null:
 * none left.
 */
export function nextOpenRevisionLinkRow(
  rows: readonly RevisionLinkRow[],
  fromKey: string,
  fromAt: number,
  fixes: readonly RevisionLinkFix[],
): RevisionLinkRow | null {
  const at = rows.findIndex((row) => revisionLinkRowKey(row) === fromKey)
  const start = at >= 0 ? at + 1 : Math.max(fromAt, 0)
  const order = [...rows.slice(start), ...rows.slice(0, start)]
  return (
    order.find(
      (row) =>
        revisionLinkRowKey(row) !== fromKey &&
        isRevisionLinkProblem(row) &&
        !fixes.some((fix) => fixIsOnRow(fix, row)),
    ) ?? null
  )
}

/** The two sides belong to one sheet: a pair of the register, not a suggestion or a gap. */
export const isRegisterPair = (
  row: RevisionLinkRow,
): row is RevisionLinkRow & { older: RevisionLinkSide; newer: RevisionLinkSide } =>
  !!row.older && !!row.newer && row.older.sheetId === row.newer.sheetId

/**
 * The two crossings Align by grids suggests: of those both revisions show, the two farthest apart
 * on the newer page (the steadiest fit). Null: fewer than two.
 */
export function suggestedCrossings(
  older: RevisionPageGeometry,
  newer: RevisionPageGeometry,
): [readonly [string, string], readonly [string, string]] | null {
  const shared = sharedGridCrossings(older, newer)
  let best: [number, number] | null = null
  let farthest = 0
  for (let a = 0; a < shared.length; a++)
    for (let b = a + 1; b < shared.length; b++) {
      const gap = Math.hypot(
        shared[a]!.newer.x - shared[b]!.newer.x,
        shared[a]!.newer.y - shared[b]!.newer.y,
      )
      if (gap > farthest) {
        farthest = gap
        best = [a, b]
      }
    }
  return best ? [shared[best[0]]!.grids, shared[best[1]]!.grids] : null
}

/** A page as the overlay reads it. */
export interface OverlayPage {
  widthMm: number
  heightMm: number
  rotation: PdfRotation
}

const pxPerMmOf = (page: OverlayPage, imageWidthPx: number) =>
  imageWidthPx / (page.rotation === 90 || page.rotation === 270 ? page.heightMm : page.widthMm)

/**
 * From the older picture's pixels to the newer picture's, through `transform` (older page mm to
 * newer page mm). Each picture shows its page turned by its own `/Rotate`, as `pageToCanvasAffine`.
 */
export function overlayImageAffine(
  older: OverlayPage,
  olderWidthPx: number,
  newer: OverlayPage,
  newerWidthPx: number,
  transform: PdfSimilarityTransform,
): Affine2 {
  const olderToPx = pageToCanvasAffine(older, older.rotation, pxPerMmOf(older, olderWidthPx))
  const newerToPx = pageToCanvasAffine(newer, newer.rotation, pxPerMmOf(newer, newerWidthPx))
  return multiplyAffine(
    multiplyAffine(newerToPx, similarityAffine(transform)),
    invertAffine(olderToPx),
  )
}

const READ_BACK_TEXTS = new Map<string, { running: boolean; text: string | null }>()

/**
 * What the dialog says of the drawing indexes coming from the cloud (PW20), rather than silently
 * suggesting less: one object per text, for `useSyncExternalStore`.
 */
export function indexReadBackText(state: DrawingIndexReadBack | null): {
  running: boolean
  text: string | null
} {
  const running = !!state?.running
  const text = !state
    ? null
    : state.running
      ? `Still reading the drawing index, ${state.done} of ${state.total}…`
      : state.failed
        ? `The drawing index of ${state.failed} ${state.failed === 1 ? 'sheet' : 'sheets'} could not be read: suggestions may be fewer.`
        : null
  const key = `${running}|${text}`
  let held = READ_BACK_TEXTS.get(key)
  if (!held) {
    if (READ_BACK_TEXTS.size > 64) READ_BACK_TEXTS.clear()
    held = { running, text }
    READ_BACK_TEXTS.set(key, held)
  }
  return held
}
