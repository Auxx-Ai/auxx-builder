/**
 * Where the Agent panel opens a guide it names: a Using guides chip, an entry of a guide read card
 * or of Guides followed. `openAgentGuide` is the one place that decides it: in a project, the guide
 * as the project sees it (`PG-3`'s dialog drawn by the shell, registered here by
 * `registerAgentProjectGuideOpener`) on the entry; otherwise, or without that dialog, the guide
 * editor's route, read only, on the entry (`/guide/<id>?view=read&entry=<id>`; the guide workspace
 * reads both).
 *
 * The router registers the navigation (`registerAgentGuideNavigator`, as the project sheets'
 * navigator); without one (the embed, a test) nothing opens. No React, no router here.
 */

/** A guide (and optionally one of its entries) the panel opens. */
export interface AgentGuideTarget {
  /** The workspace guide; absent (an Auxx starter): nothing to open. */
  guideId?: string
  discipline: string
  entryId?: string
}

let navigator: ((href: string) => void) | null = null

/** The router's navigation; returns the take-back. */
export function registerAgentGuideNavigator(navigate: (href: string) => void): () => void {
  navigator = navigate
  return () => {
    if (navigator === navigate) navigator = null
  }
}

type ProjectGuideOpener = (projectId: string, guideId: string, entryId?: string) => void
let projectOpener: ProjectGuideOpener | null = null

/** The shell's project view of a guide (PG14); returns the take-back. */
export function registerAgentProjectGuideOpener(open: ProjectGuideOpener): () => void {
  projectOpener = open
  return () => {
    if (projectOpener === open) projectOpener = null
  }
}

/** The address `target` opens at, or null when it names nothing to open. */
export function agentGuideHref(target: AgentGuideTarget): string | null {
  if (!target.guideId) return null
  const search = new URLSearchParams({ view: 'read' })
  if (target.entryId) search.set('entry', target.entryId)
  return `/guide/${encodeURIComponent(target.guideId)}?${search.toString()}`
}

/** Whether `target` can be opened here (a navigator and a guide to open). */
export const canOpenAgentGuide = (target: AgentGuideTarget, projectId?: string | null): boolean =>
  !!target.guideId && ((!!projectId && !!projectOpener) || !!navigator)

/**
 * Opens `target`: as project `projectId` sees it when the run is in a project and the shell draws
 * that view, else read only on `/guide/<id>`; false when nothing opened.
 */
export function openAgentGuide(target: AgentGuideTarget, projectId?: string | null): boolean {
  if (target.guideId && projectId && projectOpener) {
    projectOpener(projectId, target.guideId, target.entryId)
    return true
  }
  const href = agentGuideHref(target)
  if (!href || !navigator) return false
  navigator(href)
  return true
}

/** The read-only note of a guide opened from the Agent panel. */
export const AGENT_GUIDE_READ_ONLY = 'Opened from the Agent panel to read'

/** What an address's search asks of the guide workspace: read only, and the entry to select. */
export function agentGuideReadRequest(search: string): { readOnly: boolean; entryId?: string } {
  const params = new URLSearchParams(search)
  const entryId = params.get('entry') || undefined
  return { readOnly: params.get('view') === 'read', ...(entryId && { entryId }) }
}
