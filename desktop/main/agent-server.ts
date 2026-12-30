/**
 * The desktop MCP endpoint: MCP over Streamable HTTP on `127.0.0.1` at a port chosen at start, with
 * a random bearer token written with the URL to `<userData>/agent-endpoint.json` (mode 0600,
 * removed when it stops). Tool listing and calls go to the renderer through `AgentRendererPort`
 * (`agent-ipc.ts` over IPC, answered by `runAgentTool`), so the tools are exactly those
 * `window.auxx` offers.
 *
 * - Requests need `Authorization: Bearer <token>`; a request with an `Origin` that is not local,
 *   or a `Host` that is not this loopback address, is refused (DNS rebinding, as the MCP
 *   specification asks of local servers).
 * - Each client gets its own MCP session; the first tool call of a client (`clientInfo.name`) in
 *   this app session asks the user (`askConsent`). A refusal holds for that MCP session until the
 *   user allows it in Settings › Allow AI agents (`allow`, improvement plan IL-11); `status()`
 *   reports it as `denied`.
 * - Calls run one at a time, in the order they came (consent questions included).
 * - `toolsChanged()` sends `notifications/tools/list_changed` to every session.
 * - Resources (AG2-X): `auxx://design/<id>/context` (`get_context`) and
 *   `auxx://pdf/<id>/pages/<n>.png` (`render_page` of page n, from 1) of the open document, read
 *   through the same tools, consent and queue as a call. Prompts: "Review this garage" and "Take
 *   off this sheet", text only.
 *
 * No Electron here, so Node's test runner can drive it (`agent-server.test.ts`).
 */
import { AGENT_SERVER_NAME, APP_NAME, PDF_ONLY } from './app-edition.ts'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { chmod, rm, writeFile } from 'node:fs/promises'
import { rmSync } from 'node:fs'
import {
  createServer,
  type IncomingMessage,
  type Server as HttpServer,
  type ServerResponse,
} from 'node:http'
import type { AddressInfo } from 'node:net'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import {
  CallToolRequestSchema,
  type CallToolResult,
  GetPromptRequestSchema,
  type GetPromptResult,
  isInitializeRequest,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ErrorCode,
  ReadResourceRequestSchema,
  type ReadResourceResult,
  type Resource,
} from '@modelcontextprotocol/sdk/types.js'
import type {
  DesktopAgentResult,
  DesktopAgentStatus,
  DesktopAgentTool,
} from '../../src/platform/desktop/bridge-types.ts'

/** What the endpoint file holds; the stdio shim reads it (`desktop/agent-shim/auxx-mcp.ts`). */
export interface AgentEndpointFile {
  version: 1
  url: string
  token: string
  pid: number
}

/** The renderer, as the server reaches it. */
export interface AgentRendererPort {
  /** The open document's tools; empty when no window can answer. */
  listTools(): Promise<DesktopAgentTool[]>
  callTool(name: string, input: unknown): Promise<DesktopAgentResult>
  /** Asks the user whether `clientName` may control the app for this app session. */
  askConsent(request: { clientId: string; clientName: string }): Promise<boolean>
}

export interface AgentServerOptions {
  renderer: AgentRendererPort
  /** `<userData>/agent-endpoint.json`. */
  endpointFile: string
  appVersion: string
  /** The server's configured name (`auxx-desktop`, `auxx-desktop-dev`); `auxx-desktop` by default. */
  serverName?: string
  onStatus?: (status: DesktopAgentStatus) => void
  /** Tests: a fixed token. */
  token?: string
}

/**
 * The `serverInfo` MCP clients show (Claude Code's `/mcp`): the name and a title with the version,
 * and "(dev)" for an unpackaged app, so the connected app is plain.
 */
export function serverInfo(name = AGENT_SERVER_NAME, version: string) {
  const dev = name.endsWith('-dev') ? ' (dev)' : ''
  return { name, title: `${APP_NAME} ${version}${dev}`, version }
}

/** The MCP path on the endpoint. */
export const AGENT_MCP_PATH = '/mcp'
const HOST = '127.0.0.1'
const MAX_BODY_BYTES = 8 * 1024 * 1024

/** Names the dialog and the chip show for the clients we know. */
const KNOWN_CLIENTS: Record<string, string> = {
  'claude-ai': 'Claude Desktop',
  'claude-desktop': 'Claude Desktop',
  'claude-code': 'Claude Code',
  'codex-mcp-client': 'Codex',
}

/** The name to show for a client from its `clientInfo`. */
export function clientDisplayName(info: { name?: string; title?: string } | undefined): string {
  const name = info?.name?.trim() ?? ''
  return KNOWN_CLIENTS[name] ?? (info?.title?.trim() || name || 'An AI agent')
}

/** Whether an `Origin` header may reach the endpoint: absent, or a loopback page. */
export function originAllowed(origin: string | undefined): boolean {
  if (origin === undefined || origin === '') return true
  try {
    const url = new URL(origin)
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    )
  } catch {
    return false
  }
}

/** Whether a `Host` header names this loopback endpoint. */
export function hostAllowed(host: string | undefined, port: number): boolean {
  return host === `${HOST}:${port}` || host === `localhost:${port}`
}

function tokenMatches(header: string | undefined, token: string): boolean {
  const match = /^Bearer\s+(.+)$/i.exec(header ?? '')
  if (!match) return false
  const given = Buffer.from(match[1].trim())
  const expected = Buffer.from(token)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/** A tool's answer as MCP content: JSON text, a PNG (`render_view`, `render_page`) as an image. */
export function toolResultContent(result: DesktopAgentResult): CallToolResult {
  if (!result.ok) {
    const refused = result.refusedIds?.length ? ` (refused: ${result.refusedIds.join(', ')})` : ''
    return { isError: true, content: [{ type: 'text', text: `${result.reason}${refused}` }] }
  }
  const { value, undoLabel } = result
  if (
    value &&
    typeof value === 'object' &&
    typeof (value as { data?: unknown }).data === 'string' &&
    typeof (value as { mimeType?: unknown }).mimeType === 'string' &&
    (value as { mimeType: string }).mimeType.startsWith('image/')
  ) {
    const { data, mimeType, ...rest } = value as { data: string; mimeType: string }
    return {
      content: [
        { type: 'image', data, mimeType },
        { type: 'text', text: JSON.stringify(undoLabel ? { ...rest, undoLabel } : rest) },
      ],
    }
  }
  const text = JSON.stringify(undoLabel ? { value, undoLabel } : (value ?? null))
  return { content: [{ type: 'text', text }] }
}

/** The resource templates (AG2-X). */
export const AGENT_RESOURCE_TEMPLATES = [
  {
    uriTemplate: 'auxx://design/{id}/context',
    name: 'design-context',
    title: 'Design context',
    description: 'The open design as get_context reads it (JSON).',
    mimeType: 'application/json',
  },
  {
    uriTemplate: 'auxx://pdf/{id}/pages/{n}.png',
    name: 'pdf-page',
    title: 'PDF page picture',
    description: 'Page n (from 1) of the open PDF with its markups, as render_page draws it (PNG).',
    mimeType: 'image/png',
  },
] as const

/** A resource URI taken apart; null when it names no Auxx resource. */
export function parseResourceUri(
  uri: string,
): { kind: 'design'; id: string } | { kind: 'pdf'; id: string; page: number } | null {
  const design = /^auxx:\/\/design\/([^/]+)\/context$/.exec(uri)
  if (design) return { kind: 'design', id: decodeURIComponent(design[1]) }
  const pdf = /^auxx:\/\/pdf\/([^/]+)\/pages\/([1-9]\d*)\.png$/.exec(uri)
  if (pdf) return { kind: 'pdf', id: decodeURIComponent(pdf[1]), page: Number(pdf[2]) }
  return null
}

/** The prompts (AG2-X): a starting instruction each, no arguments needed. */
export const AGENT_PROMPTS: Record<
  string,
  {
    title: string
    description: string
    arguments?: { name: string; description: string }[]
    text: (args: Record<string, string>) => string
  }
> = {
  'review-garage': {
    title: 'Review this garage',
    description: 'Check the open design: lifts, clearances, findings and what to fix.',
    text: () =>
      'Review the garage design open in Auxx Builder. Call get_context first, then get_findings and explain_finding for each issue, render_view of the main plan and the Isometric view, and get_record_details for every lift. Report the problems by severity with the records involved and the fix you suggest; do not change the design unless I ask.',
  },
  'takeoff-sheet': {
    title: 'Take off this sheet',
    description: 'Quantities from a page of the open PDF with takeoff conditions.',
    arguments: [
      { name: 'page', description: 'The page number (from 1); the page on screen if left out.' },
    ],
    text: (args) =>
      `Take off the quantities on ${args.page ? `page ${args.page}` : 'the page on screen'} of the PDF open in ${APP_NAME}. Call get_context and list_pages; check the page scale (set_page_scales if it has none and the sheet shows one); render_page and get_page_text to read the drawing; create or reuse takeoff conditions; draw the measurements with create_measurement (dryRun first when unsure); then report get_takeoff. Each edit is one undo step.`,
  },
}

/** The prompts this app serves: a PDF app has no design to review. */
const OFFERED_PROMPTS = PDF_ONLY
  ? { 'takeoff-sheet': AGENT_PROMPTS['takeoff-sheet']! }
  : AGENT_PROMPTS

interface Session {
  id: string
  transport: StreamableHTTPServerTransport
  server: Server
  clientId: string
  clientName: string
  /** The user refused this session. */
  denied: boolean
}

function send(response: ServerResponse, status: number, message: string, headers = {}): void {
  if (response.headersSent) return
  response.writeHead(status, { 'Content-Type': 'application/json', ...headers })
  response.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }))
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += (chunk as Buffer).length
    if (size > MAX_BODY_BYTES) throw new Error('Request too large.')
    chunks.push(chunk as Buffer)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export class AgentServer {
  private readonly options: AgentServerOptions
  private http: HttpServer | null = null
  private token = ''
  private port = 0
  private error: string | null = null
  private readonly sessions = new Map<string, Session>()
  /** Clients the user allowed in this app session (`clientInfo.name`). */
  private readonly allowed = new Set<string>()
  private queue: Promise<unknown> = Promise.resolve()

  constructor(options: AgentServerOptions) {
    this.options = options
  }

  get listening(): boolean {
    return this.http !== null
  }

  /** The endpoint URL while listening. */
  get url(): string | null {
    return this.http ? `http://${HOST}:${this.port}${AGENT_MCP_PATH}` : null
  }

  status(): DesktopAgentStatus {
    return {
      listening: this.listening,
      error: this.error,
      clients: [...this.sessions.values()]
        .filter((session) => session.clientId)
        .map((session) => ({
          id: session.id,
          clientName: session.clientName,
          allowed: this.allowed.has(session.clientId) && !session.denied,
          denied: session.denied,
        })),
    }
  }

  private emit(): void {
    this.options.onStatus?.(this.status())
  }

  /** Starts listening and writes the endpoint file; does nothing while listening. */
  async start(): Promise<AgentEndpointFile | null> {
    if (this.http) return null
    this.token = this.options.token ?? randomBytes(32).toString('base64url')
    const http = createServer((request, response) => {
      void this.handle(request, response).catch((error) => {
        send(response, 500, error instanceof Error ? error.message : String(error))
      })
    })
    try {
      await new Promise<void>((resolve, reject) => {
        http.once('error', reject)
        http.listen(0, HOST, () => {
          http.off('error', reject)
          resolve()
        })
      })
      this.port = (http.address() as AddressInfo).port
      this.http = http
      const endpoint: AgentEndpointFile = {
        version: 1,
        url: this.url!,
        token: this.token,
        pid: process.pid,
      }
      await writeFile(this.options.endpointFile, `${JSON.stringify(endpoint, null, 2)}\n`, {
        mode: 0o600,
      })
      // `mode` applies only to a new file; an older one keeps its mode otherwise.
      await chmod(this.options.endpointFile, 0o600)
      this.error = null
      this.emit()
      return endpoint
    } catch (error) {
      this.error = error instanceof Error ? error.message : String(error)
      http.close()
      this.http = null
      this.emit()
      return null
    }
  }

  /** Ends every session, stops listening and removes the endpoint file. */
  async stop(): Promise<void> {
    const http = this.http
    this.http = null
    await this.disconnect()
    await rm(this.options.endpointFile, { force: true })
    if (http) {
      http.closeAllConnections()
      await new Promise<void>((resolve) => http.close(() => resolve()))
    }
    this.emit()
  }

  /** For quitting: removes the endpoint file at once. */
  removeEndpointFileSync(): void {
    rmSync(this.options.endpointFile, { force: true })
  }

  /** Ends one session or all; their clients are asked again when they reconnect. */
  async disconnect(sessionId?: string): Promise<void> {
    const ending = [...this.sessions.values()].filter(
      (session) => sessionId === undefined || session.id === sessionId,
    )
    for (const session of ending) {
      this.sessions.delete(session.id)
      this.allowed.delete(session.clientId)
      await session.server.close().catch(() => {})
    }
    if (ending.length) this.emit()
  }

  /**
   * Allows the client of a session the user refused (Settings › Allow AI agents): its next call
   * runs without asking again, as do its other sessions in this app session, refused ones too.
   * Unknown ids are ignored.
   */
  allow(sessionId: string): void {
    const session = this.sessions.get(sessionId)
    if (!session?.clientId) return
    for (const other of this.sessions.values())
      if (other.clientId === session.clientId) other.denied = false
    this.allowed.add(session.clientId)
    this.emit()
  }

  /** The renderer's tool list changed: every session hears `tools/list_changed`. */
  toolsChanged(): void {
    for (const session of this.sessions.values())
      void session.server.sendToolListChanged().catch(() => {})
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const path = new URL(request.url ?? '/', `http://${HOST}`).pathname
    if (!originAllowed(request.headers.origin))
      return send(response, 403, 'Requests from web pages are refused.')
    if (!hostAllowed(request.headers.host, this.port))
      return send(response, 403, 'Unexpected Host header.')
    if (path !== AGENT_MCP_PATH) return send(response, 404, 'Not found.')
    if (!tokenMatches(request.headers.authorization, this.token))
      return send(response, 401, 'Missing or wrong bearer token.', {
        'WWW-Authenticate': 'Bearer',
      })

    const sessionHeader = request.headers['mcp-session-id']
    const sessionId = Array.isArray(sessionHeader) ? sessionHeader[0] : sessionHeader
    if (sessionId) {
      const session = this.sessions.get(sessionId)
      if (!session) return send(response, 404, 'Session not found.')
      return session.transport.handleRequest(request, response)
    }
    if (request.method !== 'POST') return send(response, 400, 'No session.')
    let body: unknown
    try {
      body = await readJsonBody(request)
    } catch (error) {
      return send(response, 400, error instanceof Error ? error.message : 'Invalid JSON.')
    }
    if (!isInitializeRequest(body)) return send(response, 400, 'Initialize a session first.')
    const session = this.createSession()
    await session.server.connect(session.transport)
    await session.transport.handleRequest(request, response, body)
  }

  private createSession(): Session {
    const server = new Server(serverInfo(this.options.serverName, this.options.appVersion), {
      capabilities: { tools: { listChanged: true }, resources: {}, prompts: {} },
      instructions:
        // The last sentence: takeoff guides (`GUIDE_INSTRUCTION`).
        `Controls the document open in ${APP_NAME}. Lengths are millimeters and angles degrees in Project coordinates unless a tool says otherwise; each edit is one undo step. Before taking off a discipline, call get_takeoff_guide; resolve every checklist item with resolve_checklist_item before reporting quantities.`,
    })
    const session: Session = {
      id: '',
      server,
      clientId: '',
      clientName: '',
      denied: false,
      transport: new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (id) => {
          session.id = id
          this.sessions.set(id, session)
        },
        onsessionclosed: (id) => {
          if (this.sessions.delete(id)) this.emit()
        },
      }),
    }
    // The client's name is known once the initialize request is handled.
    server.oninitialized = () => {
      const info = server.getClientVersion()
      session.clientId = info?.name ?? 'unknown'
      session.clientName = clientDisplayName(info)
      this.emit()
    }
    server.onclose = () => {
      if (session.id && this.sessions.get(session.id) === session) {
        this.sessions.delete(session.id)
        this.emit()
      }
    }
    server.setRequestHandler(ListToolsRequestSchema, async () => {
      const tools = await this.options.renderer.listTools()
      return {
        tools: tools.map(({ name, title, description, inputSchema }) => ({
          name,
          title,
          description,
          inputSchema: { ...inputSchema, type: 'object' as const },
        })),
      }
    })
    server.setRequestHandler(CallToolRequestSchema, (request) =>
      this.serial(() => this.call(session, request.params.name, request.params.arguments ?? {})),
    )
    server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({
      resourceTemplates: [...AGENT_RESOURCE_TEMPLATES],
    }))
    server.setRequestHandler(ListResourcesRequestSchema, () =>
      this.serial(() => this.listResources(session)),
    )
    server.setRequestHandler(ReadResourceRequestSchema, (request) =>
      this.serial(() => this.readResource(session, request.params.uri)),
    )
    server.setRequestHandler(ListPromptsRequestSchema, async () => ({
      prompts: Object.entries(OFFERED_PROMPTS).map(([name, prompt]) => ({
        name,
        title: prompt.title,
        description: prompt.description,
        ...(prompt.arguments
          ? { arguments: prompt.arguments.map((arg) => ({ ...arg, required: false })) }
          : {}),
      })),
    }))
    server.setRequestHandler(GetPromptRequestSchema, async (request): Promise<GetPromptResult> => {
      const prompt = OFFERED_PROMPTS[request.params.name]
      if (!prompt)
        throw new McpError(ErrorCode.InvalidParams, `No prompt "${request.params.name}".`)
      return {
        description: prompt.description,
        messages: [
          {
            role: 'user',
            content: { type: 'text', text: prompt.text(request.params.arguments ?? {}) },
          },
        ],
      }
    })
    return session
  }

  /** A tool's value for a resource; throws the refusal as an MCP error. */
  private async toolValue(session: Session, name: string, input: unknown): Promise<unknown> {
    const refused = await this.consent(session)
    if (refused) throw new McpError(ErrorCode.InvalidRequest, refused)
    const result = await this.options.renderer.callTool(name, input)
    if (!result.ok) throw new McpError(ErrorCode.InvalidRequest, result.reason)
    return result.value
  }

  /**
   * The open document's resources: its context, or a picture per page of a PDF. Any library PDF's
   * pages can be read by URI (`auxx://pdf/<id>/pages/<n>.png`), listed or not.
   */
  private async listResources(session: Session): Promise<{ resources: Resource[] }> {
    const context = (await this.toolValue(session, 'get_context', {}).catch(() => null)) as {
      documentKind?: string
      designId?: string
      documentId?: string
      name?: string
      pageCount?: number
    } | null
    if (context?.documentKind === 'design' && context.designId)
      return {
        resources: [
          {
            uri: `auxx://design/${encodeURIComponent(context.designId)}/context`,
            name: `${context.name ?? 'Design'} context`,
            mimeType: 'application/json',
          },
        ],
      }
    if (context?.documentKind === 'pdf' && context.documentId)
      return {
        resources: Array.from({ length: context.pageCount ?? 0 }, (_, index) => ({
          uri: `auxx://pdf/${encodeURIComponent(context.documentId!)}/pages/${index + 1}.png`,
          name: `${context.name ?? 'PDF'} page ${index + 1}`,
          mimeType: 'image/png',
        })),
      }
    return { resources: [] }
  }

  private async readResource(session: Session, uri: string): Promise<ReadResourceResult> {
    const parsed = parseResourceUri(uri)
    if (!parsed) throw new McpError(ErrorCode.InvalidParams, `No resource "${uri}".`)
    if (parsed.kind === 'pdf') {
      // Any library PDF, open or not, through the background reader of the PDF read tools.
      const documentId = parsed.id
      const { pages } = (await this.toolValue(session, 'list_pages', { documentId })) as {
        pages: { id: string; number: number }[]
      }
      const page = pages.find((candidate) => candidate.number === parsed.page)
      if (!page) throw new McpError(ErrorCode.InvalidParams, `The PDF has no page ${parsed.page}.`)
      const picture = (await this.toolValue(session, 'render_page', {
        documentId,
        page: page.id,
      })) as { data: string; mimeType: string }
      return { contents: [{ uri, mimeType: picture.mimeType, blob: picture.data }] }
    }
    const context = (await this.toolValue(session, 'get_context', {})) as {
      documentKind?: string
      designId?: string
    }
    if (context.documentKind !== 'design' || context.designId !== parsed.id)
      throw new McpError(
        ErrorCode.InvalidParams,
        `The design "${parsed.id}" is not the open document; open it with open_document first.`,
      )
    return { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(context) }] }
  }

  /** Asks consent when this client has none yet; the refusal text, or null when allowed. */
  private async consent(session: Session): Promise<string | null> {
    if (!session.clientId) session.server.oninitialized?.()
    const refusal = `The user did not allow ${session.clientName} to control ${APP_NAME}.`
    if (session.denied || !this.sessions.has(session.id)) return refusal
    if (this.allowed.has(session.clientId)) return null
    const allowed = await this.options.renderer
      .askConsent({ clientId: session.clientId, clientName: session.clientName })
      .catch(() => false)
    if (!allowed || !this.sessions.has(session.id)) {
      session.denied = true
      this.emit()
      return refusal
    }
    this.allowed.add(session.clientId)
    this.emit()
    return null
  }

  /** Runs `job` after every earlier call (A8: one call at a time). */
  private serial<T>(job: () => Promise<T>): Promise<T> {
    const result = this.queue.then(job)
    this.queue = result.catch(() => {})
    return result
  }

  private async call(session: Session, name: string, input: unknown): Promise<CallToolResult> {
    const refused = await this.consent(session)
    if (refused) return toolResultContent({ ok: false, reason: refused })
    return toolResultContent(await this.options.renderer.callTool(name, input))
  }
}
