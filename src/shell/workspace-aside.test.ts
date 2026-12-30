import { describe, expect, it, vi } from 'vitest'
import { PERSONAL_WORKSPACE } from './active-workspace'
import {
  createWorkspaceAside,
  documentsLeaving,
  forgetGoneWorkspaces,
  isGoneWorkspace,
  keepsSessionsAside,
  notifyWorkspacesGone,
  onWorkspacesGone,
  putsAside,
  staysIn,
  switchWorkspaceResolver,
  workspaceResolver,
} from './workspace-aside'

const personal = new Set(['org-me'])
const entries = [
  { id: 'local' },
  { id: 'mine', cloud: { orgId: 'org-me' } },
  { id: 'team', cloud: { orgId: 'org-team' } },
]

describe('workspace aside', () => {
  it('reads each document’s workspace from the listing, unknown as null', () => {
    const of = workspaceResolver(entries, personal)
    expect(of('local')).toBe(PERSONAL_WORKSPACE)
    expect(of('mine')).toBe(PERSONAL_WORKSPACE)
    expect(of('team')).toBe('org-team')
    expect(of('missing')).toBeNull()
    expect(workspaceResolver(entries, null)('team')).toBeNull()
    expect(workspaceResolver(entries, null)('local')).toBe(PERSONAL_WORKSPACE)
  })

  it('keeps what is in the target or unknown, and names the workspace of what leaves', () => {
    const of = workspaceResolver(entries, personal)
    expect(staysIn('team', 'org-team', of)).toBe(true)
    expect(staysIn('missing', 'org-team', of)).toBe(true)
    expect(staysIn('local', 'org-team', of)).toBe(false)
    const open = ['local', 'mine', 'team', 'missing'].map((id) => ({ kind: 'pdf', id }))
    expect(documentsLeaving(open, 'org-team', (d) => of(d.id))).toEqual([
      { document: { kind: 'pdf', id: 'local' }, workspace: PERSONAL_WORKSPACE },
      { document: { kind: 'pdf', id: 'mine' }, workspace: PERSONAL_WORKSPACE },
    ])
    expect(documentsLeaving(open, PERSONAL_WORKSPACE, (d) => of(d.id))).toEqual([
      { document: { kind: 'pdf', id: 'team' }, workspace: 'org-team' },
    ])
  })

  it('remembers each document once, under its latest workspace, and forgets it once taken', () => {
    const aside = createWorkspaceAside<'pdf' | 'board'>()
    aside.put('a', [
      { kind: 'pdf', id: '1' },
      { kind: 'board', id: '1' },
    ])
    aside.put('b', [{ kind: 'pdf', id: '1' }])
    expect(aside.list('a')).toEqual([{ kind: 'board', id: '1' }])
    expect(aside.workspaceOf({ kind: 'pdf', id: '1' })).toBe('b')
    expect(aside.all()).toHaveLength(2)
    aside.forget({ kind: 'board', id: '1' })
    expect(aside.list('a')).toEqual([])
    expect(aside.take('b')).toEqual([{ kind: 'pdf', id: '1' }])
    expect(aside.take('b')).toEqual([])
    expect(aside.workspaceOf({ kind: 'pdf', id: '1' })).toBeNull()
  })

  it('puts nothing aside on a move and keeps sessions except when signed out or lost', () => {
    expect(putsAside({ reason: 'moved' })).toBe(false)
    expect(putsAside({ reason: 'switcher' })).toBe(true)
    expect(keepsSessionsAside({ reason: 'switcher' })).toBe(true)
    expect(keepsSessionsAside({ reason: 'signed-out' })).toBe(false)
    expect(keepsSessionsAside({ reason: 'lost' })).toBe(false)
  })
})

describe('signing out and workspaces gone (WS7, WS16)', () => {
  it('resolves a forced switch by the personal organizations last known', () => {
    // Signed out: the listings are empty, but the team document still leaves.
    const of = switchWorkspaceResolver(entries, null, { reason: 'signed-out' }, personal)
    expect(of('team')).toBe('org-team')
    expect(of('mine')).toBe(PERSONAL_WORKSPACE)
    expect(of('local')).toBe(PERSONAL_WORKSPACE)
    expect(of('missing')).toBeNull()
    // None ever known: every cloud document leaves.
    expect(switchWorkspaceResolver(entries, null, { reason: 'lost' }, null)('mine')).toBe('org-me')
    // An ordinary switch decides nothing on a guess.
    expect(switchWorkspaceResolver(entries, null, { reason: 'switcher' }, personal)('team')).toBe(
      null,
    )
  })

  it('forgets what was put aside for gone workspaces and names it', () => {
    const aside = createWorkspaceAside<'pdf'>()
    aside.put('org-team', [{ kind: 'pdf', id: 'a' }])
    aside.put('org-other', [{ kind: 'pdf', id: 'b' }])
    aside.put(PERSONAL_WORKSPACE, [{ kind: 'pdf', id: 'c' }])
    expect(
      forgetGoneWorkspaces(aside, { signedOut: false, workspaces: ['org-team'] }).map((d) => d.id),
    ).toEqual(['a'])
    expect(aside.all().map((d) => d.id)).toEqual(['b', 'c'])
    expect(
      forgetGoneWorkspaces(aside, { signedOut: true, workspaces: [] }).map((d) => d.id),
    ).toEqual(['b'])
    expect(aside.all().map((d) => d.id)).toEqual(['c'])
    expect(isGoneWorkspace({ signedOut: true, workspaces: [] }, PERSONAL_WORKSPACE)).toBe(false)
  })

  it('tells the listeners until they unregister', () => {
    const seen = vi.fn()
    const off = onWorkspacesGone(seen)
    notifyWorkspacesGone({ signedOut: true, workspaces: [] })
    off()
    notifyWorkspacesGone({ signedOut: true, workspaces: [] })
    expect(seen).toHaveBeenCalledOnce()
  })
})
