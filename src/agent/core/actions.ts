/**
 * Actions by id for agents (A3 layer 3): the open app lends the menu actions it resolved this
 * render, and `list_actions`/`run_action` offer those marked `agentSafe`
 * (`ActionDefinition.agentSafe` in `src/shell/actions/registry.ts`). The source is kept apart from
 * the document host so either app can lend it without changing its host; the tools pick the source
 * of the open document's kind.
 *
 * Structural types only: `src/agent/core` imports nothing of the shell or either app.
 */
import { useEffect, useRef } from 'react'
import type { AgentDocumentKind } from './types'

/** A resolved action as the app's menus hold it (`ResolvedAction`, structurally). */
export interface AgentResolvableAction {
  id: string
  label: string
  menu?: string
  disabled?: boolean
  disabledReason?: string
  checked?: boolean
  agentSafe?: true
  run: () => void
}

/** What `list_actions` returns for one action. */
export interface AgentActionInfo {
  id: string
  label: string
  menu?: string
  disabled: boolean
  /** Why it is disabled, when the app says. */
  disabledReason?: string
  /** A toggle's state, for toggles only. */
  checked?: boolean
}

/** The open app's actions as agents see them. */
export interface AgentActionSource {
  readonly kind: AgentDocumentKind
  /** The agent-safe actions now, in menu order. */
  list(): AgentActionInfo[]
  /** Runs action `id`; a refusal, or null when it ran. */
  run(id: string): string | null
}

const sources = new Map<AgentDocumentKind, AgentActionSource>()

/** Lends `source` for its kind; returns the unregistration (only while it is still the source). */
export function registerAgentActionSource(source: AgentActionSource): () => void {
  sources.set(source.kind, source)
  return () => {
    if (sources.get(source.kind) === source) sources.delete(source.kind)
  }
}

/** The actions of the open app of `kind`, or null when that app lends none. */
export function agentActionSource(kind: AgentDocumentKind): AgentActionSource | null {
  return sources.get(kind) ?? null
}

/** The agent-safe actions of `actions`, as `list_actions` returns them. */
export function agentSafeActionInfos(actions: readonly AgentResolvableAction[]): AgentActionInfo[] {
  return actions
    .filter((action) => action.agentSafe)
    .map((action) => ({
      id: action.id,
      label: action.label,
      ...(action.menu ? { menu: action.menu } : {}),
      disabled: !!action.disabled,
      ...(action.disabled && action.disabledReason
        ? { disabledReason: action.disabledReason }
        : {}),
      ...(action.checked !== undefined ? { checked: action.checked } : {}),
    }))
}

/**
 * Runs `id` from `actions`: refused when it is unknown, not agent-safe or disabled (with the app's
 * reason); otherwise its handler runs and null comes back.
 */
export function runAgentSafeAction(
  actions: readonly AgentResolvableAction[],
  id: string,
): string | null {
  const action = actions.find((candidate) => candidate.id === id)
  if (!action || !action.agentSafe)
    return `There is no action "${id}" agents can run here. List them with list_actions.`
  if (action.disabled)
    return `${action.label} is not available now${action.disabledReason ? `: ${action.disabledReason}` : '.'}`
  action.run()
  return null
}

/** An action source over `read()`, the latest resolved actions. */
export function agentActionSourceOf(
  kind: AgentDocumentKind,
  read: () => readonly AgentResolvableAction[],
): AgentActionSource {
  return {
    kind,
    list: () => agentSafeActionInfos(read()),
    run: (id) => runAgentSafeAction(read(), id),
  }
}

/**
 * Lends `actions` (the menu actions resolved this render) as the source of `kind` while the
 * component is mounted; the tools read the latest render's list at call time.
 */
export function useAgentActions(
  kind: AgentDocumentKind,
  actions: readonly AgentResolvableAction[],
): void {
  const latest = useRef(actions)
  latest.current = actions
  useEffect(
    () => registerAgentActionSource(agentActionSourceOf(kind, () => latest.current)),
    [kind],
  )
}
