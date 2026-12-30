/**
 * One-click setup of an AI app on desktop, in Settings › AI agents under the app picker: Install in
 * Claude Desktop (the `.mcpb` extension), and the app's configuration files found on this computer,
 * each with a check box, the change shown before it is written. Every `~/.claude*` and `~/.codex*`
 * configuration is listed, never one assumed file. With `remote` (Connect MCP) the entry is the
 * cloud's remote MCP URL, for Claude Code and Codex only, signed in from the AI app afterwards.
 */
import { listenAppWindows } from '../app-windows/listen'
import { useCallback, useEffect, useState } from 'react'
import { APP_NAME } from '../config/app-edition'
import type {
  AgentClientApp,
  AgentClientFile,
  AgentClientSetupHost,
  AgentRemoteServer,
  ClaudeExtensionStatus,
} from '../platform/agent-clients'
import { AgentSnippet } from './agent-connection-help'
import { Button } from './components/button'
import { Checkbox } from './components/checkbox'
import { toast } from './components/sonner'

/** The app's name as the connected apps list shows it (`clientDisplayName` in the main process). */
export const AGENT_CLIENT_LABEL: Record<AgentClientApp, string> = {
  'claude-desktop': 'Claude Desktop',
  'claude-code': 'Claude Code',
  codex: 'Codex',
}

/** What to do after writing, so the app reads its configuration again. */
const RELOAD_TEXT: Record<AgentClientApp, string> = {
  'claude-desktop': 'Quit Claude Desktop completely and open it again.',
  'claude-code': 'Start a new Claude Code session to use it.',
  codex: 'Start a new Codex session to use it.',
}

/** After writing a remote entry: what to do so the app reads it and signs in. */
function remoteReloadText(app: AgentClientApp, name: string): string {
  return app === 'codex'
    ? `Run codex mcp login ${name} and sign in to ${APP_NAME}.`
    : `Start a new Claude Code session, run /mcp and sign in to ${APP_NAME}.`
}

function fileState(file: AgentClientFile): string {
  if (file.error) return file.error
  if (file.upToDate) return 'Set up'
  if (file.current) return `Has an older ${APP_NAME} entry`
  return file.exists ? 'Not set up' : 'Not created yet'
}

/** What the selection starts as: every file that can be written and is not set up. */
const defaultSelection = (files: readonly AgentClientFile[]) =>
  new Set(files.filter((file) => !file.error && !file.upToDate).map((file) => file.path))

export function AgentClientSetup({
  app,
  host,
  connected = false,
  remote,
}: {
  app: AgentClientApp
  host: AgentClientSetupHost
  /** The app is in the connected apps list now. */
  connected?: boolean
  /** The cloud's remote MCP instead of the desktop app's shim (Claude Code and Codex). */
  remote?: AgentRemoteServer
}) {
  const remoteName = remote?.name
  const remoteUrl = remote?.url
  const [all, setAll] = useState<AgentClientFile[] | null>(null)
  const [scanError, setScanError] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [reviewing, setReviewing] = useState(false)
  const [busy, setBusy] = useState(false)
  /** Claude Desktop's extension, on This device only (null: not read yet, or unknown). */
  const [extension, setExtension] = useState<ClaudeExtensionStatus | null>(null)
  const local = !remoteName

  const rescan = useCallback(async () => {
    try {
      const files = await host.scan(
        remoteName && remoteUrl ? { name: remoteName, url: remoteUrl } : undefined,
      )
      setAll(files)
      setScanError(false)
      return files
    } catch {
      setScanError(true)
      return null
    }
  }, [host, remoteName, remoteUrl])
  const recheckExtension = useCallback(async () => {
    if (!local) return
    setExtension(await host.claudeExtensionStatus().catch(() => null))
  }, [host, local])
  useEffect(() => {
    void rescan()
    void recheckExtension()
  }, [rescan, recheckExtension])
  // Back from installing in Claude Desktop (or editing a file by hand): read everything again.
  useEffect(() => {
    const onFocus = () => {
      void rescan()
      void recheckExtension()
    }
    return listenAppWindows('window', 'focus', onFocus)
  }, [rescan, recheckExtension])
  const files = (all ?? []).filter((file) => file.app === app)
  // A new app or a new scan: the default selection, out of review.
  useEffect(() => {
    setSelected(defaultSelection((all ?? []).filter((file) => file.app === app)))
    setReviewing(false)
  }, [all, app])

  const label = AGENT_CLIENT_LABEL[app]
  /** Claude Desktop with the extension installed: open it; the file list would connect twice. */
  const installed = app === 'claude-desktop' && local && !!extension?.installed
  const setUp = files.filter((file) => file.upToDate)
  const chosen = files.filter((file) => selected.has(file.path))

  const install = async () => {
    setBusy(true)
    try {
      const result = await host.installClaudeExtension()
      if (!result.ok) toast.error(result.error ?? "Couldn't make the Claude Desktop extension.")
      else if (result.revealed)
        toast.info(`Open the ${APP_NAME} extension file with Claude Desktop to install it.`)
      else toast.success('Claude Desktop shows the extension. Choose Install there.')
    } finally {
      setBusy(false)
    }
  }

  const openClaude = async () => {
    if (!(await host.openClaudeDesktop().catch(() => false)))
      toast.error("Couldn't open Claude Desktop.")
  }

  const write = async () => {
    setBusy(true)
    try {
      const results = await host.write(
        chosen.map((file) => file.path),
        remote,
      )
      const failed = results.filter((result) => !result.ok)
      for (const result of failed) toast.error(`${result.path}: ${result.error ?? 'Not written.'}`)
      if (failed.length < results.length)
        toast.success(
          `${results.length - failed.length === 1 ? 'File' : 'Files'} written. ${
            remote ? remoteReloadText(app, remote.name) : RELOAD_TEXT[app]
          }`,
        )
      await rescan()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="agent-client-setup">
      <p className="text-xs" data-testid="agent-client-status">
        {connected
          ? `${label} is connected.`
          : installed
            ? extension?.enabled === false
              ? 'Installed in Claude Desktop, but turned off there (Settings › Extensions).'
              : `Installed in Claude Desktop${extension?.version ? ` (version ${extension.version})` : ''}. Open Claude Desktop to use it.`
            : setUp.length
              ? `Set up in ${setUp.map((file) => file.displayPath).join(', ')}.`
              : `${label} is not set up yet.`}
      </p>
      {installed && (
        <div className="flex flex-wrap items-center gap-1">
          <Button size="sm" variant="default" disabled={busy} onClick={() => void openClaude()}>
            Open Claude Desktop
          </Button>
          {extension?.outdated && (
            <Button size="sm" disabled={busy} onClick={() => void install()}>
              Update in Claude Desktop
            </Button>
          )}
        </div>
      )}
      {installed && files.some((file) => file.current) && (
        <p role="alert" className="text-xs text-destructive">
          claude_desktop_config.json also has an {APP_NAME} entry, so Claude Desktop connects twice.
          Remove that entry from the file.
        </p>
      )}
      {app === 'claude-desktop' && local && !installed && (
        <div className="flex flex-col items-start gap-1">
          <Button size="sm" variant="default" disabled={busy} onClick={() => void install()}>
            Install in Claude Desktop
          </Button>
          <p className="text-xs text-muted-foreground">
            Claude Desktop shows what it installs and asks you to confirm. Use the extension or the
            configuration file below, not both, or Claude Desktop connects twice.
          </p>
        </div>
      )}
      {!installed && (
        <>
          <span className="text-xs font-medium">
            {app === 'claude-desktop' && !remote
              ? 'Or write the configuration file'
              : 'Configuration files'}
          </span>
          {scanError && (
            <p role="alert" className="text-xs text-destructive">
              Couldn't look for configuration files. Set it up by hand below.
            </p>
          )}
          {all && !files.length && (
            <p className="text-xs text-muted-foreground">
              No {label} configuration found on this computer. Open {label} once, or set it up by
              hand below.
            </p>
          )}
          {!!files.length && !reviewing && (
            <>
              <ul className="flex flex-col gap-1" data-testid="agent-client-files">
                {files.map((file) => (
                  <li key={file.path} className="flex items-start gap-2 text-xs">
                    <Checkbox
                      className="mt-0.5"
                      aria-label={file.displayPath}
                      checked={selected.has(file.path)}
                      disabled={!!file.error || busy}
                      onCheckedChange={(checked) =>
                        setSelected((current) => {
                          const next = new Set(current)
                          if (checked === true) next.add(file.path)
                          else next.delete(file.path)
                          return next
                        })
                      }
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-mono" title={file.path}>
                        {file.displayPath}
                      </span>
                      <span className={file.error ? 'text-destructive' : 'text-muted-foreground'}>
                        {fileState(file)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
              <div>
                <Button
                  size="sm"
                  disabled={!chosen.length || busy}
                  onClick={() => setReviewing(true)}
                >
                  Review changes…
                </Button>
              </div>
            </>
          )}
          {reviewing && (
            <div className="flex flex-col gap-2" data-testid="agent-client-review">
              {chosen.map((file) => (
                <div key={file.path} className="flex flex-col gap-1 rounded-md border p-2">
                  <span className="truncate font-mono text-xs" title={file.path}>
                    {file.displayPath}
                  </span>
                  {file.current ? (
                    <AgentSnippet
                      label="Now"
                      value={file.current}
                      copyLabel="Copy the current entry"
                    />
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {file.exists ? `No ${APP_NAME} entry now.` : 'The file will be created.'}
                    </p>
                  )}
                  <AgentSnippet
                    label={file.current ? 'After' : 'Added'}
                    value={file.next}
                    copyLabel="Copy the new entry"
                  />
                </div>
              ))}
              <p className="text-xs text-muted-foreground">
                Everything else in the {chosen.length === 1 ? 'file stays' : 'files stays'} as it
                is. A copy of each file is kept beside it, ending in .auxx-backup.
              </p>
              <div className="flex gap-1">
                <Button size="sm" variant="default" disabled={busy} onClick={() => void write()}>
                  {chosen.length === 1 ? 'Write the file' : `Write ${chosen.length} files`}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setReviewing(false)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
