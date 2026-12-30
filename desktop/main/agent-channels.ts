/**
 * The IPC channels of AG-3, shared by the main process (`agent-ipc.ts`) and the preload. `request`
 * channels go from main to the renderer with a request id and are answered on `answer`; `invoke`
 * channels answer; `send` channels go from the renderer without an answer; `event` channels go from
 * main to the renderer.
 */
export const AGENT_CHANNELS = Object.freeze({
  /** request: the renderer's tool list. */
  listTools: 'auxx:agent:list-tools',
  /** request: one tool call, answered by `runAgentTool`. */
  call: 'auxx:agent:call',
  /** request: may this client control the app for this session? */
  consent: 'auxx:agent:consent',
  /** request (`documentId`): does this window's open document answer to that id? (DW12) */
  holds: 'auxx:agent:holds',
  /** send: the answer to a request (`requestId`, value). */
  answer: 'auxx:agent:answer',
  /** send: the renderer answers requests (or stops, with `false`). */
  listen: 'auxx:agent:listen',
  /** send: the renderer's tool list changed. */
  toolsChanged: 'auxx:agent:tools-changed',
  /** invoke: "Allow AI agents" changed. */
  setEnabled: 'auxx:agent:set-enabled',
  /** invoke */
  status: 'auxx:agent:status',
  /** event: the connection status changed. */
  statusChanged: 'auxx:agent:status-changed',
  /** invoke: ends one session or all. */
  disconnect: 'auxx:agent:disconnect',
  /** invoke: allows the client of a session the user refused. */
  allow: 'auxx:agent:allow',
  /** invoke: how a client starts the stdio shim. */
  configuration: 'auxx:agent:configuration',
  // One-click setup of the AI apps.
  /**
   * invoke (`DesktopAgentRemoteServer?`): the AI apps' configuration files on this computer
   * (`DesktopAgentClientFile[]`), with the shim's entry or the remote MCP's.
   */
  clientsScan: 'auxx:agent:clients-scan',
  /** invoke (`string[]`, `DesktopAgentRemoteServer?`): writes the entry into those files. */
  clientsWrite: 'auxx:agent:clients-write',
  /** invoke: makes the Claude Desktop extension (`.mcpb`) and opens it. */
  clientsClaudeExtension: 'auxx:agent:clients-claude-extension',
  /** invoke: whether Claude Desktop has the extension installed (`DesktopClaudeExtensionStatus`). */
  clientsClaudeExtensionStatus: 'auxx:agent:clients-claude-extension-status',
  /** invoke: opens Claude Desktop. */
  clientsOpenClaude: 'auxx:agent:clients-open-claude',
  // Document windows: one renderer joins the person's user room for agents.
  /** send (bool): the renderer offers to host the user room (or withdraws, with `false`). */
  roomCandidate: 'auxx:agent:room-candidate',
  /** event (bool): this renderer hosts the user room now (or no longer). */
  roomHost: 'auxx:agent:room-host',
  /** event (`DesktopWindowOpenDocument[]`, to the host): what the other windows have open. */
  roomOthers: 'auxx:agent:room-others',
  /**
   * invoke (`{ libraryId, call }`, from the host): runs a relayed user room call in the window
   * holding the document; answers its result, or null when no other window serves it.
   */
  roomForward: 'auxx:agent:room-forward',
  /** request (`call`): a user room call the host forwarded, answered on `answer`. */
  roomCall: 'auxx:agent:room-call',
  /** send (bool): the renderer answers `roomCall` requests (or stops). */
  roomServe: 'auxx:agent:room-serve',
  /** send (`string[]`, from the host): the remote clients connected through the user room. */
  roomClients: 'auxx:agent:room-clients',
  /** event (`string[]`, to the other windows): the host's remote clients, for the chip. */
  roomClientsChanged: 'auxx:agent:room-clients-changed',
} as const)

/** A request from main to the renderer. */
export interface AgentRendererRequest {
  requestId: string
  name?: string
  input?: unknown
  clientId?: string
  clientName?: string
  /** `roomCall`: the forwarded user room call. */
  call?: unknown
  /** `holds`: the document id asked about. */
  documentId?: string
  /** `call`: the window holds the call's document (OP2: never the in-app runner's then). */
  held?: boolean
}
