import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { asDom, fakeWindow } from '../test-support/fake-windows'
import { dispatchAppEvent, listenAppEvent } from './app-events'
import { addAppWindow } from './registry'

const removals: Array<() => void> = []
beforeEach(() => {
  vi.stubGlobal('window', fakeWindow())
})
afterEach(() => {
  for (const remove of removals.splice(0)) remove()
  vi.unstubAllGlobals()
})

describe('app event bus', () => {
  it('runs a listener once per event however many app windows are open', () => {
    removals.push(addAppWindow(asDom<Window>(fakeWindow())))
    removals.push(addAppWindow(asDom<Window>(fakeWindow())))
    const handler = vi.fn()
    removals.push(listenAppEvent('scenecameraflush', handler))
    dispatchAppEvent(new Event('scenecameraflush'))
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('reports preventDefault on a cancelable event', () => {
    removals.push(listenAppEvent('ask', (event) => event.preventDefault()))
    expect(dispatchAppEvent(new Event('ask'))).toBe(true)
    expect(dispatchAppEvent(new Event('ask', { cancelable: true }))).toBe(false)
  })

  it('passes the detail of a custom event and hears only its type', () => {
    const details: unknown[] = []
    removals.push(listenAppEvent('resize', (event) => details.push((event as CustomEvent).detail)))
    dispatchAppEvent(new CustomEvent('resize', { detail: { width: 120 } }))
    dispatchAppEvent(new CustomEvent('other', { detail: 1 }))
    expect(details).toEqual([{ width: 120 }])
  })

  it('stops when the returned function runs, after once, and when its signal aborts', () => {
    const stopped = vi.fn()
    listenAppEvent('ping', stopped)()
    const once = vi.fn()
    listenAppEvent('ping', once, { once: true })
    const aborting = new AbortController()
    const signalled = vi.fn()
    listenAppEvent('ping', signalled, { signal: aborting.signal })
    dispatchAppEvent(new Event('ping'))
    aborting.abort()
    dispatchAppEvent(new Event('ping'))
    expect(stopped).not.toHaveBeenCalled()
    expect(once).toHaveBeenCalledTimes(1)
    expect(signalled).toHaveBeenCalledTimes(1)
  })
})
