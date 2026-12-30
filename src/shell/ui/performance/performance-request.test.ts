import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  closePerformance,
  hasUnseenLags,
  markLagsSeen,
  openPerformance,
  performanceWindowState,
  requestPerformance,
  resetPerformanceRequestForTests,
  showPerformanceApp,
  subscribeLagsSeen,
  subscribePerformanceWindow,
  takePerformanceExpand,
} from './performance-request'

beforeEach(() => resetPerformanceRequestForTests())

describe('opening the Performance window', () => {
  it('Help › Performance toggles it, and a request before the host listens is kept', () => {
    requestPerformance()
    const changed = vi.fn()
    subscribePerformanceWindow(changed)
    expect(performanceWindowState().open).toBe(true)
    requestPerformance()
    expect(performanceWindowState().open).toBe(false)
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it('the lag dot only opens, and asks a collapsed window to expand until it has', () => {
    requestPerformance()
    expect(performanceWindowState().expand).toBe(false)
    openPerformance()
    openPerformance()
    expect(performanceWindowState()).toEqual({ open: true, expand: true })
    takePerformanceExpand()
    expect(performanceWindowState()).toEqual({ open: true, expand: false })
    // The toggle after it closes, forgetting any expand.
    openPerformance()
    requestPerformance()
    expect(performanceWindowState()).toEqual({ open: false, expand: false })
  })

  it('closes when the app switches, not when the same app shows again', () => {
    showPerformanceApp('builder')
    requestPerformance()
    showPerformanceApp('builder')
    expect(performanceWindowState().open).toBe(true)
    showPerformanceApp('pdf')
    expect(performanceWindowState().open).toBe(false)
    requestPerformance()
    closePerformance()
    expect(performanceWindowState().open).toBe(false)
  })
})

describe('the lag dot', () => {
  it('shows lags kept after the window last showed them', () => {
    const lags = [{ time: 100 }, { time: 200 }]
    expect(hasUnseenLags(lags)).toBe(true)
    const seen = vi.fn()
    subscribeLagsSeen(seen)
    markLagsSeen(200)
    expect(seen).toHaveBeenCalledTimes(1)
    expect(hasUnseenLags(lags)).toBe(false)
    // An earlier time never moves it back.
    markLagsSeen(150)
    expect(seen).toHaveBeenCalledTimes(1)
    expect(hasUnseenLags([...lags, { time: 201 }])).toBe(true)
  })
})
