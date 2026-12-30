import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TooltipProvider } from '../../ui/components/tooltip'
import { AgentMenuButton, AgentRailButton } from './agent-buttons'
import { AgentPanelContent } from './agent-panel-content'
import {
  AgentConversationList,
  AgentGuidesStrip,
  AgentMessages,
  AgentSetupScreen,
  agentIsThinking,
  formatAgentCost,
} from './agent-panel-view'
import { createFakeAgentHost, FAKE_READY, type FakeSchedule } from './fake-host'
import { installAgentHost } from './host'
import { openAgentPanel, popOutAgentPanel, resetAgentPanel, showAgentConversation } from './store'
import type { AgentConversationState } from './types'

const render = (element: ReactElement) =>
  renderToStaticMarkup(createElement(TooltipProvider, null, element))
const noop = () => {}
const actions = { onUndo: noop, onAnswer: noop, onResume: noop }

let uninstall: () => void = () => {}
beforeEach(() => resetAgentPanel())
afterEach(() => uninstall())

describe('Agent panel views (IA-4)', () => {
  it('formats approximate costs', () => {
    expect(formatAgentCost(0.4231)).toBe('~$0.42')
    expect(formatAgentCost(312.4)).toBe('~$312')
  })

  it('setup screen: admins add a key, members ask an admin or add their own (IA25)', () => {
    const admin = render(
      createElement(AgentSetupScreen, {
        availability: { state: 'setup', organization: 'Acme', admin: true, ownKeysAllowed: true },
        onOpenSettings: noop,
      }),
    )
    expect(admin).toContain('Add a key')
    expect(admin).not.toContain('Add your own key')
    const member = render(
      createElement(AgentSetupScreen, {
        availability: { state: 'setup', organization: 'Acme', admin: false, ownKeysAllowed: true },
        onOpenSettings: noop,
      }),
    )
    expect(member).toContain('Ask an admin of Acme to add one.')
    expect(member).toContain('Add your own key')
    const strict = render(
      createElement(AgentSetupScreen, {
        availability: { state: 'setup', organization: 'Acme', admin: false, ownKeysAllowed: false },
        onOpenSettings: noop,
      }),
    )
    expect(strict).not.toContain('Add your own key')
  })

  it('conversation list: loading, empty per scope, rows with their document and state (IA20)', () => {
    const list = (rows: Parameters<typeof AgentConversationList>[0]['rows'], all = false) =>
      render(
        createElement(AgentConversationList, {
          rows,
          inProject: true,
          all,
          onOpen: noop,
          onShowAll: noop,
          onDelete: async () => {},
          onOpenSettings: noop,
          now: Date.parse('2026-10-22T12:00:00Z'),
        }),
      )
    expect(list(null)).toContain('Loading conversations')
    expect(list([])).toContain('No conversations in this project yet.')
    expect(list([])).toContain('Show all my conversations')
    expect(list([])).toContain('AI settings')
    expect(list([], true)).toContain('Show this project’s conversations')
    const rows = list([
      {
        id: 'c1',
        title: 'Take off L2 slabs',
        projectId: 'p1',
        documentName: 'S-201',
        state: 'running',
        updatedAt: '2026-10-22T11:55:00Z',
      },
      {
        id: 'c2',
        title: 'Fix the estimate',
        projectId: 'p1',
        state: 'done',
        updatedAt: '2026-10-22T09:00:00Z',
      },
    ])
    expect(rows).toContain('S-201')
    expect(rows).toContain('data-agent-state="running"')
    expect(rows).toContain('Running')
    expect(rows).toContain('5 min')
    expect(rows).toContain('Done')
    // Each row: a check box in its icon's place and ⋯ over its time (shown on hover).
    expect(rows).toContain('aria-label="Select Take off L2 slabs"')
    expect(rows).toContain('aria-label="More actions for Fix the estimate"')
  })

  it('conversation: bubbles, tool cards with Undo, Revert and Show, Needs your OK, pause', () => {
    const conversation: AgentConversationState = {
      id: 'c1',
      title: 'Take off L2 slabs',
      status: 'waiting',
      mode: 'edit',
      modelId: null,
      cost: 0.42,
      messages: [
        {
          id: 'm1',
          role: 'user',
          parts: [{ type: 'text', text: 'take off L2 slabs' }],
          context: [{ id: 'document:d1', kind: 'document', label: 'S-201 p.3' }],
        },
        {
          id: 'm2',
          role: 'assistant',
          parts: [
            { type: 'text', text: 'Found 14 slabs.' },
            {
              type: 'tool',
              id: 't1',
              tool: 'create_measurement',
              state: 'done',
              summary: 'Added 14 slab areas',
              undo: 'undo',
              target: { documentId: 'd1', ids: ['m1'] },
            },
            {
              type: 'tool',
              id: 't2',
              tool: 'update_lines',
              state: 'done',
              summary: 'Updated 3 lines',
              undo: 'revert',
            },
            { type: 'tool', id: 't3', tool: 'get_context', state: 'running' },
            {
              type: 'approval',
              id: 'a1',
              title: 'Delete pages 12–14',
              preview: ['delete_pages S-201 12, 13, 14'],
              state: 'pending',
            },
            { type: 'pause', id: 'p1', reason: 'steps', steps: 60, cost: 1.8, state: 'pending' },
          ],
        },
      ],
    }
    const withShow = render(
      createElement(AgentMessages, { conversation, actions: { ...actions, onShow: noop } }),
    )
    expect(withShow).toContain('data-agent-message="user"')
    // The chips sent with a message are not drawn under it.
    expect(withShow).not.toContain('S-201 p.3')
    expect(withShow).toContain('Found 14 slabs.')
    expect(withShow).toContain('data-agent-tool="create_measurement"')
    expect(withShow).toContain('Undo')
    expect(withShow).toContain('Revert')
    expect(withShow).toContain('Show on canvas')
    expect(withShow).toContain('Needs your OK')
    expect(withShow).toContain('Delete pages 12–14')
    expect(withShow).toContain('>Run<')
    expect(withShow).toContain('Paused at 60 steps')
    expect(withShow).toContain('~$1.80 so far')
    expect(withShow).toContain('Continue')
    // Without an app listening, no Show on canvas.
    expect(render(createElement(AgentMessages, { conversation, actions }))).not.toContain(
      'Show on canvas',
    )
    // Thinking: typing dots.
    const thinking = render(
      createElement(AgentMessages, {
        conversation: { ...conversation, status: 'submitted' },
        actions,
      }),
    )
    expect(thinking).toContain('The agent is working')
  })

  it('a sub-agent: open with its own stream while it runs, folded to its report when done (IA16)', () => {
    const sub = {
      type: 'subagent' as const,
      id: 'h1',
      label: 'Concrete',
      parts: [
        { type: 'text' as const, text: 'Reading the guide.' },
        { type: 'tool' as const, id: 'c1', tool: 'get_takeoff_guide', state: 'done' as const },
      ],
    }
    const conversation = (part: AgentConversationState['messages'][number]['parts'][number]) =>
      ({
        id: 'c1',
        title: 'Concrete',
        status: 'streaming',
        mode: 'edit',
        modelId: null,
        cost: 0,
        messages: [{ id: 'm1', role: 'assistant', parts: [part] }],
      }) satisfies AgentConversationState
    const running = render(
      createElement(AgentMessages, {
        conversation: conversation({ ...sub, state: 'running' }),
        actions,
      }),
    )
    expect(running).toContain('data-agent-subagent="running"')
    expect(running).toContain('aria-expanded="true"')
    expect(running).toContain('Reading the guide.')
    expect(running).toContain('data-agent-tool="get_takeoff_guide"')
    const done = render(
      createElement(AgentMessages, {
        conversation: conversation({
          ...sub,
          state: 'done',
          summary: 'Concrete: Slab area 1,200 sf.',
          steps: 3,
          cost: 0.04,
        }),
        actions,
      }),
    )
    expect(done).toContain('aria-expanded="false"')
    expect(done).toContain('3 steps · ~$0.04')
    expect(done).toContain('Concrete: Slab area 1,200 sf.')
    expect(done).not.toContain('Reading the guide.')
  })

  it('guides: the Using guides strip, entries on a read card, Guides followed after the run (PG15)', () => {
    const opener = { canOpen: (discipline: string) => discipline === 'concrete', open: noop }
    const strip = render(
      createElement(AgentGuidesStrip, {
        guides: [
          {
            discipline: 'concrete',
            name: 'Concrete – high-rise',
            guideId: 'g1',
            version: 12,
            projectChanges: 3,
          },
          { discipline: 'rebar', name: 'Rebar', version: 4 },
        ],
        opener,
      }),
    )
    expect(strip).toContain('Using guides:')
    expect(strip).toContain('Concrete – high-rise · v12 · 3 project changes')
    expect(strip).toMatch(/<button[^>]*data-agent-guide="concrete"/)
    // A starter has nothing to open.
    expect(strip).toMatch(
      /<span[^>]*data-agent-guide="rebar"[^>]*title="Rebar · v4 \(Auxx starter\)"/,
    )
    expect(render(createElement(AgentGuidesStrip, { guides: [] }))).toBe('')

    const read = {
      type: 'tool' as const,
      id: 's1',
      tool: 'get_guide_entries',
      state: 'done' as const,
      summary: 'Read 2 entries of Concrete: Slab edges, Embeds allowance',
      guide: {
        kind: 'entries' as const,
        entries: [
          { id: 'CON-4', title: 'Slab edges', discipline: 'concrete' },
          { id: 'CON-8', title: 'Embeds allowance', discipline: 'concrete' },
        ],
      },
    }
    const resolved = {
      type: 'tool' as const,
      id: 't2',
      tool: 'resolve_checklist_item',
      state: 'done' as const,
      guide: {
        kind: 'checklist' as const,
        item: { itemId: 'concrete:CON-6', title: 'Curbs', discipline: 'concrete', status: 'rfi' },
      },
    }
    const html = render(
      createElement(AgentMessages, {
        conversation: {
          id: 'c1',
          title: 'Concrete',
          status: 'idle',
          mode: 'edit',
          modelId: null,
          cost: 0,
          messages: [
            { id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Take off' }] },
            {
              id: 'a1',
              role: 'assistant',
              parts: [
                resolved,
                { type: 'subagent', id: 'h1', label: 'Concrete', state: 'running', parts: [read] },
              ],
            },
          ],
        },
        actions: { ...actions, guides: opener },
      }),
    )
    expect(html).toContain('data-agent-guide-read="entries"')
    expect(html).toMatch(/<button[^>]*data-agent-guide-entry="CON-4"[^>]*>Slab edges<\/button>/)
    expect(html).toContain('data-agent-guides-followed="closed"')
    expect(html).toContain('2 entries read · 1 checklist item resolved')
  })

  it('tool calls: pills with a humanized name and one plain line, raw input and answer behind the chevron; calls in a row fold under one toggle', () => {
    const tool = (state: 'running' | 'done' | 'failed') => ({
      type: 'tool' as const,
      id: 't1',
      tool: 'analyze_document',
      state,
      summary: 'Indexed 165 of 165 pages',
      details: { input: '{\n  "documentId": "d1"\n}', output: '{\n  "pageCount": 165\n}' },
    })
    const conversation = (parts: AgentConversationState['messages'][number]['parts']) =>
      render(
        createElement(AgentMessages, {
          conversation: {
            id: 'c1',
            title: 'Index',
            status: 'idle',
            mode: 'edit',
            modelId: null,
            cost: 0,
            messages: [{ id: 'm1', role: 'assistant', parts }],
          },
          actions,
        }),
      )
    // Done when opened: folded under the toggle.
    const done = conversation([tool('done'), { ...tool('failed'), id: 't2' }])
    expect(done).toContain('data-agent-tool-steps="closed"')
    expect(done).toContain('2 steps completed, 1 failed')
    expect(done).not.toContain('Analyze document')
    // Running: open, the pill drawn, its raw answer folded until the chevron opens it.
    const running = conversation([tool('running')])
    expect(running).toContain('Working… (0/1)')
    expect(running).toContain('Analyze document')
    expect(running).toContain('Indexed 165 of 165 pages')
    expect(running).toContain('data-agent-tool-details="closed"')
    expect(running).toContain('aria-label="Details"')
    expect(running).not.toContain('pageCount')
  })

  it('the typing bubble shows while a run works with nothing streaming (after a tool, a sub-agent), not while text streams, waits, pauses or after the end', () => {
    const tool = { type: 'tool' as const, id: 't1', tool: 'get_context', state: 'done' as const }
    const state = (
      status: AgentConversationState['status'],
      parts: AgentConversationState['messages'][number]['parts'],
    ): AgentConversationState => ({
      id: 'c1',
      title: 'Run',
      status,
      mode: 'edit',
      modelId: null,
      cost: 0,
      messages: [
        { id: 'm0', role: 'user', parts: [{ type: 'text', text: 'go' }] },
        { id: 'm1', role: 'assistant', parts },
      ],
    })
    expect(agentIsThinking(state('streaming', [{ type: 'text', text: 'Looking.' }, tool]))).toBe(
      true,
    )
    expect(
      agentIsThinking(
        state('streaming', [
          { type: 'subagent', id: 'h1', label: 'Concrete', state: 'running', parts: [] },
        ]),
      ),
    ).toBe(true)
    expect(agentIsThinking(state('submitted', []))).toBe(true)
    expect(agentIsThinking(state('streaming', [tool, { type: 'text', text: 'Done' }]))).toBe(false)
    expect(agentIsThinking(state('waiting', [tool]))).toBe(false)
    expect(agentIsThinking(state('paused', [tool]))).toBe(false)
    expect(agentIsThinking(state('idle', [tool]))).toBe(false)
    const html = render(
      createElement(AgentMessages, { conversation: state('streaming', [tool]), actions }),
    )
    expect(html).toContain('data-agent-typing=""')
    expect(html).toContain('motion-reduce:animate-none')
  })

  it('connected content and buttons follow the availability (IA25)', async () => {
    // Off: nothing anywhere.
    expect(render(createElement(AgentMenuButton))).toBe('')
    expect(render(createElement(AgentRailButton, { label: 'Agent' }))).toBe('')
    expect(render(createElement(AgentPanelContent))).not.toContain('data-agent-header')

    const queue: (() => void)[] = []
    const schedule: FakeSchedule = (run) => void queue.push(run)
    const host = createFakeAgentHost({
      schedule,
      availability: { state: 'setup', organization: 'Acme', admin: true, ownKeysAllowed: true },
    })
    uninstall = installAgentHost(host)
    expect(render(createElement(AgentMenuButton))).toContain('data-agent-menu-button')
    expect(render(createElement(AgentPanelContent))).toContain('Add a key')

    host.setAvailability(FAKE_READY)
    expect(render(createElement(AgentPanelContent))).toContain('New conversation')
    const { id } = await host.transport.create({
      projectId: null,
      documentId: null,
      mode: 'edit',
      modelId: null,
    })
    showAgentConversation(id)
    const conversation = render(createElement(AgentPanelContent))
    expect(conversation).toContain('aria-label="All conversations"')
    expect(conversation).toContain('aria-label="Message the agent"')
    expect(conversation).toContain('~$0.00')

    // The rail's dot while floating.
    openAgentPanel()
    popOutAgentPanel()
    expect(render(createElement(AgentRailButton, { label: 'Agent' }))).toContain(
      'data-agent-rail-dot',
    )
  })
})
