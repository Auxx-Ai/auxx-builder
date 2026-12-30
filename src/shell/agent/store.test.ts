import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeAgentHost, type FakeSchedule } from './fake-host'
import { agentShown, installAgentHost } from './host'
import {
  agentPanelState,
  askAgentAbout,
  closeAgentPanel,
  deleteAgentConversations,
  composerChips,
  dockAgentPanel,
  finishAgentDock,
  finishAgentMotion,
  openAgentPanel,
  popOutAgentPanel,
  removeAgentChip,
  resetAgentPanel,
  saveAgentDockWidth,
  saveAgentFloat,
  savedAgentDockWidth,
  savedAgentFloat,
  setAgentWorkspace,
  showAgentList,
  startAgentConversation,
  toggleAgentPanel,
} from './store'

const queue: (() => void)[] = []
const schedule: FakeSchedule = (run) => void queue.push(run)
const flush = async () => {
  for (let tick = 0; tick < 5; tick++) await Promise.resolve()
  while (queue.length) queue.shift()!()
}
let uninstall: () => void = () => {}

beforeEach(() => {
  resetAgentPanel()
  queue.length = 0
})
afterEach(() => uninstall())

describe('Agent panel state (IA23, IA26)', () => {
  it('does nothing while the agent is off (IA25)', () => {
    expect(agentShown()).toBe(false)
    openAgentPanel()
    askAgentAbout({ id: 'selection:a', kind: 'selection', label: '1 item' })
    expect(agentPanelState().open).toBe(false)
  })

  it('opens docked, pops out, docks back in two steps and closes to docked', () => {
    uninstall = installAgentHost(createFakeAgentHost({ schedule }))
    toggleAgentPanel()
    expect(agentPanelState()).toMatchObject({ open: true, placement: 'docked', motion: 'none' })
    popOutAgentPanel()
    expect(agentPanelState()).toMatchObject({ placement: 'floating', motion: 'pop' })
    finishAgentMotion()
    expect(agentPanelState().motion).toBe('none')
    // The menu bar button while floating asks for attention instead of moving the window.
    openAgentPanel()
    expect(agentPanelState()).toMatchObject({ placement: 'floating', attention: 1 })
    // The rail button (and the chord) while floating docks it back: the tween first.
    toggleAgentPanel()
    expect(agentPanelState()).toMatchObject({ placement: 'floating', motion: 'dock' })
    finishAgentDock()
    expect(agentPanelState()).toMatchObject({ open: true, placement: 'docked', motion: 'none' })
    toggleAgentPanel()
    expect(agentPanelState().open).toBe(false)
    openAgentPanel()
    popOutAgentPanel()
    closeAgentPanel()
    expect(agentPanelState()).toMatchObject({ open: false, placement: 'docked' })
    dockAgentPanel()
    expect(agentPanelState().motion).toBe('none')
  })

  it('carries the document chip until removed, and the chips added once', () => {
    setAgentWorkspace({
      projectId: 'p1',
      document: { id: 'd1', kind: 'pdf', name: 'S-201' },
    })
    expect(composerChips().map((chip) => chip.label)).toEqual(['S-201'])
    removeAgentChip('document:d1')
    expect(composerChips()).toEqual([])
    // Another document brings its chip back.
    setAgentWorkspace({ projectId: 'p1', document: { id: 'd2', kind: 'pdf', name: 'S-202' } })
    expect(composerChips().map((chip) => chip.label)).toEqual(['S-202'])
  })

  it('Ask agent about this opens a new conversation with the selection (IA10)', async () => {
    const host = createFakeAgentHost({ schedule })
    uninstall = installAgentHost(host)
    setAgentWorkspace({ projectId: 'p1', document: { id: 'd1', kind: 'pdf', name: 'S-201' } })
    askAgentAbout({ id: 'selection:m1', kind: 'selection', label: '1 markup' })
    await flush()
    const state = agentPanelState()
    expect(state.open).toBe(true)
    expect(state.view.kind).toBe('conversation')
    expect(composerChips().map((chip) => chip.label)).toEqual(['S-201', '1 markup'])
    const rows = host.transport.conversations({ kind: 'project', projectId: 'p1' }).get()
    expect(rows?.map((row) => row.documentName)).toEqual(['S-201'])
    // A second ask adds to the open conversation.
    askAgentAbout({ id: 'selection:m2', kind: 'selection', label: '2 markups' })
    await flush()
    expect(host.transport.conversations({ kind: 'all' }).get()).toHaveLength(1)
    expect(composerChips()).toHaveLength(3)
  })

  it('New conversation opens the last one again while it has no messages', async () => {
    const host = createFakeAgentHost({ schedule })
    uninstall = installAgentHost(host)
    setAgentWorkspace({ projectId: 'p1', document: { id: 'd1', kind: 'pdf', name: 'S-201' } })
    const first = await startAgentConversation()
    showAgentList()
    expect(await startAgentConversation()).toBe(first)
    expect(agentPanelState().view).toEqual({ kind: 'conversation', id: first })
    expect(host.transport.conversations({ kind: 'all' }).get()).toHaveLength(1)
    // Another document starts its own.
    setAgentWorkspace({ projectId: 'p1', document: { id: 'd2', kind: 'pdf', name: 'S-202' } })
    const second = await startAgentConversation()
    expect(second).not.toBe(first)
    // Once it has a message, New conversation makes a new one.
    host.transport.open(second!).send({ text: 'Count the slabs', context: [], attachments: [] })
    await flush()
    const third = await startAgentConversation()
    expect(third).not.toBe(second)
    expect(host.transport.conversations({ kind: 'all' }).get()).toHaveLength(3)
  })

  it('deletes conversations; an open one goes back to the list', async () => {
    const host = createFakeAgentHost({ schedule })
    uninstall = installAgentHost(host)
    setAgentWorkspace({ projectId: 'p1', document: { id: 'd1', kind: 'pdf', name: 'S-201' } })
    const first = await startAgentConversation()
    host.transport.open(first!).send({ text: 'Count the slabs', context: [], attachments: [] })
    await flush()
    const second = await startAgentConversation()
    const all = host.transport.conversations({ kind: 'all' })
    await deleteAgentConversations([first!, second!])
    expect(all.get()).toEqual([])
    expect(agentPanelState().view).toEqual({ kind: 'list', all: false })
    // The emptied conversation is not reused: New conversation makes a new one.
    expect(await startAgentConversation()).not.toBe(second)
  })

  it('the list follows the project (IA20)', () => {
    showAgentList(true)
    setAgentWorkspace({ projectId: 'p2', document: null })
    expect(agentPanelState().view).toEqual({ kind: 'list', all: false })
  })

  it('remembers the floating position and the docked width per person', () => {
    const store = new Map<string, string>()
    const storage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    }
    const global = globalThis as { localStorage?: unknown }
    const before = global.localStorage
    global.localStorage = storage
    try {
      const never = () => {
        throw new Error('not saved in pixels')
      }
      const placement = { corner: null, position: { x: 0.25, y: 0.5 } }
      saveAgentFloat('person-1', { placement })
      expect(savedAgentFloat('person-1', never)).toEqual({ placement })
      expect(savedAgentFloat('person-2', never)).toBeNull()
      saveAgentFloat('person-1', { placement, height: 400, width: 520 })
      expect(savedAgentFloat('person-1', never)).toEqual({ placement, height: 400, width: 520 })
      const corner = { corner: 'tr' as const, position: null }
      saveAgentFloat('person-1', { placement: corner, width: 520 })
      expect(savedAgentFloat('person-1', never)).toEqual({ placement: corner, width: 520 })
      // A place saved in pixels converts once, and is written back as fractions (FLT27).
      store.set('auxx:agent-float:person-3', JSON.stringify({ x: 10, y: 20, height: 400 }))
      const fromPixels = vi.fn(() => placement)
      expect(savedAgentFloat('person-3', fromPixels)).toEqual({ placement, height: 400 })
      expect(fromPixels).toHaveBeenCalledWith({ x: 10, y: 20, height: 400 })
      expect(savedAgentFloat('person-3', never)).toEqual({ placement, height: 400 })
      expect(savedAgentDockWidth('person-1')).toBeNull()
      saveAgentDockWidth('person-1', 480)
      expect(savedAgentDockWidth('person-1')).toBe(480)
      expect(savedAgentDockWidth('person-2')).toBeNull()
    } finally {
      global.localStorage = before
    }
  })
})
