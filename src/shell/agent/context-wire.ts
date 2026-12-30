/**
 * The in-app agent's per-turn wire format: what the panel's transport sends with every chat request
 * as the request body (`useAgentChat`'s `body`, read by `AgentChat.onChatMessage` as
 * `options.body`), and the one place both ends read it from: the Worker
 * (`server/agent/agent-chat.ts`) parses it with `agentTurnBodySchema`, the browser builds it in
 * `./cloud-host.tsx` from the conversation's mode and model, the shell's ambient context
 * (`setAgentContextSource`, filled by the apps in `IA-5`) and the chips sent with the message.
 *
 * Small on purpose (IA10): ids, kinds and one line each; bigger things go through tools
 * (`get_context`, `render_view`, `render_page`). The Worker frames all of it as data the person
 * attached, never as instructions (IA13), and puts it in the turn's last user message, so the
 * cacheable prefix (system prompt and tools) never changes with it (IA14).
 */
import { z } from 'zod'

/** At most this many characters of one line (labels, selection lines). */
export const AGENT_CONTEXT_LINE = 200
/** At most this many selected items are sent (the rest are counted). */
export const AGENT_CONTEXT_MAX_SELECTION = 50
/** At most this many chips per message. */
export const AGENT_CONTEXT_MAX_CHIPS = 20
/** A chip's `data`, as JSON, at most this many characters (larger data goes through tools). */
export const AGENT_CONTEXT_MAX_CHIP_DATA = 4000

const line = z.string().max(AGENT_CONTEXT_LINE)

/** The document the person is looking at: its agent address (`org:<id>`, `local:<…>`). */
export const agentContextDocumentSchema = z.object({
  /** The document address the tools take as `documentId`. */
  id: z.string().max(300),
  name: line.optional(),
  /** `design`, `pdf`, `estimate`, `cost-book`, `guide`. */
  kind: z.string().max(40).optional(),
})

/** One selected item: id, kind and a one-line description ("Wall W12, 4.2 m"). */
export const agentContextItemSchema = z.object({
  id: z.string().max(200),
  kind: z.string().max(60).optional(),
  line: line.optional(),
})

/**
 * The shell's ambient context (IA10): what the person has in front of them now. Every field is
 * optional; an app fills what it knows.
 */
export const agentAmbientContextSchema = z.object({
  /** The active app: `design`, `pdf`, `estimator`, `guide`. */
  app: z.string().max(40).optional(),
  document: agentContextDocumentSchema.optional(),
  /** The view, sheet or tab shown. */
  view: line.optional(),
  /** The current page or level ("p.3", "Level 2"). */
  page: line.optional(),
  /**
   * On a project's Sheets tab, the page's register sheet and the sheet file it is drawn from (the
   * address read tools take as `documentId`, with `pageId`).
   */
  pageRef: z
    .object({
      sheetId: z.string().max(200).optional(),
      documentId: z.string().max(300),
      pageId: z.string().max(200),
    })
    .optional(),
  selection: z
    .object({
      items: z.array(agentContextItemSchema).max(AGENT_CONTEXT_MAX_SELECTION),
      /** How many were selected in all (more than `items` when cut). */
      total: z.number().int().nonnegative(),
    })
    .optional(),
  project: z
    .object({
      id: z.string().max(200),
      name: line.optional(),
      /** Member names, one line each. */
      members: z.array(line).max(50).optional(),
    })
    .optional(),
  /** The takeoff phase the PDF app or the Estimator is in ("Setup", "Takeoff", "Pricing"). */
  takeoffPhase: line.optional(),
})

export type AgentAmbientContext = z.infer<typeof agentAmbientContextSchema>

/** A chip sent with the message (`AgentContextChip` without its local id). */
export const agentWireChipSchema = z.object({
  kind: z.enum(['document', 'page', 'selection', 'view-picture', 'file', 'mention']),
  label: line,
  /** Opaque to the panel; JSON, at most `AGENT_CONTEXT_MAX_CHIP_DATA` characters. */
  data: z.unknown().optional(),
})

export type AgentWireChip = z.infer<typeof agentWireChipSchema>

/** The body of every chat request of a conversation. */
export const agentTurnBodySchema = z.object({
  /** IA12: `ask` only reads; `full` runs deletions and edits elsewhere without an OK. */
  mode: z.enum(['edit', 'ask', 'full']).default('edit'),
  /** The model picked for the conversation (`<provider>:<model>`); null: the defaults (IA8). */
  model: z.string().max(200).nullable().default(null),
  /** Who pays, when the person picked a group in the model picker (IA8); null: the defaults. */
  keySource: z.enum(['org', 'user']).nullable().default(null),
  /** The ambient context at the time of sending. */
  context: agentAmbientContextSchema.default({}),
  /** The chips sent with the latest user message. */
  chips: z.array(agentWireChipSchema).max(AGENT_CONTEXT_MAX_CHIPS).default([]),
})

export type AgentTurnBody = z.infer<typeof agentTurnBodySchema>

/** Parses a request body leniently: anything invalid falls back to the defaults. */
export function parseAgentTurnBody(body: unknown): AgentTurnBody {
  const parsed = agentTurnBodySchema.safeParse(body ?? {})
  if (parsed.success) return dropLargeChipData(parsed.data)
  const loose = (body ?? {}) as Record<string, unknown>
  const mode = loose.mode === 'ask' || loose.mode === 'full' ? loose.mode : 'edit'
  return agentTurnBodySchema.parse({ mode })
}

function dropLargeChipData(body: AgentTurnBody): AgentTurnBody {
  return {
    ...body,
    chips: body.chips.map((chip) =>
      chip.data !== undefined && JSON.stringify(chip.data).length > AGENT_CONTEXT_MAX_CHIP_DATA
        ? { kind: chip.kind, label: chip.label }
        : chip,
    ),
  }
}

let source: (() => AgentAmbientContext) | null = null

/**
 * Where the transport reads the ambient context when a message is sent (the shell and the apps
 * install it). Returns the uninstall.
 */
export function setAgentContextSource(next: (() => AgentAmbientContext) | null): () => void {
  source = next
  return () => {
    if (source === next) source = null
  }
}

/** The ambient context now (empty without a source, or when the source throws). */
export function agentAmbientContext(): AgentAmbientContext {
  try {
    const value = source?.() ?? {}
    const parsed = agentAmbientContextSchema.safeParse(value)
    return parsed.success ? parsed.data : {}
  } catch {
    return {}
  }
}
