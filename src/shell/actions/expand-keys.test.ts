import { describe, expect, it, vi } from 'vitest'
import { resolveScope, EMPTY_LAYERS } from '../keyboard/resolve'
import { EMPTY_KEYBOARD_STATE, recordBinding } from '../keyboard/editing'
import { pressedBinding } from '../ui/preferences/keyboard/recorder'
import { expandCommandOf, isExpandAction } from './expand-keys'
import {
  bindingProblems,
  canvasKeyAction,
  type KeyBinding,
  type KeyedDefinition,
  keysCoexist,
  pressAction,
  pressFallback,
  sameBinding,
  takeSharedPress,
} from './keys'
import { liveActionState } from './live-disabled'
import { setKeymap } from './keys'
import { TILE_MAXIMIZE_ACTION, tileMaximizeShortcut } from './tile-keys'

const BACK: KeyBinding = { mod: true, key: '[', code: 'BracketLeft' }
const first = { id: 'first', bindings: [BACK], label: 'First' }
const fallback = { id: 'fallback', bindings: [BACK], keyFallbackOf: 'first', label: 'Fallback' }
const other = { id: 'other', bindings: [{ chord: 'zz' }], label: 'Other' }
const key = { key: '[', code: 'BracketLeft', metaKey: true }

describe('the four actions', () => {
  it('name their commands', () => {
    expect(expandCommandOf('list.collapse-all')).toBe('collapse-all')
    expect(isExpandAction('undo')).toBe(false)
  })
})

describe('a key shared by priority (`keyFallbackOf`)', () => {
  it('lets the pair share a key and nothing else', () => {
    expect(bindingProblems([first, fallback, other], 'pdf')).toEqual([])
    const third = { id: 'third', bindings: [BACK] }
    expect(bindingProblems([first, fallback, third], 'pdf')).toEqual([
      'pdf: mod+BracketLeft is used by first and third',
    ])
    expect(keysCoexist(first, fallback)).toBe(true)
    expect(keysCoexist(fallback, first)).toBe(true)
    expect(keysCoexist(first, third)).toBe(false)
  })

  it('names an action that exists', () => {
    expect(bindingProblems([fallback], 'pdf')).toEqual([
      'fallback: falls back on first, no such action',
    ])
  })

  it('finds the first action in either order of the table', () => {
    expect(pressAction([first, fallback], key)?.id).toBe('first')
    expect(pressAction([fallback, first], key)?.id).toBe('first')
    expect(pressFallback([fallback, first], first, key)?.id).toBe('fallback')
    expect(pressFallback([first], first, key)).toBeUndefined()
  })

  it('prefers the primary action in canvasKeyAction on a shared chord or letter key in either order', () => {
    const primaryChord: KeyedDefinition = { id: 'primary-chord', bindings: [{ chord: 'dl' }] }
    const fallbackChord: KeyedDefinition = {
      id: 'fallback-chord',
      bindings: [{ chord: 'dl' }],
      keyFallbackOf: 'primary-chord',
    }
    expect(canvasKeyAction([primaryChord, fallbackChord], 'dl', 'l')?.id).toBe('primary-chord')
    expect(canvasKeyAction([fallbackChord, primaryChord], 'dl', 'l')?.id).toBe('primary-chord')
    expect(canvasKeyAction([fallbackChord], 'dl', 'l')?.id).toBe('fallback-chord')

    const primaryLetter: KeyedDefinition = { id: 'primary-letter', bindings: [{ key: 'd' }] }
    const fallbackLetter: KeyedDefinition = {
      id: 'fallback-letter',
      bindings: [{ key: 'd' }],
      keyFallbackOf: 'primary-letter',
    }
    expect(canvasKeyAction([primaryLetter, fallbackLetter], 'xd', 'd')?.id).toBe('primary-letter')
    expect(canvasKeyAction([fallbackLetter, primaryLetter], 'xd', 'd')?.id).toBe('primary-letter')
    expect(canvasKeyAction([fallbackLetter], 'xd', 'd')?.id).toBe('fallback-letter')
  })

  it('finds the fallback alone once the first action has another key', () => {
    const moved = { ...first, bindings: [{ mod: true, key: 'b' }] }
    expect(pressAction([moved, fallback], key)?.id).toBe('fallback')
    const movedBack = { ...fallback, bindings: [{ mod: true, key: 'b' }] }
    expect(pressAction([first, movedBack], key)?.id).toBe('first')
    expect(pressFallback([first, movedBack], first, key)).toBeUndefined()
  })

  describe('at the press', () => {
    const all: readonly KeyedDefinition[] = [first, fallback]
    const run = (ran: Record<string, boolean>, live = all) => {
      const taken: string[] = []
      const found = { action: pressAction(live, key) ?? first, live: true }
      const used = takeSharedPress(found, live, all, key, ({ action, live: on }) => {
        taken.push(`${on ? 'run' : 'refuse'} ${action.id}`)
        return on ? (ran[action.id] ?? false) : true
      })
      return { used, taken }
    }

    it('stops at the first action that can run', () => {
      expect(run({ first: true })).toEqual({ used: true, taken: ['run first'] })
    })

    it('goes on to the fallback when it cannot', () => {
      expect(run({ first: false, fallback: true })).toEqual({
        used: true,
        taken: ['run first', 'run fallback'],
      })
    })

    it('leaves the key when neither can', () => {
      expect(run({}).used).toBe(false)
    })

    it('runs the fallback when the first is off (a session), which then says why', () => {
      expect(run({ fallback: true }, [fallback])).toEqual({ used: true, taken: ['run fallback'] })
      expect(run({}, [fallback])).toEqual({
        used: true,
        taken: ['run fallback', 'refuse first'],
      })
    })

    it('leaves a key with no sharing alone', () => {
      const take = vi.fn(() => false)
      const found = { action: first, live: true }
      expect(takeSharedPress(found, [first], [first], key, take)).toBe(false)
      expect(take).toHaveBeenCalledTimes(1)
    })
  })
})

describe('the keymap and the Keyboard page', () => {
  const tables = { pdf: [first, fallback, other] }
  const page = (row: string, binding: KeyBinding, state = EMPTY_KEYBOARD_STATE) =>
    recordBinding(tables, state, row, 'append', binding)

  it('applies both on the shared key', () => {
    expect(resolveScope('pdf', tables.pdf, EMPTY_LAYERS).notApplied).toEqual([])
  })

  it('still refuses the key to a third action', () => {
    const resolved = resolveScope('pdf', tables.pdf, {
      ...EMPTY_LAYERS,
      value: { 'pdf:other': [BACK] },
    })
    expect(resolved.notApplied[0]).toMatchObject({ reason: 'clash', actionId: 'other' })
    expect(page('pdf:other', BACK).status).toBe('clash')
  })

  it('reports no clash between the two, either way round', () => {
    const b: KeyBinding = { mod: true, key: 'b' }
    const moved = page('pdf:first', b)
    if (moved.status !== 'ok') throw new Error(moved.status)
    expect(page('pdf:fallback', b, moved.state).status).toBe('ok')
  })

  it('rebinds either alone', () => {
    const b: KeyBinding = { mod: true, key: 'b' }
    const alone = resolveScope('pdf', tables.pdf, {
      ...EMPTY_LAYERS,
      value: { 'pdf:fallback': [b] },
    })
    expect(alone.bindings.get('first')).toEqual([BACK])
    expect(alone.bindings.get('fallback')).toEqual([b])
    expect(alone.notApplied).toEqual([])
  })

  it('records a bracket as the binding it holds by default', () => {
    const pressed = pressedBinding({ key: '[', code: 'BracketLeft', metaKey: true })
    expect(sameBinding(pressed, BACK)).toBe(true)
    const shifted = pressedBinding({ key: '{', code: 'BracketLeft', metaKey: true, shiftKey: true })
    expect(shifted).toEqual({ mod: true, shift: true, key: '[', code: 'BracketLeft' })
    expect(pressedBinding({ key: ']', code: 'BracketRight' })).toEqual({
      key: ']',
      code: 'BracketRight',
    })
  })
})

describe('live-disabled', () => {
  describe('live action state', () => {
    it('checks the latest source when invoked, including when the painted action was disabled', () => {
      let reason: string | null = 'First sheet'
      const source = { subscribe: () => () => {}, read: () => reason }
      const action = {
        id: 'previous',
        disabled: true,
        disabledReason: reason,
        liveDisabled: source,
      }
      expect(liveActionState(action)).toMatchObject({
        disabled: true,
        disabledReason: 'First sheet',
      })
      reason = null
      expect(liveActionState(action)).toMatchObject({ disabled: false, disabledReason: undefined })
      reason = 'Last sheet'
      expect(liveActionState(action)).toMatchObject({
        disabled: true,
        disabledReason: 'Last sheet',
      })
      expect(liveActionState({ disabled: true, disabledReason: 'Locked' })).toEqual({
        disabled: true,
        disabledReason: 'Locked',
      })
    })
  })
})

describe('tile-keys', () => {
  describe('the maximize key', () => {
    it('prints the scope key, its replacement, and nothing once removed', () => {
      expect(tileMaximizeShortcut('pdf')).toBe('F')
      setKeymap('pdf', { [TILE_MAXIMIZE_ACTION.id]: [{ chord: 'tm' }] })
      expect(tileMaximizeShortcut('pdf')).toBe('TM')
      expect(tileMaximizeShortcut('builder')).toBe('F')
      setKeymap('pdf', { [TILE_MAXIMIZE_ACTION.id]: [] })
      expect(tileMaximizeShortcut('pdf')).toBeUndefined()
      setKeymap('pdf', null)
    })

    it('applies with no clash and gives way to an earlier bar key of its letter', () => {
      expect(resolveScope('builder', [TILE_MAXIMIZE_ACTION], EMPTY_LAYERS).notApplied).toEqual([])
      const bar = { id: 'array-fit', bindings: [{ key: 'f' }] }
      expect(canvasKeyAction([bar, TILE_MAXIMIZE_ACTION], '', 'f')?.id).toBe('array-fit')
    })
  })
})
