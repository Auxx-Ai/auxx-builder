/**
 * The fake agent host in development builds and under automation (the browser suite runs a
 * production build under WebDriver): `?agent=fake` installs it for the browser tab (kept in
 * session storage, so later routes keep it). `?agent=setup-admin`, `?agent=setup-member` and
 * `?agent=off` start it on those states (IA25). An ordinary production browser never installs it.
 *
 * The fake is exposed as `window.__auxxAgentFake` for the browser specs.
 */
import { installAgentHost } from './host'
import type { AgentAvailability } from './types'

const KEY = 'auxx:agent-fake'
const FLAGS = ['fake', 'setup-admin', 'setup-member', 'off'] as const
type Flag = (typeof FLAGS)[number]

export function devAgentFlag(search: string, remembered: string | null, dev: boolean): Flag | null {
  if (!dev) return null
  const asked = new URLSearchParams(search).get('agent')
  const flag = asked ?? remembered
  return FLAGS.includes(flag as Flag) ? (flag as Flag) : null
}

const SETUP = (admin: boolean): AgentAvailability => ({
  state: 'setup',
  organization: 'Acme Builders',
  admin,
  ownKeysAllowed: true,
  personId: 'person-1',
})

let installed = false

/** Installs the fake host when the flag asks for it (once per tab). */
export function installDevAgentHost(): void {
  if (installed || typeof window === 'undefined') return
  const dev = import.meta.env.DEV || navigator.webdriver === true
  let remembered: string | null = null
  try {
    remembered = sessionStorage.getItem(KEY)
  } catch {
    /* no session storage */
  }
  const flag = devAgentFlag(window.location.search, remembered, dev)
  if (!flag) return
  installed = true
  try {
    sessionStorage.setItem(KEY, flag)
  } catch {
    /* not kept across routes */
  }
  void import('./fake-host').then(({ createFakeAgentHost, FAKE_READY }) => {
    const host = createFakeAgentHost({
      availability:
        flag === 'off'
          ? { state: 'off' }
          : flag === 'setup-admin'
            ? SETUP(true)
            : flag === 'setup-member'
              ? SETUP(false)
              : FAKE_READY,
    })
    ;(window as { __auxxAgentFake?: unknown }).__auxxAgentFake = host
    installAgentHost(host)
  })
}
