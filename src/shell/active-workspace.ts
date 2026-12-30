/**
 * The window's active workspace: Personal or one team workspace, one per window. Personal is
 * everything that is the person's alone: the personal organization's cloud documents and everything
 * on this device (WS2). Team workspaces are their organization's id.
 *
 * - `activeWorkspace()` / `useActiveWorkspace()` read it; it is kept per window in session storage
 *   (WS6). The switcher sets the first value of a new window from the person's last used workspace
 *   with `initActiveWorkspace`, which notifies no switch.
 * - `switchWorkspace(to, { land, reason })` is the one way to change it: it asks the guards
 *   (`registerWorkspaceSwitchGuard`, WS10: a running command answers Finish, Cancel or Stay), then
 *   sets it and tells `onWorkspaceSwitch` listeners, which put aside what belongs to the workspace
 *   left and bring back what was put aside for the one shown (WS3), and land where `land` says.
 *   Signing out (WS7) and a workspace lost (WS16) are forced (`isForcedSwitch`): the guards end
 *   their commands and cannot keep the window.
 * - `activeWorkspaceReady()` resolves once the window has its workspace (the start waits on it
 *   before opening the last document, WS6, WS13).
 * - `workspaceOfLink` and `workspaceOfEntry` say which workspace a library document belongs to;
 *   `personalOrganizationIds` reads the personal organizations from the cloud listings.
 *
 * Without the cloud, or signed out, the active workspace is always Personal (WS7, WS8).
 * No React apart from the hook and no router: kind-neutral, the PDF chunk imports it.
 */
import { useSyncExternalStore } from 'react'

/** Personal: the personal organization's cloud documents and everything on this device (WS2). */
export const PERSONAL_WORKSPACE = 'personal'

/** `PERSONAL_WORKSPACE` or a team workspace's organization id. */
export type WorkspaceId = string

/** Where the window goes after a switch. */
export type WorkspaceLanding =
  /** The new workspace's Home (WS4): a switch from the switcher, signing out, a workspace lost. */
  | 'home'
  /** The route last shown in the new workspace (WS5's Back), else its Home. */
  | 'restore'
  /** Nowhere: the caller is already navigating (opening a document of another workspace, WS5). */
  | 'stay'

/** A library entry's cloud link as far as its workspace goes (`CloudLink` of the library). */
export interface WorkspaceLink {
  orgId: string
}

/** Why the workspace changes (for the listeners' toasts and tests). */
export type WorkspaceSwitchReason = 'switcher' | 'open' | 'back' | 'signed-out' | 'lost' | 'moved'

export interface WorkspaceSwitchOptions {
  land: WorkspaceLanding
  reason: WorkspaceSwitchReason
}

export interface WorkspaceSwitch extends WorkspaceSwitchOptions {
  from: WorkspaceId
  to: WorkspaceId
}

/** What a guard is told besides the workspace switched to. */
export interface WorkspaceSwitchContext {
  reason: WorkspaceSwitchReason
  /**
   * Whether the switch happens whatever the guard answers (`isForcedSwitch`: signing out, WS7, or a
   * workspace lost, WS16): the guard ends its command (Finish or Cancel, never Stay) and its
   * answer is ignored.
   */
  forced: boolean
}

/**
 * Asked before a switch; false (or a promise of false) keeps the workspace (WS10: Stay), except in
 * a forced switch (`context.forced`), where the answer is ignored. A guard that lets the switch go
 * on finishes or cancels its own command first. A guard that has not answered after
 * `WORKSPACE_GUARD_TIMEOUT_MS` counts as Stay (ignored when forced), so it never blocks later
 * switches.
 */
export type WorkspaceSwitchGuard = (
  to: WorkspaceId,
  context: WorkspaceSwitchContext,
) => boolean | Promise<boolean>

/**
 * Whether a switch for `reason` happens whatever the guards answer (WS7, WS16): the window cannot
 * stay in a team workspace once signed out or once the person no longer belongs to it.
 */
export const isForcedSwitch = (reason: WorkspaceSwitchReason): boolean =>
  reason === 'signed-out' || reason === 'lost'

/** How long a guard may take to answer (a dialog left open) before it counts as Stay. */
export const WORKSPACE_GUARD_TIMEOUT_MS = 5 * 60_000

export const ACTIVE_WORKSPACE_KEY = 'auxx-lift-builder:active-workspace:v1'

type Listener = () => void
const listeners = new Set<Listener>()
const switchListeners = new Set<(change: WorkspaceSwitch) => void>()
const guards = new Set<WorkspaceSwitchGuard>()

const readStored = (): WorkspaceId | null => {
  try {
    const value = sessionStorage.getItem(ACTIVE_WORKSPACE_KEY)
    return value ? value : null
  } catch {
    return null
  }
}

const writeStored = (id: WorkspaceId) => {
  try {
    sessionStorage.setItem(ACTIVE_WORKSPACE_KEY, id)
  } catch {
    // Blocked storage: the window keeps it in memory only.
  }
}

let active: WorkspaceId = readStored() ?? PERSONAL_WORKSPACE
/** Whether this window had a stored value, or `initActiveWorkspace` set one. */
let initialized = readStored() !== null
/**
 * The switch running (guards asked), or null: a second ordinary switch is refused, a forced one
 * (`isForcedSwitch`) waits for it to end and then runs.
 */
let running: Promise<boolean> | null = null
let guardTimeoutMs = WORKSPACE_GUARD_TIMEOUT_MS

/** `activeWorkspaceReady`'s promise, resolved once the window has its workspace. */
let markReady: () => void = () => {}
let ready: Promise<void> = Promise.resolve()
const resetReady = () => {
  if (initialized) {
    markReady = () => {}
    ready = Promise.resolve()
    return
  }
  ready = new Promise<void>((resolve) => {
    markReady = resolve
  })
}
resetReady()

const notify = () => {
  for (const listener of [...listeners]) listener()
}

/** The window's active workspace. */
export function activeWorkspace(): WorkspaceId {
  return active
}

/** Whether `id` is Personal. */
export const isPersonalWorkspace = (id: WorkspaceId): boolean => id === PERSONAL_WORKSPACE

export function subscribeActiveWorkspace(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The active workspace; follows switches. */
export function useActiveWorkspace(): WorkspaceId {
  return useSyncExternalStore(subscribeActiveWorkspace, activeWorkspace, activeWorkspace)
}

/** Whether the window has its workspace already (a reload of the window, or set at start). */
export function activeWorkspaceInitialized(): boolean {
  return initialized
}

/**
 * Resolves once the window has its workspace (a reload of the window at once; a new window when
 * the session set its first, `initActiveWorkspace`, or a switch did), or after `timeoutMs` when
 * given, so a start waiting on it never hangs (an unreachable session settles too, as Personal).
 * The start decides the last document only after it (WS6, WS13): before, the window may still be
 * on its way to the person's last used workspace.
 */
export function activeWorkspaceReady(timeoutMs?: number): Promise<void> {
  if (initialized || timeoutMs === undefined) return ready
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, timeoutMs)
    void ready.then(() => {
      clearTimeout(timer)
      resolve()
    })
  })
}

/**
 * Sets the first workspace of a new window (WS6: the person's last used) without a switch: nothing
 * is open yet to put aside (a document the start already showed of another workspace switches for
 * real afterwards, `src/app/workspace-open-window.ts`). Ignored once the window has one.
 */
export function initActiveWorkspace(id: WorkspaceId): void {
  if (initialized) return
  initialized = true
  markReady()
  writeStored(id)
  if (id === active) return
  active = id
  notify()
}

/** Asked before every switch (WS10); returns the unregister. */
export function registerWorkspaceSwitchGuard(guard: WorkspaceSwitchGuard): () => void {
  guards.add(guard)
  return () => guards.delete(guard)
}

/** Told after every switch, once the workspace is set; returns the unregister. */
export function onWorkspaceSwitch(listener: (change: WorkspaceSwitch) => void): () => void {
  switchListeners.add(listener)
  return () => switchListeners.delete(listener)
}

/** `guard`'s answer, false (Stay) when it throws or has not answered in time. */
function askGuard(
  guard: WorkspaceSwitchGuard,
  to: WorkspaceId,
  context: WorkspaceSwitchContext,
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), guardTimeoutMs)
    const settle = (go: boolean) => {
      clearTimeout(timer)
      resolve(go)
    }
    try {
      Promise.resolve(guard(to, context)).then(
        (go) => settle(go !== false),
        () => settle(false),
      )
    } catch {
      settle(false)
    }
  })
}

/**
 * Switches the window to workspace `to`: the guards first (any false keeps the workspace, unless
 * the switch is forced, `isForcedSwitch`), then the workspace is set and the listeners told.
 * Resolves true when the window is in `to` (also when it already was), false when a guard kept it
 * or another switch was running. A forced switch never gives way: it waits for a running switch
 * to end, then runs, its guards told it is forced (they end their commands, never Stay).
 */
export async function switchWorkspace(
  to: WorkspaceId,
  options: WorkspaceSwitchOptions,
): Promise<boolean> {
  const forced = isForcedSwitch(options.reason)
  while (running) {
    if (!forced) return to === active
    await running.catch(() => false)
  }
  if (to === active) return true
  const run = (async () => {
    const context: WorkspaceSwitchContext = { reason: options.reason, forced }
    for (const guard of [...guards]) {
      const go = await askGuard(guard, to, context)
      if (!go && !forced) return false
    }
    const from = active
    active = to
    if (!initialized) {
      initialized = true
      markReady()
    }
    writeStored(to)
    notify()
    const change: WorkspaceSwitch = { from, to, ...options }
    for (const listener of [...switchListeners]) {
      try {
        listener(change)
      } catch (error) {
        console.error(error)
      }
    }
    return true
  })()
  running = run
  try {
    return await run
  } finally {
    if (running === run) running = null
  }
}

/**
 * The organization ids of the personal workspaces among `organizations` (the cloud listings'
 * organizations); null when none are known yet (not listed, signed out): callers then decide
 * nothing about a cloud document's workspace.
 */
export function personalOrganizationIds(
  organizations: readonly { id: string; personal: boolean }[],
): ReadonlySet<string> | null {
  if (!organizations.length) return null
  const ids = new Set(organizations.filter((o) => o.personal).map((o) => o.id))
  lastPersonalIds = ids
  return ids
}

/** The personal organization ids last known in this page (`knownPersonalOrganizationIds`). */
let lastPersonalIds: ReadonlySet<string> | null = null

/**
 * The personal organization ids last read in this page (`personalOrganizationIds` keeps them), or
 * null when none were ever listed. Signing out empties the listings before the switch to Personal
 * runs (WS7), so the apps put aside a team's documents by these ids (`switchWorkspaceResolver`).
 */
export function knownPersonalOrganizationIds(): ReadonlySet<string> | null {
  return lastPersonalIds
}

/** The workspace of organization `org`: Personal for the personal one. */
export const workspaceOfOrganization = (org: { id: string; personal: boolean }): WorkspaceId =>
  org.personal ? PERSONAL_WORKSPACE : org.id

/**
 * The workspace of a library document with cloud link `cloud`: Personal for a document on this
 * device (no link) or of a personal organization, else its organization. Null when it is a cloud
 * document and the personal organizations are not known (`personalIds` null).
 */
export function workspaceOfLink(
  cloud: WorkspaceLink | undefined,
  personalIds: ReadonlySet<string> | null,
): WorkspaceId | null {
  if (!cloud) return PERSONAL_WORKSPACE
  if (!personalIds) return null
  return personalIds.has(cloud.orgId) ? PERSONAL_WORKSPACE : cloud.orgId
}

/** `workspaceOfLink` of a library entry. */
export const workspaceOfEntry = (
  entry: { cloud?: WorkspaceLink },
  personalIds: ReadonlySet<string> | null,
): WorkspaceId | null => workspaceOfLink(entry.cloud, personalIds)

/**
 * Whether a library entry belongs to workspace `id`. An entry whose workspace is not known yet is
 * kept (shown, not put aside): nothing is hidden or closed on a guess.
 */
export function entryInWorkspace(
  entry: { cloud?: WorkspaceLink },
  id: WorkspaceId,
  personalIds: ReadonlySet<string> | null,
): boolean {
  const workspace = workspaceOfEntry(entry, personalIds)
  return workspace === null || workspace === id
}

/** For tests: back to a fresh window. */
export function resetActiveWorkspaceForTests(
  id: WorkspaceId = PERSONAL_WORKSPACE,
  options: { guardTimeoutMs?: number } = {},
): void {
  active = id
  initialized = false
  running = null
  guardTimeoutMs = options.guardTimeoutMs ?? WORKSPACE_GUARD_TIMEOUT_MS
  lastPersonalIds = null
  resetReady()
  listeners.clear()
  switchListeners.clear()
  guards.clear()
}
