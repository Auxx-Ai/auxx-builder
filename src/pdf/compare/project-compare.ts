/**
 * Compare on a project's sheets tab. Pure.
 *
 * **The regions as a view layer** (SH6: nothing is written on sheet files, and no markup is made for
 * what the issue already stores): `projectCompareLayer` gives, per page of the tab's view, the
 * regions to draw as clouds over the current revision (`./project-compare-layer.tsx`), from two
 * sources:
 *
 * - **a run** of this session (`runCompare` on a project side answers `status: 'regions'`, the
 *   pairs merged into the app's Compare results): each pair whose newer side is a page of the tab
 *   draws its regions on that page (`newerMm`); Remove compare results drops the run's pairs and so
 *   its clouds;
 * - **the issue's stored result** (`IssueCompareResult` on `project.issues[].compare`): for each
 *   sheet whose current revision came with an issue, that issue's regions of the pair ending at it
 *   (the latest issue's, since the current revision is the latest). A page with a run's regions
 *   draws those instead (the run is newer).
 *
 * `include` turns each source on: the app shows a run's regions after the run and both when the
 * user asks (View › Show changes); `SR-3` turns the stored ones on by default.
 *
 * **Which issues' results**: `choice` is the Changes tile's dropdown (`projectChangeSteps`).
 * *Latest issue* (the default) is each sheet's step into its current revision, as before; an issue
 * by name is every step that issue made; *All issues* every stored step. A result is keyed by its
 * own newer page, so it is drawn only where that page is the page shown: a step into the current
 * revision on the tab's scroll, an older step only on its own revision (the revision stack,
 * Versions: views whose page ids are revision page ids). Nothing is mapped through `revisionChain`
 * onto the current revision (a mapped cloud may sit where a later issue changed the drawing again).
 *
 * **An overlaid revision**: with a revision overlaid on the page shown (`overlay`, Overlay ›
 * Revision), the overlaid revision counts as on screen (C8): the stored step into it (from the
 * revision before it) is drawn on the shown page through the overlay's one transform, in its tint.
 * An issue chosen in the dropdown limits it to that issue's step.
 *
 * **A run again replaces the issue's result** (`issueCompareReruns`): a pair of a sheet's revision
 * and the one before it, the newer one with an issue, is the issue's pair; its regions, with the
 * new revision's title block dropped (`filteredIssueCompare`, `reissued` when none is left), become
 * the issue's result for the pair (`withIssueCompare`, the revision job's), one project step.
 */
import type { PdfBox } from '../../integrations/pdf'
import type { ProjectDocument } from '../../persistence/project-document'
import type { IssueCompareResult, ProjectIssue } from '../../persistence/project-register'
import type { PdfCompareChange } from '../model/link'
import type { PdfSimilarityTransform } from '../model/page-alignment'
import { withIssueCompare } from '../revisions/job'
import { projectRegister } from '../store/project-pages'
import type { CompareResultPair } from './compare-model'
import type { CompareBoxMm } from './diff'
import type { DocumentSource } from './document-source'
import { filteredIssueCompare } from './issue-compare'
import { sheetFileTitleBlock } from './sheet-title-block'

/** One region drawn on a page of the tab, page mm of that page. */
export interface CompareLayerRegion {
  /** Unique on the page. */
  key: string
  change: PdfCompareChange
  boxMm: CompareBoxMm
  /** A run of this session, or the issue's stored result. */
  from: 'run' | 'issue'
  /**
   * An overlaid revision's step: `boxMm` is in the overlaid revision's page mm, drawn through this
   * transform onto the page shown, in `color`.
   */
  overlay?: { transform: PdfSimilarityTransform; color: string }
}

/** A revision overlaid on a page of the tab (`RevisionOverlayState` with its transform). */
export interface CompareLayerOverlay {
  /** The page shown. */
  pageId: string
  /** The revision overlaid on it. */
  overlaidPageId: string
  /** The overlay's: the overlaid revision's page mm onto the shown page's. */
  transform: PdfSimilarityTransform
  /** The overlay's tint, `#rrggbb`. */
  color: string
}

/** Regions by page id of the tab's view. */
export type CompareLayerRegions = ReadonlyMap<string, readonly CompareLayerRegion[]>

/** Which sources the layer draws. */
export interface CompareLayerInclude {
  run: boolean
  issue: boolean
}

export const NO_COMPARE_REGIONS: CompareLayerRegions = new Map()

/**
 * The Changes tile's dropdown: each sheet's step into its current revision (`latest`, the default),
 * the steps one issue made, or every stored step.
 */
export type ProjectChangesChoice =
  | { kind: 'latest' }
  | { kind: 'issue'; issueId: string }
  | { kind: 'all' }

export const LATEST_CHANGES: ProjectChangesChoice = Object.freeze({ kind: 'latest' })

/** The choice's key, for caches and React keys (`latest`, `all`, `issue:<id>`). */
export const changesChoiceKey = (choice: ProjectChangesChoice): string =>
  choice.kind === 'issue' ? `issue:${choice.issueId}` : choice.kind

/** `choice`, or `LATEST_CHANGES` when it names an issue `project` no longer has. */
export const resolveChangesChoice = (
  project: Pick<ProjectDocument, 'issues'> | null,
  choice: ProjectChangesChoice,
): ProjectChangesChoice =>
  choice.kind === 'issue' && !project?.issues?.some((issue) => issue.id === choice.issueId)
    ? LATEST_CHANGES
    : choice

/** One stored step: an issue's result for one of a sheet's revisions and the one it replaced. */
export interface ProjectChangeStep {
  issue: ProjectIssue
  result: IssueCompareResult
  /** The result's newer page is its sheet's current revision. */
  current: boolean
}

export interface ProjectCompareLayerInput {
  /** The project tab's id (`projectSheetsDocumentId`): the pick documents' and the view's. */
  documentId: string
  /** The project document now; null: no stored regions. */
  project: ProjectDocument | null
  /** The app's Compare results (every run of the session, the last per pair). */
  pairs: readonly CompareResultPair[]
  include: CompareLayerInclude
  /** Which issues' stored results; absent: `LATEST_CHANGES`. */
  choice?: ProjectChangesChoice
  /** A revision overlaid on a page of this tab; absent: none. */
  overlay?: CompareLayerOverlay | null
}

/** The regions to draw on the tab's pages (see the file comment). */
export function projectCompareLayer(input: ProjectCompareLayerInput): CompareLayerRegions {
  const out = new Map<string, CompareLayerRegion[]>()
  if (input.include.run)
    for (const pair of input.pairs) {
      if (pair.newer.documentId !== input.documentId || !pair.regions.length) continue
      if (out.has(pair.newer.pageId)) continue
      out.set(
        pair.newer.pageId,
        pair.regions.map((region, index) => ({
          key: `run:${pair.runId}:${index}`,
          change: region.change,
          boxMm: region.newerMm,
          from: 'run',
        })),
      )
    }
  if (input.include.issue && input.project) {
    const runs = new Set(out.keys())
    for (const { issue, result } of projectChangeSteps(
      input.project,
      input.choice ?? LATEST_CHANGES,
    )) {
      const pageId = result.newer.pageId
      if (runs.has(pageId) || !result.regions.length) continue
      // One revision comes with one issue; two results on a page (an issue moved) draw together.
      const kept = out.get(pageId) ?? []
      const prefix = kept.length ? `issue:${issue.id}:${result.sheetId}` : `issue:${result.sheetId}`
      out.set(pageId, [
        ...kept,
        ...result.regions.map((region, index) => ({
          key: `${prefix}:${index}`,
          change: region.change,
          boxMm: region.newerMm,
          from: 'issue' as const,
        })),
      ])
    }
    const overlay = input.overlay
    if (overlay) {
      const choice = input.choice ?? LATEST_CHANGES
      const step = projectChangeSteps(
        input.project,
        choice.kind === 'issue' ? choice : { kind: 'all' },
      ).find((each) => each.result.newer.pageId === overlay.overlaidPageId)
      if (step?.result.regions.length) {
        const look = { transform: overlay.transform, color: overlay.color }
        out.set(overlay.pageId, [
          ...(out.get(overlay.pageId) ?? []),
          ...step.result.regions.map((region, index) => ({
            key: `overlay:${step.result.sheetId}:${overlay.overlaidPageId}:${index}`,
            change: region.change,
            boxMm: region.newerMm,
            from: 'issue' as const,
            overlay: look,
          })),
        ])
      }
    }
  }
  return out.size ? out : NO_COMPARE_REGIONS
}

const sameOverlay = (a?: CompareLayerOverlay | null, b?: CompareLayerOverlay | null): boolean =>
  a === b ||
  (!!a &&
    !!b &&
    a.pageId === b.pageId &&
    a.overlaidPageId === b.overlaidPageId &&
    a.color === b.color &&
    a.transform.scale === b.transform.scale &&
    a.transform.rotationDeg === b.transform.rotationDeg &&
    a.transform.translateMm.x === b.transform.translateMm.x &&
    a.transform.translateMm.y === b.transform.translateMm.y)

/**
 * `projectCompareLayer` remembered per tab and sources: the same regions object while its inputs are the same
 * objects, so the layer does not rebuild its clouds on every render.
 */
export function createCompareLayerCache() {
  const kept = new Map<string, { input: ProjectCompareLayerInput; regions: CompareLayerRegions }>()
  return (input: ProjectCompareLayerInput): CompareLayerRegions => {
    const choice = changesChoiceKey(input.choice ?? LATEST_CHANGES)
    const key = `${input.documentId}|${input.include.run}|${input.include.issue}|${choice}`
    const last = kept.get(key)
    if (
      last &&
      last.input.project === input.project &&
      last.input.pairs === input.pairs &&
      last.input.include.run === input.include.run &&
      last.input.include.issue === input.include.issue &&
      sameOverlay(last.input.overlay, input.overlay)
    )
      return last.regions
    const regions = projectCompareLayer(input)
    kept.set(key, { input, regions })
    return regions
  }
}

const stored = new WeakMap<ProjectDocument, ReadonlyMap<string, IssueCompareResult>>()

/** Each current revision's stored result (of the issue it came with), by its page id. */
function storedResults(project: ProjectDocument): ReadonlyMap<string, IssueCompareResult> {
  const kept = stored.get(project)
  if (kept) return kept
  const register = projectRegister(project)
  const out = new Map<string, IssueCompareResult>()
  for (const page of register.current) {
    if (page.sectionPage) continue
    const issue = register.issue(page.revision.issueId)
    const result = issue?.compare?.find(
      (each) => each.sheetId === page.sheet.id && each.newer.pageId === page.revision.pageId,
    )
    if (result) out.set(page.revision.pageId, result)
  }
  stored.set(project, out)
  return out
}

const steps = new WeakMap<ProjectDocument, Map<string, readonly ProjectChangeStep[]>>()

/**
 * The stored steps `choice` takes (see the file comment), by sheet in register order, a sheet's
 * steps newest first (by revision). An issue that is gone reads as `latest`; results of sheets or
 * revisions no longer in the register are left out. Memoized per project document and choice.
 */
export function projectChangeSteps(
  project: ProjectDocument,
  choice: ProjectChangesChoice,
): readonly ProjectChangeStep[] {
  const register = projectRegister(project)
  const resolved =
    choice.kind === 'issue' && !register.issue(choice.issueId) ? LATEST_CHANGES : choice
  const key = changesChoiceKey(resolved)
  let byChoice = steps.get(project)
  if (!byChoice) {
    byChoice = new Map()
    steps.set(project, byChoice)
  }
  const kept = byChoice.get(key)
  if (kept) return kept
  const out: { step: ProjectChangeStep; rank: number; revision: number }[] = []
  if (resolved.kind === 'latest') {
    for (const [pageId, result] of storedResults(project)) {
      const page = register.page(pageId)
      const issue = register.issue(page?.revision.issueId)
      if (page && issue)
        out.push({
          step: { issue, result, current: true },
          rank: page.rank,
          revision: page.revisionIndex,
        })
    }
  } else
    for (const issue of project.issues ?? []) {
      if (resolved.kind === 'issue' && issue.id !== resolved.issueId) continue
      for (const result of issue.compare ?? []) {
        const page = register.page(result.newer.pageId)
        if (!page || page.sheet.id !== result.sheetId || page.sectionPage) continue
        out.push({
          step: { issue, result, current: page.current },
          rank: page.rank,
          revision: page.revisionIndex,
        })
      }
    }
  const list = out
    .sort((a, b) => a.rank - b.rank || b.revision - a.revision)
    .map((entry) => entry.step)
  byChoice.set(key, list)
  return list
}

/** How many regions `regions` draws on `pageId`, and whether any are drawn. */
export const compareRegionCount = (regions: CompareLayerRegions, pageId: string | null): number =>
  (pageId && regions.get(pageId)?.length) || 0

// ── A run again on the issue's pair ─────────────────────────────────────────────────────────

/** One issue's result to replace. */
export interface IssueCompareRerun {
  projectId: string
  issueId: string
  /** The sheet's number, for the step's label. */
  number: string
  result: IssueCompareResult
}

const box = (value: CompareBoxMm) => ({
  minX: value.minX,
  minY: value.minY,
  maxX: value.maxX,
  maxY: value.maxY,
})

/**
 * The issue results a run's `pairs` replace (see the file comment): each pair of a sheet's revision
 * and the one directly before it on an open project tab, the newer revision with an issue. The
 * title block is the newer revision's (`titleBlockOf` its register page, null: unknown).
 */
export async function issueCompareReruns(
  source: Pick<DocumentSource, 'revisionPair' | 'projectPage'>,
  pairs: readonly Pick<CompareResultPair, 'older' | 'newer' | 'regions'>[],
  titleBlockOf: (page: { documentId: string; pageId: string }) => Promise<PdfBox | null>,
): Promise<IssueCompareRerun[]> {
  const out: IssueCompareRerun[] = []
  for (const pair of pairs) {
    const revisions = source.revisionPair(pair.older, pair.newer)
    if (!revisions?.consecutive) continue
    const older = source.projectPage(pair.older.documentId, pair.older.pageId)
    const newer = source.projectPage(pair.newer.documentId, pair.newer.pageId)
    const issueId = newer?.page.revision.issueId
    if (!older || !newer || !issueId) continue
    const at = (ref: { documentId: string; pageId: string }) => ({
      documentId: ref.documentId,
      pageId: ref.pageId,
    })
    const result: IssueCompareResult = {
      sheetId: revisions.sheetId,
      older: at(older.page.revision),
      newer: at(newer.page.revision),
      regions: pair.regions.map((region) => ({
        change: region.change,
        olderMm: box(region.olderMm),
        newerMm: box(region.newerMm),
      })),
    }
    const titleBlock = await titleBlockOf(result.newer).catch(() => null)
    out.push({
      projectId: revisions.projectId,
      issueId,
      number: newer.sheet.number,
      result: filteredIssueCompare(result, titleBlock),
    })
  }
  return out
}

/** `project` with `reruns` (of this project) as their issues' results. */
export function withIssueCompareReruns(
  project: ProjectDocument,
  reruns: readonly IssueCompareRerun[],
): ProjectDocument {
  return reruns.reduce(
    (next, rerun) => withIssueCompare(next, rerun.issueId, rerun.result),
    project,
  )
}

/** One step of a project's history (the shared `SetEditor`). */
export type ProjectEdit = (
  projectId: string,
  label: string,
  change: (project: ProjectDocument) => ProjectDocument | string,
) => Promise<{ ok: true } | { ok: false; reason: string }>

/** Writes `reruns`, one step per project; resolves with the first refusal. */
export async function writeIssueCompareReruns(
  edit: ProjectEdit,
  reruns: readonly IssueCompareRerun[],
): Promise<string | null> {
  const byProject = new Map<string, IssueCompareRerun[]>()
  for (const rerun of reruns)
    byProject.set(rerun.projectId, [...(byProject.get(rerun.projectId) ?? []), rerun])
  for (const [projectId, list] of byProject) {
    const label = list.length === 1 ? `Compare ${list[0].number}` : `Compare ${list.length} sheets`
    const done = await edit(projectId, label, (project) => withIssueCompareReruns(project, list))
    if (!done.ok) return done.reason
  }
  return null
}

/**
 * After a run with a project side: the issue results its pairs replace, written (one step per
 * project); the title blocks read from the drawing index unless `titleBlockOf` is given. Resolves
 * with the first refusal, or null.
 */
export async function replaceIssueCompares(
  source: Pick<DocumentSource, 'revisionPair' | 'projectPage'>,
  pairs: readonly Pick<CompareResultPair, 'older' | 'newer' | 'regions'>[],
  edit: ProjectEdit,
  titleBlockOf: (page: { documentId: string; pageId: string }) => Promise<PdfBox | null> = (page) =>
    sheetFileTitleBlock(page),
): Promise<string | null> {
  return writeIssueCompareReruns(edit, await issueCompareReruns(source, pairs, titleBlockOf))
}
