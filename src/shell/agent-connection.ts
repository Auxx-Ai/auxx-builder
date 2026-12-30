/**
 * Who is connected to the desktop MCP endpoint, or remotely through a cloud document's room, for
 * the app bar's "Agent connected" chip (`ui/agent-connection-chip.tsx`). The app root publishes it
 * from the platform (`src/app/agent-endpoint.tsx`, `src/cloud/ui/document-room.tsx`); the shell
 * only reads it, so both apps' headers show the chip without knowing the platform. Settings › Allow
 * AI agents lists every session, allowed or refused, with Allow and Disconnect (`sessions`,
 * improvement plan IL-11).
 */
import { useSyncExternalStore } from 'react'

/**
 * Where a session stands: its client allowed in this app session, refused (`allow` lets it in), or
 * connected but not asked yet (it has made no call).
 */
export type AgentSessionConsent = 'allowed' | 'denied' | 'not-asked'

/** A session's consent from the endpoint's two flags (neither set: not asked yet). */
export const agentSessionConsent = (client: {
  allowed: boolean
  denied: boolean
}): AgentSessionConsent => (client.denied ? 'denied' : client.allowed ? 'allowed' : 'not-asked')

/** How Settings › Allow AI agents names each consent beside the client's name. */
export const AGENT_SESSION_CONSENT_TEXT: Readonly<Record<AgentSessionConsent, string>> = {
  allowed: 'Connected',
  denied: 'Not allowed',
  'not-asked': 'Not asked yet',
}

/** One client session as Settings › Allow AI agents lists it. */
export interface AgentSession {
  /** Unique among the sessions of its source. */
  readonly id: string
  readonly clientName: string
  readonly consent: AgentSessionConsent
  /** Allows a refused session; absent when it is not refused. */
  readonly allow?: () => void
  /** Ends it (it is asked again when it calls or reconnects). */
  readonly disconnect: () => void
}

export interface AgentConnectionState {
  /** The names of the connected clients ("Claude Code", …). */
  readonly clients: readonly string[]
  /** Ends every connection; null when there is nothing to end. */
  readonly disconnect: (() => void) | null
  /** Every session, allowed or refused (absent: none). */
  readonly sessions?: readonly AgentSession[]
}

const NONE: AgentConnectionState = Object.freeze({ clients: [], disconnect: null, sessions: [] })
const sources = new Map<string, AgentConnectionState>()
let state: AgentConnectionState = NONE
const listeners = new Set<() => void>()

/**
 * Publishes the connections of one source (the app root only): `desktop` for the desktop endpoint,
 * `cloud` for remote clients relayed through a cloud document's room, `cloud-window` for those of
 * the desktop window that hosts the user room, shown in the app's other windows (document windows).
 * The chip shows every source's clients; its Disconnect ends them all.
 */
export function setAgentConnections(
  next: AgentConnectionState | null,
  source: 'desktop' | 'cloud' | 'cloud-window' = 'desktop',
): void {
  if (next?.clients.length || next?.sessions?.length) sources.set(source, next)
  else sources.delete(source)
  const all = [...sources.values()]
  state = all.length
    ? Object.freeze({
        clients: all.flatMap((entry) => entry.clients),
        sessions: all.flatMap((entry) => entry.sessions ?? []),
        disconnect: all.some((entry) => entry.disconnect && entry.clients.length)
          ? () => {
              for (const entry of all) entry.disconnect?.()
            }
          : null,
      })
    : NONE
  for (const listener of [...listeners]) listener()
}

/** The connections now. */
export function agentConnections(): AgentConnectionState {
  return state
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The connections for a component, updated when they change. */
export function useAgentConnections(): AgentConnectionState {
  return useSyncExternalStore(subscribe, agentConnections, () => NONE)
}
