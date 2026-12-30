/**
 * The workbook's reader (`TakeoffReader`, at the `WB-0` checkpoint): no whole-project row list.
 * Over the quantity port, so an open document, a closed one and a project's own sheets read alike
 * and this file names neither app.
 *
 * - **Elements** come from the project's templates' top-level groups by id, so a tab stands with no
 *   rows, a trade's tabs together; then a tab per family the trees do not hold; then Unsorted, for
 *   conditions no family gives anything yet (WB22, WB75: such a condition still shows the family it
 *   sits in). A saved key of another shape names no element, so it opens the Summary as a stale one
 *   does.
 * - **Family names** are labels (`family-label.ts`, WB75): a row, a tab, a dropdown and the Inspector
 *   read `Beams` or `Decks > PT decks`, with the trade only on a project of two templates. Every
 *   folder is a family, so a dropdown lists them all but a template's tabs.
 * - **`summary`** lists each scope's conditions and asks each condition with objects for its totals
 *   (`condition`: one `query.group`, with no parts). No `markupParts`, so no zone is clipped.
 * - **`elementRows`** reads one tab's parts on demand: `markupParts` for that element's conditions,
 *   split as a pass is (`splitSets`: Lines by and what the fields read, WB41), so High bay and
 *   Typical are rows under one condition and a row is what a pass reads. It keeps the last rows per
 *   element by revision (`ROWS_KEPT` of them) and `knownRevision` answers `unchanged`.
 * - **A revision** is the revisions of the scopes read and the project record's: a project scope's
 *   token names its sheets, a file its revision, so a save anywhere in the element moves it. It holds
 *   a print of the element's conditions too, so a move shows before the save does.
 * - **`elementSetup`** is outside the contract: the column names the rows do not carry.
 * - **Fields** (`field-columns.ts`). Where a scope gives a field list, a tab's columns are the
 *   fields its families use, less what its book's group and its families hide, and its rows split
 *   by the choice fields whose `splitRows` switch is on (`fieldIds`), not by sets. Number fields
 *   never split: a part across two zones of one Height is one row reading Mixed. A read-only field
 *   (F23) comes on its cells with the reason (`readOnlyFieldIds`). `fieldChain` reads one value's
 *   chain when its cell is selected (F27), so no read pays for every level.
 *
 * - **`workbook`** is the Summary's (`summary-reader.ts`), outside the contract too. Through it
 *   come the project's templates, which give the tabs and the saved tables.
 *
 * Bids come through the estimate link as its `takeoffBids` and `takeoffRowBids`. Whether a row is
 * priced, and its book, come from the work items reaching it (`pricedByWorkItems`): the port
 * answers no pricing, and the bid-based Formulas columns are gone (WE7).
 */
import type {
  AgentClassRecord,
  AgentMarkupPart,
  AgentMarkupPartsRequest,
  AgentPartialCoverage,
  AgentQuantitySource,
  AgentRowFormulasAsk,
  AgentTakeoffConditionInfo,
  AgentTakeoffConditions,
  AgentTakeoffFolderInfo,
} from '../agent/core/quantities'
import { type ProjectTakeoffRows, sameMeasureName } from '../project-records/takeoff-rows'
import type { WorkItemClassRecord } from './contract/work-item-quantities'
import {
  TAKEOFF_UNSORTED_ELEMENT,
  type TakeoffConditionStanding,
  type TakeoffCoverage,
  type TakeoffElement,
  type TakeoffElementRows,
  type TakeoffElementRowsRequest,
  type TakeoffMeasureTotal,
  type TakeoffRead,
  type TakeoffReader,
  type TakeoffRevision,
  type TakeoffRowBids,
  type TakeoffRowBidsRequest,
  type TakeoffSummary,
} from './contract/reader'
import type { TakeoffBidRef, TakeoffRow, TakeoffRowBid, TakeoffScope } from './contract/row'
import type { TakeoffBidColumns } from './element-grid'
import { workItemsReaching } from './contract/work-items'
import type { TakeoffBookTemplate } from './contract/template'
import { familyLabel, familyTree, shownFamilyName } from './family-label'
import {
  conditionFamilyIds,
  elementFields,
  fieldsWithPricedByNames,
  groupHiddenFields,
  reaches,
  readOnlyFieldIds,
  scopeFields,
  splitFieldIds,
  type TakeoffFieldChain,
  type TakeoffFieldChainPort,
  type TakeoffTabHidden,
} from './field-columns'
import {
  addMeasureTotals,
  conditionPriced,
  elementOfCondition,
  elementSetup,
  familyElements,
  handRow,
  measuredRow,
  rowCorrections,
  rowsUnderHosts,
  type ScopedCondition,
  type TakeoffElementSetup,
} from './row-model'
import {
  type CorrectedPartAsks,
  correctedPartAsks,
  formulaMovesOf,
  handRowAsk,
} from './row-formula-asks'
import {
  createWorkbookSummary,
  type TakeoffWorkbookDeps,
  type TakeoffWorkbookSummary,
  type WorkbookScopes,
} from './summary-reader'
import { groupOfElement, type TemplateTabs, templateTabs } from './workbook-setup'

/** What the reader reads of the project document. */
export interface TakeoffProjectRead {
  documentId: string
  members: readonly { documentId: string; fileName?: string; kind?: string; role?: string }[]
  /** The register: a project with any has its own sheets as a scope. */
  sheets?: readonly unknown[]
  takeoffRows?: ProjectTakeoffRows
  /** Its totals, each with its show or hide choice; its other sections aren't read here. */
  takeoff?: { totals?: unknown; fields?: unknown }
}

export interface TakeoffReaderDeps {
  /** The quantity port, whatever is lent now (`agentQuantitySource`). */
  quantities(): Required<Pick<AgentQuantitySource, 'conditions' | 'condition' | 'markupParts'>> &
    Pick<AgentQuantitySource, 'takeoffTotals' | 'rowFormulas'> &
    TakeoffFieldChainPort
  readProject(id: string): Promise<TakeoffProjectRead | null>
  /** Whether PDF `id` has a copy in the library; a member without one reads as read-only. */
  hasLibraryCopy(id: string): Promise<boolean>
  bids?(projectId: string): Promise<TakeoffBidRef[]>
  rowBids?(request: TakeoffRowBidsRequest): Promise<TakeoffRead<TakeoffRowBids>>
  /** The names of a bid's columns for its lines `lineIds`. */
  bidColumns?(bidId: string, lineIds: readonly string[]): Promise<TakeoffBidColumns | null>
  /** The hand rows the project's bids own themselves (`manual` passes), by condition. */
  bidHandRows?(projectId: string): Promise<readonly TakeoffBidHandRow[]>
  /** Calls `listener` when anything a read depends on may have changed. */
  subscribe(listener: () => void): () => void
  /**
   * The sets a condition's passes split by (WB41): Lines by and what its fields read, which only
   * the book knows. Absent or null: its Lines by.
   */
  splitSets?(
    condition: AgentTakeoffConditionInfo,
    zoneSets: AgentTakeoffConditions['zoneSets'],
  ): Promise<readonly string[] | null>
  /** The Summary's aggregates and the project's templates. */
  workbook?: TakeoffWorkbookDeps
}

/**
 * A hand row saved on a bid's line before rows moved to the project (nothing is migrated): it stays
 * the bid's and takes its edits there, and it shows in the workbook, read only, in its condition's
 * tab, or in a tab of its own when its line reads no condition.
 */
export interface TakeoffBidHandRow {
  bidId: string
  bidName: string
  revision: string
  /** The bid's row, joined to the grid as a project row's is. */
  row: TakeoffRowBid
  label: string
  condition: { scopeId: string; conditionId: string } | null
}

/** A family of the project, as Move out of Unsorted lists it. */
export interface TakeoffFamilyChoice {
  id: string
  /** Its label ("Walls > CIP walls", WB75). */
  name: string
}

/** A family as the Inspector reads it (WB67). */
export interface TakeoffFamilyFacts {
  id: string
  /** Its label. */
  name: string
  /** Its place in a book's template; absent: project only (WB23). */
  link?: { bookId: string; templateId: string }
  /** A template's tab (WB20): it groups families, and the book edits it. */
  tab?: true
  /** It gives its conditions something, so it can go to the book. */
  setUp: boolean
  conditions: number
  /**
   * TK28: the sets the work items reaching it split their lines by (`splitLinesBy`) that one of its
   * conditions does not use (`setsNotUsed`), by name; absent: none.
   */
  linesByNotUsed?: readonly string[]
  /** WB80: its conditions whose names read a size they lack. */
  nameSizes: readonly {
    scopeId: string
    conditionId: string
    name: string
    text: string
  }[]
}

/** A condition as the Inspector reads it (WB67). */
export interface TakeoffConditionFacts {
  id: string
  name: string
  kind: string
  objects: number
  family: { id: string; name: string } | null
  seeded: boolean
  inputs: readonly {
    id: string
    name: string
    kind: string
    value?: unknown
    from: string
    /** WB69: its value is over the family's: the dot, and Reset to family. */
    overFamily?: true
  }[]
  /** WB77: the sizes it leaves blank. */
  blankSizes: readonly string[]
  /** WB80: what its name reads for them. */
  nameSizes: { text: string; sizes: readonly { name: string; mm: number }[] } | null
}

/** The reader with what the contract leaves out. */
export interface TakeoffWorkbookReader extends TakeoffReader {
  /** The names of a bid's columns (`TakeoffRowBid` keys them by id). */
  bidColumns(bidId: string, lineIds: readonly string[]): Promise<TakeoffBidColumns | null>
  /** A book changed from here: the rows are read again. */
  booksMoved(projectId: string): void
  /** F27: every level of field `fieldId` on `row`; null: a hand row, or a port with no chain. */
  fieldChain(row: TakeoffRow, fieldId: string): Promise<TakeoffFieldChain | null>
  /** The column names of an element, or why not. */
  elementSetup(projectId: string, elementId: string): Promise<TakeoffRead<TakeoffElementSetup>>
  /** The families a condition can move into (WB22). */
  familyChoices(projectId: string): Promise<TakeoffRead<readonly TakeoffFamilyChoice[]>>
  /** A condition for the Inspector. */
  conditionFacts(
    projectId: string,
    scopeId: string,
    conditionId: string,
  ): Promise<TakeoffRead<TakeoffConditionFacts>>
  /** A family for the Inspector. */
  familyFacts(projectId: string, familyId: string): Promise<TakeoffRead<TakeoffFamilyFacts>>
  /** The Summary's reads; absent: nothing lent. */
  workbook?: TakeoffWorkbookSummary
  /** Stops listening. */
  dispose?(): void
}

/** Whether `reader` is the workbook's own (the stub is not). */
export const isWorkbookReader = (reader: TakeoffReader): reader is TakeoffWorkbookReader =>
  'elementSetup' in reader

/** WB80: the conditions of family `familyId` whose names read a size, each once. */
function familyNameSizes(
  answers: ReadonlyMap<string, AgentTakeoffConditions>,
  familyId: string,
): TakeoffFamilyFacts['nameSizes'] {
  const found = new Map<string, TakeoffFamilyFacts['nameSizes'][number]>()
  for (const [scopeId, { conditions }] of answers)
    for (const { id, name, family, nameSizes } of conditions)
      if (family?.id === familyId && nameSizes && !found.has(id))
        found.set(id, { scopeId, conditionId: id, name, text: nameSizes.text })
  return [...found.values()]
}

/** Whether `folder` is a template's tab (WB20), which holds families and is offered as none. */
const isTabFolder = (folder: AgentTakeoffFolderInfo, tree: TemplateTabs) =>
  !!folder.templateLink && tree.placeOf(folder.templateLink)?.family === false

/**
 * The family a person reads `condition` in, labelled (WB75): the family that gives it values (the
 * tab's owner with `top`), else the one it sits in. A template's tab is none: a condition right in
 * one has no family (WB22).
 */
function familyOfCondition(
  folders: readonly AgentTakeoffFolderInfo[],
  tree: TemplateTabs,
  condition: Pick<AgentTakeoffConditionInfo, 'family' | 'folderId' | 'topFamily'>,
  top: boolean,
): { id: string; name: string } | undefined {
  const id = (top ? condition.topFamily?.id : undefined) ?? condition.family?.id
  const folder = folders.find((entry) => entry.id === (id ?? condition.folderId))
  if (!folder || isTabFolder(folder, tree)) return undefined
  return { id: folder.id, name: familyLabel(folders, folder.id, tree.names) }
}

/**
 * The families of tab `elementId` as the tree draws them: under a template's tab folder, or a family
 * that is a tab of its own with what is under it. What the tree leaves out is gone, and what sat
 * under it reads a level up.
 */
function familiesOnTab(
  answers: ReadonlyMap<string, Pick<AgentTakeoffConditions, 'conditions' | 'folders'>>,
  tree: TemplateTabs,
  elementId: string,
): NonNullable<TakeoffElementSetup['families']> {
  const found = new Map<string, NonNullable<TakeoffElementSetup['families']>[number]>()
  for (const { conditions, folders = [] } of answers.values()) {
    const holds = (id: string) => conditions.some((entry) => entry.folderId === id)
    const { hidden, merged } = familyTree(folders, holds, tree.names)
    const visit = (folder: AgentTakeoffFolderInfo, depth: number) => {
      if (hidden.has(folder.id)) return
      const shown = !merged.has(folder.id) && !isTabFolder(folder, tree)
      if (shown && !found.has(folder.id))
        found.set(folder.id, {
          id: folder.id,
          name: shownFamilyName(folder, tree.names),
          depth,
        })
      for (const child of folders)
        if (child.parentId === folder.id) visit(child, shown ? depth + 1 : depth)
    }
    for (const folder of folders)
      if (folder.id === elementId || folder.templateLink?.templateId === elementId) visit(folder, 0)
  }
  return [...found.values()]
}

/** Elements whose rows are kept. */
const ROWS_KEPT = 24

/** The tab of bid hand rows whose line reads no condition. */
const BID_ROWS_ELEMENT = 'bid-rows'
const BID_ROWS_LABEL = 'Bid hand rows'

const UNSORTED_LABEL = 'Unsorted'

const NO_ROWS_RECORD: Required<Pick<ProjectTakeoffRows, 'handRows' | 'corrections'>> = {
  handRows: [],
  corrections: [],
}

/** A project's conditions, read once per request. */
interface ProjectContext {
  project: TakeoffProjectRead
  scopes: TakeoffScope[]
  answers: Map<string, AgentTakeoffConditions>
  /** Scopes that gave no answer, with why. */
  unread: { scope: TakeoffScope; why: string }[]
  elements: Map<string, ContextElement>
  record: Required<Pick<ProjectTakeoffRows, 'handRows' | 'corrections'>>
  recordRevision: string
  bidHand: readonly TakeoffBidHandRow[]
  /** The project's templates, read live. */
  templates: readonly TakeoffBookTemplate[]
  tree: TemplateTabs
}

interface ContextElement {
  id: string
  label: string
  template?: TakeoffElement['template']
  conditions: ScopedCondition[]
}

/** A short print of `conditions` as read, to tell two reads apart. */
function conditionsPrint(conditions: readonly ScopedCondition[]): string {
  const text = JSON.stringify(conditions.map(({ scope, condition }) => [scope.id, condition]))
  let hash = 0
  for (let at = 0; at < text.length; at++) hash = (hash * 31 + text.charCodeAt(at)) | 0
  return `${text.length}.${(hash >>> 0).toString(36)}`
}

const withBook = (bookId: string | undefined) => (bookId === undefined ? {} : { bookId })

const refused = <T extends object>(value: T | { refusal: string }): value is { refusal: string } =>
  'refusal' in value

const coverageOf = (partial: readonly AgentPartialCoverage[], unread: readonly string[]) => {
  const sheets = partial.reduce((sum, entry) => sum + entry.sheets, 0)
  const covered = partial.reduce((sum, entry) => sum + entry.covered, 0)
  const messages = [...partial.map((entry) => entry.message), ...unread]
  const coverage: TakeoffCoverage = {
    complete: !messages.length,
    sheets,
    covered,
    ...(messages.length ? { message: messages.join(' ') } : {}),
  }
  return coverage
}

const memberName = (project: TakeoffProjectRead, id: string) =>
  project.members.find((member) => member.documentId === id)?.fileName ?? 'A PDF'

/**
 * The scopes of `project`: its own sheets, if any, then each member PDF. A `source` or `issue`
 * member is left out, as from every visible list (`isHiddenMember`): its sheets are the project's
 * now. A bid's auto-binding keeps the same rule (`autoBindSetOf`,
 * `src/estimator/link/auto-bind.ts`).
 */
export function takeoffScopesOf(project: TakeoffProjectRead): TakeoffScope[] {
  const scopes: TakeoffScope[] = project.sheets?.length
    ? [{ id: project.documentId, kind: 'project' }]
    : []
  for (const member of project.members)
    if ((member.kind ?? 'pdf') === 'pdf' && member.role !== 'source' && member.role !== 'issue')
      scopes.push({ id: member.documentId, kind: 'document' })
  return scopes
}

/** A bid's own hand row as a read-only row: its values are the bid's, by variable. */
function bidHandRowOf(
  projectId: string,
  held: TakeoffBidHandRow,
  condition: Parameters<typeof handRow>[2] | null,
  scope: TakeoffScope,
): TakeoffRow {
  const base = handRow(
    projectId,
    {
      id: held.row.passId,
      scope,
      conditionId: condition?.id ?? '',
      order: 0,
      note: `${held.label} · ${held.bidName}`,
      createdAt: '',
    },
    condition ?? { id: '', name: BID_ROWS_LABEL, kind: 'count', folders: [], markupIds: [] },
    [],
  )
  return {
    ...base,
    id: held.row.rowId,
    readOnly: {
      code: 'bid-owned',
      message: `This row belongs to the bid “${held.bidName}”: change it in its estimate.`,
    },
  }
}

/** A condition's class record as a work item row reads it (`WorkItemClassRecord`). */
function classRecordRead(record: AgentClassRecord): WorkItemClassRecord {
  return {
    bookId: record.bookId,
    ...(record.assemblyCode ? { assemblyCode: record.assemblyCode } : {}),
    ...(record.itemCode ? { itemCode: record.itemCode } : {}),
    ...(record.recordId ? { recordId: record.recordId } : {}),
  }
}

/** The reader over `deps`. */
export function createTakeoffReader(deps: TakeoffReaderDeps): TakeoffWorkbookReader {
  const kept = new Map<
    string,
    {
      revision: TakeoffRevision
      rows: readonly TakeoffRow[]
      coverage: TakeoffCoverage
    }
  >()
  const summaries = new Map<string, { key: string; summary: TakeoffSummary }>()
  const listeners = new Map<string, Set<() => void>>()
  /** Book changes made from here, by project: a row's work items read the book. */
  const bookMoves = new Map<string, number>()
  let stop: (() => void) | null = null
  /** The context being read, by project: everyone asking at once shares one read. */
  const reading = new Map<string, Promise<ProjectContext | { refusal: string }>>()
  const notify = () => {
    reading.clear()
    for (const set of [...listeners.values()]) for (const heard of [...set]) heard()
  }

  const context = (projectId: string): Promise<ProjectContext | { refusal: string }> => {
    // Only with `subscribe` on is a change heard, and heard is what ends the sharing (`notify`).
    if (!stop) return readContext(projectId)
    const shared = reading.get(projectId)
    if (shared) return shared
    const read = readContext(projectId).finally(() => {
      if (reading.get(projectId) === read) reading.delete(projectId)
    })
    reading.set(projectId, read)
    return read
  }
  const readContext = async (projectId: string): Promise<ProjectContext | { refusal: string }> => {
    const project = await deps.readProject(projectId).catch(() => null)
    if (!project) return { refusal: 'That project cannot be read.' }
    const scopes = takeoffScopesOf(project)
    const templates = deps.workbook ? await deps.workbook.templates(projectId).catch(() => []) : []
    const tree = templateTabs(templates)
    const port = deps.quantities()
    const replies = await Promise.all(
      scopes.map((scope) =>
        port
          .conditions(null, { documentId: scope.id })
          .catch((error: unknown) => ({ refusal: String(error) })),
      ),
    )
    const answers = new Map<string, AgentTakeoffConditions>()
    const unread: ProjectContext['unread'] = []
    // Every group of a template, rows or not (WB26), a trade's together; the families after them.
    const elements = new Map<string, ContextElement>()
    for (const element of tree.elements) elements.set(element.id, { ...element, conditions: [] })
    scopes.forEach((scope, at) => {
      const reply = replies[at]
      if (refused(reply)) {
        unread.push({ scope, why: reply.refusal })
        return
      }
      answers.set(scope.id, reply)
      for (const family of familyElements(reply.folders ?? [], tree))
        if (!elements.has(family.id)) elements.set(family.id, { ...family, conditions: [] })
    })
    const rows = project.takeoffRows
    const bidHand = (await deps.bidHandRows?.(projectId).catch(() => [])) ?? []
    const unsorted: ScopedCondition[] = []
    for (const scope of scopes) {
      const reply = answers.get(scope.id)
      for (const condition of reply?.conditions ?? []) {
        const hostInfo = condition.hostConditionId
          ? reply?.conditions.find((entry) => entry.id === condition.hostConditionId)
          : undefined
        const { id, label } = elementOfCondition(condition, reply?.folders ?? [], tree, hostInfo)
        if (id === TAKEOFF_UNSORTED_ELEMENT) {
          // Every PDF seeds a Default per kind: unused, it is nobody's work and opens no tab.
          const held = (entry: { scope: { id: string }; conditionId: string }) =>
            entry.scope.id === scope.id && entry.conditionId === condition.id
          const used =
            condition.markupIds.length ||
            rows?.handRows?.some(held) ||
            bidHand.some((entry) => entry.condition?.conditionId === condition.id)
          if (!condition.seeded || used) unsorted.push({ scope, condition })
          continue
        }
        const element = elements.get(id) ?? { id, label, conditions: [] }
        element.conditions.push({ scope, condition })
        elements.set(id, element)
      }
    }
    if (unsorted.length)
      elements.set(TAKEOFF_UNSORTED_ELEMENT, {
        id: TAKEOFF_UNSORTED_ELEMENT,
        label: UNSORTED_LABEL,
        conditions: unsorted,
      })
    if (bidHand.some((entry) => !entry.condition))
      elements.set(BID_ROWS_ELEMENT, {
        id: BID_ROWS_ELEMENT,
        label: BID_ROWS_LABEL,
        conditions: [],
      })
    const bidRevisions = [...new Set(bidHand.map((entry) => `${entry.bidId}@${entry.revision}`))]
    const ctx: ProjectContext = {
      project,
      scopes,
      answers,
      unread,
      elements,
      record: {
        handRows: rows?.handRows ?? NO_ROWS_RECORD.handRows,
        corrections: rows?.corrections ?? NO_ROWS_RECORD.corrections,
      },
      recordRevision: [rows?.revision ?? 0, ...bidRevisions.sort()].join(','),
      bidHand,
      templates,
      tree,
    }
    return ctx
  }

  /** What the Summary reads of `ctx`. */
  const workbookScopes = (ctx: ProjectContext): WorkbookScopes => {
    const entries = ctx.scopes.flatMap((scope) => {
      const answer = ctx.answers.get(scope.id)
      if (!answer) return []
      const conditions = answer.conditions.map((condition) => ({ scope, condition }))
      return [
        {
          scope,
          name: memberName(ctx.project, scope.id),
          revision: answer.revisionId,
          sets: answer.zoneSets,
          conditions,
          folders: answer.folders ?? [],
          fields: answer.fields ?? [],
        },
      ]
    })
    const handRows = entries.flatMap(({ scope, conditions }) =>
      conditions.flatMap((entry) =>
        handRowsOf(ctx, entry).map((hand) => ({
          fields: hand.fields,
          row: handRow(
            ctx.project.documentId,
            hand,
            entry.condition,
            ctx.answers.get(scope.id)?.zoneSets ?? [],
          ),
          measures: Object.entries(hand.measures ?? {}).map(([name, measure]) => ({
            name,
            quantity: measure.quantity,
            value: measure.value,
          })),
        })),
      ),
    )
    return {
      scopes: entries,
      handRows,
      corrections: ctx.record.corrections.length,
      totalsInput: {
        takeoff: ctx.project.takeoff,
        corrections: ctx.record.corrections,
        unread: unreadText(ctx),
        readTotals: (request) =>
          deps.quantities().takeoffTotals?.(null, request) ??
          Promise.resolve({ refusal: 'Totals cannot be read here.' }),
        readParts: (request) => deps.quantities().markupParts(null, request),
        rowSplit: (scopeId, condition) => {
          const scope = ctx.scopes.find((entry) => entry.id === scopeId)
          return scope
            ? splitOf(ctx, { scope, condition })
            : Promise.resolve({ ids: [], byFields: false })
        },
      },
    }
  }

  const workbook = deps.workbook
    ? createWorkbookSummary(deps.workbook, async (projectId) => {
        const ctx = await context(projectId)
        return 'refusal' in ctx ? ctx : workbookScopes(ctx)
      })
    : null

  const unreadText = (ctx: ProjectContext) =>
    ctx.unread.map(
      ({ scope }) =>
        `${memberName(ctx.project, scope.id)} could not be read, so its rows are left out.`,
    )

  const handRowsOf = (ctx: ProjectContext, { scope, condition }: ScopedCondition) =>
    ctx.record.handRows.filter(
      (row) => row.scope.id === scope.id && row.conditionId === condition.id,
    )

  const isBidHandOf = (entry: TakeoffBidHandRow, { scope, condition }: ScopedCondition) =>
    entry.condition?.scopeId === scope.id && entry.condition.conditionId === condition.id

  /** The bid hand rows of `element`. */
  const bidHandOf = (ctx: ProjectContext, element: ContextElement) =>
    element.id === BID_ROWS_ELEMENT
      ? ctx.bidHand.filter((entry) => !entry.condition)
      : ctx.bidHand.filter((entry) => element.conditions.some((one) => isBidHandOf(entry, one)))

  const elementRevision = (ctx: ProjectContext, element: ContextElement): TakeoffRevision => {
    const scopes = [...new Set(element.conditions.map(({ scope }) => scope.id))].sort()
    const parts = scopes.map((id) => `${id}=${ctx.answers.get(id)?.revisionId ?? ''}`)
    // The conditions as read: an edit or a move shows here before autosave moves a scope's revision.
    const held = conditionsPrint(element.conditions)
    return `${parts.join(';')}|${held}|${ctx.recordRevision}|${bookMoves.get(ctx.project.documentId) ?? 0}`
  }

  const totalsOf = async (ctx: ProjectContext, element: ContextElement) => {
    const totals = new Map<string, TakeoffMeasureTotal>()
    const port = deps.quantities()
    const replies = await Promise.all(
      element.conditions
        .filter(({ condition }) => condition.markupIds.length)
        .map(({ scope, condition }) =>
          port.condition(null, { documentId: scope.id, conditionId: condition.id }),
        ),
    )
    const workItems = new Map<string, TakeoffMeasureTotal>()
    for (const reply of replies) {
      if (refused(reply)) continue
      if (reply.measures) addMeasureTotals(totals, reply.measures)
      if (reply.workItems) addMeasureTotals(workItems, reply.workItems)
    }
    const hand: TakeoffMeasureTotal[] = element.conditions.flatMap((entry) =>
      handRowsOf(ctx, entry).flatMap((row) =>
        Object.entries(row.measures ?? {}).map(([name, measure]) => ({
          name,
          quantity: measure.quantity,
          value: measure.value,
        })),
      ),
    )
    addMeasureTotals(totals, hand)
    return { totals: [...totals.values()], workItems: [...workItems.values()] }
  }

  const summary = async (projectId: string): Promise<TakeoffRead<TakeoffSummary>> => {
    const ctx = await context(projectId)
    if ('refusal' in ctx) return ctx
    const bids = (await deps.bids?.(projectId).catch(() => [])) ?? []
    const revision = [
      ...ctx.scopes.map((scope) => `${scope.id}=${ctx.answers.get(scope.id)?.revisionId ?? ''}`),
      `rows=${ctx.recordRevision}`,
    ].join(';')
    const key = JSON.stringify([revision, bids, ctx.templates])
    const held = summaries.get(projectId)
    if (held?.key === key) return held.summary
    const elements = await Promise.all(
      [...ctx.elements.values()].map(async (element): Promise<TakeoffElement> => {
        let rowCount = 0
        const standing: TakeoffConditionStanding[] = []
        for (const entry of element.conditions) {
          const rows =
            entry.condition.markupIds.length -
            (entry.condition.seamExtra ?? 0) +
            handRowsOf(ctx, entry).length
          rowCount += rows
          if (rows)
            standing.push({
              scopeId: entry.scope.id,
              conditionId: entry.condition.id,
              rows,
              priced: pricedOf(ctx, entry),
              blank: !!entry.condition.blankSizes?.length,
              ...withBook(bookOfCondition(ctx, entry)),
            })
        }
        rowCount += bidHandOf(ctx, element).length
        const read = await totalsOf(ctx, element)
        const { totals } = read
        const workItems = await withShownRows(ctx, element, read.workItems)
        return {
          id: element.id,
          label: element.label,
          ...(element.template ? { template: element.template } : {}),
          selector: {
            conditions: element.conditions.map(({ scope, condition }) => ({
              scopeId: scope.id,
              conditionId: condition.id,
            })),
          },
          revision: elementRevision(ctx, element),
          rowCount,
          standing,
          totals,
          ...(workItems.length ? { workItems } : {}),
        }
      }),
    )
    const partial = [...ctx.answers.values()].flatMap((answer) => answer.partial ?? [])
    const answer: TakeoffSummary = {
      projectId,
      revision,
      scopes: ctx.scopes,
      elements,
      tables: ctx.templates.flatMap(({ template }) =>
        template.tables.map(({ id, label }) => ({ id, label })),
      ),
      bids,
      coverage: coverageOf(partial, unreadText(ctx)),
    }
    summaries.set(projectId, { key, summary: answer })
    return answer
  }

  /**
   * The parts of `entries` (one scope), split by `sets`, or a refusal. `byFields`: `sets` are field
   * ids (F21), split as `fieldSplit` does.
   */
  const partsOf = async (
    scope: TakeoffScope,
    entries: readonly ScopedCondition[],
    sets: readonly string[],
    byFields: boolean,
  ) => {
    const request: AgentMarkupPartsRequest = {
      documentId: scope.id,
      markupIds: entries.flatMap(({ condition }) => condition.markupIds),
      ...(sets.length ? (byFields ? { fieldIds: sets } : { zoneSetIds: sets }) : {}),
    }
    return deps.quantities().markupParts(null, request)
  }

  /** The condition `entry` reads as: its own, or the host `hostId` it belongs to (WB51, WE36). */
  const readingCondition = (
    ctx: ProjectContext,
    { scope, condition }: ScopedCondition,
    hostId = condition.hostConditionId,
  ): AgentTakeoffConditionInfo | undefined =>
    hostId ? ctx.answers.get(scope.id)?.conditions.find((entry) => entry.id === hostId) : condition

  /**
   * PO26: the book that prices `condition`: the book of the first work item with Priced by reaching
   * it, or, as it gets no line of its own (WB51), reaching the condition `hostId` it belongs to.
   * Undefined with none.
   */
  const bookOfCondition = (
    ctx: ProjectContext,
    entry: ScopedCondition,
    hostId = entry.condition.hostConditionId,
  ): string | undefined => {
    const reading = readingCondition(ctx, entry, hostId)
    if (!reading) return undefined
    const fields = workItemsReaching(
      scopeFields(ctx.answers.get(entry.scope.id)),
      familiesOf(ctx, entry.scope.id, reading),
    )
    return fields.find((field) => field.workItem?.pricedBy)?.workItem?.pricedBy?.bookId
  }

  /**
   * WE23: whether a work item with Priced by reaches `entry`'s condition, or the host `hostId` it
   * belongs to (`conditionPriced`).
   */
  const pricedOf = (
    ctx: ProjectContext,
    entry: ScopedCondition,
    hostId = entry.condition.hostConditionId,
  ): boolean => {
    const reading = readingCondition(ctx, entry, hostId)
    const answer = ctx.answers.get(entry.scope.id)
    return !!reading && conditionPriced(scopeFields(answer), answer?.folders ?? [], reading)
  }

  /** The families `condition` of `scope` reads in, for Used by (U1). */
  const familiesOf = (ctx: ProjectContext, scopeId: string, condition: AgentTakeoffConditionInfo) =>
    conditionFamilyIds(condition, ctx.answers.get(scopeId)?.folders ?? [])

  /** What tab `element` hides (F20): its book group's fields; its families' are read per scope. */
  const hiddenOf = (ctx: ProjectContext, element: ContextElement): TakeoffTabHidden => {
    const place = groupOfElement(ctx.templates, element)
    return place ? { templateIds: groupHiddenFields(place.group) } : {}
  }

  /** The field part of `element`'s setup; undefined where no scope of it gives a field list. */
  const fieldsSetupOf = (ctx: ProjectContext, element: ContextElement) => {
    const scopes = new Map(
      [...new Set(element.conditions.map(({ scope }) => scope.id))].flatMap((scopeId) => {
        const answer = ctx.answers.get(scopeId)
        // WE7: a work item's Priced by by its book's names, so no consumer shows a table's id.
        const fields = fieldsWithPricedByNames(scopeFields(answer), ctx.templates)
        return fields.length ? [[scopeId, { fields, folders: answer?.folders ?? [] }] as const] : []
      }),
    )
    return scopes.size ? { scopes, hidden: hiddenOf(ctx, element) } : undefined
  }

  /** The required fields that reach `condition`'s family (WB77 with F20), by id. */
  const requiredOf = (ctx: ProjectContext, { scope, condition }: ScopedCondition) => {
    const families = familiesOf(ctx, scope.id, condition)
    return new Set(
      scopeFields(ctx.answers.get(scope.id)).flatMap((field) =>
        field.required && reaches(field.usedBy, families) ? [field.id] : [],
      ),
    )
  }

  /**
   * What `entry`'s rows split by. With fields (F21): every choice field whose switch is on and that
   * reaches its family. Else the sets its passes split by, else its Lines by.
   */
  const splitOf = async (
    ctx: ProjectContext,
    entry: ScopedCondition,
  ): Promise<{ ids: readonly string[]; byFields: boolean }> => {
    // A bid's passes split by the same fields (`rowSplitFieldIds` of
    // `src/estimator/link/condition-plan.ts`), so a pass's `takeoffRowId` joins its row.
    const fields = scopeFields(ctx.answers.get(entry.scope.id))
    if (fields.length)
      return {
        ids: splitFieldIds(fields, familiesOf(ctx, entry.scope.id, entry.condition)),
        byFields: true,
      }
    return { ids: await splitSetsOf(ctx, entry), byFields: false }
  }

  /** The sets `entry`'s rows split by: as its passes do, else its Lines by. */
  const splitSetsOf = async (ctx: ProjectContext, { scope, condition }: ScopedCondition) => {
    const sets = ctx.answers.get(scope.id)?.zoneSets ?? []
    const known = await deps.splitSets?.(condition, sets).catch(() => null)
    return known ?? []
  }

  /**
   * WE3, WE10: the formula fields of `element`'s corrected rows and project hand rows, worked out by
   * the port from the rows as the workbook shows them (`rowFormulas`, `row-formula-asks.ts`): what
   * the corrections move each formula of a part by, and each hand row's formulas by its id. A part or
   * hand row the port does not answer for is left out, and reads as before.
   */
  const workedFormulas = async (
    ctx: ProjectContext,
    element: ContextElement,
    parts: ReadonlyMap<string, ReadonlyMap<string, readonly AgentMarkupPart[]>>,
  ) => {
    const moves = new Map<AgentMarkupPart, Map<string, number>>()
    const hands = new Map<string, readonly { name: string; value: number | null }[]>()
    const ask = deps.quantities().rowFormulas
    if (!ask) return { moves, hands }
    const batches = new Map<
      string,
      {
        asks: AgentRowFormulasAsk[]
        parts: [AgentMarkupPart, CorrectedPartAsks, number][]
        hands: [string, number][]
      }
    >()
    const batchOf = (scopeId: string) => {
      let batch = batches.get(scopeId)
      if (!batch) batches.set(scopeId, (batch = { asks: [], parts: [], hands: [] }))
      return batch
    }
    for (const entry of element.conditions) {
      const { scope, condition } = entry
      for (const part of parts.get(scope.id)?.get(condition.id) ?? []) {
        if (!condition.formulas?.length && !part.hostedWorkItems?.length) continue
        const planned = correctedPartAsks(part, rowCorrections(scope, part, ctx.record.corrections))
        if (!planned) continue
        const batch = batchOf(scope.id)
        batch.parts.push([part, planned, batch.asks.length])
        batch.asks.push(...planned.own, ...(planned.hosted ?? []))
      }
      if (!condition.formulas?.length) continue
      for (const hand of handRowsOf(ctx, entry)) {
        const batch = batchOf(scope.id)
        batch.hands.push([hand.id, batch.asks.length])
        batch.asks.push(handRowAsk(hand))
      }
    }
    await Promise.all(
      [...batches].map(async ([scopeId, batch]) => {
        const reply = await ask(null, { documentId: scopeId, rows: batch.asks }).catch(
          (error: unknown) => ({ refusal: String(error) }),
        )
        if (refused(reply) || reply.rows.length !== batch.asks.length) return
        const answer = (at: number) => reply.rows[at]?.formulas ?? []
        for (const [part, planned, at] of batch.parts)
          moves.set(
            part,
            formulaMovesOf([
              [answer(at), answer(at + 1)],
              ...(planned.hosted ? [[answer(at + 2), answer(at + 3)] as const] : []),
            ]),
          )
        for (const [id, at] of batch.hands) hands.set(id, answer(at))
      }),
    )
    return { moves, hands }
  }

  const readRows = async (ctx: ProjectContext, element: ContextElement, signal?: AbortSignal) => {
    const batches = new Map<
      string,
      {
        scope: TakeoffScope
        entries: ScopedCondition[]
        sets: readonly string[]
        byFields: boolean
      }
    >()
    for (const entry of element.conditions) {
      if (!entry.condition.markupIds.length) continue
      const { ids: sets, byFields } = await splitOf(ctx, entry)
      const key = `${entry.scope.id}\u0000${byFields}\u0000${JSON.stringify(sets)}`
      const batch = batches.get(key) ?? { scope: entry.scope, entries: [], sets, byFields }
      batch.entries.push(entry)
      batches.set(key, batch)
    }
    const parts = new Map<string, Map<string, AgentMarkupPart[]>>()
    const partial: AgentPartialCoverage[] = []
    const unread: string[] = []
    for (const { scope, entries, sets, byFields } of batches.values()) {
      if (signal?.aborted) break
      const reply = await partsOf(scope, entries, sets, byFields)
      if (refused(reply)) {
        unread.push(`${memberName(ctx.project, scope.id)}: ${reply.refusal}`)
        continue
      }
      if (reply.partial) partial.push(reply.partial)
      const byCondition = parts.get(scope.id) ?? new Map<string, AgentMarkupPart[]>()
      for (const part of reply.parts) {
        const list = byCondition.get(part.conditionId)
        if (list) list.push(part)
        else byCondition.set(part.conditionId, [part])
      }
      parts.set(scope.id, byCondition)
    }
    const copies = new Map<string, boolean>()
    const scopes = new Set(element.conditions.map(({ scope }) => scope))
    await Promise.all(
      [...scopes]
        .filter((scope) => scope.kind === 'document')
        .map(async (scope) => {
          copies.set(scope.id, await deps.hasLibraryCopy(scope.id).catch(() => true))
        }),
    )
    const rows: TakeoffRow[] = []
    const { projectId, corrections } = {
      projectId: ctx.project.documentId,
      corrections: ctx.record.corrections,
    }
    const worked = await workedFormulas(ctx, element, parts)
    // F20: the tab's field columns, which a hand row holds every one of, as it does sets.
    const fieldsSetup = fieldsSetupOf(ctx, element)
    const tabFields = fieldsSetup
      ? elementFields(
          [...fieldsSetup.scopes].map(([scopeId, entry]) => ({
            ...entry,
            conditions: element.conditions
              .filter(({ scope }) => scope.id === scopeId)
              .map(({ condition }) => condition),
          })),
          fieldsSetup.hidden,
        )
      : undefined
    for (const entry of element.conditions) {
      const { scope, condition } = entry
      const readOnly: Pick<TakeoffRow, 'readOnly'> =
        copies.get(scope.id) === false
          ? {
              readOnly: {
                code: 'no-library-copy',
                message: `${memberName(ctx.project, scope.id)} has no copy in the library, so its rows cannot be changed.`,
              },
            }
          : {}
      const sets = ctx.answers.get(scope.id)?.zoneSets ?? []
      const family = familyOfCondition(
        ctx.answers.get(scope.id)?.folders ?? [],
        ctx.tree,
        condition,
        true,
      )
      const labelled = family ? { family } : {}
      const own = parts.get(scope.id)?.get(condition.id) ?? []
      const handRows = [...handRowsOf(ctx, entry)].sort((a, b) => a.order - b.order)
      const required = requiredOf(ctx, entry)
      const fieldsReadOnly = readOnlyFieldIds(scopeFields(ctx.answers.get(scope.id)))
      const made = [
        ...own.map((part) =>
          measuredRow(
            projectId,
            scope,
            part,
            condition,
            corrections,
            ctx.answers.get(scope.id)?.conditions,
            required,
            fieldsReadOnly,
            // An object may choose its own host (`AgentMarkupPart.hostConditionId`).
            pricedOf(ctx, entry, part.hostConditionId ?? condition.hostConditionId),
            worked.moves.get(part),
          ),
        ),
        ...handRows.map((hand) =>
          handRow(
            projectId,
            hand,
            condition,
            sets,
            tabFields,
            pricedOf(ctx, entry),
            worked.hands.get(hand.id),
          ),
        ),
      ]
      for (const row of made) {
        rows.push({
          ...row,
          ...readOnly,
          ...labelled,
          // An object may choose its own host (`AgentMarkupPart.hostConditionId`).
          ...withBook(bookOfCondition(ctx, entry, row.hostCondition?.id)),
        })
      }
      for (const held of ctx.bidHand)
        if (isBidHandOf(held, entry))
          rows.push({
            ...bidHandRowOf(projectId, held, condition, scope),
            ...labelled,
            ...withBook(bookOfCondition(ctx, entry)),
          })
    }
    if (element.id === BID_ROWS_ELEMENT)
      for (const held of bidHandOf(ctx, element))
        rows.push(bidHandRowOf(projectId, held, null, { id: projectId, kind: 'project' }))
    return {
      rows: rowsUnderHosts(rows),
      coverage: coverageOf(partial, [...unreadText(ctx), ...unread]),
    }
  }

  /** `element`'s rows at its revision, kept (`ROWS_KEPT`); null: the read was cancelled. */
  const heldRows = async (ctx: ProjectContext, element: ContextElement, signal?: AbortSignal) => {
    const revision = elementRevision(ctx, element)
    const key = `${ctx.project.documentId}\u0000${element.id}`
    let held = kept.get(key)
    if (held?.revision !== revision) {
      const read = await readRows(ctx, element, signal)
      if (signal?.aborted) return null
      held = { revision, ...read }
      // Most recent last: the oldest element goes first.
      kept.delete(key)
      kept.set(key, held)
      if (kept.size > ROWS_KEPT) kept.delete(kept.keys().next().value as string)
    }
    return held
  }

  /**
   * WE10: `workItems` (the port's sums of the drawn rows) with what `element`'s rows add as the
   * workbook shows them: a corrected row's work item over its drawn figure, a hand row's whole, so the
   * Summary's total is the column's and the estimate line's. Rows are read only where a correction or
   * a hand row can move one.
   */
  const withShownRows = async (
    ctx: ProjectContext,
    element: ContextElement,
    workItems: TakeoffMeasureTotal[],
  ): Promise<TakeoffMeasureTotal[]> => {
    const scopes = new Set(element.conditions.map(({ scope }) => scope.id))
    const items = [...scopes].flatMap((id) =>
      scopeFields(ctx.answers.get(id)).filter((field) => field.workItem),
    )
    if (!items.length) return workItems
    const hands =
      bidHandOf(ctx, element).length > 0 ||
      element.conditions.some((entry) => handRowsOf(ctx, entry).length > 0)
    if (!hands && !ctx.record.corrections.length) return workItems
    const held = await heldRows(ctx, element)
    if (!held) return workItems
    const out = workItems.map((entry) => ({ ...entry }))
    for (const row of held.rows) {
      if (row.hostGone) continue
      for (const [name, measure] of Object.entries(row.measures)) {
        const item = items.find((field) => sameMeasureName(field.name, name))
        if (!item || typeof measure.value !== 'number') continue
        const by =
          row.source.kind === 'hand'
            ? measure.value
            : measure.origin === 'corrected' && typeof measure.measured === 'number'
              ? measure.value - measure.measured
              : 0
        if (!by) continue
        const total = out.find((entry) => sameMeasureName(entry.name, item.name))
        if (total) total.value = (total.value ?? 0) + by
        else out.push({ name: item.name, quantity: item.quantity ?? 'number', value: by })
      }
    }
    return out
  }

  const reader: TakeoffWorkbookReader = {
    summary,
    ...(workbook ? { workbook } : {}),
    async elementRows(
      request: TakeoffElementRowsRequest,
    ): Promise<TakeoffRead<TakeoffElementRows>> {
      const { projectId, elementId, knownRevision, signal } = request
      const ctx = await context(projectId)
      if ('refusal' in ctx) return ctx
      const element = ctx.elements.get(elementId)
      if (!element) return { refusal: 'That tab is no longer in the takeoff.' }
      const revision = elementRevision(ctx, element)
      if (knownRevision === revision) return { status: 'unchanged', elementId, revision }
      const held = await heldRows(ctx, element, signal)
      if (!held) return { refusal: 'The read was canceled.' }
      return { status: 'rows', elementId, revision, rows: held.rows, coverage: held.coverage }
    },
    async rowBids(request) {
      const answer = deps.rowBids
        ? await deps.rowBids(request)
        : { bidId: request.bidId, revision: '', rows: [], unjoinedPasses: 0 }
      if ('refusal' in answer) return answer
      const wanted = new Set<string>(request.rowIds)
      const own = ((await deps.bidHandRows?.(request.projectId).catch(() => [])) ?? [])
        .filter((entry) => entry.bidId === request.bidId && wanted.has(entry.row.rowId))
        .map((entry) => entry.row)
      return own.length ? { ...answer, rows: [...answer.rows, ...own] } : answer
    },
    bidColumns: async (bidId, lineIds) => (await deps.bidColumns?.(bidId, lineIds)) ?? null,
    booksMoved(projectId) {
      bookMoves.set(projectId, (bookMoves.get(projectId) ?? 0) + 1)
      notify()
    },
    async fieldChain({ source }, fieldId) {
      if (source.kind !== 'measured') return null
      const reply = await deps
        .quantities()
        .fieldChain?.(null, {
          documentId: source.scope.id,
          markupId: source.markupId,
          fieldId,
          zones: source.zones,
        })
        .catch(() => null)
      return reply && !refused(reply) ? reply : null
    },
    subscribe(projectId, listener) {
      let list = listeners.get(projectId)
      if (!list) listeners.set(projectId, (list = new Set()))
      list.add(listener)
      stop ??= deps.subscribe(notify)
      return () => {
        list.delete(listener)
        if (!list.size) listeners.delete(projectId)
        if (!listeners.size) {
          stop?.()
          stop = null
        }
      }
    },
    async conditionFacts(projectId, scopeId, conditionId) {
      const ctx = await context(projectId)
      if ('refusal' in ctx) return ctx
      // The Sidebar knows its document, not the scope: a project condition is one in each.
      const answer = [ctx.answers.get(scopeId), ...ctx.answers.values()].find((entry) =>
        entry?.conditions.some(({ id }) => id === conditionId),
      )
      const condition = answer?.conditions.find((entry) => entry.id === conditionId)
      if (!condition) return { refusal: 'That condition is no longer in the takeoff.' }
      return {
        id: condition.id,
        name: condition.name,
        kind: condition.kind,
        objects: condition.markupIds.length,
        family: familyOfCondition(answer?.folders ?? [], ctx.tree, condition, false) ?? null,
        seeded: !!condition.seeded,
        inputs: (condition.inputFields ?? []).map((field) => {
          const own = condition.ownInputValues?.find((entry) => entry.id === field.id)
          return {
            id: field.id,
            name: field.name,
            kind: field.kind,
            ...(field.default === undefined ? {} : { value: field.default }),
            from:
              field.default === undefined
                ? field.required
                  ? 'Needed'
                  : 'Set per row'
                : condition.inputsFromFamily && !own
                  ? 'From family'
                  : 'This condition',
            ...(own?.overFamily ? { overFamily: true as const } : {}),
          }
        }),
        blankSizes: (condition.blankSizes ?? []).map(({ name }) => name),
        nameSizes: condition.nameSizes ?? null,
      }
    },

    async familyFacts(projectId, familyId) {
      const ctx = await context(projectId)
      if ('refusal' in ctx) return ctx
      for (const answer of ctx.answers.values()) {
        const folders = answer.folders ?? []
        const folder = folders.find((entry) => entry.id === familyId)
        if (!folder) continue
        const inside = answer.conditions.filter(
          (entry) => (entry.family?.id ?? entry.folderId) === familyId,
        )
        // TK28: what the work items reaching it split by that a condition leaves unused.
        const fields = scopeFields(answer)
        const linesByNotUsed = answer.zoneSets
          .filter((set) =>
            inside.some(
              (entry) =>
                entry.setsNotUsed?.includes(set.id) &&
                workItemsReaching(fields, conditionFamilyIds(entry, folders)).some((field) =>
                  field.workItem?.splitLinesBy?.includes(set.id),
                ),
            ),
          )
          .map((set) => set.name)
        return {
          id: folder.id,
          name: familyLabel(folders, folder.id, ctx.tree.names),
          ...(folder.templateLink ? { link: folder.templateLink } : {}),
          ...(isTabFolder(folder, ctx.tree) ? { tab: true as const } : {}),
          setUp: !!folder.family,
          conditions: inside.length,
          ...(linesByNotUsed.length ? { linesByNotUsed } : {}),
          nameSizes: familyNameSizes(ctx.answers, familyId),
        }
      }
      return { refusal: 'That family is no longer in the takeoff.' }
    },

    async familyChoices(projectId) {
      const ctx = await context(projectId)
      if ('refusal' in ctx) return ctx
      const choices = new Map<string, TakeoffFamilyChoice>()
      for (const answer of ctx.answers.values()) {
        const folders = answer.folders ?? []
        const holds = (id: string) => answer.conditions.some((entry) => entry.folderId === id)
        const tree = familyTree(folders, holds, ctx.tree.names)
        for (const folder of folders)
          if (
            !choices.has(folder.id) &&
            !tree.hidden.has(folder.id) &&
            !tree.merged.has(folder.id) &&
            !isTabFolder(folder, ctx.tree)
          )
            choices.set(folder.id, {
              id: folder.id,
              name: familyLabel(folders, folder.id, ctx.tree.names),
            })
      }
      return [...choices.values()].sort((a, b) => a.name.localeCompare(b.name))
    },

    async elementSetup(projectId, elementId) {
      const ctx = await context(projectId)
      if ('refusal' in ctx) return ctx
      const element = ctx.elements.get(elementId)
      if (!element) return { refusal: 'That tab is no longer in the takeoff.' }
      const sets = new Map(
        [...ctx.answers].map(([scopeId, answer]) => [scopeId, answer.zoneSets] as const),
      )
      const setup = elementSetup(element.conditions, sets, fieldsSetupOf(ctx, element))
      const families = familiesOnTab(ctx.answers, ctx.tree, elementId)
      return {
        ...setup,
        ...(families.length ? { families } : {}),
        conditions: setup.conditions.map((entry) => {
          const answer = ctx.answers.get(entry.scope.id)
          const condition = answer?.conditions.find(({ id }) => id === entry.id)
          const family =
            condition && familyOfCondition(answer?.folders ?? [], ctx.tree, condition, true)
          // What its work items' lines are classed by, its family's class record
          // (`WorkItemRowRead.classRecord`).
          const classRecord = condition?.classRecord && classRecordRead(condition.classRecord)
          return {
            ...entry,
            ...(family ? { family } : {}),
            ...(classRecord ? { classRecord } : {}),
          }
        }),
      }
    },
    dispose() {
      stop?.()
      stop = null
      listeners.clear()
    },
  }
  return reader
}
