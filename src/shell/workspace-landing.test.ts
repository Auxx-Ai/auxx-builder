import { afterEach, describe, expect, it } from 'vitest'
import {
  type ShownShell,
  forgetPutAsideForTests,
  forgetPutAsideWhere,
  landingTargetOf,
  movedWorkspace,
  putAsideOf,
  putsAside,
  rememberPutAside,
  shellToPutAside,
  splitAfter,
  takePutAside,
  takePutAsideProject,
} from './workspace-landing'

const split = {
  left: { kind: 'design' as const, id: 'd1' },
  right: { kind: 'pdf' as const, id: 'p1' },
}

const shown = (over: Partial<ShownShell> = {}): ShownShell => ({
  projectId: null,
  focus: null,
  tabs: [],
  split: null,
  splitRatio: 0.5,
  section: null,
  ...over,
})

afterEach(forgetPutAsideForTests)

describe('putsAside', () => {
  it('puts aside on every switch but the moved project (WS15)', () => {
    expect(putsAside({ reason: 'switcher' })).toBe(true)
    expect(putsAside({ reason: 'open' })).toBe(true)
    expect(putsAside({ reason: 'back' })).toBe(true)
    expect(putsAside({ reason: 'moved' })).toBe(false)
  })
})

describe('the memory per workspace', () => {
  const shell = {
    focus: { kind: 'overview' as const, setId: 'P' },
    tabs: [],
    split: null,
    splitRatio: 0.5,
    section: null,
  }

  it('remembers per workspace and forgets once taken', () => {
    rememberPutAside('org-a', shell)
    expect(putAsideOf('org-a')).toBe(shell)
    expect(putAsideOf('personal')).toBeNull()
    expect(takePutAside('org-a')).toBe(shell)
    expect(takePutAside('org-a')).toBeNull()
  })

  it('takes a project only when it is the one put aside', () => {
    rememberPutAside('org-a', shell)
    expect(takePutAsideProject('org-a', 'Q')).toBeNull()
    expect(takePutAsideProject('org-a', 'P')).toBe(shell)
    expect(putAsideOf('org-a')).toBeNull()
  })
})

describe('shellToPutAside', () => {
  const leaves =
    (...ids: string[]) =>
    (id: string) =>
      !ids.includes(id)

  it('puts aside the project of the workspace left with its focus, tabs, split and section', () => {
    const tabs = [{ kind: 'design' as const, id: 'd1' }]
    const result = shellToPutAside(
      shown({
        projectId: 'P',
        focus: { kind: 'design', id: 'd1', setId: 'P' },
        tabs,
        split,
        splitRatio: 0.3,
        section: 'items',
      }),
      leaves('P'),
    )
    expect(result).toEqual({
      focus: { kind: 'design', id: 'd1', setId: 'P' },
      tabs,
      split,
      splitRatio: 0.3,
      section: 'items',
    })
  })

  it('gives a member on a plain route its project', () => {
    const result = shellToPutAside(
      shown({ projectId: 'P', focus: { kind: 'pdf', id: 'p1' } }),
      leaves('P'),
    )
    expect(result?.focus).toEqual({ kind: 'pdf', id: 'p1', setId: 'P' })
  })

  it('keeps a project that stays (or whose workspace is not known)', () => {
    expect(
      shellToPutAside(shown({ projectId: 'P', focus: { kind: 'overview', setId: 'P' } }), leaves()),
    ).toBeNull()
  })

  it('puts aside a plain document of the workspace left', () => {
    expect(shellToPutAside(shown({ focus: { kind: 'pdf', id: 'p1' } }), leaves('p1'))).toEqual({
      focus: { kind: 'pdf', id: 'p1' },
      tabs: [],
      split: null,
      splitRatio: 0.5,
      section: null,
    })
  })

  it('puts aside the other tile of a split alone (WS12)', () => {
    const result = shellToPutAside(
      shown({ focus: { kind: 'design', id: 'd1' }, split }),
      leaves('p1'),
    )
    expect(result?.focus).toEqual({ kind: 'pdf', id: 'p1' })
    expect(result?.split).toBe(split)
  })

  it('puts nothing aside when everything stays', () => {
    expect(shellToPutAside(shown({ focus: { kind: 'design', id: 'd1' }, split }), leaves())).toBe(
      null,
    )
    expect(shellToPutAside(shown(), leaves('x'))).toBeNull()
  })
})

describe('splitAfter (WS12)', () => {
  it('keeps a split whose tiles stay and ends one with a tile going', () => {
    expect(splitAfter(split, () => true)).toBe(split)
    expect(splitAfter(split, (id) => id !== 'p1')).toBeNull()
    expect(splitAfter(null, () => true)).toBeNull()
  })
})

describe('landingTargetOf', () => {
  it('restores the overview, a member in its project or a plain document, else Home', () => {
    const base = { tabs: [], split: null, splitRatio: 0.5, section: null }
    expect(landingTargetOf(null)).toBeNull()
    expect(landingTargetOf({ ...base, focus: { kind: 'overview', setId: 'P' } })).toEqual({
      kind: 'overview',
      setId: 'P',
    })
    expect(landingTargetOf({ ...base, focus: { kind: 'pdf', id: 'p1', setId: 'P' } })).toEqual({
      kind: 'pdf',
      id: 'p1',
      setId: 'P',
    })
    expect(landingTargetOf({ ...base, focus: { kind: 'estimate', id: 'e1' } })).toEqual({
      kind: 'document',
      document: { kind: 'estimate', id: 'e1' },
    })
  })
})

describe('movedWorkspace (WS15)', () => {
  it('follows the shown project into its new workspace', () => {
    expect(
      movedWorkspace(
        { projectId: 'P', workspace: 'personal' },
        { projectId: 'P', workspace: 'org-a' },
        'personal',
      ),
    ).toBe('org-a')
  })

  it('does not follow another project, an unchanged one or one already active', () => {
    const personal = { projectId: 'P', workspace: 'personal' }
    expect(movedWorkspace(null, personal, 'org-a')).toBeNull()
    expect(movedWorkspace(personal, { projectId: 'Q', workspace: 'org-a' }, 'personal')).toBeNull()
    expect(movedWorkspace(personal, personal, 'org-a')).toBeNull()
    expect(movedWorkspace(personal, { projectId: 'P', workspace: 'org-a' }, 'org-a')).toBeNull()
  })
})

describe('the memory of the workspace left', () => {
  const aside = {
    focus: { kind: 'overview' as const, setId: 'p1' },
    tabs: [],
    split: null,
    splitRatio: 0.5,
    section: null,
  }

  it('is overwritten by a switch from Home, so Back lands on Home', () => {
    rememberPutAside('org-a', aside)
    // Back in org-a, then left from its Home: nothing put aside forgets the older route.
    rememberPutAside('org-a', null)
    expect(takePutAside('org-a')).toBeNull()
  })

  it('forgets the workspaces gone', () => {
    rememberPutAside('org-a', aside)
    rememberPutAside('org-b', aside)
    forgetPutAsideWhere((workspace) => workspace === 'org-a')
    expect(putAsideOf('org-a')).toBeNull()
    expect(putAsideOf('org-b')).not.toBeNull()
  })
})
