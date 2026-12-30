/**
 * `apply_batch` of the PDF app: several edit calls as one undo step, all or nothing, each operation
 * planned on the document the ones before it made and its result read from the batch's own
 * document, and `dryRun` for the whole batch. Built over the batchable tools `tools.ts` lists, so a
 * new edit tool file joins by adding its list there.
 */
import { z } from 'zod'
import {
  agentRefusal,
  batchFailure,
  dryRunField,
  withoutDryRun,
  zodIssuesText,
} from '../../agent/core/define'
import { resolveAgentToolCall } from '../../agent/core/tool-aliases'
import { AGENT_LIMITS } from '../../config/agent-policy'
import type { AgentResult } from '../../agent/core/types'
import { clonePdfDocument, type PdfDocument } from '../model/document'
import { fileSheetQuery } from '../store/file-query'
import type { SheetQuery } from '../store/types'
import {
  commitLoading,
  definePdfTool,
  type PdfEditPlan,
  type PdfEditTool,
  withNotes,
} from './define'
import type { PdfAgentHost } from './host'

/** A batch operation's `as`: a name for what it creates, written `$name` by later operations. */
export const BATCH_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/

/** One operation of a batch: a tool, its input and the name of what it creates. */
export const batchOperationInput = (names: readonly [string, ...string[]]) =>
  z.strictObject({
    tool: z.enum(names),
    input: z.unknown(),
    as: z
      .string()
      .regex(BATCH_NAME, 'A name of letters, digits and _, from a letter, at most 40.')
      .optional()
      .describe(
        'A name for the record this operation creates (its ids when several); later operations write "$name" in an id field, and the result answers named { name: id }',
      ),
  })

/** One operation as `apply_batch` reads it (`AS-3` reads them from `operationsFile`). */
export type PdfBatchOperation = z.output<ReturnType<typeof batchOperationInput>>

/**
 * `operationsFile`: the path of a JSONL file the in-app agent's shell wrote, one operation per
 * line; the in-app agent's server reads it and hands its lines over as `operations`. Declared here
 * so every surface has one schema; a call that reaches the app with it is refused.
 */
export const operationsFileInput = z
  .string()
  .min(1)
  .max(500)
  .optional()
  .describe(
    'In-app agent only: a JSONL file written in the shell, one operation per line, instead of operations',
  )

/** The refusal of `operationsFile` where no server read it into `operations` (MCP, desktop). */
export const OPERATIONS_FILE_REFUSAL =
  'operationsFile is served by the in-app agent only (its shell writes the file); here give the operations inline as operations.'

/** The refusal of `operationsFile` with `operations` (`AS-3`'s rule, the same everywhere). */
export const OPERATIONS_FILE_AND_INLINE_REFUSAL = 'Give operations or operationsFile, not both.'

/**
 * A batch's input with each operation's old tool name routed to its current tool and input
 * (`resolveAgentToolCall`, AT2); an old name refused after its release is an issue of the input.
 */
function routeBatchOperations(value: unknown, ctx: z.core.$RefinementCtx): unknown {
  const operations = (value as { operations?: unknown } | null)?.operations
  if (!Array.isArray(operations)) return value
  return {
    ...(value as object),
    operations: operations.map((operation: unknown, index) => {
      const { tool, input } = (operation ?? {}) as { tool?: unknown; input?: unknown }
      if (typeof tool !== 'string') return operation
      const routed = resolveAgentToolCall(tool, input)
      if ('refusal' in routed) {
        ctx.addIssue({
          code: 'custom',
          message: routed.refusal,
          path: ['operations', index, 'tool'],
          input: value,
        })
        return operation
      }
      return routed.alias
        ? { ...(operation as object), tool: routed.name, input: routed.input }
        : operation
    }),
  }
}

/** The `apply_batch` tool over `tools`. */
export function pdfBatchTool(tools: readonly PdfEditTool[]) {
  const byName = new Map(tools.map((tool) => [tool.name, tool]))
  const names = tools.map((tool) => tool.name) as [string, ...string[]]
  const tool = definePdfTool({
    name: 'apply_batch',
    title: 'Apply batch',
    description: `Runs several edit calls as one undo step, in order, each seeing the ones before: ${names.join(', ')}. All or nothing: when one is refused, nothing is changed and the reason names the operation (from 0). Returns each operation's result. "dryRun": true checks the whole batch and commits nothing. Named references: an operation's "as": "slabType" names the record it creates (its ids when it creates several, as create_measurement with items); a later operation writes "$slabType" in any id field (conditionId, ids, …) and gets its id, in a list every id; names hold within the batch only, and the result answers named { slabType: id }. On a project's Sheets, where misses this batch's new markups: use $name. Bounded: at most ${AGENT_LIMITS.maxBatchOperations} operations, ${MAX_BATCH_PAYLOAD_CHARS} characters and ${MAX_BATCH_MEASUREMENT_ITEMS} measurement items.`,
    effect: 'edit',
    // Each operation's `plan` resolves its own id prefixes, so a refusal names it.
    idPrefixes: false,
    input: z.strictObject({
      label: z.string().max(80).optional().describe('The undo step’s name'),
      operations: z
        .array(batchOperationInput(names))
        .min(1)
        .max(AGENT_LIMITS.maxBatchOperations)
        .optional()
        .describe(
          `At most ${AGENT_LIMITS.maxBatchOperations}. An operation's "as" names what it creates; a later one writes "$name" in any id field`,
        ),
      operationsFile: operationsFileInput,
      dryRun: dryRunField,
    }),
    run(host, { label, operations: given, operationsFile, dryRun }) {
      if (operationsFile !== undefined)
        return agentRefusal(given ? OPERATIONS_FILE_AND_INLINE_REFUSAL : OPERATIONS_FILE_REFUSAL)
      if (!given) return agentRefusal('Give operations.')
      const operations = given
      const bounds = batchBoundsRefusal(operations)
      if (bounds) return agentRefusal(bounds)
      const references = batchReferences(operations)
      if (typeof references === 'string') return agentRefusal(references)
      const inputs: unknown[] = []
      for (const [index, operation] of operations.entries()) {
        const tool = byName.get(operation.tool)!
        // A dryRun inside an operation is ignored: the batch as a whole is or is not a dry run.
        const parsed = parseOperation(tool, operation.input)
        if (typeof parsed === 'string') return batchFailure(index, operation.tool, parsed)
        inputs.push(parsed.data)
      }
      // The sheets every operation reads are loaded before any plans.
      const loads = operations.flatMap(
        (operation, index) => byName.get(operation.tool)!.loads?.(host, inputs[index]) ?? [],
      )
      let failed = -1
      // The ids each `as` names, from the mutation's last run (the commit's, or the dry run's).
      let names = new Map<string, string[]>()
      // Operation 0 is planned on the open PDF (planned again after a load: the plans read the
      // loaded records); each later one inside the batch's mutation, on a copy of the candidate the
      // ones before it made, so it sees what they did (a zone property an `edit_set` added) and
      // the ids of the records named before it (`as`, `$name`).
      const planBatch = (planHost: PdfAgentHost): PdfEditPlan | string => {
        failed = -1
        const first = byName.get(operations[0].tool)!.plan(planHost, inputs[0])
        if (typeof first === 'string') return `Operation 0 (${operations[0].tool}): ${first}`
        return batchOf(planHost, first)
      }
      const batchOf = (planHost: PdfAgentHost, first: PdfEditPlan): PdfEditPlan => {
        // The plans of the mutation's last run: the committed candidate's, or the dry run's.
        let plans: PdfEditPlan[] = [first]
        return {
          label: label?.trim() || `Batch of ${operations.length}`,
          mutate: (candidate, base) => {
            plans = [first]
            names = new Map()
            for (const [index, operation] of operations.entries()) {
              try {
                if (index > 0) {
                  const tool = byName.get(operation.tool)!
                  let input = inputs[index]
                  if (references.used[index]) {
                    const resolved = parseOperation(
                      tool,
                      withNamedIds(operation.input ?? {}, names),
                    )
                    if (typeof resolved === 'string') throw new Error(resolved)
                    input = resolved.data
                  }
                  const plan = tool.plan(batchView(planHost, clonePdfDocument(candidate)), input)
                  if (typeof plan === 'string') throw new Error(plan)
                  plans.push(plan)
                }
                const before = operation.as ? recordIds(candidate) : null
                plans[index].mutate(candidate, base)
                if (before && operation.as) {
                  const created = createdIds(before, recordIds(candidate))
                  if (!created.length)
                    throw new Error(`It creates nothing for as "${operation.as}" to name.`)
                  names.set(operation.as, created)
                }
              } catch (error) {
                failed = index
                throw error
              }
            }
          },
          result: (after, context) => ({
            results: plans.map((plan, index) => ({
              tool: operations[index].tool,
              ...withNotes(asObject(plan.result(after, context))),
            })),
            ...(names.size
              ? {
                  named: Object.fromEntries(
                    [...names].map(([name, ids]) => [name, ids.length === 1 ? ids[0] : ids]),
                  ),
                }
              : {}),
          }),
        }
      }
      const named = (result: AgentResult): AgentResult =>
        !result.ok && failed >= 0
          ? batchFailure(failed, operations[failed].tool, result.reason)
          : result
      const commit = (planHost: PdfAgentHost) => {
        const result = commitLoading(planHost, () => planBatch(planHost), { dryRun }, loads)
        return result instanceof Promise ? result.then(named) : named(result)
      }
      // Operations that read something before they plan (`create_measurement`'s `rotate` and
      // `snapToFill` read the pages' drawing) prepare first, each on the host the ones before made.
      const preparing = operations.flatMap((operation, index) =>
        (byName.get(operation.tool) as PdfPreparedEditTool).prepare ? [index] : [],
      )
      if (!preparing.length) return commit(host)
      return (async () => {
        let planHost = host
        for (const index of preparing) {
          const tool = byName.get(operations[index].tool) as PdfPreparedEditTool
          const prepared = await tool.prepare!(planHost, inputs[index])
          if (typeof prepared === 'string')
            return batchFailure(index, operations[index].tool, prepared)
          planHost = prepared
        }
        return commit(planHost)
      })()
    },
  })
  // An operation naming an old tool runs its current one (`tool-aliases.ts`); the listed schema
  // names the current tools only.
  return Object.freeze({ ...tool, input: z.preprocess(routeBatchOperations, tool.input) })
}

/**
 * An edit tool that reads something before it plans: `prepare` answers the host its plan runs with
 * (holding what it read), or the refusal. `apply_batch` prepares such operations first.
 */
export type PdfPreparedEditTool = PdfEditTool & {
  prepare?(host: PdfAgentHost, input: unknown): Promise<PdfAgentHost | string>
}

/** The most characters a batch's operations take, as JSON (a batch bounded by payload). */
export const MAX_BATCH_PAYLOAD_CHARS = 2_000_000
/** The most measurements a batch's `create_measurement` items make together (bounded records). */
export const MAX_BATCH_MEASUREMENT_ITEMS = AGENT_LIMITS.maxRecordsPerBulkEdit

/** Why `operations` are more than one batch takes (payload, records), or null. */
function batchBoundsRefusal(operations: readonly PdfBatchOperation[]): string | null {
  const chars = JSON.stringify(operations).length
  if (chars > MAX_BATCH_PAYLOAD_CHARS)
    return `The operations take ${chars} characters, more than one batch takes (${MAX_BATCH_PAYLOAD_CHARS}); split them.`
  let items = 0
  for (const operation of operations) {
    const list = (operation.input as { items?: unknown } | null)?.items
    if (operation.tool === 'create_measurement' && Array.isArray(list)) items += list.length
  }
  if (items > MAX_BATCH_MEASUREMENT_ITEMS)
    return `The operations' items make ${items} measurements, more than one batch makes (${MAX_BATCH_MEASUREMENT_ITEMS}); split them.`
  return null
}

/** `input` parsed by `tool`'s schema without its `dryRun`, or the issues. */
function parseOperation(tool: PdfEditTool, input: unknown): { data: unknown } | string {
  const parsed = tool.input.safeParse(withoutDryRun(input ?? {}))
  return parsed.success ? { data: parsed.data } : zodIssuesText(parsed.error)
}

// ── Named references ─────────────────────────────────────────────────────────

/** A reference to a name in an id field: `"$slabType"`. */
const REFERENCE = /^\$([A-Za-z_][A-Za-z0-9_]{0,39})$/

/**
 * Whether `key` holds record ids, as `TB-4`'s prefixes read them (`id`, `ids`, `…Id`, `…Ids`;
 * document and revision ids aside), plus `subtractFrom` (Area ids).
 */
const isIdKey = (key: string): boolean =>
  ((key === 'id' || key === 'ids' || /[a-z0-9]Ids?$/.test(key)) &&
    !/(documentid|documentids|revisionid)$/i.test(key)) ||
  key === 'subtractFrom'

/** Every `$name` in an id field of `value`, at any depth. */
function referencesIn(value: unknown, idField = false, out: string[] = []): string[] {
  if (typeof value === 'string') {
    const match = idField ? REFERENCE.exec(value) : null
    if (match) out.push(match[1])
  } else if (Array.isArray(value)) for (const item of value) referencesIn(item, idField, out)
  else if (value && typeof value === 'object')
    for (const [key, item] of Object.entries(value)) referencesIn(item, isIdKey(key), out)
  return out
}

/**
 * The names of a batch (`as`, each once) and which operations refer to one; or the refusal of a
 * name given twice, or a `$name` no earlier operation gives.
 */
function batchReferences(operations: readonly PdfBatchOperation[]): { used: boolean[] } | string {
  const declared = new Map<string, number>()
  for (const [index, operation] of operations.entries())
    if (operation.as) {
      const earlier = declared.get(operation.as)
      if (earlier !== undefined)
        return `Operation ${index} (${operation.tool}): as "${operation.as}" is operation ${earlier}'s already; give each name once.`
      declared.set(operation.as, index)
    }
  const used: boolean[] = []
  for (const [index, operation] of operations.entries()) {
    const names = referencesIn(operation.input)
    for (const name of names) {
      const at = declared.get(name)
      if (at === undefined)
        return `Operation ${index} (${operation.tool}): "$${name}" names no operation; give that name as the "as" of the operation that creates it.`
      if (at >= index)
        return `Operation ${index} (${operation.tool}): "$${name}" is named by operation ${at}, which ${at === index ? 'is this one' : 'runs after it'}; a name is used after the operation that creates it.`
    }
    used.push(names.length > 0)
  }
  return { used }
}

/**
 * `value` with each `$name` in an id field made the ids it names: in a list, every id; in a field
 * of one id, its one id (a name of several is refused there).
 */
function withNamedIds(
  value: unknown,
  names: ReadonlyMap<string, readonly string[]>,
  idField = false,
): unknown {
  const idsOf = (text: string): readonly string[] | null => {
    const match = idField ? REFERENCE.exec(text) : null
    return match ? names.get(match[1])! : null
  }
  if (typeof value === 'string') {
    const ids = idsOf(value)
    if (!ids) return value
    if (ids.length !== 1)
      throw new Error(
        `"${value}" names ${ids.length} records; use it in a list of ids (such as ids), or name one record.`,
      )
    return ids[0]
  }
  if (Array.isArray(value))
    return value.flatMap((item) => {
      const ids = typeof item === 'string' ? idsOf(item) : null
      return ids ? [...ids] : [withNamedIds(item, names, idField)]
    })
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, withNamedIds(item, names, isIdKey(key))]),
    )
  return value
}

/**
 * The record lists an `as` names from, in the order it prefers when an operation creates records of
 * several (a condition with its new field names the condition). `fields` is the project's field
 * list, absent before the upgrade (no ids then).
 */
const NAMED_LISTS = [
  'measurementTypes',
  'takeoffFolders',
  'fields',
  'markupTypes',
  'takeoffViews',
  'savedScales',
  'visualSearches',
  'headerFooters',
  'groups',
  'markups',
  'calibrations',
] as const

/** The ids of `document`'s pages and of each named record list. */
function recordIds(document: PdfDocument): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  const add = (key: string, list: unknown) => {
    const ids = new Set<string>()
    if (Array.isArray(list))
      for (const item of list) {
        const id = (item as { id?: unknown } | null)?.id
        if (typeof id === 'string') ids.add(id)
      }
    out.set(key, ids)
  }
  for (const key of NAMED_LISTS) add(key, document.records[key])
  add('pages', document.pages)
  return out
}

/** The ids `after` holds that `before` did not, of the first list (`NAMED_LISTS`) that has any. */
function createdIds(
  before: ReadonlyMap<string, Set<string>>,
  after: ReadonlyMap<string, Set<string>>,
): string[] {
  for (const key of [...NAMED_LISTS, 'pages']) {
    const was = before.get(key)!
    const created = [...after.get(key)!].filter((id) => !was.has(id))
    if (created.length) return created
  }
  return []
}

const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : { value }

/**
 * The open PDF as a batch's later operation plans on it: `view`, the candidate the operations
 * before it made. A single PDF's queries and views read `view`; a project's Sheets tab reads its
 * store's whole-set query with `view` in place of its loaded sheets and setup (`queryOf`, R5:
 * every sheet's, and what the operations before made), the records of its loaded sheets read from
 * `view`.
 */
function batchView(host: PdfAgentHost, view: PdfDocument): PdfAgentHost {
  const own: Partial<PdfAgentHost> = { document: () => view }
  const store = host.store?.()
  const ownQuery = (read: () => SheetQuery) => (documentId?: string) => {
    if (documentId !== undefined && documentId !== view.documentId)
      throw new Error(`"${documentId}" is not the open PDF.`)
    return read()
  }
  if (store?.mode !== 'project') {
    own.query = ownQuery(() => fileSheetQuery(view))
    own.viewOf = () => view
  } else if (store.queryOf) {
    // The view the candidate was made from: the open one (its loaded sheets and their pages).
    const before = host.document()
    let made: SheetQuery | null = null
    own.query = ownQuery(() => (made ??= store.queryOf!(before, view)))
  }
  return Object.assign(Object.create(host) as PdfAgentHost, own)
}
