/**
 * AI agents: the app setting "Allow AI agents" (`AgentAccessCard`), connecting an AI app, the
 * connected apps and the cloud's block when there is one. It is an app setting for this browser,
 * applied at once, so it is not a document's or the project's: it is the **This device** section of
 * the one settings dialog (`ShellSettingsDialog`), opened from the app bar's Settings.
 */
import { Bot, Plug } from 'lucide-react'
import { useState } from 'react'
import {
  AgentAccessCard,
  AgentSessionRows,
  DesktopAgentConnectionHelp,
} from './agent-copy-configuration'
import { AgentImageFolders } from './agent-image-folders'
import { Button } from './components/button'
import { Section, SECTION_FLAT } from './components/section'
import { DialogSidebarSubpage, DialogSidebarSubpages } from './dialog-sidebar'
import { useAgentConnections } from '../shell/agent-connection'
import { useAgentAccess } from '../agent/core/access'
import { useAgentSettingsExtra } from '../shell/ui/agent-settings-extra'
import type { SettingsPageEntry } from '../shell/settings-pages'
import { usePlatform } from '../platform/platform-context'

/** Whether the app offers AI agents (`capabilities.agentApi`; not in the Shopify embed). */
export function useAgentSettingsAvailable(): boolean {
  return usePlatform().capabilities.agentApi
}

/** This device's pages in the settings dialog. */
export const DEVICE_SETTINGS_PAGES: readonly SettingsPageEntry[] = [
  { id: 'agents', label: 'AI agents', icon: <Bot /> },
]

/**
 * The page, laid out like a workspace's AI agents page: the Allow AI agents card, then flat
 * sections. While the switch is on, on desktop **Connect an AI app** with Connect MCP drilling into
 * the setup of Claude Desktop, Claude Code and Codex (`DesktopAgentConnectionHelp`), and **Connected
 * apps** (this session's, with Allow and Disconnect). The cloud's block (sign in, or this device's
 * level and where the account's AI apps are) is its own section, the switch on or off.
 */
export function AgentSettings() {
  const [allowed] = useAgentAccess()
  const { agentEndpoint: endpoint } = usePlatform()
  const extra = useAgentSettingsExtra()
  const { sessions = [] } = useAgentConnections()
  /** The drilled-in page (`connect`), or null. */
  const [subpage, setSubpage] = useState<string | null>(null)
  const main = (
    <div className="flex flex-col gap-3">
      <AgentAccessCard />
      {allowed && endpoint && (
        <Section
          title="Connect an AI app"
          description="Claude Desktop, Claude Code or Codex on this computer, for the documents open in this app."
          actions={
            <Button
              variant="default"
              size="xs"
              data-testid="agent-connect-open"
              onClick={() => setSubpage('connect')}
            >
              <Plug /> Connect MCP
            </Button>
          }
          collapsible={false}
          plainTitle
          className={SECTION_FLAT}
        />
      )}
      {allowed && (
        <Section
          title="Connected apps"
          secondary={String(sessions.length)}
          collapsible={false}
          plainTitle
          className={SECTION_FLAT}
        >
          <AgentSessionRows sessions={sessions} />
        </Section>
      )}
      {/* The folders agents may read images in (desktop app only). */}
      {allowed && <AgentImageFolders />}
      {extra && (
        <Section title="Workspaces" collapsible={false} plainTitle className={SECTION_FLAT}>
          {extra}
        </Section>
      )}
    </div>
  )
  if (!endpoint) return main
  return (
    <DialogSidebarSubpages value={subpage} onValueChange={setSubpage}>
      <DialogSidebarSubpage>{main}</DialogSidebarSubpage>
      <DialogSidebarSubpage value="connect" label="Connect MCP">
        <DesktopAgentConnectionHelp />
      </DialogSidebarSubpage>
    </DialogSidebarSubpages>
  )
}
