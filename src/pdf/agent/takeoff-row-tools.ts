/**
 * The project's takeoff sheet tools (one agent path): `get_project_takeoff_sheet`,
 * `add_project_takeoff_rows` and `edit_project_takeoff_rows` read and write the project's rows,
 * with or without an estimate, as the workbook does, over the same reader and the same refusals.
 * Registered with the set tools, so they run with any document open or none, in the app and in a
 * runner.
 *
 * - **Reads** go through the quantity port, so an open PDF, a closed one and project sheets read
 *   alike: the elements, or one element's rows, with each value's origin.
 * - **Hand rows and corrections** write the project record, one step of the project's history per
 *   call (`undo { scope: "project" }`).
 * - **Sizes, fields, inputs and categories** of a measured row write its markup (`fields` by field
 *   id or name, the upgraded project's cells; `inputs` and `categories` an older project's). In the
 *   app that is the workbook's write port (a closed file opens in the background, another tab's is
 *   refused). In a runner the document it holds is written through its host, one step in that
 *   document's history; a row of another document is refused, naming it, so the call is made there.
 */
import { z } from 'zod'
import { agentOk, agentRefusal, dryRunField } from '../../agent/core/define'
import { capList } from '../../agent/core/paging'
import { agentQuantitySource } from '../../agent/core/quantities'
import type { AgentHostBase, AnyAgentTool } from '../../agent/core/types'
import { fullAppText } from '../../config/app-edition'
import { reviseProjectDocument } from '../../persistence/project-document'
import { createProjectTakeoffWrites } from '../../persistence/project-takeoff-writes'
import {
  type ProjectHandRow,
  reviseTakeoffRows,
  setHandCategory,
  setHandField,
  setHandInput,
  setHandMeasure,
} from '../../project-records/takeoff-rows'
import { estimateLinkSource } from '../../shell/estimate-link'
import { takeoffPorts } from '../../takeoff/contract/ports'
import type { TakeoffBookTemplate } from '../../takeoff/contract/template'
import { hostViewOf } from '../../takeoff/host-lines'
import type { TakeoffRow, TakeoffRowId } from '../../takeoff/contract/row'
import type {
  TakeoffCellWrite,
  TakeoffField,
  TakeoffWritePort,
} from '../../takeoff/contract/write-port'
import { createTakeoffReader, type TakeoffWorkbookReader } from '../../takeoff/reader'
import { rowLevel, type TakeoffElementSetup } from '../../takeoff/row-model'
import { bidStanding, openConditionCount, rowStatusWord } from '../../takeoff/contract/row-status'
import { routeOf } from '../../takeoff/write-router'
import { folderNamedBy } from '../model/condition-family'
import { createWorkbookMoves } from '../takeoff/workbook-family-moves'
import { cellMutation } from '../takeoff/workbook-writes'
import type { PdfAgentHost } from './host'
import { setIdField, setIdFor, type SetToolDeps, setTool } from './set-tools'
import { newId } from './ids'

const MAX_ROWS = 2000

/** The workbook's reader as this call reads: through the call's own quantity port. */
const readerFor = (deps: SetToolDeps, host: AgentHostBase | null): TakeoffWorkbookReader =>
  createTakeoffReader({
    quantities: () => agentQuantitySource(host),
    readProject: (id) => deps.editor.read(id),
    hasLibraryCopy: async (id) =>
      (await deps.library.listLibrary()).some((entry) => entry.id === id && !entry.trashed),
    bids: async (projectId) => (await (await estimateLinkSource())?.takeoffBids?.(projectId)) ?? [],
    rowBids: async (request) => {
      const link = await estimateLinkSource()
      return link?.takeoffRowBids
        ? link.takeoffRowBids(request)
        : { bidId: request.bidId, revision: '', rows: [], unjoinedPasses: 0 }
    },
    subscribe: () => () => {},
  })

/** The project's templates, where the workbook's ports are lent. */
async function templatesOf(projectId: string): Promise<readonly TakeoffBookTemplate[]> {
  const ports = await takeoffPorts()
  return 'templates' in ports
    ? (ports as unknown as { templates: { projectTemplates: typeof templatesOf } }).templates
        .projectTemplates(projectId)
        .catch(() => [])
    : []
}

/** What a tab shows of other tabs' work, read-only and in no total, and what its own wants (WB45). */
async function hostView(
  reader: TakeoffWorkbookReader,
  projectId: string,
  elementId: string,
  bidId: string,
) {
  // The bid's figures are the workbook Summary's to give (no condition binding feeds them).
  const bid = await reader.workbook?.workItems(projectId, bidId).catch(() => null)
  const summary = await reader.summary(projectId)
  if (!bid || 'refusal' in bid || 'refusal' in summary) return {}
  const element = summary.elements.find((entry) => entry.id === elementId)
  if (!element) return {}
  return hostViewOf(bid, element, summary.elements, await templatesOf(projectId))
}

const valueOut = <T>(entry: {
  value: T | null
  origin: string
  reason?: string
  measured?: T | null
}) => ({
  value: entry.value,
  origin: entry.origin,
  ...(entry.reason ? { reason: entry.reason } : {}),
  ...(entry.measured !== undefined ? { measured: entry.measured } : {}),
})

/** A row as the tool gives it: named sets and inputs, each value with its origin. */
export function rowOut(row: TakeoffRow, setup: TakeoffElementSetup) {
  const setName = (id: string) => setup.sets.find((set) => set.ids.includes(id))?.name ?? id
  const inputName = (id: string) => setup.inputs.find((input) => input.ids.includes(id))?.name ?? id
  const named = <T>(
    entries: Readonly<Record<string, Parameters<typeof valueOut<T>>[0]>>,
    name: (id: string) => string,
  ) => Object.fromEntries(Object.entries(entries).map(([id, v]) => [name(id), valueOut(v)]))
  return {
    rowId: row.id,
    label: row.label,
    condition: row.condition.name,
    ...(row.hostCondition ? { belongsTo: row.hostCondition.name } : {}),
    conditionId: row.condition.id,
    scopeId: row.source.scope.id,
    status: row.status,
    priced: row.priced,
    ...(row.source.kind === 'measured' ? { markupId: row.source.markupId } : {}),
    ...(rowLevel(row, setup) ? { level: rowLevel(row, setup) } : {}),
    categories: named(row.categories, setName),
    inputs: named(row.inputs, inputName),
    ...(row.fields && Object.keys(row.fields).length
      ? {
          fields: Object.fromEntries(
            Object.values(row.fields).map((cell) => [
              cell.name,
              { value: cell.value, origin: cell.origin ?? 'none' },
            ]),
          ),
        }
      : {}),
    measures: named(row.measures, (name) => name),
    ...(row.readOnly ? { readOnly: row.readOnly.message } : {}),
    ...(row.unconfirmed ? { unconfirmed: true } : {}),
  }
}

const getRows = (deps: SetToolDeps) =>
  setTool({
    name: 'get_project_takeoff_sheet',
    title: 'Get the project’s takeoff',
    description:
      'The project’s takeoff as the workbook shows it, ' +
      fullAppText('with or without an estimate, ') +
      'open documents or closed. Without elementId: its elements (one tab each) with rows, `open` (conditions with takeoff and ' +
      fullAppText('no pricing or ') +
      'a blank size) and totals' +
      fullAppText(', and its bids') +
      '. With elementId: every row of that element' +
      fullAppText(', priced or not') +
      ', each value with its origin (corrected, row, zone, category, condition, measured, none); values are mm, mm², mm³ or counts. A wall drawn once on several levels (a markup holding several values of the Levels set) is one row per level, each with `level` and the whole wall’s quantities, so the rows add up to the wall times its levels; its edge tags (Edge length · …) are on the first level’s row alone.' +
      fullAppText(
        ' bidId adds what that bid does with each row, each row’s `bidStatus` as the workbook reads it (In bid; Excluded; Not priced and Needs attention, which are open work; Other estimate: priced from a book the bid does not list, so another estimate’s scope and not open), the tab’s `hostLines` (work another tab owns and prices under this tab’s code: read only, in no total) and its `checks` (a condition with no Built on, or none of a drawn quantity such as a template anywhere).',
      ),
    effect: 'read',
    input: z.strictObject({
      setId: setIdField,
      elementId: z.string().min(1).optional().describe('An element from the list.'),
      bidId: z.string().min(1).optional().describe('A bid of the project.'),
    }),
    async run(host, input) {
      const id = await setIdFor(deps, host, input.setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      const reader = readerFor(deps, host)
      if (!input.elementId) {
        const summary = await reader.summary(id)
        if ('refusal' in summary) return agentRefusal(summary.refusal)
        return agentOk({
          setId: id,
          elements: summary.elements.map((element) => ({
            elementId: element.id,
            label: element.label,
            ...(element.template?.trade ? { trade: element.template.trade } : {}),
            rows: element.rowCount,
            // WB74: conditions with no pricing or a blank size, whichever bid; rows give the rest.
            open: openConditionCount(element, null),
            totals: element.totals,
          })),
          bids: summary.bids,
          ...(summary.coverage.complete ? {} : { partial: summary.coverage.message }),
        })
      }
      const [answer, setup] = await Promise.all([
        reader.elementRows({ projectId: id, elementId: input.elementId }),
        reader.elementSetup(id, input.elementId),
      ])
      if ('refusal' in answer) return agentRefusal(answer.refusal)
      if ('refusal' in setup) return agentRefusal(setup.refusal)
      if (answer.status !== 'rows') return agentRefusal('Read the element again.')
      const listed = capList(answer.rows, MAX_ROWS).rows
      const bid = input.bidId
        ? await reader.rowBids({
            projectId: id,
            bidId: input.bidId,
            rowIds: listed.map((row) => row.id),
          })
        : null
      if (bid && 'refusal' in bid) return agentRefusal(bid.refusal)
      const bids = new Map(bid?.rows.map((row) => [row.rowId as string, row]))
      const standing = bid ? bidStanding(bid) : null
      const hosted = input.bidId ? await hostView(reader, id, input.elementId, input.bidId) : {}
      return agentOk({
        setId: id,
        elementId: input.elementId,
        ...hosted,
        conditions: setup.conditions.map(({ id: conditionId, name, kind, scope, priced }) => ({
          conditionId,
          name,
          kind,
          scopeId: scope.id,
          priced,
        })),
        rows: listed.map((row) => ({
          ...rowOut(row, setup),
          ...(standing ? { bidStatus: rowStatusWord(row, standing) } : {}),
          ...(bids.has(row.id) ? { bid: bids.get(row.id) } : {}),
        })),
        ...(answer.rows.length > MAX_ROWS ? { rowsNotListed: answer.rows.length - MAX_ROWS } : {}),
        ...(answer.coverage.complete ? {} : { partial: answer.coverage.message }),
      })
    },
  })

/** The condition named by id or name in the project's scopes, or a refusal. */
async function conditionNamed(
  reader: TakeoffWorkbookReader,
  projectId: string,
  ref: string,
  scopeId: string | undefined,
) {
  const summary = await reader.summary(projectId)
  if ('refusal' in summary) return summary
  const key = ref.trim().toLowerCase()
  const found: {
    condition: TakeoffElementSetup['conditions'][number]
    setup: TakeoffElementSetup
  }[] = []
  for (const element of summary.elements) {
    const setup = await reader.elementSetup(projectId, element.id)
    if ('refusal' in setup) continue
    for (const condition of setup.conditions)
      if (
        (condition.id === ref || condition.name.trim().toLowerCase() === key) &&
        (!scopeId || condition.scope.id === scopeId)
      )
        found.push({ condition, setup })
  }
  if (found.length === 1) return found[0]
  if (!found.length) return { refusal: `The project has no condition "${ref}".` }
  return {
    refusal: `Several conditions match "${ref}": name scopeId, one of ${found.map((entry) => entry.condition.scope.id).join(', ')}.`,
  }
}

const rowValues = {
  measures: z
    .record(z.string().min(1), z.number().finite().nullable())
    .optional()
    .describe('Measure name → value in mm, mm², mm³ or a count; null clears.'),
  inputs: z
    .record(z.string().min(1), z.union([z.number(), z.string(), z.boolean()]).nullable())
    .optional()
    .describe('Input field (id or name) → value; a length in mm; null clears.'),
  categories: z
    .record(z.string().min(1), z.string().min(1).nullable())
    .optional()
    .describe('Category set (id or name) → value; null: back to its default.'),
  fields: z
    .record(z.string().min(1), z.union([z.number(), z.string(), z.boolean()]).nullable())
    .optional()
    .describe(
      'Takeoff field (id or name) → value: a choice’s name (several joined by commas), a number, a length in mm, yes/no; null: back to the value below (Reset).',
    ),
}

/** A set or input of the setup by id or name. */
const setupEntry = <T extends { ids: readonly string[]; name: string }>(
  list: readonly T[],
  ref: string,
): T | undefined =>
  list.find(
    (entry) =>
      entry.ids.includes(ref) || entry.name.trim().toLowerCase() === ref.trim().toLowerCase(),
  )

const addRows = (deps: SetToolDeps) =>
  setTool({
    name: 'add_project_takeoff_rows',
    title: 'Add the project’s takeoff rows',
    description:
      'Adds hand rows to the project, tied to a condition (no page or geometry)' +
      fullAppText(', read by every bid of the project and seen with no estimate') +
      '. One step of the project’s history (undo { scope: "project" }).',
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      conditionId: z.string().min(1).describe('The condition, by id or name.'),
      scopeId: z.string().min(1).optional().describe('Where it lives, when several match.'),
      rows: z
        .array(
          z.strictObject({
            note: z.string().max(200).optional().describe('What the row is.'),
            ...rowValues,
          }),
        )
        .min(1)
        .max(200),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const id = await setIdFor(deps, host, input.setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      const named = await conditionNamed(
        readerFor(deps, host),
        id,
        input.conditionId,
        input.scopeId,
      )
      if ('refusal' in named) return agentRefusal(named.refusal)
      const { condition, setup } = named
      const inputId = (ref: string) => setupEntry(setup.inputs, ref)?.ids[0] ?? ref
      const setId = (ref: string) => setupEntry(setup.sets, ref)?.ids[0] ?? ref
      const fieldId = (ref: string) => setupEntry(setup.fields ?? [], ref)?.ids[0] ?? ref
      const at = new Date().toISOString()
      const planned = input.rows.map((row) => ({ ...row, id: newId() }))
      const label = planned.length === 1 ? 'Add takeoff row' : `Add ${planned.length} takeoff rows`
      if (input.dryRun)
        return agentOk({ setId: id, dryRun: true, rows: planned.length, condition: condition.name })
      const outcome = await deps.editor.edit(id, label, (set) =>
        reviseProjectDocument(set, (next) => {
          next.takeoffRows = reviseTakeoffRows(set.takeoffRows, (draft) => {
            const list = draft.handRows ?? []
            let order = Math.max(0, ...list.map((entry) => entry.order))
            for (const row of planned) {
              const hand: ProjectHandRow = {
                id: row.id,
                scope: { id: condition.scope.id, kind: condition.scope.kind },
                conditionId: condition.id,
                order: ++order,
                ...(row.note ? { note: row.note } : {}),
                createdAt: at,
              }
              for (const [name, value] of Object.entries(row.measures ?? {}))
                setHandMeasure(hand, name, value)
              for (const [field, value] of Object.entries(row.inputs ?? {}))
                setHandInput(hand, inputId(field), value)
              for (const [set, value] of Object.entries(row.categories ?? {}))
                setHandCategory(hand, setId(set), value)
              for (const [field, value] of Object.entries(row.fields ?? {}))
                setHandField(hand, fieldId(field), value)
              list.push(hand)
            }
            draft.handRows = list
          })
        }),
      )
      if (!outcome.ok) return agentRefusal(outcome.reason)
      return agentOk({
        setId: id,
        rows: planned.map((row) => ({ rowId: `hand:${row.id}` })),
        undoScope: 'project',
      })
    },
  })

/** The cells of one row of the input, or a refusal. */
function cellsOf(
  row: TakeoffRow,
  setup: TakeoffElementSetup,
  edit: {
    measures?: Record<string, number | null>
    sizes?: Partial<Record<'depth' | 'height' | 'width', number | null>>
    inputs?: Record<string, number | string | boolean | null>
    categories?: Record<string, string | null>
    fields?: Record<string, number | string | boolean | null>
    reason?: string
  },
): TakeoffCellWrite[] | string {
  const cells: TakeoffCellWrite[] = []
  const add = (field: TakeoffField, value: TakeoffCellWrite['value']) =>
    cells.push({ row, field, value, ...(edit.reason ? { reason: edit.reason } : {}) })
  for (const [measure, value] of Object.entries(edit.measures ?? {}))
    add({ kind: 'measure', measure }, value)
  for (const [size, value] of Object.entries(edit.sizes ?? {}))
    add({ kind: 'size', size: size as 'depth' | 'height' | 'width' }, value ?? null)
  for (const [ref, value] of Object.entries(edit.inputs ?? {})) {
    const input = setupEntry(setup.inputs, ref)
    const fieldId = input?.ids.find((id) => row.inputs[id] !== undefined)
    if (!fieldId) return `Row ${row.id} has no input "${ref}".`
    add({ kind: 'input', fieldId }, value)
  }
  for (const [ref, value] of Object.entries(edit.categories ?? {})) {
    const set = setupEntry(setup.sets, ref)
    const setId = set?.ids.find((id) => row.categories[id] !== undefined) ?? set?.ids[0]
    if (!setId) return `The project has no category set "${ref}".`
    add({ kind: 'category', setId }, value)
  }
  // takeoff-fields.md F5 level 2, F20: a field's value by hand, by id or name.
  for (const [ref, value] of Object.entries(edit.fields ?? {})) {
    const field = setupEntry(setup.fields ?? [], ref)
    const fieldId = field?.ids.find((id) => row.fields?.[id] !== undefined) ?? field?.ids[0]
    if (!fieldId) return `The project has no field "${ref}".`
    add({ kind: 'field', fieldId }, value)
  }
  return cells
}

type Refused = { rowId: TakeoffRowId; reason: string }

/** Writes `cells` without the app's port: the record here, the host's own document's markups. */
async function writeInRunner(
  deps: SetToolDeps,
  host: AgentHostBase | null,
  projectId: string,
  cells: readonly TakeoffCellWrite[],
  options: { label: string; reason?: string },
): Promise<{ applied: TakeoffRowId[]; refused: Refused[] }> {
  const applied: TakeoffRowId[] = []
  const refused: Refused[] = []
  const record: TakeoffCellWrite[] = []
  const markups = new Map<string, TakeoffCellWrite[]>()
  for (const cell of cells) {
    const route = routeOf(cell.row, cell.field, { scope: 'takeoff' })
    if ('code' in route) refused.push({ rowId: cell.row.id, reason: route.message })
    else if (route.backend === 'project') record.push(cell)
    else {
      const scopeId = cell.row.source.scope.id
      markups.set(scopeId, [...(markups.get(scopeId) ?? []), cell])
    }
  }
  if (record.length) {
    const step = await createProjectTakeoffWrites(deps.editor).apply({
      destination: { kind: 'project', projectId },
      cells: record,
      options: { scope: 'takeoff', ...options },
    })
    applied.push(...step.applied)
    for (const { rowId, refusal } of step.refused) refused.push({ rowId, reason: refusal.message })
  }
  const pdf = host?.kind === 'pdf' ? (host as PdfAgentHost) : null
  const own = pdf?.document().documentId
  for (const [scopeId, list] of markups) {
    if (!pdf || (own !== scopeId && pdf.store?.().projectId?.() !== scopeId)) {
      for (const cell of list)
        refused.push({
          rowId: cell.row.id,
          reason: `This row is written on its markup: call again with documentId "${scopeId}".`,
        })
      continue
    }
    const mutations = list.map(cellMutation)
    const bad = mutations.findIndex((mutation) => typeof mutation !== 'function')
    if (bad >= 0) {
      const refusal = mutations[bad] as { message: string }
      for (const cell of list) refused.push({ rowId: cell.row.id, reason: refusal.message })
      continue
    }
    const outcome = pdf.edit(options.label, (...context) => {
      for (const mutate of mutations) (mutate as (...args: typeof context) => void)(...context)
    })
    if (outcome.ok) applied.push(...list.map((cell) => cell.row.id))
    else for (const cell of list) refused.push({ rowId: cell.row.id, reason: outcome.reason })
  }
  return { applied, refused }
}

const isPort = (writes: TakeoffWritePort) => 'addHandRow' in writes

const editRows = (deps: SetToolDeps) =>
  setTool({
    name: 'edit_project_takeoff_rows',
    title: 'Edit the project’s takeoff rows',
    description:
      'Edits the project’s rows by rowId (get_project_takeoff_sheet { elementId })' +
      fullAppText(', for every bid') +
      '. On a measured row: fields, inputs, categories and sizes (depth, height) change its markup, so the sheet and the drawing match; measures correct a value, with a reason, and null follows the drawing again. On a hand row: anything.' +
      fullAppText(' A Live bid takes the change, a Frozen one queues it in Source changes.') +
      ' Cells for one document are one step in its history; a paste across documents is one step in each, and a refused row does not stop the others.' +
      fullAppText(
        ' A bid-only adjustment of a work-item line’s quantity is made in the open estimate (WE25).',
      ),
    effect: 'edit',
    input: z.strictObject({
      setId: setIdField,
      elementId: z.string().min(1).describe('The element the rows are in.'),
      documentId: z
        .string()
        .min(1)
        .optional()
        .describe('In a runner: the document whose markups this call writes.'),
      rows: z
        .array(
          z.strictObject({
            rowId: z.string().min(1),
            ...rowValues,
            sizes: z
              .object({
                depth: z.number().positive().nullable().optional(),
                height: z.number().positive().nullable().optional(),
              })
              .optional()
              .describe('The markup’s own sizes, mm; null: the condition’s.'),
            reason: z.string().min(1).max(200).optional().describe('Why ("Verified on S-301").'),
          }),
        )
        .min(1)
        .max(500),
      dryRun: dryRunField,
    }),
    async run(host, input) {
      const id = await setIdFor(deps, host, input.setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      const reader = readerFor(deps, host)
      const [answer, setup] = await Promise.all([
        reader.elementRows({ projectId: id, elementId: input.elementId }),
        reader.elementSetup(id, input.elementId),
      ])
      if ('refusal' in answer) return agentRefusal(answer.refusal)
      if ('refusal' in setup) return agentRefusal(setup.refusal)
      if (answer.status !== 'rows') return agentRefusal('Read the element again.')
      const rows = new Map(answer.rows.map((row) => [row.id as string, row]))
      const cells: TakeoffCellWrite[] = []
      const refused: Refused[] = []
      for (const edit of input.rows) {
        const row = rows.get(edit.rowId)
        if (!row) {
          refused.push({ rowId: edit.rowId as TakeoffRowId, reason: 'That row is gone.' })
          continue
        }
        if (row.readOnly) {
          refused.push({ rowId: row.id, reason: row.readOnly.message })
          continue
        }
        const own = cellsOf(row, setup, edit)
        if (typeof own === 'string') refused.push({ rowId: row.id, reason: own })
        else cells.push(...own)
      }
      if (!cells.length && !refused.length)
        return agentRefusal('Name what to change: measures, sizes, fields, inputs or categories.')
      if (input.dryRun) return agentOk({ setId: id, dryRun: true, cells: cells.length, refused })
      const label =
        input.rows.length === 1 ? 'Edit takeoff row' : `Edit ${input.rows.length} takeoff rows`
      if (!cells.length) return agentOk({ setId: id, applied: [], refused })
      const { writes } = await takeoffPorts()
      if (isPort(writes)) {
        const outcome = await writes.writeTakeoffValues(cells, { scope: 'takeoff', label })
        return agentOk({
          setId: id,
          applied: [...new Set(outcome.steps.flatMap((step) => step.applied))],
          refused: [
            ...refused,
            ...outcome.steps.flatMap((step) =>
              step.refused.map(({ rowId, refusal }) => ({ rowId, reason: refusal.message })),
            ),
          ],
          steps: outcome.steps.flatMap((step) => (step.undo ? [step.destination] : [])),
        })
      }
      const done = await writeInRunner(deps, host, id, cells, { label })
      return agentOk({
        setId: id,
        applied: [...new Set(done.applied)],
        refused: [...refused, ...done.refused],
      })
    },
  })

const previewMove = (deps: SetToolDeps) =>
  setTool({
    name: 'preview_family_move',
    title: 'Preview a move to a family',
    description:
      'WB32: what moving work to another family does to each bid, nothing written: now, after, effect, and whether the bid takes it (live) or queues it (queued). unknown: it could not be worked out, never read that as no effect. Give conditionIds for whole conditions, or rows ({ markupId, zones? }, as get_project_takeoff_sheet gives them) for chosen rows with conditionName, the condition they go to in that family. A row with zones is part of a markup: cut: true cuts it at the zone edge, else the whole markup goes. Show the result, then call move_to_family.',
    effect: 'read',
    input: z.strictObject({
      setId: setIdField,
      scopeId: z
        .string()
        .min(1)
        .describe('The PDF or project id holding them (`scopeId` of a row).'),
      family: z.string().min(1).describe('A family: folder id, name or path (“Decks › PT”)'),
      conditionIds: z.array(z.string()).min(1).max(200).optional(),
      rows: z
        .array(
          z.strictObject({
            markupId: z.string().min(1),
            conditionId: z.string().min(1),
            zones: z
              .array(z.strictObject({ setId: z.string(), zoneId: z.string() }))
              .max(8)
              .optional(),
          }),
        )
        .min(1)
        .max(MAX_ROWS)
        .optional(),
      conditionName: z.string().min(1).max(200).optional(),
      cut: z.boolean().default(false),
    }),
    async run(host, input) {
      const id = await setIdFor(deps, host, input.setId)
      if (typeof id !== 'string') return agentRefusal(id.refusal)
      if (!input.conditionIds === !input.rows) return agentRefusal('Give conditionIds or rows.')
      if (input.rows && !input.conditionName)
        return agentRefusal('Name the condition the rows go to (conditionName).')
      const answer = await agentQuantitySource(host).conditions(null, { documentId: input.scopeId })
      if ('refusal' in answer) return agentRefusal(answer.refusal)
      const folders = (answer.folders ?? []) as unknown as Parameters<typeof folderNamedBy>[0]
      const family = folderNamedBy(folders, input.family)
      if (!family) return agentRefusal(`There is no one family "${input.family}".`)
      const scope = {
        id: input.scopeId,
        kind: input.scopeId === id ? ('project' as const) : ('document' as const),
      }
      const moves = createWorkbookMoves({
        editor: deps.editor,
        files: NO_FILE_STEPS,
        effects: async (request) => {
          const link = await estimateLinkSource()
          return link?.takeoffMoveEffects ? link.takeoffMoveEffects(request) : []
        },
      })
      const read = await moves.moveEffects({
        projectId: id,
        familyId: family.id,
        label: 'Move to family',
        conditions: (input.conditionIds ?? []).map((conditionId) => ({ scope, conditionId })),
        rows: (input.rows ?? []).map((row) => ({
          conditionId: row.conditionId,
          row: {
            id: `markup:${row.markupId}`,
            source: {
              kind: 'measured',
              scope,
              markupId: row.markupId,
              pageId: '',
              zones: row.zones ?? [],
            },
          },
        })),
        ...(input.conditionName ? { conditionName: input.conditionName } : {}),
        cut: input.cut,
      })
      if ('code' in read) return agentRefusal(read.message)
      return agentOk({ setId: id, family: family.name, bids: read.effects })
    },
  })

/** A preview runs nothing: its steps go to the scenario. */
const NO_FILE_STEPS: Parameters<typeof createWorkbookMoves>[0]['files'] = {
  runSetup: async () => ({ undo: null }),
  runSheets: async () => ({ undo: null }),
}

/** The project scopes of the takeoff sheet tools. */
export function createTakeoffRowTools(deps: SetToolDeps): AnyAgentTool[] {
  return [getRows(deps), addRows(deps), editRows(deps), previewMove(deps)] as AnyAgentTool[]
}
