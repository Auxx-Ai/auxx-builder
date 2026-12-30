import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  activeWorkspace,
  activeWorkspaceInitialized,
  activeWorkspaceReady,
  entryInWorkspace,
  isForcedSwitch,
  knownPersonalOrganizationIds,
  initActiveWorkspace,
  onWorkspaceSwitch,
  PERSONAL_WORKSPACE,
  personalOrganizationIds,
  registerWorkspaceSwitchGuard,
  resetActiveWorkspaceForTests,
  switchWorkspace,
  workspaceOfLink,
} from './active-workspace'

beforeEach(() => resetActiveWorkspaceForTests())

describe('active workspace', () => {
  it('starts in Personal and takes the first workspace without a switch', () => {
    const seen = vi.fn()
    onWorkspaceSwitch(seen)
    expect(activeWorkspace()).toBe(PERSONAL_WORKSPACE)
    initActiveWorkspace('org-a')
    expect(activeWorkspace()).toBe('org-a')
    initActiveWorkspace('org-b')
    expect(activeWorkspace()).toBe('org-a')
    expect(seen).not.toHaveBeenCalled()
  })

  it('switches and tells the listeners where it came from', async () => {
    const seen = vi.fn()
    onWorkspaceSwitch(seen)
    expect(await switchWorkspace('org-a', { land: 'home', reason: 'switcher' })).toBe(true)
    expect(activeWorkspace()).toBe('org-a')
    expect(seen).toHaveBeenCalledWith({
      from: PERSONAL_WORKSPACE,
      to: 'org-a',
      land: 'home',
      reason: 'switcher',
    })
    expect(await switchWorkspace('org-a', { land: 'home', reason: 'switcher' })).toBe(true)
    expect(seen).toHaveBeenCalledTimes(1)
  })

  it('keeps the workspace when a guard says stay', async () => {
    const seen = vi.fn()
    onWorkspaceSwitch(seen)
    const off = registerWorkspaceSwitchGuard(async () => false)
    expect(await switchWorkspace('org-a', { land: 'home', reason: 'switcher' })).toBe(false)
    expect(activeWorkspace()).toBe(PERSONAL_WORKSPACE)
    off()
    expect(await switchWorkspace('org-a', { land: 'home', reason: 'switcher' })).toBe(true)
    expect(seen).toHaveBeenCalledTimes(1)
  })
})

describe('forced switches and guards that never answer (WS7, WS10, WS16)', () => {
  it('tells the guards whether a switch is forced and ignores their Stay when it is', async () => {
    const guard = vi.fn(async () => false)
    registerWorkspaceSwitchGuard(guard)
    expect(await switchWorkspace('org-a', { land: 'home', reason: 'switcher' })).toBe(false)
    expect(guard).toHaveBeenLastCalledWith('org-a', { reason: 'switcher', forced: false })
    resetActiveWorkspaceForTests('org-a')
    registerWorkspaceSwitchGuard(guard)
    expect(await switchWorkspace(PERSONAL_WORKSPACE, { land: 'home', reason: 'signed-out' })).toBe(
      true,
    )
    expect(guard).toHaveBeenLastCalledWith(PERSONAL_WORKSPACE, {
      reason: 'signed-out',
      forced: true,
    })
    expect(activeWorkspace()).toBe(PERSONAL_WORKSPACE)
    expect(isForcedSwitch('lost')).toBe(true)
    expect(isForcedSwitch('open')).toBe(false)
  })

  it('runs a forced switch after the one running instead of giving way', async () => {
    let answer: (go: boolean) => void = () => {}
    const off = registerWorkspaceSwitchGuard(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve
        }),
    )
    const first = switchWorkspace('org-a', { land: 'home', reason: 'switcher' })
    // An ordinary switch while one runs is refused.
    expect(await switchWorkspace('org-b', { land: 'home', reason: 'switcher' })).toBe(false)
    const forced = switchWorkspace(PERSONAL_WORKSPACE, { land: 'home', reason: 'lost' })
    off()
    answer(true)
    expect(await first).toBe(true)
    expect(await forced).toBe(true)
    expect(activeWorkspace()).toBe(PERSONAL_WORKSPACE)
  })

  it('counts a guard that never answers as Stay, and later switches run', async () => {
    resetActiveWorkspaceForTests(PERSONAL_WORKSPACE, { guardTimeoutMs: 5 })
    const off = registerWorkspaceSwitchGuard(() => new Promise<boolean>(() => {}))
    expect(await switchWorkspace('org-a', { land: 'home', reason: 'switcher' })).toBe(false)
    off()
    expect(await switchWorkspace('org-a', { land: 'home', reason: 'switcher' })).toBe(true)
  })

  it('counts a guard that throws as Stay', async () => {
    registerWorkspaceSwitchGuard(() => {
      throw new Error('x')
    })
    expect(await switchWorkspace('org-a', { land: 'home', reason: 'switcher' })).toBe(false)
  })
})

describe('activeWorkspaceReady (WS6)', () => {
  it('resolves once the first workspace is set, or after its timeout', async () => {
    let done = false
    void activeWorkspaceReady().then(() => {
      done = true
    })
    await Promise.resolve()
    expect(done).toBe(false)
    vi.useFakeTimers()
    try {
      let timedOut = false
      void activeWorkspaceReady(5).then(() => {
        timedOut = true
      })
      await vi.advanceTimersByTimeAsync(4)
      expect(timedOut).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(timedOut).toBe(true)
    } finally {
      vi.useRealTimers()
    }
    expect(activeWorkspaceInitialized()).toBe(false)
    initActiveWorkspace('org-a')
    await activeWorkspaceReady()
    expect(done).toBe(true)
  })

  it('resolves with a switch made before the first workspace was set', async () => {
    const ready = activeWorkspaceReady()
    await switchWorkspace('org-a', { land: 'stay', reason: 'open' })
    await ready
    expect(activeWorkspaceInitialized()).toBe(true)
  })
})

describe('the workspace of a document', () => {
  const personal = personalOrganizationIds([
    { id: 'me', personal: true },
    { id: 'acme', personal: false },
  ])

  it('puts this device and the personal organization in Personal', () => {
    expect(workspaceOfLink(undefined, personal)).toBe(PERSONAL_WORKSPACE)
    expect(workspaceOfLink(undefined, null)).toBe(PERSONAL_WORKSPACE)
    expect(workspaceOfLink({ orgId: 'me' }, personal)).toBe(PERSONAL_WORKSPACE)
    expect(workspaceOfLink({ orgId: 'acme' }, personal)).toBe('acme')
  })

  it('keeps the personal organizations last listed (for signing out, WS7)', () => {
    resetActiveWorkspaceForTests()
    expect(knownPersonalOrganizationIds()).toBeNull()
    personalOrganizationIds([{ id: 'me', personal: true }])
    personalOrganizationIds([])
    expect([...(knownPersonalOrganizationIds() ?? [])]).toEqual(['me'])
  })

  it('decides nothing about a cloud document before the organizations are known', () => {
    expect(personalOrganizationIds([])).toBeNull()
    expect(workspaceOfLink({ orgId: 'acme' }, null)).toBeNull()
    expect(entryInWorkspace({ cloud: { orgId: 'acme' } }, PERSONAL_WORKSPACE, null)).toBe(true)
    expect(entryInWorkspace({ cloud: { orgId: 'acme' } }, PERSONAL_WORKSPACE, personal)).toBe(false)
  })
})
