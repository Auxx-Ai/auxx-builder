/**
 * The settings page's review of a project's levels and grid: the Drawing index's level list and
 * grid over indexes already read, as the plain data of `ui/level-review-port.ts`, with each action
 * as `(project) => project | refusal` on the Drawing index's own change functions
 * (`./level-list.ts`). Pure. The worker (`./level-results.ts`, LR17) runs the parts over indexes
 * (`levelReviewExtras`, `levelReviewChange`) and the page's thread makes the rows from the plain
 * list (`levelReviewOf`).
 */
import { levelMergeSuggestions } from '../../persistence/level-merge'
import { type ProjectDocument, reviseProjectDocument } from '../../persistence/project-document'
import { type SetFinding, VIEW_COVERAGES } from '../../persistence/set-findings'
import type {
  LevelReview,
  LevelReviewAction,
  LevelReviewGrid,
  LevelReviewRefusal,
  LevelReviewRow,
  LevelReviewShiftNotice,
  LevelReviewStatus,
  LevelReviewView,
} from '../../ui/level-review-port'
import { aspectName } from './aspects'
import { sheetFileOfDocument } from '../../persistence/sheet-file-ref'
import { compareGridNames } from '../drawing/grids'
import { issueLevelsOf, levelShiftSuggestions } from '../revisions/links/level-shifts'
import type { DocumentIndex } from './index-view'
import {
  applyLevelListChange,
  confirmLevelRows,
  type LevelList,
  levelListOfProject,
  type LevelListChange,
  levelRowKey,
  levelsForReview,
  type LevelView,
  type ListedLevel,
  listSuggestionLevels,
  mergeLevelRows,
  placeView,
  placeViewAtLevels,
  rejectLevelRows,
  restoreLevelRows,
  savedLevelOf,
} from './level-list'
import { classifyEntry, COVERAGE_NAMES } from './panel-model'
import {
  gridNameResolver,
  namesOf,
  type ProjectGrid,
  type ProjectGridView,
  savedGridOf,
} from './project-grid'
import { planGridViews, projectGridOfIndexes } from './view-fits'
import { isTaggedPlan, type ViewTagContext } from './view-tags'

type Aspects = NonNullable<ViewTagContext['aspects']>

const viewRow = (view: LevelView): LevelReviewView => ({
  key: view.key,
  documentId: view.documentId,
  documentName: view.documentName,
  pageId: view.pageId,
  sheetNumber: view.sheetNumber,
  number: view.view.number,
  title: view.view.title,
  scale: view.view.scale,
  discipline: view.discipline,
  aspect: view.aspect,
  coverage: view.coverage,
  levelId: view.levelId,
  levelIds: [...view.levelIds],
  range: view.range,
  levelText: view.levelText,
  confirmed: view.confirmed,
  doubt: view.doubt,
  slabMm: view.slabMm,
  boxMm: view.view.boxMm ?? null,
  takesTags: isTaggedPlan(view.view),
})

const levelRow = (level: ListedLevel): LevelReviewRow => ({
  key: levelRowKey(level.id),
  id: level.id,
  name: level.name,
  aliases: [...level.aliases],
  order: level.order,
  elevations: level.elevations,
  status: level.status,
  saved: !!level.saved,
  asRead: level.saved ? null : savedLevelOf(level, level.order, 'proposed'),
  views: level.views.map(viewRow),
  checks: [...level.checks],
  mergedFrom: level.mergedFrom ?? [],
  evidence: level.evidence ?? [],
})

/**
 * What the plan views say of `grid` (LR6): how many name each line (a derived grid's: of the views
 * it was built from, so no line counts more than its heading), and the names at least two views read
 * (every name of a lone view) with no line on it. A derived grid lists none of its own: a name
 * that agrees but crosses nothing placed is only found here.
 */
export function gridLineSupport(
  grid: ProjectGrid,
  views: readonly ProjectGridView[],
): { counts: ReadonlyMap<string, number>; unlisted: string[] } {
  const resolve = gridNameResolver(grid)
  const builtFrom = grid.source === 'derived' ? new Set(grid.builtFrom) : null
  const counts = new Map<string, number>()
  const read = new Map<string, number>()
  for (const view of views) {
    for (const name of namesOf(view, resolve)) {
      read.set(name, (read.get(name) ?? 0) + 1)
      if (!builtFrom || builtFrom.has(view.key)) counts.set(name, (counts.get(name) ?? 0) + 1)
    }
  }
  if (grid.source === 'saved') return { counts, unlisted: grid.unlisted }
  const need = Math.min(2, views.length)
  const onGrid = new Set(grid.names)
  const unlisted = [...read]
    .filter(([name, count]) => count >= need && !onGrid.has(name))
    .map(([name]) => name)
  return {
    counts,
    unlisted: [...new Set([...grid.unlisted, ...unlisted])].sort(compareGridNames),
  }
}

const gridRow = (grid: ProjectGrid, views: readonly ProjectGridView[]): LevelReviewGrid => {
  const support = gridLineSupport(grid, views)
  return {
    source: grid.source,
    status: grid.saved?.status ?? null,
    families: grid.families.map((family) => ({
      angleDeg: family.angleDeg,
      lines: family.lines.map((line) => ({
        name: line.name,
        aliases: line.aliases ?? [],
        offsetMm: line.offsetMm,
        views: support.counts.get(line.name) ?? 0,
      })),
      spacings: family.spacings,
    })),
    origin: grid.origin,
    names: grid.names,
    viewCount: grid.builtFrom.length,
    unlisted: support.unlisted,
  }
}

/** How much of the project was read (see `levelReviewStatus`). */
export interface LevelReviewCoverage {
  /** The register's drawing sheets. */
  registerSheets: number
  /** The sheets of register documents not read at all (`sheetsNotIndexed`'s `expected`). */
  notIndexed: number
}

const sheets = (count: number) => `${count} sheet${count === 1 ? '' : 's'}`

/** The status line (LR7) of the indexes read. */
export function levelReviewStatus(
  documents: readonly DocumentIndex[],
  coverage: LevelReviewCoverage,
): LevelReviewStatus {
  const memberPages = documents
    .filter((index) => sheetFileOfDocument(index.documentId) === null)
    .reduce((sum, index) => sum + index.pageCount, 0)
  const total = coverage.registerSheets + memberPages
  if (!total) return { state: 'none', read: 0, total: 0, indexing: 0, text: null }
  const indexing = coverage.notIndexed
  const read = Math.max(0, total - indexing)
  const anything = documents.some((index) => index.state !== 'none')
  const state = !anything ? 'not-indexed' : indexing ? 'indexing' : 'indexed'
  const text =
    state === 'not-indexed'
      ? 'Not indexed yet'
      : `Read from ${read} of ${sheets(total)}${indexing ? `, ${indexing} still indexing` : ''}`
  return { state, read, total, indexing, text }
}

/** One action as a function of the project it is given: what the worker runs. */
export type LevelReviewChange = (project: ProjectDocument) => ProjectDocument | LevelReviewRefusal

/** The change's project, or its refusal. */
const applied = (project: ProjectDocument, change: LevelListChange) =>
  'refusal' in change ? change : applyLevelListChange(project, change)

/** The action as a function over `documents`: it reads the project it is given. */
export function levelReviewChange(
  action: LevelReviewAction,
  documents: readonly DocumentIndex[],
  aspects: Aspects,
): LevelReviewChange {
  const listOf = (project: ProjectDocument) => levelListOfProject(documents, project, aspects)
  const viewOf = (list: LevelList, viewKey: string) => {
    const split = viewKey.indexOf('|')
    return list.view(viewKey.slice(0, split), viewKey.slice(split + 1))
  }
  /** A view's aspect or coverage by hand, as the Drawing index's Sheets tab writes it. */
  const tagView =
    (field: 'aspect' | 'coverage', viewKey: string, value: string | null): LevelReviewChange =>
    (project) => {
      const view = viewOf(listOf(project), viewKey)
      if (!view) return { refusal: 'That view is no longer in the drawings.' }
      if (!isTaggedPlan(view.view))
        return { refusal: 'Only a plan takes an aspect and a coverage.' }
      const read = field === 'aspect' ? view.aspectRead : view.coverageRead
      const next = !value || value === read ? null : value
      const change = classifyEntry(
        project.findings ?? [],
        view.ref,
        field,
        next,
        undefined,
        view.target,
      )
      if ('refusal' in change) return change
      return reviseProjectDocument(project, (draft) => {
        draft.findings = change.findings as SetFinding[]
      })
    }
  switch (action.kind) {
    case 'confirm':
      return (project) =>
        applied(
          project,
          confirmLevelRows(project, listOf(project), action.keys ? new Set(action.keys) : null),
        )
    case 'reject':
      return (project) =>
        applied(project, rejectLevelRows(project, listOf(project), new Set(action.keys)))
    case 'restore':
      return (project) => applied(project, restoreLevelRows(project, new Set(action.keys)))
    case 'merge':
      return (project) =>
        applied(
          project,
          mergeLevelRows(project, listOf(project), { into: action.into, levels: action.levels }),
        )
    case 'place-view':
      return (project) => {
        const list = listOf(project)
        const view = viewOf(list, action.viewKey)
        if (!view) return { refusal: 'That view is no longer in the drawings.' }
        const level =
          action.levelId === null ? null : list.levels.find((each) => each.id === action.levelId)
        if (level === undefined) return { refusal: 'That level is no longer in the list.' }
        const change = placeView(project.findings ?? [], view, level)
        if ('refusal' in change) return change
        return reviseProjectDocument(project, (draft) => {
          draft.findings = change.findings as SetFinding[]
        })
      }
    case 'view-levels':
      return (project) => {
        const list = listOf(project)
        const view = viewOf(list, action.viewKey)
        if (!view) return { refusal: 'That view is no longer in the drawings.' }
        const levels = action.levelIds.flatMap(
          (id) => list.levels.find((each) => each.id === id) ?? [],
        )
        if (levels.length !== action.levelIds.length)
          return { refusal: 'That level is no longer in the list.' }
        const change = placeViewAtLevels(project.findings ?? [], view, levels)
        if ('refusal' in change) return change
        return reviseProjectDocument(project, (draft) => {
          draft.findings = change.findings as SetFinding[]
        })
      }
    case 'view-aspect':
      return tagView('aspect', action.viewKey, action.value)
    case 'view-coverage':
      return tagView('coverage', action.viewKey, action.value)
    case 'confirm-grid':
      return (project) => {
        const grid = projectGridOfIndexes(documents, project.grid)
        if (!grid) return { refusal: 'No plan views agree on a grid yet.' }
        return reviseProjectDocument(project, (draft) => {
          draft.grid = savedGridOf(grid, 'confirmed')
        })
      }
  }
}

/**
 * The shifts between each issue and the one before it that no rule covers yet (LR4), as Check
 * revision links' Levels tab would offer them on that pair; each once, newest pair first.
 */
export function levelShiftNotices(
  project: ProjectDocument,
  documents: readonly DocumentIndex[],
): LevelReviewShiftNotice[] {
  const issues = [...(project.issues ?? [])].sort((a, b) => b.date.localeCompare(a.date))
  if (issues.length < 2) return []
  const levelsByIssue = issueLevelsOf(documents, project.sheets)
  const notices = new Map<string, LevelReviewShiftNotice>()
  for (const [at, newer] of issues.slice(0, -1).entries())
    for (const each of levelShiftSuggestions(project, newer.id, issues[at + 1]!.id, levelsByIssue))
      if (!notices.has(each.key))
        notices.set(each.key, {
          key: each.key,
          text: each.notice,
          issueId: newer.id,
          shift: each.shift,
        })
  return [...notices.values()]
}

/** What the review says besides the list: all of it plain, worked out with the indexes. */
export type LevelReviewExtras = Pick<
  LevelReview,
  'viewChoices' | 'grid' | 'status' | 'suggestions' | 'shiftNotices'
>

/**
 * The review's data over `documents` and `list` (the Drawing index's whole-project list).
 * `grid`: the grid in force, when the caller holds it for these documents and `project.grid`
 * (`projectGridOfIndexes`; a draft's level edit does not work it out again).
 */
export function levelReviewExtras(
  project: ProjectDocument,
  documents: readonly DocumentIndex[],
  list: LevelList,
  context: { aspects: Aspects; coverage: LevelReviewCoverage; grid?: ProjectGrid | null },
): LevelReviewExtras {
  const { aspects, coverage } = context
  const grid =
    context.grid === undefined ? projectGridOfIndexes(documents, project.grid) : context.grid
  return {
    viewChoices: {
      aspects: aspects.map((aspect) => ({
        value: aspect.id,
        label: aspectName(aspect.id, aspects),
      })),
      coverages: VIEW_COVERAGES.map((value) => ({ value, label: COVERAGE_NAMES[value] ?? value })),
    },
    grid: grid ? gridRow(grid, planGridViews(documents)) : null,
    status: levelReviewStatus(documents, coverage),
    // Proposals included; a pair Check revision links told apart is not suggested (LR11).
    suggestions: levelMergeSuggestions(
      listSuggestionLevels(list),
      project.dismissedLevelMerges,
      project,
    ).map(({ levels: [a, b], text, detail }) => ({ levels: [a.id, b.id], text, detail })),
    shiftNotices: levelShiftNotices(project, documents),
  }
}

/** The review's rows of `list` with its extras: no index needed, so on the page's thread. */
export function levelReviewOf(
  projectId: string,
  list: LevelList,
  extras: LevelReviewExtras,
): Omit<LevelReview, 'actions'> {
  return {
    projectId,
    levels: list.levels.map(levelRow),
    reviewOrder: levelsForReview(list).map((level) => levelRowKey(level.id)),
    unplaced: list.unplaced.map(viewRow),
    rejected: list.rejected.map(levelRow),
    ...extras,
  }
}
