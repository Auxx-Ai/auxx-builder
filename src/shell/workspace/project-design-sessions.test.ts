import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearProjectDesignSessions, projectDesignIds } from './project-design-sessions'
import {
  forgetClosedWorkspaceSessions,
  isWorkspaceSessionClosed,
  onWorkspaceSessionCleared,
  workspacePreferenceKey,
} from './session-layout'

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
    removeItem: (key: string) => {
      data.delete(key)
    },
  }
}

describe('project-design-sessions', () => {
  beforeEach(() => {
    forgetClosedWorkspaceSessions()
  })

  afterEach(() => {
    forgetClosedWorkspaceSessions()
  })

  describe('projectDesignIds', () => {
    it('collects and deduplicates design IDs across members, tabs, and focus', () => {
      const ids = projectDesignIds({
        members: [
          { kind: 'design', documentId: 'd-1' },
          { kind: 'design', documentId: 'd-2' },
          { kind: 'design', documentId: 'd-1' },
        ],
        tabs: [
          { kind: 'design', id: 'd-2' },
          { kind: 'design', id: 'd-3' },
        ],
        focus: { kind: 'design', id: 'd-3' },
      })

      expect(ids).toEqual(['d-1', 'd-2', 'd-3'])
    })

    it('filters out non-design kinds and empty or missing IDs', () => {
      const ids = projectDesignIds({
        members: [
          { kind: 'pdf', documentId: 'p-1' },
          { kind: 'estimate', documentId: 'e-1' },
          { kind: 'board', documentId: 'b-1' },
          { documentId: 'legacy-pdf' },
          { kind: 'design', documentId: '' },
          { kind: 'design', documentId: 'd-keep' },
        ],
        tabs: [
          { kind: 'pdf', id: 'p-2' },
          { kind: 'estimate', id: 'e-2' },
          { kind: 'board', id: 'b-2' },
          { kind: 'overview', id: 'o-1' },
          { kind: 'design', id: '' },
        ],
        focus: { kind: 'overview' },
      })

      expect(ids).toEqual(['d-keep'])
    })

    it('includes a focused design and ignores null or undefined collections', () => {
      expect(projectDesignIds({})).toEqual([])
      expect(projectDesignIds({ members: null, tabs: null, focus: null })).toEqual([])
      expect(projectDesignIds({ focus: { kind: 'design', id: 'd-focus' } })).toEqual(['d-focus'])
      expect(projectDesignIds({ focus: { kind: 'design', id: '' } })).toEqual([])
      expect(projectDesignIds({ focus: { kind: 'pdf', id: 'p-focus' } })).toEqual([])
    })
  })

  describe('clearProjectDesignSessions', () => {
    it('removes only matching design session keys from storage and notifies listeners', () => {
      const storage = memoryStorage({
        [workspacePreferenceKey('d-1')]: '{"layout":"split"}',
        [workspacePreferenceKey('d-2')]: '{"layout":"tabs"}',
        [workspacePreferenceKey('d-other')]: '{"layout":"untouched"}',
        [workspacePreferenceKey('p-1')]: '{"layout":"pdf"}',
      })
      const cleared: string[] = []
      const unsubscribe = onWorkspaceSessionCleared((id) => cleared.push(id))

      try {
        clearProjectDesignSessions(
          {
            members: [
              { kind: 'design', documentId: 'd-1' },
              { kind: 'pdf', documentId: 'p-1' },
            ],
            tabs: [
              { kind: 'design', id: 'd-1' },
              { kind: 'estimate', id: 'e-1' },
            ],
            focus: { kind: 'design', id: 'd-2' },
          },
          storage,
        )
      } finally {
        unsubscribe()
      }

      expect(storage.getItem(workspacePreferenceKey('d-1'))).toBeNull()
      expect(storage.getItem(workspacePreferenceKey('d-2'))).toBeNull()
      expect(storage.getItem(workspacePreferenceKey('d-other'))).toBe('{"layout":"untouched"}')
      expect(storage.getItem(workspacePreferenceKey('p-1'))).toBe('{"layout":"pdf"}')
      expect(cleared).toEqual(['d-1', 'd-2'])
      expect(isWorkspaceSessionClosed('d-1')).toBe(true)
      expect(isWorkspaceSessionClosed('d-2')).toBe(true)
      expect(isWorkspaceSessionClosed('d-other')).toBe(false)
    })

    it('uses window.sessionStorage when no storage argument is passed', () => {
      const storage = memoryStorage({
        [workspacePreferenceKey('d-1')]: '{"layout":"split"}',
        [workspacePreferenceKey('d-other')]: '{"layout":"keep"}',
      })
      vi.stubGlobal('window', { sessionStorage: storage })

      clearProjectDesignSessions({
        members: [{ kind: 'design', documentId: 'd-1' }],
      })

      expect(storage.getItem(workspacePreferenceKey('d-1'))).toBeNull()
      expect(storage.getItem(workspacePreferenceKey('d-other'))).toBe('{"layout":"keep"}')
    })
  })
})
