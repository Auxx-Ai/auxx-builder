/**
 * Where the desktop window may go (desktop app plan, D4): the window stays on the app's own
 * pages; a link to one of the allowed external sites opens in the system browser; anything else
 * is refused. Pure functions, run under `node --test` without Electron.
 */
import { APP_ORIGIN } from './protocol.ts'

/**
 * Hosts whose `https:` links open in the system browser (product pages, the web app, and Stripe's
 * Checkout and Customer Portal for workspace billing).
 */
const EXTERNAL_HOSTS: readonly string[] = [
  'auxx-lift.com',
  'www.auxx-lift.com',
  'auxx.ai',
  'www.auxx.ai',
  'builder.auxx.ai',
  'checkout.stripe.com',
  'billing.stripe.com',
]

export type NavigationDecision = 'allow' | 'open-external' | 'deny'

/**
 * `origins` are the origins the window itself may show: `app://bundle`, and in development
 * the Vite dev server's origin as well.
 */
export function decideNavigation(
  url: string,
  origins: readonly string[] = [APP_ORIGIN],
): NavigationDecision {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return 'deny'
  }
  if (origins.includes(originOf(parsed))) return 'allow'
  if (isAllowedExternal(parsed)) return 'open-external'
  return 'deny'
}

/**
 * `scheme://host[:port]`. `URL.origin` is `'null'` for schemes Node does not know as special,
 * `app:` among them, so it cannot tell `app://bundle` from `app://elsewhere`.
 */
function originOf(url: URL): string {
  return `${url.protocol}//${url.host}`
}

function isAllowedExternal(url: URL): boolean {
  return (
    url.protocol === 'https:' &&
    url.username === '' &&
    url.password === '' &&
    url.port === '' &&
    EXTERNAL_HOSTS.includes(url.hostname)
  )
}

/** The window's own origins: the app scheme, plus the dev server when one is given. */
export function appOrigins(devServerUrl: string | undefined): string[] {
  if (!devServerUrl) return [APP_ORIGIN]
  return [APP_ORIGIN, originOf(new URL(devServerUrl))]
}
