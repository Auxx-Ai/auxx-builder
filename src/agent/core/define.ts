import { type output, z, ZodObject, type ZodType } from 'zod'
import type { AgentNeed } from './needs'
import { batchOperationRefusal } from './refusals'
import { agentInputSchema } from './schema-defs'
import type { AgentDocumentKind, AgentHostBase, AgentResult, AgentTool } from './types'

/**
 * An agent tool with its input typed from `input` and its JSON Schema generated once (open decision
 * 1: zod 4, `z.toJSONSchema`). The schema is the input as the model writes it; defaults and
 * transforms apply when `runAgentTool` parses it. Schemas the input repeats are written once under
 * `$defs` (`agentInputSchema`).
 */
export function defineAgentTool<H extends AgentHostBase | null, S extends ZodType, O>(tool: {
  name: string
  title: string
  description: string
  documentKind: AgentDocumentKind | 'any'
  /** False: the tool runs without an open document (`host` null then). */
  requiresDocument?: false
  effect: 'read' | 'edit'
  /** False: an edit of the library, not of the open document (a view-only document allows it). */
  editsOpenDocument?: false
  input: S
  /**
   * Old names of input fields the tool still takes: old name → current name. The listed schema
   * shows only the current names.
   */
  aliases?: AgentInputAliases
  /** What the tool needs beyond its document (H2); the kinds' tables add more (`withAgentNeeds`). */
  needs?: readonly AgentNeed[]
  /** A scope of another tool, run as `tool { scope }` and never listed (`AgentTool.scopeOf`). */
  scopeOf?: { tool: string; scope: string }
  run(host: H, input: output<S>): AgentResult<O> | Promise<AgentResult<O>>
}): AgentTool<H, output<S>, O> {
  const { aliases, ...rest } = tool
  return Object.freeze({
    ...rest,
    input: (aliases && Object.keys(aliases).length
      ? withInputAliases(tool.input, aliases)
      : tool.input) as unknown as ZodType<output<S>>,
    inputSchema: agentInputSchema(tool.input),
    ...(aliases && Object.keys(aliases).length ? { inputAliases: { ...aliases } } : {}),
  })
}

/** Old input field names a tool still takes: old name → current name. */
export type AgentInputAliases = Readonly<Record<string, string>>

/**
 * The refusal of an input giving a field under both its old and its current name, with different
 * values.
 */
export const aliasConflict = (old: string, current: string): string =>
  `"${old}" is the old name of "${current}"; give one of them (the two differ).`

/**
 * `input` with each old field name of `aliases` renamed to its current name, or a refusal when
 * both names are given with different values. The same value under both names is taken once.
 * Input that is not a plain object is returned as it is.
 */
export function renameInputAliases(
  input: unknown,
  aliases: AgentInputAliases,
): { input: unknown } | { refusal: string } {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { input }
  let renamed: Record<string, unknown> | null = null
  for (const [old, current] of Object.entries(aliases)) {
    const source = (renamed ?? input) as Record<string, unknown>
    if (!(old in source)) continue
    if (current in source && JSON.stringify(source[current]) !== JSON.stringify(source[old]))
      return { refusal: aliasConflict(old, current) }
    const { [old]: value, ...others } = source
    renamed = current in source ? others : { ...others, [current]: value }
  }
  return { input: renamed ?? input }
}

/**
 * `schema` taking the old field names of `aliases` too: renamed to their current names before the
 * (strict) schema reads the input, refused when both names differ.
 */
export function withInputAliases<S extends ZodType>(
  schema: S,
  aliases: AgentInputAliases,
): ZodType<output<S>> {
  return z.preprocess((value, ctx) => {
    const renamed = renameInputAliases(value, aliases)
    if ('refusal' in renamed) {
      ctx.addIssue({ code: 'custom', message: renamed.refusal, input: value })
      return value
    }
    return renamed.input
  }, schema) as unknown as ZodType<output<S>>
}

/** A successful result. */
export const agentOk = <O>(value: O, undoLabel?: string): AgentResult<O> =>
  undoLabel === undefined ? { ok: true, value } : { ok: true, value, undoLabel }

/** A refusal, with the records that caused it when there are any. */
export const agentRefusal = (reason: string, refusedIds?: readonly string[]): AgentResult<never> =>
  refusedIds?.length ? { ok: false, reason, refusedIds: [...refusedIds] } : { ok: false, reason }

/** The refusal of batch operation `index` (`tool`), with the reason it was refused for. */
export const batchFailure = (index: number, tool: string, reason: string): AgentResult<never> =>
  agentRefusal(batchOperationRefusal(index, tool, reason))

/**
 * The issues of a failed zod parse as one line: `path: message`, joined by `; ` (`fallback` names
 * an issue with no path).
 */
export const zodIssuesText = (
  error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] },
  fallback = 'input',
): string =>
  error.issues.map((issue) => `${issue.path.join('.') || fallback}: ${issue.message}`).join('; ')

/** The optional `documentId` input of a tool: a non-empty id, as `describe` words it. */
export const documentIdInput = (describe: string) => z.string().min(1).optional().describe(describe)

/**
 * The `dryRun` input every edit tool takes (design and PDF). Sent once per edit tool (160 times in
 * a design's `hello`), so keep its text short.
 */
export const dryRunField = z
  .boolean()
  .optional()
  .describe('true: only check; nothing is committed.')

/**
 * `schema` with the `dryRun` field. Every edit operation's input is an object; a schema of another
 * shape is a programming error.
 */
export function withDryRun<S extends ZodType>(
  schema: S,
): ZodType<output<S> & { dryRun?: boolean }> {
  if (!(schema instanceof ZodObject))
    throw new Error('An edit tool input must be an object schema to take dryRun.')
  return schema.safeExtend({ dryRun: dryRunField }) as unknown as ZodType<
    output<S> & { dryRun?: boolean }
  >
}

/** `input` without the `dryRun` field, as the operation's own schema reads it. */
export function withoutDryRun<T>(input: T): T {
  if (!input || typeof input !== 'object' || !('dryRun' in input)) return input
  const { dryRun: _dryRun, ...rest } = input as Record<string, unknown>
  return rest as T
}
