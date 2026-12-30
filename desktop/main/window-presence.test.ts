import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test } from 'node:test'
import { bringToFront, createWindowPresence, type PresenceWindow } from './window-presence.ts'

/** A window whose real presence calls are counted: in quiet mode none may reach it. */
class FakeWindow extends EventEmitter implements PresenceWindow {
  realCalls: string[] = []
  destroyed = false
  minimized = false
  private real = (name: string) => () => {
    this.realCalls.push(name)
  }
  show = this.real('show')
  showInactive = this.real('showInactive')
  hide = this.real('hide')
  focus = this.real('focus')
  blur = this.real('blur')
  moveTop = this.real('moveTop')
  maximize = this.real('maximize')
  unmaximize = this.real('unmaximize')
  setFullScreen = (_flag: boolean) => {
    this.realCalls.push('setFullScreen')
  }
  isVisible = () => this.realCalls.includes('show')
  isFocused = () => false
  isMaximized = () => false
  isFullScreen = () => false
  isMinimized = () => this.minimized
  restore = () => {
    this.minimized = false
  }
  isDestroyed = () => this.destroyed
  close() {
    this.destroyed = true
    this.emit('closed')
  }
}

const events = (window: FakeWindow) => {
  const seen: string[] = []
  for (const name of ['show', 'hide', 'focus', 'blur']) window.on(name, () => seen.push(name))
  return seen
}

test('quiet: nothing reaches the real window; visibility and focus are kept and announced', () => {
  const presence = createWindowPresence<FakeWindow>(true)
  const a = new FakeWindow()
  const b = new FakeWindow()
  presence.adopt(a)
  presence.adopt(b)
  const seenA = events(a)
  const seenB = events(b)
  assert.equal(a.isVisible(), false)
  a.show()
  assert.equal(a.isVisible(), true)
  assert.equal(a.isFocused(), true)
  assert.equal(presence.focused(), a)
  b.showInactive()
  assert.equal(b.isVisible(), true)
  assert.equal(presence.focused(), a)
  bringToFront(b)
  assert.equal(presence.focused(), b)
  assert.equal(a.isFocused(), false)
  a.moveTop()
  a.maximize()
  a.setFullScreen(true)
  assert.equal(a.isMaximized(), true)
  assert.equal(a.isFullScreen(), true)
  b.hide()
  assert.equal(b.isVisible(), false)
  assert.equal(presence.focused(), null)
  assert.deepEqual(seenA, ['show', 'focus', 'blur'])
  assert.deepEqual(seenB, ['show', 'focus', 'blur', 'hide'])
  assert.deepEqual(a.realCalls, [])
  assert.deepEqual(b.realCalls, [])
})

test('quiet: a closed window is no longer the focused one', () => {
  const presence = createWindowPresence<FakeWindow>(true)
  const a = new FakeWindow()
  presence.adopt(a)
  a.show()
  a.close()
  assert.equal(presence.focused(), null)
})

test('normal: the real window is used and the seam keeps nothing', () => {
  const presence = createWindowPresence<FakeWindow>(false)
  const a = new FakeWindow()
  presence.adopt(a)
  a.minimized = true
  bringToFront(a)
  assert.deepEqual(a.realCalls, ['show', 'focus'])
  assert.equal(a.minimized, false)
  assert.equal(presence.focused(), null)
})
