/**
 * The alignment of a sheet's new revision as a background job (Revisions). Intake's bulletin path
 * (`runIntake`, after `applyIntake` returned its pairs) queues each new revision's sheet file; one
 * item at a time per slot:
 *
 * 1. the sheet's stored records are kept as the snapshot of the superseded revision
 *    (`saveRevisionSnapshot`);
 * 2. both revisions' pages are read (`geometryOf`: size, grids, title block, frame, text) and the
 *    candidates tried, each verified with Compare (`alignRevision`);
 * 3. one project step writes the record on the new revision (`withRevisionAlignment`) and, when it
 *    passed and the revision came with an issue, the Compare regions as the issue's result for the
 *    pair (`issue.compare`): the changed areas markups are flagged over (`project-alignment.ts`)
 *    and What changed reads. Regions inside the new revision's title block (SR13) and those
 *    wholly in the margin outside its drawing frame (plot stamps, WO9) are dropped first
 *    (`storedRevisionRegions`, `./title-block.ts`); with none left the result is `reissued`
 *    (SR11, SR12: the revision is kept, markups follow, the sheet is not shown as changed). A
 *    result cut to no regions by the issue's region limit stays revised: only the flag says
 *    reissued.
 *
 * The queue is the drawing index's background queue (`createSheetIndexQueue`): one item per sheet
 * file, once per session, failures reported. Nothing here touches the project store: the store
 * follows the new project document (markups appear on the new revision at the next view).
 *
 * **Neighbour work**: after a register edit that changed the order of a sheet's revisions (an
 * insert placed before the current revision, a move, a delete, their undo), one item per changed
 * sheet (`queueNeighbourWork`, a `NeighbourChange` each, `realignNeighbours`): every revision whose
 * revision before changed is aligned onto its new one (a `confirmed` alignment too), a revision now
 * first loses its alignment; the issue's Compare result for the sheet is recomputed against the new
 * revision before (the title block's and the margin's regions dropped as above; a stale result of
 * the old pair is removed); the issue's What changed rows of the sheet are re-read
 * (`rereadIssueRows`). A snapshot only when the sheet's current revision was superseded by a
 * revision added at the end. The item reads the register as it is when it runs: a revision aligned
 * from its revision before already is left, and a revision whose revision before is not the
 * change's (not saved yet, or changed again since) is left to the item queued for the later change.
 * All of a sheet's alignments are written in one project step.
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox, PdfTextRun } from '../../integrations/pdf'
import { reviseProjectDocument, type ProjectDocument } from '../../persistence/project-document'
import {
  type IssueCompareResult,
  PROJECT_REGISTER_LIMITS,
  type ProjectSheet,
} from '../../persistence/project-register'
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import type { CompareRegion } from '../compare/diff'
import {
  createSheetIndexQueue,
  type SheetIndexItem,
  type SheetIndexQueue,
  type SheetWorkOrder,
} from '../drawing-index/sheet-queue'
import type { IndexedView } from '../drawing-index/index-view'
import type { DrawingLine } from '../drawing/frame'
import type { PdfSimilarityTransform } from '../model/page-alignment'
import {
  type AlignmentDiff,
  type AlignmentOutcome,
  alignRevision,
  type RevisionPageGeometry,
  sheetFrameOf,
} from './align'
import { type NeighbourChange, neighbourChanges, registerOrder } from '../project/neighbour-changes'
import { rereadIssueRows } from '../project/issue-impact'
import { withRevisionAlignment } from './chain'
import { saveRevisionSnapshot } from './snapshot'
import { storedRevisionRegions } from './title-block'

/** Compare of two sheet files' first pages through a transform, with every region. */
export type RevisionCompare = AlignmentDiff & { regions: readonly CompareRegion[] }

export interface RevisionAlignmentDeps {
  readProject(projectId: string): Promise<ProjectDocument>
  /** One step of the project's history (the shared `SetEditor`). */
  editProject(
    projectId: string,
    label: string,
    change: (project: ProjectDocument) => ProjectDocument | string,
  ): Promise<{ ok: true } | { ok: false; reason: string }>
  storage: Pick<ProjectSheetStorage, 'getRecords' | 'saveRecords'>
  /** A sheet file's first page as the alignment reads it; null when it cannot be read. */
  geometryOf(
    projectId: string,
    sha256: string,
    signal: AbortSignal,
  ): Promise<RevisionPageGeometry | null>
  /** Compare of the older file's first page onto the newer's through `transform`. */
  compare(
    projectId: string,
    olderSha256: string,
    newerSha256: string,
    transform: PdfSimilarityTransform,
    signal: AbortSignal,
  ): Promise<RevisionCompare>
}

/** What one item did. */
export type RevisionAlignmentResult =
  | {
      status: 'aligned'
      sheetId: string
      pageId: string
      outcome: AlignmentOutcome
      /**
       * What Compare found once the title block's regions were dropped: `revised` (a region left),
       * `reissued` (none), null when the alignment failed and nothing was compared (read as revised).
       */
      change: 'revised' | 'reissued' | null
    }
  /** Nothing to do: not a later revision of a drawing sheet, aligned already, or unreadable. */
  | { status: 'skipped'; reason: string }

/** The sheet and the revision of sheet file `sha256` (a later revision of a drawing sheet). */
export function revisionOfFile(
  project: ProjectDocument,
  sha256: string,
): { sheet: ProjectSheet; at: number } | null {
  for (const sheet of project.sheets ?? []) {
    const at = sheet.revisions.findIndex((revision) => revision.sha256 === sha256)
    if (at >= 0) return { sheet, at }
  }
  return null
}

/**
 * `project` with `compare` as the issue's Compare result of its pair (replacing one before), cut to
 * the issue's region limit; a `reissued` result keeps no regions. Also a Compare run again on the
 * project tab (`../compare/project-compare.ts`).
 */
export function withIssueCompare(
  project: ProjectDocument,
  issueId: string,
  compare: IssueCompareResult,
): ProjectDocument {
  const issue = project.issues?.find((each) => each.id === issueId)
  if (!issue) return project
  const others = (issue.compare ?? []).filter(
    (result) =>
      !(
        result.sheetId === compare.sheetId &&
        result.older.pageId === compare.older.pageId &&
        result.newer.pageId === compare.newer.pageId
      ),
  )
  const room = Math.max(
    0,
    PROJECT_REGISTER_LIMITS.regions -
      others.reduce((sum, result) => sum + result.regions.length, 0),
  )
  const kept: IssueCompareResult = compare.reissued
    ? { ...compare, regions: [] }
    : { ...compare, regions: compare.regions.slice(0, room) }
  return reviseProjectDocument(project, (draft) => {
    const target = draft.issues!.find((each) => each.id === issueId)!
    target.compare = [...others, kept]
  })
}

const box = (value: { minX: number; minY: number; maxX: number; maxY: number }) => ({
  minX: value.minX,
  minY: value.minY,
  maxX: value.maxX,
  maxY: value.maxY,
})

/** The page id of the revision before revision `pageId` of sheet `sheetId`; null: first or gone. */
const beforeOf = (project: ProjectDocument, sheetId: string, pageId: string): string | null => {
  const sheet = project.sheets?.find((each) => each.id === sheetId)
  const at = sheet ? sheet.revisions.findIndex((revision) => revision.pageId === pageId) : -1
  return sheet && at > 0 ? sheet.revisions[at - 1].pageId : null
}

/** Aligns the revision of sheet file `item.sha256` onto the one before it (see the file comment). */
export async function alignSheetRevision(
  deps: RevisionAlignmentDeps,
  item: SheetIndexItem,
  signal: AbortSignal,
): Promise<RevisionAlignmentResult> {
  const project = await deps.readProject(item.projectId)
  const found = revisionOfFile(project, item.sha256)
  if (!found) return { status: 'skipped', reason: 'The sheet file is no revision of the register.' }
  const { sheet, at } = found
  if (at === 0) return { status: 'skipped', reason: 'The first revision has nothing to align to.' }
  if (sheet.kind === 'spec') return { status: 'skipped', reason: 'Spec sections are not aligned.' }
  const newer = sheet.revisions[at]
  const older = sheet.revisions[at - 1]
  if (newer.alignment) return { status: 'skipped', reason: 'The revision is aligned already.' }
  if (!older.sha256 || !newer.sha256)
    return { status: 'skipped', reason: 'The earlier revision is not a sheet file.' }

  await saveRevisionSnapshot(deps.storage, item.projectId, sheet.id, older.pageId)
  signal.throwIfAborted()
  const [olderPage, newerPage] = await Promise.all([
    deps.geometryOf(item.projectId, older.sha256, signal),
    deps.geometryOf(item.projectId, newer.sha256, signal),
  ])
  if (!olderPage || !newerPage)
    return { status: 'skipped', reason: 'A revision’s sheet file could not be read.' }
  signal.throwIfAborted()
  const olderSha = older.sha256
  const newerSha = newer.sha256
  const outcome = await alignRevision(olderPage, newerPage, (transform) =>
    deps.compare(item.projectId, olderSha, newerSha, transform, signal),
  )
  signal.throwIfAborted()
  const regions = outcome.chosen
    ? storedRevisionRegions((outcome.chosen.diff as RevisionCompare).regions, newerPage)
    : null
  const reissued = regions !== null && regions.length === 0
  const done = await deps.editProject(item.projectId, `Align ${sheet.number}`, (current) => {
    // The register was edited meanwhile (issue order): its neighbour work aligns the revision.
    if (beforeOf(current, sheet.id, newer.pageId) !== older.pageId) return current
    const next = withRevisionAlignment(current, sheet.id, newer.pageId, outcome.alignment)
    if (typeof next === 'string') return next
    if (!regions || !newer.issueId) return next
    return withIssueCompare(next, newer.issueId, {
      sheetId: sheet.id,
      older: { documentId: older.documentId, pageId: older.pageId },
      newer: { documentId: newer.documentId, pageId: newer.pageId },
      regions: regions.map((region: CompareRegion) => ({
        change: region.change,
        olderMm: box(region.olderMm),
        newerMm: box(region.newerMm),
      })),
      ...(reissued ? { reissued: true as const } : {}),
    })
  })
  if (!done.ok) throw new Error(done.reason)
  return {
    status: 'aligned',
    sheetId: sheet.id,
    pageId: newer.pageId,
    outcome,
    change: regions === null ? null : reissued ? 'reissued' : 'revised',
  }
}

// ── Neighbour work (issue order) ──────────────────────────────────────────────────

/**
 * One sheet's neighbour work on the alignment queue: `sha256` is a key of its own
 * (`neighbours~<sheetId>~<n>`, not a sheet file), new for each call so a later change of the same
 * sheet (an undo) is queued again.
 */
export interface NeighbourWorkItem extends SheetIndexItem {
  change: NeighbourChange
}

export const isNeighbourWorkItem = (item: SheetIndexItem): item is NeighbourWorkItem =>
  'change' in item

let neighbourItems = 0

/** The queue items of `changes` in project `projectId`: one per changed sheet. */
export const neighbourWorkItems = (
  projectId: string,
  changes: readonly NeighbourChange[],
): NeighbourWorkItem[] =>
  changes.map((change) => ({
    projectId,
    sha256: `neighbours~${change.sheetId}~${++neighbourItems}`,
    change,
  }))

/**
 * Queues the neighbour work of a register edit (see the file comment): intake's inserts placed
 * before a current revision, and Move, Delete and the project history's Undo and Redo of them.
 */
export function queueNeighbourWork(
  queue: Pick<SheetIndexQueue, 'enqueue'>,
  projectId: string,
  changes: readonly NeighbourChange[],
): void {
  if (changes.length) queue.enqueue(neighbourWorkItems(projectId, changes))
}

/**
 * The neighbour changes of a register step of the project history (`IO-5`'s `onRegisterStep`: a
 * Move, a Delete, their Undo and Redo): the touched sheets' orders before and after it.
 */
export const registerStepChanges = (step: {
  sheetIds: readonly string[]
  before: { sheets: readonly ProjectSheet[] }
  after: { sheets: readonly ProjectSheet[] }
}): NeighbourChange[] => {
  const touched = new Set(step.sheetIds)
  return neighbourChanges(
    registerOrder(step.before.sheets.filter((sheet) => touched.has(sheet.id))),
    step.after.sheets,
  )
}

/** What a revision's neighbour work found, before it is written. */
interface NeighbourResult {
  pageId: string
  /** The revision before it the result is from; null: it is now first (no alignment). */
  before: { documentId: string; pageId: string } | null
  outcome: AlignmentOutcome | null
  regions: CompareRegion[] | null
}

/** What one neighbour item did. */
export interface NeighbourWorkResult {
  sheetId: string
  /** The revisions aligned anew. */
  aligned: (RevisionAlignmentResult & { status: 'aligned' })[]
  /** The revisions now first whose alignment was dropped. */
  first: number
}

/**
 * `project` with a revision's neighbour result (see the file comment): its alignment (or none, now
 * first), its issue's Compare results for the sheet of another revision before removed and the new
 * one written. The same object when the revision is gone or its revision before changed again.
 */
function withNeighbourResult(
  project: ProjectDocument,
  sheetId: string,
  result: NeighbourResult,
): ProjectDocument {
  const sheet = project.sheets?.find((each) => each.id === sheetId)
  const at = sheet ? sheet.revisions.findIndex((each) => each.pageId === result.pageId) : -1
  if (!sheet || at < 0) return project
  const before = at ? sheet.revisions[at - 1] : null
  if ((before?.pageId ?? null) !== (result.before?.pageId ?? null)) return project
  const revision = sheet.revisions[at]
  let next = project
  if (!before) {
    if (revision.alignment)
      next = reviseProjectDocument(next, (draft) => {
        const target = draft.sheets!.find((each) => each.id === sheetId)!
        const { alignment: _dropped, ...rest } = target.revisions[at]
        target.revisions[at] = rest
      })
  } else if (result.outcome) {
    const aligned = withRevisionAlignment(next, sheetId, revision.pageId, result.outcome.alignment)
    if (typeof aligned !== 'string') next = aligned
  }
  // The issue's results of the sheet's old pair go (none, or the one written below, is current).
  const issue = next.issues?.find((each) => each.id === revision.issueId)
  const stale = (each: IssueCompareResult) =>
    each.sheetId === sheetId &&
    each.newer.pageId === revision.pageId &&
    each.older.pageId !== before?.pageId
  if (issue?.compare?.some(stale))
    next = reviseProjectDocument(next, (draft) => {
      const target = draft.issues!.find((each) => each.id === issue.id)!
      const kept = target.compare!.filter((each) => !stale(each))
      if (kept.length) target.compare = kept
      else delete target.compare
    })
  if (before && result.regions)
    next = withIssueCompare(next, revision.issueId, {
      sheetId,
      older: { documentId: before.documentId, pageId: before.pageId },
      newer: { documentId: revision.documentId, pageId: revision.pageId },
      regions: result.regions.map((region) => ({
        change: region.change,
        olderMm: box(region.olderMm),
        newerMm: box(region.newerMm),
      })),
      ...(result.regions.length === 0 ? { reissued: true as const } : {}),
    })
  return next
}

/** Runs one sheet's neighbour work (see the file comment). */
export async function realignNeighbours(
  deps: RevisionAlignmentDeps,
  item: NeighbourWorkItem,
  signal: AbortSignal,
): Promise<NeighbourWorkResult> {
  const { sheetId } = item.change
  const project = await deps.readProject(item.projectId)
  const sheet = project.sheets?.find((each) => each.id === sheetId)
  const done: NeighbourWorkResult = { sheetId, aligned: [], first: 0 }
  if (!sheet) return done
  const geometry = new Map<string, Promise<RevisionPageGeometry | null>>()
  const geometryOf = (sha256: string) => {
    let held = geometry.get(sha256)
    if (!held) geometry.set(sha256, (held = deps.geometryOf(item.projectId, sha256, signal)))
    return held
  }
  const results: NeighbourResult[] = []
  for (const changed of item.change.revisions) {
    const at = sheet.revisions.findIndex(
      (revision) =>
        revision.pageId === changed.revision.pageId &&
        revision.documentId === changed.revision.documentId,
    )
    if (at < 0) continue
    const newer = sheet.revisions[at]
    // The register is not (or no longer) as the change left it: the item of a later change does it.
    if ((sheet.revisions[at - 1]?.pageId ?? null) !== (changed.newBefore?.pageId ?? null)) continue
    if (at === 0) {
      results.push({
        pageId: newer.pageId,
        before: null,
        outcome: null,
        regions: null,
      })
      continue
    }
    const older = sheet.revisions[at - 1]
    const before = { documentId: older.documentId, pageId: older.pageId }
    // Aligned from its revision before already (another item, or the revision after an undo).
    const current = newer.alignment?.fromRevision === older.pageId
    const comparable = sheet.kind !== 'spec' && !!older.sha256 && !!newer.sha256
    // Confirmed in the step itself (revision links) and not compared as this pair yet: the
    // alignment stands, What changed is recomputed through it (issue order, IO8).
    const confirmed = current && newer.alignment?.confidence === 'confirmed'
    const compared = project.issues
      ?.find((issue) => issue.id === newer.issueId)
      ?.compare?.some(
        (each) =>
          each.sheetId === sheetId &&
          each.newer.pageId === newer.pageId &&
          each.older.pageId === older.pageId,
      )
    if (comparable && confirmed && !compared) {
      if (item.change.current && changed.added && at === sheet.revisions.length - 1)
        await saveRevisionSnapshot(deps.storage, item.projectId, sheetId, older.pageId)
      signal.throwIfAborted()
      const newerPage = await geometryOf(newer.sha256!)
      const diff = newerPage
        ? await deps.compare(
            item.projectId,
            older.sha256!,
            newer.sha256!,
            newer.alignment!.transform,
            signal,
          )
        : null
      signal.throwIfAborted()
      results.push({
        pageId: newer.pageId,
        before,
        outcome: null,
        regions: diff && newerPage ? storedRevisionRegions(diff.regions, newerPage) : null,
      })
      continue
    }
    if (current || !comparable) {
      results.push({
        pageId: newer.pageId,
        before,
        outcome: null,
        regions: null,
      })
      continue
    }
    // A current revision superseded by one added at the end: its records' snapshot, as before.
    if (item.change.current && changed.added && at === sheet.revisions.length - 1)
      await saveRevisionSnapshot(deps.storage, item.projectId, sheetId, older.pageId)
    signal.throwIfAborted()
    const [olderPage, newerPage] = await Promise.all([
      geometryOf(older.sha256!),
      geometryOf(newer.sha256!),
    ])
    signal.throwIfAborted()
    if (!olderPage || !newerPage) {
      results.push({
        pageId: newer.pageId,
        before,
        outcome: null,
        regions: null,
      })
      continue
    }
    const olderSha = older.sha256!
    const newerSha = newer.sha256!
    const outcome = await alignRevision(olderPage, newerPage, (transform) =>
      deps.compare(item.projectId, olderSha, newerSha, transform, signal),
    )
    signal.throwIfAborted()
    const regions = outcome.chosen
      ? storedRevisionRegions((outcome.chosen.diff as RevisionCompare).regions, newerPage)
      : null
    results.push({ pageId: newer.pageId, before, outcome, regions })
  }
  if (!results.length) return done
  const written = new Set<string>()
  const edit = await deps.editProject(item.projectId, `Align ${sheet.number}`, (current) => {
    let next = current
    const issues = new Set<string>()
    for (const result of results) {
      const after = withNeighbourResult(next, sheetId, result)
      if (after === next && result.outcome) continue
      next = after
      if (result.outcome) written.add(result.pageId)
      const revision = next.sheets
        ?.find((each) => each.id === sheetId)
        ?.revisions.find((each) => each.pageId === result.pageId)
      if (revision) issues.add(revision.issueId)
    }
    for (const issueId of issues) next = rereadIssueRows(next, issueId, sheetId)
    return next
  })
  if (!edit.ok) throw new Error(edit.reason)
  for (const result of results) {
    if (!result.before) done.first++
    if (!result.outcome || !written.has(result.pageId)) continue
    done.aligned.push({
      status: 'aligned',
      sheetId,
      pageId: result.pageId,
      outcome: result.outcome,
      change: result.regions === null ? null : result.regions.length ? 'revised' : 'reissued',
    })
  }
  return done
}

/**
 * The queue of revisions to align (see the file comment): sheet files and neighbour work. In
 * `order` (the app's, shared with the index queue) its items come after every drawing's views and
 * wait for their sheet file's index (the grids, WO7); a sheet on screen or opened raises its
 * alignment with its index.
 */
export function createRevisionAlignmentQueue(
  deps: RevisionAlignmentDeps,
  options: {
    onAligned?(result: RevisionAlignmentResult & { status: 'aligned' }): void
    onError?(item: SheetIndexItem, error: unknown): void
    order?: SheetWorkOrder
  } = {},
): SheetIndexQueue {
  return createSheetIndexQueue({
    role: 'alignment',
    ...(options.order ? { order: options.order } : {}),
    async run(item, signal) {
      if (isNeighbourWorkItem(item)) {
        const result = await realignNeighbours(deps, item, signal)
        for (const aligned of result.aligned) options.onAligned?.(aligned)
        return
      }
      const result = await alignSheetRevision(deps, item, signal)
      if (result.status === 'aligned') options.onAligned?.(result)
    },
    ...(options.onError ? { onError: options.onError } : {}),
  })
}

// ── A page's geometry from what the readers give ─────────────────────────────────────────────

/** What `revisionGeometryFrom` reads a sheet file's first page from. */
export interface RevisionPageSource {
  widthMm: number
  heightMm: number
  rotation: number
  runs: readonly PdfTextRun[]
  /** The page's straight lines (`straightLines` of its linework); absent: no frame. */
  lines?: readonly DrawingLine[]
  /** The page's views from the drawing index (null: not indexed yet). */
  views?: readonly IndexedView[] | null
  /** The title block the sheet pass read (`IndexedSheet.titleBlockMm`). */
  titleBlockMm?: PdfBox | null
}

/** A page's alignment geometry from its text, lines and drawing index (plan views' grids). */
export function revisionGeometryFrom(source: RevisionPageSource): RevisionPageGeometry {
  const gridViews = (source.views ?? [])
    .filter(
      (view) => view.kind === 'plan' && view.planType !== 'key' && view.grids?.crossings.length,
    )
    .map((view) => ({
      boxMm: view.boxMm,
      crossings: view.grids!.crossings.map((crossing) => ({
        grids: crossing.grids,
        point: { ...crossing.point } as Point2,
      })),
    }))
  return {
    widthMm: source.widthMm,
    heightMm: source.heightMm,
    rotation: source.rotation,
    ...(gridViews.length ? { gridViews } : {}),
    titleBlockMm: source.titleBlockMm ?? null,
    frameMm: source.lines ? sheetFrameOf(source.widthMm, source.heightMm, source.lines) : null,
    texts: source.runs.map((run) => ({ text: run.text, at: { ...run.startMm } })),
  }
}
