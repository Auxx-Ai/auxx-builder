/**
 * Starting Auxx Builder from the stdio shim (headless document tools): an MCP client starts the
 * shim when it needs the app's tools, and the app may not be running. When the person has allowed
 * AI agents (`agent-settings.json`, which the app writes beside the endpoint file), the shim starts
 * the app in the background (`--background`: no window shown, the app in the menu bar or system
 * tray with a hidden window serving agents) and waits for its endpoint. With agents not allowed it
 * never starts the app and answers "not running", as before.
 *
 * How it finds the executable: the configuration Settings › AI agents copies names it
 * (`--launch <executable>`, and `--launch-arg <folder>` for an unpackaged build, whose executable
 * is Electron's and needs the app's folder). An older configuration without them still works, since
 * MCP clients start the shim through the app's own executable with `ELECTRON_RUN_AS_NODE=1`: that
 * executable (`process.execPath`) is the app, and an unpackaged build's app folder is the one
 * above the shim's (`dist-desktop/`). Packaged, the shim sits in the app's resources.
 */
import { spawn as nodeSpawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { basename, dirname, join, sep } from 'node:path'
import { BACKGROUND_ARGUMENT } from '../main/background.ts'

export { BACKGROUND_ARGUMENT }

/** How to start the app: its executable and the arguments before `--background`. */
export interface AppLaunch {
  command: string
  args: string[]
}

/** Every value after a `flag`. */
function values(args: readonly string[], flag: string): string[] {
  const out: string[] = []
  for (let at = args.indexOf(flag); at >= 0; at = args.indexOf(flag, at + 1))
    if (args[at + 1]) out.push(args[at + 1]!)
  return out
}

/** Whether the shim at `scriptPath` is a packaged app's resource. */
export function packagedShim(scriptPath: string): boolean {
  return (
    scriptPath.includes(`${sep}Resources${sep}agent-shim${sep}`) ||
    scriptPath.includes(`${sep}resources${sep}agent-shim${sep}`)
  )
}

/**
 * How to start the app: `--launch` (with its `--launch-arg`s) from the configuration, else the
 * executable running the shim when it is the app's (not a plain `node`), with the app's folder for
 * an unpackaged build. Null: the shim cannot tell, and never starts anything.
 */
export function launchFromArgs(
  args: readonly string[],
  execPath: string = process.execPath,
  scriptPath: string = process.argv[1] ?? '',
): AppLaunch | null {
  const [command] = values(args, '--launch')
  if (command) return { command, args: values(args, '--launch-arg') }
  const name = basename(execPath).toLowerCase()
  if (!execPath || name === 'node' || name === 'node.exe') return null
  if (packagedShim(scriptPath)) return { command: execPath, args: [] }
  return scriptPath ? { command: execPath, args: [dirname(dirname(scriptPath))] } : null
}

/** The app's agent settings beside its endpoint file (`<userData>/agent-settings.json`). */
export const settingsFileFor = (endpointFile: string): string =>
  join(dirname(endpointFile), 'agent-settings.json')

/** Whether the person allowed AI agents, as the app last saved it. */
export async function agentsAllowed(settingsFile: string): Promise<boolean> {
  try {
    return JSON.parse(await readFile(settingsFile, 'utf8'))?.allowAgents === true
  } catch {
    return false
  }
}

/** The environment without the switch that makes the app's executable run as Node. */
export function appEnvironment(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const { ELECTRON_RUN_AS_NODE: _node, ...rest } = env
  return rest
}

type Spawn = (
  command: string,
  args: readonly string[],
  options: { detached: boolean; stdio: 'ignore'; env: NodeJS.ProcessEnv },
) => { unref(): void; on(event: 'error', listener: (error: Error) => void): unknown }

/**
 * Starts the app in the background, detached so it outlives the shim; false when it could not be
 * started.
 */
export function startApp(launch: AppLaunch, spawn: Spawn = nodeSpawn as unknown as Spawn): boolean {
  try {
    const child = spawn(launch.command, [...launch.args, BACKGROUND_ARGUMENT], {
      detached: true,
      stdio: 'ignore',
      env: appEnvironment(),
    })
    child.on('error', () => {})
    child.unref()
    return true
  } catch {
    return false
  }
}

/**
 * The shim's starter: at most once per `cooldownMs`, only with agents allowed and a known
 * executable; true when it started the app.
 */
export function appStarter(options: {
  endpointFile: string
  launch: AppLaunch | null
  start?: (launch: AppLaunch) => boolean
  cooldownMs?: number
  now?: () => number
  log?: (message: string) => void
}): () => Promise<boolean> {
  const { launch, cooldownMs = 60_000, now = Date.now, log = () => {} } = options
  const start = options.start ?? startApp
  let lastStart = Number.NEGATIVE_INFINITY
  return async () => {
    if (!launch) return false
    if (now() - lastStart < cooldownMs) return false
    if (!(await agentsAllowed(settingsFileFor(options.endpointFile)))) return false
    lastStart = now()
    log(`starting ${launch.command} in the background`)
    return start(launch)
  }
}
