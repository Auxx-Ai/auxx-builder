/**
 * The `agent-tool-call` log line (agent speed): one structured line per tool call, the same shape
 * for the in-app loop and the remote MCP session (the Worker, `server/agent/tool-host.ts`) and the
 * desktop shim (`desktop/agent-shim/relay.ts`). `scripts/agent-usage-report.mjs` reads them beside
 * TB-0's `agent-usage-step` and `agent-usage-turn` lines. The lines are the store: nothing per tool
 * is kept in D1.
 *
 * Metadata only (AT6): names, outcomes, sizes and times; never inputs, results or document
 * content.
 *
 * Imports nothing, so the Worker, the app and the desktop shim (run by Node as it is) share it.
 */

export const TOOL_CALL_PREFIX = 'agent-tool-call'

/** The line's shape; raised when a field changes meaning (a new optional field does not). */
export const TOOL_CALL_LINE_VERSION = 1

/** Where the call came from. */
export type ToolCallSurface = 'in-app' | 'mcp' | 'desktop'

/**
 * Why a call did not answer `ok`: `refused` (the tool, the host or the loop said no: bad input,
 * a viewer, no document, an approval missing), `failed` (it threw, or the transport broke),
 * `timeout` (no answer in time, or never started behind a busy tab).
 */
export type ToolCallError = 'refused' | 'failed' | 'timeout'

export interface ToolCallLine {
  v: typeof TOOL_CALL_LINE_VERSION
  surface: ToolCallSurface
  /** The tool that ran: for a gateway call (`call_document_tool`) the tool it named. */
  tool: string
  /** Reached through `call_document_tool`. */
  viaGateway: boolean
  ok: boolean
  /** Absent when `ok`. */
  error?: ToolCallError
  /** From the call to its answer, as this surface saw it (a relay's round trip included). */
  durationMs: number
  /**
   * Time spent behind other calls before this one started (the registry's `onCall`), or null
   * when this surface cannot see it (a call relayed to a tab).
   */
  queueWaitMs: number | null
  /** The answer's characters as the client reads them, and estimated tokens (4 characters each). */
  chars: number
  tokens: number
  /** Pictures in the answer (counted, not measured). */
  pictures?: number
  /** The call was a dry run (`dryRun: true` in its input). */
  dryRun: boolean
  /** The document kind it ran on (`design`, `pdf`, `estimate`, `cost-book`), null when unknown. */
  documentKind: string | null
  /** In-app: the conversation, the run (its user message or sub-agent run), the agent and step. */
  conversation?: string
  run?: string
  agent?: string
  step?: number
  /** MCP and desktop: the connection's session. */
  session?: string
  /** A call outside the answer budget (the virtual shell's `export_rows` chunks). */
  unbudgeted?: true
  /** Epoch milliseconds when it settled. */
  at: number
}

/** The gateway tool that runs a document tool by name (`server/mcp/gateway-tools.ts`). */
const GATEWAY_CALL = 'call_document_tool'

const fieldsOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}

/**
 * What a call of `name` with `input` runs: the tool, whether through the gateway, and whether as a
 * dry run. Reads only the tool name and the `dryRun` flag of the input.
 */
export function toolCallTarget(
  name: string,
  input: unknown,
): { tool: string; viaGateway: boolean; dryRun: boolean } {
  const fields = fieldsOf(input)
  if (name === GATEWAY_CALL && typeof fields.tool === 'string' && fields.tool) {
    return { tool: fields.tool, viaGateway: true, dryRun: fieldsOf(fields.input).dryRun === true }
  }
  return { tool: name, viaGateway: false, dryRun: fields.dryRun === true }
}

/** Refusal texts that mean the call got no answer in time (`server/rooms/*`, `call-lanes.ts`). */
const TIMEOUT_TEXT = /did not answer|was busy with other agent calls/

/** The error class of a refused answer's text: `timeout` or `refused`. */
export function refusalClass(text: string): Exclude<ToolCallError, 'failed'> {
  return TIMEOUT_TEXT.test(text) ? 'timeout' : 'refused'
}

/** An MCP `CallToolResult`'s size and outcome, read without keeping its content. */
export function callToolResultFacts(result: unknown): {
  ok: boolean
  error?: Exclude<ToolCallError, 'failed'>
  chars: number
  pictures: number
} {
  const content = Array.isArray(fieldsOf(result).content)
    ? (fieldsOf(result).content as unknown[])
    : []
  let chars = 0
  let pictures = 0
  let firstText: string | null = null
  for (const item of content) {
    const part = fieldsOf(item)
    if (part.type === 'text' && typeof part.text === 'string') {
      chars += part.text.length
      firstText ??= part.text
    } else if (part.type === 'image') pictures++
  }
  if (fieldsOf(result).isError === true)
    return { ok: false, error: refusalClass(firstText ?? ''), chars, pictures }
  return { ok: true, chars, pictures }
}

/** The line, with its version, the estimated tokens and the time it settled. */
export function toolCallLine(
  fields: Omit<ToolCallLine, 'v' | 'tokens' | 'at' | 'pictures'> & {
    pictures?: number
    at?: number
  },
): ToolCallLine {
  const { pictures, at, ...rest } = fields
  return {
    v: TOOL_CALL_LINE_VERSION,
    ...rest,
    durationMs: Math.max(0, Math.round(rest.durationMs)),
    queueWaitMs: rest.queueWaitMs === null ? null : Math.max(0, Math.round(rest.queueWaitMs)),
    tokens: Math.ceil(rest.chars / 4),
    ...(pictures ? { pictures } : {}),
    at: at ?? Date.now(),
  }
}

/** The line as the log holds it: the prefix, a space, the JSON. */
export function formatToolCallLine(line: ToolCallLine): string {
  return `${TOOL_CALL_PREFIX} ${JSON.stringify(line)}`
}
