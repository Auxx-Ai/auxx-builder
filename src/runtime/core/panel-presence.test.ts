import { describe, expect, it } from 'vitest'
import {
  choosePanel,
  createPanelPresence,
  observePanelPresence,
  panelOpen,
  toolsPresence,
  UNCHOSEN_PANEL,
} from './panel-presence'
import { createPanelsState } from './panels'
import { createStore } from './store'

const wide = () => 2 as const
const compact = () => 0 as const

describe('panel presence', () => {
  it('opens the panels in the render where a design appears, closed without one', () => {
    const presence = createPanelPresence()
    observePanelPresence(presence, false, wide)
    expect(panelOpen(UNCHOSEN_PANEL, presence)).toBe(false)
    observePanelPresence(presence, true, wide)
    expect(panelOpen(UNCHOSEN_PANEL, presence)).toBe(true)
  })

  it('keeps them closed for a design opened on a compact viewport', () => {
    const presence = createPanelPresence()
    observePanelPresence(presence, true, compact)
    expect(panelOpen(UNCHOSEN_PANEL, presence)).toBe(false)
  })

  it('opens the Tools panel alone where one panel has room', () => {
    const presence = createPanelPresence()
    observePanelPresence(presence, true, () => 1)
    expect(panelOpen(UNCHOSEN_PANEL, toolsPresence(presence))).toBe(true)
    expect(panelOpen(UNCHOSEN_PANEL, presence)).toBe(false)
  })

  it('decides the default once per opening, not on every render', () => {
    const presence = createPanelPresence()
    observePanelPresence(presence, true, wide)
    observePanelPresence(presence, true, compact)
    expect(panelOpen(UNCHOSEN_PANEL, presence)).toBe(true)
  })

  it('keeps a manual choice while a design stays open, and drops it when the design closes', () => {
    const presence = createPanelPresence()
    observePanelPresence(presence, true, wide)
    const closed = choosePanel(UNCHOSEN_PANEL, false, presence)
    observePanelPresence(presence, true, wide)
    expect(panelOpen(closed, presence)).toBe(false)
    observePanelPresence(presence, false, wide)
    expect(panelOpen(closed, presence)).toBe(false)
    observePanelPresence(presence, true, wide)
    expect(panelOpen(closed, presence)).toBe(true)
  })

  it('flips a panel from what it shows, not from an older choice', () => {
    const presence = createPanelPresence()
    observePanelPresence(presence, true, wide)
    const stale = { open: true, epoch: presence.epoch - 1 }
    observePanelPresence(presence, false, wide)
    expect(
      panelOpen(
        choosePanel(stale, (open) => !open, presence),
        presence,
      ),
    ).toBe(true)
  })

  it('the runtime Properties setter closes a panel open by default though its stored value is already closed', () => {
    const panels = createPanelsState(createStore())
    observePanelPresence(panels.presence, true, wide)
    const shown = () =>
      panelOpen(
        { open: panels.showProperties.get(), epoch: panels.showPropertiesEpoch.get() },
        panels.presence,
      )
    expect(shown()).toBe(true)
    panels.setShowProperties(false)
    expect(shown()).toBe(false)
    panels.setShowProperties((open) => !open)
    expect(shown()).toBe(true)
  })
})
