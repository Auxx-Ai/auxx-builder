/**
 * The workspace switcher and its edges, around the window's active workspace
 * (`./active-workspace.ts`):
 *
 * - **The choices** (WS9): Personal first, then the team workspaces by name, as the workspace
 *   tile's submenu, the `WS` chord and its command-line row list them. They are set from the cloud's
 *   session (`startWorkspaceSession`); null while there is no switcher: no cloud (the Shopify embed,
 *   a build without `VITE_AUXX_CLOUD`), signed out (WS7) or Personal only (WS8).
 * - **The first workspace of a window** (WS6): once the session is known, the person's last used
 *   (the synced preference `startup.lastWorkspace`) when it is still one of theirs, else Personal;
 *   signed out or unreachable, Personal. Every switch the person makes is remembered.
 * - **Signed out** (WS7): a window in a team workspace switches to Personal and lands on Home.
 * - **A workspace lost** (WS16): the active workspace is no longer among the person's organizations
 *   (removed from it, or it was deleted): Personal, with a toast saying why. A lapsed workspace is
 *   still listed, so it stays active, read-only.
 * - **Workspaces gone** (WS7, WS16): signing out, or a team no longer listed, is announced to the
 *   apps (`onWorkspacesGone` of `workspace-aside.ts`) whichever workspace the window is in, so
 *   they drop what they put aside for it and close the sessions they kept for it.
 *
 * The shell imports no cloud code (`pnpm boundaries`): the session is read through
 * `WorkspaceSessionSource`, which `CloudSession` satisfies, and the entry starts it
 * (`src/app/app-root.tsx`). Workspace names follow `workspaceName` of
 * `src/cloud/contract/account.ts` (PP1: the personal workspace always reads Personal).
 */
import { useSyncExternalStore } from 'react'
import { toast } from '../ui/components/sonner'
import {
  PERSONAL_WORKSPACE,
  type WorkspaceId,
  type WorkspaceSwitch,
  activeWorkspace,
  activeWorkspaceInitialized,
  initActiveWorkspace,
  onWorkspaceSwitch,
  switchWorkspace,
  workspaceOfOrganization,
} from './active-workspace'
import { preference, setPreference } from './preferences/store'
import { notifyWorkspacesGone, type WorkspacesGone } from './workspace-aside'

/** The name the personal workspace always reads (`PERSONAL_WORKSPACE_NAME`, PP1). */
export const PERSONAL_WORKSPACE_LABEL = 'Personal'

/** An organization as the session lists it (`OrganizationSummary`'s part read here). */
export interface WorkspaceOrganization {
  id: string
  name: string
  personal: boolean
}

/** One row of the switcher. */
export interface WorkspaceChoice {
  /** `PERSONAL_WORKSPACE` or the team workspace's organization id. */
  id: WorkspaceId
  /** The organization behind it (Workspace settings… opens it). */
  orgId: string
  /** As people read it: Personal, or the workspace's name. */
  name: string
  personal: boolean
}

/**
 * The switcher's rows from the session's organizations: Personal first (the personal
 * organization), then the team workspaces by name. Empty without organizations.
 */
export function workspaceChoicesOf(
  organizations: readonly WorkspaceOrganization[],
): WorkspaceChoice[] {
  const personal = organizations.find((o) => o.personal)
  const teams = organizations
    .filter((o) => !o.personal)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
  return [
    ...(personal
      ? [
          {
            id: PERSONAL_WORKSPACE,
            orgId: personal.id,
            name: PERSONAL_WORKSPACE_LABEL,
            personal: true,
          },
        ]
      : []),
    ...teams.map((o) => ({
      id: workspaceOfOrganization(o),
      orgId: o.id,
      name: o.name,
      personal: false,
    })),
  ]
}

/** Whether the choices make a switcher (WS8: Personal alone does not). */
export const switcherOffered = (choices: readonly WorkspaceChoice[] | null): boolean =>
  !!choices?.some((choice) => !choice.personal)

/** The name of workspace `id` among `choices`; Personal for Personal; null when not listed. */
export function workspaceLabel(
  id: WorkspaceId,
  choices: readonly WorkspaceChoice[] | null,
): string | null {
  if (id === PERSONAL_WORKSPACE) return PERSONAL_WORKSPACE_LABEL
  return choices?.find((choice) => choice.id === id)?.name ?? null
}

// ---- The choices, as a store -------------------------------------------------------------

let choices: readonly WorkspaceChoice[] | null = null
const choiceListeners = new Set<() => void>()

/** The switcher's rows; null while none is offered (no cloud, signed out, Personal only). */
export function workspaceChoices(): readonly WorkspaceChoice[] | null {
  return choices
}

/** Sets the rows (the session, `startWorkspaceSession`); a list without a team is no switcher. */
export function setWorkspaceChoices(next: readonly WorkspaceChoice[] | null): void {
  const shown = next && switcherOffered(next) ? next : null
  if (sameChoices(shown, choices)) return
  choices = shown
  for (const listener of [...choiceListeners]) listener()
}

const sameChoices = (a: readonly WorkspaceChoice[] | null, b: readonly WorkspaceChoice[] | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.length === b.length &&
    a.every(
      (choice, index) =>
        choice.id === b[index]!.id &&
        choice.name === b[index]!.name &&
        choice.orgId === b[index]!.orgId,
    ))

function subscribeChoices(listener: () => void): () => void {
  choiceListeners.add(listener)
  return () => choiceListeners.delete(listener)
}

/** The switcher's rows; null while none is offered. */
export function useWorkspaceChoices(): readonly WorkspaceChoice[] | null {
  return useSyncExternalStore(subscribeChoices, workspaceChoices, workspaceChoices)
}

/** Whether a switcher is offered now (the `WS` command is hidden without one, WS7, WS8). */
export const workspaceSwitcherShown = (): boolean => choices !== null

// ---- Opening the switcher (`WS`, the command line) -----------------------------------------

const openListeners = new Set<() => void>()

/**
 * Opens the switcher (the `WS` chord, its command-line row): the workspace tile opens its menu on
 * the workspace submenu. Returns whether a tile was there to open it.
 */
export function openWorkspaceSwitcher(): boolean {
  if (!choices || !openListeners.size) return false
  for (const listener of [...openListeners]) listener()
  return true
}

/** The workspace tile listens here while it offers the switcher; returns the unregister. */
export function onOpenWorkspaceSwitcher(listener: () => void): () => void {
  openListeners.add(listener)
  return () => openListeners.delete(listener)
}

/** Choosing a workspace in the switcher (WS9, WS4): switch, landing on its Home. */
export function chooseWorkspace(id: WorkspaceId): Promise<boolean> {
  return switchWorkspace(id, { land: 'home', reason: 'switcher' })
}

// ---- The session's edges (WS6, WS7, WS16) ---------------------------------------------------

/** The session as read here; `CloudSession` satisfies it structurally. */
export interface WorkspaceSessionSource {
  getState():
    | { readonly status: 'signed-out' | 'checking' }
    | { readonly status: 'unreachable'; readonly error: string }
    | {
        readonly status: 'signed-in'
        readonly me: { readonly organizations: readonly WorkspaceOrganization[] }
      }
  subscribe(listener: () => void): () => void
  /** The page's one check of the session (later calls return the first). */
  start(): Promise<unknown>
}

export interface WorkspaceSessionInput {
  status: 'signed-out' | 'checking' | 'signed-in' | 'unreachable'
  /** Signed in: the person's organizations. */
  organizations: readonly WorkspaceOrganization[]
  active: WorkspaceId
  /** Whether the window has its workspace (`activeWorkspaceInitialized`). */
  initialized: boolean
  /** `startup.lastWorkspace`. */
  lastUsed: string | null
}

/** What the session's state asks of the window's workspace. */
export type WorkspaceSessionAction =
  | { kind: 'init'; id: WorkspaceId }
  | { kind: 'switch'; reason: 'signed-out' | 'lost' }
  | null

/**
 * The step for one known session state (after the page's check, `start`): a new window takes its
 * first workspace (WS6: the last used when still the person's, else Personal; Personal when signed
 * out or unreachable); signed out in a team workspace goes to Personal (WS7); signed in, a team
 * workspace no longer listed is lost (WS16). Checking decides nothing; neither does unreachable
 * for a window that has its workspace (the person may well still belong to it).
 */
export function workspaceSessionAction(input: WorkspaceSessionInput): WorkspaceSessionAction {
  if (input.status === 'checking') return null
  const listed = (id: WorkspaceId) =>
    id === PERSONAL_WORKSPACE || input.organizations.some((o) => !o.personal && o.id === id)
  if (!input.initialized) {
    const id =
      input.status === 'signed-in' && input.lastUsed && listed(input.lastUsed)
        ? input.lastUsed
        : PERSONAL_WORKSPACE
    return { kind: 'init', id }
  }
  if (input.active === PERSONAL_WORKSPACE) return null
  if (input.status === 'signed-out') return { kind: 'switch', reason: 'signed-out' }
  if (input.status === 'signed-in' && !listed(input.active))
    return { kind: 'switch', reason: 'lost' }
  return null
}

/**
 * The workspaces that stopped being the person's between two session states (WS7, WS16): every
 * team when signing out after a signed-in state, the teams listed `before` and missing now when
 * still signed in; null when none went (or nothing was listed before). `before` is the team ids
 * last listed (null: never signed in in this page).
 */
export function workspacesGone(
  before: ReadonlySet<string> | null,
  status: WorkspaceSessionInput['status'],
  organizations: readonly WorkspaceOrganization[],
): WorkspacesGone | null {
  if (!before) return null
  if (status === 'signed-out') return { signedOut: true, workspaces: [...before] }
  if (status !== 'signed-in') return null
  const now = new Set(organizations.filter((o) => !o.personal).map((o) => o.id))
  const workspaces = [...before].filter((id) => !now.has(id))
  return workspaces.length ? { signedOut: false, workspaces } : null
}

/** WS16's toast: why the window is in Personal now. `name` null when it was never listed here. */
export function lostWorkspaceMessage(name: string | null): string {
  return `You no longer belong to ${name ?? 'that workspace'}: you were removed from it or it was deleted. Switched to Personal.`
}

/** Whether a switch is the person's choice to remember (WS6): not signing out or a lost one. */
export const remembersSwitch = (change: Pick<WorkspaceSwitch, 'reason'>): boolean =>
  change.reason !== 'signed-out' && change.reason !== 'lost'

/** What `startWorkspaceSession` reads and writes besides the session; tests pass their own. */
export interface WorkspaceSessionEffects {
  lastUsed(): string | null
  remember(id: WorkspaceId): void
  notify(message: string): void
}

const defaultEffects: WorkspaceSessionEffects = {
  lastUsed: () => preference('startup.lastWorkspace'),
  remember: (id) => void setPreference('startup.lastWorkspace', id),
  notify: (message) => void toast.info(message, { id: 'workspace-lost' }),
}

/**
 * Follows the cloud's session for the window's workspace (WS6, WS7, WS9, WS16): the switcher's
 * rows, the first workspace once the page's check is done, Personal on signing out and on a
 * workspace lost, and the last used remembered on every switch the person makes. Returns the stop.
 * Without a session (no cloud) nothing runs: the window is Personal and has no switcher (WS8).
 */
export function startWorkspaceSession(
  session: WorkspaceSessionSource,
  effects: WorkspaceSessionEffects = defaultEffects,
): () => void {
  let stopped = false
  /** The page's check is done: before it the session reads signed out without having asked. */
  let settled = false
  /** Names of the workspaces listed in this page (WS16's toast names the one lost). */
  const names = new Map<string, string>()
  /** The team workspaces last listed, null while not signed in (`workspacesGone`). */
  let teams: ReadonlySet<string> | null = null
  const step = () => {
    if (stopped || !settled) return
    const state = session.getState()
    const organizations = state.status === 'signed-in' ? state.me.organizations : []
    for (const o of organizations) if (!o.personal) names.set(o.id, o.name)
    let gone = workspacesGone(teams, state.status, organizations)
    if (state.status === 'signed-in')
      teams = new Set(organizations.filter((o) => !o.personal).map((o) => o.id))
    else if (state.status === 'signed-out') teams = null
    if (state.status === 'signed-in') setWorkspaceChoices(workspaceChoicesOf(organizations))
    else if (state.status === 'signed-out') setWorkspaceChoices(null)
    const active = activeWorkspace()
    const action = workspaceSessionAction({
      status: state.status,
      organizations,
      active,
      initialized: activeWorkspaceInitialized(),
      lastUsed: effects.lastUsed(),
    })
    // The workspaces gone are announced once the window has left the active one among them.
    const announce = () => {
      if (gone && !stopped) notifyWorkspacesGone(gone)
    }
    if (!action) return announce()
    if (action.kind === 'init') {
      initActiveWorkspace(action.id)
      return announce()
    }
    // A lost workspace never listed in this page (the window came back into it) goes too.
    if (action.reason === 'lost' && !gone?.workspaces.includes(active))
      gone = { signedOut: false, workspaces: [...(gone?.workspaces ?? []), active] }
    void switchWorkspace(PERSONAL_WORKSPACE, { land: 'home', reason: action.reason }).then(
      (switched) => {
        if (switched && action.reason === 'lost')
          effects.notify(lostWorkspaceMessage(names.get(active) ?? null))
        announce()
      },
    )
  }
  const stops = [
    session.subscribe(step),
    onWorkspaceSwitch((change) => {
      if (remembersSwitch(change)) effects.remember(change.to)
    }),
  ]
  void session.start().then(
    () => {
      settled = true
      step()
    },
    () => {
      settled = true
      step()
    },
  )
  return () => {
    stopped = true
    for (const stop of stops) stop()
    setWorkspaceChoices(null)
  }
}

/** For tests: no rows and no open listeners. */
export function resetWorkspaceSwitcherForTests(): void {
  choices = null
  choiceListeners.clear()
  openListeners.clear()
}
