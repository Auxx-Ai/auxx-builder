import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { asDom, type FakeWindow, fakeWindow } from '../test-support/fake-windows'
import { listenAppWindows } from './listen'
import {
  addAppWindow,
  appWindows,
  focusedAppWindow,
  mainWindow,
  noteAppWindowUse,
  subscribeAppWindows,
} from './registry'

let main: FakeWindow
const removals: Array<() => void> = []
const add = (win: FakeWindow) => {
  const remove = addAppWindow(asDom<Window>(win))
  removals.push(remove)
  return remove
}

beforeEach(() => {
  main = fakeWindow()
  vi.stubGlobal('window', main)
})
afterEach(() => {
  for (const remove of removals.splice(0)) remove()
  vi.unstubAllGlobals()
})

describe('app window registry', () => {
  it('starts with the main window and lists tile windows after it in order', () => {
    expect(mainWindow()).toBe(main)
    expect(appWindows()).toEqual([main])
    const a = fakeWindow()
    const b = fakeWindow()
    add(a)
    add(b)
    expect(appWindows()).toEqual([main, a, b])
  })

  it('keeps one array between changes and notifies on each change', () => {
    const changes = vi.fn()
    const unsubscribe = subscribeAppWindows(changes)
    const first = appWindows()
    expect(appWindows()).toBe(first)
    const remove = add(fakeWindow())
    expect(appWindows()).not.toBe(first)
    remove()
    remove()
    expect(changes).toHaveBeenCalledTimes(2)
    unsubscribe()
  })

  it('ignores the main window and a window added twice', () => {
    const changes = vi.fn()
    const unsubscribe = subscribeAppWindows(changes)
    add(main)
    const a = fakeWindow()
    add(a)
    add(a)
    expect(appWindows()).toEqual([main, a])
    expect(changes).toHaveBeenCalledTimes(1)
    unsubscribe()
  })

  it('finds the window whose document has the focus, the main window when none has it', () => {
    const focused = new Set<FakeWindow>()
    const tile = fakeWindow()
    for (const win of [main, tile])
      Object.assign(win.document, { hasFocus: () => focused.has(win) })
    add(tile)
    expect(focusedAppWindow()).toBe(main)
    focused.add(tile)
    expect(focusedAppWindow()).toBe(tile)
    // Both report the focus: the one used last.
    focused.add(main)
    noteAppWindowUse(asDom<Window>(main))
    expect(focusedAppWindow()).toBe(main)
    noteAppWindowUse(asDom<Window>(tile))
    expect(focusedAppWindow()).toBe(tile)
  })

  it('forgets the window used last when it is removed', () => {
    const tile = fakeWindow()
    for (const win of [main, tile]) Object.assign(win.document, { hasFocus: () => true })
    const remove = add(tile)
    noteAppWindowUse(asDom<Window>(tile))
    expect(focusedAppWindow()).toBe(tile)
    remove()
    add(tile)
    expect(focusedAppWindow()).toBe(main)
  })
})

describe('listenAppWindows', () => {
  it('hears every window, including one added later, and leaves a removed one', () => {
    const tile = fakeWindow()
    const later = fakeWindow()
    add(tile)
    const heard: EventTarget[] = []
    const stop = listenAppWindows('window', 'keydown', (event) => heard.push(event.currentTarget!))
    const removeLater = add(later)
    for (const win of [main, tile, later]) win.dispatchEvent(new Event('keydown'))
    expect(heard).toEqual([main, tile, later])
    removeLater()
    later.dispatchEvent(new Event('keydown'))
    expect(heard).toHaveLength(3)
    stop()
    main.dispatchEvent(new Event('keydown'))
    tile.dispatchEvent(new Event('keydown'))
    expect(heard).toHaveLength(3)
  })

  it("listens on each window's document for the document target", () => {
    const tile = fakeWindow()
    add(tile)
    const handler = vi.fn()
    const stop = listenAppWindows('document', 'pointerdown', handler, true)
    tile.document.dispatchEvent(new Event('pointerdown'))
    tile.dispatchEvent(new Event('pointerdown'))
    expect(handler).toHaveBeenCalledTimes(1)
    stop()
  })

  it('removes with the same capture flag it added with', () => {
    const handler = vi.fn()
    const stop = listenAppWindows('window', 'keydown', handler, { capture: true, passive: true })
    stop()
    main.dispatchEvent(new Event('keydown'))
    expect(handler).not.toHaveBeenCalled()
  })

  it('ends in every window after the first event with once', () => {
    const tile = fakeWindow()
    add(tile)
    const handler = vi.fn()
    listenAppWindows('window', 'click', handler, { once: true })
    tile.dispatchEvent(new Event('click'))
    main.dispatchEvent(new Event('click'))
    tile.dispatchEvent(new Event('click'))
    const later = fakeWindow()
    add(later)
    later.dispatchEvent(new Event('click'))
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('ends when its signal aborts, and never starts on an aborted one', () => {
    const handler = vi.fn()
    const controller = new AbortController()
    listenAppWindows('window', 'keydown', handler, { signal: controller.signal })
    main.dispatchEvent(new Event('keydown'))
    controller.abort()
    main.dispatchEvent(new Event('keydown'))
    listenAppWindows('window', 'keydown', handler, { signal: controller.signal })
    main.dispatchEvent(new Event('keydown'))
    expect(handler).toHaveBeenCalledTimes(1)
  })
})
