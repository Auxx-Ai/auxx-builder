/**
 * What an `AgentChat` conversation and the Agent panel exchange outside the AI SDK's own chat
 * protocol (in-app agent plan, `IA-4` wiring): the conversation's synced state, the panel's moves
 * as socket frames, and the hand-off tool's name. One source for both ends: the Worker
 * (`server/agent/agent-chat.ts`, `sub-agents.ts`) and the panel's cloud host (`./cloud-host.tsx`,
 * `./cloud-mapping.ts`) import it, as `./context-wire.ts` for the turn body.
 *
 * Types and constants only: nothing here may import the Worker or React.
 */

/** A sub-agent's "Needs your OK" card in the conversation (IA16, IA12). */
export interface AgentSubApproval {
  /** The conversation's `hand_off` call the card belongs to. */
  toolCallId: string
  /** The sub-agent's name ("Concrete"). */
  label: string
  title: string
  preview: string[]
  state: 'pending' | 'approved' | 'cancelled'
}

/**
 * One task of the conversation's board (agent token budget): an estimate done by a team of
 * sub-agents, as the panel lists it. The results stay on the Worker (`server/agent/board.ts`).
 */
export interface AgentBoardRow {
  /** `T7`. */
  id: string
  /** `indexer`, `takeoff`, `takeoff-simple`, `checker`, `spec-reader`, `pricer`. */
  role: string
  /** null: not one discipline's (an indexer task). */
  discipline: string | null
  title: string
  /** Its sheets and documents in one line (S-202 in doc-1). */
  scope: string
  status: 'planned' | 'running' | 'done' | 'failed' | 'stopped'
  steps: number
  /** Approximate dollars its runs spent. */
  cost: number
}

/** The conversation's state, synced to every connected tab (the agents state protocol). */
export interface AgentChatState {
  title: string
  /** Approximate dollars spent by the conversation (IA14). */
  cost: number
  run: 'idle' | 'running' | 'waiting' | 'paused'
  /** Pause cards by id and how they ended. */
  pauses: Record<string, 'pending' | 'continued' | 'stopped'>
  /** Tool calls the person undid. */
  undone: string[]
  /**
   * "Needs your OK" cards by tool call id (IA12): the title and the preview. The chat's stored
   * tool part keeps only the approval's id, so the card's text travels here.
   */
  approvals: Record<string, { title: string; preview: string[] }>
  /** A sub-agent's "Needs your OK" cards by card id (`subAgentApprovalId`). */
  subApprovals: Record<string, AgentSubApproval>
  /** The board's tasks; absent in a state saved before it. */
  board?: AgentBoardRow[]
}

export const EMPTY_AGENT_CHAT_STATE: AgentChatState = {
  title: '',
  cost: 0,
  run: 'idle',
  pauses: {},
  undone: [],
  approvals: {},
  subApprovals: {},
  board: [],
}

/** The conversation's tool that hands work to a sub-agent (IA16). */
export const HAND_OFF_TOOL = 'hand_off'

/** A sub-agent card's id: its `hand_off` call and the child's own call. */
export const subAgentApprovalId = (handOffCallId: string, childCallId: string) =>
  `sub:${handOffCallId}:${childCallId}`

/** A sub-agent card's id, told apart from the AI SDK's approval ids by its prefix. */
export const isSubAgentApproval = (id: string) => id.startsWith('sub:')

/** The frames' `type`: anything else on the socket is the chat library's. */
export const AGENT_FRAME_TYPE = 'auxx_agent'

/** The panel's moves outside the chat protocol, sent as JSON on the conversation's socket. */
export type AgentPanelFrame =
  /** A pause card's Continue (`go`) or Stop (IA14). */
  | { type: typeof AGENT_FRAME_TYPE; action: 'resume'; pauseId: string; go: boolean }
  /** A tool card's Undo or Revert. */
  | { type: typeof AGENT_FRAME_TYPE; action: 'undo'; toolCallId: string }
  /** A sub-agent card's Run or Cancel (IA16). */
  | { type: typeof AGENT_FRAME_TYPE; action: 'sub-approval'; approvalId: string; run: boolean }

export const agentPanelFrame = (frame: AgentPanelFrame): string => JSON.stringify(frame)
