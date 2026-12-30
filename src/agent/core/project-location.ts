/**
 * Where a project lives, for the agent: `get_project`'s `location` and `move_project`. The app
 * lends the source (`registerAgentProjectLocation`, over the library and the cloud's documents,
 * `src/ui/project-agent-location.ts`), since the tools may not import `src/ui` or `src/cloud`.
 * Without a source (no cloud, a headless document) there is no location and no move. Structural
 * types only.
 */
import { agentContextPort } from './context'

/** A workspace project's sheets going up (PW13). */
export interface AgentProjectSheets {
  state: 'checking' | 'uploading' | 'waiting' | 'could-not' | 'uploaded'
  /** Files the workspace holds of those wanted. */
  done: number
  total: number
  /** Sheets whose records (markups, measurements) have yet to go up. */
  recordsToGo: number
  /** Files that failed, and sheets over the record limit. */
  couldNotGoUp: number
  /** Files in neither the workspace nor on this device: another device has yet to send them. */
  notOnThisDevice: number
  /** The same in words, when there is something to say. */
  text?: string
}

/** `get_project`'s `location` (L14). */
export interface AgentProjectLocation {
  place: 'device' | 'workspace'
  /** A workspace project's workspace (its id, and its name as people read it: Personal, …). */
  workspaceId?: string
  workspaceName?: string
  /** A workspace project's members that are only on this device or not found (L9). */
  onDeviceOnly: number
  /** A workspace project's members in another workspace, which cannot move (PW9). */
  otherWorkspace?: number
  /** A workspace project's sheets, once this device has looked at them (PW13). */
  sheets?: AgentProjectSheets
}

export interface AgentProjectMoveInput {
  projectId: string
  /** The target workspace's id (list_organizations, or a project's location). */
  workspaceId: string
  /** Check the move and say what it would take, moving nothing. */
  dryRun: boolean
}

/** What a move did (or, with `dryRun`, would do). */
export interface AgentProjectMoveResult {
  projectId: string
  from: { place: 'device' | 'workspace'; workspaceId?: string }
  to: { workspaceId: string; workspaceName: string }
  /** Documents moved (or to move) in order, the project last. */
  documents: { id: string; kind: string; name: string; bytes?: number; adopted?: true }[]
  /** Documents that failed (a stopped move: the project stays where it was). */
  failed?: { id: string; name: string; reason: string }[]
  /** References in another workspace: they cannot move (PW9). */
  staying?: { id: string; name: string }[]
  /** The project's sheets so far: they go up in the background once it is linked (PW5). */
  sheets?: AgentProjectSheets
  /** True with `dryRun`: nothing moved. */
  dryRun?: true
}

export interface AgentProjectLocationSource {
  /** Where project `projectId` lives; null when the library has no such project. */
  location(projectId: string): Promise<AgentProjectLocation | null>
  /**
   * Moves project `projectId` to a workspace as the Move project dialog does (a project on this
   * device, Fix… of a mixed project, or between workspaces); throws the refusal, in words for the
   * person.
   */
  move(input: AgentProjectMoveInput): Promise<AgentProjectMoveResult>
}

let current: AgentProjectLocationSource | null = null

/** Lends the source; returns the unregistration (clears it only while it is still `source`). */
export function registerAgentProjectLocation(source: AgentProjectLocationSource): () => void {
  current = source
  return () => {
    if (current === source) current = null
  }
}

/** The source: the running call's registry's when it lends one (H3), else the registered one. */
export function agentProjectLocation(host?: object | null): AgentProjectLocationSource | null {
  const lent = agentContextPort<AgentProjectLocationSource>('project-location', host)
  return lent === undefined ? current : lent
}

/** Refusal of `move_project` where projects cannot move (no cloud, signed out, headless). */
export const NO_PROJECT_LOCATION =
  'Projects can be moved only in the Auxx Builder app signed in to a workspace.'
