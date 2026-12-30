/**
 * The agent tool contract, shared by every transport (`window.auxx`, the desktop MCP endpoint,
 * WebMCP) and both document kinds. `src/agent/core` imports nothing of the design or PDF app
 * (`agent-core-neutral` in `pnpm boundaries`), so the PDF app can lend its host without loading
 * design code.
 */
import type { ZodType } from 'zod'
import type { AgentNeed } from './needs'

/**
 * The kinds of document an agent can work on; a tool names one or `'any'`. Cost books and
 * estimates since `ES-S4`, so their cloud documents get rooms; the Estimator lends their tools
 * when it has an app (`ES-1`).
 */
export type AgentDocumentKind = 'design' | 'pdf' | 'cost-book' | 'estimate'

/**
 * What an open document lends the registry while it is open (A2). The design host is
 * `DesignAgentHost` (`src/agent/design/host.ts`), the PDF host `PdfAgentHost`
 * (`src/pdf/agent/host.ts`).
 */
export interface AgentHostBase {
  readonly kind: AgentDocumentKind
  /**
   * Why the open document is view only (a cloud viewer's copy), or null: `runAgentTool` then
   * refuses every `edit` tool with it, while the `read` tools still run. Absent: never view only.
   */
  viewOnly?(): string | null
  /**
   * Whether `documentId` names the open document (its library or cloud id, or another id its tools
   * take for it), so the desktop routes a call naming it to this window (DW12). Absent: only the
   * library id the window reports does.
   */
  names?(documentId: string): boolean
  /**
   * Awaited before each tool call on this document, so the call reads settled derived state (the
   * design app waits for its placed families' evaluations in the worker, FC5). Absent: nothing.
   */
  beforeCall?(): Promise<void>
}

/** A tool's answer: plain JSON, never a thrown error (`runAgentTool` turns those into `ok: false`). */
export type AgentResult<O = unknown> =
  | { ok: true; value: O; undoLabel?: string }
  | { ok: false; reason: string; refusedIds?: string[] }

/** The JSON Schema of a tool's input, generated from its zod schema (`z.toJSONSchema`). */
export type AgentJsonSchema = Record<string, unknown>

/**
 * One agent tool. Write it with `defineAgentTool` (`./define.ts`), which types `run`'s input from
 * the zod schema and generates `inputSchema` once.
 */
export interface AgentTool<
  H extends AgentHostBase | null = AgentHostBase,
  I = unknown,
  O = unknown,
> {
  /** snake_case and stable: `create_wall`. */
  readonly name: string
  readonly title: string
  /** Written for the model: units, frames, what is refused. */
  readonly description: string
  readonly documentKind: AgentDocumentKind | 'any'
  /**
   * False for the few tools that work without an open document (`list_documents`,
   * `open_document`): `run` then gets the host or null. Absent: a document must be open.
   */
  readonly requiresDocument?: false
  /** `edit` tools change the document through the host's `edit` (one undo step per call). */
  readonly effect: 'read' | 'edit'
  /**
   * False for an edit tool that changes the library, not the open document (`import_document`):
   * a view-only open document does not refuse it. Absent: an edit of the open document.
   */
  readonly editsOpenDocument?: false
  /** Validates and parses the input before `run`. */
  readonly input: ZodType<I>
  /** The MCP `inputSchema`. */
  readonly inputSchema: AgentJsonSchema
  /** Old input field names the tool still takes: old name → current name. */
  readonly inputAliases?: Readonly<Record<string, string>>
  /**
   * What the tool may reach beyond its document (H2): a runner that does not provide one refuses
   * the call with them (`needsRefusal`). Absent: the document alone.
   */
  readonly needs?: readonly AgentNeed[]
  /**
   * What only some inputs reach, refused by the tool itself with the need when reached (a read tool
   * naming another document by `documentId`, with no library lent); a runner does not refuse the
   * call for these before it runs.
   */
  readonly optionalNeeds?: readonly AgentNeed[]
  /**
   * A scope of another tool: the registry runs this tool for `tool { scope }` (its `scope` field
   * taken out of the input) and never lists it or runs it by its own name. `undo`'s project and
   * board scopes are `undo_project_edit` and `undo_board_edit` (E5).
   */
  readonly scopeOf?: { readonly tool: string; readonly scope: string }
  run(host: H, input: I): AgentResult<O> | Promise<AgentResult<O>>
}

/** A tool of any host and input, as the registry holds it. */
// biome-ignore lint/suspicious/noExplicitAny: the registry holds tools of every host and input.
export type AnyAgentTool = AgentTool<any, any, unknown>

/** What a transport lists for a tool (`tools()`, MCP `tools/list`). */
export interface AgentToolDescription {
  name: string
  title: string
  description: string
  documentKind: AgentDocumentKind | 'any'
  effect: 'read' | 'edit'
  inputSchema: AgentJsonSchema
  /** What the tool needs beyond its document (H2); absent: nothing. */
  needs?: readonly AgentNeed[]
}

/** Records an edit adds, changes and removes, counted per kind (the design's `changeCounts`, the PDF's `pdfChangeCounts`); `total` counts every entry.. */
export interface AgentChangeCounts {
  created: Record<string, number>
  changed: Record<string, number>
  deleted: Record<string, number>
  total: number
}
