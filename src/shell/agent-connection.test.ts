import { afterEach, describe, expect, it } from 'vitest'
import {
  AGENT_SESSION_CONSENT_TEXT,
  agentConnections,
  agentSessionConsent,
  setAgentConnections,
} from './agent-connection'

afterEach(() => {
  setAgentConnections(null, 'desktop')
  setAgentConnections(null, 'cloud')
})

describe('agent connections', () => {
  it('joins the desktop endpoint and the cloud room, and Disconnect ends both', () => {
    const ended: string[] = []
    setAgentConnections({ clients: ['Claude Code'], disconnect: () => ended.push('desktop') })
    setAgentConnections({ clients: ['Claude'], disconnect: () => ended.push('cloud') }, 'cloud')
    const both = agentConnections()
    expect(both.clients).toEqual(['Claude Code', 'Claude'])
    both.disconnect?.()
    expect(ended).toEqual(['desktop', 'cloud'])
    setAgentConnections(null)
    expect(agentConnections().clients).toEqual(['Claude'])
    setAgentConnections({ clients: [], disconnect: null }, 'cloud')
    expect(agentConnections()).toEqual({ clients: [], disconnect: null, sessions: [] })
  })

  it('lists refused sessions for the settings without showing them in the chip (IL-11)', () => {
    const allowed: string[] = []
    setAgentConnections({
      clients: [],
      disconnect: () => {},
      sessions: [
        {
          id: 's1',
          clientName: 'Claude Code',
          consent: 'denied',
          allow: () => allowed.push('s1'),
          disconnect: () => {},
        },
      ],
    })
    const state = agentConnections()
    expect(state.clients).toEqual([])
    expect(state.disconnect).toBeNull()
    expect(state.sessions?.map((session) => session.clientName)).toEqual(['Claude Code'])
    state.sessions?.[0].allow?.()
    expect(allowed).toEqual(['s1'])
  })

  it('names a session allowed, refused or not asked yet (a session with no call)', () => {
    expect(agentSessionConsent({ allowed: true, denied: false })).toBe('allowed')
    expect(agentSessionConsent({ allowed: false, denied: true })).toBe('denied')
    expect(agentSessionConsent({ allowed: false, denied: false })).toBe('not-asked')
    expect(AGENT_SESSION_CONSENT_TEXT['not-asked']).not.toBe(AGENT_SESSION_CONSENT_TEXT.allowed)
  })
})
