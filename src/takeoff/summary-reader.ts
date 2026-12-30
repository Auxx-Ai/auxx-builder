/**
 * The Summary's reads (at the `WB-0` checkpoint): aggregates only. The takeoff by category is one
 * `query.group` per scope (`categoryTotals`), kept by revision; hand rows, which are few and are
 * not markups, are added to it. A bid's work items are the bid's own summed answer
 * (`takeoffWorkItems`), kept in the link by the bid's revision. Nothing here asks for
 * `markupParts`, so the Summary never reads a project's rows.
 *
 * Corrections are counted, not applied, in `categories`: a correction is keyed by a row id, so a
 * drawn sum cannot take it without reading parts, and a bid's figures hold them. `totals` does
 * apply them, reading the parts of the corrected markups only (`total-results.ts`), so a project's
 * rows are still not read.
 *
 * A set is found by its template id (WB40), else by name for a project's own. Outside the contract,
 * as `elementSetup` is: `TakeoffWorkbookReader.workbook`.
 */
import type {
  AgentCategoryTotals,
  AgentCategoryTotalsRequest,
  AgentTakeoffField,
  AgentTakeoffFolderInfo,
} from '../agent/core/quantities'
import type { ProjectHandRow } from '../project-records/takeoff-rows'
import type { EstimateWorkItems } from '../shell/estimate-link'
import type { TakeoffMeasureTotal, TakeoffRead } from './contract/reader'
import type { TakeoffRow, TakeoffScope } from './contract/row'
import type { TakeoffBookTemplate } from './contract/template'
import type { ScopedCondition } from './row-model'
import type { TakeoffCategoryTotal, TakeoffCategoryTotals } from './summary-model'
import {
  type HeldTotalAnswers,
  readTakeoffTotals,
  type TakeoffTotalResult,
  type TotalsInput,
} from './total-results'
import { sameName, type TakeoffProjectSet, unitSystemOf } from './workbook-setup'

/** What the PDF and Estimator sides lend the Summary (`TakeoffReaderDeps.workbook`). */
export interface TakeoffWorkbookDeps {
  /** The quantity port's `categoryTotals`. */
  categoryTotals(
    request: AgentCategoryTotalsRequest,
  ): Promise<AgentCategoryTotals | { refusal: string }>
  /** The estimate link's `takeoffWorkItems`; absent: no bid figures. */
  workItems?(request: {
    projectId: string
    bidId: string
  }): Promise<EstimateWorkItems | { refusal: string }>
  /** The project's templates, read live (`takeoffTemplatePort`). */
  templates(projectId: string): Promise<readonly TakeoffBookTemplate[]>
}

/** A project as the Summary needs it, from the reader's context. */
export interface WorkbookScopes {
  scopes: readonly {
    scope: TakeoffScope
    /** As lists show it: the member PDF's name. */
    name: string
    revision: string
    sets: readonly (TakeoffProjectSet & { id: string })[]
    conditions: readonly ScopedCondition[]
    /** Its takeoff folders; `totals` filter by them. */
    folders?: readonly AgentTakeoffFolderInfo[]
    /** Its field list; `totals` read and filter by it. */
    fields?: readonly AgentTakeoffField[]
  }[]
  /** The project's hand rows, each with its measures as a total. */
  handRows: readonly {
    row: TakeoffRow
    measures: readonly TakeoffMeasureTotal[]
    /** Its own values by field id. */
    fields?: ProjectHandRow['fields']
  }[]
  corrections: number
  /** What `totals` reads beyond the above; absent from a source with no totals. */
  totalsInput?: TotalsInput
}

/** What the Summary reads. */
export interface TakeoffWorkbookSummary {
  templates(projectId: string): Promise<readonly TakeoffBookTemplate[]>
  /** The project's category sets, in scope order; one set across PDFs once. */
  sets(projectId: string): Promise<TakeoffRead<TakeoffProjectSet[]>>
  /** The takeoff over `set`'s values. */
  categories(projectId: string, set: TakeoffProjectSet): Promise<TakeoffRead<TakeoffCategoryTotals>>
  /** The bid's figures, kept in the link by the bid's revision. */
  workItems(projectId: string, bidId: string): Promise<TakeoffRead<EstimateWorkItems>>
  /** A condition's name: saved tables read it by id. */
  conditionNames(projectId: string): Promise<ReadonlyMap<string, string>>
  /** The project's totals worked out, every one; `shown` says which the Summary lists. */
  totals(projectId: string): Promise<TakeoffRead<readonly TakeoffTotalResult[]>>
}

const fold = (text: string) => text.trim().toLowerCase()

/** The reads over `deps`. */
export function createWorkbookSummary(
  deps: TakeoffWorkbookDeps,
  scopesOf: (projectId: string) => Promise<TakeoffRead<WorkbookScopes>>,
) {
  const held = new Map<string, { revision: string; answer: AgentCategoryTotals }>()
  const heldTotals: HeldTotalAnswers = new Map()

  /** One scope's `query.group`, asked again only when the scope's revision moved. */
  const scopeTotals = async (
    scopeId: string,
    setId: string,
    revision: string,
  ): Promise<TakeoffRead<AgentCategoryTotals>> => {
    const key = `${scopeId}\u0000${setId}`
    const kept = held.get(key)
    if (kept?.revision === revision) return kept.answer
    const answer = await deps.categoryTotals({ documentId: scopeId, setId })
    if (!('refusal' in answer)) held.set(key, { revision, answer })
    return answer
  }

  /** The rows of `wanted`, every scope's. */
  const rowsOf = async (project: WorkbookScopes, wanted: TakeoffProjectSet) => {
    const rows: TakeoffCategoryTotal[] = []
    const setIds: Record<string, string> = {}
    for (const { scope, revision, sets } of project.scopes) {
      const set = sets.find((entry) =>
        wanted.templateId
          ? entry.templateId === wanted.templateId
          : !entry.templateId && sameName(entry.name, wanted.name),
      )
      if (!set) continue
      setIds[scope.id] = set.id
      const answer = await scopeTotals(scope.id, set.id, revision)
      if ('refusal' in answer) continue
      for (const row of answer.rows)
        rows.push({
          scopeId: scope.id,
          conditionId: row.conditionId,
          value: row.value,
          rowCount: row.objectCount,
          measures: row.measures,
          ...(row.workItems?.length ? { workItems: row.workItems } : {}),
        })
    }
    for (const { row, measures } of project.handRows) {
      const scopeId = row.source.scope.id
      const setId = setIds[scopeId]
      if (!setId) continue
      rows.push({
        scopeId,
        conditionId: row.condition.id,
        value: row.categories[setId]?.value ?? null,
        rowCount: 1,
        measures,
      })
    }
    return rows
  }

  const summary: TakeoffWorkbookSummary = {
    templates: deps.templates,
    async sets(projectId) {
      const project = await scopesOf(projectId)
      if ('refusal' in project) return project
      const found = new Map<string, TakeoffProjectSet>()
      for (const { sets } of project.scopes)
        for (const { name, templateId } of sets) {
          const key = templateId ?? fold(name)
          if (!found.has(key)) found.set(key, { name, ...(templateId ? { templateId } : {}) })
        }
      return [...found.values()]
    },
    async categories(projectId, set) {
      const project = await scopesOf(projectId)
      if ('refusal' in project) return project
      const rows = await rowsOf(project, set)
      const values = new Set(rows.flatMap((row) => row.value ?? []))
      return {
        setName: set.name,
        revision: project.scopes.map(({ scope, revision }) => `${scope.id}=${revision}`).join(';'),
        values: [...values],
        rows,
        corrections: project.corrections,
      }
    },
    async workItems(projectId, bidId) {
      if (!deps.workItems) return { refusal: 'Bid figures are not available here.' }
      return deps.workItems({ projectId, bidId })
    },
    async conditionNames(projectId) {
      const project = await scopesOf(projectId)
      const names = new Map<string, string>()
      if ('refusal' in project) return names
      for (const { conditions } of project.scopes)
        for (const { scope, condition } of conditions)
          names.set(`${scope.id}\u0000${condition.id}`, condition.name)
      return names
    },
    async totals(projectId) {
      const project = await scopesOf(projectId)
      if ('refusal' in project) return project
      const templates = await deps.templates(projectId).catch(() => [])
      return readTakeoffTotals(project, unitSystemOf(templates) ?? 'imperial', heldTotals)
    },
  }

  return summary
}
