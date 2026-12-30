import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ANALYTICS_PREF_KEY,
  readAnalyticsPreference,
  setAnalyticsPreference,
} from '../../../analytics/preferences'
import { PrivacySection } from './privacy-section'

function memoryStorage() {
  const items = new Map<string, string>()
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      items.set(key, value)
    },
    removeItem: (key: string) => {
      items.delete(key)
    },
  }
}

const renderPrivacy = () => renderToStaticMarkup(createElement(PrivacySection))

const switchTag = (html: string) =>
  /<button[^>]*data-testid="preference-control-privacy-analytics"[^>]*>/.exec(html)?.[0] ?? ''

describe('PrivacySection (product-analytics.md, AN4)', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage())
    vi.stubGlobal('navigator', { globalPrivacyControl: false })
  })

  it('renders the analytics toggle matching readAnalyticsPreference() and updates when toggled', () => {
    expect(readAnalyticsPreference()).toBe(true)
    expect(switchTag(renderPrivacy())).toContain('data-state="checked"')

    setAnalyticsPreference(false)
    expect(readAnalyticsPreference()).toBe(false)
    expect(localStorage.getItem(ANALYTICS_PREF_KEY)).toBe('0')
    expect(switchTag(renderPrivacy())).toContain('data-state="unchecked"')

    setAnalyticsPreference(true)
    expect(readAnalyticsPreference()).toBe(true)
    expect(localStorage.getItem(ANALYTICS_PREF_KEY)).toBe('1')
    expect(switchTag(renderPrivacy())).toContain('data-state="checked"')
  })

  it('shows the Global Privacy Control notice only when GPC is active', () => {
    expect(renderPrivacy()).not.toContain('data-testid="privacy-gpc-note"')

    vi.stubGlobal('navigator', { globalPrivacyControl: true })
    const html = renderPrivacy()
    expect(html).toContain('data-testid="privacy-gpc-note"')
    expect(html).toContain('Global Privacy Control')
  })

  it('renders the Performance panel link', () => {
    expect(renderPrivacy()).toContain('data-testid="privacy-open-performance"')
  })

  it('does not throw when localStorage is unavailable or throws', () => {
    vi.stubGlobal('localStorage', undefined)
    expect(() => renderPrivacy()).not.toThrow()
    expect(() => setAnalyticsPreference(false)).not.toThrow()
    expect(readAnalyticsPreference()).toBe(true)

    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('SecurityError')
      },
      setItem: () => {
        throw new Error('SecurityError')
      },
    })
    expect(() => renderPrivacy()).not.toThrow()
    expect(() => setAnalyticsPreference(false)).not.toThrow()
    expect(readAnalyticsPreference()).toBe(true)
  })
})
