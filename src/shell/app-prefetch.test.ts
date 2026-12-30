import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  APP_PREFETCH,
  appOfDocumentKind,
  prefetchApp,
  prefetchDocumentApp,
  registerAppEntries,
  resetAppPrefetchForTests,
  scheduleAppPrefetch,
} from './app-prefetch'
import { createMainThreadScheduler } from '../platform/main-thread-scheduler'

/** A scheduler whose slices start on the next microtask (the fake timers' runs flush them). */
const background = createMainThreadScheduler({
  inputPending: () => false,
  yieldTask: () => Promise.resolve(),
})

const entries = () => ({
  design: vi.fn(() => Promise.resolve({})),
  pdf: vi.fn(() => Promise.resolve({})),
  estimator: vi.fn(() => Promise.resolve({})),
})

describe('app prefetch (ASW-5)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetAppPrefetchForTests()
  })
  afterEach(() => {
    vi.useRealTimers()
    resetAppPrefetchForTests()
  })

  it('does nothing before the entries are registered (the embed registers none)', async () => {
    prefetchApp('pdf')
    scheduleAppPrefetch('design', undefined, background)
    await vi.advanceTimersByTimeAsync(APP_PREFETCH.afterShownMs)
    const late = entries()
    registerAppEntries(late)
    expect(late.pdf).not.toHaveBeenCalled()
  })

  it('imports an entry once, and again after a failed import', async () => {
    const failing = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({})
    registerAppEntries({ pdf: failing })
    prefetchApp('pdf')
    prefetchApp('pdf')
    expect(failing).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(0)
    prefetchApp('pdf')
    prefetchApp('pdf')
    expect(failing).toHaveBeenCalledTimes(2)
  })

  it('maps library kinds to the app that opens them', () => {
    expect(appOfDocumentKind('design')).toBe('design')
    expect(appOfDocumentKind('project')).toBe('pdf')
    expect(appOfDocumentKind('cost-book')).toBe('estimator')
    expect(appOfDocumentKind('template')).toBeNull()
    const loaders = entries()
    registerAppEntries(loaders)
    prefetchDocumentApp('estimate')
    prefetchDocumentApp('template')
    expect(loaders.estimator).toHaveBeenCalledTimes(1)
    expect(loaders.design).not.toHaveBeenCalled()
    expect(loaders.pdf).not.toHaveBeenCalled()
  })

  it('imports the other apps after the first has shown, one per background task, once per page', async () => {
    const loaders = entries()
    registerAppEntries(loaders)
    scheduleAppPrefetch('pdf', undefined, background)
    expect(scheduleAppPrefetch('design', undefined, background)).toBeTypeOf('function')
    await vi.advanceTimersByTimeAsync(APP_PREFETCH.afterShownMs - 1)
    expect(loaders.design).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(loaders.pdf).not.toHaveBeenCalled()
    expect(loaders.design).toHaveBeenCalledTimes(1)
    expect(loaders.estimator).toHaveBeenCalledTimes(1)
  })

  it('from the home screen imports the first app named before the others (H9)', async () => {
    const order: string[] = []
    const loaders = {
      design: vi.fn(() => (order.push('design'), Promise.resolve({}))),
      pdf: vi.fn(() => (order.push('pdf'), Promise.resolve({}))),
      estimator: vi.fn(() => (order.push('estimator'), Promise.resolve({}))),
    }
    registerAppEntries(loaders)
    scheduleAppPrefetch(null, 'estimator', background)
    await vi.advanceTimersByTimeAsync(APP_PREFETCH.afterShownMs - 1)
    expect(order).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(order[0]).toBe('estimator')
    expect([...order].sort()).toEqual(['design', 'estimator', 'pdf'])
  })

  it('a cancel before the imports lets the next app schedule them', async () => {
    const loaders = entries()
    registerAppEntries(loaders)
    const cancel = scheduleAppPrefetch('pdf', undefined, background)
    cancel()
    await vi.advanceTimersByTimeAsync(APP_PREFETCH.afterShownMs)
    expect(loaders.design).not.toHaveBeenCalled()
    scheduleAppPrefetch('design', undefined, background)
    await vi.advanceTimersByTimeAsync(APP_PREFETCH.afterShownMs)
    expect(loaders.design).not.toHaveBeenCalled()
    expect(loaders.pdf).toHaveBeenCalledTimes(1)
    expect(loaders.estimator).toHaveBeenCalledTimes(1)
  })

  it('imports in the background lane, after the first app has shown', async () => {
    const yields: (() => void)[] = []
    const scheduler = createMainThreadScheduler({
      inputPending: () => false,
      yieldTask: () => new Promise<void>((resolve) => yields.push(resolve)),
    })
    const loaders = entries()
    registerAppEntries(loaders)
    scheduleAppPrefetch('design', undefined, scheduler)
    expect(scheduler.pendingTasks().background).toBe(0)
    await vi.advanceTimersByTimeAsync(APP_PREFETCH.afterShownMs)
    expect(scheduler.pendingTasks()).toEqual({ visible: 0, background: 1 })
    expect(loaders.pdf).not.toHaveBeenCalled()
    yields.shift()?.()
    await vi.advanceTimersByTimeAsync(0)
    expect(loaders.pdf).toHaveBeenCalledTimes(1)
  })

  it('unregistering removes the entries', async () => {
    const loaders = entries()
    const unregister = registerAppEntries(loaders)
    unregister()
    prefetchApp('design')
    expect(loaders.design).not.toHaveBeenCalled()
  })
})
