import { describe, expect, it } from 'vitest'
import { RANK_TIERS, commandFilter, rankCommand } from './rank'
import { isCommandLineKey } from './key'
import { cursorCommandPlace } from '../ui/cursor-command'
import { beforeEach, vi } from 'vitest'
import {
  RECENT_COMMANDS_KEPT,
  clearRecentCommands,
  recentCommands,
  recordRecentCommand,
  subscribeRecentCommands,
} from './recents'
import { actionHandlers } from '../actions/registry'

const drawWall = { label: 'Draw wall', chords: ['wl'], keywords: ['Build', 'Wall'] }
const window_ = { label: 'Window', chords: ['wi'] }
const graphics = { label: 'Visibility/Graphics', chords: ['vv'], keywords: ['View', 'Graphics'] }
const offset = { label: 'Offset', chords: ['of'], aliases: ['off'] }

describe('rankCommand', () => {
  it('puts an exact chord first, then prefixes, then other words, then fuzzy', () => {
    const chord = rankCommand('wl', drawWall)
    const prefix = rankCommand('dra', drawWall)
    const words = rankCommand('dr w', drawWall)
    const keyword = rankCommand('build', drawWall)
    const fuzzy = rankCommand('dwl', drawWall)
    expect(chord).toBe(RANK_TIERS.chord)
    expect(prefix).toBeGreaterThan(words)
    expect(words).toBeGreaterThan(keyword)
    expect(keyword).toBeGreaterThan(fuzzy)
    expect(fuzzy).toBeGreaterThan(0)
  })

  it('ranks an exact alias above a name prefix', () => {
    expect(rankCommand('off', offset)).toBe(RANK_TIERS.alias)
    expect(rankCommand('off', offset)).toBeGreaterThan(rankCommand('off', { label: 'Offline' }))
  })

  it('finds commands by their ribbon place words', () => {
    expect(rankCommand('graphics', graphics)).toBeGreaterThanOrEqual(RANK_TIERS.wordPrefix)
    expect(rankCommand('view', graphics)).toBeGreaterThanOrEqual(RANK_TIERS.otherPrefix)
  })

  it('gives no match for unrelated text and keeps everything for empty text', () => {
    expect(rankCommand('zz', window_)).toBe(0)
    expect(rankCommand('', window_)).toBe(1)
  })

  it('agrees with the command search filter', () => {
    const filter = commandFilter((value) => (value === 'a' ? drawWall : undefined))
    expect(filter('a', 'wl')).toBe(1)
    // Unknown rows: the first keyword is the name.
    expect(filter('x', 'win', ['Window', 'Openings'])).toBeGreaterThan(0)
    expect(filter('x', 'zz', ['Window'])).toBe(0)
    expect(filter('a', 'wl')).toBeGreaterThan(filter('x', 'wl', ['Window wall']))
  })
})

describe('commandFilter on rows without a name', () => {
  it('ranks by the keywords it has and never throws on a missing word', () => {
    const filter = commandFilter()
    expect(filter('row', 'filled', [undefined as never, 'Filled region'])).toBeGreaterThan(0)
    expect(filter('row', 'filled', [])).toBe(0)
  })
})

describe('key', () => {
  const key = (
    k: string,
    extra: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean }> = {},
  ) => ({
    key: k,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    ...extra,
  })

  describe('isCommandLineKey', () => {
    it('takes plain / only (⇧⌘/ is Search help)', () => {
      expect(isCommandLineKey(key('/'))).toBe(true)
      expect(isCommandLineKey(key('/', { metaKey: true }))).toBe(false)
      expect(isCommandLineKey(key('/', { ctrlKey: true }))).toBe(false)
      expect(isCommandLineKey(key('/', { altKey: true }))).toBe(false)
      expect(isCommandLineKey(key('?'))).toBe(false)
    })
  })

  describe('cursorCommandPlace', () => {
    const bounds = { left: 0, top: 0, right: 800, bottom: 600 }
    it('opens below and to the right of the pointer', () => {
      expect(cursorCommandPlace({ x: 100, y: 100, bounds }, 140)).toEqual({ left: 112, top: 112 })
    })
    it('flips near the right and bottom edges', () => {
      expect(cursorCommandPlace({ x: 700, y: 550, bounds }, 140)).toEqual({ left: 478, top: 398 })
    })
  })
})

describe('recents', () => {
  describe('recent commands', () => {
    beforeEach(() => clearRecentCommands())

    it('keeps the newest first, once each, per app', () => {
      recordRecentCommand('design', 'move')
      recordRecentCommand('design', 'copy')
      recordRecentCommand('design', 'move')
      recordRecentCommand('pdf', 'pdf-line')
      expect(recentCommands('design')).toEqual(['move', 'copy'])
      expect(recentCommands('pdf')).toEqual(['pdf-line'])
    })

    it('keeps a bounded list and notifies listeners', () => {
      const listener = vi.fn()
      const stop = subscribeRecentCommands(listener)
      for (let index = 0; index < RECENT_COMMANDS_KEPT + 3; index++)
        recordRecentCommand('design', `a${index}`)
      stop()
      expect(recentCommands('design')).toHaveLength(RECENT_COMMANDS_KEPT)
      expect(listener).toHaveBeenCalledTimes(RECENT_COMMANDS_KEPT + 3)
    })

    it('is recorded by actionHandlers for repeatable actions only', () => {
      const run = vi.fn()
      const handlers = actionHandlers(
        [
          { id: 'move', label: 'Move', surfaces: [], repeatable: true, run },
          { id: 'undo', label: 'Undo', surfaces: [], run },
        ],
        {},
        'design',
      )
      handlers.move!()
      handlers.undo!()
      expect(run).toHaveBeenCalledTimes(2)
      expect(recentCommands('design')).toEqual(['move'])
    })
  })
})
