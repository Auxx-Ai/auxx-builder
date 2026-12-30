/**
 * The local MCP server's part in the page: it listens only while "Allow AI agents" is on, asks once
 * per client and session before an agent may use the app, and publishes the connections for the
 * app bar and Settings › Allow AI agents.
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useAgentAccess } from '../agent/core/access'
import type { AgentEndpointHost } from '../platform/platform'
import { usePlatform } from '../platform/platform-context'
import { agentSessionConsent, setAgentConnections } from '../shell/agent-connection'
import { AgentConsentDialog } from '../ui/agent-consent-dialog'

interface Question {
  clientName: string
  resolve: (allowed: boolean) => void
}

function Endpoint({ endpoint }: { endpoint: AgentEndpointHost }) {
  const [allowed] = useAgentAccess()
  useEffect(() => endpoint.setEnabled(allowed), [endpoint, allowed])
  const status = useSyncExternalStore(endpoint.subscribe, endpoint.status, endpoint.status)
  useEffect(() => {
    setAgentConnections({
      clients: status.clients.filter((client) => client.allowed).map((client) => client.clientName),
      disconnect: () => void endpoint.disconnect(),
      sessions: status.clients.map((client) => ({
        id: client.id,
        clientName: client.clientName,
        consent: agentSessionConsent(client),
        ...(client.denied ? { allow: () => void endpoint.allow(client.id) } : {}),
        disconnect: () => void endpoint.disconnect(client.id),
      })),
    })
    return () => setAgentConnections(null)
  }, [endpoint, status])
  // One question at a time, in the order they came.
  const [questions, setQuestions] = useState<readonly Question[]>([])
  useEffect(
    () =>
      endpoint.onConsentRequest(
        ({ clientName }) =>
          new Promise<boolean>((resolve) =>
            setQuestions((waiting) => [...waiting, { clientName, resolve }]),
          ),
      ),
    [endpoint],
  )
  return (
    <AgentConsentDialog
      clientName={questions[0]?.clientName ?? null}
      onAnswer={(answer) => {
        questions[0]?.resolve(answer)
        setQuestions((waiting) => waiting.slice(1))
      }}
    />
  )
}

export function AgentEndpoint() {
  const endpoint = usePlatform().agentEndpoint
  return endpoint ? <Endpoint endpoint={endpoint} /> : null
}
