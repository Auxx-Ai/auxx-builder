/**
 * One-click setup of the AI apps that start the desktop app's stdio shim: the configuration files
 * of Claude Desktop, Claude Code and Codex found on this computer, writing the shim's entry into
 * them, and the Claude Desktop extension. `desktop` only (`AgentEndpointHost.clients`).
 */

/** An AI app whose configuration the app can write. */
export type AgentClientApp = 'claude-desktop' | 'claude-code' | 'codex'

/**
 * One configuration file found on this computer (`desktop/main/agent-clients.ts`): where it is,
 * the shim's entry in it now (null: none) and the entry the app would write.
 */
export interface AgentClientFile {
  app: AgentClientApp
  path: string
  /** `path` with the home folder as `~`. */
  displayPath: string
  /** False: the app's folder exists but the file does not yet (writing makes it). */
  exists: boolean
  /** The entry in the file now: JSON under the server's name, or Codex's TOML tables. */
  current: string | null
  next: string
  /** The entry in the file is the one the app would write. */
  upToDate: boolean
  /** Why the file cannot be written (not valid JSON, unreadable); null when it can. */
  error: string | null
}

/**
 * The cloud's remote MCP as an entry (Connect MCP): its name in the AI apps' configuration
 * (`auxx-cloud`, `auxx-cloud-staging`, …) and its URL. Claude Code and Codex only.
 */
export interface AgentRemoteServer {
  name: string
  url: string
}

/** The outcome of writing one file. */
export interface AgentClientWrite {
  path: string
  ok: boolean
  /** The copy of the old file, when there was one. */
  backup?: string | null
  error?: string
}

/** The outcome of making and opening the Claude Desktop extension. */
export interface ClaudeExtensionResult {
  ok: boolean
  /** No app opened the `.mcpb` file, so it was shown in Finder or Explorer instead. */
  revealed?: boolean
  path?: string
  error?: string
}

/**
 * The Claude Desktop extension as Claude Desktop records it (`extensions-installations.json` and
 * `Claude Extensions Settings/<id>.json` beside its configuration; not documented, so read
 * best-effort: nothing readable is "not installed").
 */
export interface ClaudeExtensionStatus {
  installed: boolean
  /** The installed bundle's version. */
  version: string | null
  /** Turned on in Claude Desktop's Settings › Extensions. */
  enabled: boolean
  /** Older than this app (Update in Claude Desktop). */
  outdated: boolean
}

/** What the desktop app offers the settings (`desktop/main/agent-clients.ts` behind it). */
export interface AgentClientSetupHost {
  /**
   * The configuration files of Claude Desktop, Claude Code and Codex on this computer, with the
   * shim's entry; with `remote`, those of Claude Code and Codex with the remote MCP's.
   */
  scan(remote?: AgentRemoteServer): Promise<AgentClientFile[]>
  /** Writes the entry (the shim's, or `remote`'s) into the files named (each one the scan offered). */
  write(paths: readonly string[], remote?: AgentRemoteServer): Promise<AgentClientWrite[]>
  /** Makes the Claude Desktop extension (`.mcpb`) and opens it: Claude Desktop shows its install screen. */
  installClaudeExtension(): Promise<ClaudeExtensionResult>
  /** Whether Claude Desktop has the extension installed. */
  claudeExtensionStatus(): Promise<ClaudeExtensionStatus>
  /** Opens Claude Desktop (its `claude://` link); false when nothing opened it. */
  openClaudeDesktop(): Promise<boolean>
}
