/**
 * Runs Take off from schedules…: one run per scope, holding one planner per offered recipe. The tag
 * counts are there at once; `read` loads the sheets and reads them one by one, handing the page's
 * thread back between sheets; `apply` plans the ticked marks again on the document as it is then
 * and commits every recipe in one mutation, one undo step (TFI12).
 *
 * **Adding a recipe:** one line in `plannersFor`. **Review on sheet:** take `run.proposals()`, draw
 * them, ask `run.statuses(choice)` after each document change (a string ends the review), and call
 * `run.apply(chosen)` with `TakeoffChoice.proposals` set.
 *
 * Loaded lazily by the app: it brings the plan of the beam takeoff with it.
 */
import type { PageLinework } from '../../integrations/pdf/linework'
import type { SetFinding, SetSheetToSheetLink } from '../../persistence/set-findings'
import type { HistoryMutation } from '../../shell/history/document-history'
import { scheduleKindOffered, SCHEDULE_KIND_DEFS } from '../drawing/schedule-kinds'
import type { PdfDocument } from '../model/document'
import type { PageRef } from '../store/types'
import type { BeamPage } from './beams'
import { drawingElements, indexSchedules } from './elements'
import type { DocumentIndex } from './index-view'
import { createCountRecipePlanner } from './count-takeoff-recipe'
import { createLinearRecipePlanner } from './linear-takeoff-recipe'
import {
  choiceTakes,
  type FoundKind,
  foundKinds,
  type RecipePlan,
  type RecipeState,
  type RecipeSurvey,
  type ScheduleTakeoffRow,
  scheduleTakeoffRows,
  scopeProblems,
  type TakeoffChoice,
  type TakeoffProblem,
  type TakeoffProposal,
  type TakeoffProposalStatus,
  type TakeoffRecipePlanner,
  type TakeoffSummary,
  takeoffSummaryText,
} from './schedule-takeoff'

/** Between sheets, what the host lets the page do. */
const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

export interface ScheduleTakeoffDeps {
  /** The document as `run` edits it (`runViewOf`), read anew each time. */
  view(): PdfDocument
  /** The indexes of the tab's own pages (`viewIndexes`). */
  own(): readonly DocumentIndex[]
  indexes: readonly DocumentIndex[]
  findings: readonly SetFinding[]
  links: readonly SetSheetToSheetLink[]
  /** A page's linework with paths, not kept by this module. */
  linework(pageId: string): Promise<PageLinework>
  documentOf(pageId: string): string
  /** The store's ways to load a project's sheets; both are immediate on a plain PDF. */
  refOf(pageId: string): PageRef | null
  ensureLoaded(refs: readonly PageRef[]): Promise<void>
  author(): Promise<string>
  /** Commits one mutation as one undo step; the refusal, or null. */
  run(mutate: HistoryMutation<PdfDocument>): string | null
  /** What was read for this store before: a dialog reopened after Go to does not read again. */
  cache: Map<string, { signature: string; page: BeamPage }>
}

export interface ScheduleTakeoffRun {
  /** The rows as far as they are known; ask again after each `read` progress. */
  rows(): ScheduleTakeoffRow[]
  /** Problems of the scope as a whole. */
  scopeProblems(): TakeoffProblem[]
  /** Pages to read, and how many are done. */
  progress(): { done: number; total: number; loading: boolean }
  /** Loads and reads; resolves when done or cancelled. Rejects only if the sheets will not load. */
  read(onProgress: () => void): Promise<void>
  cancel(): void
  /** Whether every page is read, so plans and Apply are whole. */
  ready(): boolean
  /** Everything proposed so far, plain data. */
  proposals(): TakeoffProposal[]
  /** What a choice comes to. A string is a refusal. */
  summary(choice: TakeoffChoice): TakeoffSummary | string
  /**
   * What each proposal of a choice is now, planned on the document as it is with the sheets loaded
   * again (a project keeps only so many). A string: the proposals went stale, or a plan refused.
   */
  statuses(choice: TakeoffChoice): Promise<ReadonlyMap<string, TakeoffProposalStatus> | string>
  /** Commits a choice as one undo step, planned on the document as it is now. */
  apply(choice: TakeoffChoice): Promise<{ message: string; error?: true }>
}

export interface ScheduleTakeoffHost {
  /** One run over `pageIds`; `partial`: they are fewer than the tab's. */
  start(pageIds: readonly string[], partial: boolean): ScheduleTakeoffRun
}

/** The planners of the recipes offered. */
function plannersFor(
  deps: ScheduleTakeoffDeps,
  pageIds: readonly string[],
  partial: boolean,
  elements: ReturnType<typeof drawingElements>,
  found: readonly FoundKind[],
): TakeoffRecipePlanner[] {
  const offered = new Set(
    found
      .filter(({ kind }) => scheduleKindOffered(kind))
      .map(({ kind }) => SCHEDULE_KIND_DEFS[kind].takeoff.recipe),
  )
  const planners: TakeoffRecipePlanner[] = []
  if (offered.has('linear'))
    planners.push(
      createLinearRecipePlanner({
        view: deps.view,
        own: deps.own,
        elements,
        pageIds,
        partial,
        linework: deps.linework,
        links: deps.links,
        documentOf: deps.documentOf,
        cache: deps.cache,
      }),
    )
  if (offered.has('count'))
    planners.push(
      createCountRecipePlanner({
        view: deps.view,
        own: deps.own,
        indexes: deps.indexes,
        findings: deps.findings,
        elements,
        pageIds,
        partial,
        links: deps.links,
        documentOf: deps.documentOf,
      }),
    )
  return planners
}

/** One mutation from several: every recipe in one undo step (TFI12). */
function together(plans: readonly RecipePlan[]): HistoryMutation<PdfDocument> | null {
  const steps = plans.flatMap((plan) => (plan.mutate ? [plan.mutate] : []))
  if (!steps.length) return null
  return (candidate, base) => {
    for (const step of steps) step(candidate, base)
  }
}

export function createScheduleTakeoffHost(deps: ScheduleTakeoffDeps): ScheduleTakeoffHost {
  const elements = drawingElements(deps.indexes, deps.findings)
  const found = foundKinds(indexSchedules(deps.indexes, deps.findings), elements)
  return {
    start(pageIds, partial) {
      const planners = plannersFor(deps, pageIds, partial, elements, found)
      let surveys = planners.map((planner) => planner.survey())
      let cancelled = false
      let loading = true
      let done = 0
      let finished = false
      /** The plans over everything read, once it is all read. */
      let whole: (RecipePlan | string)[] | null = null
      /** The rows and the scope's problems, kept until reading moves on: a tick only asks again. */
      let shown: { rows: ScheduleTakeoffRow[]; scope: TakeoffProblem[] } | null = null
      const shownNow = () => {
        if (shown) return shown
        const now = states()
        shown = { rows: scheduleTakeoffRows(now, found), scope: scopeProblems(now) }
        return shown
      }

      const pageTotal = () => surveys.reduce((sum, survey) => sum + survey.pageIds.length, 0)
      const states = (): RecipeState[] =>
        planners.map((planner, at) => {
          const plan = whole?.[at]
          return {
            survey: surveys[at] as RecipeSurvey,
            proposals: planner.proposals(),
            readProblems: planner.readProblems(),
            ...(plan && typeof plan !== 'string' ? { plan } : {}),
          }
        })
      const sumUp = (
        choice: TakeoffChoice,
        plans: readonly RecipePlan[],
        rows: readonly ScheduleTakeoffRow[],
      ): TakeoffSummary => {
        const summary: TakeoffSummary = {
          // One recipe has its own noun; several read as what they are.
          noun: planners.length === 1 ? planners[0].noun : { one: 'item', many: 'items' },
          new: 0,
          changed: 0,
          unchanged: 0,
          onLinkedSheet: 0,
          locked: 0,
          scalesGiven: 0,
          depthsNeeded: 0,
          unplaced: 0,
          changes: plans.some((plan) => plan.mutate),
        }
        const scalePages = new Set<string>()
        for (const plan of plans) {
          for (const pageId of plan.scalePageIds) scalePages.add(pageId)
          summary.depthsNeeded += plan.depthsNeeded
          for (const status of plan.statuses.values()) {
            if (status === 'new') summary.new++
            else if (status === 'changed') summary.changed++
            else if (status === 'unchanged') summary.unchanged++
            else if (status === 'on-linked-sheet') summary.onLinkedSheet++
            else summary.locked++
          }
        }
        // A sheet given its scale by two recipes is one sheet.
        summary.scalesGiven = scalePages.size
        for (const row of rows)
          for (const mark of row.marks)
            if (choice.marks.has(mark.key)) summary.unplaced += mark.unplaced
        return summary
      }

      /** A project's records: its markups (a re-run's matches), scales and linked sheets' markups. */
      const loadSheets = async () => {
        const wanted = new Set(surveys.flatMap((survey) => survey.pageIds))
        for (const link of deps.links) {
          if (wanted.has(link.pdf.pageId)) wanted.add(link.to.pageId)
          if (wanted.has(link.to.pageId)) wanted.add(link.pdf.pageId)
        }
        const refs = [...wanted].flatMap((pageId) => {
          const ref = deps.refOf(pageId)
          return ref ? [ref] : []
        })
        if (refs.length) await deps.ensureLoaded(refs)
      }

      const run: ScheduleTakeoffRun = {
        rows: () => shownNow().rows,
        scopeProblems: () => shownNow().scope,
        progress: () => ({ done, total: pageTotal(), loading }),
        cancel() {
          cancelled = true
        },
        ready: () => finished,
        proposals: () => planners.flatMap((planner) => [...planner.proposals()]),
        async read(onProgress) {
          // Loaded first: what they hold decides what a plan says.
          await loadSheets()
          if (cancelled) return
          loading = false
          surveys = planners.map((planner) => planner.survey())
          shown = null
          onProgress()
          for (let at = 0; at < planners.length; at++)
            for (const pageId of surveys[at].pageIds) {
              await planners[at].readPage(pageId)
              if (cancelled) return
              done++
              shown = null
              onProgress()
              await nextTask()
              if (cancelled) return
            }
          whole = planners.map((planner) => planner.plan(null))
          finished = true
          shown = null
          onProgress()
        },
        summary(choice) {
          const plans: RecipePlan[] = []
          for (const planner of planners) {
            const plan = planner.plan(choice)
            if (typeof plan === 'string') return plan
            plans.push(plan)
          }
          return sumUp(choice, plans, run.rows())
        },
        async statuses(choice) {
          try {
            await loadSheets()
          } catch (error) {
            return error instanceof Error ? error.message : String(error)
          }
          const pages = new Set(deps.view().pages.map((page) => page.id))
          if (run.proposals().some((item) => choiceTakes(choice, item) && !pages.has(item.pageId)))
            return 'A sheet of this takeoff is no longer here.'
          const statuses = new Map<string, TakeoffProposalStatus>()
          for (const planner of planners) {
            const stale = planner.stale?.()
            if (stale) return stale
            const plan = planner.plan(choice)
            if (typeof plan === 'string') return plan
            for (const [id, status] of plan.statuses) statuses.set(id, status)
          }
          return statuses
        },
        async apply(choice) {
          try {
            await loadSheets()
          } catch (error) {
            return { message: error instanceof Error ? error.message : String(error), error: true }
          }
          const author = await deps.author()
          // Planned on the document as it is now: nothing awaits between the plan and the edit.
          const now = new Date().toISOString()
          const plans: RecipePlan[] = []
          for (const planner of planners) {
            const plan = planner.plan(choice, { author, now })
            if (typeof plan === 'string') return { message: plan, error: true }
            plans.push(plan)
          }
          const rows = run.rows()
          const mutate = together(plans)
          if (mutate) {
            const refusal = deps.run(mutate)
            if (refusal) return { message: refusal, error: true }
          }
          return { message: takeoffSummaryText(sumUp(choice, plans, rows), true) }
        },
      }
      return run
    },
  }
}

/** The store's kept readings, per store, so a dialog reopened does not read every sheet again. */
const readings = new WeakMap<object, Map<string, { signature: string; page: BeamPage }>>()
export function takeoffReadingsOf(store: object) {
  let kept = readings.get(store)
  if (!kept) {
    kept = new Map()
    readings.set(store, kept)
  }
  return kept
}
