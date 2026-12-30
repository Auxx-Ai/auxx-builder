/**
 * The stdio shim's relay: MCP clients that only start processes (Claude Desktop, Claude Code) talk
 * to the shim over stdio, and it relays every message to the app's Streamable HTTP endpoint named
 * in `agent-endpoint.json`.
 *
 * - While the app is closed with "Allow AI agents" on, the shim starts it in the background
 *   (`startApp`, `launch.ts`; headless document tools H5) and waits for its endpoint, at most
 *   `startWaitMs`. With agents off (no endpoint file, and the saved setting off) it never starts
 *   it, and still answers: `initialize` succeeds, `tools/list` is empty, and every tool call
 *   answers "Auxx Builder is not running".
 * - It connects again on the next message once the endpoint appears (re-reading the file, so a new
 *   port and token after a restart are picked up) and then tells the client the tool list changed.
 *   An endpoint file that does not answer (the app ended without removing it) also starts the app.
 *
 * - Every `tools/call` logs one `agent-tool-call` line on stderr
 *   (`src/agent/core/tool-call-line.ts`): the tool, its outcome, the round trip and the answer's
 *   size, never its input or answer.
 *
 * Kept free of Electron and of the process's own streams so `relay.test.ts` can drive it.
 */
import { AGENT_SERVER_NAME, APP_NAME } from '../main/app-edition.ts'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  type InitializeRequest,
  type InitializeResult,
  isInitializeRequest,
  isJSONRPCRequest,
  isJSONRPCResultResponse,
  type JSONRPCMessage,
  type JSONRPCRequest,
  LATEST_PROTOCOL_VERSION,
  SUPPORTED_PROTOCOL_VERSIONS,
} from '@modelcontextprotocol/sdk/types.js'
import {
  callToolResultFacts,
  formatToolCallLine,
  type ToolCallLine,
  toolCallLine,
  toolCallTarget,
} from '../../src/agent/core/tool-call-line.ts'

export const NOT_RUNNING = `${APP_NAME} is not running. Open ${APP_NAME} and turn on Allow AI agents in its settings, then try again.`

/** The app's data folder name (`productName`), as Electron names `userData`. */
const APP_FOLDER = APP_NAME

/** Where the app writes `agent-endpoint.json` by default, per operating system. */
export function defaultEndpointFile(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home: string = homedir(),
): string {
  if (platform === 'darwin')
    return join(home, 'Library', 'Application Support', APP_FOLDER, 'agent-endpoint.json')
  if (platform === 'win32')
    return join(env.APPDATA || join(home, 'AppData', 'Roaming'), APP_FOLDER, 'agent-endpoint.json')
  return join(env.XDG_CONFIG_HOME || join(home, '.config'), APP_FOLDER, 'agent-endpoint.json')
}

/** The endpoint file named by `--endpoint <path>`, or the default. */
export function endpointFileFromArgs(args: readonly string[]): string {
  const at = args.indexOf('--endpoint')
  return at >= 0 && args[at + 1] ? args[at + 1] : defaultEndpointFile()
}

/** `--name <name>` (the configured server name), `auxx-desktop` without it. */
export function serverNameFromArgs(args: readonly string[]): string {
  const at = args.indexOf('--name')
  return at >= 0 && args[at + 1] ? args[at + 1] : AGENT_SERVER_NAME
}

interface Endpoint {
  url: string
  token: string
}

async function readEndpoint(file: string): Promise<Endpoint | null> {
  try {
    const value = JSON.parse(await readFile(file, 'utf8'))
    return typeof value?.url === 'string' && typeof value?.token === 'string' ? value : null
  } catch {
    return null
  }
}

export interface RelayOptions {
  endpointFile: string
  stdin: Readable
  stdout: Writable
  version: string
  /** The configured server name (`serverNameFromArgs`); `auxx-desktop` by default. */
  serverName?: string
  /** Diagnostics (stderr in the shim). */
  log?: (message: string) => void
  /**
   * Starts the app when it is not running (`appStarter`); true when it was started, so the shim
   * waits for its endpoint. Absent: never.
   */
  startApp?: () => Promise<boolean>
  /** How long to wait for a started app's endpoint (default 30 s). */
  startWaitMs?: number
  /** How often to look for it meanwhile (default 250 ms). */
  pollMs?: number
  /** Where each tool call's `agent-tool-call` line goes (default `log`). */
  toolCall?: (line: ToolCallLine) => void
}

export interface Relay {
  /** Resolves when the client closed stdin and the relay ended its session. */
  readonly closed: Promise<void>
  close(): Promise<void>
}

const CONNECT_ID = 'auxx-shim-initialize'

export function startRelay(options: RelayOptions): Relay {
  const { log = () => {} } = options
  const client = new StdioServerTransport(options.stdin, options.stdout)
  let upstream: StreamableHTTPClientTransport | null = null
  let connecting: Promise<StreamableHTTPClientTransport | null> | null = null
  let initialize: (InitializeRequest & JSONRPCRequest) | null = null
  /** The app's answer to the last initialize. */
  let serverResult: InitializeResult | null = null
  /** The client was told about the app at least once; a new connection is announced. */
  let announced = false
  let closing = false
  let resolveClosed: () => void = () => {}
  const closed = new Promise<void>((resolve) => {
    resolveClosed = resolve
  })

  const toClient = (message: JSONRPCMessage) =>
    client.send(message).catch((error) => log(`stdout: ${String(error)}`))

  // The tool calls on their way, by request id; their line once answered.
  const calls = new Map<
    string | number,
    { tool: string; viaGateway: boolean; dryRun: boolean; started: number }
  >()
  const writeLine = options.toolCall ?? ((line: ToolCallLine) => log(formatToolCallLine(line)))
  const callSent = (message: JSONRPCMessage) => {
    if (!isJSONRPCRequest(message) || message.method !== 'tools/call') return
    const params = (message.params ?? {}) as { name?: unknown; arguments?: unknown }
    if (typeof params.name !== 'string') return
    calls.set(message.id, {
      ...toolCallTarget(params.name, params.arguments),
      started: Date.now(),
    })
  }
  const callAnswered = (message: JSONRPCMessage, offline = false) => {
    if (!('id' in message) || message.id === undefined) return
    const call = calls.get(message.id)
    if (!call) return
    calls.delete(message.id)
    try {
      const answer = message as { result?: unknown; error?: unknown }
      const facts = callToolResultFacts(answer.result)
      // A JSON-RPC error or the shim's own answer while the app is not there: failed.
      const failed = offline || answer.error !== undefined
      writeLine(
        toolCallLine({
          surface: 'desktop',
          tool: call.tool,
          viaGateway: call.viaGateway,
          ok: !failed && facts.ok,
          ...(failed ? { error: 'failed' as const } : facts.error && { error: facts.error }),
          durationMs: Date.now() - call.started,
          queueWaitMs: null,
          chars: facts.chars,
          pictures: facts.pictures,
          dryRun: call.dryRun,
          documentKind: null,
          ...(upstream?.sessionId && { session: upstream.sessionId }),
        }),
      )
    } catch {
      /* measuring never stops a call */
    }
  }

  const drop = (transport: StreamableHTTPClientTransport) => {
    if (upstream !== transport) return
    upstream = null
    transport.onclose = undefined
    void transport.close().catch(() => {})
  }

  /** The endpoint once a started app wrote it (a new token: not `stale`), or null after the wait. */
  const started = async (stale: Endpoint | null): Promise<Endpoint | null> => {
    const until = Date.now() + (options.startWaitMs ?? 30_000)
    for (;;) {
      const endpoint = await readEndpoint(options.endpointFile)
      if (endpoint && endpoint.token !== stale?.token) return endpoint
      if (Date.now() >= until) return null
      await new Promise((resolve) => setTimeout(resolve, options.pollMs ?? 250))
    }
  }

  /**
   * Connects to the app with the client's initialize, starting it first when it is not running and
   * agents are allowed; null when the app does not answer.
   */
  const connect = async (): Promise<StreamableHTTPClientTransport | null> => {
    if (!initialize) return null
    let endpoint = await readEndpoint(options.endpointFile)
    let launched = false
    if (!endpoint && (await options.startApp?.())) {
      launched = true
      endpoint = await started(null)
    }
    if (!endpoint) return null
    const transport = await attempt(endpoint)
    if (transport || launched || !(await options.startApp?.())) return transport
    // The endpoint file was left by an app that is gone: the started app writes a new one.
    const fresh = await started(endpoint)
    return fresh ? attempt(fresh) : null
  }

  /** Connects to `endpoint` with the client's initialize; null when it does not answer. */
  const attempt = async (endpoint: Endpoint): Promise<StreamableHTTPClientTransport | null> => {
    if (!initialize) return null
    const transport = new StreamableHTTPClientTransport(new URL(endpoint.url), {
      requestInit: { headers: { Authorization: `Bearer ${endpoint.token}` } },
    })
    let answer: (result: InitializeResult | null) => void = () => {}
    const initialized = new Promise<InitializeResult | null>((resolve) => {
      answer = resolve
    })
    transport.onmessage = (message) => {
      if ('id' in message && message.id === CONNECT_ID) {
        answer(isJSONRPCResultResponse(message) ? (message.result as InitializeResult) : null)
        return
      }
      callAnswered(message)
      void toClient(message)
    }
    transport.onerror = (error) => log(`endpoint: ${error.message}`)
    try {
      await transport.start()
      await transport.send({ ...initialize, jsonrpc: '2.0', id: CONNECT_ID })
      const result = await initialized
      if (!result) throw new Error('The app refused to initialize.')
      serverResult = result
      transport.setProtocolVersion(result.protocolVersion)
      await transport.send({ jsonrpc: '2.0', method: 'notifications/initialized' })
      transport.onclose = () => {
        if (upstream === transport) upstream = null
      }
      upstream = transport
      return transport
    } catch (error) {
      log(`connect: ${error instanceof Error ? error.message : String(error)}`)
      void transport.close().catch(() => {})
      return null
    }
  }

  /** The connection to the app, made now if there is none. */
  const ensure = (): Promise<StreamableHTTPClientTransport | null> => {
    if (upstream) return Promise.resolve(upstream)
    connecting ??= connect().finally(() => {
      connecting = null
    })
    return connecting.then((transport) => {
      if (transport && announced)
        void toClient({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
      announced = true
      return transport
    })
  }

  /** What the shim answers while the app is not there. */
  const offline = (request: JSONRPCRequest): JSONRPCMessage => {
    const result = (value: Record<string, unknown>): JSONRPCMessage => ({
      jsonrpc: '2.0',
      id: request.id,
      result: value,
    })
    switch (request.method) {
      case 'ping':
        return result({})
      case 'tools/list':
        return result({ tools: [] })
      case 'tools/call':
        return result({ isError: true, content: [{ type: 'text', text: NOT_RUNNING }] })
      default:
        return { jsonrpc: '2.0', id: request.id, error: { code: -32000, message: NOT_RUNNING } }
    }
  }

  const onInitialize = async (request: InitializeRequest & JSONRPCRequest) => {
    initialize = request
    // The app's own answer when it is there; otherwise the shim's, with no tools yet.
    const transport = await ensure()
    const requested = request.params.protocolVersion
    const result: InitializeResult =
      transport && serverResult
        ? serverResult
        : {
            protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
              ? requested
              : LATEST_PROTOCOL_VERSION,
            capabilities: { tools: { listChanged: true } },
            serverInfo: {
              name: options.serverName ?? AGENT_SERVER_NAME,
              title: `${APP_NAME} ${options.version}${options.serverName?.endsWith('-dev') ? ' (dev)' : ''}`,
              version: options.version,
            },
            instructions: `${NOT_RUNNING} Its tools appear once it runs.`,
          }
    await toClient({ jsonrpc: '2.0', id: request.id, result })
  }

  const forward = async (message: JSONRPCMessage) => {
    if (isInitializeRequest(message))
      return onInitialize(message as InitializeRequest & JSONRPCRequest)
    if ('method' in message && message.method === 'notifications/initialized') return
    callSent(message)
    for (let attempt = 0; attempt < 2; attempt++) {
      const transport = await ensure()
      if (!transport) break
      try {
        await transport.send(message)
        return
      } catch (error) {
        log(`send: ${error instanceof Error ? error.message : String(error)}`)
        drop(transport)
      }
    }
    if (isJSONRPCRequest(message)) {
      const answer = offline(message)
      callAnswered(answer, true)
      await toClient(answer)
    }
  }

  // Messages are relayed in the order they came.
  let order: Promise<unknown> = Promise.resolve()
  client.onmessage = (message) => {
    order = order.then(() => forward(message)).catch((error) => log(String(error)))
  }
  client.onerror = (error) => log(`stdin: ${error.message}`)

  const close = async () => {
    if (closing) return closed
    closing = true
    const transport = upstream
    upstream = null
    if (transport) {
      await transport.terminateSession().catch(() => {})
      await transport.close().catch(() => {})
    }
    await client.close().catch(() => {})
    resolveClosed()
    return closed
  }
  // The client closed stdin: answer what it sent first, then end the session.
  const finish = () => void order.then(close)
  options.stdin.on('end', finish)
  options.stdin.on('close', finish)
  void client.start()
  return { closed, close }
}
