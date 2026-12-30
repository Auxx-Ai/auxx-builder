/**
 * Client-side privacy controls and opt-out guards for product analytics. Leaf module: no React, no
 * app imports.
 */
import type { AnalyticsTarget } from './contract'

export const ANALYTICS_PREF_KEY = 'auxx:analytics-enabled'

const listeners = new Set<() => void>()

/**
 * What the app offers. The full app shares diagnostics unless the person turns them off; Auxx PDF
 * as its own app shares them only once the person turns them on (`opt-in`), or has nothing to share
 * with (`none`: no endpoint in the build).
 */
export type AnalyticsOffer = 'opt-out' | 'opt-in' | 'none'
let offer: AnalyticsOffer = 'opt-out'

export function setAnalyticsOffer(next: AnalyticsOffer): void {
  offer = next
}

/** Whether there is a choice to show (Settings › Preferences › General, Privacy). */
export const analyticsOffered = (): boolean => offer !== 'none'

/** True when the browser advertises Global Privacy Control (`navigator.globalPrivacyControl`). */
export function isGlobalPrivacyControlEnabled(): boolean {
  if (typeof navigator === 'undefined') return false
  return (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl === true
}

/**
 * Reads the user's analytics preference from `localStorage`.
 * Defaults to `true` (opt-out per AN-Q2) and returns `false` when stored as `'0'` or `'false'`;
 * where it is offered as an opt-in, `true` only when stored as turned on (`setAnalyticsOffer`).
 */
export function readAnalyticsPreference(): boolean {
  if (offer === 'none') return false
  const unset = offer === 'opt-out'
  try {
    if (typeof localStorage === 'undefined') return unset
    const raw = localStorage.getItem(ANALYTICS_PREF_KEY)
    if (raw === '0' || raw === 'false') return false
    return unset || raw === '1'
  } catch {
    return unset
  }
}

/** Persists the user's analytics preference safely and notifies subscribers. */
export function setAnalyticsPreference(enabled: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(ANALYTICS_PREF_KEY, enabled ? '1' : '0')
    }
  } catch {
    /* storage may be unavailable in private browsing or tests */
  }
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      /* never let a subscriber break preference updates */
    }
  }
}

/** Subscribes to preference changes from `setAnalyticsPreference`. Returns an unsubscribe function. */
export function subscribeAnalyticsPreference(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export interface AnalyticsEffectiveOptions {
  isDev?: boolean
  isWebdriver?: boolean
  target?: AnalyticsTarget
  signedIn?: boolean
}

function defaultIsDev(): boolean {
  try {
    return Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV)
  } catch {
    return false
  }
}

function defaultIsWebdriver(): boolean {
  return typeof navigator !== 'undefined' && navigator.webdriver === true
}

/**
 * Whether product analytics is allowed to collect and send events right now.
 * Returns `false` in development, under WebDriver, in the Shopify embed, when signed out,
 * when Global Privacy Control is enabled, or when the user opted out.
 */
export function isAnalyticsEffective(options?: AnalyticsEffectiveOptions): boolean {
  const isDev = options?.isDev ?? defaultIsDev()
  if (isDev) return false
  const isWebdriver = options?.isWebdriver ?? defaultIsWebdriver()
  if (isWebdriver) return false
  if (options?.target === 'shopify') return false
  if (options?.signedIn === false) return false
  if (isGlobalPrivacyControlEnabled()) return false
  if (!readAnalyticsPreference()) return false
  return true
}
