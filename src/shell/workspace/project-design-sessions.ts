/**
 * Collects the design document IDs belonging to a project's members, open tabs, or current focus
 * and clears their per-design workspace layout sessions on explicit close (Close project, Close
 * Design app tab).
 */
import { clearWorkspaceSessions } from './session-layout'

export interface ProjectDesignSessionInput {
  members?: readonly { kind?: string; documentId: string }[] | null
  tabs?: readonly { kind: string; id: string }[] | null
  focus?: { kind: string; id?: string } | null
}

/** Returns deduplicated non-empty design document IDs from a project's members, tabs, and focus. */
export function projectDesignIds({ members, tabs, focus }: ProjectDesignSessionInput): string[] {
  const ids = new Set<string>()
  if (members) {
    for (const member of members) {
      if (member.kind === 'design' && member.documentId) ids.add(member.documentId)
    }
  }
  if (tabs) {
    for (const tab of tabs) {
      if (tab.kind === 'design' && tab.id) ids.add(tab.id)
    }
  }
  if (focus && focus.kind === 'design' && focus.id) ids.add(focus.id)
  return [...ids]
}

/** Clears stored per-design workspace sessions for every design identified in `input`. */
export function clearProjectDesignSessions(
  input: ProjectDesignSessionInput,
  storage?: Pick<Storage, 'removeItem'>,
): void {
  clearWorkspaceSessions(projectDesignIds(input), storage)
}
