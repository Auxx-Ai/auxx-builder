/**
 * The "Allow AI agents" setting: per browser (and per desktop app, whose renderer keeps the same
 * storage), off by default. `window.auxx` exists only while it is on (`window-api.ts`). Storage
 * failures read as off and skip the write, as every preference does.
 */
import { useSyncExternalStore } from 'react'

/** The storage key of the setting; `'on'` allows agents, anything else does not. */
export const AGENT_ACCESS_KEY = 'auxx-allow-ai-agents'

const listeners = new Set<() => void>()

function storage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/** Whether agents are allowed in this browser. */
export function agentAccessAllowed(): boolean {
  try {
    return storage()?.getItem(AGENT_ACCESS_KEY) === 'on'
  } catch {
    return false
  }
}

/** Turns the setting on or off at once. */
export function setAgentAccessAllowed(allowed: boolean): void {
  try {
    if (allowed) storage()?.setItem(AGENT_ACCESS_KEY, 'on')
    else storage()?.removeItem(AGENT_ACCESS_KEY)
  } catch {
    /* Local storage is optional. */
  }
  for (const listener of [...listeners]) listener()
}

/** Called after every change of the setting, here or in another tab of this browser. */
export function subscribeAgentAccess(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key === AGENT_ACCESS_KEY || event.key === null) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

/** The setting for a component, updated when it changes. */
export function useAgentAccess(): [boolean, (allowed: boolean) => void] {
  const allowed = useSyncExternalStore(subscribeAgentAccess, agentAccessAllowed, () => false)
  return [allowed, setAgentAccessAllowed]
}
