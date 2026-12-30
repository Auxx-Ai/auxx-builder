import { z } from 'zod'
import { fullAppText, PDF_ONLY } from '../../config/app-edition'
import { inAppCoreToolsFor, inAppToolsFor } from './in-app-tools'
import {
  type ListedTool,
  TOOL_GROUP_TEXT,
  TOOL_GROUPS,
  type ToolGroup,
  toolGroup,
} from './tool-groups'
import { searchTools } from './tool-search'
import { documentIdInput } from './define'

/**
 * The document gateway tools, `list_document_tools` and `call_document_tool` (agent documents
 * handoff): their names, inputs and descriptions, and the pure shaping of a tool listing (the
 * overview by group, the search, `tool-search.ts`, names). The cloud MCP runs them in its tool host
 * (`server/agent/tool-host.ts`, which lists them with `READ_RESULT_TOOL` from
 * `server/mcp/gateway-tools.ts`); since `OP-3` the desktop MCP lists and runs the same two
 * (`src/platform/desktop/agent-endpoint-tools.ts`), so both servers list and answer alike.
 */

export const LIST_DOCUMENT_TOOLS = 'list_document_tools'
export const CALL_DOCUMENT_TOOL = 'call_document_tool'

const documentIdField = documentIdInput(
  PDF_ONLY
    ? 'The document (an id from list_documents). Absent: the document open in the window the user is at.'
    : "The document (an id from list_documents). Absent: the session's active document, or, when the session has none, the one document of that kind open in Auxx Builder (in the desktop app's own MCP: the document open in the window the user is at).",
)

/** Tools a search or a group answers in full by default, and at most. */
export const SEARCH_LIMIT = 10
export const SEARCH_LIMIT_MAX = 25

const ALL_TOOL_KINDS = ['design', 'pdf', 'cost-book', 'estimate'] as const
// Typed as every kind, so the callers read one input type in both apps.
const TOOL_KINDS = PDF_ONLY ? (['pdf'] as unknown as typeof ALL_TOOL_KINDS) : ALL_TOOL_KINDS

export const listDocumentToolsInput = z.object({
  documentId: documentIdField,
  // Every kind a tab lends tools for (design, pdf, estimate, cost-book), as described.
  kind: z
    .enum(TOOL_KINDS)
    .optional()
    .describe(
      `Without documentId: the tools of a kind (an open tab's${fullAppText(", else the cloud's")}).`,
    ),
  // Tools found by search.
  query: z
    .string()
    .min(1)
    .max(200)
    .optional()
    .describe(
      'Words for what you want to do ("slab outline", "page scale"): the best tools, in full.',
    ),
  group: z.enum(TOOL_GROUPS).optional().describe('Only the tools of this group, in full.'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(SEARCH_LIMIT_MAX)
    .optional()
    .describe(`How many of a query's or group's tools to give in full (default ${SEARCH_LIMIT}).`),
  names: z
    .array(z.string().min(1))
    .max(100)
    .optional()
    .describe('Only these tools, with their full input schemas.'),
  detail: z
    .boolean()
    .optional()
    .describe('true: every tool with its full description and input schema (large).'),
})

export type ListDocumentToolsInput = z.infer<typeof listDocumentToolsInput>

export const callDocumentToolInput = z.object({
  documentId: documentIdField,
  tool: z.string().min(1).max(64).describe('The tool name, from list_document_tools.'),
  input: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("The tool's input, as its input schema describes it (default {})."),
})

export type CallDocumentToolInput = z.infer<typeof callDocumentToolInput>

export function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const json = z.toJSONSchema(schema, { io: 'input' }) as Record<string, unknown>
  delete json.$schema
  return json
}

/** A gateway tool as both servers list it. */
export interface GatewayTool {
  name: string
  title: string
  description: string
  effect: 'read' | 'edit'
  inputSchema: Record<string, unknown>
}

/** The two document gateway tools, as both MCP servers list them. */
export const DOCUMENT_GATEWAY_TOOLS: readonly GatewayTool[] = [
  {
    name: LIST_DOCUMENT_TOOLS,
    title: 'List document tools',
    description:
      'Finds the tools of a document (' +
      (PDF_ONLY ? 'a PDF' : 'design, PDF, estimate or cost book') +
      '), open in a tab or not. query: words for what you want to do; answers the best matches (limit, default 10) with full descriptions and input schemas. group: the tools of one group in full. names: those tools in full; detail: true: every tool in full (large). With none of these: the groups, each with its count and example names. documentId names the document (added to the session when needed; no window is opened); kind: the tools of a kind when no document is named' +
      fullAppText(" (an open tab's, else as the cloud runs them)") +
      '; absent: the active document.',
    effect: 'read',
    inputSchema: jsonSchema(listDocumentToolsInput),
  },
  {
    name: CALL_DOCUMENT_TOOL,
    title: 'Call document tool',
    description:
      'Runs a tool of a document with its input; find tools with list_document_tools { query }. documentId names the document (added to the session when needed; no window is opened) and settles names two kinds share (get_context, undo, redo, apply_batch); absent: the active document. With the document open in a tab, edits are undo steps there; otherwise the tool runs headless (answers say ranHeadless)' +
      fullAppText(" and revert_agent_edits undoes a cloud document's edits") +
      '. open_document { show: true } opens it for the user to see.',
    // It may run an edit; the tool it runs decides.
    effect: 'edit',
    inputSchema: jsonSchema(callDocumentToolInput),
  },
]

const SUMMARY_LENGTH = 100

/** A description's first sentence (or line), at most `SUMMARY_LENGTH` characters. */
export function oneLine(description: string): string {
  const line = description.split('\n', 1)[0]?.trim() ?? ''
  const sentence = /^(.+?[.!?])(\s|$)/.exec(line)?.[1] ?? line
  return sentence.length > SUMMARY_LENGTH
    ? `${sentence.slice(0, SUMMARY_LENGTH - 1).trimEnd()}…`
    : sentence
}

/** How many tools past a search's `limit` are named (with their summaries) in `more`. */
const MORE = 10
/**
 * The characters a search or group gives in full: past them, matched tools are named in `more`
 * (with `names` to ask for them), so the answer stays under the answer budget
 * (`AGENT_LIMITS.maxAnswerTokens`, about 8k tokens) and is never kept aside for `read_result`.
 */
export const FULL_CHARS = 20_000
/** Example names per group in the overview. */
const EXAMPLES = 3

export interface ListingOptions {
  names?: readonly string[]
  detail?: boolean
  query?: string
  group?: ToolGroup
  limit?: number
  /** The kind the tools are of: places names kinds share (`lock`) and orders the kind's core first. */
  kind?: string | null
}

/**
 * A listing of `tools` for `list_document_tools`:
 *
 * - `names`: only those, with full descriptions and input schemas (unknown names listed apart);
 * - `detail`: every tool in full;
 * - `query` and/or `group`: the tools of the group (all without one) ranked for the query
 *   (`tool-search.ts`; in the kind's order without one), the first `limit` in full (fewer when
 *   their text passes `FULL_CHARS`; always the first) and the next few by name and summary in
 *   `more`, `total` how many matched;
 * - none of these: an overview, compact for a chat's context: per group (`tool-groups.ts`) its
 *   count and a few example names, the kind's most used first.
 *
 * Tools are taken in the kind's in-app order first (its core, then its list), then as given.
 */
export function toolListing(
  given: readonly ListedTool[],
  options: ListingOptions,
): Record<string, unknown> & { detail: boolean } {
  const tools = kindOrder(given, options.kind)
  const full = (tool: ListedTool) => ({
    name: tool.name,
    title: tool.title,
    effect: tool.effect,
    description: tool.description,
    inputSchema: tool.inputSchema,
  })
  const summary = (tool: ListedTool) => ({
    name: tool.name,
    effect: tool.effect,
    summary: oneLine(tool.description),
  })
  const groupOf = (tool: ListedTool) => toolGroup(tool.name, tool.effect, options.kind)
  if (options.names?.length) {
    const wanted = [...new Set(options.names)]
    const known = new Map(tools.map((tool) => [tool.name, tool]))
    const unknown = wanted.filter((name) => !known.has(name))
    return {
      tools: wanted.flatMap((name) => {
        const tool = known.get(name)
        return tool ? [full(tool)] : []
      }),
      ...(unknown.length ? { unknown } : {}),
      detail: true,
    }
  }
  if (options.detail) return { tools: tools.map(full), detail: true }
  const overview = () =>
    TOOL_GROUPS.flatMap((group) => {
      const held = tools.filter((tool) => groupOf(tool) === group)
      return held.length
        ? [
            {
              group,
              about: TOOL_GROUP_TEXT[group],
              count: held.length,
              examples: held.slice(0, EXAMPLES).map((tool) => tool.name),
            },
          ]
        : []
    })
  if (options.query || options.group) {
    const inGroup = options.group ? tools.filter((tool) => groupOf(tool) === options.group) : tools
    const found = options.query
      ? searchTools(inGroup, options.query, options.kind, new Set(inAppToolsFor(options.kind))).map(
          (entry) => entry.tool,
        )
      : inGroup
    const given: ReturnType<typeof full>[] = []
    let chars = 0
    for (const tool of found.slice(0, options.limit ?? SEARCH_LIMIT)) {
      const entry = full(tool)
      chars += JSON.stringify(entry).length
      if (given.length && chars > FULL_CHARS) break
      given.push(entry)
    }
    const more = found.slice(given.length, given.length + MORE)
    return {
      ...(options.query ? { query: options.query } : {}),
      ...(options.group ? { group: options.group } : {}),
      total: found.length,
      tools: given,
      ...(more.length ? { more: more.map(summary) } : {}),
      ...(found.length
        ? {}
        : {
            hint: 'No tool matches: try other words or a group of these.',
            groups: overview(),
          }),
      detail: true,
    }
  }
  return { total: tools.length, groups: overview(), detail: false }
}

/** `tools` with the kind's in-app tools first, in their order (core, then list), then as given. */
function kindOrder(tools: readonly ListedTool[], kind: string | null | undefined): ListedTool[] {
  const core = inAppCoreToolsFor(kind)
  const listed = inAppToolsFor(kind)
  const rank = (name: string) => {
    const inCore = core.indexOf(name)
    if (inCore >= 0) return inCore
    const inList = listed.indexOf(name)
    return inList >= 0 ? core.length + inList : Number.POSITIVE_INFINITY
  }
  return tools
    .map((tool, index) => ({ tool, index, rank: rank(tool.name) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.tool)
}
