import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushMacrotasks } from '../test-support/async'
import {
  PERSONAL_WORKSPACE,
  activeWorkspace,
  activeWorkspaceInitialized,
  onWorkspaceSwitch,
  resetActiveWorkspaceForTests,
  switchWorkspace,
  type WorkspaceSwitch,
} from './active-workspace'
import {
  lostWorkspaceMessage,
  onOpenWorkspaceSwitcher,
  openWorkspaceSwitcher,
  resetWorkspaceSwitcherForTests,
  setWorkspaceChoices,
  startWorkspaceSession,
  workspaceChoices,
  workspaceChoicesOf,
  workspaceSessionAction,
  workspacesGone,
  type WorkspaceSessionSource,
} from './workspace-switcher'
import { onWorkspacesGone, type WorkspacesGone } from './workspace-aside'

const organizations = [
  { id: 'zeta', name: 'Zeta Concrete', personal: false },
  { id: 'me', name: 'Maria', personal: true },
  { id: 'acme', name: 'acme Builders', personal: false },
]

beforeEach(() => {
  resetActiveWorkspaceForTests()
  resetWorkspaceSwitcherForTests()
})
afterEach(() => {
  resetActiveWorkspaceForTests()
  resetWorkspaceSwitcherForTests()
})

describe('the switcher rows (WS9)', () => {
  it('lists Personal first, then the team workspaces by name', () => {
    expect(workspaceChoicesOf(organizations)).toEqual([
      { id: PERSONAL_WORKSPACE, orgId: 'me', name: 'Personal', personal: true },
      { id: 'acme', orgId: 'acme', name: 'acme Builders', personal: false },
      { id: 'zeta', orgId: 'zeta', name: 'Zeta Concrete', personal: false },
    ])
  })

  it('offers no switcher with Personal only (WS8)', () => {
    setWorkspaceChoices(workspaceChoicesOf([organizations[1]!]))
    expect(workspaceChoices()).toBeNull()
    setWorkspaceChoices(workspaceChoicesOf(organizations))
    expect(workspaceChoices()).toHaveLength(3)
  })

  it('opens the tile only while a switcher is offered and a tile listens', () => {
    const listener = vi.fn()
    const stop = onOpenWorkspaceSwitcher(listener)
    expect(openWorkspaceSwitcher()).toBe(false)
    setWorkspaceChoices(workspaceChoicesOf(organizations))
    expect(openWorkspaceSwitcher()).toBe(true)
    expect(listener).toHaveBeenCalledTimes(1)
    stop()
    expect(openWorkspaceSwitcher()).toBe(false)
  })
})

describe('workspaceSessionAction (WS6, WS7, WS16)', () => {
  const base = {
    organizations,
    active: PERSONAL_WORKSPACE,
    initialized: false,
    lastUsed: null,
  } as const

  it('starts a new window in the last used workspace when still the person’s', () => {
    expect(workspaceSessionAction({ ...base, status: 'signed-in', lastUsed: 'acme' })).toEqual({
      kind: 'init',
      id: 'acme',
    })
    expect(workspaceSessionAction({ ...base, status: 'signed-in', lastUsed: 'gone' })).toEqual({
      kind: 'init',
      id: PERSONAL_WORKSPACE,
    })
    // `me` is the personal organization: its workspace is Personal, not the organization's id.
    expect(workspaceSessionAction({ ...base, status: 'signed-in', lastUsed: 'me' })).toEqual({
      kind: 'init',
      id: PERSONAL_WORKSPACE,
    })
  })

  it('starts in Personal signed out or unreachable, and decides nothing while checking', () => {
    for (const status of ['signed-out', 'unreachable'] as const)
      expect(workspaceSessionAction({ ...base, status, lastUsed: 'acme' })).toEqual({
        kind: 'init',
        id: PERSONAL_WORKSPACE,
      })
    expect(workspaceSessionAction({ ...base, status: 'checking' })).toBeNull()
  })

  it('switches to Personal on signing out from a team workspace (WS7)', () => {
    const team = { ...base, initialized: true, active: 'acme' }
    expect(workspaceSessionAction({ ...team, status: 'signed-out', organizations: [] })).toEqual({
      kind: 'switch',
      reason: 'signed-out',
    })
    expect(workspaceSessionAction({ ...team, status: 'unreachable', organizations: [] })).toBeNull()
  })

  it('switches to Personal when the workspace is no longer listed (WS16)', () => {
    const team = { ...base, initialized: true, active: 'gone' }
    expect(workspaceSessionAction({ ...team, status: 'signed-in' })).toEqual({
      kind: 'switch',
      reason: 'lost',
    })
    expect(workspaceSessionAction({ ...team, status: 'signed-in', active: 'acme' })).toBeNull()
  })
})

/** A session that settles when `resolve` is called. */
function fakeSession(initial: ReturnType<WorkspaceSessionSource['getState']>) {
  let state = initial
  const listeners = new Set<() => void>()
  let resolve: () => void = () => {}
  const started = new Promise<void>((done) => {
    resolve = done
  })
  const session: WorkspaceSessionSource = {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    start: () => started,
  }
  return {
    session,
    settle: async () => {
      resolve()
      await started
      await Promise.resolve()
    },
    set: async (next: typeof state) => {
      state = next
      for (const listener of [...listeners]) listener()
      // The switch's guards and listeners.
      await flushMacrotasks()
    },
  }
}

const signedIn = (orgs = organizations) =>
  ({ status: 'signed-in', me: { organizations: orgs } }) as const

describe('startWorkspaceSession', () => {
  const effects = () => ({
    remembered: [] as string[],
    notes: [] as string[],
    lastUsed: null as string | null,
  })

  it('waits for the page’s check, then takes the last used workspace (WS6)', async () => {
    const fake = fakeSession({ status: 'signed-out' })
    const seen = effects()
    seen.lastUsed = 'acme'
    const stop = startWorkspaceSession(fake.session, {
      lastUsed: () => seen.lastUsed,
      remember: (id) => seen.remembered.push(id),
      notify: (m) => seen.notes.push(m),
    })
    await fake.set(signedIn())
    expect(activeWorkspaceInitialized()).toBe(false)
    await fake.settle()
    expect(activeWorkspace()).toBe('acme')
    expect(workspaceChoices()?.map((c) => c.id)).toEqual([PERSONAL_WORKSPACE, 'acme', 'zeta'])
    expect(seen.remembered).toEqual([])
    stop()
    expect(workspaceChoices()).toBeNull()
  })

  it('remembers the switches the person makes, not signing out or a lost one', async () => {
    const fake = fakeSession(signedIn())
    const seen = effects()
    const changes: WorkspaceSwitch[] = []
    onWorkspaceSwitch((change) => changes.push(change))
    const stop = startWorkspaceSession(fake.session, {
      lastUsed: () => seen.lastUsed,
      remember: (id) => seen.remembered.push(id),
      notify: (m) => seen.notes.push(m),
    })
    await fake.settle()
    expect(activeWorkspace()).toBe(PERSONAL_WORKSPACE)
    await switchWorkspace('zeta', { land: 'home', reason: 'switcher' })
    expect(seen.remembered).toEqual(['zeta'])
    // Removed from Zeta (WS16): Personal, with the toast naming it.
    await fake.set(signedIn(organizations.filter((o) => o.id !== 'zeta')))
    expect(activeWorkspace()).toBe(PERSONAL_WORKSPACE)
    expect(seen.notes).toEqual([lostWorkspaceMessage('Zeta Concrete')])
    expect(changes.at(-1)).toMatchObject({ to: PERSONAL_WORKSPACE, reason: 'lost', land: 'home' })
    // Signing out from a team workspace (WS7).
    await switchWorkspace('acme', { land: 'home', reason: 'switcher' })
    await fake.set({ status: 'signed-out' })
    expect(activeWorkspace()).toBe(PERSONAL_WORKSPACE)
    expect(changes.at(-1)).toMatchObject({ reason: 'signed-out', land: 'home' })
    expect(workspaceChoices()).toBeNull()
    expect(seen.remembered).toEqual(['zeta', 'acme'])
    stop()
  })
})

describe('workspaces gone (WS7, WS16)', () => {
  it('names every team on signing out and the teams no longer listed', () => {
    const before = new Set(['acme', 'zeta'])
    expect(workspacesGone(null, 'signed-out', [])).toBeNull()
    expect(workspacesGone(before, 'signed-out', [])).toEqual({
      signedOut: true,
      workspaces: ['acme', 'zeta'],
    })
    expect(workspacesGone(before, 'signed-in', organizations)).toBeNull()
    expect(
      workspacesGone(
        before,
        'signed-in',
        organizations.filter((o) => o.id !== 'zeta'),
      ),
    ).toEqual({ signedOut: false, workspaces: ['zeta'] })
    expect(workspacesGone(before, 'unreachable', [])).toBeNull()
  })

  it('announces them while the window is in Personal and no switch runs', async () => {
    const fake = fakeSession(signedIn())
    const gone: WorkspacesGone[] = []
    const off = onWorkspacesGone((g) => gone.push(g))
    const stop = startWorkspaceSession(fake.session, {
      lastUsed: () => null,
      remember: () => {},
      notify: () => {},
    })
    await fake.settle()
    expect(activeWorkspace()).toBe(PERSONAL_WORKSPACE)
    await fake.set(signedIn(organizations.filter((o) => o.id !== 'acme')))
    expect(gone).toEqual([{ signedOut: false, workspaces: ['acme'] }])
    await fake.set({ status: 'signed-out' })
    expect(gone.at(-1)).toEqual({ signedOut: true, workspaces: ['zeta'] })
    off()
    stop()
  })
})
