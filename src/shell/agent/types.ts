/**
 * The Agent panel's contract with what runs the agent (in-app agent plan): the panel draws what
 * these types say and calls back through them; it never talks to a model or a server itself.
 *
 * - **`AgentHost`**: installed once per tab (`installAgentHost`, `./host.ts`). Its `availability`
 *   says whether the panel exists at all (IA25: off, setup, ready); its `transport` holds the
 *   person's conversations; `openSettings` goes to an AI agents page.
 * - **`AgentTransport`** (IA-3 satisfies it over `useAgentChat` from `@cloudflare/ai-chat/react`
 *   and the conversation list in D1): lists conversations per project (IA20), creates them, and
 *   hands out one live `AgentConversation` per conversation.
 * - **`AgentConversation`**: an external store (`getSnapshot` / `subscribe`, the
 *   `useSyncExternalStore` shape) of one conversation's messages and run state, plus the person's
 *   moves (send, stop, answer a "Needs your OK" card, continue after a pause, undo a tool call).
 *   It lives outside React, so a conversation streams on while the panel is closed or moved.
 *
 * Message parts follow the AI SDK's `UIMessage` parts closely (text, tool calls with their states,
 * approval requests), so the adapter is a mapping, not a translation.
 */
import type { AgentBoardRow } from './chat-wire'

/** A value outside React that the panel reads with `useSyncExternalStore`. */
export interface AgentExternal<T> {
  get(): T
  subscribe(listener: () => void): () => void
}

/** Who pays for a model's tokens (IA8): the organization's key or the person's own. */
export type AgentKeySource = 'org' | 'user'

/** How well a model did in the evaluation (IA6, IA15). */
export type AgentModelLabel = 'recommended' | 'works' | 'untested'

export interface AgentModel {
  id: string
  /** "Claude Sonnet 5.5". */
  label: string
  provider: string
  quality: AgentModelLabel
}

/** One group of the model picker (IA8): "Acme Builders" (the organization's key), "Your keys". */
export interface AgentModelGroup {
  source: AgentKeySource
  label: string
  models: readonly AgentModel[]
}

/**
 * Whether the Agent panel exists for this person here (IA17, IA25):
 *
 * - `off`: the organization's In-app agent switch is off, or there is no cloud account (production
 *   web today, the Shopify embed). No rail button, menu bar button, chord, View › Agent or
 *   right-click entry anywhere.
 * - `setup`: on, but no usable key. The panel opens on a setup screen.
 * - `ready`: the panel works.
 */
export type AgentAvailability =
  | { state: 'off' }
  | {
      state: 'setup'
      organization: string
      /** An admin or owner of the organization: offered Add a key (the organization page). */
      admin: boolean
      /** "Members may use their own keys" is on: offered Add your own key (You › AI agents). */
      ownKeysAllowed: boolean
      /** The person's id (the floating window's position is remembered per person). */
      personId?: string
    }
  | {
      state: 'ready'
      organization: string
      personId: string
      /** An admin or owner of the organization: AI settings opens the organization's page. */
      admin: boolean
      models: readonly AgentModelGroup[]
      /** The organization's default model (IA18), else the strongest recommended one. */
      defaultModelId: string
      /** This month's approximate spend against the person's cap (IA14, IA18), in dollars. */
      month?: { spent: number; cap: number | null }
    }

/** The AI agents pages the setup screen links to (IA18, IA24). */
export type AgentSettingsPage = 'organization' | 'you'

/**
 * What a conversation may do (IA12): Edit runs edits in the active document, Full also deletes,
 * merges, restores and edits other documents without asking, Ask only reads.
 */
export type AgentMode = 'edit' | 'ask' | 'full'

/**
 * A chip above the composer (IA10): something sent with the next message as context. `document`
 * and `selection` come from the shell and the apps; `view-picture` from 📷; `file` from attach;
 * `mention` from "@".
 */
export interface AgentContextChip {
  id: string
  kind: 'document' | 'page' | 'selection' | 'view-picture' | 'file' | 'mention'
  /** "S-201 p.3", "3 markups". */
  label: string
  /** What the agent gets (ids, document address); opaque to the panel. */
  data?: unknown
}

/** A file attached with 📎, sent with the next message. */
export interface AgentAttachment {
  id: string
  name: string
  type: string
  size: number
  /** Read by the transport when the message is sent. */
  file?: Blob
}

/** Where "Show on canvas" goes: a document and the items in it (IA-5's "Show me"). */
export interface AgentCanvasTarget {
  documentId: string
  ids: readonly string[]
  pageId?: string
}

/** A takeoff guide as a read names it: the Using guides strip's chip. */
export interface AgentGuideRef {
  /** "concrete". */
  discipline: string
  /** The guide's name ("Concrete – high-rise"); the discipline in words when no read named it. */
  name: string
  /** The workspace guide's id; absent for an Auxx starter (nothing to open). */
  guideId?: string
  /** The guide's version (the workspace guide's, else the starter's). */
  version?: number
  /** How many entries the project changes (adds, edits or switches off). */
  projectChanges?: number
}

/** A guide entry a read names. */
export interface AgentGuideEntryRef {
  id: string
  title: string
  discipline: string
}

/** A checklist item a call resolved (`resolve_checklist_item`). */
export interface AgentChecklistRef {
  /** `<discipline>:<entryId>`. */
  itemId: string
  title: string
  discipline: string
  status: string
}

/**
 * What a tool call read of the takeoff guides (PG15): a guide's index (`get_takeoff_guide`), full
 * entries (`get_guide_entries`), the `guide` block of another tool's result, or a checklist item
 * resolved. Read from the call's answer when the part is mapped.
 */
export type AgentGuideRead =
  | { kind: 'index'; guides: readonly AgentGuideRef[] }
  | { kind: 'entries'; entries: readonly AgentGuideEntryRef[] }
  | { kind: 'block'; entries: readonly AgentGuideEntryRef[]; more?: number }
  | {
      kind: 'checklist'
      item: AgentChecklistRef
      /** The other items one `resolve_checklist_item { items }` call resolved, in order. */
      others?: readonly AgentChecklistRef[]
    }

/** One piece of a message (AI SDK `UIMessage` parts, as the panel draws them). */
export type AgentPart =
  | { type: 'text'; text: string }
  | {
      /** A tool call (`tool-*` parts): a card with its name and one line of result. */
      type: 'tool'
      id: string
      /** The tool's name ("create_measurement"). */
      tool: string
      state: 'running' | 'done' | 'failed' | 'undone'
      /** One line in plain words: what it found or did, or why it failed (never raw JSON). */
      summary?: string
      /**
       * How the edit is taken back: `undo` (one undo step in an open tab) or `revert` (a revision
       * written headless, `revert_agent_edits`); absent: a read, nothing to take back.
       */
      undo?: 'undo' | 'revert'
      target?: AgentCanvasTarget
      /** The call's raw input and answer, pretty-printed and cut short, behind "Details". */
      details?: { input?: string; output?: string }
      /** PG15: what the call read of the takeoff guides or resolved of the checklist (`./guide-reads.ts`). */
      guide?: AgentGuideRead
    }
  | {
      /** "Needs your OK" (IA12; the AI SDK's `approval-requested` tool state). */
      type: 'approval'
      id: string
      /** "Delete pages 12–14". */
      title: string
      /** The tool's dry run, else the planned calls, one line each. */
      preview: readonly string[]
      state: 'pending' | 'approved' | 'cancelled'
    }
  | {
      /** A run stopped at a budget: "Paused at 60 steps · ~$1.80 so far". */
      type: 'pause'
      id: string
      reason: 'steps' | 'tokens' | 'spend'
      steps: number
      /** Approximate dollars spent by the run so far. */
      cost: number
      /** TB-8, `spend`: the run's spending cap and what it spent against it (since a Continue). */
      limit?: number
      spent?: number
      state: 'pending' | 'continued' | 'stopped'
    }
  | {
      /**
       * A hand-off to a sub-agent (IA16): its own run with its own stream, nested and collapsible
       * under the call that started it. Its "Needs your OK" cards follow it as `approval` parts.
       */
      type: 'subagent'
      /** The hand-off call's id. */
      id: string
      /** "Concrete", "Doors on L2". */
      label: string
      state: 'running' | 'done' | 'failed'
      /** One line of its report, or why it failed. */
      summary?: string
      steps?: number
      /** Approximate dollars it spent (counted in the conversation's cost). */
      cost?: number
      /** Its stream as it came: text and tool cards (nothing to undo from here). */
      parts: readonly AgentPart[]
    }

export interface AgentMessage {
  id: string
  role: 'user' | 'assistant'
  parts: readonly AgentPart[]
  /** The chips sent with a person's message. */
  context?: readonly AgentContextChip[]
}

/**
 * A conversation's run: `idle` (nothing going), `submitted` (sent, nothing back yet), `streaming`
 * (the agent is answering or calling tools), `waiting` (on a "Needs your OK" card), `paused` (at a
 * budget), `error`.
 */
export type AgentRunStatus = 'idle' | 'submitted' | 'streaming' | 'waiting' | 'paused' | 'error'

export interface AgentConversationState {
  id: string
  title: string
  messages: readonly AgentMessage[]
  status: AgentRunStatus
  error?: string
  mode: AgentMode
  /** The chosen model (IA8: per conversation); null: the default. */
  modelId: string | null
  /** The conversation's approximate cost so far, in dollars (IA14); null until it is known. */
  cost: number | null
  /** The board of an estimate done by a team of sub-agents; absent or empty: none. */
  board?: readonly AgentBoardRow[]
}

/** A row of the conversation list (IA20). */
export interface AgentConversationSummary {
  id: string
  title: string
  /** The project the conversation belongs to; null: a loose conversation. */
  projectId: string | null
  /** The document it started on. */
  documentName?: string
  /** `running` covers background runs after the tab closed (IA3). */
  state: 'running' | 'waiting' | 'paused' | 'done'
  /** ISO time of the last message. */
  updatedAt: string
}

/** Which conversations the list shows (IA20). */
export type AgentConversationScope =
  | { kind: 'project'; projectId: string }
  | { kind: 'loose' }
  | { kind: 'all' }

/** The live handle of one conversation. */
export interface AgentConversation {
  readonly id: string
  getSnapshot(): AgentConversationState
  subscribe(listener: () => void): () => void
  send(message: {
    text: string
    context: readonly AgentContextChip[]
    attachments: readonly AgentAttachment[]
  }): void
  /** Stops the run at its next step. */
  stop(): void
  setMode(mode: AgentMode): void
  setModel(modelId: string): void
  /** A "Needs your OK" card's Run (`true`) or Cancel. */
  answer(approvalId: string, run: boolean): void
  /** A pause card's Continue (`true`) or Stop. */
  resume(pauseId: string, go: boolean): void
  /** A tool card's Undo or Revert. */
  undo(toolCallId: string): void
}

export interface AgentTransport {
  /** The person's conversations in `scope`, newest first; null while loading. */
  conversations(
    scope: AgentConversationScope,
  ): AgentExternal<readonly AgentConversationSummary[] | null>
  /** Whether any of the person's runs is going (the rail's dot), background runs included. */
  running: AgentExternal<boolean>
  create(input: {
    projectId: string | null
    documentId: string | null
    documentName?: string
    mode: AgentMode
    modelId: string | null
  }): Promise<AgentConversationSummary>
  /** The live conversation; the same handle for the same id while the tab lives. */
  open(conversationId: string): AgentConversation
  /** Deletes the person's conversations `ids` (their messages too, IA21) and drops them from the lists. */
  delete(ids: readonly string[]): Promise<void>
}

export interface AgentHost {
  availability: AgentExternal<AgentAvailability>
  transport: AgentTransport
  openSettings(page: AgentSettingsPage): void
}
