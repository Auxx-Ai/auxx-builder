import { describe, expect, it } from 'vitest'
import { fakeWindow } from '../../test-support/fake-windows'
import {
  type HeldModifiers,
  heldModifierReaders,
  keyEventCounts,
  NO_HELD_MODIFIERS,
} from './held-modifiers'

const main = fakeWindow()
const tile = fakeWindow()
const field = main.document.createElement('input')
const area = tile.document.createElement('textarea')
const canvas = main.document.createElement('canvas')
const editable = Object.assign(main.document.createElement('div'), { isContentEditable: true })

/** The readers, what they show, and how many times that changed (a render of the app, each). */
function setup() {
  const state = { shown: NO_HELD_MODIFIERS as HeldModifiers, renders: 0 }
  const readers = heldModifierReaders((change) => {
    const next = change(state.shown)
    if (next !== state.shown) state.renders++
    state.shown = next
  })
  const key = (
    type: 'keydown' | 'keyup',
    target: object,
    { shiftKey = false, altKey = false } = {},
  ) => readers.key({ type, target: target as EventTarget, shiftKey, altKey })
  return { state, readers, key }
}

describe('the held modifiers in a field', () => {
  it('a capital typed in a field renders nothing, whatever the release reads', () => {
    const { state, key } = setup()
    key('keydown', field, { shiftKey: true })
    key('keydown', field, { shiftKey: true })
    // The letter's release with Shift still down: true, and not to be shown.
    key('keyup', field, { shiftKey: true })
    key('keyup', field)
    expect(state.renders).toBe(0)
    expect(state.shown).toBe(NO_HELD_MODIFIERS)
  })

  it('holds across windows and every kind of field', () => {
    for (const target of [field, area, editable, main.document.createElement('select')]) {
      const { state, key } = setup()
      key('keydown', target, { altKey: true })
      expect(state.renders).toBe(0)
    }
  })

  it('a press outside then a release inside clears it', () => {
    const { state, key } = setup()
    key('keydown', canvas, { shiftKey: true })
    expect(state.shown.shift).toBe(true)
    key('keyup', field)
    expect(state.shown).toEqual({ shift: false, alt: false })
    expect(state.renders).toBe(2)
  })

  it('a release inside clears only the key released, and turns on no key pressed in the field', () => {
    const { state, key } = setup()
    key('keydown', canvas, { shiftKey: true })
    key('keydown', field, { shiftKey: true, altKey: true })
    expect(state.shown).toEqual({ shift: true, alt: false })
    // Shift up, Alt still down from the field: Alt stays off.
    key('keyup', field, { altKey: true })
    expect(state.shown).toEqual({ shift: false, alt: false })
    expect(state.renders).toBe(2)
  })

  it('a release in a field with the key still down changes nothing', () => {
    const { state, key } = setup()
    key('keydown', canvas, { shiftKey: true })
    key('keydown', field, { shiftKey: true })
    key('keyup', field, { shiftKey: true })
    expect(state.shown.shift).toBe(true)
    expect(state.renders).toBe(1)
  })

  it('a press and release outside show as before, including in another window', () => {
    const { state, key } = setup()
    const other = tile.document.createElement('canvas')
    key('keydown', other, { altKey: true })
    expect(state.shown).toEqual({ shift: false, alt: true })
    key('keydown', other, { shiftKey: true, altKey: true })
    expect(state.shown).toEqual({ shift: true, alt: true })
    key('keyup', other, { altKey: true })
    expect(state.shown).toEqual({ shift: false, alt: true })
    key('keyup', other)
    expect(state.shown).toEqual(NO_HELD_MODIFIERS)
    expect(state.renders).toBe(4)
  })

  it('no change is the same object, so no render', () => {
    const { state, key } = setup()
    key('keydown', canvas, { shiftKey: true })
    const shown = state.shown
    key('keydown', canvas, { shiftKey: true })
    key('keyup', canvas, { shiftKey: true })
    expect(state.shown).toBe(shown)
    expect(state.renders).toBe(1)
  })
})

describe('a key held as focus leaves a field', () => {
  const out = (target: object, relatedTarget: object | null) =>
    ({
      target: target as EventTarget,
      relatedTarget: relatedTarget as EventTarget | null,
    }) as const

  it('shows, for something not editable and for nothing', () => {
    for (const to of [canvas, null]) {
      const { state, readers, key } = setup()
      key('keydown', field, { shiftKey: true })
      expect(state.renders).toBe(0)
      readers.focusOut(out(field, to))
      expect(state.shown.shift).toBe(true)
      key('keyup', canvas)
      expect(state.shown.shift).toBe(false)
    }
  })

  it('does not show for another field (Shift+Tab along a form)', () => {
    const { state, readers, key } = setup()
    key('keydown', field, { shiftKey: true })
    readers.focusOut(out(field, area))
    expect(state.renders).toBe(0)
  })

  it('shows nothing for a key released before it left, or a focus move not from a field', () => {
    const { state, readers, key } = setup()
    key('keydown', field, { shiftKey: true })
    key('keyup', field)
    readers.focusOut(out(field, canvas))
    expect(state.renders).toBe(0)
    key('keydown', field, { shiftKey: true })
    readers.focusOut(out(canvas, field))
    expect(state.renders).toBe(0)
  })
})

describe('a pointer move', () => {
  it('outside a field shows what it carries, with focus still in the field', () => {
    const { state, readers, key } = setup()
    key('keydown', field, { shiftKey: true })
    readers.pointer({ target: canvas as unknown as EventTarget, shiftKey: true, altKey: false })
    expect(state.shown.shift).toBe(true)
    key('keyup', field)
    expect(state.shown.shift).toBe(false)
  })

  it('over a field shows nothing', () => {
    const { state, readers } = setup()
    readers.pointer({ target: field as unknown as EventTarget, shiftKey: true, altKey: true })
    expect(state.renders).toBe(0)
  })

  it('a plain move changes nothing', () => {
    const { state, readers } = setup()
    readers.pointer({ target: canvas as unknown as EventTarget, shiftKey: false, altKey: false })
    expect(state.renders).toBe(0)
    expect(state.shown).toBe(NO_HELD_MODIFIERS)
  })
})

describe('the window losing focus', () => {
  it('clears what shows and what the keyboard last said', () => {
    const { state, readers, key } = setup()
    key('keydown', canvas, { shiftKey: true })
    key('keydown', field, { shiftKey: true, altKey: true })
    readers.reset()
    expect(state.shown).toEqual(NO_HELD_MODIFIERS)
    readers.focusOut({
      target: field as unknown as EventTarget,
      relatedTarget: canvas as unknown as EventTarget,
    })
    expect(state.shown).toEqual(NO_HELD_MODIFIERS)
  })
})

describe('keyEventCounts', () => {
  it('counts any key outside a field, and only a lifting release in one', () => {
    const outside = canvas as unknown as EventTarget
    const inside = field as unknown as EventTarget
    expect(keyEventCounts({ type: 'keydown', target: outside }, false)).toBe(true)
    expect(keyEventCounts({ type: 'keyup', target: outside }, false)).toBe(true)
    expect(keyEventCounts({ type: 'keydown', target: inside }, true)).toBe(false)
    expect(keyEventCounts({ type: 'keyup', target: inside }, false)).toBe(false)
    expect(keyEventCounts({ type: 'keyup', target: inside }, true)).toBe(true)
  })
})
