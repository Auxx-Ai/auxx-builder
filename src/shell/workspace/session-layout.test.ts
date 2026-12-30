import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearWorkspaceSession,
  clearWorkspaceSessions,
  forgetClosedWorkspaceSessions,
  isWorkspaceSessionClosed,
  markWorkspaceSessionActive,
  onWorkspaceSessionCleared,
  workspacePreferenceKey,
} from './session-layout'

const memoryStorage = () => {
  const values = new Map<string, string>()
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  }
}

afterEach(() => {
  forgetClosedWorkspaceSessions()
})

describe('workspace session layout coordination', () => {
  it('clears storage, marks the session closed, and notifies listeners until marked active again', () => {
    const store = memoryStorage()
    store.setItem(workspacePreferenceKey('design-1'), '{"saved":true}')
    const seen: string[] = []
    const unsubscribe = onWorkspaceSessionCleared((id) => seen.push(id))

    expect(isWorkspaceSessionClosed('design-1')).toBe(false)
    clearWorkspaceSession('design-1', store)

    expect(store.getItem(workspacePreferenceKey('design-1'))).toBeNull()
    expect(isWorkspaceSessionClosed('design-1')).toBe(true)
    expect(seen).toEqual(['design-1'])

    markWorkspaceSessionActive('design-1')
    expect(isWorkspaceSessionClosed('design-1')).toBe(false)

    unsubscribe()
    clearWorkspaceSession('design-1', store)
    expect(seen).toEqual(['design-1'])
  })

  it('ignores empty document ids', () => {
    const store = memoryStorage()
    const listener = vi.fn()
    const unsubscribe = onWorkspaceSessionCleared(listener)

    clearWorkspaceSession('', store)
    markWorkspaceSessionActive('')

    expect(isWorkspaceSessionClosed('')).toBe(false)
    expect(listener).not.toHaveBeenCalled()
    unsubscribe()
  })

  it('clears each unique design once in clearWorkspaceSessions', () => {
    const store = memoryStorage()
    store.setItem(workspacePreferenceKey('a'), '1')
    store.setItem(workspacePreferenceKey('b'), '2')
    const seen: string[] = []
    const unsubscribe = onWorkspaceSessionCleared((id) => seen.push(id))

    clearWorkspaceSessions(['a', 'b', 'a', ''], store)

    expect(store.values.size).toBe(0)
    expect(isWorkspaceSessionClosed('a')).toBe(true)
    expect(isWorkspaceSessionClosed('b')).toBe(true)
    expect(seen).toEqual(['a', 'b'])
    unsubscribe()
  })

  it('keeps notifying remaining listeners when an earlier listener unsubscribes itself', () => {
    const store = memoryStorage()
    const seen: string[] = []
    let unsubscribeFirst = () => {}
    unsubscribeFirst = onWorkspaceSessionCleared((id) => {
      seen.push(`first:${id}`)
      unsubscribeFirst()
    })
    const unsubscribeSecond = onWorkspaceSessionCleared((id) => {
      seen.push(`second:${id}`)
    })

    clearWorkspaceSession('d1', store)
    expect(seen).toEqual(['first:d1', 'second:d1'])

    unsubscribeSecond()
  })

  it('still marks the session closed and notifies listeners when storage throws', () => {
    const failing = {
      removeItem: () => {
        throw new Error('storage unavailable')
      },
    }
    const listener = vi.fn()
    const unsubscribe = onWorkspaceSessionCleared(listener)

    expect(() => clearWorkspaceSession('d1', failing)).not.toThrow()
    expect(isWorkspaceSessionClosed('d1')).toBe(true)
    expect(listener).toHaveBeenCalledWith('d1')
    unsubscribe()
  })
})
