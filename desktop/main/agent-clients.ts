/**
 * One-click setup of the AI apps that start the stdio shim: the configuration files of Claude
 * Desktop, Claude Code and Codex found on this computer, the entry each would get, and writing it
 * (merged into the file, a backup beside it), plus the MCP Bundle (`.mcpb`) Claude Desktop installs
 * with one click. The same for the cloud's remote MCP (Connect MCP): a URL entry for Claude Code
 * and Codex; Claude Desktop adds remote servers as connectors in its own settings, so its file is
 * not offered for one.
 *
 * Never one assumed file: `CLAUDE_CONFIG_DIR` and `CODEX_HOME` move the configuration, and an app
 * opened from Finder or Explorer does not see the shell's variables, so every `~/.claude*` and
 * `~/.codex*` folder holding a configuration is a candidate. Kept free of Electron so
 * `agent-clients.test.ts` can drive it on a temporary home folder.
 */
import { APP_NAME } from './app-edition.ts'
import { copyFile, readdir, readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import type {
  DesktopAgentClientApp,
  DesktopAgentClientFile,
  DesktopAgentClientWrite,
  DesktopAgentConfiguration,
  DesktopAgentRemoteServer,
  DesktopClaudeExtensionStatus,
} from '../../src/platform/desktop/bridge-types.ts'
import { writeFileAtomic } from './atomic-write.ts'

/** The suffix of the copy kept beside a file before it is written. */
export const BACKUP_SUFFIX = '.auxx-backup'

/** What the scan reads of the computer; the defaults are the real ones. */
export interface ClientEnvironment {
  home?: string
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
}

interface Candidate {
  app: DesktopAgentClientApp
  path: string
}

const isFile = async (path: string) => (await stat(path).catch(() => null))?.isFile() === true
const isDirectory = async (path: string) =>
  (await stat(path).catch(() => null))?.isDirectory() === true

/** The folders in `home` whose name starts with `prefix` (`.claude`, `.codex`). */
async function prefixedFolders(home: string, prefix: string): Promise<string[]> {
  const entries = await readdir(home, { withFileTypes: true }).catch(() => [])
  return entries
    .filter((entry) => entry.isDirectory() && entry.name.startsWith(prefix))
    .map((entry) => join(home, entry.name))
    .sort()
}

/**
 * The configuration files the app offers to write, in order: Claude Desktop's, then Claude
 * Code's, then Codex's. A file is a candidate when it exists, or when its app's folder exists (a
 * Claude Desktop or Codex that has no configuration file yet); never two of the same path.
 */
export async function clientCandidates(options: ClientEnvironment = {}): Promise<Candidate[]> {
  const home = options.home ?? homedir()
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const out: Candidate[] = []
  const seen = new Set<string>()
  const add = (app: DesktopAgentClientApp, path: string) => {
    const key = resolve(path)
    if (seen.has(key)) return
    seen.add(key)
    out.push({ app, path: key })
  }
  const addWhenThere = async (app: DesktopAgentClientApp, path: string) => {
    if ((await isFile(path)) || (await isDirectory(dirname(path)))) add(app, path)
  }

  // Claude Desktop: its folder under Application Support or %APPDATA%; on Windows the Store
  // build keeps it in its package's LocalCache.
  const desktopFile = 'claude_desktop_config.json'
  if (platform === 'darwin')
    await addWhenThere(
      'claude-desktop',
      join(home, 'Library', 'Application Support', 'Claude', desktopFile),
    )
  else if (platform === 'win32') {
    const roaming = env.APPDATA || join(home, 'AppData', 'Roaming')
    await addWhenThere('claude-desktop', join(roaming, 'Claude', desktopFile))
    const packages = join(env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Packages')
    const entries = await readdir(packages, { withFileTypes: true }).catch(() => [])
    for (const entry of entries)
      if (entry.isDirectory() && entry.name.startsWith('Claude_'))
        await addWhenThere(
          'claude-desktop',
          join(packages, entry.name, 'LocalCache', 'Roaming', 'Claude', desktopFile),
        )
  } else
    await addWhenThere(
      'claude-desktop',
      join(env.XDG_CONFIG_HOME || join(home, '.config'), 'Claude', desktopFile),
    )

  // Claude Code: `$CLAUDE_CONFIG_DIR/.claude.json`, `~/.claude.json`, and every `~/.claude*`
  // folder holding a `.claude.json`. Only files that exist: Claude Code makes its own.
  const codeFile = '.claude.json'
  const codeFolders = [
    ...(env.CLAUDE_CONFIG_DIR ? [env.CLAUDE_CONFIG_DIR] : []),
    home,
    ...(await prefixedFolders(home, '.claude')),
  ]
  for (const folder of codeFolders)
    if (await isFile(join(folder, codeFile))) add('claude-code', join(folder, codeFile))

  // Codex: `$CODEX_HOME/config.toml`, then every `~/.codex*` folder (the file made if missing).
  const codexFolders = [
    ...(env.CODEX_HOME ? [env.CODEX_HOME] : []),
    ...(await prefixedFolders(home, '.codex')),
  ]
  for (const folder of codexFolders) await addWhenThere('codex', join(folder, 'config.toml'))
  return out
}

// --- Entries --------------------------------------------------------------------------------

/** What an entry starts or reaches: the stdio shim (its launch), or the cloud's remote MCP. */
export type ClientServer = DesktopAgentConfiguration | DesktopAgentRemoteServer

const isRemote = (server: ClientServer): server is DesktopAgentRemoteServer => 'url' in server

/** Whether `app`'s file can hold an entry for `server` (no remote entry in Claude Desktop's). */
export const appTakes = (app: DesktopAgentClientApp, server: ClientServer) =>
  !(isRemote(server) && app === 'claude-desktop')

/**
 * The remote server to write, when it is one: a plain name and an `https` URL, or `http` on this
 * computer (a local Worker); null for anything else, so a renderer cannot write an arbitrary entry.
 */
export function remoteServer(value: unknown): DesktopAgentRemoteServer | null {
  if (!value || typeof value !== 'object') return null
  const { name, url } = value as Record<string, unknown>
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(name)) return null
  if (typeof url !== 'string') return null
  try {
    const parsed = new URL(url)
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) return null
    if (parsed.username || parsed.password) return null
    return { name, url: parsed.href }
  } catch {
    return null
  }
}

/** The `mcpServers` entry of Claude Desktop, and of Claude Code (with its `type`). */
function jsonServer(app: DesktopAgentClientApp, server: ClientServer) {
  if (isRemote(server)) return { type: 'http', url: server.url }
  const entry = { command: server.command, args: [...server.args], env: { ...server.env } }
  return app === 'claude-code' ? { type: 'stdio', ...entry } : entry
}

/** The `[mcp_servers.<name>]` tables of Codex: the shim's, or the remote MCP's URL. */
export function codexTables(server: ClientServer): string {
  if (isRemote(server))
    return [`[mcp_servers.${tomlKey(server.name)}]`, `url = ${JSON.stringify(server.url)}`].join(
      '\n',
    )
  return [
    `[mcp_servers.${tomlKey(server.name)}]`,
    `command = ${JSON.stringify(server.command)}`,
    `args = ${JSON.stringify(server.args)}`,
    '',
    `[mcp_servers.${tomlKey(server.name)}.env]`,
    ...Object.entries(server.env).map(
      ([key, value]) => `${tomlKey(key)} = ${JSON.stringify(value)}`,
    ),
  ].join('\n')
}

/** A bare TOML key when it can be one, else a quoted one (JSON strings are TOML basic strings). */
const tomlKey = (key: string) => (/^[A-Za-z0-9_-]+$/.test(key) ? key : JSON.stringify(key))

/** The entry as shown before writing: the JSON object under its name, or Codex's tables. */
export function entryText(app: DesktopAgentClientApp, server: ClientServer): string {
  if (app === 'codex') return codexTables(server)
  return JSON.stringify({ [server.name]: jsonServer(app, server) }, null, 2)
}

/** The indentation a JSON file uses (two spaces when it cannot tell). */
function jsonIndent(text: string): string | number {
  const match = /\n([ \t]+)"/.exec(text)
  return match ? match[1]! : 2
}

/** A JSON configuration with the shim's entry set; everything else in it is kept. */
export function withJsonServer(
  text: string,
  app: DesktopAgentClientApp,
  server: ClientServer,
): string {
  const value: unknown = text.trim() ? JSON.parse(text) : {}
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('The file does not hold a JSON object.')
  const config = value as Record<string, unknown>
  const servers = config.mcpServers
  if (servers !== undefined && (!servers || typeof servers !== 'object' || Array.isArray(servers)))
    throw new Error('Its mcpServers is not an object.')
  const next = {
    ...config,
    mcpServers: { ...(servers as object | undefined), [server.name]: jsonServer(app, server) },
  }
  return `${JSON.stringify(next, null, jsonIndent(text))}\n`
}

/** The JSON entry already in a configuration under `name`, as `entryText` shows it. */
function jsonEntry(text: string, name: string): string | null {
  if (!text.trim()) return null
  const servers = (JSON.parse(text) as { mcpServers?: Record<string, unknown> })?.mcpServers
  const server = servers && typeof servers === 'object' ? servers[name] : undefined
  return server === undefined ? null : JSON.stringify({ [name]: server }, null, 2)
}

/** Whether a TOML header line opens the shim's table or one of its sub-tables. */
function ownsHeader(line: string, name: string): boolean {
  const match = /^\s*\[\s*mcp_servers\s*\.\s*("(?:[^"\\]|\\.)*"|'[^']*'|[A-Za-z0-9_-]+)/.exec(line)
  if (!match || line.trim().startsWith('[[')) return false
  const key = match[1]!
  const unquoted = key.startsWith('"')
    ? (JSON.parse(key) as string)
    : key.startsWith("'")
      ? key.slice(1, -1)
      : key
  return unquoted === name
}

/** The lines of a TOML file split into the shim's tables and the rest, in order. */
function codexSections(text: string, name: string): { kept: string[]; owned: string[] } {
  const kept: string[] = []
  const owned: string[] = []
  let inOwned = false
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) inOwned = ownsHeader(line, name)
    ;(inOwned ? owned : kept).push(line)
  }
  return { kept, owned }
}

/**
 * Codex's `config.toml` with the shim's tables replaced (or added at the end); every other line is
 * kept as it was, comments and formatting included.
 */
export function withCodexServer(text: string, server: ClientServer): string {
  const { kept } = codexSections(text, server.name)
  while (kept.length && !kept[kept.length - 1]!.trim()) kept.pop()
  const head = kept.length ? `${kept.join('\n')}\n\n` : ''
  return `${head}${codexTables(server)}\n`
}

/** The shim's tables already in a `config.toml`, or null. */
function codexEntry(text: string, name: string): string | null {
  const { owned } = codexSections(text, name)
  while (owned.length && !owned[owned.length - 1]!.trim()) owned.pop()
  return owned.length ? owned.join('\n') : null
}

/** The file's text with the entry set, by its app's format. */
export function withServer(text: string, app: DesktopAgentClientApp, server: ClientServer): string {
  return app === 'codex' ? withCodexServer(text, server) : withJsonServer(text, app, server)
}

/** Normalised for comparing an entry in a file with the one the app would write. */
const sameEntry = (app: DesktopAgentClientApp, a: string, b: string) =>
  app === 'codex'
    ? a.replace(/\s+/g, '') === b.replace(/\s+/g, '')
    : JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b))

// --- Scan and write -------------------------------------------------------------------------

/** Every candidate with what it holds now and what it would get. */
export async function scanClientFiles(
  server: ClientServer,
  options: ClientEnvironment = {},
): Promise<DesktopAgentClientFile[]> {
  const home = options.home ?? homedir()
  const files: DesktopAgentClientFile[] = []
  for (const { app, path } of await clientCandidates(options)) {
    if (!appTakes(app, server)) continue
    const next = entryText(app, server)
    const exists = await isFile(path)
    let current: string | null = null
    let error: string | null = null
    if (exists)
      try {
        const text = await readFile(path, 'utf8')
        current = app === 'codex' ? codexEntry(text, server.name) : jsonEntry(text, server.name)
      } catch (cause) {
        error =
          cause instanceof SyntaxError
            ? 'The file is not valid JSON, so the app leaves it alone.'
            : "The file couldn't be read."
      }
    files.push({
      app,
      path,
      displayPath: path.startsWith(`${home}${sep}`) ? `~${path.slice(home.length)}` : path,
      exists,
      current,
      next,
      upToDate: current !== null && sameEntry(app, current, next),
      error,
    })
  }
  return files
}

/**
 * Writes the entry into each file: read again at once (an app such as Claude Code rewrites its file
 * while it runs), merged, a copy of the old file kept beside it (`<file>.auxx-backup`), written
 * atomically with the old file's permissions. Only paths the scan offers are written.
 */
export async function writeClientFiles(
  server: ClientServer,
  paths: readonly string[],
  options: ClientEnvironment = {},
): Promise<DesktopAgentClientWrite[]> {
  const candidates = (await clientCandidates(options)).filter(({ app }) => appTakes(app, server))
  const results: DesktopAgentClientWrite[] = []
  for (const requested of paths) {
    const candidate = candidates.find(({ path }) => path === resolve(requested))
    if (!candidate) {
      results.push({
        path: requested,
        ok: false,
        error: 'Not a configuration file the app offers.',
      })
      continue
    }
    const { app, path } = candidate
    try {
      const info = await stat(path).catch(() => null)
      const text = info ? await readFile(path, 'utf8') : ''
      const next = withServer(text, app, server)
      let backup: string | null = null
      if (info) {
        backup = `${path}${BACKUP_SUFFIX}`
        await copyFile(path, backup)
      }
      await writeFileAtomic(path, strToU8(next), info ? info.mode & 0o777 : 0o600)
      results.push({ path, ok: true, backup })
    } catch (cause) {
      results.push({
        path,
        ok: false,
        error:
          cause instanceof SyntaxError
            ? 'The file is not valid JSON, so the app left it alone.'
            : cause instanceof Error
              ? cause.message
              : String(cause),
      })
    }
  }
  return results
}

// --- Claude Desktop extension ---------------------------------------------------------------

/** An entry of Claude Desktop's `extensions-installations.json`, as far as it is read. */
interface InstalledExtension {
  version?: unknown
  manifest?: { name?: unknown; version?: unknown }
}

/** Whether version `a` is older than `b` (dotted numbers; anything else is not older). */
export function olderVersion(a: string, b: string): boolean {
  const parts = (value: string) => value.split(/[.+-]/).slice(0, 3).map(Number)
  const [x, y] = [parts(a), parts(b)]
  if ([...x, ...y].some(Number.isNaN)) return false
  for (let at = 0; at < 3; at += 1)
    if ((x[at] ?? 0) !== (y[at] ?? 0)) return (x[at] ?? 0) < (y[at] ?? 0)
  return false
}

/**
 * Whether Claude Desktop has the extension named `name` installed: its `extensions-installations.json`
 * (an `extensions` map whose entries carry the bundle's `manifest`), in each Claude Desktop folder
 * the scan knows, and whether it is turned on (`Claude Extensions Settings/<id>.json`, `isEnabled`).
 * Not a documented format: anything missing or unreadable is "not installed".
 */
export async function claudeExtensionStatus(
  name: string,
  appVersion: string,
  options: ClientEnvironment = {},
): Promise<DesktopClaudeExtensionStatus> {
  const none = { installed: false, version: null, enabled: false, outdated: false }
  for (const { app, path } of await clientCandidates(options)) {
    if (app !== 'claude-desktop') continue
    const folder = dirname(path)
    try {
      const record = JSON.parse(
        await readFile(join(folder, 'extensions-installations.json'), 'utf8'),
      )
      const entries = Object.entries(record?.extensions ?? {}) as [string, InstalledExtension][]
      const found = entries.find(([, entry]) => entry?.manifest?.name === name)
      if (!found) continue
      const [id, entry] = found
      const raw = entry.version ?? entry.manifest?.version
      const version = typeof raw === 'string' ? raw : null
      let enabled = true
      try {
        const settings = JSON.parse(
          await readFile(join(folder, 'Claude Extensions Settings', `${id}.json`), 'utf8'),
        )
        if (typeof settings?.isEnabled === 'boolean') enabled = settings.isEnabled
      } catch {
        /* No settings file: on, as Claude Desktop installs it. */
      }
      return {
        installed: true,
        version,
        enabled,
        outdated: typeof version === 'string' && olderVersion(version, appVersion),
      }
    } catch {
      /* Not there, or not readable: look in the next folder. */
    }
  }
  return none
}

export interface ClaudeExtensionInput {
  launch: DesktopAgentConfiguration
  /** The shim's bundled script (`agent-shim/auxx-mcp.cjs`). */
  shim: Uint8Array
  /** The app's icon (PNG), when there is one. */
  icon?: Uint8Array | null
  version: string
}

/**
 * The MCP Bundle for Claude Desktop (MCPB manifest 0.3): the shim run by Claude Desktop's own
 * Node, with the endpoint file and the app's executable of this computer named in its arguments
 * (the launch's own, minus the shim path), so it finds the app and can start it in the background.
 * Made on the computer that installs it, so those paths are right there.
 */
export function claudeExtension(input: ClaudeExtensionInput): Uint8Array {
  const { launch } = input
  const shimArgs = launch.args.filter((arg) => basename(arg) !== 'auxx-mcp.cjs')
  const dev = launch.name.endsWith('-dev')
  const manifest = {
    manifest_version: '0.3',
    name: launch.name,
    display_name: dev ? `${APP_NAME} (development)` : APP_NAME,
    version: input.version,
    description: `Read and edit the documents open in the ${APP_NAME} desktop app.`,
    long_description: `Connects Claude to the ${APP_NAME} desktop app on this computer. Keep ${APP_NAME} running with Allow AI agents on; the app asks before a client controls it, and each edit is one undo step named Agent.`,
    author: { name: 'Auxx', url: 'https://builder.auxx.ai' },
    homepage: 'https://builder.auxx.ai',
    ...(input.icon ? { icon: 'icon.png' } : {}),
    server: {
      type: 'node',
      entry_point: 'server/auxx-mcp.cjs',
      mcp_config: {
        command: 'node',
        // biome-ignore lint/suspicious/noTemplateCurlyInString: MCPB's own placeholder, filled by Claude Desktop.
        args: ['${__dirname}/server/auxx-mcp.cjs', ...shimArgs],
        env: {},
      },
    },
    tools_generated: true,
    compatibility: { platforms: ['darwin', 'win32'], runtimes: { node: '>=20.0.0' } },
  }
  return zipSync({
    'manifest.json': strToU8(`${JSON.stringify(manifest, null, 2)}\n`),
    'server/auxx-mcp.cjs': input.shim,
    ...(input.icon ? { 'icon.png': input.icon } : {}),
  })
}
