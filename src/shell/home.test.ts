import { describe, expect, it, vi } from 'vitest'
import {
  goHome,
  homeAvailable,
  registerHomeNavigator,
  type ResumeDocument,
  resumeDocument,
  resumeHref,
  startRedirect,
  subscribeHome,
} from './home'

const design: ResumeDocument = { kind: 'design', id: 'd-1' }
const estimate: ResumeDocument = { kind: 'estimate', id: 'e-1' }
const pdf: ResumeDocument = { kind: 'pdf', id: 'p-1' }

describe('resumeDocument (H2, H4)', () => {
  it('takes the newest remembered document on the web, else the last active', () => {
    expect(resumeDocument({ remembered: [estimate, design], lastActive: pdf, files: false })).toBe(
      estimate,
    )
    expect(resumeDocument({ remembered: [], lastActive: pdf, files: false })).toBe(pdf)
  })

  it('takes the last active document first where documents are files', () => {
    expect(resumeDocument({ remembered: [estimate], lastActive: pdf, files: true })).toBe(pdf)
    expect(resumeDocument({ remembered: [estimate], lastActive: null, files: true })).toBe(estimate)
  })

  it('is null with nothing to resume', () => {
    expect(resumeDocument({ remembered: [], lastActive: null, files: false })).toBeNull()
    expect(resumeDocument({ remembered: [], lastActive: null, files: true })).toBeNull()
  })
})

describe('resumeHref', () => {
  it('opens documents on their plain routes', () => {
    expect(resumeHref(design)).toBe('/design/d-1')
    expect(resumeHref(pdf)).toBe('/pdf/p-1')
    expect(resumeHref(estimate)).toBe('/estimate/e-1')
    expect(resumeHref({ kind: 'cost-book', id: 'b 1' })).toBe('/cost-book/b%201')
  })
})

describe('startRedirect (H2, H15)', () => {
  const base = { homeAvailable: true, first: true, openLastAtStartup: true, resume: design }

  it('opens Resume on the first load when the setting is on', () => {
    expect(startRedirect(base)).toBe('/design/d-1')
  })

  it('shows the home screen otherwise', () => {
    expect(startRedirect({ ...base, first: false })).toBeNull()
    expect(startRedirect({ ...base, openLastAtStartup: false })).toBeNull()
    expect(startRedirect({ ...base, resume: null })).toBeNull()
  })
})

describe('the way home (H7)', () => {
  it('registers, goes home, notifies, and unregisters only the current navigator', () => {
    const heard = vi.fn()
    const stop = subscribeHome(heard)
    expect(homeAvailable()).toBe(false)
    goHome()

    const first = vi.fn()
    const unregisterFirst = registerHomeNavigator(first)
    expect(homeAvailable()).toBe(true)
    expect(heard).toHaveBeenCalledTimes(1)
    goHome()
    expect(first).toHaveBeenCalledTimes(1)

    const second = vi.fn()
    const unregisterSecond = registerHomeNavigator(second)
    expect(heard).toHaveBeenCalledTimes(2)
    // The first's unregister no longer removes the way home.
    unregisterFirst()
    expect(homeAvailable()).toBe(true)
    expect(heard).toHaveBeenCalledTimes(2)
    goHome()
    expect(second).toHaveBeenCalledTimes(1)
    expect(first).toHaveBeenCalledTimes(1)

    unregisterSecond()
    expect(homeAvailable()).toBe(false)
    expect(heard).toHaveBeenCalledTimes(3)
    stop()
    registerHomeNavigator(first)()
    expect(heard).toHaveBeenCalledTimes(3)
  })
})
