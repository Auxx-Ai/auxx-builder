/**
 * What the entry adds to Settings › Allow AI agents (the design and PDF settings'
 * `AgentAccessCard`): the web entry's remote connections (the remote MCP URL, the Claude Code line
 * and the account's connections with Revoke). The shell and `src/ui` know nothing of the cloud: the
 * entry hands the node to `startApp` (`src/app/app-root.tsx`), which provides it here. Nothing is
 * provided in the Shopify embed and on desktop, so their settings are unchanged.
 */
import { createContext, type ReactNode, useContext } from 'react'

const AgentSettingsExtraContext = createContext<ReactNode>(null)

export function AgentSettingsExtraProvider({
  extra,
  children,
}: {
  extra: ReactNode
  children?: ReactNode
}) {
  return (
    <AgentSettingsExtraContext.Provider value={extra}>
      {children}
    </AgentSettingsExtraContext.Provider>
  )
}

/** The provided addition to the AI agents setting, or null. */
export function useAgentSettingsExtra(): ReactNode {
  return useContext(AgentSettingsExtraContext)
}
