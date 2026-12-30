import { describe, expect, it, vi } from 'vitest'
import { documentPresenceLock, lockPresence, type PresenceLocks } from './tab-presence'

/** Web Locks of one browser: shared locks held by name until their callback settles. */
function browserLocks(): PresenceLocks & { held: { name: string }[] } {
  const held: { name: string }[] = []
  return {
    held,
    async request(name, _options, callback) {
      const lock = { name }
      held.push(lock)
      try {
        return await callback()
      } finally {
        held.splice(held.indexOf(lock), 1)
      }
    },
    query: async () => ({ held: [...held] }),
  }
}

describe('lockPresence (PSC-1)', () => {
  it('reports another tab’s open document, never this tab’s own mark', async () => {
    const locks = browserLocks()
    const first = lockPresence(locks)!
    const second = lockPresence(locks)!
    expect(await second.openElsewhere('pdf', 'p1')).toBe(false)
    first.claim('pdf', 'p1')
    expect(locks.held).toEqual([{ name: documentPresenceLock('pdf', 'p1') }])
    expect(await first.openElsewhere('pdf', 'p1')).toBe(false)
    expect(await second.openElsewhere('pdf', 'p1')).toBe(true)
    // Another kind or id is another document.
    expect(await second.openElsewhere('design', 'p1')).toBe(false)
    second.claim('pdf', 'p1')
    second.claim('pdf', 'p1')
    expect(await first.openElsewhere('pdf', 'p1')).toBe(true)
    // A released lock goes once its callback settles.
    first.release('pdf', 'p1')
    await vi.waitFor(async () => expect(await second.openElsewhere('pdf', 'p1')).toBe(false))
    second.dispose()
    await vi.waitFor(() => expect(locks.held).toEqual([]))
  })

  it('is absent without Web Locks', () => {
    expect(lockPresence(null)).toBeNull()
  })
})
