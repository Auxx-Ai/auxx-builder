/**
 * Whether the person may edit a project, for the agent's project edits that follow project roles
 * (`add_project_guide`, `remove_project_guide` for the project's Admins and Editors). The app lends
 * the source where there is a cloud (`registerAgentProjectAccess`, over
 * `CloudDocuments.projectTeam`), since the tools may not import `src/cloud`. Without a source, or
 * for a project only on this device, the person edits it (a local project is theirs). The server
 * checks the same role again on every relayed edit of a workspace document (`viewerRefusal`,
 * `server/agent/tool-host.ts`). Structural types only.
 */

export interface AgentProjectAccessSource {
  /**
   * Whether the person is an Admin or Editor of project `projectId` (library id): null when it is
   * not a workspace project or the role cannot be read (the server's check then holds).
   */
  canEdit(projectId: string): Promise<boolean | null>
  /**
   * The person's project role, for what a Reviewer may do and a Viewer may not (WB11); null as
   * `canEdit`. Absent: only `canEdit` is known, so a person who cannot edit is treated as a Viewer.
   */
  role?(projectId: string): Promise<'admin' | 'editor' | 'reviewer' | 'viewer' | 'none' | null>
}

let current: AgentProjectAccessSource | null = null

/** Lends the source; returns the unregistration (clears it only while it is still `source`). */
export function registerAgentProjectAccess(source: AgentProjectAccessSource): () => void {
  current = source
  return () => {
    if (current === source) current = null
  }
}

/** The lent source, or null (no cloud: every project is the person's own). */
export const agentProjectAccess = (): AgentProjectAccessSource | null => current

/** The refusal of a project guide edit by someone who is not the project's Admin or Editor. */
export const PROJECT_GUIDES_EDITORS_ONLY =
  'Only the project’s Admins and Editors change its list of guides; Reviewers and Viewers read it (list_project_guides). Ask a project Admin or Editor.'

/** Why the person may not edit project `projectId`'s guides, or null. */
export async function projectGuideEditRefusal(projectId: string): Promise<string | null> {
  const source = agentProjectAccess()
  if (!source) return null
  const canEdit = await source.canEdit(projectId).catch(() => null)
  return canEdit === false ? PROJECT_GUIDES_EDITORS_ONLY : null
}

/** The refusal of a sign-off by someone who may not make it (WB11). */
export const TAKEOFF_SIGN_OFF_AUTHORS_ONLY =
  'Only the project’s Admins and Editors say who took off a sheet and how its plans are dated. Reviewers set Reviewed by and issue; Viewers read.'
export const TAKEOFF_SIGN_OFF_NOT_VIEWERS =
  'Viewers read a takeoff’s sign-off. Admins, Editors and Reviewers sign it off.'

/** Why the person may not act on `part` of project `projectId`'s sign-off, or null. */
export async function takeoffSignOffRefusal(
  projectId: string,
  part: 'author' | 'review',
): Promise<string | null> {
  const source = agentProjectAccess()
  if (!source) return null
  const role = await source.role?.(projectId).catch(() => null)
  if (role === 'admin' || role === 'editor') return null
  if (role === 'reviewer') return part === 'review' ? null : TAKEOFF_SIGN_OFF_AUTHORS_ONLY
  if (role === 'viewer' || role === 'none') return TAKEOFF_SIGN_OFF_NOT_VIEWERS
  const canEdit = await source.canEdit(projectId).catch(() => null)
  if (canEdit !== false) return null
  return part === 'review' ? TAKEOFF_SIGN_OFF_NOT_VIEWERS : TAKEOFF_SIGN_OFF_AUTHORS_ONLY
}
