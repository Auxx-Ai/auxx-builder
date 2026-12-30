/**
 * The Copy configuration texts of Settings › AI agents: how Claude Desktop, Claude Code and Codex
 * start the desktop app's stdio shim (the app's own executable run as Node, the shim and the
 * endpoint file it reads).
 */
import type { AgentEndpointLaunch } from '../platform/platform'

/** The `mcpServers` entry for `claude_desktop_config.json`. */
export function claudeDesktopConfiguration(launch: AgentEndpointLaunch): string {
  const server = { command: launch.command, args: [...launch.args], env: { ...launch.env } }
  return JSON.stringify({ mcpServers: { [launch.name]: server } }, null, 2)
}

/** A shell word: single quotes on macOS and Linux, double quotes for Windows paths. */
function quote(word: string, windows: boolean): string {
  if (/^[\w./:=@-]+$/.test(word)) return word
  return windows ? `"${word.replace(/"/g, '\\"')}"` : `'${word.replace(/'/g, `'\\''`)}'`
}

/** The `claude mcp add` line for Claude Code. */
export function claudeCodeCommand(launch: AgentEndpointLaunch): string {
  const windows = /^[A-Za-z]:\\/.test(launch.command)
  const env = Object.entries(launch.env).flatMap(([key, value]) => [
    '-e',
    quote(`${key}=${value}`, windows),
  ])
  return [
    'claude mcp add',
    launch.name,
    '--scope user',
    ...env,
    '--',
    quote(launch.command, windows),
    ...launch.args.map((arg) => quote(arg, windows)),
  ].join(' ')
}

/** Codex starts the same local helper as the Claude clients. */
export function codexCommand(launch: AgentEndpointLaunch): string {
  const windows = /^[A-Za-z]:\\/.test(launch.command)
  return [
    'codex mcp add',
    launch.name,
    ...Object.entries(launch.env).flatMap(([key, value]) => [
      '--env',
      quote(`${key}=${value}`, windows),
    ]),
    '--',
    quote(launch.command, windows),
    ...launch.args.map((arg) => quote(arg, windows)),
  ].join(' ')
}

/** JSON strings are also valid TOML basic strings, including escaped Windows paths. */
export function codexConfiguration(launch: AgentEndpointLaunch): string {
  return [
    `[mcp_servers.${launch.name}]`,
    `command = ${JSON.stringify(launch.command)}`,
    `args = ${JSON.stringify(launch.args)}`,
    '',
    `[mcp_servers.${launch.name}.env]`,
    ...Object.entries(launch.env).map(
      ([key, value]) => `${JSON.stringify(key)} = ${JSON.stringify(value)}`,
    ),
  ].join('\n')
}
