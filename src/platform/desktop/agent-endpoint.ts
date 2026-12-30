/**
 * The renderer's side of the desktop MCP endpoint: it answers the main process's tool listing and
 * calls, tells the main process when the tool list changes, and gives the app the endpoint's
 * status, consent questions and launch command (`AgentEndpointHost`). Since OP1 to OP3 it lists a
 * fixed list as the cloud MCP does and runs a call naming a closed library document in the app's
 * in-app runner, which the app lends it (`registerRunner`); `./agent-endpoint-tools.ts` holds both
 * rules.
 */
import { agentHostNames, subscribeAgentRegistry } from '../../agent/core/registry'
import type { AgentEndpointHost, AgentEndpointRunner, AgentEndpointStatus } from '../platform'
import { createEndpointTools } from './agent-endpoint-tools'
import type { AuxxDesktopAgent, DesktopAgentStatus } from './bridge-types'

const IDLE: AgentEndpointStatus = Object.freeze({ listening: false, error: null, clients: [] })

/** Starts answering the main process at once; the app adds the setting and consent. */
export function desktopAgentEndpoint(agent: AuxxDesktopAgent): AgentEndpointHost {
  let status: AgentEndpointStatus = IDLE
  const listeners = new Set<() => void>()
  let consent: ((request: { clientName: string }) => Promise<boolean>) | null = null
  const update = (next: DesktopAgentStatus) => {
    status = next
    for (const listener of [...listeners]) listener()
  }

  // OP2: the in-app runners the app lends, the most recent first.
  const runners: AgentEndpointRunner[] = []
  // A kind described late (its code loaded after a listing) is a list change: `check` below.
  const tools = createEndpointTools(
    () => runners.at(-1) ?? null,
    () => check(),
  )

  agent.serve({
    listTools: () => tools.listTools(),
    call: (name, input, options) => tools.call(name, input, options),
    // DW12: a call naming a document by an id no window reported goes where it is open.
    holds: (documentId) => agentHostNames(documentId),
    consent: (request) => (consent ? consent(request) : Promise.resolve(false)),
  })
  // Several registry changes in one task (a host and its tools) make one check, and only a list
  // that changed is told (OP3: a tab mounting its tools changes nothing; the app's tools for any
  // document loading at start do).
  let scheduled = false
  let listed: string | null = null
  const check = () => {
    if (scheduled) return
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      void tools.listTools().then(
        (list) => {
          const names = JSON.stringify(list.map((tool) => tool.name))
          if (names === listed) return
          listed = names
          agent.toolsChanged()
        },
        () => {},
      )
    })
  }
  subscribeAgentRegistry(check)
  agent.onStatus(update)
  void agent.status().then(update, () => {})

  return {
    setEnabled: (enabled) => void agent.setEnabled(enabled).then(update, () => {}),
    status: () => status,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    disconnect: (clientId) => agent.disconnect(clientId),
    allow: (sessionId) => agent.allow(sessionId),
    onConsentRequest(handler) {
      consent = handler
      return () => {
        if (consent === handler) consent = null
      }
    },
    launch: () => agent.configuration(),
    registerRunner(runner) {
      runners.push(runner)
      tools.runnerChanged()
      check()
      return () => {
        const index = runners.indexOf(runner)
        if (index < 0) return
        runners.splice(index, 1)
        tools.runnerChanged()
        check()
      }
    },
    ...(agent.clients ? { clients: agent.clients } : {}),
  }
}
