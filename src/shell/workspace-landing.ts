/**
 * What the shell puts aside on a workspace switch, and where the window lands. The apps put aside
 * their own open documents; the shell puts aside what it shows around them:
 *
 * - **The project shown** (or a plain document route) of the workspace left: the route's focus (the
 *   overview or a member), the project's open tabs (`projectTabs`), the split across apps
 *   (`shell-split.ts`, with its ratio) and the rail's open section. It is cleared as Close project
 *   clears it (the split ended, the tab's current project none), but not marked left, so opening the
 *   project again brings it back as it was (WS3: put aside, not closed). One memory per workspace,
 *   the newest put aside replacing an older one; in memory only (a reload forgets it, as project
 *   mode's put-aside documents).
 * - **Splits (WS12):** a split whose tiles are both of the workspace left goes with the rest; a
 *   split with one tile of it ends (one tile stays), and Back brings the split back (`splitAfter`).
 * - **Landing (WS4):** `home` goes to the new workspace's Home; `restore` (WS5's Back) to what was
 *   put aside for it (`landingTargetOf`), else Home; `stay` nowhere (the router is navigating).
 * - **Moving the open project (WS15):** the window's workspace follows the project
 *   (`movedWorkspace`), a switch with reason `moved` that puts nothing aside (`putsAside`). The
 *   apps' own put-aside follows the same rule: call `putsAside(change)` first.
 *
 * Pure functions and one store; no React and no router (`ShellFrame` wires them).
 */
import type { WorkspaceId, WorkspaceSwitch } from './active-workspace'
import type { ProjectRouteKind } from './project-routes'
import type { ShellSplit } from './shell-split'

/**
 * Whether a switch puts aside what belongs to the workspace left: every switch but the window
 * following its moved project (WS15, reason `moved`), where the project stays open. The apps ask
 * the same.
 */
export const putsAside = (change: Pick<WorkspaceSwitch, 'reason'>): boolean =>
  change.reason !== 'moved'

/** What the route showed: the project's overview, a member in its project, or a plain document. */
export type PutAsideFocus =
  | { kind: 'overview'; setId: string }
  | { kind: ProjectRouteKind; id: string; setId: string }
  | { kind: ProjectRouteKind; id: string; setId?: undefined }

/** What the shell showed of a workspace when it was left (WS3). */
export interface PutAsideShell {
  focus: PutAsideFocus
  /** The project's open tabs (`projectTabs`), for a project focus; restored before its route. */
  tabs: readonly { kind: ProjectRouteKind; id: string }[]
  /** The split across apps, or null; `splitRatio` its left tile's share. */
  split: ShellSplit | null
  splitRatio: number
  /** The rail's open section (`ProjectRailPanelSection`), or null. */
  section: string | null
}

// ── The memory, per workspace ──────────────────────────────────────────────────────────────────

type Listener = () => void
const listeners = new Set<Listener>()
const memory = new Map<WorkspaceId, PutAsideShell>()

const notify = () => {
  for (const listener of [...listeners]) listener()
}

/**
 * Keeps what was put aside of workspace `workspace`, replacing what was kept before; null when
 * nothing was put aside (Home, or a route that stays shown), which forgets the older memory so a
 * later Back lands on that workspace's Home, where the person was, not on an older route.
 * Landing on a workspace's Home (WS4) keeps that workspace's own memory: opening the project
 * again from Home takes it (`takePutAsideProject`), and a Back into the workspace only follows a
 * later switch out of it, which overwrites it first.
 */
export function rememberPutAside(workspace: WorkspaceId, shell: PutAsideShell | null): void {
  if (!shell) {
    forgetPutAside(workspace)
    return
  }
  memory.set(workspace, shell)
  notify()
}

/** Forgets what is put aside of `workspace` (a switch from its Home, the workspace gone). */
export function forgetPutAside(workspace: WorkspaceId): void {
  if (memory.delete(workspace)) notify()
}

/** Forgets what is put aside of every workspace `gone` names (workspaces no longer the person's). */
export function forgetPutAsideWhere(gone: (workspace: WorkspaceId) => boolean): void {
  let changed = false
  for (const workspace of [...memory.keys()])
    if (gone(workspace)) changed = memory.delete(workspace) || changed
  if (changed) notify()
}

/** What is put aside of `workspace`, kept. */
export function putAsideOf(workspace: WorkspaceId): PutAsideShell | null {
  return memory.get(workspace) ?? null
}

/** What is put aside of `workspace`, forgotten once taken (restoring brings it back once). */
export function takePutAside(workspace: WorkspaceId): PutAsideShell | null {
  const shell = memory.get(workspace) ?? null
  if (shell) {
    memory.delete(workspace)
    notify()
  }
  return shell
}

/**
 * What is put aside of `workspace` when it is project `projectId` (opened again from Home or the
 * switcher after landing on Home), forgotten once taken; null otherwise.
 */
export function takePutAsideProject(
  workspace: WorkspaceId,
  projectId: string,
): PutAsideShell | null {
  const shell = memory.get(workspace)
  return shell?.focus.setId === projectId ? takePutAside(workspace) : null
}

export function subscribePutAside(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Forgets everything put aside (tests). */
export function forgetPutAsideForTests(): void {
  memory.clear()
  listeners.clear()
}

// ── Deciding ─────────────────────────────────────────────────────────────────────────────────

/** What the shell shows when a switch happens: the inputs of `shellToPutAside`. */
export interface ShownShell {
  /** The project shown (the route's, or the plain route's document's), or null. */
  projectId: string | null
  /** The route's focus (`ProjectFocus`). */
  focus:
    | { kind: 'overview'; setId: string }
    | { kind: ProjectRouteKind; id: string; setId?: string }
    | null
  tabs: readonly { kind: ProjectRouteKind; id: string }[]
  split: ShellSplit | null
  splitRatio: number
  section: string | null
}

/**
 * The split left once the tiles of the workspace left go (WS12): unchanged when every tile stays,
 * null when one or both go (a split with one tile is one tile, the route's).
 */
export function splitAfter(
  split: ShellSplit | null,
  stays: (id: string) => boolean,
): ShellSplit | null {
  if (!split) return null
  return stays(split.left.id) && stays(split.right.id) ? split : null
}

/**
 * What to put aside of `shown` on a switch, `stays` telling whether a library document belongs to
 * the workspace now active (an entry whose workspace is not known stays: nothing is put aside on a
 * guess). The project shown, when it does not stay, goes with its focus, tabs, split and section; a
 * plain document that does not stay goes with its split; a split with one tile going (WS12) keeps
 * the route's tile, the other remembered as the focus to come back to when nothing else is. Null:
 * nothing to put aside.
 */
export function shellToPutAside(
  shown: ShownShell,
  stays: (id: string) => boolean,
): PutAsideShell | null {
  const { projectId, focus, split, splitRatio, section } = shown
  if (projectId && !stays(projectId)) {
    const projectFocus: PutAsideFocus =
      focus && focus.kind !== 'overview'
        ? { ...focus, setId: projectId }
        : {
            kind: 'overview',
            setId: projectId,
          }
    return { focus: projectFocus, tabs: [...shown.tabs], split, splitRatio, section }
  }
  if (projectId) return null
  if (focus && focus.kind !== 'overview' && !stays(focus.id))
    return {
      focus: { kind: focus.kind, id: focus.id },
      tabs: [],
      split,
      splitRatio,
      section: null,
    }
  // The route's document stays; a split's other tile of the workspace left goes alone (WS12).
  if (split && !splitAfter(split, stays)) {
    const going = stays(split.left.id) ? split.right : split.left
    return { focus: { kind: going.kind, id: going.id }, tabs: [], split, splitRatio, section: null }
  }
  return null
}

/** Where `land: 'restore'` goes for what was put aside: its project route or its plain route. */
export type LandingTarget =
  | { kind: 'overview'; setId: string }
  | { kind: ProjectRouteKind; id: string; setId: string }
  | { kind: 'document'; document: { kind: ProjectRouteKind; id: string } }

/** The route to restore for `shell` (WS5's Back), or null for Home. */
export function landingTargetOf(shell: PutAsideShell | null): LandingTarget | null {
  if (!shell) return null
  const { focus } = shell
  if (focus.kind === 'overview') return { kind: 'overview', setId: focus.setId }
  if (focus.setId) return { kind: focus.kind, id: focus.id, setId: focus.setId }
  return { kind: 'document', document: { kind: focus.kind, id: focus.id } }
}

/**
 * The workspace the window follows when the project it shows moved (WS15): the project's workspace
 * now, when the same project was shown before in another known workspace and the window is not
 * already in it; else null. `before` and `now` are the shown project with its workspace (null while
 * not known).
 */
export function movedWorkspace(
  before: { projectId: string; workspace: WorkspaceId } | null,
  now: { projectId: string; workspace: WorkspaceId } | null,
  active: WorkspaceId,
): WorkspaceId | null {
  if (!before || !now || before.projectId !== now.projectId) return null
  if (before.workspace === now.workspace || now.workspace === active) return null
  return now.workspace
}
