/**
 * The rows of a cloud document's version history (the dialog is `version-history-dialog.tsx`):
 * every kept revision newest first, the person's ("Anna Smith") and the agents' ("Claude · 2 edits
 * for Anna Smith"), the current one marked, and Restore where the person may write and the revision
 * is not the current one. Pure, so the list is tested without React.
 */
import type { CloudRevisionMeta as RevisionMeta } from '../platform/platform'
import { modifiedText } from './cloud-library'

export interface VersionHistoryRow {
  key: string
  revision: number
  /** "Revision 4". */
  title: string
  /** Who wrote it: the person, or the agent's client, its edits and the person it acted for. */
  author: string
  /** When, as the library shows a document's time. */
  when: string
  agent: boolean
  current: boolean
  /** Restore offered: a writer's row that is not the current revision. */
  canRestore: boolean
}

/** `revisions` (newest first, as listed) as the history's rows. */
export function versionHistoryRows(
  revisions: readonly RevisionMeta[],
  options: { currentRevision: number | null; canWrite: boolean; locale?: string },
): VersionHistoryRow[] {
  const current = options.currentRevision ?? Math.max(0, ...revisions.map((r) => r.revision))
  return [...revisions]
    .sort((a, b) => b.revision - a.revision)
    .map((revision) => {
      const person = revision.createdByName || 'Someone'
      const agent = revision.agent
      // The saved count (`agentSteps`), else what the server read from the label.
      const steps = agent ? (revision.agentSteps ?? agent.steps) : null
      const edits =
        steps === null || steps === undefined ? '' : ` · ${steps} edit${steps === 1 ? '' : 's'}`
      const isCurrent = revision.revision === current
      return {
        key: String(revision.revision),
        revision: revision.revision,
        title: `Revision ${revision.revision}`,
        author: agent ? `${agent.clientName || 'An agent'}${edits} for ${person}` : person,
        when: modifiedText(revision.createdAt, options.locale),
        agent: !!agent,
        current: isCurrent,
        canRestore: options.canWrite && !isCurrent,
      }
    })
}
