/**
 * The tab's one `AgentHost` (`./types.ts`): installed by whatever runs the agent (the cloud
 * backend's adapter once `IA-3` lands; the fake of `./fake-host.ts` in development and tests).
 * Until one is installed the agent is off (IA25: no cloud account), so the Shopify embed and
 * production web show nothing.
 */
import { useSyncExternalStore } from 'react'
import type { AgentAvailability, AgentExternal, AgentHost } from './types'

const OFF: AgentAvailability = { state: 'off' }

let host: AgentHost | null = null
let unsubscribeAvailability: (() => void) | null = null
const listeners = new Set<() => void>()
const notify = () => {
  for (const listener of [...listeners]) listener()
}

/** Installs the tab's host (null: none, the agent is off). Returns the uninstall. */
export function installAgentHost(next: AgentHost | null): () => void {
  unsubscribeAvailability?.()
  host = next
  unsubscribeAvailability = next?.availability.subscribe(notify) ?? null
  notify()
  return () => {
    if (host === next) installAgentHost(null)
  }
}

export function agentHost(): AgentHost | null {
  return host
}

/** The availability now (`off` without a host). */
export function agentAvailability(): AgentAvailability {
  return host?.availability.get() ?? OFF
}

/** Whether any way into the panel shows (IA25: everything is hidden while off). */
export function agentShown(): boolean {
  return agentAvailability().state !== 'off'
}

export function subscribeAgentHost(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useAgentAvailability(): AgentAvailability {
  return useSyncExternalStore(subscribeAgentHost, agentAvailability, agentAvailability)
}

/**
 * `agentShown()` as a hook: an app whose menus resolve `visible: () => agentShown()` (View › Agent,
 * Ask agent about this) calls it where it resolves them, so its menus follow a host installed or
 * turned off after the first render (the cloud host after sign-in, the fake after its import).
 */
export function useAgentShown(): boolean {
  return useSyncExternalStore(subscribeAgentHost, agentShown, agentShown)
}

/** Reads an external value of the host's (`null` value without one). */
const NONE: AgentExternal<null> = { get: () => null, subscribe: () => () => {} }
export function useAgentExternal<T>(value: AgentExternal<T> | null | undefined): T | null {
  const source = (value ?? NONE) as AgentExternal<T | null>
  return useSyncExternalStore(source.subscribe, source.get, source.get)
}
