/**
 * The desktop MCP endpoint's Electron side: the `AgentServer` (`agent-server.ts`) reaches the
 * renderer over `AGENT_CHANNELS`, listens only while "Allow AI agents" is on (the renderer reports
 * the setting; it is kept in `<userData>/agent-settings.json` so the endpoint starts with the app),
 * and tells the renderer who is connected (the app bar's "Agent connected" chip). Quitting removes
 * the endpoint file.
 */
import { AGENT_SERVER_NAME, APP_NAME } from './app-edition.ts'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  app,
  type BrowserWindow,
  ipcMain,
  type IpcMainEvent,
  shell,
  type WebContents,
} from 'electron'
import type {
  DesktopAgentConfiguration,
  DesktopAgentResult,
  DesktopAgentTool,
  DesktopClaudeExtensionResult,
} from '../../src/platform/desktop/bridge-types.ts'
import {
  claudeExtension,
  claudeExtensionStatus,
  remoteServer,
  scanClientFiles,
  writeClientFiles,
} from './agent-clients.ts'
import { writeFileAtomic } from './atomic-write.ts'
import { AGENT_CHANNELS as C, type AgentRendererRequest } from './agent-channels.ts'
import { AgentServer } from './agent-server.ts'
import {
  type AgentRoute,
  type AgentWindowView,
  defaultAgentRoute,
  electUserRoomHost,
  agentCallToClaim,
  mergeAgentTools,
  othersOpenDocuments,
  routeAgentCall,
  sendToWindows,
  toolListOrder,
  type WindowOpenDocument,
} from './agent-windows.ts'
import { bringToFront } from './window-presence.ts'

/** How long the tool list may take before the server lists nothing. */
const LIST_TIMEOUT_MS = 10_000
/** Adjustable: how long a window may take to say whether it holds a call's document. */
const HOLDS_TIMEOUT_MS = 2_000
/**
 * Adjustable: how long a call waits for the window it goes to (holding its document, or focused)
 * to serve tools while that window is still loading, before it goes to the default window.
 */
const SERVE_WAIT_MS = 15_000

/** Where the stdio shim is: in the app's resources when packaged, beside the build otherwise. */
export function agentShimPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'agent-shim', 'auxx-mcp.cjs')
    : join(__dirname, '..', 'agent-shim', 'auxx-mcp.cjs')
}

/** The app's icon for the Claude Desktop extension: in the resources beside the shim when packaged. */
function agentIconPath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, 'agent-shim', 'icon.png')
    : join(app.getAppPath(), '..', 'desktop', 'build', 'icon.png')
}

async function readAllowed(file: string): Promise<boolean> {
  try {
    return JSON.parse(await readFile(file, 'utf8'))?.allowAgents === true
  } catch {
    return false
  }
}

export interface DesktopAgentEndpoint {
  /** Removes the endpoint file at once (quitting). */
  removeEndpointFile(): void
}

/** What the endpoint needs of the document window registry (`document-windows.ts`). */
export interface AgentWindows {
  /** Every app window alive (document windows and the hidden one), oldest first. */
  all(): BrowserWindow[]
  /** The registered (visible) document windows, oldest first. */
  documentWindows(): BrowserWindow[]
  idOf(window: BrowserWindow): string | undefined
  windowOf(windowId: string): BrowserWindow | undefined
  fromContents(contents: WebContents): BrowserWindow | undefined
  /** The focused document window, else the one focused last. */
  focused(): BrowserWindow | undefined
  /** The window that has document `libraryId` open. */
  holderOf(libraryId: string): string | undefined
  /** The window that has project `projectId` (RY5); absent: projects route as any other id. */
  projectHolderOf?(projectId: string): string | undefined
  /** What each document window has open. */
  entries(): readonly { windowId: string; documents: readonly WindowOpenDocument[] }[]
  /** Windows opened, closed or reporting. */
  onChange(listener: () => void): () => void
}

export function installAgentEndpoint(windows: AgentWindows): DesktopAgentEndpoint {
  const userData = app.getPath('userData')
  const settingsFile = join(userData, 'agent-settings.json')
  const endpointFile = join(userData, 'agent-endpoint.json')
  /** Dev runs (`pnpm dev:desktop`, `pnpm start:desktop`) get their own name beside the installed app. */
  const serverName = app.isPackaged ? AGENT_SERVER_NAME : `${AGENT_SERVER_NAME}-dev`
  /** The renderers serving tools, oldest first. */
  let serving: WebContents[] = []
  /** Renderers offering to host the user room, and those answering forwarded room calls. */
  let candidates: WebContents[] = []
  let roomServing: WebContents[] = []
  /** The user room host's renderer. */
  let host: WebContents | null = null
  /** Called whenever a renderer starts serving (a call waits for its window). */
  const servingWaiters = new Set<() => void>()

  const live = (list: WebContents[]) => list.filter((contents) => !contents.isDestroyed())
  const windowIdOf = (contents: WebContents) => {
    const window = windows.fromContents(contents)
    return window ? windows.idOf(window) : undefined
  }
  const servingOf = (windowId: string) =>
    live(serving).findLast((contents) => windowIdOf(contents) === windowId)
  const view = (): AgentWindowView => {
    serving = live(serving)
    const focused = windows.focused()
    return {
      serving: serving.flatMap((contents) => windowIdOf(contents) ?? []),
      focused: focused ? windows.idOf(focused) : undefined,
      recent: [],
      holderOf: (documentId) => windows.holderOf(documentId),
      ...(windows.projectHolderOf
        ? { projectHolderOf: windows.projectHolderOf.bind(windows) }
        : {}),
    }
  }
  /** The renderer of `route`, waiting for it to serve when it is still loading. */
  const rendererFor = async (route: AgentRoute | undefined): Promise<WebContents | null> => {
    if (!route) return null
    const ready = servingOf(route.windowId)
    if (ready) return ready
    if (route.wait) {
      const window = windows.windowOf(route.windowId)
      if (window && !window.isDestroyed()) {
        const started = await new Promise<WebContents | null>((resolve) => {
          const check = () => {
            const contents = servingOf(route.windowId)
            const gone = window.isDestroyed()
            if (!contents && !gone) return
            servingWaiters.delete(check)
            clearTimeout(timer)
            resolve(contents ?? null)
          }
          const timer = setTimeout(() => {
            servingWaiters.delete(check)
            resolve(null)
          }, SERVE_WAIT_MS)
          servingWaiters.add(check)
        })
        if (started) return started
      }
    }
    // The window went away or never served: the default window, without waiting.
    const fallback = defaultAgentRoute({ ...view(), focused: undefined })
    return fallback ? (servingOf(fallback.windowId) ?? null) : null
  }

  const pending = new Map<string, { resolve: (value: unknown) => void; contents: WebContents }>()
  /** Requests `contents` will not answer any more (it went away). */
  const settleRequests = (contents: WebContents) => {
    for (const [requestId, entry] of pending)
      if (entry.contents === contents) {
        pending.delete(requestId)
        entry.resolve(undefined)
      }
  }

  /** Sends a request to `contents`; resolves with its answer, or undefined when it cannot. */
  const request = (
    contents: WebContents | null,
    channel: string,
    body: Omit<AgentRendererRequest, 'requestId'>,
    timeoutMs = 0,
  ) =>
    new Promise<unknown>((resolve) => {
      if (!contents || contents.isDestroyed()) return resolve(undefined)
      const requestId = randomUUID()
      pending.set(requestId, { resolve, contents })
      if (timeoutMs)
        setTimeout(() => {
          if (pending.delete(requestId)) resolve(undefined)
        }, timeoutMs)
      contents.send(channel, { requestId, ...body })
    })

  const sendAll = (channel: string, value: unknown, except?: WebContents | null) =>
    sendToWindows(windows.all(), channel, value, except)

  const server = new AgentServer({
    endpointFile,
    appVersion: app.getVersion(),
    serverName,
    // "Agent connected" shows in every window (DW12).
    onStatus: (status) => sendAll(C.statusChanged, status),
    renderer: {
      async listTools() {
        // OP3: every window lists the same fixed list, so the default window answers it; the next
        // one when it cannot (still loading, gone).
        for (const windowId of toolListOrder(view())) {
          const list = (await request(
            servingOf(windowId) ?? null,
            C.listTools,
            {},
            LIST_TIMEOUT_MS,
          )) as DesktopAgentTool[] | undefined
          if (Array.isArray(list)) return mergeAgentTools([list])
        }
        return []
      },
      callTool: async (name, input) => {
        const current = view()
        // DW12: a document named by an id no window reported goes to the window that holds it.
        const documentId = agentCallToClaim(current, input)
        const claimants = documentId
          ? (
              await Promise.all(
                current.serving.map(async (windowId) =>
                  (await request(
                    servingOf(windowId) ?? null,
                    C.holds,
                    { documentId },
                    HOLDS_TIMEOUT_MS,
                  )) === true
                    ? windowId
                    : null,
                ),
              )
            ).filter((windowId): windowId is string => windowId !== null)
          : []
        const route = routeAgentCall(current, input, claimants)
        const contents = await rendererFor(route)
        // OP2: whether the renderer has the call's document open; else it may run it in its
        // in-app runner (a closed library document).
        const held = !!route?.held && !!contents && windowIdOf(contents) === route.windowId
        return (
          ((await request(contents, C.call, {
            name,
            input,
            ...(held ? { held } : {}),
          })) as DesktopAgentResult | undefined) ?? {
            ok: false,
            reason: `${APP_NAME} has no window open.`,
          }
        )
      },
      askConsent: async ({ clientId, clientName }) => {
        const contents = await rendererFor(defaultAgentRoute(view()))
        const window = contents ? windows.fromContents(contents) : undefined
        if (window && !window.isDestroyed()) bringToFront(window)
        return (await request(contents, C.consent, { clientId, clientName })) === true
      },
    },
  })

  // --- The user room host (DW12) ---

  /** The other windows' open documents, sent to the host. */
  const sendOthers = () => {
    if (!host || host.isDestroyed()) return
    const hostId = windowIdOf(host)
    host.send(
      C.roomOthers,
      hostId === undefined ? [] : othersOpenDocuments(windows.entries(), hostId),
    )
  }
  /** Elects the host again; tells the old and the new one. */
  const elect = () => {
    candidates = live(candidates)
    const visible = new Set(windows.documentWindows())
    const order = windows.all()
    const byWindow = new Map<string, WebContents>()
    for (const contents of candidates) {
      const windowId = windowIdOf(contents)
      if (windowId !== undefined) byWindow.set(windowId, contents)
    }
    const ordered = order.flatMap((window) => {
      const windowId = windows.idOf(window)
      return windowId !== undefined && byWindow.has(windowId)
        ? [{ windowId, visible: visible.has(window) }]
        : []
    })
    const currentId = host && !host.isDestroyed() ? windowIdOf(host) : undefined
    const nextId = electUserRoomHost(currentId, ordered)
    const next = nextId === undefined ? null : (byWindow.get(nextId) ?? null)
    if (next !== host) {
      const previous = host
      host = next
      if (previous && !previous.isDestroyed()) previous.send(C.roomHost, false)
      if (next) next.send(C.roomHost, true)
      // The old host's clients no longer show.
      sendAll(C.roomClientsChanged, [], next)
    }
    sendOthers()
  }
  /** A renderer went away (closed, crashed or reloaded): nothing more is asked of it. */
  const forget = (contents: WebContents) => {
    serving = serving.filter((other) => other !== contents)
    candidates = candidates.filter((other) => other !== contents)
    roomServing = roomServing.filter((other) => other !== contents)
    settleRequests(contents)
    if (host === contents) host = null
    elect()
    server.toolsChanged()
  }

  ipcMain.on(C.listen, (event: IpcMainEvent, listening: boolean) => {
    if (listening) {
      serving = [...serving.filter((contents) => contents !== event.sender), event.sender]
      for (const waiter of [...servingWaiters]) waiter()
    } else {
      serving = serving.filter((contents) => contents !== event.sender)
      settleRequests(event.sender)
    }
    server.toolsChanged()
  })
  ipcMain.on(C.answer, (_event: IpcMainEvent, requestId: string, value: unknown) => {
    const entry = pending.get(String(requestId))
    pending.delete(String(requestId))
    entry?.resolve(value)
  })
  ipcMain.on(C.toolsChanged, () => server.toolsChanged())
  ipcMain.on(C.roomCandidate, (event: IpcMainEvent, offers: unknown) => {
    candidates = candidates.filter((contents) => contents !== event.sender)
    if (offers === true) candidates.push(event.sender)
    else if (host === event.sender) host = null
    elect()
    // A renderer that offers again (reloaded) hears where it stands.
    if (offers === true && !event.sender.isDestroyed())
      event.sender.send(C.roomHost, host === event.sender)
  })
  ipcMain.on(C.roomServe, (event: IpcMainEvent, serves: unknown) => {
    roomServing = roomServing.filter((contents) => contents !== event.sender)
    if (serves === true) roomServing.push(event.sender)
    else settleRequests(event.sender)
  })
  ipcMain.handle(C.roomForward, async (event, value: unknown) => {
    if (event.sender !== host) return null
    const { libraryId, call } = (value ?? {}) as { libraryId?: unknown; call?: unknown }
    if (typeof libraryId !== 'string') return null
    const holderId = windows.holderOf(libraryId)
    if (holderId === undefined || holderId === windowIdOf(event.sender)) return null
    const target = live(roomServing).findLast((contents) => windowIdOf(contents) === holderId)
    if (!target) return null
    return (
      (await request(target, C.roomCall, { call })) ?? {
        ok: false,
        reason: 'The window that had this document open closed before the call finished.',
      }
    )
  })
  ipcMain.on(C.roomClients, (event: IpcMainEvent, names: unknown) => {
    if (event.sender !== host) return
    const list = Array.isArray(names)
      ? names.filter((name): name is string => typeof name === 'string').slice(0, 50)
      : []
    sendAll(C.roomClientsChanged, list, event.sender)
  })
  windows.onChange(() => {
    elect()
    server.toolsChanged()
  })

  ipcMain.handle(C.setEnabled, async (_event, enabled: boolean) => {
    const allow = enabled === true
    await writeFileAtomic(
      settingsFile,
      new TextEncoder().encode(`${JSON.stringify({ allowAgents: allow })}\n`),
    ).catch(() => {})
    if (allow) await server.start()
    else await server.stop()
    return server.status()
  })
  ipcMain.handle(C.status, () => server.status())
  ipcMain.handle(C.disconnect, (_event, sessionId?: string) =>
    server.disconnect(typeof sessionId === 'string' ? sessionId : undefined),
  )
  ipcMain.handle(C.allow, (_event, sessionId: unknown) => {
    if (typeof sessionId === 'string') server.allow(sessionId)
  })
  const configuration = (): DesktopAgentConfiguration => ({
    name: serverName,
    command: process.execPath,
    // How the shim starts the app when it is not running (`desktop/agent-shim/launch.ts`): this
    // executable, and for an unpackaged build Electron's with the app's folder.
    args: [
      agentShimPath(),
      '--endpoint',
      endpointFile,
      '--name',
      serverName,
      '--launch',
      process.execPath,
      ...(app.isPackaged ? [] : ['--launch-arg', app.getAppPath()]),
    ],
    env: { ELECTRON_RUN_AS_NODE: '1' },
  })
  ipcMain.handle(C.configuration, configuration)
  // The AI apps' configuration files, and the Claude Desktop extension. Tests
  // (`tests/desktop/agent.spec.ts`) point the search at a home folder of their own, with none of
  // the shell's CLAUDE_CONFIG_DIR or CODEX_HOME.
  const testHome = process.env.AUXX_DESKTOP_CLIENTS_HOME
  const clientEnvironment = testHome ? { home: testHome, env: {} } : {}
  // The shim's entry, or the remote MCP's when the renderer names one; a remote server that is not
  // a plain name and an https (or loopback http) URL is refused, never written.
  const clientServer = (remote: unknown) => {
    if (remote === undefined || remote === null) return configuration()
    const server = remoteServer(remote)
    if (!server) throw new Error('Not a remote MCP server the app writes.')
    return server
  }
  ipcMain.handle(C.clientsScan, (_event, remote: unknown) =>
    scanClientFiles(clientServer(remote), clientEnvironment),
  )
  ipcMain.handle(C.clientsWrite, (_event, paths: unknown, remote: unknown) =>
    writeClientFiles(
      clientServer(remote),
      Array.isArray(paths) ? paths.filter((path): path is string => typeof path === 'string') : [],
      clientEnvironment,
    ),
  )
  ipcMain.handle(C.clientsClaudeExtensionStatus, () =>
    claudeExtensionStatus(configuration().name, app.getVersion(), clientEnvironment),
  )
  ipcMain.handle(C.clientsOpenClaude, () =>
    shell.openExternal('claude://').then(
      () => true,
      () => false,
    ),
  )
  ipcMain.handle(C.clientsClaudeExtension, async (): Promise<DesktopClaudeExtensionResult> => {
    try {
      const launch = configuration()
      const bundle = claudeExtension({
        launch,
        shim: await readFile(agentShimPath()),
        icon: await readFile(agentIconPath()).catch(() => null),
        version: app.getVersion(),
      })
      const name = launch.name.endsWith('-dev') ? `${APP_NAME} (development)` : APP_NAME
      const path = join(app.getPath('temp'), `${name}.mcpb`)
      await writeFile(path, bundle)
      // An empty answer: the system opened it (Claude Desktop shows its install screen).
      if (!(await shell.openPath(path))) return { ok: true, path }
      shell.showItemInFolder(path)
      return { ok: true, revealed: true, path }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })
  app.on('web-contents-created', (_event, contents) => {
    contents.on('render-process-gone', () => forget(contents))
    contents.on('destroyed', () => forget(contents))
    // A reload ends the page's offers; the new page makes its own.
    contents.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) forget(contents)
    })
  })

  // The endpoint starts with the app when the user allowed agents last time.
  void app.whenReady().then(async () => {
    if (await readAllowed(settingsFile)) await server.start()
  })
  return { removeEndpointFile: () => server.removeEndpointFileSync() }
}
