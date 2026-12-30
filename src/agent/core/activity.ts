/**
 * The agent activity log of this page's session (row "Agent activity"): which guide entries an
 * agent read, and which checklist items it resolved, with the time, so the PDF app's Agent activity
 * tile shows whether the agent followed the guide and a checklist item's Inspector lists the
 * entries read for it. In memory only (never saved), the newest
 * `GUIDE_AGENT_LIMITS.maxActivityEvents` kept.
 *
 * Tools append (`recordAgentActivity`): the guide tools (`get_takeoff_guide`, `get_guide_entries`,
 * `propose_guide_change`, `set_phase`), the takeoff tools whose results carry a `guide` block, and
 * `resolve_checklist_item`. Structural types only: `src/agent/core` imports nothing of the guides
 * model.
 */
import { GUIDE_AGENT_LIMITS } from '../../config/agent-policy'

/** A guide entry as the log names it. */
export interface AgentActivityEntryRef {
  id: string
  title: string
  discipline?: string
}

/** What the agent did, by kind. */
export type AgentActivityDetail =
  /** Read a guide's index (`get_takeoff_guide`). */
  | { kind: 'guide-index'; disciplines: string[]; phase: string | null; entryCount: number }
  /** Read full entries (`get_guide_entries`). */
  | { kind: 'guide-entries'; entries: AgentActivityEntryRef[]; missing?: string[] }
  /** Was shown entries inside a tool result's `guide` block. */
  | { kind: 'guide-block'; tool: string; entries: AgentActivityEntryRef[] }
  /** Resolved a checklist item (`resolve_checklist_item`). */
  | {
      kind: 'checklist-resolved'
      itemId: string
      title?: string
      status: string
      note?: string
      /** The entries read before it, for the item's Inspector (`TG-4` may fill it). */
      entriesRead?: string[]
    }
  /** Proposed a change to a guide (`propose_guide_change`). */
  | { kind: 'guide-suggestion'; guideId: string; change: string; entryId?: string; title: string }
  /** Set a drawing phase (`set_phase`). */
  | { kind: 'phase-set'; target: string; phase: string | null }

export type AgentActivityEvent = AgentActivityDetail & {
  /** Unique within the page's session. */
  id: string
  /** ISO 8601. */
  at: string
  /** The document the call worked on (a PDF, a Set), when it named one. */
  documentId?: string
}

let events: AgentActivityEvent[] = []
let counter = 0
const listeners = new Set<() => void>()

/** Appends an event (the newest last); returns it. */
export function recordAgentActivity(
  detail: AgentActivityDetail,
  options: { documentId?: string | null; now?: Date } = {},
): AgentActivityEvent {
  counter += 1
  const event = {
    ...structuredClone(detail),
    id: `activity-${counter}`,
    at: (options.now ?? new Date()).toISOString(),
    ...(options.documentId ? { documentId: options.documentId } : {}),
  } as AgentActivityEvent
  const kept = events.length >= GUIDE_AGENT_LIMITS.maxActivityEvents
  events = [...(kept ? events.slice(1) : events), event]
  for (const listener of [...listeners]) listener()
  return event
}

/** The events of this session, oldest first; a stable array until the next change. */
export const agentActivity = (): readonly AgentActivityEvent[] => events

/** The ids of every guide entry the agent read in full or was shown in a `guide` block. */
export function guideEntriesRead(): string[] {
  const ids = new Set<string>()
  for (const event of events)
    if (event.kind === 'guide-entries' || event.kind === 'guide-block')
      for (const entry of event.entries) ids.add(entry.id)
  return [...ids]
}

/** Calls `listener` after every change; returns the unsubscription. */
export function subscribeAgentActivity(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Empties the log (the tile's Clear; tests). */
export function clearAgentActivity(): void {
  if (!events.length) return
  events = []
  for (const listener of [...listeners]) listener()
}
