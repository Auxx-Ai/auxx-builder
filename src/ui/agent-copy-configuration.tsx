/**
 * The parts of Settings › This device › AI agents (laid out in `agent-settings-page.tsx`): the
 * per-browser switch as a settings row (`SettingsRow` in a `SettingsCard`; a device value, not a
 * registry preference), the connected apps, and on desktop the setup of Claude Desktop, Claude Code
 * and Codex, all starting the app's stdio shim (the Connect MCP subpage).
 */
import { Plug, Unplug } from 'lucide-react'
import { useEffect, useState } from 'react'
import { APP_NAME } from '../config/app-edition'
import type { AgentEndpointLaunch } from '../platform/platform'
import { AGENT_CLIENT_LABEL, AgentClientSetup } from './agent-client-setup'
import {
  AgentAppSelector,
  AgentSnippet,
  AgentStarterPrompt,
  type AgentApp,
} from './agent-connection-help'
import { Section, SECTION_FLAT } from './components/section'
import { useAgentAccess } from '../agent/core/access'
import { usePlatform } from '../platform/platform-context'
import {
  AGENT_SESSION_CONSENT_TEXT,
  type AgentSession,
  useAgentConnections,
} from '../shell/agent-connection'
import { useAgentSettingsExtra } from '../shell/ui/agent-settings-extra'
import {
  claudeCodeCommand,
  claudeDesktopConfiguration,
  codexCommand,
  codexConfiguration,
} from './agent-configuration'
import { SettingsCard, SettingsRow } from '../shell/ui/preferences/preference-row'
import { Button } from './components/button'
import { IconButton } from './components/icon-button'
import { TreeRow } from './components/tree-row'
import { TreeRowList } from './components/tree-row-list'
import { Switch } from './components/switch'

/**
 * Local setup, shared by Design Settings and PDF settings: one-click setup where the desktop app
 * offers it (`AgentClientSetup`), with the texts to copy under Set up by hand.
 */
export function DesktopAgentConnectionHelp() {
  const { agentEndpoint: endpoint, capabilities } = usePlatform()
  const clients = endpoint?.clients
  const { sessions = [] } = useAgentConnections()
  const [app, setApp] = useState<AgentApp>('claude-desktop')
  const [launch, setLaunch] = useState<AgentEndpointLaunch | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    if (endpoint)
      void endpoint.launch().then(
        (value) => {
          if (active) setLaunch(value)
        },
        () => {
          if (active)
            setError(
              "Couldn't read the desktop connection configuration. Reopen Settings to try again.",
            )
        },
      )
    return () => {
      active = false
    }
  }, [endpoint])
  const manualSetup = (
    <>
      {launch &&
        (app === 'claude-desktop' ? (
          <>
            <p className="text-xs text-muted-foreground">
              Add this entry to claude_desktop_config.json, then restart Claude Desktop.
            </p>
            <AgentSnippet
              label="Claude Desktop configuration"
              value={claudeDesktopConfiguration(launch)}
              testId="agent-copy-claude-desktop"
            />
          </>
        ) : (
          <>
            <p className="text-xs text-muted-foreground">
              Run this command in a terminal, then reconnect your AI app.
            </p>
            <AgentSnippet
              label={app === 'codex' ? 'Codex command' : 'Claude Code command'}
              value={app === 'codex' ? codexCommand(launch) : claudeCodeCommand(launch)}
              testId={app === 'codex' ? 'agent-copy-codex' : 'agent-copy-claude-code'}
            />
            {app === 'codex' && (
              <Section title="Manual configuration" initialOpen={false} className={SECTION_FLAT}>
                <div className="flex flex-col gap-2">
                  <p className="text-xs text-muted-foreground">
                    Add this to ~/.codex/config.toml, then reconnect Codex.
                  </p>
                  <AgentSnippet label="Codex configuration" value={codexConfiguration(launch)} />
                </div>
              </Section>
            )}
          </>
        ))}
    </>
  )
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <AgentAppSelector local value={app} onChange={setApp} />
      <p className="text-xs text-muted-foreground">
        Connect to the document open in this desktop app. Keep {APP_NAME} running with Allow AI
        agents on.
        {capabilities.cloud &&
          ' For your workspace’s cloud documents, use Connect MCP in your account’s AI agents settings.'}
      </p>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {!launch && !error && (
        <p className="text-xs text-muted-foreground">Reading connection configuration…</p>
      )}
      {clients && app !== 'chatgpt' && (
        <AgentClientSetup
          app={app}
          host={clients}
          connected={sessions.some(
            (session) =>
              session.consent === 'allowed' && session.clientName === AGENT_CLIENT_LABEL[app],
          )}
        />
      )}
      {clients ? (
        <Section title="Set up by hand" initialOpen={false} className={SECTION_FLAT}>
          <div className="flex flex-col gap-2">{manualSetup}</div>
        </Section>
      ) : (
        manualSetup
      )}
      <AgentStarterPrompt />
    </div>
  )
}

/**
 * The apps connected in this session as the workspace's Connections list draws them (a compact
 * `TreeRow` each): the name, allowed, refused (with Allow; improvement plan IL-11: a refusal is no
 * longer final until the app reconnects) or not asked yet, and Disconnect.
 */
export function AgentSessionRows({ sessions }: { sessions: readonly AgentSession[] }) {
  if (!sessions.length)
    return (
      <p className="text-sm text-muted-foreground" data-testid="agent-sessions-empty">
        No AI apps are connected.
      </p>
    )
  return (
    <div role="list" aria-label="Connected apps" className="-mx-1" data-testid="agent-sessions">
      <TreeRowList
        items={[...sessions]}
        getKey={(session) => session.id}
        renderRow={(session) => (
          <div role="listitem">
            <TreeRow
              compact
              icon={<Plug />}
              title={session.clientName}
              secondary={AGENT_SESSION_CONSENT_TEXT[session.consent]}
              endActions={
                <>
                  {session.allow && (
                    <Button variant="ghost" size="xs" onClick={session.allow}>
                      Allow
                    </Button>
                  )}
                  <IconButton
                    label={`Disconnect ${session.clientName}`}
                    tooltip="Disconnect"
                    size="icon-xs"
                    onClick={session.disconnect}
                  >
                    <Unplug />
                  </IconButton>
                </>
              }
            />
          </div>
        )}
      />
    </div>
  )
}

/**
 * "Allow AI agents", applied at once (not by Apply or Save), as one row of a settings card
 * (UP12). The rest of the page (connecting an app, the connected apps, the cloud's block) is
 * `AgentSettings`. Nothing where the target offers no `window.auxx`.
 */
export function AgentAccessCard() {
  const { capabilities, agentEndpoint: endpoint } = usePlatform()
  const [allowed, setAllowed] = useAgentAccess()
  const extra = useAgentSettingsExtra()
  if (!capabilities.agentApi) return null
  return (
    <SettingsCard testId="agent-access-card">
      <SettingsRow
        label="Allow AI agents"
        description={
          endpoint
            ? 'Applied at once. Connected AI apps can read and edit the open document after you allow them; each edit is one undo step named Agent.'
            : extra
              ? 'For this browser, applied at once. AI agents that drive this browser (window.auxx) and AI apps connected to your account can read and edit the open document after you allow them; each edit is one undo step named Agent.'
              : 'For this browser, applied at once. AI agents that drive this browser can read and edit the open document through window.auxx; each edit is one undo step named Agent.'
        }
        control={
          <Switch
            size="sm"
            checked={allowed}
            aria-label="Allow AI agents"
            data-testid="agent-access-switch"
            onCheckedChange={setAllowed}
          />
        }
      />
    </SettingsCard>
  )
}
