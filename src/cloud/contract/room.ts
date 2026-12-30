import { z } from 'zod'

/**
 * The `DocumentRoom` WebSocket protocol: how an app tab that has a cloud document open lends its
 * agent tools to remote MCP clients.
 *
 * A tab with "Allow AI agents" on opens `GET /v1/documents/<documentId>/room` as a WebSocket
 * (session cookie, or `Authorization: Bearer` where the client can set headers). Every message is
 * one JSON text frame; the text frame `ping` is answered `pong` without waking the room.
 *
 * 1. The room sends `welcome` with the tab's id.
 * 2. The tab sends `hello` with the open document's kind and the registry's tools for that kind
 *    (`describeAgentTools()` of `src/agent/core`, without `list_documents` and `open_document`,
 *    which the Worker answers itself), and whether the tab has focus.
 * 3. The tab sends `focus` whenever it gains focus (window focus or becoming visible), and
 *    `tools` whenever its tool list changes (another document kind, a registry change).
 * 4. The room sends `call` for an MCP tool call; the tab runs it through `runAgentTool` (its
 *    consent and "Allow AI agents" rules apply unchanged) and answers `result` with the same
 *    `callId`. Calls go to the most recently focused tab of the person who granted the MCP client
 *    access; a call not answered within the timeout is refused and the room sends `cancel`.
 *
 * Messages the room cannot parse are answered with `error` and otherwise ignored.
 */

/** Raised when a message changes incompatibly; the room closes a tab speaking another version. */
export const ROOM_PROTOCOL_VERSION = 1

/** Close code the room uses for a tab that sent an unsupported protocol version. */
export const ROOM_CLOSE_UNSUPPORTED = 4000

/**
 * The document kinds whose tools a tab lends (the agent registry's kinds); cost books and
 * estimates since `ES-S4`, for the Estimator's tools.
 */
export const roomDocumentKindSchema = z.enum(['design', 'pdf', 'cost-book', 'estimate'])

export type RoomDocumentKind = z.infer<typeof roomDocumentKindSchema>

/** One agent tool as the tab lists it (the registry's `AgentToolDescription`). */
export const roomToolSchema = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
  title: z.string().max(200),
  description: z.string().max(8000),
  effect: z.enum(['read', 'edit']),
  /** The tool's JSON Schema (`type: 'object'`), the MCP `inputSchema`. */
  inputSchema: z.record(z.string(), z.unknown()),
})

export type RoomTool = z.infer<typeof roomToolSchema>

/**
 * How the registry that ran a call timed it (the registry's `AgentCallTiming`), in milliseconds:
 * its wait in the call queue and its run. Metadata only, for the Worker's `agent-tool-call` line;
 * never shown to the model. Optional: older tabs send none.
 */
export const roomCallTimingSchema = z.object({
  queueWaitMs: z.number().nonnegative(),
  durationMs: z.number().nonnegative(),
})

export type RoomCallTiming = z.infer<typeof roomCallTimingSchema>

/** The registry's `AgentResult`: plain JSON, a refusal as `ok: false`. */
export const roomToolResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    value: z.unknown(),
    undoLabel: z.string().optional(),
    timing: roomCallTimingSchema.optional(),
  }),
  z.object({
    ok: z.literal(false),
    reason: z.string(),
    refusedIds: z.array(z.string()).optional(),
    timing: roomCallTimingSchema.optional(),
  }),
])

export type RoomToolResult = z.infer<typeof roomToolResultSchema>

const toolsSchema = z.array(roomToolSchema).max(1000)

/** Messages from a tab to the room. */
export const tabMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hello'),
    protocol: z.number().int(),
    documentKind: roomDocumentKindSchema,
    tools: toolsSchema,
    /** The tab has focus now (the document's window is focused and visible). */
    focused: z.boolean(),
  }),
  z.object({ type: z.literal('tools'), documentKind: roomDocumentKindSchema, tools: toolsSchema }),
  z.object({ type: z.literal('focus') }),
  z.object({ type: z.literal('result'), callId: z.string(), result: roomToolResultSchema }),
])

export type TabMessage = z.infer<typeof tabMessageSchema>

/** Who is calling, for the app's consent ("Claude wants to control Auxx Builder"). */
const roomClientSchema = z.object({
  /** The MCP client's name as the person saw it on the consent page. */
  name: z.string(),
  /** The `agent_grant` id; consent may be remembered per grant for the app session. */
  grantId: z.string(),
})

/** Messages from the room to a tab. */
export const roomMessageSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('welcome'), protocol: z.number().int(), tabId: z.string() }),
  z.object({
    type: z.literal('call'),
    callId: z.string(),
    tool: z.string(),
    input: z.unknown(),
    client: roomClientSchema,
  }),
  /** The call timed out or its MCP request ended; a late `result` is ignored. */
  z.object({ type: z.literal('cancel'), callId: z.string(), reason: z.string() }),
  z.object({ type: z.literal('error'), reason: z.string() }),
])

export type RoomMessage = z.infer<typeof roomMessageSchema>

/** A room ticket lasts this long and opens one WebSocket. */
export const ROOM_TICKET_TTL_MS = 60 * 1000

/**
 * `POST /v1/documents/<documentId>/room-ticket`: for a client that cannot send its session with a
 * WebSocket (a browser page keeping a bearer token, the desktop app), a one-use ticket for `GET
 * /v1/documents/<documentId>/room?ticket=<ticket>`, good for `ROOM_TICKET_TTL_MS`. The same checks
 * as the room (a member, the document not in Trash, agent access on) answer it.
 */
export const roomTicketResponseSchema = z.object({
  ticket: z.string(),
  /** ISO 8601. */
  expiresAt: z.string(),
})

export type RoomTicketResponse = z.infer<typeof roomTicketResponseSchema>
