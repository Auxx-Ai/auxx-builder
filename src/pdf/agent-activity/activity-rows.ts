/**
 * The rows of the Agent activity tile (row "Agent activity"): one per event of the session's log
 * (`src/agent/core/activity.ts`), newest first, its words and the guide entries it names as nested
 * rows. Pure, so the words are tested without React.
 */
import type { AgentActivityEvent } from '../../agent/core/activity'
import { DRAWING_PHASE_LABELS, isDrawingPhase } from '../../guides/phase'
import { CHECKLIST_STATUS_LABELS, type ChecklistStatus } from '../../guides/project-state'

export type AgentActivityRowKind = AgentActivityEvent['kind']

export interface AgentActivityRow {
  id: string
  kind: AgentActivityRowKind
  /** What the agent did, in a line. */
  title: string
  /** The time, as the tile shows it (local, hours to seconds). */
  time: string
  /** The full date and time, for the tooltip. */
  at: string
  /** The entries it read or was shown (nested rows). */
  entries: { id: string; title: string }[]
}

const phaseText = (phase: string | null): string =>
  phase === null ? 'unknown' : isDrawingPhase(phase) ? DRAWING_PHASE_LABELS[phase] : phase

const statusText = (status: string): string =>
  CHECKLIST_STATUS_LABELS[status as ChecklistStatus] ?? status

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** The line of `event`. */
export function agentActivityTitle(event: AgentActivityEvent): string {
  switch (event.kind) {
    case 'guide-index':
      return `Read the guide index of ${event.disciplines.join(', ') || 'every discipline'} (${plural(event.entryCount, 'entry', 'entries')}, phase ${phaseText(event.phase)})`
    case 'guide-entries':
      return `Read ${plural(event.entries.length, 'entry', 'entries')}${event.missing?.length ? ` (${event.missing.length} not found)` : ''}`
    case 'guide-block':
      return `Shown ${plural(event.entries.length, 'entry', 'entries')} with ${event.tool}`
    case 'checklist-resolved':
      return `Resolved ${event.title ?? event.itemId} as ${statusText(event.status)}${event.note ? `: ${event.note}` : ''}`
    case 'guide-suggestion':
      return `Suggested a change (${event.change}) to ${event.title || event.entryId || 'the guide'}`
    case 'phase-set':
      return event.phase === null
        ? 'Cleared the drawing phase'
        : `Set the drawing phase to ${phaseText(event.phase)}`
  }
}

/** The rows of `events` (oldest first in the log), newest first. */
export function agentActivityRows(
  events: readonly AgentActivityEvent[],
  locale?: string,
): AgentActivityRow[] {
  const time = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
  const full = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'medium' })
  return [...events].reverse().map((event) => {
    const date = new Date(event.at)
    return {
      id: event.id,
      kind: event.kind,
      title: agentActivityTitle(event),
      time: time.format(date),
      at: full.format(date),
      entries:
        event.kind === 'guide-entries' || event.kind === 'guide-block'
          ? event.entries.map((entry) => ({ id: entry.id, title: entry.title }))
          : [],
    }
  })
}
